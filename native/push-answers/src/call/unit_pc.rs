//! The microphone and the loudspeaker of a call on Windows and Linux: not there yet.

use std::sync::Arc;

use super::line::Sound;

/// Before a call: may it use the microphone, and is there one. "denied" or "missing" where not.
pub async fn ready() -> Result<(), &'static str> {
    Err("missing")
}

/// Runs from `start` until it is dropped.
pub struct Unit;

impl Unit {
    /// `broke` is called once if the sound stops for good. Fails with "missing" or "busy".
    pub fn start(
        _: Arc<Sound>,
        _: impl Fn(&'static str) + Send + 'static,
    ) -> Result<Self, &'static str> {
        Err("missing")
    }
}
