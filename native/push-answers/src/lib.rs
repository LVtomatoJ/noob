//! The buttons on a card's push notification (cloud/src/apns.ts), which NSH does not report. A press answers that one
//! card with the token that came in the push, while the app stays closed: no JS and no session. Nothing outside iOS.

use nsh_core::prelude::*;

#[cfg(target_os = "ios")]
mod ios;

/// Exports nothing: the entry is where a crate can watch the app start.
#[native_module("noob-push-answers")]
fn native(_registry: &mut Registry) {
    #[cfg(target_os = "ios")]
    ios::install();
}
