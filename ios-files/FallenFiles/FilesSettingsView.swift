import SwiftUI

struct FilesSettingsView: View {
    @ObservedObject var settings = FilesSettings.shared
    @Environment(\.dismiss) private var dismiss

    @State private var testing = false
    @State private var statusMsg: String?
    @State private var statusIsError = false
    @State private var cacheText = ""

    var body: some View {
        NavigationView {
            Form {
                Section("Server FallenFiles") {
                    TextField("http://192.168.1.10:8097", text: $settings.serverURL)
                        .keyboardType(.URL)
                        .autocapitalization(.none)
                        .disableAutocorrection(true)
                    SecureField("Cheie acces (FF_KEY)", text: $settings.apiKey)
                        .autocapitalization(.none)
                        .disableAutocorrection(true)
                    Button {
                        testing = true
                        statusMsg = nil
                        Task {
                            do {
                                let roots = try await FilesAPI.shared.ping()
                                await MainActor.run {
                                    testing = false
                                    statusIsError = false
                                    statusMsg = "Conectat ✓ (\(roots.joined(separator: ", ")))"
                                }
                            } catch {
                                await MainActor.run {
                                    testing = false
                                    statusIsError = true
                                    statusMsg = error.localizedDescription
                                }
                            }
                        }
                    } label: {
                        HStack {
                            Text("Testează conexiunea")
                            if testing { Spacer(); ProgressView() }
                        }
                    }
                    .disabled(!settings.isConfigured || testing)
                    if let statusMsg {
                        Text(statusMsg)
                            .font(.caption)
                            .foregroundColor(statusIsError ? .red : .green)
                    }
                }

                Section("Securitate") {
                    Toggle("Cere Face ID la deschidere", isOn: $settings.faceIdEnabled)
                        .onChange(of: settings.faceIdEnabled) { enabled in
                            if !enabled { FilesAuthLock.shared.isUnlocked = true }
                        }
                }

                Section("Cache local (documente deschise)") {
                    HStack {
                        Text("Spațiu ocupat")
                        Spacer()
                        Text(cacheText).foregroundColor(.secondary)
                    }
                    Button("Golește cache-ul", role: .destructive) {
                        FilesAPI.shared.clearCache()
                        refreshCacheSize()
                    }
                }
            }
            .navigationTitle("Setări")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Gata") { dismiss() }
                }
            }
            .onAppear(perform: refreshCacheSize)
        }
    }

    private func refreshCacheSize() {
        cacheText = ByteCountFormatter.string(fromByteCount: FilesAPI.shared.cacheSizeBytes(), countStyle: .file)
    }
}
