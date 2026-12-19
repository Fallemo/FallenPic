import SwiftUI
import BackgroundTasks

final class AppDelegate: NSObject, UIApplicationDelegate {
    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        BGTaskScheduler.shared.register(forTaskWithIdentifier: UploadManager.bgProcessingId, using: nil) { task in
            self.handleBgTask(task)
        }
        BGTaskScheduler.shared.register(forTaskWithIdentifier: UploadManager.bgRefreshId, using: nil) { task in
            self.handleBgTask(task)
        }
        UploadManager.shared.startObservers()
        if launchOptions?[.location] != nil {
            UploadManager.shared.syncNow(manual: false)
        }
        return true
    }

    func application(_ application: UIApplication, handleEventsForBackgroundURLSession identifier: String, completionHandler: @escaping () -> Void) {
        if identifier == UploadManager.bgSessionId {
            UploadManager.shared.backgroundSessionCompletionHandler = completionHandler
        } else {
            completionHandler()
        }
    }

    private func handleBgTask(_ task: BGTask) {
        UploadManager.shared.scheduleBackgroundTasks()
        task.expirationHandler = {
            task.setTaskCompleted(success: false)
        }
        UploadManager.shared.syncNow(manual: false) {
            task.setTaskCompleted(success: true)
        }
    }
}

@main
struct FallenPicApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) var appDelegate
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            ContentView()
                .preferredColorScheme(.dark)
                .onOpenURL { url in
                    if url.scheme == "fallenpic", url.host == "sync" {
                        UploadManager.shared.syncNow(manual: true)
                    }
                }
        }
        .onChange(of: scenePhase) { phase in
            if phase == .active {
                BiometricLock.shared.authenticate()
                UploadManager.shared.syncNow(manual: false)
            } else if phase == .background {
                BiometricLock.shared.lockIfNeeded()
                UploadManager.shared.scheduleBackgroundTasks()
            }
        }
    }
}
