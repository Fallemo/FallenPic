import Foundation
import Photos
import UIKit
import CoreLocation
import BackgroundTasks
import Network
import UniformTypeIdentifiers
import ImageIO

struct UploadLogItem: Identifiable {
    let id = UUID()
    let date: Date
    let message: String
    let isError: Bool
}

private struct TaskMeta: Codable {
    let assetId: String
    let filename: String
    let tempPath: String
}

final class UploadManager: NSObject, ObservableObject {
    static let shared = UploadManager()
    static let bgSessionId = "ro.fallen.fallenpic.bg-upload"
    static let bgProcessingId = "ro.fallen.fallenpic.sync"
    static let bgRefreshId = "ro.fallen.fallenpic.refresh"

    @Published private(set) var isSyncing = false
    @Published private(set) var pendingCount = 0
    @Published private(set) var uploadedSessionCount = 0
    @Published private(set) var currentFile: String?
    @Published private(set) var lastSyncDate: Date?
    @Published private(set) var lastError: String?
    @Published private(set) var logs: [UploadLogItem] = []

    var backgroundSessionCompletionHandler: (() -> Void)?

    private let settings = Settings.shared
    private let workQueue = DispatchQueue(label: "ro.fallen.fallenpic.upload", qos: .utility)
    private let locationManager = CLLocationManager()
    private let pathMonitor = NWPathMonitor()
    private var isOnWiFi = true

    private var bgSession: URLSession!
    private var uploadedIds: Set<String> = []
    private var activeTaskCount = 0
    private var queueAssets: [PHAsset] = []
    private let maxConcurrent = 2

    private let uploadedIdsKey = "fp_uploaded_asset_ids"
    private var tempDir: URL {
        let u = FileManager.default.temporaryDirectory.appendingPathComponent("fp-upload", isDirectory: true)
        try? FileManager.default.createDirectory(at: u, withIntermediateDirectories: true)
        return u
    }

    private override init() {
        super.init()
        if let saved = UserDefaults.standard.array(forKey: uploadedIdsKey) as? [String] {
            uploadedIds = Set(saved)
        }
        let cfg = URLSessionConfiguration.background(withIdentifier: Self.bgSessionId)
        cfg.isDiscretionary = false
        cfg.sessionSendsLaunchEvents = true
        cfg.waitsForConnectivity = true
        cfg.timeoutIntervalForRequest = 300
        cfg.timeoutIntervalForResource = 3600
        bgSession = URLSession(configuration: cfg, delegate: self, delegateQueue: nil)

        pathMonitor.pathUpdateHandler = { [weak self] path in
            self?.isOnWiFi = path.usesInterfaceType(.wifi) || path.usesInterfaceType(.wiredEthernet)
        }
        pathMonitor.start(queue: workQueue)

        locationManager.delegate = self
        locationManager.pausesLocationUpdatesAutomatically = false
    }

    func startObservers() {
        if PHPhotoLibrary.authorizationStatus(for: .readWrite) == .authorized ||
            PHPhotoLibrary.authorizationStatus(for: .readWrite) == .limited {
            PHPhotoLibrary.shared().register(self)
        }
        updateLocationWake()
    }

    func requestPhotoPermission(completion: @escaping (Bool) -> Void) {
        PHPhotoLibrary.requestAuthorization(for: .readWrite) { [weak self] status in
            let ok = (status == .authorized || status == .limited)
            if ok, let self {
                PHPhotoLibrary.shared().register(self)
            }
            DispatchQueue.main.async { completion(ok) }
        }
    }

    func updateLocationWake() {
        DispatchQueue.main.async {
            if self.settings.locationWakeEnabled && self.settings.autoUploadEnabled {
                let st = self.locationManager.authorizationStatus
                if st == .notDetermined {
                    self.locationManager.requestAlwaysAuthorization()
                } else if st == .authorizedAlways || st == .authorizedWhenInUse {
                    let modes = Bundle.main.object(forInfoDictionaryKey: "UIBackgroundModes") as? [String] ?? []
                    if modes.contains("location") {
                        self.locationManager.allowsBackgroundLocationUpdates = true
                    }
                    self.locationManager.startMonitoringSignificantLocationChanges()
                }
            } else {
                self.locationManager.stopMonitoringSignificantLocationChanges()
            }
        }
    }

    func scheduleBackgroundTasks() {
        guard settings.autoUploadEnabled, settings.isConfigured else { return }
        let proc = BGProcessingTaskRequest(identifier: Self.bgProcessingId)
        proc.requiresNetworkConnectivity = true
        proc.requiresExternalPower = false
        proc.earliestBeginDate = Date(timeIntervalSinceNow: 15 * 60)
        try? BGTaskScheduler.shared.submit(proc)

        let ref = BGAppRefreshTaskRequest(identifier: Self.bgRefreshId)
        ref.earliestBeginDate = Date(timeIntervalSinceNow: 30 * 60)
        try? BGTaskScheduler.shared.submit(ref)
    }

    func testConnection(completion: @escaping (Result<Int, Error>) -> Void) {
        guard let base = settings.normalizedBaseURL else {
            completion(.failure(NSError(domain: "FallenPic", code: 1, userInfo: [NSLocalizedDescriptionKey: "URL server invalid"])))
            return
        }
        var req = URLRequest(url: base.appendingPathComponent("api/upload/status"))
        req.setValue(settings.uploadKey.trimmingCharacters(in: .whitespacesAndNewlines), forHTTPHeaderField: "X-Upload-Key")
        req.timeoutInterval = 15
        URLSession.shared.dataTask(with: req) { data, resp, err in
            DispatchQueue.main.async {
                if let err { completion(.failure(err)); return }
                let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
                guard code == 200, let data,
                      let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                      let ready = json["ready"] as? Bool else {
                    let msg = code == 401 ? "Cheie de upload greșită (401)" : "Răspuns neașteptat (\(code))"
                    completion(.failure(NSError(domain: "FallenPic", code: code, userInfo: [NSLocalizedDescriptionKey: msg])))
                    return
                }
                if !ready {
                    completion(.failure(NSError(domain: "FallenPic", code: 503, userInfo: [NSLocalizedDescriptionKey: "Folderul de upload nu e montat pe server"])))
                    return
                }
                completion(.success(json["count"] as? Int ?? 0))
            }
        }.resume()
    }

    func syncNow(manual: Bool = false, completion: (() -> Void)? = nil) {
        workQueue.async {
            guard self.settings.isConfigured else {
                self.log("Configurează URL-ul și cheia de upload", isError: true)
                completion?()
                return
            }
            if !manual && !self.settings.autoUploadEnabled {
                completion?()
                return
            }
            if self.settings.wifiOnly && !self.isOnWiFi {
                self.log("Așteaptă Wi-Fi (setat doar pe Wi-Fi)", isError: false)
                completion?()
                return
            }
            let st = PHPhotoLibrary.authorizationStatus(for: .readWrite)
            guard st == .authorized || st == .limited else {
                self.log("Lipsește permisiunea la Photos", isError: true)
                completion?()
                return
            }
            if self.isSyncing {
                completion?()
                return
            }
            DispatchQueue.main.async {
                self.isSyncing = true
                self.lastError = nil
            }
            self.collectAndUpload(completion: completion)
        }
    }

    private func collectAndUpload(completion: (() -> Void)?) {
        let opts = PHFetchOptions()
        opts.sortDescriptors = [NSSortDescriptor(key: "creationDate", ascending: true)]
        var predicates: [NSPredicate] = [
            NSPredicate(format: "creationDate >= %@", settings.syncFromDate as NSDate)
        ]
        if settings.includeVideos {
            predicates.append(NSPredicate(format: "mediaType == %d OR mediaType == %d",
                                          PHAssetMediaType.image.rawValue,
                                          PHAssetMediaType.video.rawValue))
        } else {
            predicates.append(NSPredicate(format: "mediaType == %d", PHAssetMediaType.image.rawValue))
        }
        opts.predicate = NSCompoundPredicate(andPredicateWithSubpredicates: predicates)

        let fetched = PHAsset.fetchAssets(with: opts)
        var candidates: [PHAsset] = []
        fetched.enumerateObjects { asset, _, _ in
            if !self.uploadedIds.contains(asset.localIdentifier) {
                candidates.append(asset)
            }
        }

        if candidates.isEmpty {
            finishSync(message: "Totul e la zi")
            completion?()
            return
        }

        // Batch check on server so we skip files already uploaded (including by DS File)
        checkExistingOnServer(candidates) { [weak self] remaining in
            guard let self else { completion?(); return }
            if remaining.isEmpty {
                self.finishSync(message: "Totul e deja pe NAS")
                completion?()
                return
            }
            self.queueAssets = remaining
            DispatchQueue.main.async { self.pendingCount = remaining.count }
            self.log("Se încarcă \(remaining.count) fișiere noi…", isError: false)
            self.pumpQueue()
            completion?()
        }
    }

    private func checkExistingOnServer(_ assets: [PHAsset], completion: @escaping ([PHAsset]) -> Void) {
        guard let base = settings.normalizedBaseURL else { completion(assets); return }
        let ids = assets.map { $0.localIdentifier }
        let names = assets.map { self.targetFilename(for: $0) }
        var req = URLRequest(url: base.appendingPathComponent("api/upload/check"))
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue(settings.uploadKey.trimmingCharacters(in: .whitespacesAndNewlines), forHTTPHeaderField: "X-Upload-Key")
        req.timeoutInterval = 20
        req.httpBody = try? JSONSerialization.data(withJSONObject: ["ids": ids, "names": names])

        URLSession.shared.dataTask(with: req) { [weak self] data, resp, _ in
            guard let self else { return }
            self.workQueue.async {
                guard let data,
                      (resp as? HTTPURLResponse)?.statusCode == 200,
                      let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                    completion(assets)
                    return
                }
                let existingIds = Set(json["existing"] as? [String] ?? [])
                let existingNames = Set(json["existingNames"] as? [String] ?? [])
                var remaining: [PHAsset] = []
                for (idx, a) in assets.enumerated() {
                    if existingIds.contains(a.localIdentifier) || existingNames.contains(names[idx]) {
                        self.markUploaded(a.localIdentifier)
                    } else {
                        remaining.append(a)
                    }
                }
                completion(remaining)
            }
        }.resume()
    }

    private func pumpQueue() {
        workQueue.async {
            while self.activeTaskCount < self.maxConcurrent, !self.queueAssets.isEmpty {
                let asset = self.queueAssets.removeFirst()
                self.activeTaskCount += 1
                self.exportAndUpload(asset)
            }
            if self.activeTaskCount == 0 && self.queueAssets.isEmpty {
                self.finishSync(message: nil)
            }
        }
    }

    private func exportAndUpload(_ asset: PHAsset) {
        let filename = targetFilename(for: asset)
        DispatchQueue.main.async { self.currentFile = filename }

        if asset.mediaType == .image {
            exportImage(asset: asset, filename: filename) { [weak self] fileURL in
                self?.startUploadTask(asset: asset, filename: filename, fileURL: fileURL)
            }
        } else {
            exportVideo(asset: asset, filename: filename) { [weak self] fileURL in
                self?.startUploadTask(asset: asset, filename: filename, fileURL: fileURL)
            }
        }
    }

    private func exportImage(asset: PHAsset, filename: String, completion: @escaping (URL?) -> Void) {
        let opts = PHImageRequestOptions()
        opts.isNetworkAccessAllowed = true
        opts.deliveryMode = .highQualityFormat
        opts.version = .current

        PHImageManager.default().requestImageDataAndOrientation(for: asset, options: opts) { [weak self] data, uti, _, _ in
            guard let self, let data else { completion(nil); return }
            self.workQueue.async {
                let outURL = self.tempDir.appendingPathComponent(UUID().uuidString + "_" + filename)
                let isHeic = (uti?.lowercased().contains("heic") == true || uti?.lowercased().contains("heif") == true)
                if isHeic && self.settings.convertHeicToJpeg, let jpeg = self.convertToJPEG(data: data) {
                    do {
                        try jpeg.write(to: outURL)
                        completion(outURL)
                        return
                    } catch {}
                }
                do {
                    try data.write(to: outURL)
                    completion(outURL)
                } catch {
                    completion(nil)
                }
            }
        }
    }

    private func convertToJPEG(data: Data) -> Data? {
        guard let src = CGImageSourceCreateWithData(data as CFData, nil),
              let cg = CGImageSourceCreateImageAtIndex(src, 0, nil) else { return nil }
        let props = CGImageSourceCopyPropertiesAtIndex(src, 0, nil) as? [CFString: Any] ?? [:]
        var outProps = props
        outProps[kCGImageDestinationLossyCompressionQuality] = 0.92
        let mutable = NSMutableData()
        guard let dest = CGImageDestinationCreateWithData(mutable, UTType.jpeg.identifier as CFString, 1, nil) else { return nil }
        CGImageDestinationAddImage(dest, cg, outProps as CFDictionary)
        guard CGImageDestinationFinalize(dest) else { return nil }
        return mutable as Data
    }

    private func exportVideo(asset: PHAsset, filename: String, completion: @escaping (URL?) -> Void) {
        let resources = PHAssetResource.assetResources(for: asset)
        guard let res = resources.first(where: { $0.type == .video || $0.type == .fullSizeVideo }) ?? resources.first else {
            completion(nil)
            return
        }
        let outURL = tempDir.appendingPathComponent(UUID().uuidString + "_" + filename)
        let opts = PHAssetResourceRequestOptions()
        opts.isNetworkAccessAllowed = true
        PHAssetResourceManager.default().writeData(for: res, toFile: outURL, options: opts) { err in
            completion(err == nil ? outURL : nil)
        }
    }

    private func startUploadTask(asset: PHAsset, filename: String, fileURL: URL?) {
        workQueue.async {
            guard let fileURL, let base = self.settings.normalizedBaseURL else {
                self.log("Nu am putut exporta \(filename)", isError: true)
                self.activeTaskCount = max(0, self.activeTaskCount - 1)
                DispatchQueue.main.async { self.pendingCount = max(0, self.pendingCount - 1) }
                self.pumpQueue()
                return
            }
            var req = URLRequest(url: base.appendingPathComponent("api/upload"))
            req.httpMethod = "POST"
            req.setValue("application/octet-stream", forHTTPHeaderField: "Content-Type")
            req.setValue(self.settings.uploadKey.trimmingCharacters(in: .whitespacesAndNewlines), forHTTPHeaderField: "X-Upload-Key")
            req.setValue(filename, forHTTPHeaderField: "X-Filename")
            req.setValue(asset.localIdentifier, forHTTPHeaderField: "X-Asset-Id")
            if let dt = asset.creationDate {
                req.setValue(String(Int(dt.timeIntervalSince1970)), forHTTPHeaderField: "X-Taken")
            }

            let task = self.bgSession.uploadTask(with: req, fromFile: fileURL)
            let meta = TaskMeta(assetId: asset.localIdentifier, filename: filename, tempPath: fileURL.path)
            if let json = try? JSONEncoder().encode(meta), let str = String(data: json, encoding: .utf8) {
                task.taskDescription = str
            }
            task.resume()
        }
    }

    private func targetFilename(for asset: PHAsset) -> String {
        let df = DateFormatter()
        df.locale = Locale(identifier: "en_US_POSIX")
        df.dateFormat = "yyyyMMdd_HHmmss"
        let stamp = df.string(from: asset.creationDate ?? Date())

        let res = PHAssetResource.assetResources(for: asset).first
        let origExt = (res?.originalFilename as NSString?)?.pathExtension.uppercased() ?? ""
        let ext: String
        if asset.mediaType == .video {
            ext = origExt.isEmpty ? "MOV" : origExt
        } else if (origExt == "HEIC" || origExt == "HEIF" || origExt.isEmpty) && settings.convertHeicToJpeg {
            ext = "JPG"
        } else {
            ext = origExt.isEmpty ? "JPG" : origExt
        }
        return "IMG_\(stamp).\(ext)"
    }

    private func markUploaded(_ assetId: String) {
        uploadedIds.insert(assetId)
        UserDefaults.standard.set(Array(uploadedIds), forKey: uploadedIdsKey)
    }

    private func finishSync(message: String?) {
        DispatchQueue.main.async {
            self.isSyncing = false
            self.currentFile = nil
            self.pendingCount = 0
            self.lastSyncDate = Date()
        }
        if let message { log(message, isError: false) }
        scheduleBackgroundTasks()
    }

    private func log(_ msg: String, isError: Bool) {
        DispatchQueue.main.async {
            if isError { self.lastError = msg }
            self.logs.insert(UploadLogItem(date: Date(), message: msg, isError: isError), at: 0)
            if self.logs.count > 60 { self.logs.removeLast(self.logs.count - 60) }
        }
    }
}

extension UploadManager: URLSessionTaskDelegate, URLSessionDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        workQueue.async {
            let meta: TaskMeta? = task.taskDescription.flatMap { $0.data(using: .utf8) }.flatMap { try? JSONDecoder().decode(TaskMeta.self, from: $0) }
            if let p = meta?.tempPath {
                try? FileManager.default.removeItem(atPath: p)
            }
            let code = (task.response as? HTTPURLResponse)?.statusCode ?? 0
            if let error {
                self.log("Eroare \(meta?.filename ?? ""): \(error.localizedDescription)", isError: true)
            } else if code == 200 || code == 201 {
                if let id = meta?.assetId { self.markUploaded(id) }
                DispatchQueue.main.async { self.uploadedSessionCount += 1 }
                self.log("✓ \(meta?.filename ?? "fișier")", isError: false)
            } else {
                self.log("Eșec \(meta?.filename ?? "") (HTTP \(code))", isError: true)
            }
            self.activeTaskCount = max(0, self.activeTaskCount - 1)
            DispatchQueue.main.async { self.pendingCount = max(0, self.pendingCount - 1) }
            self.pumpQueue()
        }
    }

    func urlSessionDidFinishEvents(forBackgroundURLSession session: URLSession) {
        DispatchQueue.main.async {
            self.backgroundSessionCompletionHandler?()
            self.backgroundSessionCompletionHandler = nil
        }
    }
}

extension UploadManager: PHPhotoLibraryChangeObserver {
    func photoLibraryDidChange(_ changeInstance: PHChange) {
        if settings.autoUploadEnabled {
            syncNow(manual: false)
        }
    }
}

extension UploadManager: CLLocationManagerDelegate {
    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        if settings.autoUploadEnabled && settings.locationWakeEnabled {
            syncNow(manual: false)
        }
    }

    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        updateLocationWake()
    }
}
