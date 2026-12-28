import UIKit
import WebKit
import Capacitor
import StoreKit
import MessageUI

// Keep the dedicated NativeExperience navigation and its existing five routes.
// Only the navigation chrome is supplied by UIKit.
private enum GaspardTab: String, CaseIterable {
    case home
    case services
    case gallery
    case news
    case more

    var title: String {
        switch self {
        case .home: return "Accueil"
        case .services: return "Services"
        case .gallery: return "Galerie"
        case .news: return "Actualités"
        case .more: return "Plus"
        }
    }

    var symbol: String {
        switch self {
        case .home: return "house"
        case .services: return "square.grid.2x2"
        case .gallery: return "photo.on.rectangle"
        case .news: return "newspaper"
        case .more: return "ellipsis.circle"
        }
    }
}

// WKUserContentController retains handlers strongly; the owner must be weak to
// avoid keeping the entire Capacitor controller (and WebView) alive forever.
private final class WeakTabMessageHandler: NSObject, WKScriptMessageHandler {
    weak var owner: GaspardNativeTabController?

    init(owner: GaspardNativeTabController) {
        self.owner = owner
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        owner?.handleTabMessage(message)
    }
}

private final class WeakBookingMessageHandler: NSObject, WKScriptMessageHandler {
    weak var owner: GaspardNativeTabController?

    init(owner: GaspardNativeTabController) { self.owner = owner }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        owner?.handleBookingMessage(message)
    }
}

private final class WeakReviewMessageHandler: NSObject, WKScriptMessageHandler {
    weak var owner: GaspardNativeTabController?

    init(owner: GaspardNativeTabController) { self.owner = owner }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        owner?.handleReviewMessage(message)
    }
}

private final class WeakSupportMessageHandler: NSObject, WKScriptMessageHandler {
    weak var owner: GaspardNativeTabController?
    init(owner: GaspardNativeTabController) { self.owner = owner }
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        owner?.handleSupportMessage(message)
    }
}

final class GaspardNativeTabController: CAPBridgeViewController, UIGestureRecognizerDelegate, MFMailComposeViewControllerDelegate {
    // Keep the iOS glass materials without UITabBar's oversized tab gesture.
    // Five fixed hit targets sit above a real, sliding glass selection lens.
    private let tabBar = UIStackView()
    private var tabButtons: [UIButton] = []
    private var tabIcons: [UIImageView] = []
    private var tabLabels: [UILabel] = []
    private let floatingGlass = UIVisualEffectView()
    private let selectionGlass = UIVisualEffectView()
    private var selectionCenterXConstraint: NSLayoutConstraint?
    private let selectionFeedback = UISelectionFeedbackGenerator()
    private var isTrackingSelection = false
    private var previewTab: GaspardTab?
    private var currentBackdropTab: GaspardTab?
    private var webAppReady = false
    private var launchArtworkOverlay: UIView?
    private var launchDismissPending = false
    private var shortcutObserver: NSObjectProtocol?
    private var foregroundObserver: NSObjectProtocol?
    private var deliveringShortcut = false

    private let gold = UIColor(red: 184.0 / 255.0, green: 151.0 / 255.0, blue: 62.0 / 255.0, alpha: 1)

    override func capacitorDidLoad() {
        super.capacitorDidLoad()
        webView?.configuration.userContentController.add(
            WeakTabMessageHandler(owner: self), name: "gnzNativeTabs"
        )
        webView?.configuration.userContentController.add(
            WeakBookingMessageHandler(owner: self), name: "gnzBookingReminders"
        )
        webView?.configuration.userContentController.add(WeakSupportMessageHandler(owner: self), name: "gnzSupport")
        webView?.configuration.userContentController.add(
            WeakReviewMessageHandler(owner: self), name: "gnzNativeReview"
        )
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        configureTabBar()
        presentLaunchArtwork()
        shortcutObserver = NotificationCenter.default.addObserver(
            forName: GNZShortcutRouter.didRequestRoute, object: nil, queue: .main
        ) { [weak self] _ in
            self?.deliverPendingShortcut()
        }
        foregroundObserver = NotificationCenter.default.addObserver(
            forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main
        ) { _ in
            Task { @MainActor in GNZAppointmentReminders.shared.applicationBecameActive() }
        }
        GNZAppointmentReminders.shared.applicationBecameActive()
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        guard !isTrackingSelection, let tab = currentBackdropTab,
              let index = GaspardTab.allCases.firstIndex(of: tab),
              tabButtons.indices.contains(index) else { return }
        let center = tabButtons[index].center.x
        if abs((selectionCenterXConstraint?.constant ?? 0) - center) > 0.5 {
            selectionCenterXConstraint?.constant = center
        }
    }

    deinit {
        if let shortcutObserver = shortcutObserver {
            NotificationCenter.default.removeObserver(shortcutObserver)
        }
        if let foregroundObserver = foregroundObserver {
            NotificationCenter.default.removeObserver(foregroundObserver)
        }
    }

    fileprivate func handleBookingMessage(_ message: WKScriptMessage) {
        // Only the packaged first-party page may request on-device reminders;
        // Cal.com runs inside a cross-origin iframe and communicates via its SDK.
        guard message.name == "gnzBookingReminders", message.frameInfo.isMainFrame,
              message.frameInfo.securityOrigin.host.lowercased() == "localhost",
              let body = message.body as? [String: Any] else { return }
        Task { @MainActor [weak self] in
            let status = await GNZAppointmentReminders.shared.receiveCalBooking(body)
            let js = "window.dispatchEvent(new CustomEvent('gnz:appointment-reminder-result', {detail: {status: '\(status)'}}))"
            self?.webView?.evaluateJavaScript(js, completionHandler: nil)
        }
    }

    fileprivate func handleReviewMessage(_ message: WKScriptMessage) {
        // Fixed actions and fixed App Store URL: an embedded third-party page
        // cannot trigger this bridge or provide a destination.
        guard message.name == "gnzNativeReview", message.frameInfo.isMainFrame,
              message.frameInfo.securityOrigin.host.lowercased() == "localhost",
              let body = message.body as? [String: Any],
              let action = body["action"] as? String else { return }
        Task { @MainActor [weak self] in
            guard let self, let scene = self.viewIfLoaded?.window?.windowScene,
                  scene.activationState == .foregroundActive,
                  UIApplication.shared.applicationState == .active else { return }
            let cooldownKey = "gnz.review.lastAttempt.v1"
            if action == "manual" {
                // Explicit choice always opens the listing; never call the
                // discretionary StoreKit prompt in response to a button tap.
                guard let url = URL(string: "https://apps.apple.com/app/id6829908641?action=write-review") else { return }
                UIApplication.shared.open(url) { opened in
                    if opened { UserDefaults.standard.set(Date(), forKey: cooldownKey) }
                }
                return
            }
            guard action == "auto", self.webAppReady,
                  self.presentedViewController == nil,
                  self.launchArtworkOverlay == nil,
                  scene.activationState == .foregroundActive else { return }
            // StoreKit can decline a request. Remember the attempt rather than
            // pretending to know whether it displayed a prompt or got a review.
            let now = Date()
            if let last = UserDefaults.standard.object(forKey: cooldownKey) as? Date,
               now.timeIntervalSince(last) < 180 * 24 * 60 * 60 { return }
            UserDefaults.standard.set(now, forKey: cooldownKey)
            #if compiler(>=6.0)
            if #available(iOS 18.0, *) {
                AppStore.requestReview(in: scene)
            } else {
                SKStoreReviewController.requestReview(in: scene)
            }
            #else
            SKStoreReviewController.requestReview(in: scene)
            #endif
        }
    }

    private func deliverPendingShortcut() {
        guard webAppReady, !deliveringShortcut,
              let pending = GNZShortcutRouter.pending,
              let webView = webView else { return }
        deliveringShortcut = true
        // destination comes from a fixed Swift enum; it cannot inject script.
        let js = "window.dispatchEvent(new CustomEvent('gnz:shortcut-route', { detail: { route: '\(pending.destination.rawValue)' } }))"
        webView.evaluateJavaScript(js) { [weak self] _, error in
            if error == nil { GNZShortcutRouter.clearIfDelivered(pending) }
            self?.deliveringShortcut = false
            // A second Siri request may have arrived while the first was in flight.
            if error == nil { self?.deliverPendingShortcut() }
        }
    }

    // Native, full-bleed continuation of LaunchScreen.storyboard.
    // The source visual is a phone mockup: the oversized image view clips
    // precisely into its interior, without retaining the phone frame.
    private func presentLaunchArtwork() {
        guard let image = UIImage(named: "GaspardLaunchPortrait") else { return }
        let overlay = UIView()
        overlay.translatesAutoresizingMaskIntoConstraints = false
        overlay.backgroundColor = UIColor(red: 28.0 / 255.0, green: 18.0 / 255.0, blue: 8.0 / 255.0, alpha: 1)
        overlay.clipsToBounds = true
        overlay.isUserInteractionEnabled = true
        overlay.accessibilityElementsHidden = true

        let artwork = UIImageView(image: image)
        artwork.translatesAutoresizingMaskIntoConstraints = false
        artwork.contentMode = .scaleAspectFill
        artwork.isAccessibilityElement = false
        overlay.addSubview(artwork)
        view.addSubview(overlay)

        NSLayoutConstraint.activate([
            overlay.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            overlay.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            overlay.topAnchor.constraint(equalTo: view.topAnchor),
            overlay.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            artwork.centerXAnchor.constraint(equalTo: overlay.centerXAnchor),
            artwork.centerYAnchor.constraint(equalTo: overlay.centerYAnchor),
            artwork.widthAnchor.constraint(equalTo: overlay.widthAnchor, multiplier: 1.57),
            artwork.heightAnchor.constraint(equalTo: overlay.heightAnchor, multiplier: 1.09)
        ])
        launchArtworkOverlay = overlay

        // Always release the overlay, including if the web bridge never responds.
        DispatchQueue.main.asyncAfter(deadline: .now() + 3.5) { [weak self] in
            self?.dismissLaunchArtworkWhenReady()
        }
    }

    private func dismissLaunchArtworkWhenReady() {
        guard launchArtworkOverlay != nil, !launchDismissPending else { return }
        launchDismissPending = true
        guard let overlay = launchArtworkOverlay else { return }
        let duration: TimeInterval = UIAccessibility.isReduceMotionEnabled ? 0 : 1.3
        overlay.isUserInteractionEnabled = false
        UIView.animate(withDuration: duration, delay: 0, options: [.curveEaseInOut, .beginFromCurrentState], animations: {
            overlay.alpha = 0
            if !UIAccessibility.isReduceMotionEnabled {
                overlay.transform = CGAffineTransform(scaleX: 1.015, y: 1.015)
            }
        }, completion: { [weak self] _ in
            overlay.removeFromSuperview()
            self?.launchArtworkOverlay = nil
        })
    }

    private func reportSupportResult(_ status: String) {
        let js = "window.dispatchEvent(new CustomEvent('gnz:support-result', {detail: {status: '\(status)'}}))"
        webView?.evaluateJavaScript(js, completionHandler: nil)
    }

    fileprivate func handleSupportMessage(_ message: WKScriptMessage) {
        guard message.name == "gnzSupport", message.frameInfo.isMainFrame,
              message.frameInfo.securityOrigin.host.lowercased() == "localhost",
              let body = message.body as? [String: Any],
              let description = body["description"] as? String,
              !description.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              description.utf16.count <= 2000 else { return }
        Task { @MainActor [weak self] in
            guard let self else { return }
            guard self.presentedViewController == nil,
                  UIApplication.shared.applicationState == .active,
                  MFMailComposeViewController.canSendMail() else {
                self.reportSupportResult("unavailable")
                return
            }
            let composer = MFMailComposeViewController()
            composer.mailComposeDelegate = self
            composer.setToRecipients(["gaspardnz.contact@gmail.com"])
            composer.setSubject("GaspardNZ — Signalement application")
            let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "?"
            let build = Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "?"
            composer.setMessageBody(description + "\n\nGaspardNZ iOS \(version) (\(build))", isHTML: false)
            if let encoded = body["image"] as? String, let mime = body["mime"] as? String {
                guard encoded.utf8.count <= 2_800_000,
                      let data = Data(base64Encoded: encoded), data.count <= 2 * 1024 * 1024,
                      (mime == "image/png" || mime == "image/jpeg"),
                      UIImage(data: data) != nil else {
                    self.reportSupportResult("failed")
                    return
                }
                composer.addAttachmentData(data, mimeType: mime, fileName: mime == "image/png" ? "capture.png" : "capture.jpg")
            }
            self.present(composer, animated: true)
        }
    }

    func mailComposeController(_ controller: MFMailComposeViewController, didFinishWith result: MFMailComposeResult, error: Error?) {
        let status: String
        switch result {
        case .sent: status = "sent"
        case .saved: status = "draft"
        case .cancelled: status = "cancelled"
        default: status = "failed"
        }
        controller.dismiss(animated: true) { [weak self] in self?.reportSupportResult(status) }
    }

    private func configureTabBar() {
        tabBar.axis = .horizontal
        tabBar.alignment = .fill
        tabBar.distribution = .fillEqually
        tabBar.spacing = 0
        tabBar.isLayoutMarginsRelativeArrangement = true
        tabBar.directionalLayoutMargins = NSDirectionalEdgeInsets(top: 6, leading: 6, bottom: 6, trailing: 6)
        tabBar.isHidden = true

        for (index, tab) in GaspardTab.allCases.enumerated() {
            let button = UIButton(type: .custom)
            button.tag = index
            button.accessibilityLabel = tab.title
            button.accessibilityTraits = [.button]
            button.layer.cornerRadius = 35
            button.addTarget(self, action: #selector(selectTab(_:)), for: .touchUpInside)

            let symbol = UIImageView(image: UIImage(systemName: tab.symbol))
            symbol.preferredSymbolConfiguration = UIImage.SymbolConfiguration(pointSize: 25, weight: .medium)
            symbol.contentMode = .scaleAspectFit
            symbol.isAccessibilityElement = false
            symbol.translatesAutoresizingMaskIntoConstraints = false
            NSLayoutConstraint.activate([
                symbol.widthAnchor.constraint(equalToConstant: 28),
                symbol.heightAnchor.constraint(equalToConstant: 28)
            ])

            let label = UILabel()
            label.text = tab.title
            label.textAlignment = .center
            label.font = UIFont.systemFont(ofSize: 11, weight: .medium)
            label.adjustsFontSizeToFitWidth = true
            label.minimumScaleFactor = 0.8
            label.numberOfLines = 1
            label.isAccessibilityElement = false

            let contents = UIStackView(arrangedSubviews: [symbol, label])
            contents.axis = .vertical
            contents.alignment = .center
            contents.spacing = 3
            contents.isUserInteractionEnabled = false
            contents.translatesAutoresizingMaskIntoConstraints = false
            button.addSubview(contents)
            NSLayoutConstraint.activate([
                contents.centerXAnchor.constraint(equalTo: button.centerXAnchor),
                contents.centerYAnchor.constraint(equalTo: button.centerYAnchor),
                contents.leadingAnchor.constraint(greaterThanOrEqualTo: button.leadingAnchor, constant: 2),
                contents.trailingAnchor.constraint(lessThanOrEqualTo: button.trailingAnchor, constant: -2),
                label.widthAnchor.constraint(lessThanOrEqualTo: button.widthAnchor, constant: -4)
            ])

            tabButtons.append(button)
            tabIcons.append(symbol)
            tabLabels.append(label)
            tabBar.addArrangedSubview(button)
        }

        floatingGlass.isUserInteractionEnabled = true
        floatingGlass.isHidden = true
        floatingGlass.layer.cornerRadius = 41
        floatingGlass.clipsToBounds = true
        floatingGlass.translatesAutoresizingMaskIntoConstraints = false
        selectionGlass.isUserInteractionEnabled = false
        selectionGlass.layer.cornerRadius = 34
        selectionGlass.layer.borderWidth = 1.0
        selectionGlass.clipsToBounds = true
        selectionGlass.translatesAutoresizingMaskIntoConstraints = false
        tabBar.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(floatingGlass)
        floatingGlass.contentView.addSubview(selectionGlass)
        floatingGlass.contentView.addSubview(tabBar)

        let drag = UIPanGestureRecognizer(target: self, action: #selector(dragSelection(_:)))
        drag.maximumNumberOfTouches = 1
        drag.delegate = self
        tabBar.addGestureRecognizer(drag)

        let initialSelection = selectionGlass.centerXAnchor.constraint(equalTo: tabBar.leadingAnchor)
        selectionCenterXConstraint = initialSelection
        NSLayoutConstraint.activate([
            floatingGlass.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 12),
            floatingGlass.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -12),
            floatingGlass.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -8),
            floatingGlass.heightAnchor.constraint(equalToConstant: 82),
            tabBar.leadingAnchor.constraint(equalTo: floatingGlass.contentView.leadingAnchor),
            tabBar.trailingAnchor.constraint(equalTo: floatingGlass.contentView.trailingAnchor),
            tabBar.topAnchor.constraint(equalTo: floatingGlass.contentView.topAnchor),
            tabBar.bottomAnchor.constraint(equalTo: floatingGlass.contentView.bottomAnchor),
            selectionGlass.widthAnchor.constraint(equalTo: tabButtons[0].widthAnchor),
            selectionGlass.heightAnchor.constraint(equalTo: tabButtons[0].heightAnchor),
            selectionGlass.centerYAnchor.constraint(equalTo: tabButtons[0].centerYAnchor),
            initialSelection
        ])
        updateBackdrop(for: .home)
    }

    private func updateBackdrop(for tab: GaspardTab, animated: Bool = false) {
        guard currentBackdropTab != tab else { return }
        currentBackdropTab = tab
        let overPortrait = tab == .home

        // Clear Liquid Glass exposes the photograph; regular glass keeps
        // controls legible over text and light editorial content.
        if #available(iOS 26.0, *) {
            let backdrop = UIGlassEffect(style: overPortrait ? .clear : .regular)
            backdrop.isInteractive = false
            floatingGlass.effect = backdrop

            let highlight = UIGlassEffect(style: .regular)
            highlight.isInteractive = true
            highlight.tintColor = overPortrait
                ? UIColor.white.withAlphaComponent(0.08)
                : gold.withAlphaComponent(0.16)
            selectionGlass.effect = highlight
        } else {
            floatingGlass.effect = UIBlurEffect(style: overPortrait ? .systemThinMaterialDark : .systemThinMaterialLight)
            selectionGlass.effect = UIBlurEffect(style: overPortrait ? .systemThinMaterialLight : .systemMaterialLight)
        }

        selectionGlass.layer.borderColor = (overPortrait ? UIColor.white.withAlphaComponent(0.52) : gold.withAlphaComponent(0.48)).cgColor
        updateTabAppearance(for: tab)
        moveSelection(to: tab, animated: animated)
    }

    private func updateTabAppearance(for tab: GaspardTab) {
        let foreground = currentBackdropTab == .home
            ? UIColor.white.withAlphaComponent(0.95)
            : UIColor.label.withAlphaComponent(0.82)
        for (index, button) in tabButtons.enumerated() {
            let selected = GaspardTab.allCases[index] == tab
            let color = selected ? gold : foreground
            button.isSelected = selected
            button.accessibilityTraits = selected ? [.button, .selected] : [.button]
            tabIcons[index].tintColor = color
            tabLabels[index].textColor = color
            tabLabels[index].font = UIFont.systemFont(ofSize: 11, weight: selected ? .semibold : .medium)
        }
    }

    private func moveSelection(to tab: GaspardTab, animated: Bool) {
        guard let index = GaspardTab.allCases.firstIndex(of: tab), tabButtons.indices.contains(index) else { return }
        floatingGlass.contentView.layoutIfNeeded()
        let target = tabButtons[index].center.x
        guard abs((selectionCenterXConstraint?.constant ?? 0) - target) > 0.5 else { return }
        if animated && !UIAccessibility.isReduceMotionEnabled {
            isTrackingSelection = true
            selectionCenterXConstraint?.constant = target
            UIView.animate(withDuration: 0.32, delay: 0, usingSpringWithDamping: 0.86, initialSpringVelocity: 0.15, options: [.beginFromCurrentState, .allowUserInteraction]) {
                self.floatingGlass.contentView.layoutIfNeeded()
            } completion: { _ in
                self.isTrackingSelection = false
            }
        } else {
            selectionCenterXConstraint?.constant = target
            floatingGlass.contentView.layoutIfNeeded()
        }
    }

    private func tab(at position: CGFloat) -> GaspardTab {
        let index = tabButtons.indices.min(by: {
            abs(tabButtons[$0].center.x - position) < abs(tabButtons[$1].center.x - position)
        }) ?? 0
        return GaspardTab.allCases[index]
    }

    func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
        guard let pan = gestureRecognizer as? UIPanGestureRecognizer else { return true }
        let velocity = pan.velocity(in: tabBar)
        return abs(velocity.x) > abs(velocity.y)
    }

    @objc private func dragSelection(_ gesture: UIPanGestureRecognizer) {
        guard webAppReady, let first = tabButtons.first, let last = tabButtons.last else { return }
        switch gesture.state {
        case .began, .changed:
            if gesture.state == .began {
                isTrackingSelection = true
                selectionFeedback.prepare()
            }
            let x = max(first.center.x, min(last.center.x, gesture.location(in: tabBar).x))
            selectionCenterXConstraint?.constant = x
            floatingGlass.contentView.layoutIfNeeded()
            let hovered = tab(at: x)
            if hovered != previewTab {
                if previewTab != nil || hovered != currentBackdropTab { selectionFeedback.selectionChanged() }
                selectionFeedback.prepare()
                previewTab = hovered
                updateTabAppearance(for: hovered)
            }
        case .ended:
            let hovered = tab(at: gesture.location(in: tabBar).x)
            previewTab = nil
            isTrackingSelection = false
            commitSelection(hovered, haptic: false)
        case .cancelled, .failed:
            previewTab = nil
            isTrackingSelection = false
            if let selected = currentBackdropTab {
                updateTabAppearance(for: selected)
                moveSelection(to: selected, animated: true)
            }
        default: break
        }
    }

    private func commitSelection(_ selected: GaspardTab, haptic: Bool) {
        guard webAppReady else { return }
        if haptic && selected != currentBackdropTab {
            selectionFeedback.prepare()
            selectionFeedback.selectionChanged()
        }
        if currentBackdropTab == selected {
            updateTabAppearance(for: selected)
            moveSelection(to: selected, animated: true)
        } else {
            updateBackdrop(for: selected, animated: true)
        }
        // The route is an enum value, never arbitrary content from a webpage.
        let js = "window.dispatchEvent(new CustomEvent('gnz:native-tab', { detail: { tab: '\(selected.rawValue)' } }))"
        webView?.evaluateJavaScript(js, completionHandler: nil)
    }

    @objc private func selectTab(_ button: UIButton) {
        guard webAppReady, GaspardTab.allCases.indices.contains(button.tag) else { return }
        commitSelection(GaspardTab.allCases[button.tag], haptic: true)
    }

    fileprivate func handleTabMessage(_ message: WKScriptMessage) {
        guard message.name == "gnzNativeTabs",
              let body = message.body as? [String: Any],
              body["type"] as? String == "state" else { return }

        let visible = body["visible"] as? Bool ?? false
        webAppReady = visible
        tabBar.isHidden = !visible
        floatingGlass.isHidden = !visible
        if visible && body["artworkReady"] as? Bool == true { dismissLaunchArtworkWhenReady() }

        if let key = body["selected"] as? String,
           let index = GaspardTab.allCases.firstIndex(where: { $0.rawValue == key }) {
            updateBackdrop(for: GaspardTab.allCases[index])
        }
        if let labels = body["labels"] as? [String], labels.count == GaspardTab.allCases.count {
            for (index, button) in tabButtons.enumerated() {
                tabLabels[index].text = labels[index]
                button.accessibilityLabel = labels[index]
            }
        }
        deliverPendingShortcut()
    }
}
