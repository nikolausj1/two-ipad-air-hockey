import UIKit

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
}

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }
        #if targetEnvironment(macCatalyst)
        // A fixed window, so that pictures of the test build are comparable.
        let size = LaunchOptions.windowSize
        windowScene.sizeRestrictions?.minimumSize = size
        windowScene.sizeRestrictions?.maximumSize = size
        windowScene.titlebar?.titleVisibility = .hidden
        #endif
        let window = UIWindow(windowScene: windowScene)
        window.backgroundColor = .launchBackground
        window.rootViewController = WebViewController()
        window.makeKeyAndVisible()
        self.window = window
    }
}

extension UIColor {
    /// #0b2a20, the page's own background (LaunchBackground in the asset catalog).
    static let launchBackground = UIColor(red: 0x0b / 255, green: 0x2a / 255, blue: 0x20 / 255, alpha: 1)
}
