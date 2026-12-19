import SwiftUI

@main
struct FallenFilesApp: App {
    @ObservedObject private var lock = FilesAuthLock.shared
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            ZStack {
                NavigationStack {
                    FolderView(path: "", title: "FallenFiles")
                        .navigationDestination(for: FileEntry.self) { entry in
                            FolderView(path: entry.path, title: entry.name)
                        }
                }
                if !lock.isUnlocked {
                    FilesLockOverlay(lock: lock)
                        .transition(.opacity)
                }
            }
            .preferredColorScheme(.dark)
            .onAppear {
                if !lock.isUnlocked {
                    lock.authenticate()
                }
            }
        }
        .onChange(of: scenePhase) { phase in
            if phase == .active {
                FilesAuthLock.shared.authenticate()
            } else if phase == .background {
                FilesAuthLock.shared.lockIfNeeded()
            }
        }
    }
}
