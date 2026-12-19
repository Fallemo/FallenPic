import Foundation

final class FilesSettings: ObservableObject {
    static let shared = FilesSettings()
    private let d = UserDefaults.standard

    @Published var serverURL: String {
        didSet { d.set(serverURL, forKey: "ff_server_url") }
    }
    @Published var apiKey: String {
        didSet { d.set(apiKey, forKey: "ff_api_key") }
    }
    @Published var faceIdEnabled: Bool {
        didSet { d.set(faceIdEnabled, forKey: "ff_face_id") }
    }

    var normalizedBaseURL: URL? {
        let s = serverURL.trimmingCharacters(in: .whitespacesAndNewlines)
            .trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        return URL(string: s)
    }

    var isConfigured: Bool {
        normalizedBaseURL != nil && !apiKey.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    private init() {
        self.serverURL = d.string(forKey: "ff_server_url") ?? ""
        self.apiKey = d.string(forKey: "ff_api_key") ?? ""
        self.faceIdEnabled = d.object(forKey: "ff_face_id") as? Bool ?? true
    }
}
