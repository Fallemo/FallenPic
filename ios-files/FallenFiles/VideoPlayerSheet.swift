import SwiftUI
import AVKit

struct VideoSession: Identifiable {
    let id = UUID()
    let entry: FileEntry
}

struct VideoPlayerSheet: View {
    let session: VideoSession
    @Environment(\.dismiss) private var dismiss
    @State private var player: AVPlayer?
    @State private var errorMsg: String?

    var body: some View {
        ZStack(alignment: .topLeading) {
            Color.black.ignoresSafeArea()
            if let player {
                AVPlayerRepresentable(player: player)
                    .ignoresSafeArea()
            } else if let errorMsg {
                Text(errorMsg)
                    .foregroundColor(.red)
                    .multilineTextAlignment(.center)
                    .padding()
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                ProgressView().tint(.white)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            }

            Button {
                player?.pause()
                dismiss()
            } label: {
                Image(systemName: "xmark")
                    .font(.system(size: 16, weight: .bold))
                    .foregroundColor(.white)
                    .frame(width: 36, height: 36)
                    .background(.ultraThinMaterial, in: Circle())
            }
            .padding(.leading, 14)
            .padding(.top, 12)
        }
        .task {
            do {
                let url = try await FilesAPI.shared.streamURL(for: session.entry)
                guard !Task.isCancelled else { return }
                let p = AVPlayer(url: url)
                player = p
                p.play()
            } catch {
                if !Task.isCancelled { errorMsg = error.localizedDescription }
            }
        }
        .onDisappear {
            player?.pause()
            player = nil
        }
    }
}

private struct AVPlayerRepresentable: UIViewControllerRepresentable {
    let player: AVPlayer

    func makeUIViewController(context: Context) -> AVPlayerViewController {
        let vc = AVPlayerViewController()
        vc.player = player
        vc.allowsPictureInPicturePlayback = true
        return vc
    }

    func updateUIViewController(_ uiViewController: AVPlayerViewController, context: Context) {}
}
