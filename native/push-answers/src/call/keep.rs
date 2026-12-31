//! When the sound of a Mac is started again, and when it is given up. Nothing of Apple's in it, so that it can be tried
//! anywhere.

use std::{
    sync::mpsc::{Receiver, RecvTimeoutError},
    time::Duration,
};

/// So many looks without a sound, and it is started again. A headset without a wire takes its time to begin.
const SILENT: u32 = 6;
/// So often without a sound in between, and it is given up. While devices come and go the first try may be too early.
const TRIES: u32 = 4;

/// Keeps a `unit` running on the devices that are the system's choice, from one that runs on `on` until `stopped` hears
/// something or nobody can stop it any more. Some: it is given up, and why.
///
/// It looks rather than being told: the system tells of another device, but not of one that has fallen silent.
pub fn keep<D: PartialEq, U>(
    look: Duration,
    stopped: &Receiver<()>,
    (mut on, unit): (D, U),
    devices: impl Fn() -> D,
    sounds: impl Fn(&U) -> bool,
    start: impl Fn() -> Result<U, &'static str>,
) -> Option<&'static str> {
    let (mut unit, mut silent, mut tries, mut why) = (Some(unit), 0, 0, "busy");
    while stopped.recv_timeout(look) == Err(RecvTimeoutError::Timeout) {
        let now = devices();
        if now == on
            && let Some(unit) = &unit
        {
            if sounds(unit) {
                (silent, tries) = (0, 0);
                continue;
            }
            silent += 1;
            if silent < SILENT {
                continue;
            }
        }
        unit = None; // there is one microphone
        if tries == TRIES {
            return Some(why);
        }
        (on, silent, tries) = (now, 0, tries + 1);
        match start() {
            Ok(new) => unit = Some(new),
            Err(not) => why = not,
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    use std::{
        cell::{Cell, RefCell},
        sync::mpsc::channel,
    };

    /// What it did, when at each look the device is `(which, whether it sounds)`; 0 cannot be started. Stopped after the last.
    fn kept(looks: &[(u32, bool)]) -> (Option<&'static str>, Vec<u32>, usize) {
        let (stop, stopped) = channel();
        let (stop, at, open) = (Cell::new(Some(stop)), Cell::new(0), Cell::new(1));
        let started = RefCell::new(Vec::new());
        /// Counts itself.
        struct Unit<'a>(&'a Cell<i32>);
        impl Drop for Unit<'_> {
            fn drop(&mut self) {
                self.0.set(self.0.get() - 1);
            }
        }
        let now = || looks[at.get().min(looks.len()) - 1];
        let why = keep(
            Duration::from_millis(1),
            &stopped,
            (1, Unit(&open)),
            || {
                at.set(at.get() + 1);
                if at.get() >= looks.len() {
                    stop.take();
                }
                now().0
            },
            |_| now().1,
            || {
                assert_eq!(open.get(), 0, "there is one microphone");
                started.borrow_mut().push(now().0);
                if now().0 == 0 {
                    return Err("missing");
                }
                open.set(1);
                Ok(Unit(&open))
            },
        );
        assert_eq!(open.get(), 0, "nothing is left open");
        (why, started.into_inner(), at.get())
    }

    #[test]
    fn it_follows_the_device_and_starts_again_what_fell_silent() {
        assert_eq!(kept(&[(1, true); 50]), (None, vec![], 50));
        let other = [(1, true), (2, false), (2, false), (2, true), (1, true)];
        assert_eq!(kept(&other), (None, vec![2, 1], 5));
        // Slow to begin is not silent.
        let slow = [&[(1, false); 5][..], &[(1, true)], &[(1, false); 5]].concat();
        assert_eq!(kept(&slow), (None, vec![], 11));
        let fell = [&[(1, true)][..], &[(1, false); 6], &[(1, true); 9]].concat();
        assert_eq!(kept(&fell), (None, vec![1], 16));
        // None for a moment, between two.
        let gone = [(1, true), (0, false), (0, false), (3, false), (3, true)];
        assert_eq!(kept(&gone), (None, vec![0, 0, 3], 5));
    }

    #[test]
    fn it_gives_up_and_says_why() {
        assert_eq!(kept(&[(0, false); 50]), (Some("missing"), vec![0; 4], 5));
        // It starts each time, and is never heard.
        assert_eq!(kept(&[(1, false); 50]), (Some("busy"), vec![1; 4], 30));
    }
}
