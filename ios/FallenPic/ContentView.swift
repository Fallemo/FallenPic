import SwiftUI

struct ContentView: View {
    @ObservedObject var settings = Settings.shared
    @ObservedObject var uploader = UploadManager.shared
    @ObservedObject var lock = BiometricLock.shared
    @State private var showUploadSheet = false
    @State private var reloadTrigger = 0

    var body: some View {
        ZStack(alignment: .bottomTrailing) {
            if let url = settings.normalizedBaseURL {
                WebView(url: url, reloadTrigger: $reloadTrigger)
                    .ignoresSafeArea(edges: .bottom)
            } else {
                VStack(spacing: 12) {
                    Text("URL server invalid").font(.headline)
                    Button("Deschide setările") { showUploadSheet = true }
                }
            }

            Button {
                showUploadSheet = true
            } label: {
                HStack(spacing: 6) {
                    Image(systemName: uploader.isSyncing ? "arrow.triangle.2.circlepath" : "icloud.and.arrow.up")
                        .font(.system(size: 15, weight: .semibold))
                    if uploader.pendingCount > 0 {
                        Text("\(uploader.pendingCount)")
                            .font(.caption.bold())
                    }
                }
                .foregroundColor(.white)
                .padding(.horizontal, 12)
                .padding(.vertical, 9)
                .background(.ultraThinMaterial, in: Capsule())
                .overlay(Capsule().stroke(Color.white.opacity(0.18), lineWidth: 1))
                .shadow(color: .black.opacity(0.4), radius: 6, y: 2)
            }
            .padding(.trailing, 16)
            .padding(.bottom, 22)

            if !lock.isUnlocked {
                LockOverlayView(lock: lock)
                    .transition(.opacity)
            }
        }
        .background(Color(red: 0.055, green: 0.063, blue: 0.075).ignoresSafeArea())
        .sheet(isPresented: $showUploadSheet) {
            UploadSettingsView()
        }
        .onAppear {
            if !lock.isUnlocked {
                lock.authenticate()
            } else if !settings.isConfigured {
                showUploadSheet = true
            }
        }
        .onChange(of: lock.isUnlocked) { unlocked in
            if unlocked && !settings.isConfigured {
                showUploadSheet = true
            }
        }
    }
}
