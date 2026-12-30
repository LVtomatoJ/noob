//! WatchConnectivity. The system keeps the latest context for a watch that is not there yet and wakes this app when the
//! watch asks.

use std::{cell::RefCell, sync::Mutex};

use block2::DynBlock;
use objc2::{
    AnyThread, MainThreadMarker, define_class, msg_send,
    rc::Retained,
    runtime::{AnyClass, AnyObject, NSObject, NSObjectProtocol},
};
use objc2_foundation::{NSDictionary, NSString};

#[link(name = "WatchConnectivity", kind = "framework")]
unsafe extern "C" {}

/// Url, token, demo. None until JS has said who is signed in: an app that has only just started must not sign the watch out.
static SESSION: Mutex<Option<(String, String, bool)>> = Mutex::new(None);

thread_local! {
    /// The session does not retain its delegate.
    static LINK: RefCell<Option<Retained<Link>>> = const { RefCell::new(None) };
}

fn session() -> Option<Retained<AnyObject>> {
    let class = AnyClass::get(c"WCSession")?;
    // SAFETY: documented class methods, from any thread.
    unsafe {
        let supported: bool = msg_send![class, isSupported];
        supported.then(|| msg_send![class, defaultSession])
    }
}

/// The entry may run again later, maybe off the main thread.
pub fn install() {
    if MainThreadMarker::new().is_none() || LINK.with_borrow(Option::is_some) {
        return;
    }
    let Some(session) = session() else { return };
    // SAFETY: documented methods; `LINK` keeps the delegate, whose property is weak.
    unsafe {
        let link: Retained<Link> = msg_send![Link::alloc(), init];
        let () = msg_send![&*session, setDelegate: &*link];
        let () = msg_send![&*session, activateSession];
        LINK.with_borrow_mut(|l| *l = Some(link));
    }
}

pub fn share(url: String, token: String, demo: bool) {
    if let Ok(mut held) = SESSION.lock() {
        *held = Some((url, token, demo));
    }
    push();
}

/// Fails while no watch has the app. The callbacks below come here again once one does.
fn push() {
    let (Some(session), Some(context)) = (session(), context()) else { return };
    // SAFETY: a documented method, from any thread; it takes a null for the error.
    let _: bool = unsafe { msg_send![&*session, updateApplicationContext: &*context, error: std::ptr::null_mut::<*mut AnyObject>()] };
}

fn context() -> Option<Retained<NSDictionary<NSString, NSString>>> {
    let (url, token, demo) = SESSION.lock().ok()?.clone()?;
    let keys = ["url", "token", "demo"].map(NSString::from_str);
    let values = [&*url, &*token, if demo { "1" } else { "0" }].map(NSString::from_str);
    Some(NSDictionary::from_slices(&keys.each_ref().map(|k| &**k), &values.each_ref().map(|v| &**v)))
}

define_class!(
    #[unsafe(super(NSObject))]
    #[name = "NoobWatchLink"]
    struct Link;

    unsafe impl NSObjectProtocol for Link {}

    impl Link {
        #[unsafe(method(session:activationDidCompleteWithState:error:))]
        fn activated(&self, _session: &AnyObject, _state: isize, _error: *mut AnyObject) {
            push();
        }

        /// A watch was paired, or got the app.
        #[unsafe(method(sessionWatchStateDidChange:))]
        fn changed(&self, _session: &AnyObject) {
            push();
        }

        /// The watch has no session and asks. Where JS has not run yet, the answer is what was last handed over.
        #[unsafe(method(session:didReceiveMessage:replyHandler:))]
        fn asked(&self, session: &AnyObject, _message: &AnyObject, reply: &DynBlock<dyn Fn(*mut AnyObject)>) {
            let context: Retained<AnyObject> = match context() {
                Some(context) => context.into(),
                // SAFETY: a documented property, never nil.
                None => unsafe { msg_send![session, applicationContext] },
            };
            reply.call((Retained::as_ptr(&context).cast_mut(),));
        }

        #[unsafe(method(sessionDidBecomeInactive:))]
        fn inactive(&self, _session: &AnyObject) {}

        #[unsafe(method(sessionDidDeactivate:))]
        fn deactivated(&self, session: &AnyObject) {
            // SAFETY: a documented method; another watch takes over.
            let () = unsafe { msg_send![session, activateSession] };
        }
    }
);
