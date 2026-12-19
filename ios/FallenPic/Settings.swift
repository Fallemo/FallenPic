import Foundation
import Combine

final class Settings: ObservableObject {
    static let shared = Settings()

    private let d = UserDefaults.standard

    @Published var serverURL: String {
        didSet { d.set(serverURL, forKey: "fp_server_url") }
    }
    @Published var uploadKey: String {
        didSet { d.set(uploadKey, forKey: "fp_upload_key") }
    }
    @Published var autoUploadEnabled: Bool {
        didSet { d.set(autoUploadEnabled, forKey: "fp_auto_upload") }
    }
    @Published var wifiOnly: Bool {
        didSet { d.set(wifiOnly, forKey: "fp_wifi_only") }
    }
    @Published var includeVideos: Bool {
        didSet { d.set(includeVideos, forKey: "fp_include_videos") }
    }
    @Published var convertHeicToJpeg: Bool {
        didSet { d.set(convertHeicToJpeg, forKey: "fp_heic_to_jpg") }
    }
    @Published var locationWakeEnabled: Bool {
        didSet { d.set(locationWakeEnabled, forKey: "fp_location_wake") }
    }
    @Published var faceIdEnabled: Bool {
        didSet { d.set(faceIdEnabled, forKey: "fp_face_id") }
    }
    @Published var syncFromDate: Date {
        didSet { d.set(syncFromDate.timeIntervalSince1970, forKey: "fp_sync_from") }
    }

    var normalizedBaseURL: URL? {
        let trimmed = serverURL.trimmingCharacters(in: .whitespacesAndNewlines)
            .trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        return URL(string: trimmed)
    }

    var isConfigured: Bool {
        normalizedBaseURL != nil && !uploadKey.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    private init() {
        self.serverURL = d.string(forKey: "fp_server_url") ?? ""
        self.uploadKey = d.string(forKey: "fp_upload_key") ?? ""
        self.autoUploadEnabled = d.object(forKey: "fp_auto_upload") as? Bool ?? true
        self.wifiOnly = d.object(forKey: "fp_wifi_only") as? Bool ?? false
        self.includeVideos = d.object(forKey: "fp_include_videos") as? Bool ?? true
        self.convertHeicToJpeg = d.object(forKey: "fp_heic_to_jpg") as? Bool ?? true
        self.locationWakeEnabled = d.object(forKey: "fp_location_wake") as? Bool ?? true
        self.faceIdEnabled = d.object(forKey: "fp_face_id") as? Bool ?? true
        if let ts = d.object(forKey: "fp_sync_from") as? Double, ts > 0 {
            self.syncFromDate = Date(timeIntervalSince1970: ts)
        } else {
            let start = Calendar.current.startOfDay(for: Date())
            self.syncFromDate = start
            d.set(start.timeIntervalSince1970, forKey: "fp_sync_from")
        }
    }
}
