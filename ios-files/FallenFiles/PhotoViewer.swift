import SwiftUI

struct PhotoSession: Identifiable {
    let id = UUID()
    let photos: [FileEntry]
    let startIndex: Int
}

struct PhotoViewerSheet: View {
    let session: PhotoSession
    @Environment(\.dismiss) private var dismiss
    @State private var index: Int
    @State private var shareURL: URL?

    init(session: PhotoSession) {
        self.session = session
        _index = State(initialValue: session.startIndex)
    }

    private var current: FileEntry {
        session.photos[min(max(0, index), session.photos.count - 1)]
    }

    var body: some View {
        ZStack(alignment: .top) {
            Color.black.ignoresSafeArea()

            TabView(selection: $index) {
                ForEach(Array(session.photos.enumerated()), id: \.element.id) { idx, entry in
                    ZoomablePhotoPage(entry: entry) { loadedURL in
                        if idx == index { shareURL = loadedURL }
                    }
                    .tag(idx)
                }
            }
            .tabViewStyle(.page(indexDisplayMode: .never))
            .ignoresSafeArea()

            HStack(spacing: 12) {
                Button {
                    dismiss()
                } label: {
                    Image(systemName: "xmark")
                        .font(.system(size: 16, weight: .bold))
                        .foregroundColor(.white)
                        .frame(width: 36, height: 36)
                        .background(.ultraThinMaterial, in: Circle())
                }

                VStack(alignment: .leading, spacing: 1) {
                    Text(current.name)
                        .font(.subheadline.weight(.semibold))
                        .foregroundColor(.white)
                        .lineLimit(1)
                    Text("\(index + 1) / \(session.photos.count) · \(current.formattedSize)")
                        .font(.caption2)
                        .foregroundColor(.white.opacity(0.75))
                }

                Spacer()

                if let shareURL {
                    ShareLink(item: shareURL) {
                        Image(systemName: "square.and.arrow.up")
                            .font(.system(size: 16, weight: .semibold))
                            .foregroundColor(.white)
                            .frame(width: 36, height: 36)
                            .background(.ultraThinMaterial, in: Circle())
                    }
                }
            }
            .padding(.horizontal, 14)
            .padding(.top, 10)
            .padding(.bottom, 10)
            .background(
                LinearGradient(colors: [.black.opacity(0.65), .clear], startPoint: .top, endPoint: .bottom)
                    .ignoresSafeArea(edges: .top)
            )
        }
        .onChange(of: index) { _ in shareURL = nil }
    }
}

private struct ZoomablePhotoPage: View {
    let entry: FileEntry
    let onLoaded: (URL) -> Void

    @State private var image: UIImage?
    @State private var errorMsg: String?
    @State private var scale: CGFloat = 1.0
    @State private var lastScale: CGFloat = 1.0

    var body: some View {
        ZStack {
            if let image {
                Image(uiImage: image)
                    .resizable()
                    .scaledToFit()
                    .scaleEffect(scale)
                    .gesture(
                        MagnificationGesture()
                            .onChanged { val in
                                scale = min(max(1.0, lastScale * val), 6.0)
                            }
                            .onEnded { _ in
                                lastScale = scale
                            }
                    )
                    .onTapGesture(count: 2) {
                        withAnimation(.easeInOut(duration: 0.2)) {
                            scale = scale > 1.1 ? 1.0 : 2.8
                            lastScale = scale
                        }
                    }
            } else if let errorMsg {
                Text(errorMsg).foregroundColor(.red).padding()
            } else {
                ProgressView().tint(.white)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .task {
            do {
                let url = try await FilesAPI.shared.downloadToCache(entry: entry)
                let img = UIImage(contentsOfFile: url.path)
                await MainActor.run {
                    if let img {
                        self.image = img
                        onLoaded(url)
                    } else {
                        self.errorMsg = "Nu pot afișa imaginea"
                    }
                }
            } catch {
                await MainActor.run { self.errorMsg = error.localizedDescription }
            }
        }
    }
}
