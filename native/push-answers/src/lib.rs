//! The buttons on a card's push notification (cloud/src/apns.ts), which NSH does not report. A press answers that one
//! card with the token that came in the push, while the app stays closed: no JS and no session. Nothing outside iOS.

use nsh_core::prelude::*;

#[cfg(target_os = "ios")]
mod ios;
#[cfg(target_os = "ios")]
mod watch;

/// The entry is where a crate can watch the app start. Watch.share is what the iPhone app calls.
#[native_module("noob-push-answers")]
fn native(registry: &mut Registry) {
    #[cfg(target_os = "ios")]
    {
        ios::install();
        watch::install();
        registry.module::<watch::Watch>();
    }
    #[cfg(not(target_os = "ios"))]
    let _ = registry;
}
