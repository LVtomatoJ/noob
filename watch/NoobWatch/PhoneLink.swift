import Foundation
import WatchConnectivity

final class PhoneLink: NSObject, WCSessionDelegate {
    static let shared = PhoneLink()
    var onSession: ((Session) -> Void)?

    func start() {
        guard WCSession.isSupported() else { return }
        let s = WCSession.default
        s.delegate = self
        s.activate()
        take(s.receivedApplicationContext)
    }

    func ask() {
        guard WCSession.isSupported() else { return }
        let s = WCSession.default
        take(s.receivedApplicationContext)
    }

    private func take(_ payload: [String: Any]) {
        guard payload["url"] != nil || payload["token"] != nil || payload["demo"] != nil else { return }
        let session = SessionStore.apply(payload)
        DispatchQueue.main.async { self.onSession?(session) }
    }

    func session(_ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState, error: Error?) {
        take(session.receivedApplicationContext)
        ask()
    }

    func session(_ session: WCSession, didReceiveApplicationContext applicationContext: [String: Any]) {
        take(applicationContext)
    }

    func session(_ session: WCSession, didReceiveMessage message: [String: Any]) {
        take(message)
    }
}
