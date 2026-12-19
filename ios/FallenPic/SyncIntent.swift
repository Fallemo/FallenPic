import AppIntents
import Foundation

struct SyncFallenPicIntent: AppIntent {
    static var title: LocalizedStringResource = "Sync FallenPic Photos"
    static var description = IntentDescription("Urcă imediat pozele și videoclipurile noi pe serverul FallenPic.")
    static var openAppWhenRun: Bool = false

    func perform() async throws -> some IntentResult & ProvidesDialog {
        await withCheckedContinuation { cont in
            UploadManager.shared.syncNow(manual: true) {
                cont.resume()
            }
        }
        return .result(dialog: "Sincronizarea FallenPic a pornit.")
    }
}

struct FallenPicShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: SyncFallenPicIntent(),
            phrases: [
                "Sync \(.applicationName)",
                "Upload photos with \(.applicationName)"
            ],
            shortTitle: "Sync Photos",
            systemImageName: "icloud.and.arrow.up"
        )
    }
}
