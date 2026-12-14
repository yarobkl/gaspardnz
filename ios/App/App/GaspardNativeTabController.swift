import UIKit
import WebKit
import Capacitor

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

final class GaspardNativeTabController: CAPBridgeViewController, UIGestureRecognizerDelegate {
    // Keep the iOS glass materials without UITabBar's oversized tab gesture.
    // Five fixed hit targets sit above a real, sliding glass selection lens.
    private let tabBar = UIStackView()
    private var tabButtons: [UIButton] = []
    private var tabIcons: [UIImageView] = []
    private var tabLabels: [UILabel] = []
    private let floatingGlass = UIVisualEffectView()
    private let editorialDock = UIView()
    private var confirmedPageTab: GaspardTab = .home
    private let pageSnapshot = UIImageView()
    private var pendingPageTab: GaspardTab?
    private var sentPageRoute = false
    private var pageTransitionGeneration = 0
    private let selectionGlass = UIVisualEffectView()
    private var selectionCenterXConstraint: NSLayoutConstraint?
    private let selectionFeedback = UISelectionFeedbackGenerator()
    private var isDraggingSelection = false
    private var selectionAnimationGeneration = 0
    private var hasSelectionAnimation = false
    private var previewTab: GaspardTab?
    private var currentBackdropTab: GaspardTab?
    private var webAppReady = false
    private var launchArtworkOverlay: UIView?
    private var launchDismissPending = false
    private var shortcutObserver: NSObjectProtocol?
    private var foregroundObserver: NSObjectProtocol?
    private var deliveringShortcut = false

    private let gold = UIColor(red: 184.0 / 255.0, green: 151.0 / 255.0, blue: 62.0 / 255.0, alpha: 1)

    override func instanceDescriptor() -> InstanceDescriptor {
        let descriptor = super.instanceDescriptor()
        var plugins = descriptor.pluginConfigurations
        var splash = plugins["SplashScreen"] as? [String: Any] ?? [:]
        // iOS uses the system storyboard and the native launch artwork below.
        // Do not let Capacitor insert another cover or a fixed startup delay.
        splash["launchShowDuration"] = 0
        plugins["SplashScreen"] = splash
        descriptor.pluginConfigurations = plugins
        return descriptor
    }

    override func capacitorDidLoad() {
        super.capacitorDidLoad()
        webView?.configuration.userContentController.add(
            WeakTabMessageHandler(owner: self), name: "gnzNativeTabs"
        )
        webView?.configuration.userContentController.add(
            WeakBookingMessageHandler(owner: self), name: "gnzBookingReminders"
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
        guard !isDraggingSelection, !hasSelectionAnimation, let tab = currentBackdropTab,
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
        guard let originalImage = UIImage(named: "GaspardLaunchPortrait") else { return }
        let overlay = UIView()
        overlay.translatesAutoresizingMaskIntoConstraints = false
        overlay.backgroundColor = UIColor(red: 28.0 / 255.0, green: 18.0 / 255.0, blue: 8.0 / 255.0, alpha: 1)
        overlay.clipsToBounds = true
        overlay.isUserInteractionEnabled = true
        overlay.accessibilityElementsHidden = true

        // A single, unretouched portrait for the whole launch, typography included.
        let artwork = makeLaunchImage(originalImage, in: overlay)
        view.addSubview(overlay)
        NSLayoutConstraint.activate([
            overlay.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            overlay.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            overlay.topAnchor.constraint(equalTo: view.topAnchor),
            overlay.bottomAnchor.constraint(equalTo: view.bottomAnchor),
        ])
        NSLayoutConstraint.activate([
            artwork.centerXAnchor.constraint(equalTo: overlay.centerXAnchor),
            artwork.centerYAnchor.constraint(equalTo: overlay.centerYAnchor),
            artwork.widthAnchor.constraint(equalTo: overlay.widthAnchor, multiplier: 1.57),
            artwork.heightAnchor.constraint(equalTo: overlay.heightAnchor, multiplier: 1.09),
        ])
        artwork.layer.allowsEdgeAntialiasing = true
        launchArtworkOverlay = overlay

        // A slow frame is not an error and must never expose an empty page.
        // On genuine load failure keep the artwork and give the user a retry.
        scheduleLaunchRecovery(for: overlay)
    }

    private func makeLaunchImage(_ image: UIImage, in overlay: UIView) -> UIImageView {
        let artwork = UIImageView(image: image)
        artwork.translatesAutoresizingMaskIntoConstraints = false
        artwork.contentMode = .scaleAspectFill
        artwork.isAccessibilityElement = false
        overlay.addSubview(artwork)
        return artwork
    }

    private func scheduleLaunchRecovery(for overlay: UIView) {
        DispatchQueue.main.asyncAfter(deadline: .now() + 15) { [weak self, weak overlay] in
            guard let self, let overlay, self.launchArtworkOverlay === overlay,
                  !self.launchDismissPending, self.presentedViewController == nil else { return }
            let alert = UIAlertController(
                title: NSLocalizedString("L’accueil ne s’est pas chargé", comment: "Launch recovery title"),
                message: nil,
                preferredStyle: .alert
            )
            alert.addAction(UIAlertAction(title: NSLocalizedString("Réessayer", comment: "Reload the home page"), style: .default) { [weak self, weak overlay] _ in
                guard let self, let overlay, self.launchArtworkOverlay === overlay else { return }
                self.webView?.reload()
                self.scheduleLaunchRecovery(for: overlay)
            })
            self.present(alert, animated: true)
        }
    }

    private func dismissLaunchArtworkWhenReady() {
        guard let overlay = launchArtworkOverlay, !launchDismissPending else { return }
        launchDismissPending = true
        let cleanup = {
            overlay.removeFromSuperview()
            self.launchArtworkOverlay = nil
        }
        guard !UIAccessibility.isReduceMotionEnabled else { cleanup(); return }
        // A UIKit reveal, not a fold or a second splash: the full artwork
        // recedes while the already-rendered home stays fixed underneath.
        view.layoutIfNeeded()
        let revealDistance = min(max(overlay.bounds.height * 0.13, 64), 132)
        UIView.animate(withDuration: 0.72, delay: 0,
                       options: [.beginFromCurrentState, .curveEaseInOut], animations: {
            overlay.transform = CGAffineTransform(translationX: 0, y: -revealDistance)
            overlay.alpha = 0
        }, completion: { _ in cleanup() })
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
        selectionGlass.clipsToBounds = true
        selectionGlass.translatesAutoresizingMaskIntoConstraints = false
        tabBar.translatesAutoresizingMaskIntoConstraints = false
        // The editorial pages scroll behind the fixed controls, but must never
        // be readable through the glass, around its corners, or in the safe area.
        // Set this full-width dock behind, not inside, the floating capsule.
        editorialDock.backgroundColor = UIColor(red: 247.0 / 255.0, green: 241.0 / 255.0, blue: 233.0 / 255.0, alpha: 1)
        editorialDock.isOpaque = true
        editorialDock.isHidden = true
        editorialDock.isUserInteractionEnabled = false
        editorialDock.accessibilityElementsHidden = true
        editorialDock.translatesAutoresizingMaskIntoConstraints = false
        let dockDivider = UIView()
        dockDivider.backgroundColor = UIColor(red: 109.0 / 255.0, green: 81.0 / 255.0, blue: 56.0 / 255.0, alpha: 0.11)
        dockDivider.isUserInteractionEnabled = false
        dockDivider.translatesAutoresizingMaskIntoConstraints = false
        editorialDock.addSubview(dockDivider)

        // Transition the page only. The header, keyboard, launch artwork and
        // native controls are not captured or animated as part of this layer.
        pageSnapshot.alpha = 0
        pageSnapshot.contentMode = .scaleToFill
        pageSnapshot.isUserInteractionEnabled = false
        pageSnapshot.accessibilityElementsHidden = true
        pageSnapshot.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(pageSnapshot)
        view.addSubview(editorialDock)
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
            pageSnapshot.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            pageSnapshot.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            pageSnapshot.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: 73),
            pageSnapshot.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            editorialDock.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            editorialDock.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            editorialDock.topAnchor.constraint(equalTo: floatingGlass.topAnchor),
            editorialDock.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            dockDivider.topAnchor.constraint(equalTo: editorialDock.topAnchor),
            dockDivider.leadingAnchor.constraint(equalTo: editorialDock.leadingAnchor),
            dockDivider.trailingAnchor.constraint(equalTo: editorialDock.trailingAnchor),
            dockDivider.heightAnchor.constraint(equalToConstant: 0.5),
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

        // Keep the original clear glass on the portrait. On every editorial
        // page the glass instead samples the solid ivory dock, never the list.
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
            selectionAnimationGeneration += 1
            let generation = selectionAnimationGeneration
            hasSelectionAnimation = true
            selectionCenterXConstraint?.constant = target
            UIView.animate(withDuration: 0.32, delay: 0, usingSpringWithDamping: 0.86, initialSpringVelocity: 0.15, options: [.beginFromCurrentState, .allowUserInteraction]) {
                self.floatingGlass.contentView.layoutIfNeeded()
            } completion: { _ in
                if self.selectionAnimationGeneration == generation { self.hasSelectionAnimation = false }
            }
        } else {
            selectionAnimationGeneration += 1
            hasSelectionAnimation = false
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
                selectionAnimationGeneration += 1
                hasSelectionAnimation = false
                isDraggingSelection = true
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
            isDraggingSelection = false
            commitSelection(hovered, haptic: false)
        case .cancelled, .failed:
            previewTab = nil
            isDraggingSelection = false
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
        transitionPage(to: selected)
    }

    private func sendPageRoute(_ tab: GaspardTab) {
        // The route is an enum value, never arbitrary content from a webpage.
        let js = "window.dispatchEvent(new CustomEvent('gnz:native-tab', { detail: { tab: '\(tab.rawValue)' } }))"
        webView?.evaluateJavaScript(js, completionHandler: nil)
    }

    private func transitionPage(to tab: GaspardTab) {
        guard pendingPageTab != tab else { return }
        pageTransitionGeneration += 1
        let generation = pageTransitionGeneration
        pendingPageTab = tab
        sentPageRoute = false

        // Rapid taps already have real content to cover. Reuse it instead
        // of capturing a half-finished page or revealing a blank frame.
        if UIAccessibility.isReduceMotionEnabled || tab == confirmedPageTab {
            clearPageSnapshot()
            sendPageRoute(tab)
            return
        }
        if pageSnapshot.image != nil {
            pageSnapshot.layer.removeAllAnimations()
            pageSnapshot.alpha = 1
            dispatchPendingPage(tab, generation: generation)
            return
        }
        guard let webView else {
            clearPageSnapshot()
            return
        }
        view.layoutIfNeeded()
        let rect = webView.convert(pageSnapshot.bounds, from: pageSnapshot)
        guard !rect.isEmpty, webView.bounds.insetBy(dx: -0.5, dy: -0.5).contains(rect) else {
            clearPageSnapshot()
            sendPageRoute(tab)
            return
        }
        let config = WKSnapshotConfiguration()
        config.rect = rect
        config.afterScreenUpdates = false
        webView.takeSnapshot(with: config) { [weak self] image, _ in
            guard let self, self.pageTransitionGeneration == generation,
                  self.pendingPageTab == tab, !self.sentPageRoute else { return }
            if let image, image.size.width > 0, image.size.height > 0 {
                self.pageSnapshot.image = image
                self.pageSnapshot.alpha = 1
            }
            self.dispatchPendingPage(tab, generation: generation)
        }
        // Snapshot delays cannot trap navigation, even if WebKit is busy.
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.12) { [weak self] in
            self?.dispatchPendingPage(tab, generation: generation)
        }
    }

    private func dispatchPendingPage(_ tab: GaspardTab, generation: Int) {
        guard pageTransitionGeneration == generation, pendingPageTab == tab, !sentPageRoute else { return }
        sentPageRoute = true
        sendPageRoute(tab)
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.36) { [weak self] in
            guard let self, self.pageTransitionGeneration == generation,
                  self.pendingPageTab == tab else { return }
            self.revealConfirmedPage()
        }
    }

    private func clearPageSnapshot() {
        pendingPageTab = nil
        sentPageRoute = false
        pageSnapshot.layer.removeAllAnimations()
        pageSnapshot.alpha = 0
        pageSnapshot.image = nil
    }

    private func revealConfirmedPage() {
        pendingPageTab = nil
        sentPageRoute = false
        guard pageSnapshot.image != nil, !UIAccessibility.isReduceMotionEnabled else {
            clearPageSnapshot()
            return
        }
        let generation = pageTransitionGeneration
        UIView.animate(withDuration: 0.24, delay: 0, options: [.curveEaseOut, .beginFromCurrentState, .allowUserInteraction]) {
            self.pageSnapshot.alpha = 0
        } completion: { [weak self] _ in
            guard let self, self.pageTransitionGeneration == generation else { return }
            self.clearPageSnapshot()
        }
    }

    @objc private func selectTab(_ button: UIButton) {
        guard webAppReady, GaspardTab.allCases.indices.contains(button.tag) else { return }
        commitSelection(GaspardTab.allCases[button.tag], haptic: true)
    }

    fileprivate func handleTabMessage(_ message: WKScriptMessage) {
        guard message.name == "gnzNativeTabs", message.frameInfo.isMainFrame,
              message.frameInfo.securityOrigin.host.lowercased() == "localhost",
              let body = message.body as? [String: Any],
              let type = body["type"] as? String else { return }
        if type == "launch-ready" {
            dismissLaunchArtworkWhenReady()
            return
        }
        guard type == "state" else { return }

        let visible = body["visible"] as? Bool ?? false
        webAppReady = visible
        tabBar.isHidden = !visible
        floatingGlass.isHidden = !visible

        if let key = body["selected"] as? String,
           let pageTab = GaspardTab(rawValue: key) {
            confirmedPageTab = pageTab
            if pendingPageTab == nil || pendingPageTab == pageTab { updateBackdrop(for: pageTab) }
            if pendingPageTab == pageTab, sentPageRoute {
                let generation = pageTransitionGeneration
                // Allow WebKit a repaint after the React commit before revealing.
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.022) { [weak self] in
                    guard let self = self, self.pageTransitionGeneration == generation,
                          self.pendingPageTab == pageTab else { return }
                    self.revealConfirmedPage()
                }
            }
        }
        // Follow the page reported by the WebView, not the tab being previewed
        // by a finger. A full-screen gallery viewer hides the dock with the bar.
        editorialDock.isHidden = !visible || confirmedPageTab == .home
        if !visible {
            pageTransitionGeneration += 1
            clearPageSnapshot()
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
