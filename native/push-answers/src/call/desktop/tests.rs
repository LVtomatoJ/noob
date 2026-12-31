//! Real lines within this machine, and a device that is none.

use super::*;

use std::{
    sync::{Weak, atomic::Ordering::Acquire},
    thread::JoinHandle,
    time::Instant,
};

use tokio::sync::{
    mpsc::{UnboundedReceiver, error::TryRecvError, unbounded_channel},
    oneshot,
};

use crate::call::line::RATE;

/// What `unit` is on a real one.
pub mod device {
    use super::*;

    static DEVICE: Mutex<Device> = Mutex::new(Device::NEW);

    pub struct Device {
        /// What it says before a call, and what it waits for until then: the owner is asked.
        pub ready: Option<&'static str>,
        pub asks: Option<oneshot::Receiver<()>>,
        /// What it says when it is to start, and what it waits for until then.
        pub starts: Option<&'static str>,
        pub slow: Option<Receiver<()>>,
        pub asked: bool,
        /// How many run now, and how many ever did.
        pub open: usize,
        pub ever: usize,
        pub broke: Option<Box<dyn Fn(&'static str) + Send>>,
    }

    impl Device {
        pub const NEW: Self = Self {
            ready: None,
            asks: None,
            starts: None,
            slow: None,
            asked: false,
            open: 0,
            ever: 0,
            broke: None,
        };
    }

    pub fn device() -> MutexGuard<'static, Device> {
        DEVICE.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub async fn ready() -> Result<(), &'static str> {
        let asks = device().asks.take();
        if let Some(asks) = asks {
            asks.await.unwrap();
        }
        device().ready.map_or(Ok(()), Err)
    }

    pub struct Unit(Arc<Sound>);

    impl Unit {
        pub fn start(
            sound: Arc<Sound>,
            broke: impl Fn(&'static str) + Send + 'static,
        ) -> Result<Self, &'static str> {
            let slow = {
                let mut device = device();
                device.asked = true;
                device.slow.take()
            };
            if let Some(slow) = slow {
                let _ = slow.recv();
            }
            let mut device = device();
            if let Some(why) = device.starts {
                return Err(why);
            }
            assert_eq!(device.open, 0, "there is one microphone");
            device.open += 1;
            device.ever += 1;
            device.broke = Some(Box::new(broke));
            sound.on.store(true, std::sync::atomic::Ordering::Release);
            Ok(Self(sound))
        }
    }

    impl Drop for Unit {
        fn drop(&mut self) {
            self.0.on.store(false, std::sync::atomic::Ordering::Release);
            device().open -= 1;
        }
    }
}

/// One test at a time: the device, the call and who listens are there once. Each begins with nothing left of the one before.
struct Test {
    events: UnboundedReceiver<LineEvent>,
    _one: MutexGuard<'static, ()>,
}

fn test() -> Test {
    static ONE: Mutex<()> = Mutex::new(());
    let one = ONE.lock().unwrap_or_else(PoisonError::into_inner);
    hang_up();
    until("the call of the test before is gone", || {
        device::device().open == 0
    });
    *device::device() = device::Device::NEW;
    let (ear, events) = unbounded_channel();
    *EARS.lock().unwrap_or_else(PoisonError::into_inner) = vec![ear];
    Test { events, _one: one }
}

fn until(what: &str, is: impl Fn() -> bool) {
    let late = Instant::now() + Duration::from_secs(10);
    while !is() {
        assert!(Instant::now() < late, "{what}");
        std::thread::sleep(Duration::from_millis(2));
    }
}

fn run<T>(f: impl Future<Output = T>) -> T {
    tokio::runtime::Builder::new_current_thread()
        .build()
        .unwrap()
        .block_on(f)
}

/// The sound takes until this is dropped to start.
fn slow() -> Sender<()> {
    let (until, slow) = channel();
    device::device().slow = Some(slow);
    until
}

/// A call that was offered, its sound, and what became of it at the other end.
struct Offered {
    sound: Weak<Sound>,
    far: std::cell::Cell<Option<Line>>,
    answer: String,
    far_hears: std::sync::mpsc::Receiver<LineEvent>,
}

fn offered() -> Offered {
    let sdp = run(offer("A talk".to_owned())).unwrap();
    let sound = Arc::downgrade(&phone().call.as_ref().unwrap().line.sound);
    let (tell, far_hears) = channel();
    let (far, answer) = Line::take(&sdp, move |e| drop(tell.send(e)));
    Offered {
        sound,
        far: std::cell::Cell::new(Some(far)),
        answer,
        far_hears,
    }
}

impl Offered {
    fn answered(self) -> Self {
        run(answer(self.answer.clone())).unwrap();
        self
    }

    /// Answered on another thread, as that waits for the sound.
    fn answering(&self) -> JoinHandle<Result<(), &'static str>> {
        let sdp = self.answer.clone();
        std::thread::spawn(|| run(answer(sdp)))
    }

    fn far_is_live(&self) {
        assert_eq!(
            self.far_hears.recv_timeout(Duration::from_secs(10)),
            Ok(LineEvent::Live)
        );
    }

    /// Its line's thread is gone with its sockets, and its sound: each of them held this.
    fn lets_go(&self) {
        until("nothing is left of it", || self.sound.strong_count() == 0);
    }

    fn is_gone(&self) {
        self.lets_go();
        assert_eq!(device::device().open, 0, "the microphone is let go");
        assert!(phone().call.is_none());
        assert_eq!(run(answer(self.answer.clone())), Err("over"));
    }
}

impl Test {
    /// The next that is not a level.
    fn next(&mut self) -> LineEvent {
        let late = Instant::now() + Duration::from_secs(10);
        loop {
            match self.events.try_recv() {
                Ok(LineEvent::Level { .. }) => {}
                Ok(event) => return event,
                Err(e) => {
                    assert!(e == TryRecvError::Empty && Instant::now() < late, "{e}");
                    std::thread::sleep(Duration::from_millis(2));
                }
            }
        }
    }

    /// No event but levels so far, nor in a moment.
    fn hears_nothing(&mut self) {
        std::thread::sleep(Duration::from_millis(300));
        while let Ok(event) = self.events.try_recv() {
            assert!(matches!(event, LineEvent::Level { .. }), "{event:?}");
        }
    }
}

#[test]
fn a_call_with_its_sound_from_the_offer_to_the_end() {
    let mut test = test();
    let call = offered();
    until("the sound does not wait for the answer", || {
        device::device().open == 1
    });
    test.hears_nothing();
    let call = call.answered();
    assert_eq!(test.next(), LineEvent::Live);
    assert_eq!(device::device().open, 1);
    let sound = call.sound.upgrade().unwrap();
    assert!(sound.on.load(Acquire));
    for on in [true, false] {
        mute(on);
        assert_eq!(test.next(), LineEvent::Muted { on });
        assert_eq!(sound.muted.load(Relaxed), on);
    }
    until("levels come", || !test.events.is_empty());
    drop(sound);

    hang_up();
    call.is_gone();
    test.hears_nothing();
    mute(true);
    test.hears_nothing();
    let far = std::iter::from_fn(|| call.far_hears.recv_timeout(Duration::from_secs(5)).ok())
        .find(|e| matches!(e, LineEvent::Over { .. }));
    assert_eq!(far, Some(LineEvent::Over { why: None }), "it was told");
}

#[test]
fn a_sound_slower_than_the_answer() {
    let mut test = test();
    let sound_starts = slow();
    let call = offered();
    let answering = call.answering();
    until("the sound starts", || device::device().asked);
    test.hears_nothing();
    // It would speak, and be heard late.
    assert!(call.far_hears.try_recv().is_err(), "the line is not open");
    assert!(!answering.is_finished());

    drop(sound_starts);
    assert_eq!(answering.join().unwrap(), Ok(()));
    assert_eq!(test.next(), LineEvent::Live);
    assert_eq!(device::device().open, 1);
    call.far_is_live();
}

#[test]
fn what_the_microphone_heard_before_it_was_live_stays_here() {
    let mut test = test();
    let call = offered();
    until("the sound runs", || device::device().open == 1);
    let sound = call.sound.upgrade().unwrap();
    // It ends within a packet, the rest of which comes when the line is open.
    for _ in 0..50 {
        sound.mic.push(&[10_000; RATE / 100 + 1]);
        until("it is taken", || sound.mic.len() < RATE / 50);
    }
    assert!(!sound.mic.is_empty());
    let call = call.answered();
    assert_eq!(test.next(), LineEvent::Live);
    call.far_is_live();
    let far = call.far.take().unwrap();
    far.sound
        .on
        .store(true, std::sync::atomic::Ordering::Release);
    let (mut heard, mut part) = (0, [0; RATE / 100]);
    for _ in 0..100 {
        sound.mic.push(&[0; RATE / 100]);
        far.sound.out.pop(&mut part);
        heard = heard.max(part.iter().map(|s| s.unsigned_abs()).max().unwrap());
        std::thread::sleep(Duration::from_millis(10));
    }
    assert!(heard < 50, "{heard}");
}

#[test]
fn hung_up_before_it_was_a_call() {
    let mut test = test();
    // While the owner is asked for the microphone.
    let (allow, asks) = oneshot::channel();
    device::device().asks = Some(asks);
    let offering = std::thread::spawn(|| run(offer(String::new())));
    until("the owner is asked", || device::device().asks.is_none());
    hang_up();
    allow.send(()).unwrap();
    assert_eq!(offering.join().unwrap(), Err("over".to_owned()));
    assert!(phone().call.is_none());

    // Before the other end answered.
    let call = offered();
    hang_up();
    call.is_gone();

    // While it opens.
    let call = offered().answered();
    hang_up();
    call.is_gone();

    // While the sound starts, with the answer there.
    let sound_starts = slow();
    device::device().asked = false;
    let ever = device::device().ever;
    let call = offered();
    let answering = call.answering();
    until("the sound starts", || device::device().asked);
    hang_up();
    assert_eq!(answering.join().unwrap(), Err("over"), "at once");
    drop(sound_starts);
    until("it still started", || device::device().ever == ever + 1);
    call.is_gone();
    test.hears_nothing();
}

#[test]
fn no_microphone_and_no_sound() {
    let mut test = test();
    for why in ["denied", "missing"] {
        device::device().ready = Some(why);
        assert_eq!(run(offer(String::new())), Err(why.to_owned()));
        assert!(phone().call.is_none());
    }
    device::device().ready = None;
    device::device().starts = Some("busy");
    let sound_starts = slow();
    let call = offered();
    let answering = call.answering();
    drop(sound_starts);
    let why = Some("busy".to_owned());
    assert_eq!(test.next(), LineEvent::Over { why });
    call.is_gone();
    assert_eq!(answering.join().unwrap(), Err("over"));
    test.hears_nothing();

    // It ran, and stops before the other end answered.
    device::device().starts = None;
    let call = offered();
    until("the sound runs", || device::device().open == 1);
    let broke = device::device().broke.take().unwrap();
    broke("missing");
    let why = Some("missing".to_owned());
    assert_eq!(test.next(), LineEvent::Over { why });
    call.is_gone();
    test.hears_nothing();
}

#[test]
fn a_second_call_takes_the_place_of_the_first() {
    let mut test = test();
    let first = offered().answered();
    assert_eq!(test.next(), LineEvent::Live);
    let second = offered();
    first.lets_go();
    let second = second.answered();
    assert_eq!(test.next(), LineEvent::Live, "nothing about the first");
    assert_eq!(device::device().open, 1);
    assert_eq!(device::device().ever, 2);

    // The end of the first is not the end of the second.
    first.far.take();
    test.hears_nothing();
    assert!(phone().call.is_some());
    hang_up();
    second.is_gone();
}

#[test]
fn the_other_end_hangs_up_and_the_device_goes() {
    let mut test = test();
    let call = offered().answered();
    assert_eq!(test.next(), LineEvent::Live);
    call.far.take();
    // To the line it is "network" if its data channel was still opening.
    assert!(matches!(test.next(), LineEvent::Over { .. }));
    call.is_gone();

    let call = offered().answered();
    assert_eq!(test.next(), LineEvent::Live);
    let broke = device::device().broke.take().unwrap();
    broke("missing");
    let why = Some("missing".to_owned());
    assert_eq!(test.next(), LineEvent::Over { why });
    call.is_gone();
    broke("missing");
    test.hears_nothing();
}

#[test]
fn nobody_is_left_to_hang_up() {
    for answered in [false, true] {
        let mut test = test();
        let mut call = offered();
        until("the sound runs", || device::device().open == 1);
        if answered {
            call = call.answered();
            assert_eq!(test.next(), LineEvent::Live);
        }
        test.events.close(); // the app is gone, or begins anew
        call.is_gone();
    }
}
