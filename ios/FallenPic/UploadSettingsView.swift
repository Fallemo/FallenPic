import SwiftUI
import Photos

struct UploadSettingsView: View {
    @ObservedObject var settings = Settings.shared
    @ObservedObject var uploader = UploadManager.shared
    @Environment(\.dismiss) private var dismiss

    @State private var photoAuth = PHPhotoLibrary.authorizationStatus(for: .readWrite)
    @State private var testStatus: String?
    @State private var testIsError = false
    @State private var testing = false

    var body: some View {
        NavigationView {
            Form {
                Section("Stare Camera Uploads") {
                    HStack {
                        Label(uploader.isSyncing ? "Se încarcă…" : "Pregătit",
                              systemImage: uploader.isSyncing ? "arrow.triangle.2.circlepath" : "checkmark.icloud")
                        Spacer()
                        if uploader.pendingCount > 0 {
                            Text("\(uploader.pendingCount) rămase")
                                .foregroundColor(.secondary)
                        }
                    }
                    if let cur = uploader.currentFile {
                        Text("Acum: \(cur)")
                            .font(.caption)
                            .foregroundColor(.secondary)
                    }
                    if let last = uploader.lastSyncDate {
                        Text("Ultima verificare: \(last.formatted(date: .omitted, time: .standard))")
                            .font(.caption)
                            .foregroundColor(.secondary)
                    }
                    if let err = uploader.lastError {
                        Text(err)
                            .font(.caption)
                            .foregroundColor(.red)
                    }
                    Button {
                        if photoAuth != .authorized && photoAuth != .limited {
                            uploader.requestPhotoPermission { ok in
                                photoAuth = PHPhotoLibrary.authorizationStatus(for: .readWrite)
                                if ok { uploader.syncNow(manual: true) }
                            }
                        } else {
                            uploader.syncNow(manual: true)
                        }
                    } label: {
                        Label("Sincronizează acum", systemImage: "icloud.and.arrow.up")
                    }
                    .disabled(!settings.isConfigured || uploader.isSyncing)
                }

                Section("Server FallenPic") {
                    TextField("https://photos.example.com", text: $settings.serverURL)
                        .keyboardType(.URL)
                        .autocapitalization(.none)
                        .disableAutocorrection(true)
                    SecureField("Cheie upload (FP_UPLOAD_KEY)", text: $settings.uploadKey)
                        .autocapitalization(.none)
                        .disableAutocorrection(true)
                    Button {
                        testing = true
                        testStatus = nil
                        uploader.testConnection { res in
                            testing = false
                            switch res {
                            case .success(let n):
                                testIsError = false
                                testStatus = "Conectat ✓ (\(n) fișiere în istoric)"
                            case .failure(let e):
                                testIsError = true
                                testStatus = e.localizedDescription
                            }
                        }
                    } label: {
                        HStack {
                            Text("Testează conexiunea")
                            if testing { Spacer(); ProgressView() }
                        }
                    }
                    .disabled(!settings.isConfigured || testing)
                    if let testStatus {
                        Text(testStatus)
                            .font(.caption)
                            .foregroundColor(testIsError ? .red : .green)
                    }
                }

                Section("Securitate") {
                    Toggle("Cere Face ID la deschidere", isOn: $settings.faceIdEnabled)
                        .onChange(of: settings.faceIdEnabled) { enabled in
                            if !enabled { BiometricLock.shared.isUnlocked = true }
                        }
                }

                Section("Opțiuni upload") {
                    Toggle("Upload automat", isOn: $settings.autoUploadEnabled)
                        .onChange(of: settings.autoUploadEnabled) { _ in uploader.updateLocationWake() }
                    Toggle("Doar pe Wi-Fi", isOn: $settings.wifiOnly)
                    Toggle("Include videoclipuri", isOn: $settings.includeVideos)
                    Toggle("Convertește HEIC → JPG (pt. Windows)", isOn: $settings.convertHeicToJpeg)
                    Toggle("Trezește în fundal la schimbare locație", isOn: $settings.locationWakeEnabled)
                        .onChange(of: settings.locationWakeEnabled) { _ in uploader.updateLocationWake() }
                    DatePicker("Urcă poze de la", selection: $settings.syncFromDate, displayedComponents: [.date, .hourAndMinute])
                }

                Section("Upload imediat după ce faci poză") {
                    Text("În aplicația Apple Shortcuts → Automation → + → App → Camera → Is Closed → Run Immediately → adaugă acțiunea „Sync FallenPic Photos”. Pozele vor ajunge pe NAS (și pe PC) imediat după ce închizi Camera.")
                        .font(.caption)
                        .foregroundColor(.secondary)
                }

                if !uploader.logs.isEmpty {
                    Section("Activitate recentă") {
                        ForEach(uploader.logs.prefix(20)) { item in
                            HStack {
                                Text(item.message)
                                    .font(.caption)
                                    .foregroundColor(item.isError ? .red : .primary)
                                Spacer()
                                Text(item.date.formatted(date: .omitted, time: .shortened))
                                    .font(.caption2)
                                    .foregroundColor(.secondary)
                            }
                        }
                    }
                }
            }
            .navigationTitle("Camera Uploads")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Gata") { dismiss() }
                }
            }
        }
    }
}
