import UIKit
import Capacitor

@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate {

    var window: UIWindow?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        // Override point for customization after application launch.
        return true
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        NotificationCenter.default.post(name: .capacitorDidRegisterForRemoteNotifications, object: deviceToken)
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        NotificationCenter.default.post(name: .capacitorDidFailToRegisterForRemoteNotifications, object: error)
    }

    func applicationWillResignActive(_ application: UIApplication) {
        // Sent when the application is about to move from active to inactive state. This can occur for certain types of temporary interruptions (such as an incoming phone call or SMS message) or when the user quits the application and it begins the transition to the background state.
        // Use this method to pause ongoing tasks, disable timers, and invalidate graphics rendering callbacks. Games should use this method to pause the game.
    }

    func applicationDidEnterBackground(_ application: UIApplication) {
        // Use this method to release shared resources, save user data, invalidate timers, and store enough application state information to restore your application to its current state in case it is terminated later.
        // If your application supports background execution, this method is called instead of applicationWillTerminate: when the user quits.
    }

    func applicationWillEnterForeground(_ application: UIApplication) {
        // Called as part of the transition from the background to the active state; here you can undo many of the changes made on entering the background.
    }

    func applicationDidBecomeActive(_ application: UIApplication) {
        // Restart any tasks that were paused (or not yet started) while the application was inactive. If the application was previously in the background, optionally refresh the user interface.
    }

    func applicationWillTerminate(_ application: UIApplication) {
        // Called when the application is about to terminate. Save data if appropriate. See also applicationDidEnterBackground:.
    }

    func application(_ app: UIApplication, open url: URL, options: [UIApplication.OpenURLOptionsKey: Any] = [:]) -> Bool {
        // Widgets deep-link only to allowlisted public destinations.
        // Do not allow a URL to inject an arbitrary React or admin route.
        if url.scheme == "gnzparis", url.host == "open",
           url.pathComponents.count == 2,
           let destination = GNZShortcutDestination(rawValue: url.lastPathComponent) {
            GNZShortcutRouter.request(destination)
            return true
        }
        // Called when the app was launched with a url. Feel free to add additional processing here,
        // but if you want the App API to support tracking app url opens, make sure to keep this call
        return ApplicationDelegateProxy.shared.application(app, open: url, options: options)
    }

    func application(_ application: UIApplication, continue userActivity: NSUserActivity, restorationHandler: @escaping ([UIUserActivityRestoring]?) -> Void) -> Bool {
        // Called when the app was launched with an activity, including Universal Links.
        // Feel free to add additional processing here, but if you want the App API to support
        // tracking app url opens, make sure to keep this call
        return ApplicationDelegateProxy.shared.application(application, continue: userActivity, restorationHandler: restorationHandler)
    }

}


/// Paints native artwork before loading Capacitor or constructing its web view.
final class GNZEarlyPortraitController: UIViewController {
    private var home: UIViewController?
    private var startupQueued = false
    private var firstFrameLink: CADisplayLink?
    private var portraitFrameCount = 0

    override func loadView() {
        let surface = UIView()
        surface.backgroundColor = UIColor(red: 28.0 / 255.0, green: 18.0 / 255.0, blue: 8.0 / 255.0, alpha: 1)
        surface.clipsToBounds = true
        let image = UIImageView(image: UIImage(named: "GaspardLaunchPortrait"))
        image.contentMode = .scaleAspectFill
        image.translatesAutoresizingMaskIntoConstraints = false
        image.isAccessibilityElement = false
        surface.addSubview(image)
        NSLayoutConstraint.activate([
            image.centerXAnchor.constraint(equalTo: surface.centerXAnchor),
            image.centerYAnchor.constraint(equalTo: surface.centerYAnchor),
            image.widthAnchor.constraint(equalTo: surface.widthAnchor, multiplier: 1.57),
            image.heightAnchor.constraint(equalTo: surface.heightAnchor, multiplier: 1.09),
        ])
        view = surface
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        guard !startupQueued else { return }
        startupQueued = true
        // A main-queue hop alone can still run before Core Animation commits.
        // Leave the native portrait visible across the first display interval
        // before any synchronous WebKit/Capacitor initialization.
        let link = CADisplayLink(target: self, selector: #selector(portraitFrameDidTick(_:)))
        firstFrameLink = link
        link.add(to: .main, forMode: .common)
    }

    @objc private func portraitFrameDidTick(_ link: CADisplayLink) {
        portraitFrameCount += 1
        guard portraitFrameCount >= 2 else { return }
        link.invalidate()
        firstFrameLink = nil
        mountHome()
    }

    private func mountHome() {
        guard home == nil else { return }
        let controller = UIStoryboard(name: "Main", bundle: .main)
            .instantiateViewController(withIdentifier: "GNZNativeHome")
        addChild(controller)
        let content = controller.view!
        content.frame = view.bounds
        content.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(content)
        content.layoutIfNeeded()
        controller.didMove(toParent: self)
        home = controller
        setNeedsStatusBarAppearanceUpdate()
        setNeedsUpdateOfHomeIndicatorAutoHidden()
    }

    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }
    override var childForStatusBarStyle: UIViewController? { home }
    override var childForHomeIndicatorAutoHidden: UIViewController? { home }
}
