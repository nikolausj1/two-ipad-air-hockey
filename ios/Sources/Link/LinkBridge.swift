// The page's door to LocalLink: `window.webkit.messageHandlers.recroomLink`.
// Ops and events are in docs/rec-room/CONTRACT-ios.md, section 3.

import UIKit
import WebKit

final class LinkBridge: NSObject, WebBridge, LocalLinkDelegate {
    let name = "recroomLink"

    private let link = LocalLink()
    private weak var webView: WKWebView?

    override init() {
        super.init()
        link.delegate = self
    }

    func attach(to webView: WKWebView) {
        self.webView = webView
    }

    func receive(_ body: Any) {
        guard let op = body as? [String: Any] else { return }
        if op["op"] as? String == "settings" {
            openSettings()
        } else {
            link.handle(op)
        }
    }

    func pageWillLoad() {
        // The old page can no longer say `leave`. Without this its table would stay advertised,
        // and another device could join a room with nobody in it.
        link.handle(["op": "leave"])
        link.handle(["op": "announce"])
        link.handle(["op": "watch", "on": false])
    }

    func appDidBecomeActive() {
        link.appDidBecomeActive()
        // The page cannot see the system's Local Network question close (it is not a visibility
        // change), so it is told: a pairing screen stuck on "turn it on in Settings" looks again.
        MainActor.assumeIsolated {
            webView?.evaluateJavaScript("window.dispatchEvent(new Event('recroomactive'))") { _, _ in }
        }
    }

    func appWillResignActive() {
        link.appWillResignActive()
    }

    func localLink(_ link: LocalLink, event: [String: Any]) {
        // The event holds text from the other device. It travels as an argument, never as part
        // of the source, so it can never run as script.
        MainActor.assumeIsolated {
            webView?.callAsyncJavaScript(
                "window.__recroomLink && window.__recroomLink(ev)",
                arguments: ["ev": event], in: nil, in: .page)
        }
    }

    private func openSettings() {
        MainActor.assumeIsolated {
            guard let url = URL(string: UIApplication.openSettingsURLString) else { return }
            UIApplication.shared.open(url)
        }
    }
}
