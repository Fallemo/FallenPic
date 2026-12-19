import SwiftUI
import LocalAuthentication

final class FilesAuthLock: ObservableObject {
    static let shared = FilesAuthLock()

    @Published var isUnlocked: Bool
    @Published var authError: String?
    private var authenticating = false

    private init() {
        self.isUnlocked = !FilesSettings.shared.faceIdEnabled
    }

    func lockIfNeeded() {
        if FilesSettings.shared.faceIdEnabled {
            isUnlocked = false
            authError = nil
        } else {
            isUnlocked = true
        }
    }

    func authenticate() {
        guard FilesSettings.shared.faceIdEnabled else {
            isUnlocked = true
            return
        }
        guard !isUnlocked, !authenticating else { return }
        authenticating = true
        authError = nil

        let ctx = LAContext()
        var err: NSError?
        guard ctx.canEvaluatePolicy(.deviceOwnerAuthentication, error: &err) else {
            authenticating = false
            isUnlocked = true
            return
        }

        ctx.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: "Deblochează FallenFiles") { [weak self] ok, error in
            DispatchQueue.main.async {
                guard let self else { return }
                self.authenticating = false
                if ok {
                    self.isUnlocked = true
                    self.authError = nil
                } else {
                    self.authError = (error as? LAError)?.code == .userCancel ? nil : error?.localizedDescription
                }
            }
        }
    }
}

struct FilesLockOverlay: View {
    @ObservedObject var lock: FilesAuthLock

    var body: some View {
        ZStack {
            Color(red: 0.055, green: 0.063, blue: 0.075).ignoresSafeArea()
            VStack(spacing: 18) {
                Image(systemName: "faceid")
                    .font(.system(size: 54))
                    .foregroundColor(Color(red: 0.43, green: 0.66, blue: 1.0))
                Text("FallenFiles")
                    .font(.title2.bold())
                    .foregroundColor(.white)
                if let err = lock.authError {
                    Text(err)
                        .font(.caption)
                        .foregroundColor(.red)
                        .multilineTextAlignment(.center)
                        .padding(.horizontal, 32)
                }
                Button {
                    lock.authenticate()
                } label: {
                    Label("Deblochează cu Face ID", systemImage: "lock.open.fill")
                        .font(.headline)
                        .foregroundColor(.white)
                        .padding(.horizontal, 22)
                        .padding(.vertical, 12)
                        .background(Color(red: 0.43, green: 0.66, blue: 1.0), in: Capsule())
                }
                .padding(.top, 6)
            }
        }
    }
}
