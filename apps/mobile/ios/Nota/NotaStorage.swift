import CryptoKit
import Foundation
import React
import Security

// Keep the existing Keychain service, account encoding and sealed recording format.
@objcMembers final class NotaStorage: NSObject {
  private let cacheKey = "nota.mobile.retry.v1"
  private var file: URL {
    FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
      .appendingPathComponent(cacheKey + ".bin")
  }

  private enum Failure: Error { case keychain(OSStatus), invalidData }

  private func query(_ key: String, service: String) -> [String: Any] {
    let account = Data(key.utf8)
    return [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrAccount as String: account,
      kSecAttrGeneric as String: account,
    ]
  }

  private func read(_ key: String) throws -> String? {
    for service in ["app:no-auth", "app"] {
      var match = query(key, service: service)
      match[kSecReturnData as String] = true
      var object: CFTypeRef?
      let status = SecItemCopyMatching(match as CFDictionary, &object)
      if status == errSecItemNotFound { continue }
      guard status == errSecSuccess else { throw Failure.keychain(status) }
      guard let bytes = object as? Data, let text = String(data: bytes, encoding: .utf8)
      else { throw Failure.invalidData }
      return text
    }
    return nil
  }

  private func write(_ key: String, value: String) throws {
    let match = query(key, service: "app:no-auth")
    let values: [String: Any] = [
      kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly,
      kSecValueData as String: Data(value.utf8),
    ]
    var status = SecItemUpdate(match as CFDictionary, values as CFDictionary)
    if status == errSecItemNotFound {
      status = SecItemAdd(match.merging(values) { _, new in new } as CFDictionary, nil)
    }
    guard status == errSecSuccess else { throw Failure.keychain(status) }
  }

  private func remove(_ key: String) throws {
    for service in ["app", "app:no-auth"] {
      let status = SecItemDelete(query(key, service: service) as CFDictionary)
      guard status == errSecItemNotFound || status == errSecSuccess else { throw Failure.keychain(status) }
    }
  }

  private func decode(_ text: String) throws -> Data {
    guard let data = Data(base64Encoded: text) else { throw Failure.invalidData }
    return data
  }

  private func perform(_ resolve: RCTPromiseResolveBlock, _ reject: RCTPromiseRejectBlock,
                       _ work: () throws -> String?) {
    do { resolve(try work()) }
    catch { reject("storage", "无法访问本机安全存储。", error) }
  }

  func readSecret(_ key: String, resolve: RCTPromiseResolveBlock, reject: RCTPromiseRejectBlock) {
    perform(resolve, reject) { try read(key) }
  }

  func writeSecret(_ key: String, value: String, resolve: RCTPromiseResolveBlock, reject: RCTPromiseRejectBlock) {
    perform(resolve, reject) { try write(key, value: value); return nil }
  }

  func removeSecret(_ key: String, resolve: RCTPromiseResolveBlock, reject: RCTPromiseRejectBlock) {
    perform(resolve, reject) { try remove(key); return nil }
  }

  func writeRetry(_ data: String, scope: String, resolve: RCTPromiseResolveBlock, reject: RCTPromiseRejectBlock) {
    perform(resolve, reject) {
      let key = SymmetricKey(size: .bits256)
      let box = try AES.GCM.seal(decode(data), using: key, authenticating: decode(scope))
      guard let encrypted = box.combined else { throw Failure.invalidData }
      try encrypted.write(to: file, options: [.atomic, .completeFileProtection])
      do {
        try write(cacheKey, value: key.withUnsafeBytes { Data($0).base64EncodedString() })
      } catch {
        try? FileManager.default.removeItem(at: file)
        throw error
      }
      return nil
    }
  }

  func readRetry(_ scope: String, resolve: RCTPromiseResolveBlock, reject: RCTPromiseRejectBlock) {
    perform(resolve, reject) {
      let encoded = try read(cacheKey)
      let exists = FileManager.default.fileExists(atPath: file.path)
      if encoded == nil && !exists { return nil }
      guard let encoded, exists else { throw Failure.invalidData }
      let box = try AES.GCM.SealedBox(combined: Data(contentsOf: file))
      let key = try SymmetricKey(data: decode(encoded))
      return try AES.GCM.open(box, using: key, authenticating: decode(scope)).base64EncodedString()
    }
  }

  func clearRetry(_ resolve: RCTPromiseResolveBlock, reject: RCTPromiseRejectBlock) {
    perform(resolve, reject) {
      let result = Result { try remove(cacheKey) }
      if FileManager.default.fileExists(atPath: file.path) { try FileManager.default.removeItem(at: file) }
      try result.get()
      return nil
    }
  }
}
