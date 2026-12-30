//! Hands the iPhone's session to the paired watch, which then talks to the Worker itself.

use nsh_core::prelude::*;

#[cfg(target_os = "ios")]
mod link;
#[cfg(target_os = "ios")]
pub use link::install;

/// The watch paired with this iPhone.
#[module]
pub struct Watch;

#[module]
impl Watch {
    /// Sends the session to the watch, now and whenever one is paired or asks.
    pub fn share(url: String, token: String, demo: bool) {
        #[cfg(target_os = "ios")]
        link::share(url, token, demo);
        #[cfg(not(target_os = "ios"))]
        let _ = (url, token, demo);
    }

    /// Signed out here is signed out there.
    pub fn clear() {
        Self::share(String::new(), String::new(), false);
    }
}
