// The page's door to the App Store: `window.webkit.messageHandlers.recroomStore`.
//
// One purchase, bought once and kept (a non-consumable), opens every game. Which games are free
// is the page's business (public/recroom/unlock.js); this file only knows "owned" or not.
//
// Ops from the page:   { op: 'status' }  { op: 'buy' }  { op: 'restore' }
// Events to the page (`window.__recroomStore(ev)`):
//   { type: 'state', owned: Bool, price: String }      price is "" until the store has answered
//   { type: 'done', what: 'buy'|'restore', ok: Bool, code: String }
//     codes: bought, restored, owned, cancelled, pending, none, unavailable, blocked, failed

import StoreKit
import WebKit

final class StoreBridge: NSObject, WebBridge {
    static let productID = "com.levelup.recroom.unlock"

    let name = "recroomStore"

    /// `real` asks the App Store. The other two exist in debug builds only: `open` owns everything
    /// (so a development build on a family device has no locked games), `fake` starts locked and
    /// lets Buy succeed without the store, for checking the screens.
    private enum Mode { case real, open, fake }

    private let mode: Mode
    private weak var webView: WKWebView?
    private var product: Product?
    private var owned = false
    private var busy = false
    private var updates: Task<Void, Never>?

    override init() {
        #if DEBUG
        switch LaunchOptions.store {
        case "real": mode = .real
        case "fake": mode = .fake
        default: mode = .open
        }
        #else
        mode = .real
        #endif
        super.init()
        owned = mode == .open
        guard mode == .real else { return }
        // Purchases that finish outside a tap on Buy: approved by a parent, made on another
        // device, or refunded.
        updates = Task { [weak self] in
            for await result in Transaction.updates {
                if case .verified(let transaction) = result { await transaction.finish() }
                await self?.refresh()
            }
        }
    }

    deinit { updates?.cancel() }

    func attach(to webView: WKWebView) {
        self.webView = webView
    }

    func receive(_ body: Any) {
        guard let op = (body as? [String: Any])?["op"] as? String else { return }
        Task { @MainActor [weak self] in
            switch op {
            case "status": await self?.refresh()
            case "buy": await self?.buy()
            case "restore": await self?.restore()
            default: break
            }
        }
    }

    func pageWillLoad() {}

    func appDidBecomeActive() {
        Task { @MainActor [weak self] in await self?.refresh() }
    }

    func appWillResignActive() {}

    // MARK: - The store

    @MainActor
    private func refresh() async {
        if mode == .real {
            // What this Apple Account owns. The system keeps this on the device, so it answers
            // with no internet too.
            var has = false
            for await result in Transaction.currentEntitlements {
                if case .verified(let transaction) = result,
                   transaction.productID == Self.productID, transaction.revocationDate == nil {
                    has = true
                }
            }
            owned = has
            await loadProduct()
        }
        sendState()
    }

    @MainActor
    private func loadProduct() async {
        guard product == nil else { return }
        product = try? await Product.products(for: [Self.productID]).first
    }

    @MainActor
    private func buy() async {
        guard !busy else { return }
        if owned { return done("buy", ok: true, code: "owned") }
        busy = true
        defer { busy = false }

        switch mode {
        case .open:
            done("buy", ok: true, code: "owned")
        case .fake:
            try? await Task.sleep(nanoseconds: 800_000_000)
            owned = true
            sendState()
            done("buy", ok: true, code: "bought")
        case .real:
            guard AppStore.canMakePayments else { return done("buy", ok: false, code: "blocked") }
            await loadProduct()
            guard let product else { return done("buy", ok: false, code: "unavailable") }
            do {
                switch try await product.purchase() {
                case .success(.verified(let transaction)):
                    await transaction.finish()
                    owned = true
                    sendState()
                    done("buy", ok: true, code: "bought")
                case .success(.unverified):
                    done("buy", ok: false, code: "failed")
                case .userCancelled:
                    done("buy", ok: false, code: "cancelled")
                case .pending:
                    done("buy", ok: false, code: "pending")
                @unknown default:
                    done("buy", ok: false, code: "failed")
                }
            } catch {
                done("buy", ok: false, code: "failed")
            }
        }
    }

    @MainActor
    private func restore() async {
        guard !busy else { return }
        busy = true
        defer { busy = false }

        var failed = false
        if mode == .real {
            // Asks the App Store afresh; the system may ask for the Apple Account's password.
            do { try await AppStore.sync() } catch { failed = true }
            await refresh()
        } else {
            sendState()
        }
        done("restore", ok: owned, code: owned ? "restored" : failed ? "failed" : "none")
    }

    // MARK: - To the page

    @MainActor
    private func sendState() {
        let price: String
        switch mode {
        case .real: price = product?.displayPrice ?? ""
        case .fake: price = "$4.99"
        case .open: price = ""
        }
        send(["type": "state", "owned": owned, "price": price])
    }

    @MainActor
    private func done(_ what: String, ok: Bool, code: String) {
        send(["type": "done", "what": what, "ok": ok, "code": code])
    }

    @MainActor
    private func send(_ event: [String: Any]) {
        webView?.callAsyncJavaScript(
            "window.__recroomStore && window.__recroomStore(ev)",
            arguments: ["ev": event], in: nil, in: .page)
    }
}
