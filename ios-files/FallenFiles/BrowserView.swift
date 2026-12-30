import SwiftUI

struct FolderView: View {
    let path: String
    let title: String

    @ObservedObject private var settings = FilesSettings.shared
    @State private var items: [FileEntry] = []
    @State private var loading = false
    @State private var errorMsg: String?
    @State private var openError: String?
    @State private var searchText = ""
    @State private var searchResults: [FileEntry]?
    @State private var downloadingName: String?
    @State private var previewItem: PreviewItem?
    @State private var photoSession: PhotoSession?
    @State private var videoSession: VideoSession?
    @State private var showSettings = false

    private var displayedItems: [FileEntry] {
        searchResults ?? items
    }

    var body: some View {
        ZStack {
            Group {
                if !settings.isConfigured {
                    VStack(spacing: 14) {
                        Image(systemName: "folder.badge.gearshape")
                            .font(.system(size: 48))
                            .foregroundColor(.accentColor)
                        Text("Configurează serverul FallenFiles")
                            .font(.headline)
                        Button("Deschide setările") { showSettings = true }
                            .buttonStyle(.borderedProminent)
                    }
                } else if loading && items.isEmpty {
                    ProgressView("Se încarcă…")
                } else if let errorMsg, items.isEmpty {
                    VStack(spacing: 12) {
                        Text(errorMsg).foregroundColor(.red).multilineTextAlignment(.center).padding(.horizontal)
                        Button("Reîncearcă") { Task { await load() } }
                    }
                } else if displayedItems.isEmpty {
                    Text(searchResults != nil ? "Nimic găsit" : "Folder gol")
                        .foregroundColor(.secondary)
                } else {
                    List(displayedItems) { entry in
                        if entry.isDir {
                            NavigationLink(value: entry) {
                                FileRow(entry: entry, showPath: searchResults != nil)
                            }
                        } else {
                            Button {
                                openFile(entry)
                            } label: {
                                FileRow(entry: entry, showPath: searchResults != nil)
                            }
                            .foregroundColor(.primary)
                        }
                    }
                    .listStyle(.plain)
                    .refreshable { await load() }
                }
            }

            if let name = downloadingName {
                Color.black.opacity(0.45).ignoresSafeArea()
                VStack(spacing: 12) {
                    ProgressView().scaleEffect(1.2)
                    Text("Se descarcă \(name)…")
                        .font(.subheadline)
                        .lineLimit(1)
                }
                .padding(20)
                .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 14))
                .padding(.horizontal, 32)
            }
        }
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(path.isEmpty ? .large : .inline)
        .searchable(text: $searchText, prompt: "Caută fișiere pe NAS…")
        .onChange(of: searchText) { q in
            let trimmed = q.trimmingCharacters(in: .whitespacesAndNewlines)
            if trimmed.count < 2 {
                searchResults = nil
            } else {
                Task {
                    try? await Task.sleep(nanoseconds: 250_000_000)
                    guard searchText.trimmingCharacters(in: .whitespacesAndNewlines) == trimmed else { return }
                    if let res = try? await FilesAPI.shared.search(query: trimmed) {
                        searchResults = res
                    }
                }
            }
        }
        .toolbar {
            if path.isEmpty {
                ToolbarItem(placement: .navigationBarTrailing) {
                    Button { showSettings = true } label: {
                        Image(systemName: "gearshape")
                    }
                }
            }
        }
        .alert("Nu pot deschide fișierul", isPresented: Binding(
            get: { openError != nil },
            set: { if !$0 { openError = nil } }
        )) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(openError ?? "")
        }
        .sheet(isPresented: $showSettings) {
            FilesSettingsView()
        }
        .onChange(of: showSettings) { shown in
            if !shown && settings.isConfigured {
                Task { await load() }
            }
        }
        .sheet(item: $previewItem) { item in
            QuickLookPreview(url: item.url) { previewItem = nil }
                .ignoresSafeArea()
        }
        .fullScreenCover(item: $photoSession) { session in
            PhotoViewerSheet(session: session)
        }
        .fullScreenCover(item: $videoSession) { session in
            VideoPlayerSheet(session: session)
        }
        .task {
            if settings.isConfigured && items.isEmpty {
                await load()
            } else if !settings.isConfigured && path.isEmpty {
                showSettings = true
            }
        }
    }

    private func load() async {
        loading = true
        errorMsg = nil
        do {
            items = try await FilesAPI.shared.list(path: path)
        } catch {
            errorMsg = error.localizedDescription
        }
        loading = false
    }

    private func openFile(_ entry: FileEntry) {
        if entry.isImage {
            let photos = displayedItems.filter { $0.isImage }
            let idx = photos.firstIndex(where: { $0.id == entry.id }) ?? 0
            photoSession = PhotoSession(photos: photos.isEmpty ? [entry] : photos, startIndex: idx)
            return
        }
        if entry.isStreamableVideo {
            videoSession = VideoSession(entry: entry)
            return
        }
        downloadingName = entry.name
        Task {
            do {
                let localURL = try await FilesAPI.shared.downloadToCache(entry: entry)
                await MainActor.run {
                    downloadingName = nil
                    previewItem = PreviewItem(url: localURL)
                }
            } catch {
                await MainActor.run {
                    downloadingName = nil
                    openError = error.localizedDescription
                }
            }
        }
    }
}

struct FileRow: View {
    let entry: FileEntry
    let showPath: Bool

    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: entry.iconName)
                .font(.title3)
                .foregroundColor(entry.iconColor)
                .frame(width: 28)
            VStack(alignment: .leading, spacing: 2) {
                Text(entry.name)
                    .font(.body)
                    .lineLimit(2)
                if showPath {
                    Text(entry.path)
                        .font(.caption2)
                        .foregroundColor(.secondary)
                        .lineLimit(1)
                } else {
                    Text(entry.isDir ? entry.formattedDate : "\(entry.formattedSize) · \(entry.formattedDate)")
                        .font(.caption)
                        .foregroundColor(.secondary)
                }
            }
        }
        .padding(.vertical, 3)
    }
}
