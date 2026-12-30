import WatchConnectivity

/// The iPhone's session, as native/push-answers/src/watch/link.rs hands it over.
final class PhoneLink: NSObject, WCSessionDelegate {
    private let store: WatchStore

    @MainActor
    init(_ store: WatchStore) {
        self.store = store
        super.init()
        store.ask = { [weak self] in self?.ask() }
        WCSession.default.delegate = self
        WCSession.default.activate()
    }

    /// Wakes the iPhone app if it has to.
    private func ask() {
        let phone = WCSession.default
        guard phone.activationState == .activated, phone.isReachable else { return }
        phone.sendMessage(["ask": "session"], replyHandler: { self.hand($0) }, errorHandler: nil)
    }

    private func hand(_ payload: [String: Any]) {
        DispatchQueue.main.async { self.store.receive(payload) }
    }

    private func askIfSignedOut() {
        DispatchQueue.main.async { if !self.store.session.ready { self.ask() } }
    }

    func session(_ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState, error: Error?) {
        hand(session.receivedApplicationContext)
        askIfSignedOut()
    }

    func sessionReachabilityDidChange(_ session: WCSession) { askIfSignedOut() }

    func session(_ session: WCSession, didReceiveApplicationContext applicationContext: [String: Any]) { hand(applicationContext) }
}
