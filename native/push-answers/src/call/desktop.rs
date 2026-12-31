//! A call on a computer: the line and the sound, with no call of the system's around them.

use std::{
    sync::{
        Arc, Mutex, MutexGuard, PoisonError,
        atomic::Ordering::Relaxed,
        mpsc::{Receiver, RecvTimeoutError, Sender, channel},
    },
    time::Duration,
};

use tokio::sync::watch;

#[cfg(all(not(test), any(windows, target_os = "linux")))]
use super::unit;
#[cfg(all(not(test), target_os = "macos"))]
use super::unit::mac as unit;
use super::{
    EARS, LineEvent,
    line::{Line, Sound},
    tell,
};
#[cfg(test)]
use tests::device as unit;

/// How often it is looked whether the app is still there.
const LOOK: Duration = Duration::from_millis(100);

static PHONE: Mutex<Phone> = Mutex::new(Phone {
    turn: 0,
    call: None,
});

struct Phone {
    /// Counts the calls and the hang-ups: what belongs to an earlier one is over.
    turn: u64,
    call: Option<Current>,
}

/// Hung up when it is dropped: first the sound, then the line. Waits for neither.
struct Current {
    /// The sound goes on until this is gone.
    _until: Sender<()>,
    /// Whether the sound runs.
    runs: watch::Sender<bool>,
    line: Line,
}

fn phone() -> MutexGuard<'static, Phone> {
    PHONE.lock().unwrap_or_else(PoisonError::into_inner)
}

impl Phone {
    /// Whatever goes on is over. The number of what comes next.
    fn end(&mut self) -> u64 {
        self.call = None;
        self.turn += 1;
        self.turn
    }

    /// The call with this number, if it still goes on.
    fn call(&self, turn: u64) -> Option<&Current> {
        self.call.as_ref().filter(|_| self.turn == turn)
    }
}

pub async fn offer(_: String) -> Result<String, String> {
    let turn = phone().end();
    unit::ready().await?;
    let (line, sdp) = Line::open(move |event| match event {
        LineEvent::Over { why } => over(turn, why),
        other => say(turn, other),
    })?;
    let mut phone = phone();
    if phone.turn != turn {
        return Err("over".to_owned()); // hung up while the owner was still being asked
    }
    let (until, ended) = channel();
    let sound = line.sound.clone();
    std::thread::Builder::new()
        .name("noob-sound".to_owned())
        .spawn(move || run_sound(turn, sound, &ended))
        .map_err(|_| "busy")?;
    phone.call = Some(Current {
        _until: until,
        runs: watch::Sender::new(false),
        line,
    });
    Ok(sdp)
}

/// The line gets it when the sound runs, so that it is live with both. If it opened before that, what the other end says
/// would wait in its jitter buffer and be played late.
/// shortcut: when the sound is slower than the answer, the line opens only after it, which takes some tenths of a second
/// more. If that is felt, let the line open and empty the buffer in `End::talk` when the sound comes on, on the iPhone, too.
pub async fn answer(sdp: String) -> Result<(), &'static str> {
    let (turn, mut runs) = {
        let phone = phone();
        let call = phone.call.as_ref().ok_or("over")?;
        (phone.turn, call.runs.subscribe())
    };
    // An error: it was hung up.
    runs.wait_for(|runs| *runs).await.map_err(|_| "over")?;
    phone()
        .call(turn)
        .map_or(Err("over"), |call| call.line.answer(&sdp))
}

pub fn mute(on: bool) {
    let phone = phone();
    if let Some(call) = &phone.call {
        call.line.sound.muted.store(on, Relaxed);
        tell(LineEvent::Muted { on });
    }
}

pub fn hang_up() {
    phone().end();
}

/// The sound of a call, from the offer to the end. On a thread of its own: starting it can take seconds, and the other end
/// takes its time to answer as well.
fn run_sound(turn: u64, sound: Arc<Sound>, ended: &Receiver<()>) {
    /// There is one microphone.
    static ONE: Mutex<()> = Mutex::new(());

    let _one = ONE.lock().unwrap_or_else(PoisonError::into_inner);
    if phone().turn != turn {
        return; // hung up while the call before still let go of it
    }
    let _unit = match unit::Unit::start(sound, move |why| over(turn, Some(why.to_owned()))) {
        Ok(unit) => unit,
        Err(why) => return over(turn, Some(why.to_owned())),
    };
    if let Some(call) = phone().call(turn) {
        call.runs.send_replace(true);
    }
    // Nothing is sent: it is cut when the call is over.
    while ended.recv_timeout(LOOK) == Err(RecvTimeoutError::Timeout) {
        let gone = EARS
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .iter()
            .all(|ear| ear.is_closed());
        if gone {
            over(turn, None); // the app is gone: nobody else could hang up
        }
    }
}

/// The line or the sound is gone: `why`, or the other end hung up.
fn over(turn: u64, why: Option<String>) {
    let mut phone = phone();
    if phone.turn == turn {
        phone.end();
        tell(LineEvent::Over { why });
    }
}

/// Tells the app about its call.
fn say(turn: u64, event: LineEvent) {
    let phone = phone();
    let Some(call) = phone.call(turn) else { return };
    if event == LineEvent::Live {
        // What it heard before stays here. This is the thread that takes from it.
        call.line.sound.mic.skip();
    }
    tell(event);
}

#[cfg(test)]
mod tests;
