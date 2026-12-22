#if DEBUG
import UIKit
import WebKit

/// The contract's section 5: write what the page looks like to a folder, then quit.
final class SelfCheck {
    private let folder: URL
    private weak var webView: WKWebView?
    private let files: AssetSchemeHandler
    private var evalResult: Any?
    private var evalError: String?

    init(folder: String, webView: WKWebView, files: AssetSchemeHandler) {
        self.folder = URL(fileURLWithPath: folder, isDirectory: true)
        self.webView = webView
        self.files = files
        // A run can never hang, whatever the page or WebKit does.
        DispatchQueue.global().asyncAfter(deadline: .now() + LaunchOptions.selfCheckWait + 34) {
            fputs("selfcheck: gave up\n", stderr)
            exit(2)
        }
    }

    func evaluate(_ script: String) {
        webView?.evaluateJavaScript(script) { [weak self] result, error in
            if let result, JSONSerialization.isValidJSONObject([result]) { self?.evalResult = result }
            // A script whose value cannot be handed back (an element, a promise) still ran.
            if let error = error as NSError?, error.code != WKError.javaScriptResultTypeIsUnsupported.rawValue {
                self?.evalError = error.userInfo["WKJavaScriptExceptionMessage"] as? String ?? error.localizedDescription
            }
        }
    }

    private static let probe = """
    let localStorageWorks = false;
    try {
      localStorage.setItem('rrSelfCheck.probe', '1');
      localStorageWorks = localStorage.getItem('rrSelfCheck.probe') === '1';
      localStorage.removeItem('rrSelfCheck.probe');
    } catch (e) {}
    let wakeLock = false;
    try {
      const lock = await navigator.wakeLock.request('screen');
      wakeLock = !!lock;
      await lock.release();
    } catch (e) {}
    const home = document.querySelector('#way-duo');
    return {
      url: location.href,
      title: document.title,
      isSecureContext: window.isSecureContext,
      hasNative: typeof window.RecRoomNative !== 'undefined',
      native: window.RecRoomNative || null,
      localStorageWorks,
      errors: window.__rrErrors || [],
      homeVisible: !!home && !home.closest('.hidden') && home.getClientRects().length > 0,
      wakeLock,
      viewport: innerWidth + 'x' + innerHeight,
    };
    """

    func run() {
        guard let webView else { return }
        webView.callAsyncJavaScript(Self.probe, arguments: [:], in: nil, in: .page) { [weak self] result in
            guard let self else { return }
            var report: [String: Any] = [:]
            switch result {
            case .success(let value): report = value as? [String: Any] ?? [:]
            case .failure(let error): report["probeError"] = String(describing: error)
            }
            report["failedRequests"] = self.files.failedRequests
            if let evalResult = self.evalResult { report["evalResult"] = evalResult }
            if let evalError = self.evalError { report["evalError"] = evalError }
            self.picture(then: report)
        }
    }

    private func picture(then report: [String: Any]) {
        webView?.takeSnapshot(with: nil) { [folder] image, error in
            var report = report
            var failed = false
            do {
                try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
                if let data = image?.pngData() {
                    try data.write(to: folder.appendingPathComponent("selfcheck.png"))
                } else {
                    report["pictureError"] = error?.localizedDescription ?? "no picture"
                    failed = true
                }
                let json = try JSONSerialization.data(withJSONObject: report, options: [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes])
                try json.write(to: folder.appendingPathComponent("selfcheck.json"))
            } catch {
                fputs("selfcheck: \(error)\n", stderr)
                failed = true
            }
            // A moment for WebKit to put localStorage on disk before the process goes.
            DispatchQueue.main.asyncAfter(deadline: .now() + 1) { exit(failed ? 1 : 0) }
        }
    }
}
#endif
