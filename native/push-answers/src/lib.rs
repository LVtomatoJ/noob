//! What NSH does not do for the iPhone app: the buttons on a card's push notification (cloud/src/apns.ts), and the session
//! for the paired watch. A press answers that one card with the token that came in the push, while the app stays closed: no
//! JS and no session. Nothing outside iOS.

use nsh_core::prelude::*;

#[cfg(target_os = "ios")]
mod ios;
mod watch;

/// The entry is where a crate can watch the app start. `Watch` is there on every platform: `nsh` writes the types of this
/// module on the machine that builds the app, which is a Mac.
#[native_module("noob-push-answers")]
fn native(registry: &mut Registry) {
    #[cfg(target_os = "ios")]
    {
        ios::install();
        watch::install();
    }
    registry.module::<watch::Watch>();
}
