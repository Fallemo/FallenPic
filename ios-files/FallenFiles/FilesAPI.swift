import Foundation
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

final class FilesAPI {
    static let shared = FilesAPI()
    private let settings = FilesSettings.shared

    private var cacheDir: URL {
        let base = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
        let dir = base.appendingPathComponent("FallenFilesCache", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }

    private func makeRequest(_ endpoint: String, query: [URLQueryItem] = []) throws -> URLRequest {
        guard let base = settings.normalizedBaseURL else {
            throw NSError(domain: "FallenFiles", code: 1, userInfo: [NSLocalizedDescriptionKey: "URL server invalid"])
        }
        var comp = URLComponents(url: base.appendingPathComponent(endpoint), resolvingAgainstBaseURL: false)
        if !query.isEmpty { comp?.queryItems = query }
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

    func streamURL(for entry: FileEntry) -> URL? {
        guard let base = settings.normalizedBaseURL else { return nil }
        var comp = URLComponents(url: base.appendingPathComponent("api/file"), resolvingAgainstBaseURL: false)
        comp?.queryItems = [
            URLQueryItem(name: "path", value: entry.path),
            URLQueryItem(name: "key", value: settings.apiKey.trimmingCharacters(in: .whitespacesAndNewlines))
        ]
        return comp?.url
    }

    func downloadToCache(entry: FileEntry) async throws -> URL {
        let safeKey = "\(entry.path)_\(Int(entry.mtime))".data(using: .utf8)!.base64EncodedString()
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "+", with: "-")
            .prefix(40)
        let folder = cacheDir.appendingPathComponent(String(safeKey), isDirectory: true)
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let localURL = folder.appendingPathComponent(entry.name)
        if FileManager.default.fileExists(atPath: localURL.path) {
            return localURL
        }
        var req = try makeRequest("api/file", query: [URLQueryItem(name: "path", value: entry.path)])
        req.timeoutInterval = 300
        let (tmpURL, resp) = try await URLSession.shared.download(for: req)
        try checkHTTP(resp)
        try? FileManager.default.removeItem(at: localURL)
        try FileManager.default.moveItem(at: tmpURL, to: localURL)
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
