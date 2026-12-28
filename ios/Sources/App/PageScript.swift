import UIKit
import WebKit

/// The script that runs at document start, before any of the page's own.
enum PageScript {
    static func make(hasLink: Bool, hasStore: Bool) -> WKUserScript {
        WKUserScript(source: source(hasLink: hasLink, hasStore: hasStore), injectionTime: .atDocumentStart, forMainFrameOnly: true)
    }

    private static func source(hasLink: Bool, hasStore: Bool) -> String {
        let info = Bundle.main.infoDictionary ?? [:]
        let native: [String: Any] = [
            "platform": "ios",
            "app": info["CFBundleShortVersionString"] as? String ?? "",
            "build": info["CFBundleVersion"] as? String ?? "",
            "idiom": idiom,
            "model": model,
            "link": hasLink,
            "store": hasStore,
        ]
        let json = (try? JSONSerialization.data(withJSONObject: native, options: [.sortedKeys]))
            .flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
        return "window.RecRoomNative = \(json);\n" + body
    }

    private static var idiom: String {
        #if targetEnvironment(macCatalyst)
        return "mac"
        #else
        return UIDevice.current.userInterfaceIdiom == .phone ? "phone" : "pad"
        #endif
    }

    /// hw.machine, for example "iPad13,18".
    private static var model: String {
        var size = 0
        guard sysctlbyname("hw.machine", nil, &size, nil, 0) == 0, size > 0 else { return "" }
        var buffer = [CChar](repeating: 0, count: size)
        guard sysctlbyname("hw.machine", &buffer, &size, nil, 0) == 0 else { return "" }
        return String(cString: buffer)
    }

    private static let body = """
    (() => {
      // Errors, kept for the self-check.
      const errors = (window.__rrErrors = []);
      window.addEventListener('error', (e) => {
        if (e.message) errors.push(`${e.message} (${e.filename || ''}:${e.lineno || 0})`);
      });
      window.addEventListener('unhandledrejection', (e) => {
        const r = e.reason;
        errors.push('unhandledrejection: ' + String((r && (r.stack || r.message)) || r));
      });

      // The app's idle timer keeps the screen on; this stands in for the browser's wake lock.
      const request = async (type = 'screen') => {
        const sentinel = new EventTarget();
        sentinel.type = type;
        sentinel.released = false;
        sentinel.onrelease = null;
        sentinel.release = async () => {
          if (sentinel.released) return;
          sentinel.released = true;
          const event = new Event('release');
          sentinel.dispatchEvent(event);
          if (sentinel.onrelease) sentinel.onrelease(event);
        };
        return sentinel;
      };
      Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request } });

      // No long-press callout and no text selection, except where text is typed.
      const style = document.createElement('style');
      style.textContent =
        '*:not(input):not(textarea){-webkit-user-select:none!important;user-select:none!important;' +
        '-webkit-touch-callout:none!important}' +
        'input,textarea{-webkit-user-select:text!important;user-select:text!important}';
      document.documentElement.appendChild(style);
    })();
    """
}
