//! What NSH does not do. For the iPhone app: the buttons on a card's push notification (cloud/src/apns.ts) and the session
//! for the paired watch. For it and for the apps on a computer: calls. A press on a push answers that one card with the token
//! that came in it, while the app stays closed: no JS and no session.

use nsh_core::prelude::*;

#[doc(hidden)] // for examples/call.rs
pub mod call;
#[cfg(target_os = "ios")]
mod ios;
mod watch;

/// The entry is where a crate can watch the app start. `Watch` and `Call` are there on every platform: `nsh` writes the
/// types of this module on the machine that builds the app, which is a Mac.
#[native_module("noob-push-answers")]
fn native(registry: &mut Registry) {
    #[cfg(target_os = "ios")]
    {
        ios::install();
        watch::install();
    }
    registry.module::<watch::Watch>();
    registry.module::<call::Call>();
}
