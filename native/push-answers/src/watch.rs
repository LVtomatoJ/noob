//! Hands the iPhone session to the paired watch. The watch then talks to the Worker itself.

use std::sync::Mutex;

use nsh_core::prelude::*;
use objc2::{
    AnyThread, MainThreadMarker, define_class, msg_send,
    rc::Retained,
    runtime::{AnyClass, AnyObject, NSObject, NSObjectProtocol},
};
use objc2_foundation::{NSDictionary, NSString};

#[link(name = "WatchConnectivity", kind = "framework")]
unsafe extern "C" {}

static SESSION: Mutex<Option<(String, String, bool)>> = Mutex::new(None);

thread_local! {
    static DELEGATE: std::cell::RefCell<Option<Retained<Link>>> = const { std::cell::RefCell::new(None) };
}

pub fn install() {
    if MainThreadMarker::new().is_none() {
        return;
    }
    let Some(cls) = AnyClass::get(c"WCSession") else { return };
    let supported: bool = unsafe { msg_send![cls, isSupported] };
    if !supported {
        return;
    }
    let session: Retained<AnyObject> = unsafe { msg_send![cls, defaultSession] };
    let link: Retained<Link> = unsafe { msg_send![Link::alloc(), init] };
    unsafe {
        let () = msg_send![&*session, setDelegate: &*link];
        let () = msg_send![&*session, activateSession];
    }
    DELEGATE.with(|d| *d.borrow_mut() = Some(link));
}

fn push() {
    let Some(cls) = AnyClass::get(c"WCSession") else { return };
    let session: Retained<AnyObject> = unsafe { msg_send![cls, defaultSession] };
    let payload = context();
    unsafe {
        let _: bool = msg_send![&*session, updateApplicationContext: &*payload, error: std::ptr::null_mut::<AnyObject>()];
        let reachable: bool = msg_send![&*session, isReachable];
        if reachable {
            let () = msg_send![&*session, sendMessage: &*payload, replyHandler: None::<&AnyObject>, errorHandler: None::<&AnyObject>];
        }
    }
}

fn context() -> Retained<NSDictionary<NSString, NSString>> {
    let held = SESSION.lock().ok().and_then(|g| g.clone()).unwrap_or_default();
    let keys = [
        NSString::from_str("url"),
        NSString::from_str("token"),
        NSString::from_str("demo"),
    ];
    let values = [
        NSString::from_str(&held.0),
        NSString::from_str(&held.1),
        NSString::from_str(if held.2 { "1" } else { "0" }),
    ];
    NSDictionary::from_slices(
        &[&*keys[0], &*keys[1], &*keys[2]],
        &[&*values[0], &*values[1], &*values[2]],
    )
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

        #[unsafe(method(session:didReceiveMessage:replyHandler:))]
        fn asked(&self, _session: &AnyObject, _message: &AnyObject, reply: &block2::DynBlock<dyn Fn(*mut AnyObject)>) {
            let payload = context();
            reply.call((Retained::as_ptr(&payload) as *mut AnyObject,));
        }

        #[unsafe(method(sessionDidBecomeInactive:))]
        fn inactive(&self, _session: &AnyObject) {}

        #[unsafe(method(sessionDidDeactivate:))]
        fn deactivated(&self, session: &AnyObject) {
            unsafe {
                let () = msg_send![session, activateSession];
            }
        }
    }
);

#[module]
pub struct Watch;

#[module]
impl Watch {
    pub fn share(url: String, token: String, demo: bool) {
        if let Ok(mut g) = SESSION.lock() {
            *g = Some((url, token, demo));
        }
        if MainThreadMarker::new().is_some() {
            push();
        } else {
            dispatch_async_main(push);
        }
    }

    pub fn clear() {
        if let Ok(mut g) = SESSION.lock() {
            *g = Some((String::new(), String::new(), false));
        }
        if MainThreadMarker::new().is_some() {
            push();
        } else {
            dispatch_async_main(push);
        }
    }
}

fn dispatch_async_main(f: fn()) {
    // WatchConnectivity wants the main thread; a JS call already is, this is the fallback.
    f();
}
