//! NSH's delegate of the notification center stays in charge: ours stands before it, handles its own buttons and passes
//! everything else on.

use std::cell::{Cell, RefCell};

use block2::{DynBlock, RcBlock};
use nsh_core::JsonValue;
use nsh_platform_apple::notifications;
use nsh_platform_ios::{ApplicationEvent, on_application_event};
use objc2::{
    AnyThread, DefinedClass, MainThreadMarker, Message, define_class, msg_send,
    rc::Retained,
    runtime::{AnyClass, AnyObject, NSObject, NSObjectProtocol},
};
use objc2_foundation::{
    NSArray, NSData, NSDictionary, NSError, NSHTTPURLResponse, NSMutableURLRequest,
    NSOperationQueue, NSSet, NSString, NSURL, NSURLResponse, NSURLSession,
    NSURLSessionConfiguration,
};

// The notification center (`UNUserNotificationCenter`) and its classes.
#[link(name = "UserNotifications", kind = "framework")]
unsafe extern "C" {}

/// A button's action identifier is this and its letter.
const ACTION: &str = "noob.answer.";
/// `UNNotificationActionOptionAuthenticationRequired`: a locked phone asks for Face ID or the passcode first.
const AUTHENTICATION_REQUIRED: usize = 1;

thread_local! {
    static INSTALLED: Cell<bool> = const { Cell::new(false) };
    /// The center does not retain its delegate.
    static ANSWERS: RefCell<Option<Retained<Answers>>> = const { RefCell::new(None) };
}

/// Waits for the app to launch, once: the entry may run again later, maybe off the main thread.
pub fn install() {
    if cfg!(target_abi = "macabi") || MainThreadMarker::new().is_none() || INSTALLED.replace(true) {
        return;
    }
    on_application_event(|event| {
        if matches!(event, ApplicationEvent::Launched { .. }) {
            launched();
        }
    });
}

/// Before iOS delivers the press that launched the app.
fn launched() {
    notifications::install();
    let Some(center) = AnyClass::get(c"UNUserNotificationCenter") else {
        return;
    };
    // SAFETY: documented methods and properties, on the main thread; `ANSWERS` keeps the delegate, whose property is weak.
    unsafe {
        let center: Retained<AnyObject> = msg_send![center, currentNotificationCenter];
        let next: Option<Retained<AnyObject>> = msg_send![&*center, delegate];
        let Some(next) = next else { return };
        let answers = Answers::alloc().set_ivars(next);
        let answers: Retained<Answers> = msg_send![super(answers), init];
        let () = msg_send![&*center, setDelegate: &*answers];
        ANSWERS.with_borrow_mut(|a| *a = Some(answers));
        let categories: Vec<_> = ["AB", "ABC"].into_iter().filter_map(category).collect();
        let () = msg_send![&*center, setNotificationCategories: &*NSSet::from_retained_slice(&categories)];
    }
}

/// `noob.AB` or `noob.ABC` (cloud/src/apns.ts), with a button for each letter.
fn category(letters: &str) -> Option<Retained<AnyObject>> {
    let action = AnyClass::get(c"UNNotificationAction")?;
    let category = AnyClass::get(c"UNNotificationCategory")?;
    let buttons: Vec<Retained<AnyObject>> = letters
        .chars()
        .map(|letter| {
            let id = NSString::from_str(&format!("{ACTION}{letter}"));
            let title = NSString::from_str(&letter.to_string());
            // SAFETY: a documented factory method.
            let button: Retained<AnyObject> = unsafe {
                msg_send![action, actionWithIdentifier: &*id, title: &*title, options: AUTHENTICATION_REQUIRED]
            };
            button
        })
        .collect();
    let id = NSString::from_str(&format!("noob.{letters}"));
    let buttons = NSArray::from_retained_slice(&buttons);
    let intents = NSArray::<NSString>::from_retained_slice(&[]);
    // SAFETY: a documented factory method.
    Some(unsafe {
        msg_send![category, categoryWithIdentifier: &*id, actions: &*buttons, intentIdentifiers: &*intents, options: 0usize]
    })
}

define_class!(
    /// The center's delegate; its ivar is the one before it, NSH's.
    #[unsafe(super(NSObject))]
    #[name = "NoobPushAnswers"]
    #[ivars = Retained<AnyObject>]
    struct Answers;

    unsafe impl NSObjectProtocol for Answers {}

    impl Answers {
        #[unsafe(method(userNotificationCenter:willPresentNotification:withCompletionHandler:))]
        fn will_present(
            &self,
            center: &AnyObject,
            notification: &AnyObject,
            done: &DynBlock<dyn Fn(usize)>,
        ) {
            let next: &AnyObject = self.ivars();
            // SAFETY: NSH's delegate has this method (nsh-platform-apple's `notifications.rs`).
            let () = unsafe {
                msg_send![next, userNotificationCenter: center, willPresentNotification: notification, withCompletionHandler: done]
            };
        }

        #[unsafe(method(userNotificationCenter:didReceiveNotificationResponse:withCompletionHandler:))]
        fn did_receive(&self, center: &AnyObject, response: &AnyObject, done: &DynBlock<dyn Fn()>) {
            // SAFETY: a documented property of a response.
            let action: Retained<NSString> = unsafe { msg_send![response, actionIdentifier] };
            if let Some(letter) = action.to_string().strip_prefix(ACTION) {
                return answer(center, response, letter, done.copy());
            }
            let next: &AnyObject = self.ivars();
            // SAFETY: as above.
            let () = unsafe {
                msg_send![next, userNotificationCenter: center, didReceiveNotificationResponse: response, withCompletionHandler: done]
            };
        }
    }
);

/// Sends `letter` for the card of `response`. iOS keeps the app running until `done` is called.
fn answer(center: &AnyObject, response: &AnyObject, letter: &str, done: RcBlock<dyn Fn()>) {
    // SAFETY: documented properties of a response, its notification, the request and the content.
    let (id, title, info): (
        Retained<NSString>,
        Retained<NSString>,
        Retained<NSDictionary>,
    ) = unsafe {
        let notification: Retained<AnyObject> = msg_send![response, notification];
        let request: Retained<AnyObject> = msg_send![&*notification, request];
        let content: Retained<AnyObject> = msg_send![&*request, content];
        (
            msg_send![&*request, identifier],
            msg_send![&*content, title],
            msg_send![&*content, userInfo],
        )
    };
    let payload = notifications::user_info_json(&info);
    let text = |value: &JsonValue| value.as_str().unwrap_or_default().to_owned();
    let (card, reference) = (&payload["answer"], text(&payload["ref"]));
    let body: JsonValue = [
        ("ref", reference.clone()),
        ("answer", letter.to_owned()),
        ("token", text(&card["token"])),
    ]
    .into_iter()
    .collect();
    let (center, failed) = (center.retain(), text(&card["failed"]));
    post(&text(&card["url"]), &body.to_string(), move |taken| {
        if !taken {
            tell(&center, &id, &title, &failed, &reference);
        }
        done.call(());
    });
}

/// Posts JSON and says whether the server took it, on the main thread: UIKit wants `answer`'s `done` called there.
fn post(url: &str, body: &str, done: impl Fn(bool) + 'static) {
    let url = url
        .starts_with("https://")
        .then(|| NSURL::URLWithString(&NSString::from_str(url)))
        .flatten();
    let Some(url) = url else { return done(false) };
    let request = NSMutableURLRequest::requestWithURL(&url);
    request.setHTTPMethod(&NSString::from_str("POST"));
    request.setValue_forHTTPHeaderField(
        Some(&NSString::from_str("application/json")),
        &NSString::from_str("content-type"),
    );
    request.setHTTPBody(Some(&NSData::with_bytes(body.as_bytes())));
    request.setTimeoutInterval(20.0); // iOS gives a response about 30 seconds
    let finished = RcBlock::new(
        move |_: *mut NSData, response: *mut NSURLResponse, _: *mut NSError| {
            // SAFETY: the response, or nil when there was none.
            let status = unsafe { response.as_ref() }
                .and_then(|r| r.downcast_ref::<NSHTTPURLResponse>())
                .map_or(0, |r| r.statusCode());
            done((200..300).contains(&status));
        },
    );
    // SAFETY: the block stays on the main queue, which the session delivers to, and the main thread is where it is made.
    unsafe {
        let session = NSURLSession::sessionWithConfiguration_delegate_delegateQueue(
            &NSURLSessionConfiguration::ephemeralSessionConfiguration(),
            None,
            Some(&NSOperationQueue::mainQueue()),
        );
        session
            .dataTaskWithRequest_completionHandler(&request, &finished)
            .resume();
        session.finishTasksAndInvalidate();
    }
}

/// The answer did not arrive: iOS took the notification away with the press, so another says so. It opens the card.
fn tell(center: &AnyObject, id: &NSString, title: &NSString, text: &str, reference: &str) {
    let (Some(content), Some(request)) = (
        AnyClass::get(c"UNMutableNotificationContent"),
        AnyClass::get(c"UNNotificationRequest"),
    ) else {
        return;
    };
    let info = NSDictionary::<NSString, NSString>::from_slices(
        &[&*NSString::from_str("ref")],
        &[&*NSString::from_str(reference)],
    );
    // SAFETY: documented classes, properties and methods; without a trigger it shows now.
    unsafe {
        let content: Retained<AnyObject> = msg_send![content, new];
        let () = msg_send![&*content, setTitle: title];
        let () = msg_send![&*content, setBody: &*NSString::from_str(text)];
        let () = msg_send![&*content, setUserInfo: &*info];
        let request: Retained<AnyObject> = msg_send![request, requestWithIdentifier: id, content: &*content, trigger: None::<&AnyObject>];
        let () = msg_send![center, addNotificationRequest: &*request, withCompletionHandler: None::<&DynBlock<dyn Fn(*mut NSError)>>];
    }
}
