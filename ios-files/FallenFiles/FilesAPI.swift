import Foundation
import CryptoKit
import SwiftUI

struct FileEntry: Codable, Identifiable, Hashable {
    var id: String { path }
    let name: String
    let path: String
    let isDir: Bool
    let size: Int64
    let mtime: TimeInterval
    let ext: String

    var iconName: String {
        if isDir { return "folder.fill" }
        switch ext {
        case "pdf": return "doc.richtext.fill"
        case "doc", "docx", "rtf", "pages": return "doc.text.fill"
        case "xls", "xlsx", "csv", "numbers": return "tablecells.fill"
        case "ppt", "pptx", "key": return "rectangle.stack.fill"
        case "jpg", "jpeg", "png", "gif", "webp", "heic", "heif": return "photo.fill"
        case "mp4", "mov", "m4v", "mkv", "avi": return "film.fill"
        case "mp3", "m4a", "wav", "flac": return "music.note"
        case "zip", "rar", "7z", "tar", "gz": return "doc.zipper"
        case "txt", "md", "json", "xml", "yml", "yaml", "js", "py", "swift", "sh", "html", "css": return "chevron.left.forwardslash.chevron.right"
        default: return "doc.fill"
        }
    }

    var iconColor: Color {
        if isDir { return Color(red: 0.43, green: 0.66, blue: 1.0) }
        switch ext {
        case "pdf": return .red
        case "doc", "docx", "rtf", "pages": return .blue
        case "xls", "xlsx", "csv", "numbers": return .green
        case "ppt", "pptx", "key": return .orange
        case "jpg", "jpeg", "png", "gif", "webp", "heic", "heif": return .teal
        case "mp4", "mov", "m4v", "mkv", "avi": return .purple
        case "zip", "rar", "7z", "tar", "gz": return .yellow
        default: return .secondary
        }
    }

    var isImage: Bool {
        ["jpg", "jpeg", "png", "gif", "webp", "heic", "heif"].contains(ext)
    }

    var isStreamableVideo: Bool {
        ["mp4", "mov", "m4v", "mp3", "m4a", "wav"].contains(ext)
    }

    var formattedSize: String {
        ByteCountFormatter.string(fromByteCount: size, countStyle: .file)
    }

    var formattedDate: String {
        Date(timeIntervalSince1970: mtime).formatted(date: .abbreviated, time: .shortened)
    }
}

struct ListResponse: Codable {
    let path: String
    let items: [FileEntry]
}

struct SearchResponse: Codable {
    let items: [FileEntry]
}

struct PingResponse: Codable {
    let ok: Bool
    let roots: [String]
}

struct LinkResponse: Codable {
    let url: String
}

final class FilesAPI {
    static let shared = FilesAPI()
    private let settings = FilesSettings.shared

    // No URLCache here: a "reload" cache policy would send Cache-Control: no-cache, and the server would never answer 304.
    private let fileSession: URLSession = {
        let config = URLSessionConfiguration.default
        config.urlCache = nil
        return URLSession(configuration: config)
    }()

    private init() {
        // The previous cache could hold outdated copies.
        let base = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
        try? FileManager.default.removeItem(at: base.appendingPathComponent("FallenFilesCache"))
    }

    private var cacheDir: URL {
        let base = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
        let dir = base.appendingPathComponent("FallenFilesCacheV2", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }

    private func makeRequest(_ endpoint: String, query: [URLQueryItem] = []) throws -> URLRequest {
        guard let base = settings.normalizedBaseURL else {
            throw NSError(domain: "FallenFiles", code: 1, userInfo: [NSLocalizedDescriptionKey: "URL server invalid"])
        }
        var comp = URLComponents(url: base.appendingPathComponent(endpoint), resolvingAgainstBaseURL: false)
        if !query.isEmpty {
            comp?.queryItems = query
            // URLComponents leaves "+" as is, but the server reads it as a space.
            comp?.percentEncodedQuery = comp?.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")
        }
        guard let url = comp?.url else {
            throw NSError(domain: "FallenFiles", code: 2, userInfo: [NSLocalizedDescriptionKey: "URL invalid"])
        }
        var req = URLRequest(url: url)
        req.setValue(settings.apiKey.trimmingCharacters(in: .whitespacesAndNewlines), forHTTPHeaderField: "X-Files-Key")
        req.timeoutInterval = 30
        return req
    }

    func ping() async throws -> [String] {
        let req = try makeRequest("api/ping")
        let (data, resp) = try await URLSession.shared.data(for: req)
        try checkHTTP(resp)
        return try JSONDecoder().decode(PingResponse.self, from: data).roots
    }

    func list(path: String) async throws -> [FileEntry] {
        let req = try makeRequest("api/list", query: [URLQueryItem(name: "path", value: path)])
        let (data, resp) = try await URLSession.shared.data(for: req)
        try checkHTTP(resp)
        return try JSONDecoder().decode(ListResponse.self, from: data).items
    }

    func search(query: String) async throws -> [FileEntry] {
        let req = try makeRequest("api/search", query: [URLQueryItem(name: "q", value: query)])
        let (data, resp) = try await URLSession.shared.data(for: req)
        try checkHTTP(resp)
        return try JSONDecoder().decode(SearchResponse.self, from: data).items
    }

    /// Temporary link, valid only for this file. The access key never goes in the URL.
    func streamURL(for entry: FileEntry) async throws -> URL {
        let req = try makeRequest("api/link", query: [URLQueryItem(name: "path", value: entry.path)])
        let (data, resp) = try await URLSession.shared.data(for: req)
        try checkHTTP(resp)
        let link = try JSONDecoder().decode(LinkResponse.self, from: data).url
        guard let base = settings.normalizedBaseURL, let url = URL(string: base.absoluteString + "/" + link) else {
            throw NSError(domain: "FallenFiles", code: 2, userInfo: [NSLocalizedDescriptionKey: "URL invalid"])
        }
        return url
    }

    /// Asks the server on every open whether the cached copy is still current (ETag / 304).
    func downloadToCache(entry: FileEntry) async throws -> URL {
        let fm = FileManager.default
        let key = SHA256.hash(data: Data(entry.path.utf8)).map { String(format: "%02x", $0) }.joined()
        let folder = cacheDir.appendingPathComponent(key, isDirectory: true)
        let localURL = folder.appendingPathComponent(entry.name)
        let etagURL = cacheDir.appendingPathComponent(key + ".etag")

        var req = try makeRequest("api/file", query: [URLQueryItem(name: "path", value: entry.path)])
        req.timeoutInterval = 300
        if fm.fileExists(atPath: localURL.path), let etag = try? String(contentsOf: etagURL, encoding: .utf8) {
            req.setValue(etag, forHTTPHeaderField: "If-None-Match")
        }

        let (tmpURL, resp) = try await fileSession.download(for: req)
        let http = resp as? HTTPURLResponse
        if http?.statusCode == 304 { return localURL }
        try checkHTTP(resp)

        try fm.createDirectory(at: folder, withIntermediateDirectories: true)
        try? fm.removeItem(at: etagURL)
        try? fm.removeItem(at: localURL)
        try fm.moveItem(at: tmpURL, to: localURL)
        if let etag = http?.value(forHTTPHeaderField: "ETag") {
            try? etag.write(to: etagURL, atomically: true, encoding: .utf8)
        }
        return localURL
    }

    func cacheSizeBytes() -> Int64 {
        guard let en = FileManager.default.enumerator(at: cacheDir, includingPropertiesForKeys: [.fileSizeKey]) else { return 0 }
        var total: Int64 = 0
        for case let u as URL in en {
            if let sz = try? u.resourceValues(forKeys: [.fileSizeKey]).fileSize {
                total += Int64(sz)
            }
        }
        return total
    }

    func clearCache() {
        try? FileManager.default.removeItem(at: cacheDir)
        try? FileManager.default.createDirectory(at: cacheDir, withIntermediateDirectories: true)
    }

    private func checkHTTP(_ resp: URLResponse) throws {
        let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
        if code == 401 {
            throw NSError(domain: "FallenFiles", code: 401, userInfo: [NSLocalizedDescriptionKey: "Cheie greșită (401)"])
        }
        if !(200...299).contains(code) {
            throw NSError(domain: "FallenFiles", code: code, userInfo: [NSLocalizedDescriptionKey: "Eroare server (HTTP \(code))"])
        }
    }
}
