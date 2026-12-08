import Foundation
import HealthKit

struct WeightSource: Hashable, Identifiable {
    let name: String
    let bundleId: String
    var id: String { bundleId }
}

struct WeightPage {
    let readings: [WeightReading]
    let anchor: Data
    let hasMore: Bool
}

final class HealthKitWeightStore {
    private let store = HKHealthStore()
    private var observer: HKObserverQuery?
    private var resolvedSources: [String: HKSource] = [:]
    private let pageSize = 4
    private let weight = HKQuantityType(.bodyMass)

    var available: Bool {
        #if targetEnvironment(simulator)
        false
        #else
        HKHealthStore.isHealthDataAvailable()
        #endif
    }

    func requestReadAccess() async throws {
        guard available else { throw ReadError.unavailable }
        try await store.requestAuthorization(toShare: [], read: [weight])
    }

    func recentSources() async throws -> [WeightSource] {
        let queryDate = Date()
        let cutoff = queryDate.addingTimeInterval(-24 * 60 * 60)
        let predicate = HKQuery.predicateForSamples(withStart: cutoff, end: queryDate, options: .strictStartDate)
        let deadline = ProcessInfo.processInfo.systemUptime + 6
        let sources = try await self.sources(matching: predicate, deadline: deadline)
        resolvedSources = Dictionary(sources.map { ($0.bundleIdentifier, $0) }, uniquingKeysWith: { first, _ in first })
        return resolvedSources.values.map { WeightSource(name: $0.name, bundleId: $0.bundleIdentifier) }.sorted {
            ($0.name, $0.bundleId) < ($1.name, $1.bundleId)
        }
    }

    func readPage(connection: WeightConnection, deadline: TimeInterval) async throws -> WeightPage? {
        let pairing = connection.pairing
        let timeFilter = HKQuery.predicateForSamples(withStart: pairing.startsAt, end: nil, options: .strictStartDate)
        let source: HKSource
        if let cached = resolvedSources[pairing.sourceBundleId] {
            source = cached
        } else {
            let candidates = try await sources(matching: timeFilter, deadline: deadline)
            try Task.checkCancellation()
            guard let exact = candidates.first(where: { $0.bundleIdentifier == pairing.sourceBundleId }) else { return nil }
            source = exact
            resolvedSources[pairing.sourceBundleId] = exact
        }
        try Task.checkCancellation()
        let predicate = NSCompoundPredicate(andPredicateWithSubpredicates: [
            timeFilter,
            HKQuery.predicateForObjects(from: source)
        ])
        let anchor: HKQueryAnchor?
        if let recordedAnchor = connection.anchor {
            guard let decoded = try NSKeyedUnarchiver.unarchivedObject(ofClass: HKQueryAnchor.self, from: recordedAnchor) else {
                throw ReadError.anchorUnavailable
            }
            anchor = decoded
        } else {
            anchor = nil
        }

        let page: WeightPage = try await runQuery(deadline: deadline) { finish in
            HKAnchoredObjectQuery(type: weight, predicate: predicate, anchor: anchor, limit: pageSize) {
                [pageSize] _, samples, deletions, nextAnchor, error in
                if let error {
                    finish(.failure(error))
                    return
                }
                guard let nextAnchor else {
                    finish(.failure(ReadError.anchorUnavailable))
                    return
                }
                let samples = samples ?? []
                let now = Date()
                let readings = samples.compactMap { rawSample -> WeightReading? in
                    guard let sample = rawSample as? HKQuantitySample, sample.startDate >= pairing.startsAt,
                          sample.startDate <= now, sample.startDate < pairing.expiresAt else { return nil }
                    let source = sample.sourceRevision.source
                    guard source.bundleIdentifier == pairing.sourceBundleId else { return nil }
                    let userEntered = (sample.metadata?[HKMetadataKeyWasUserEntered] as? NSNumber)?.boolValue
                    guard userEntered != true else { return nil }
                    let kilograms = sample.quantity.doubleValue(for: .gramUnit(with: .kilo))
                    guard kilograms.isFinite, (20...500).contains(kilograms) else { return nil }
                    return WeightReading(
                        sampleId: sample.uuid,
                        measuredAt: sample.startDate,
                        weight: kilograms,
                        sourceBundleId: source.bundleIdentifier,
                        sourceName: Self.sourceName(source.name)
                    )
                }
                do {
                    let bytes = try NSKeyedArchiver.archivedData(withRootObject: nextAnchor, requiringSecureCoding: true)
                    let count = samples.count + (deletions ?? []).count
                    finish(.success(WeightPage(readings: readings, anchor: bytes, hasMore: count >= pageSize)))
                } catch {
                    finish(.failure(error))
                }
            }
        }
        return page
    }

    private func sources(matching predicate: NSPredicate, deadline: TimeInterval) async throws -> Set<HKSource> {
        try await runQuery(deadline: deadline) { finish in
            HKSourceQuery(sampleType: weight, samplePredicate: predicate) { _, sources, error in
                if let error { finish(.failure(error)) }
                else { finish(.success(sources ?? [])) }
            }
        }
    }

    private func runQuery<Value>(
        deadline: TimeInterval,
        makeQuery: (@escaping (Result<Value, Error>) -> Void) -> HKQuery
    ) async throws -> Value {
        try Task.checkCancellation()
        let remaining = deadline - ProcessInfo.processInfo.systemUptime
        guard remaining > 0 else { throw ReadError.timedOut }
        return try await withCheckedThrowingContinuation { continuation in
            let pending = QueryResult<Value>(continuation)
            let query = makeQuery { result in _ = pending.resolve(result) }
            store.execute(query)
            DispatchQueue.global().asyncAfter(deadline: .now() + remaining) { [store] in
                if pending.resolve(.failure(ReadError.timedOut)) { store.stop(query) }
            }
        }
    }

    func observe(_ handler: @escaping (Error?, @escaping () -> Void) -> Void) {
        guard observer == nil else { return }
        let query = HKObserverQuery(sampleType: weight, predicate: nil) { _, done, error in
            handler(error, done)
        }
        observer = query
        store.execute(query)
    }

    func enableBackgroundDelivery() async throws {
        try await store.enableBackgroundDelivery(for: weight, frequency: .immediate)
    }

    func stopObservation() {
        resolvedSources = [:]
        if let observer {
            store.stop(observer)
            self.observer = nil
        }
    }

    func disableBackgroundDelivery() async throws {
        try await store.disableBackgroundDelivery(for: weight)
    }

    private static func sourceName(_ name: String) -> String? {
        let label = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !label.isEmpty, label.utf16.count <= 80,
              !label.unicodeScalars.contains(where: { CharacterSet.controlCharacters.contains($0) }) else {
            return nil
        }
        return label
    }

    enum ReadError: Error {
        case unavailable, anchorUnavailable, timedOut
    }

    private final class QueryResult<Value> {
        private let lock = NSLock()
        private var continuation: CheckedContinuation<Value, Error>?

        init(_ continuation: CheckedContinuation<Value, Error>) {
            self.continuation = continuation
        }

        func resolve(_ result: Result<Value, Error>) -> Bool {
            lock.lock()
            let current = continuation
            continuation = nil
            lock.unlock()
            current?.resume(with: result)
            return current != nil
        }
    }
}
