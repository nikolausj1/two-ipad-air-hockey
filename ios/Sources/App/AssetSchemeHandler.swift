import WebKit

/// Serves the app's bundled `web/` folder as `recroom-app://local/...`.
///
/// All calls on a `WKURLSchemeTask` happen on the main thread; only the file read is moved off it.
/// A task WebKit has stopped is never called again.
final class AssetSchemeHandler: NSObject, WKURLSchemeHandler {
    static let scheme = "recroom-app"
    static let host = "local"

    /// Every path that could not be served, for the self-check.
    private(set) var failedRequests: [String] = []

    private let root: URL
    private let queue = DispatchQueue(label: "com.levelup.recroom.files", qos: .userInitiated)
    private var live: Set<ObjectIdentifier> = []

    private static let types: [String: String] = [
        "js": "text/javascript; charset=utf-8", "mjs": "text/javascript; charset=utf-8",
        "css": "text/css; charset=utf-8", "html": "text/html; charset=utf-8",
        "json": "application/json; charset=utf-8", "webmanifest": "application/manifest+json; charset=utf-8",
        "svg": "image/svg+xml", "jpg": "image/jpeg", "jpeg": "image/jpeg", "png": "image/png",
        "webp": "image/webp", "mp3": "audio/mpeg", "wav": "audio/wav", "flac": "audio/flac", "mp4": "video/mp4",
        "woff2": "font/woff2", "ttf": "font/ttf",
    ]

    override init() {
        let resources = Bundle.main.resourceURL ?? Bundle.main.bundleURL
        root = resources.appendingPathComponent("web", isDirectory: true).standardizedFileURL
        super.init()
    }

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        let id = ObjectIdentifier(task)
        live.insert(id)
        let url = task.request.url
        queue.async { [weak self] in
            guard let self else { return }
            let found = url.flatMap { self.read($0) }
            DispatchQueue.main.async {
                guard self.live.remove(id) != nil else { return }
                self.answer(task, url: url, found: found)
            }
        }
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {
        live.remove(ObjectIdentifier(task))
    }

    private func answer(_ task: WKURLSchemeTask, url: URL?, found: (data: Data, type: String)?) {
        guard let url else {
            task.didFailWithError(URLError(.badURL))
            return
        }
        if found == nil { failedRequests.append(url.path) }
        let body = found?.data ?? Data("Not found".utf8)
        let response = HTTPURLResponse(url: url, statusCode: found == nil ? 404 : 200, httpVersion: "HTTP/1.1", headerFields: [
            "Content-Type": found?.type ?? "text/plain; charset=utf-8",
            "Content-Length": String(body.count),
            "Cache-Control": "no-cache",
        ])!
        task.didReceive(response)
        task.didReceive(body)
        task.didFinish()
    }

    /// The file for a URL, or nil when there is none or the path would leave `web/`.
    private func read(_ url: URL) -> (data: Data, type: String)? {
        guard url.host == Self.host else { return nil }
        let parts = url.path.split(separator: "/").map(String.init)
        guard !parts.contains(where: { $0 == ".." || $0 == "." || $0.contains("\0") }) else { return nil }
        var file = parts.reduce(root) { $0.appendingPathComponent($1) }.standardizedFileURL
        var isDirectory: ObjCBool = false
        guard FileManager.default.fileExists(atPath: file.path, isDirectory: &isDirectory) else { return nil }
        if isDirectory.boolValue { file.appendPathComponent("index.html") }
        let inside = file.resolvingSymlinksInPath().path
        guard inside.hasPrefix(root.resolvingSymlinksInPath().path + "/"),
              let data = try? Data(contentsOf: file) else { return nil }
        let type = Self.types[file.pathExtension.lowercased()] ?? "application/octet-stream"
        return (data, type)
    }
}
