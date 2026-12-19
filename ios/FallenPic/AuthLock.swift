import SwiftUI
import LocalAuthentication

final class BiometricLock: ObservableObject {
    static let shared = BiometricLock()

    @Published var isUnlocked: Bool
    @Published var authError: String?
    private var authenticating = false

    private init() {
        self.isUnlocked = !Settings.shared.faceIdEnabled
    }

    func lockIfNeeded() {
        if Settings.shared.faceIdEnabled {
            isUnlocked = false
            authError = nil
        } else {
            isUnlocked = true
        }
    }

    func authenticate() {
        guard Settings.shared.faceIdEnabled else {
            isUnlocked = true
            return
        }
        guard !isUnlocked, !authenticating else { return }
        authenticating = true
        authError = nil

        let ctx = LAContext()
        var err: NSError?
        let policy: LAPolicy = .deviceOwnerAuthentication
        guard ctx.canEvaluatePolicy(policy, error: &err) else {
            authenticating = false
            isUnlocked = true
            return
        }

        ctx.evaluatePolicy(policy, localizedReason: "Deblochează FallenPic") { [weak self] ok, error in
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

struct LockOverlayView: View {
    @ObservedObject var lock: BiometricLock

    var body: some View {
        ZStack {
            Color(red: 0.055, green: 0.063, blue: 0.075).ignoresSafeArea()
            VStack(spacing: 18) {
                Image(systemName: "faceid")
                    .font(.system(size: 54))
                    .foregroundColor(Color(red: 0.43, green: 0.66, blue: 1.0))
                Text("FallenPic")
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
