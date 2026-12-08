import Foundation

struct WeightReading: Encodable {
    let sampleId: UUID
    let measuredAt: Date
    let weight: Double
    let unit = "kg"
    let sourceBundleId: String
    let sourceName: String?
}

final class WeightTransport {
    private let host: String
    private let session: URLSession
    private let redirectPolicy: RefuseRedirects
    var destinationLabel: String { "https://\(host)" }
    var settingsURL: URL? { URL(string: "\(destinationLabel)/profile") }

    init?(host: String?) {
        let allowed = CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyz0123456789-.")
        guard let host, host.count <= 253, host.contains("."), !host.hasSuffix(".invalid"),
              host.unicodeScalars.allSatisfy(allowed.contains),
              host.split(separator: ".", omittingEmptySubsequences: false).allSatisfy({ label in
                  (1...63).contains(label.count) && !label.hasPrefix("-") && !label.hasSuffix("-")
              }) else { return nil }
        self.host = host

        let config = URLSessionConfiguration.ephemeral
        config.httpShouldSetCookies = false
        config.httpCookieStorage = nil
        config.urlCache = nil
        config.urlCredentialStorage = nil
        config.timeoutIntervalForRequest = 8
        config.timeoutIntervalForResource = 10
        let policy = RefuseRedirects()
        redirectPolicy = policy
        session = URLSession(configuration: config, delegate: policy, delegateQueue: nil)
    }

    func upload(_ reading: WeightReading, token: String, deadline: TimeInterval) async throws {
        var request = try request(path: "/api/apple-health/weight/import", method: "POST", token: token)
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .custom { date, encoder in
            let format = ISO8601DateFormatter()
            format.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
            var value = encoder.singleValueContainer()
            try value.encode(format.string(from: date))
        }
        request.httpBody = try encoder.encode(reading)
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        let (body, status) = try await send(request, allowed: [200, 201], deadline: deadline)
        let receipt = try JSONDecoder().decode([String: String].self, from: body)
        guard receipt == ["status": status == 201 ? "imported" : "already_imported"] else {
            throw TransportError.invalidReceipt
        }
    }

    func revoke(token: String) async throws {
        let request = try request(path: "/api/apple-health/weight/connection", method: "DELETE", token: token)
        _ = try await send(request, allowed: [204], deadline: ProcessInfo.processInfo.systemUptime + 10)
    }

    private func request(path: String, method: String, token: String) throws -> URLRequest {
        var target = URLComponents()
        target.scheme = "https"
        target.host = host
        target.path = path
        guard let url = target.url, url.host == host else { throw TransportError.destination }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData)
        request.httpMethod = method
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        return request
    }

    private func send(_ request: URLRequest, allowed: Set<Int>, deadline: TimeInterval) async throws -> (Data, Int) {
        let remaining = deadline - ProcessInfo.processInfo.systemUptime
        guard remaining > 0 else { throw TransportError.timedOut }
        let (body, response) = try await withThrowingTaskGroup(of: (Data, URLResponse).self) { group in
            group.addTask { [session, redirectPolicy] in
                try await session.data(for: request, delegate: redirectPolicy)
            }
            group.addTask {
                try await Task.sleep(for: .seconds(remaining))
                throw TransportError.timedOut
            }
            defer { group.cancelAll() }
            guard let first = try await group.next() else { throw TransportError.timedOut }
            return first
        }
        guard let http = response as? HTTPURLResponse, http.url == request.url else {
            throw TransportError.destination
        }
        guard allowed.contains(http.statusCode) else { throw TransportError.http(http.statusCode) }
        return (body, http.statusCode)
    }

    enum TransportError: Error {
        case destination
        case invalidReceipt
        case timedOut
        case http(Int)
    }

    private final class RefuseRedirects: NSObject, URLSessionTaskDelegate {
        func urlSession(
            _ session: URLSession,
            task: URLSessionTask,
            willPerformHTTPRedirection response: HTTPURLResponse,
            newRequest request: URLRequest,
            completionHandler: @escaping @Sendable (URLRequest?) -> Void
        ) {
            completionHandler(nil)
        }
    }
}
