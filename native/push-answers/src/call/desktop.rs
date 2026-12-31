//! A call on a computer: the line and the sound, with no call of the system's around them.

use std::sync::{
    Mutex, MutexGuard, PoisonError,
    atomic::Ordering::Relaxed,
    mpsc::{Sender, channel},
};

#[cfg(all(not(test), any(windows, target_os = "linux")))]
use super::unit;
#[cfg(all(not(test), target_os = "macos"))]
use super::unit::mac as unit;
use super::{EARS, LineEvent, line::Line, tell};
#[cfg(test)]
use tests::device as unit;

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
    sound: Option<Sender<()>>,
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
}

pub async fn offer(_: String) -> Result<String, String> {
    let turn = phone().end();
    unit::ready().await?;
    let (line, sdp) = Line::open(move |event| match event {
        LineEvent::Live => live(turn),
        LineEvent::Over { why } => over(turn, why),
        other => say(turn, other),
    })?;
    let mut phone = phone();
    if phone.turn != turn {
        return Err("over".to_owned()); // hung up while the owner was still being asked
    }
    phone.call = Some(Current { sound: None, line });
    Ok(sdp)
}

pub async fn answer(sdp: String) -> Result<(), &'static str> {
    phone()
        .call
        .as_ref()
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

/// The line is open: now the sound, on a thread of its own, as starting it takes tenths of a second.
fn live(turn: u64) {
    /// There is one microphone.
    static ONE: Mutex<()> = Mutex::new(());

    let mut phone = phone();
    if phone.turn != turn {
        return;
    }
    let Some(call) = &mut phone.call else { return };
    let (until, ended) = channel();
    call.sound = Some(until);
    let sound = call.line.sound.clone();
    drop(phone);
    let started = std::thread::Builder::new()
        .name("noob-sound".to_owned())
        .spawn(move || {
            let _one = ONE.lock().unwrap_or_else(PoisonError::into_inner);
            if self::phone().turn != turn {
                return; // hung up while the call before still let go of it
            }
            match unit::Unit::start(sound, move |why| over(turn, Some(why.to_owned()))) {
                Ok(_unit) => {
                    say(turn, LineEvent::Live);
                    let _ = ended.recv(); // nothing is sent: it returns when the call is over
                }
                Err(why) => over(turn, Some(why.to_owned())),
            }
        });
    if started.is_err() {
        over(turn, Some("busy".to_owned()));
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

/// Tells the app about its call. If the app is gone, the call goes, too: nobody else could hang up.
fn say(turn: u64, event: LineEvent) {
    let mut phone = phone();
    if phone.turn == turn {
        tell(event);
        if EARS
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .is_empty()
        {
            phone.end();
        }
    }
}

#[cfg(test)]
mod tests;
