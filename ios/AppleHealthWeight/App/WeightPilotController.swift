import Foundation
import HealthKit
import SwiftUI

@MainActor
final class WeightPilotController: ObservableObject {
    static let shared = WeightPilotController()

    @Published private(set) var sources: [WeightSource] = []
    @Published private(set) var message = "Inspect recent Weight sources to start."
    @Published private(set) var inspecting = false
    @Published private(set) var syncing = false
    @Published private(set) var changingConnection = false
    @Published private var connection: WeightConnection?

    private let health = HealthKitWeightStore()
    private let storage = WeightConnectionStore()
    private let transport = WeightTransport(host: Bundle.main.object(forInfoDictionaryKey: "SociusWeightHost") as? String)
    private let defaults = UserDefaults.standard
    private let disconnectedKey = "weightPilotLocallyDisconnected"
    private var loaded = false
    private var activeSync: Task<Void, Never>?
    private var syncID: UUID?
    private var lastInspection: Date?
    private var observerCompletions: [() -> Void] = []
    private var drainingObserver = false

    var available: Bool { health.available }
    var hasDestination: Bool { transport != nil }
    var isPaired: Bool { connection != nil }
    var automatic: Bool { connection?.automatic == true }
    var foregroundVerified: Bool { connection?.foregroundVerified == true }
    var destination: String? { transport?.destinationLabel }
    var settingsURL: URL? { transport?.settingsURL }
    var pairedSource: String? { connection?.pairing.sourceBundleId }

    func restoreAtLaunch() {
        guard !loaded else { return }
        do {
            if defaults.bool(forKey: disconnectedKey) {
                try storage.remove()
            } else {
                connection = try storage.read()
            }
            loaded = true
        } catch {
            message = "The device connection is unavailable. Unlock the iPhone and reopen the app."
            return
        }
        if let record = connection, record.pairing.origin != destination {
            clearConnection("The build destination has changed. Revoke the old connection in Socius and pair again.")
        } else if let record = connection, record.pairing.expiresAt <= Date() {
            clearConnection("Pairing expired. Sync is off. Inspect the source and create a new code in Socius.")
        } else if automatic && available {
            registerObserver()
        }
    }

    func appBecameAvailable() {
        restoreAtLaunch()
        guard let record = connection else { return }
        if record.pairing.expiresAt <= Date() {
            clearConnection("Pairing expired. Sync is off. Inspect the source and create a new code in Socius.")
        } else if record.automatic {
            _ = beginSync(.catchUp)
        }
    }

    func inspectSources() async {
        guard !inspecting else { return }
        inspecting = true
        defer { inspecting = false }
        sources = []
        lastInspection = nil
        do {
            try await health.requestReadAccess()
            sources = try await health.recentSources()
            lastInspection = Date()
            message = sources.isEmpty
                ? "No readable Weight sources in the last 24 hours. Check Weight access and finish a new Hume weigh-in."
                : "Inspect the source name and bundle ID. Only a matching source can be paired."
        } catch {
            message = readMessage(error)
        }
    }

    func pair(code: String) {
        guard loaded, !isPaired, !changingConnection, let destination else { return }
        guard let lastInspection, Date().timeIntervalSince(lastInspection) < 5 * 60 else {
            message = "Inspect recent Weight sources again before pairing."
            return
        }
        do {
            let offer = try WeightPairing.decode(code, now: Date())
            guard offer.origin == destination else {
                message = "The pairing code comes from a different Socius destination."
                return
            }
            guard sources.contains(where: { $0.bundleId == offer.sourceBundleId }) else {
                message = "The pairing source does not match a recent Weight source on this iPhone."
                return
            }
            let record = WeightConnection(id: UUID(), pairing: offer)
            try storage.write(record)
            defaults.removeObject(forKey: disconnectedKey)
            connection = record
            message = "Paired. Complete a new weigh-in, then tap Sync Weight to verify the first import."
        } catch is WeightConnectionStore.StoreError {
            message = "The pairing could not be saved securely on this iPhone."
        } catch {
            message = "The pairing code is invalid or expired. Create a new code in your Socius account."
        }
    }

    func syncNow() {
        _ = beginSync(.manual)
    }

    func enableAutomatic() async {
        guard var record = connection, record.foregroundVerified, !record.automatic,
              !syncing, !changingConnection, hasDestination else { return }
        changingConnection = true
        defer { changingConnection = false }
        do {
            try ensureCurrent(record.id, mode: .manual)
            try await health.enableBackgroundDelivery()
            try ensureCurrent(record.id, mode: .manual)
            record.automatic = true
            try save(record)
            registerObserver()
            message = "Automatic Weight delivery is enabled. iOS controls when background imports run."
        } catch PilotError.expired {
            clearConnection("Pairing expired. Sync is off. Inspect the source and create a new code in Socius.")
            try? await health.disableBackgroundDelivery()
        } catch {
            health.stopObservation()
            try? await health.disableBackgroundDelivery()
            message = "Automatic delivery could not be enabled. Sync Weight remains available while paired."
        }
    }

    func disconnect() async {
        guard let record = connection, !changingConnection else { return }
        changingConnection = true
        defer { changingConnection = false }
        suspendLocalConnection()

        var removed = false
        do {
            try storage.remove()
            removed = true
        } catch {
            message = "Sync is off. Secure cleanup could not finish. Revoke the connection in Socius."
        }

        try? await health.disableBackgroundDelivery()
        do {
            guard let transport else { throw PilotError.missingDestination }
            try await transport.revoke(token: record.pairing.token)
            if removed { message = "Disconnected on this iPhone and in Socius." }
        } catch {
            message = "Sync is off on this iPhone. Remote revocation is unconfirmed. Revoke the connection in Socius."
        }
    }

    private enum SyncMode {
        case manual, observer, catchUp
    }

    private func beginSync(_ mode: SyncMode) -> Task<Void, Never>? {
        guard let record = connection, !changingConnection, activeSync == nil, transport != nil else { return nil }
        guard record.pairing.expiresAt > Date() else {
            clearConnection("Pairing expired. Sync is off. Inspect the source and create a new code in Socius.")
            return nil
        }
        guard mode == .manual || record.automatic else { return nil }

        let id = UUID()
        syncID = id
        syncing = true
        let task = Task { [weak self] in
            guard let self else { return }
            defer {
                if self.syncID == id {
                    self.activeSync = nil
                    self.syncID = nil
                    self.syncing = false
                }
            }
            await self.sync(record, mode: mode)
        }
        activeSync = task
        return task
    }

    private func sync(_ initial: WeightConnection, mode: SyncMode) async {
        guard let transport else { return }
        var record = initial
        var accepted = 0
        let deadline = ProcessInfo.processInfo.systemUptime + (mode == .observer ? 8 : 20)
        let maximumPages = mode == .observer ? 3 : 5
        do {
            for index in 0..<maximumPages {
                try ensureCurrent(record.id, mode: mode)
                let page = try await health.readPage(connection: record, deadline: deadline)
                try ensureCurrent(record.id, mode: mode)
                guard let page else { break }
                for reading in page.readings {
                    try ensureCurrent(record.id, mode: mode)
                    try await transport.upload(reading, token: record.pairing.token, deadline: deadline)
                    try ensureCurrent(record.id, mode: mode)
                    accepted += 1
                }

                record.anchor = page.anchor
                if mode == .manual && accepted > 0 { record.foregroundVerified = true }
                try save(record)
                if !page.hasMore { break }
                if index == maximumPages - 1 {
                    message = "More Weight changes may be queued. Open the app or tap Sync Weight to continue."
                    return
                }
            }
            message = accepted > 0
                ? "Socius confirmed \(accepted) Weight sample\(accepted == 1 ? "" : "s")."
                : "No eligible new Weight samples. Check Health access or finish a new weigh-in from the paired source."
        } catch PilotError.expired {
            if connection?.id == record.id {
                clearConnection("Pairing expired. Sync is off. Inspect the source and create a new code in Socius.")
            }
        } catch {
            guard connection?.id == record.id, !Task.isCancelled else { return }
            if let rejection = error as? WeightTransport.TransportError,
               case .http(let status) = rejection, [401, 403, 404, 410].contains(status) {
                clearConnection("Socius refused the connection. Sync is off. Check the connection in Socius and pair again.")
            } else {
                message = readMessage(error)
            }
        }
    }

    private func ensureCurrent(_ id: UUID, mode: SyncMode) throws {
        try Task.checkCancellation()
        guard let current = connection, current.id == id, current.pairing.origin == destination,
              mode == .manual || current.automatic else {
            throw PilotError.connectionChanged
        }
        guard current.pairing.expiresAt > Date() else { throw PilotError.expired }
    }

    private func save(_ record: WeightConnection) throws {
        try storage.write(record)
        connection = record
    }

    private func registerObserver() {
        health.observe { [weak self] error, done in
            Task { @MainActor in
                guard let self, self.automatic else {
                    done()
                    return
                }
                if let error {
                    self.message = self.readMessage(error)
                    done()
                    return
                }
                self.observerCompletions.append(done)
                if !self.drainingObserver {
                    self.drainingObserver = true
                    await self.drainObserver()
                }
            }
        }
    }

    private func drainObserver() async {
        defer { drainingObserver = false }
        while !observerCompletions.isEmpty {
            // Work started before a notification may have read a snapshot before it arrived.
            if let activeSync {
                await activeSync.value
                continue
            }
            let completions = observerCompletions
            observerCompletions.removeAll()
            if let next = beginSync(.observer) { await next.value }
            completions.forEach { $0() }
        }
    }

    private func suspendLocalConnection() {
        defaults.set(true, forKey: disconnectedKey)
        connection = nil
        health.stopObservation()
        sources = []
        lastInspection = nil
        activeSync?.cancel()
        activeSync = nil
        syncID = nil
        syncing = false
        let completions = observerCompletions
        observerCompletions.removeAll()
        completions.forEach { $0() }
    }

    private func clearConnection(_ reason: String) {
        suspendLocalConnection()
        try? storage.remove()
        message = reason
        guard !changingConnection else { return }
        changingConnection = true
        Task {
            try? await health.disableBackgroundDelivery()
            changingConnection = false
        }
    }

    private func readMessage(_ error: Error) -> String {
        if (error as NSError).domain == HKErrorDomain && (error as NSError).code == HKError.Code.errorDatabaseInaccessible.rawValue {
            return "HealthKit is unavailable while locked. Unlock the iPhone or open the app to retry."
        }
        return "Weight sync could not finish. Check Health access and the connection, then retry in the app."
    }

    private enum PilotError: Error {
        case connectionChanged, expired, missingDestination
    }
}
