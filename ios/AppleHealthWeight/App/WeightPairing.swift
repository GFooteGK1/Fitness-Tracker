import Foundation
import Security

struct WeightPairing: Codable {
    let token: String
    let startsAt: Date
    let expiresAt: Date
    let sourceBundleId: String
    let origin: String

    static func decode(_ text: String, now: Date) throws -> Self {
        let code = text.trimmingCharacters(in: .whitespacesAndNewlines)
        let allowed = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_")
        guard !code.isEmpty, code.utf8.count <= 2048,
              code.unicodeScalars.allSatisfy(allowed.contains) else { throw PairingError.invalidCode }

        let base64 = code.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        let padding = String(repeating: "=", count: (4 - base64.count % 4) % 4)
        guard let data = Data(base64Encoded: base64 + padding) else { throw PairingError.invalidCode }

        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .custom { decoder in
            let value = try decoder.singleValueContainer().decode(String.self)
            let precise = ISO8601DateFormatter()
            precise.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
            guard let date = precise.date(from: value) ?? ISO8601DateFormatter().date(from: value) else {
                throw PairingError.invalidCode
            }
            return date
        }
        let offer = try decoder.decode(Self.self, from: data)
        let hex = CharacterSet(charactersIn: "0123456789abcdef")
        let bundleCharacters = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-.")
        guard offer.token.utf8.count == 64, offer.token.unicodeScalars.allSatisfy(hex.contains),
              offer.sourceBundleId.contains("."), offer.sourceBundleId.utf8.count <= 255,
              offer.sourceBundleId.unicodeScalars.allSatisfy(bundleCharacters.contains),
              offer.sourceBundleId.split(separator: ".", omittingEmptySubsequences: false).allSatisfy({ !$0.isEmpty }),
              offer.startsAt < offer.expiresAt, offer.expiresAt > now else { throw PairingError.invalidCode }
        return offer
    }
}

enum PairingError: Error {
    case invalidCode
}

struct WeightConnection: Codable {
    let id: UUID
    let pairing: WeightPairing
    var anchor: Data?
    var foregroundVerified = false
    var automatic = false
}

struct WeightConnectionStore {
    private let key: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "com.sociusfit.apple-health-weight-pilot.connection",
        kSecAttrAccount as String: "weight-import"
    ]

    func read() throws -> WeightConnection? {
        var query = key
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let bytes = result as? Data else { throw StoreError.keychain }
        return try JSONDecoder().decode(WeightConnection.self, from: bytes)
    }

    func write(_ connection: WeightConnection) throws {
        let bytes = try JSONEncoder().encode(connection)
        let update = [kSecValueData as String: bytes]
        let status = SecItemUpdate(key as CFDictionary, update as CFDictionary)
        if status == errSecSuccess { return }
        guard status == errSecItemNotFound else { throw StoreError.keychain }

        var item = key
        item[kSecValueData as String] = bytes
        item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        guard SecItemAdd(item as CFDictionary, nil) == errSecSuccess else { throw StoreError.keychain }
    }

    func remove() throws {
        let status = SecItemDelete(key as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else { throw StoreError.keychain }
    }

    enum StoreError: Error {
        case keychain
    }
}
