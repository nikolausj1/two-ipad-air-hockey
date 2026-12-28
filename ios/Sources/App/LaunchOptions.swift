import Foundation
import CoreGraphics

/// The launch arguments of the contract's section 5. They do nothing in release builds.
enum LaunchOptions {
    static var query: String? { value(after: "-rrQuery") }
    static var evalScript: String? { value(after: "-rrEval") }
    static var selfCheckFolder: String? { value(after: "-rrSelfCheck") }

    /// Seconds between the page loading and the self-check: 6, unless `-rrWait <seconds>` says otherwise
    /// (two copies of the app need longer to find each other before the picture is taken).
    static var selfCheckWait: Double {
        if let text = value(after: "-rrWait"), let seconds = Double(text), seconds > 0, seconds <= 300 { return seconds }
        return 6
    }

    /// `-rrSplashShots <folder>`: save pictures of the whole screen while the splash plays (see `SplashShots`).
    static var splashShotsFolder: String? { value(after: "-rrSplashShots") }

    /// `-rrStore real|fake`: how the unlock behaves in a debug build (see `StoreBridge`). Without it a
    /// debug build owns every game.
    static var store: String? { value(after: "-rrStore") }

    /// Mac Catalyst window size in points: an iPad held upright, unless `-rrSize <w>x<h>` says otherwise.
    static var windowSize: CGSize {
        if let parts = value(after: "-rrSize")?.lowercased().split(separator: "x"), parts.count == 2,
           let width = Double(parts[0]), let height = Double(parts[1]), width > 0, height > 0 {
            return CGSize(width: width, height: height)
        }
        return CGSize(width: 820, height: 1180)
    }

    private static func value(after flag: String) -> String? {
        #if DEBUG
        let arguments = ProcessInfo.processInfo.arguments
        guard let index = arguments.firstIndex(of: flag), index + 1 < arguments.count else { return nil }
        return arguments[index + 1]
        #else
        return nil
        #endif
    }
}
