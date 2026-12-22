#if DEBUG
import UIKit

/// `-rrSplashShots <folder>`: pictures of the whole screen, the splash included, at set moments
/// after the splash starts playing. They are how the opening is checked without a device.
final class SplashShots {
    /// Milliseconds after the splash starts.
    private static let moments = [60, 200, 330, 460, 600, 720, 840, 960, 1080, 1200, 1320, 1440, 1560, 1680, 1800, 2100]
    private let folder: URL
    private weak var view: UIView?

    init(folder: String, view: UIView) {
        self.folder = URL(fileURLWithPath: folder, isDirectory: true)
        self.view = view
    }

    func start() {
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let began = CACurrentMediaTime()
        for moment in Self.moments {
            DispatchQueue.main.asyncAfter(deadline: .now() + Double(moment) / 1000) { [weak self] in
                self?.take(named: moment, began: began)
            }
        }
    }

    private func take(named moment: Int, began: CFTimeInterval) {
        guard let view else { return }
        let actual = Int(((CACurrentMediaTime() - began) * 1000).rounded())
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let image = UIGraphicsImageRenderer(bounds: view.bounds, format: format).image { _ in
            view.drawHierarchy(in: view.bounds, afterScreenUpdates: false)
        }
        let name = String(format: "splash-%04d-at-%04d.png", moment, actual)
        try? image.pngData()?.write(to: folder.appendingPathComponent(name))
    }
}
#endif
