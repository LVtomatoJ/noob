//! A call with Noob: `CallLine` of app/call.ts. `line` is the line itself and knows nothing of the device; `unit` is the
//! sound. `ios` makes it one of the iPhone's own calls, `desktop` goes without a call of the system's.

use std::sync::{Mutex, PoisonError};

use nsh_core::{element::CallCx, prelude::*};
use tokio::sync::mpsc::{UnboundedSender, unbounded_channel};

#[cfg(any(target_os = "macos", windows, target_os = "linux"))]
mod desktop;
#[cfg(target_os = "ios")]
mod ios;
#[cfg(any(target_os = "macos", test))]
mod keep;
pub mod line;
// The tests of `desktop` have a sound of their own.
#[cfg(any(target_os = "ios", target_os = "macos"))]
#[cfg_attr(test, allow(dead_code))]
mod unit;
#[cfg(any(windows, target_os = "linux"))]
#[cfg_attr(test, allow(dead_code))]
#[path = "call/unit_pc.rs"]
pub mod unit; // examples/sound.rs

#[cfg(any(target_os = "macos", windows, target_os = "linux"))]
use desktop as phone;
#[cfg(target_os = "ios")]
use ios as phone;
/// No call here.
#[cfg(not(any(target_os = "ios", target_os = "macos", windows, target_os = "linux")))]
mod phone {
    pub async fn offer(_: String) -> Result<String, String> {
        Err("busy".to_owned())
    }
    pub async fn answer(_: String) -> Result<(), &'static str> {
        Err("over")
    }
    pub fn mute(_: bool) {}
    pub fn hang_up() {}
}

/// What happens on the line (app/call.ts).
#[derive(Debug, Clone, PartialEq, JsObject)]
#[prop(tag = "type")]
pub enum LineEvent {
    /// Both ends hear each other.
    Live,
    /// It ended. `why` when it broke.
    Over {
        #[prop(skip_none, ts = "string")] // left out, never null
        why: Option<String>,
    },
    /// Muted or not, also when it was done on the system's screen.
    Muted { on: bool },
    /// How loud each end is, 0 to 1, ten times a second.
    Level { me: f64, noob: f64 },
}

/// Who listens. One that has gone is taken out at the next event.
static EARS: Mutex<Vec<UnboundedSender<LineEvent>>> = Mutex::new(Vec::new());

#[cfg_attr(
    not(any(target_os = "ios", target_os = "macos", windows, target_os = "linux")),
    allow(dead_code)
)]
fn tell(event: LineEvent) {
    EARS.lock()
        .unwrap_or_else(PoisonError::into_inner)
        .retain(|ear| ear.send(event.clone()).is_ok());
}

/// A call with Noob on this device. One at a time.
#[module]
pub struct Call;

#[module]
impl Call {
    /// Asks for the microphone, starts a call of the system's where there are such, and describes this end. Throws "denied"
    /// when the owner refuses the microphone, "missing" when there is none, "over" when it was hung up meanwhile, "network"
    /// without one, and "busy" when the system wants no call.
    pub async fn offer(title: String) -> Result<String, JsError> {
        phone::offer(title).await.map_err(JsError::Error)
    }

    /// The other end's description: the line opens. On a computer once the sound runs, and until then this does not return:
    /// "over" when it was hung up meanwhile.
    pub async fn answer(sdp: String) -> Result<(), JsError> {
        phone::answer(sdp)
            .await
            .map_err(|why| JsError::Error(why.to_owned()))
    }

    /// The event `muted` says when it is done.
    pub fn mute(on: bool) {
        phone::mute(on);
    }

    /// No event follows: who hangs up here knows.
    pub fn hang_up() {
        phone::hang_up();
    }

    /// Hears what happens on the line until the function it returns is called.
    pub fn on(#[args(event)] hears: Callback<LineEvent>, cx: CallCx<'_>) -> Stop {
        let (ear, mut events) = unbounded_channel();
        let stop = ear.downgrade();
        EARS.lock()
            .unwrap_or_else(PoisonError::into_inner)
            .push(ear);
        cx.start(async move {
            while let Some(event) = events.recv().await {
                hears.post(event);
            }
        });
        Stop::new(move || {
            if let Some(ear) = stop.upgrade() {
                EARS.lock()
                    .unwrap_or_else(PoisonError::into_inner)
                    .retain(|e| !e.same_channel(&ear));
            }
        })
    }
}
