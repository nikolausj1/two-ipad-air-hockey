import UIKit

/// The opening, "Stripes": on the launch colour, three broad stripes sweep in (from the left, the
/// right, the left), thin down to lines and uncover the REC ROOM wordmark. That is where it rests
/// while the page loads underneath. Once the page says where its band is, the wordmark and the
/// stripes travel to the page's own, the green pulls up to the band's lower edge, and the splash
/// fades out over a band that is already identical.
///
/// The first part runs as Core Animation, so it stays smooth while the app is still starting up.
/// The second is drawn frame by frame from one clock, with the numbers of the design mock
/// (`public/recroom/dev/splash-mock/e.js` and `parts.js`). The wordmark is drawn with the page's
/// own font, colours and spacing (`public/recroom/start.css`, `.st-wordmark`).
final class SplashView: UIView {
    /// Where the page draws its band, in this view's points (the web view fills the same frame).
    struct Landing {
        let viewport: CGSize
        let wordmarkCenter: CGPoint
        let fontSize: CGFloat
        let stripes: [CGRect]
        /// The band's lower edge: under the stripes and the dark line below them.
        let edge: CGFloat

        /// From the value `SplashView.probe` returns; nil when Home is not the screen showing.
        init?(_ value: Any?) {
            guard let value = value as? [String: Any],
                  let view = value["view"] as? [NSNumber], view.count == 2,
                  let word = value["word"] as? [NSNumber], word.count == 4,
                  let font = (value["font"] as? NSNumber)?.doubleValue, font > 1,
                  let edge = (value["edge"] as? NSNumber)?.doubleValue,
                  let bars = value["bars"] as? [[NSNumber]], bars.count == 3,
                  bars.allSatisfy({ $0.count == 4 }) else { return nil }
            let numbers = word.map(\.doubleValue)
            viewport = CGSize(width: view[0].doubleValue, height: view[1].doubleValue)
            wordmarkCenter = CGPoint(x: numbers[0] + numbers[2] / 2, y: numbers[1] + numbers[3] / 2)
            fontSize = font
            self.edge = edge
            stripes = bars.map { bar in
                let n = bar.map(\.doubleValue)
                return CGRect(x: n[0], y: n[1], width: n[2], height: n[3])
            }
        }
    }

    /// Run in the page once it has loaded: waits for Home's band, the fonts and two frames, then
    /// says where the band is. Answers null on any screen but Home, and never waits long.
    static let probe = """
    const pause = (ms) => new Promise((done) => setTimeout(done, ms));
    const band = () => {
      const lobby = document.querySelector('#lobby.st-start');
      if (!lobby || lobby.classList.contains('hidden')) return null;
      const bar = lobby.querySelector('.st-band .st-stripes i');
      return bar && bar.getBoundingClientRect().width > 0 ? lobby.querySelector('.st-band') : null;
    };
    for (let i = 0; i < 30 && !(document.readyState === 'complete' && band()); i++) await pause(40);
    if (!band()) return null;
    const settled = (async () => {
      try { await document.fonts.ready; } catch (e) {}
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    })();
    await Promise.race([settled, pause(1500)]);
    const home = band();
    const word = home && home.querySelector('.st-wordmark');
    const stripes = home && home.querySelector('.st-stripes');
    if (!word || !stripes || scrollX || scrollY) return null;
    const dpr = devicePixelRatio || 1;
    const snap = (v) => Math.round(v * dpr) / dpr;   // boxes are painted on whole device pixels
    const w = word.getBoundingClientRect();
    if (!w.width || !w.height) return null;
    const bars = [...stripes.querySelectorAll('i')].map((bar) => {
      const r = bar.getBoundingClientRect(), y = snap(r.top);
      return [r.left, y, r.width, snap(r.bottom) - y];
    });
    const line = parseFloat(getComputedStyle(stripes).fontSize) * 0.045;   // the dark line under the stripes
    return {
      view: [innerWidth, innerHeight],
      word: [w.left, w.top, w.width, w.height],
      font: parseFloat(getComputedStyle(word).fontSize),
      bars,
      edge: snap(stripes.getBoundingClientRect().bottom + line),
    };
    """

    // MARK: Numbers

    /// A CSS cubic-bezier, for the part drawn frame by frame.
    private struct Ease {
        let x1, y1, x2, y2: Double

        func callAsFunction(_ x: Double) -> Double {
            if x <= 0 { return 0 }
            if x >= 1 { return 1 }
            func curve(_ a: Double, _ b: Double, _ s: Double) -> Double {
                3 * a * s * (1 - s) * (1 - s) + 3 * b * s * s * (1 - s) + s * s * s
            }
            var low = 0.0, high = 1.0
            for _ in 0..<22 {
                let middle = (low + high) / 2
                if curve(x1, x2, middle) < x { low = middle } else { high = middle }
            }
            return curve(y1, y2, (low + high) / 2)
        }
    }

    private enum K {
        static let cream = UIColor(red: 0xf6 / 255, green: 0xeb / 255, blue: 0xd0 / 255, alpha: 1)
        static let pop = UIColor(red: 0xff / 255, green: 0xb6 / 255, blue: 0x2e / 255, alpha: 1)
        static let red = UIColor(red: 0xe0 / 255, green: 0x47 / 255, blue: 0x2d / 255, alpha: 1)
        static let orange = UIColor(red: 0xf5 / 255, green: 0x8a / 255, blue: 0x2a / 255, alpha: 1)
        static let shade = UIColor(red: 6 / 255, green: 22 / 255, blue: 16 / 255, alpha: 1)
        static let shadeHeight: CGFloat = 46

        /// The stripes' leading ends are cut on this slant while they sweep in.
        static let slant = CGFloat(tan(24 * Double.pi / 180))
        static let sweep = CAMediaTimingFunction(controlPoints: 0.5, 0, 0.12, 1)
        static let thin = CAMediaTimingFunction(controlPoints: 0.7, 0, 0.14, 1)
        /// Seconds: the stripes are in and thin and the wordmark is uncovered.
        static let opening = 0.98

        // The landing, in milliseconds from its start.
        static let travel = Ease(x1: 0.7, y1: -0.1, x2: 0.16, y2: 1)    // a small dip, then away, then a long settle
        static let pull = Ease(x1: 0.72, y1: 0, x2: 0.16, y2: 1)
        static let stretch = Ease(x1: 0.66, y1: 0, x2: 0.12, y2: 1)
        static let travelStart = 60.0, travelTime = 580.0
        static let handOverStart = 640.0, handOverTime = 172.0
        static let landingTime = 820.0
    }

    /// The wordmark over three thin stripes: where the opening ends and the landing starts.
    private struct Rest {
        let size: CGSize
        let em: CGFloat
        let wordCenter: CGPoint
        let barY: [CGFloat]
        let barHeight: CGFloat
        let broadTop: CGFloat
        let broadHeight: CGFloat
        /// How far past both screen edges the stripes reach, so a slanted end is never seen at rest.
        let lean: CGFloat
    }

    private final class ShadeView: UIView {
        override class var layerClass: AnyClass { CAGradientLayer.self }
    }

    // MARK: Parts

    private let shade = ShadeView()
    private let curtain = UIView()
    private let bars = [K.red, K.orange, K.pop].map { color -> UIView in
        let bar = UIView()
        bar.backgroundColor = color
        bar.layer.anchorPoint = .zero
        bar.layer.allowsEdgeAntialiasing = true
        return bar
    }
    /// The wordmark shows only inside this: above the top stripe, while the stripes come down off it.
    private let clip = UIView()
    private let wordmark = UILabel()

    private var rest: Rest?
    private var drawnSize: CGFloat = 0
    private var link: CADisplayLink?
    private var begunAt: CFTimeInterval?
    private var leaving = false
    private var landing: Landing?
    private var landingBegan: CFTimeInterval?
    private var done: (() -> Void)?

    /// Called once, when the opening starts playing.
    var onBegin: (() -> Void)?

    override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = .clear
        if let gradient = shade.layer as? CAGradientLayer {
            gradient.colors = [0.42, 0.14, 0].map { K.shade.withAlphaComponent($0).cgColor }
            gradient.locations = [0, 0.38, 1]
        }
        shade.alpha = 0
        curtain.backgroundColor = .launchBackground
        clip.clipsToBounds = true
        clip.layer.anchorPoint = .zero
        addSubview(shade)
        addSubview(curtain)
        bars.forEach(addSubview)
        clip.addSubview(wordmark)
        addSubview(clip)
        bars.forEach { $0.isHidden = true }
        clip.isHidden = true
        isAccessibilityElement = true
        accessibilityLabel = "Rec Room"
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("not used") }

    // MARK: The wordmark

    private func text(size: CGFloat) -> NSAttributedString {
        let font = UIFont(name: "AvenirNext-Heavy", size: size) ?? .systemFont(ofSize: size, weight: .black)
        let shadow = NSShadow()
        shadow.shadowOffset = CGSize(width: 0, height: size * 0.06)
        shadow.shadowBlurRadius = 0
        shadow.shadowColor = UIColor.black.withAlphaComponent(0.38)
        let base: [NSAttributedString.Key: Any] = [.font: font, .kern: size * 0.075, .shadow: shadow]
        let text = NSMutableAttributedString(string: "REC ", attributes: base.merging([.foregroundColor: K.cream]) { $1 })
        text.append(NSAttributedString(string: "ROOM", attributes: base.merging([.foregroundColor: K.pop]) { $1 }))
        return text
    }

    /// Draws the label at `size` and shows it `em` tall, centred where it was told.
    private func drawWordmark(size: CGFloat, shownAt em: CGFloat, center: CGPoint) {
        if size != drawnSize {
            drawnSize = size
            wordmark.transform = .identity
            wordmark.attributedText = text(size: size)
            wordmark.sizeToFit()
        }
        wordmark.center = center
        let scale = em / max(drawnSize, 1)
        wordmark.transform = CGAffineTransform(scaleX: scale, y: scale)
    }

    // MARK: Layout

    private var pixel: CGFloat { 1 / max(window?.screen.scale ?? traitCollection.displayScale, 1) }

    private func snap(_ value: CGFloat) -> CGFloat { (value / pixel).rounded() * pixel }

    private func makeRest(for size: CGSize) -> Rest {
        // The wordmark's width without the spacing after its last letter, for a size of 1.
        let sample = text(size: 100).size().width
        let widthPerEm = max((sample - 7.5) / 100, 1)
        // A good share of the width, a little under the size it has on Home, and never too tall.
        let em = min(size.width * 0.6 / widthPerEm, size.height * 0.1, 104)
        let top = size.height * 0.485 - em * 0.7
        let broad = em * 0.62
        return Rest(
            size: size,
            em: em,
            wordCenter: CGPoint(x: size.width / 2 + em * 0.0375, y: top + em / 2),
            barY: (0..<3).map { snap(top + em * (1.13 + 0.12 * CGFloat($0))) },
            barHeight: max(snap(em * 0.075), pixel),
            broadTop: top + em * 0.5 - broad * 1.5,
            broadHeight: broad,
            lean: K.slant * broad * 3 + 4)
    }

    /// Everything where the opening ends. The animations of the opening play towards this.
    private func show(_ rest: Rest) {
        curtain.frame = CGRect(origin: .zero, size: rest.size)
        shade.alpha = 0
        clip.layer.position = .zero
        clip.layer.bounds = CGRect(x: 0, y: 0, width: rest.size.width, height: rest.barY[0])
        drawWordmark(size: (rest.em * 1.25).rounded(), shownAt: rest.em, center: rest.wordCenter)
        for (index, bar) in bars.enumerated() {
            bar.layer.setAffineTransform(CGAffineTransform(a: 1, b: 0, c: -K.slant, d: 1, tx: 0, ty: 0))
            bar.layer.bounds = CGRect(x: 0, y: 0, width: rest.size.width + rest.lean * 2, height: rest.barHeight)
            bar.layer.position = CGPoint(x: -rest.lean, y: rest.barY[index])
        }
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        guard bounds.width > 0, bounds.height > 0, rest?.size != bounds.size else { return }
        let changed = rest != nil
        let rest = makeRest(for: bounds.size)
        self.rest = rest
        guard changed, begunAt != nil else { return show(rest) }
        // The screen changed shape part-way (a turn, a resized window).
        stopOpening()
        if landingBegan != nil {
            // The landing was measured for the old shape: just fade.
            landingBegan = nil
            link?.isPaused = true
            fade()
        } else {
            // The opening carries on from the same moment, at the new shape.
            show(rest)
            playOpening(rest, from: CACurrentMediaTime() - (begunAt ?? CACurrentMediaTime()))
        }
    }

    // MARK: The opening

    override func didMoveToWindow() {
        super.didMoveToWindow()
        guard window != nil, link == nil, begunAt == nil else { return }
        // The first tick is the first frame the app really draws; the opening starts there.
        let link = CADisplayLink(target: self, selector: #selector(tick))
        link.preferredFrameRateRange = CAFrameRateRange(minimum: 60, maximum: 120, preferred: 120)
        link.add(to: .main, forMode: .common)
        self.link = link
    }

    override func willMove(toWindow newWindow: UIWindow?) {
        super.willMove(toWindow: newWindow)
        if newWindow == nil {
            link?.invalidate()
            link = nil
        }
    }

    @objc private func tick(_ link: CADisplayLink) {
        if begunAt == nil {
            layoutIfNeeded()
            guard let rest else { return }
            link.isPaused = true
            begin(rest)
        } else if let began = landingBegan {
            draw(landingAt: max(0, (link.targetTimestamp - began) * 1000))
        }
    }

    /// How far into the opening its animations are added: 0, or later after a change of shape.
    private var openingPlayed = 0.0

    private func animate(_ layer: CALayer, _ key: String, from: CGFloat, to: CGFloat,
                         at begin: Double, for duration: Double, _ timing: CAMediaTimingFunction) {
        guard begin + duration > openingPlayed else { return }   // already over
        let animation = CABasicAnimation(keyPath: key)
        animation.fromValue = from
        animation.toValue = to
        animation.beginTime = layer.convertTime(CACurrentMediaTime(), from: nil) + begin - openingPlayed
        animation.duration = duration
        animation.timingFunction = timing
        animation.fillMode = .backwards
        layer.add(animation, forKey: key)
    }

    private func begin(_ rest: Rest) {
        begunAt = CACurrentMediaTime()
        show(rest)
        bars.forEach { $0.isHidden = false }
        clip.isHidden = false
        playOpening(rest, from: 0)
        onBegin?()
    }

    private func playOpening(_ rest: Rest, from played: Double) {
        openingPlayed = played
        guard !UIAccessibility.isReduceMotionEnabled else {
            // No movement: the wordmark and the stripes just come up.
            for layer in bars.map(\.layer) + [wordmark.layer] {
                animate(layer, "opacity", from: 0, to: 1, at: 0.02, for: 0.25, CAMediaTimingFunction(name: .easeOut))
            }
            return
        }
        let length = rest.size.width + rest.lean * 2
        for (index, bar) in bars.enumerated() {
            let i = Double(index), layer = bar.layer
            // In from the left, the right, the left. Each is one long bar sliding in, slanted end first.
            let from = index == 1 ? rest.size.width + rest.lean : -rest.lean - length
            animate(layer, "position.x", from: from, to: -rest.lean, at: 0.04 + i * 0.095, for: 0.4, K.sweep)
            // Then the three thin down to lines, the lowest first, and come off the wordmark.
            let start = 0.5 + (2 - i) * 0.038
            animate(layer, "position.y", from: rest.broadTop + CGFloat(index) * rest.broadHeight, to: rest.barY[index],
                    at: start, for: 0.4, K.thin)
            animate(layer, "bounds.size.height", from: rest.broadHeight + (index < 2 ? 0.5 : 0), to: rest.barHeight,
                    at: start, for: 0.4, K.thin)
        }
        // The wordmark is seen only above the top stripe, and rises a little as it is uncovered.
        animate(clip.layer, "bounds.size.height", from: rest.broadTop, to: rest.barY[0], at: 0.576, for: 0.4, K.thin)
        animate(wordmark.layer, "position.y", from: rest.wordCenter.y + rest.em * 0.22, to: rest.wordCenter.y,
                at: 0.5, for: 0.46, K.thin)
    }

    private func stopOpening() {
        for layer in bars.map(\.layer) + [clip.layer, wordmark.layer] { layer.removeAllAnimations() }
    }

    // MARK: The landing

    /// The page is ready underneath. `landing` nil: Home is not showing, so the splash just fades.
    /// Waits for the opening to finish, then calls `done` once the splash is gone (it removes itself).
    func leave(to landing: Landing?, then done: @escaping () -> Void) {
        guard !leaving else { return }
        leaving = true
        self.done = done
        let played = begunAt.map { CACurrentMediaTime() - $0 }
        let wait = played.map { max(0, K.opening - $0) } ?? K.opening + 0.1
        DispatchQueue.main.asyncAfter(deadline: .now() + wait) { [weak self] in
            self?.land(on: landing)
        }
    }

    private func land(on landing: Landing?) {
        guard let rest, let landing, begunAt != nil, !UIAccessibility.isReduceMotionEnabled,
              abs(landing.viewport.width - bounds.width) < 1, abs(landing.viewport.height - bounds.height) < 1,
              landing.edge < bounds.height, let link else { return fade() }
        stopOpening()
        self.landing = landing
        clip.layer.bounds = CGRect(origin: .zero, size: rest.size)
        // Drawn at the size it ends at, so the last frame is as sharp as the page's own.
        drawWordmark(size: landing.fontSize, shownAt: rest.em, center: rest.wordCenter)
        for bar in bars { bar.layer.setAffineTransform(.identity) }
        landingBegan = CACurrentMediaTime()
        draw(landingAt: 0)
        link.isPaused = false
    }

    private func span(_ time: Double, _ start: Double, _ duration: Double) -> Double {
        min(1, max(0, (time - start) / duration))
    }

    private func smooth(_ u: Double) -> Double { u * u * (3 - 2 * u) }

    private func mix(_ a: CGFloat, _ b: CGFloat, _ t: Double) -> CGFloat { a + (b - a) * CGFloat(t) }

    /// The whole landing as a function of its time in milliseconds: the wordmark grows into place,
    /// the stripes go up with it, and the green's lower edge comes up to meet them.
    private func draw(landingAt time: Double) {
        guard let rest, let landing else { return }
        let width = rest.size.width, height = rest.size.height
        let p = K.travel(span(time, K.travelStart, K.travelTime))
        drawWordmark(size: drawnSize, shownAt: mix(rest.em, landing.fontSize, p),
                     center: CGPoint(x: mix(rest.wordCenter.x, landing.wordmarkCenter.x, p),
                                     y: mix(rest.wordCenter.y, landing.wordmarkCenter.y, p)))
        var low: CGFloat = 0
        for (index, bar) in bars.enumerated() {
            let to = landing.stripes[index]
            let wide = K.stretch(span(time, Double(index) * 45, K.travelTime * 0.72))
            let x0 = mix(0, to.minX, wide), x1 = mix(width, to.maxX, wide)
            let y = mix(rest.barY[index], to.minY, p), h = mix(rest.barHeight, to.height, p)
            bar.layer.position = CGPoint(x: x0, y: y)
            bar.layer.bounds = CGRect(x: 0, y: 0, width: max(0, x1 - x0), height: max(0, h))
            low = y + h
        }
        let e = K.pull(span(time, K.travelStart + 20, K.travelTime - 20))
        let edge = max(mix(height, landing.edge, e), low + (landing.edge - landing.stripes[2].maxY))
        curtain.frame = CGRect(x: 0, y: 0, width: width, height: max(0, edge))
        // The soft shadow the green throws on the page while it is still above it.
        shade.frame = CGRect(x: 0, y: edge - 1, width: width, height: K.shadeHeight)
        shade.alpha = CGFloat(smooth(min(1, e * 6)) * (1 - smooth(span(time, K.travelStart + K.travelTime * 0.55, K.travelTime * 0.45))))
        // Everything now sits on the page's own band, so fading out only brings in what else is there.
        alpha = CGFloat(1 - smooth(span(time, K.handOverStart, K.handOverTime)))
        if time >= K.landingTime { finish() }
    }

    private func fade() {
        UIView.animate(withDuration: 0.3, delay: 0, options: [.curveEaseOut, .beginFromCurrentState]) {
            self.alpha = 0
        } completion: { _ in
            self.finish()
        }
    }

    private func finish() {
        link?.invalidate()
        link = nil
        landingBegan = nil
        removeFromSuperview()
        let done = self.done
        self.done = nil
        done?()
    }
}
