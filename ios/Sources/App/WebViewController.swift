import UIKit
import WebKit

/// The whole app: one web view showing the bundled game, plus the native bridges.
final class WebViewController: UIViewController {
    private let files = AssetSchemeHandler()
    private let bridges = Bridges.make()
    private var webView: WKWebView!
    private var isActive = false
    private var splash: SplashView?
    private var splashAsked = false
    #if DEBUG
    private var selfCheck: SelfCheck?
    private var didScheduleChecks = false
    #endif

    private var startURL: URL {
        var address = "\(AssetSchemeHandler.scheme)://\(AssetSchemeHandler.host)/recroom/index.html"
        if let query = LaunchOptions.query, !query.isEmpty {
            let allowed = CharacterSet.urlQueryAllowed.union(CharacterSet(charactersIn: "%"))
            address += "?" + (query.addingPercentEncoding(withAllowedCharacters: allowed) ?? "")
        }
        return URL(string: address)!
    }

    override var prefersStatusBarHidden: Bool { true }
    override var prefersHomeIndicatorAutoHidden: Bool { true }
    override var preferredScreenEdgesDeferringSystemGestures: UIRectEdge { .all }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .launchBackground

        let configuration = WKWebViewConfiguration()
        configuration.setURLSchemeHandler(files, forURLScheme: AssetSchemeHandler.scheme)
        configuration.allowsInlineMediaPlayback = true
        configuration.mediaTypesRequiringUserActionForPlayback = []
        configuration.userContentController.addUserScript(
            PageScript.make(
                hasLink: bridges.contains { $0.name == "recroomLink" },
                hasStore: bridges.contains { $0.name == "recroomStore" }))
        for bridge in bridges {
            configuration.userContentController.add(BridgeRelay(bridge), name: bridge.name)
        }

        webView = WKWebView(frame: view.bounds, configuration: configuration)
        webView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.isOpaque = false
        webView.backgroundColor = .launchBackground
        webView.underPageBackgroundColor = .launchBackground
        webView.scrollView.backgroundColor = .launchBackground
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.scrollView.bounces = false
        webView.scrollView.alwaysBounceVertical = false
        webView.scrollView.alwaysBounceHorizontal = false
        webView.allowsLinkPreview = false
        #if DEBUG
        if #available(iOS 16.4, *) { webView.isInspectable = true }
        #endif
        view.addSubview(webView)

        // The opening plays over the page while it loads, then lands on the page's own band.
        let splash = SplashView(frame: view.bounds)
        splash.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(splash)
        self.splash = splash
        // Whatever happens to the page, the splash never stays in the way.
        DispatchQueue.main.asyncAfter(deadline: .now() + 8) { [weak self] in self?.endSplash(on: nil) }

        #if DEBUG
        if let folder = LaunchOptions.splashShotsFolder {
            let shots = SplashShots(folder: folder, view: view)
            splash.onBegin = { shots.start() }
        }
        if let folder = LaunchOptions.selfCheckFolder {
            selfCheck = SelfCheck(folder: folder, webView: webView, files: files)
        }
        #endif

        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(becameActive), name: UIApplication.didBecomeActiveNotification, object: nil)
        center.addObserver(self, selector: #selector(willResignActive), name: UIApplication.willResignActiveNotification, object: nil)

        for bridge in bridges { bridge.attach(to: webView) }
        webView.load(URLRequest(url: startURL))
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        setNeedsUpdateOfScreenEdgesDeferringSystemGestures()
        setNeedsUpdateOfHomeIndicatorAutoHidden()
        // In case the app was already in front before the observer above was added.
        if UIApplication.shared.applicationState == .active { becameActive() }
    }

    @objc private func becameActive() {
        UIApplication.shared.isIdleTimerDisabled = true
        guard !isActive else { return }
        isActive = true
        for bridge in bridges { bridge.appDidBecomeActive() }
    }

    @objc private func willResignActive() {
        UIApplication.shared.isIdleTimerDisabled = false
        guard isActive else { return }
        isActive = false
        for bridge in bridges { bridge.appWillResignActive() }
    }

    /// The page has loaded: ask it where its band is, then let the splash land there.
    private func landSplash() {
        guard splash != nil, !splashAsked else { return }
        splashAsked = true
        webView.callAsyncJavaScript(SplashView.probe, arguments: [:], in: nil, in: .page) { [weak self] result in
            self?.endSplash(on: SplashView.Landing(try? result.get()))
        }
    }

    private func endSplash(on landing: SplashView.Landing?) {
        guard let splash else { return }
        self.splash = nil
        splash.leave(to: landing) { [weak self] in
            UIAccessibility.post(notification: .screenChanged, argument: self?.webView)
        }
    }

    private func openOutside(_ url: URL) {
        if ["http", "https", "mailto"].contains(url.scheme?.lowercased() ?? "") {
            UIApplication.shared.open(url)
        }
    }
}

/// `WKUserContentController` keeps its handlers strongly; this passes messages on to one bridge.
private final class BridgeRelay: NSObject, WKScriptMessageHandler {
    private weak var bridge: WebBridge?

    init(_ bridge: WebBridge) {
        self.bridge = bridge
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        // Only the game's own pages may drive native features.
        guard message.frameInfo.securityOrigin.protocol == AssetSchemeHandler.scheme else { return }
        bridge?.receive(message.body)
    }
}

extension WebViewController: WKNavigationDelegate {
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { return decisionHandler(.cancel) }
        if url.scheme == AssetSchemeHandler.scheme && url.host == AssetSchemeHandler.host {
            return decisionHandler(.allow)
        }
        // A main-frame link or a new window leaves the app; a frame inside the page does not.
        if action.targetFrame?.isMainFrame ?? true { openOutside(url) }
        decisionHandler(.cancel)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        webView.scrollView.pinchGestureRecognizer?.isEnabled = false
        landSplash()
        #if DEBUG
        if !didScheduleChecks {
            didScheduleChecks = true
            if let script = LaunchOptions.evalScript {
                DispatchQueue.main.asyncAfter(deadline: .now() + 3) { [weak self] in
                    guard let self else { return }
                    if let selfCheck = self.selfCheck {
                        selfCheck.evaluate(script)
                    } else {
                        self.webView.evaluateJavaScript(script) { _, _ in }
                    }
                }
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + LaunchOptions.selfCheckWait) { [weak self] in
                self?.selfCheck?.run()
            }
        }
        #endif
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        // Main frame only, and not for moves inside the page: a new page is on its way.
        for bridge in bridges { bridge.pageWillLoad() }
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        endSplash(on: nil)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        endSplash(on: nil)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        for bridge in bridges { bridge.pageWillLoad() }
        webView.load(URLRequest(url: startURL))
    }
}

extension WebViewController: WKUIDelegate {
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        // The policy check above has already opened an outside link; no second window is ever made.
        nil
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler() })
        show(panel: alert, otherwise: completionHandler)
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(false) })
        alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(true) })
        show(panel: alert) { completionHandler(false) }
    }

    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
        let alert = UIAlertController(title: nil, message: prompt, preferredStyle: .alert)
        alert.addTextField { $0.text = defaultText }
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(nil) })
        alert.addAction(UIAlertAction(title: "OK", style: .default) { [weak alert] _ in
            completionHandler(alert?.textFields?.first?.text ?? "")
        })
        show(panel: alert) { completionHandler(nil) }
    }

    /// Shows a JavaScript panel, or answers straight away when it cannot be shown
    /// (WebKit requires the completion handler to be called).
    private func show(panel: UIAlertController, otherwise: @escaping () -> Void) {
        var top: UIViewController = self
        while let next = top.presentedViewController { top = next }
        guard view.window != nil, !(top is UIAlertController) else { return otherwise() }
        top.present(panel, animated: true)
    }
}
