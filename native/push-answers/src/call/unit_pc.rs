//! The microphone and the loudspeaker of a call on Windows and Linux, and between the two what Apple's unit brings itself:
//! the far voice is taken out of what the microphone hears, and room noise too. Both devices are served by one thread, so
//! nothing here is shared or waited for but the rings of the line.

use std::{
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering::*},
        mpsc,
    },
    thread::{self, JoinHandle},
    time::{Duration, Instant},
};

use sonora::{
    AudioProcessing, Config, StreamConfig,
    config::{
        EchoCanceller, EchoCanceller3Config, HighPassFilter, MaxProcessingRate, NoiseSuppression,
        Pipeline,
    },
};
use tokio::sync::oneshot;

use super::line::{RATE, Sound};

#[cfg(target_os = "linux")]
#[path = "unit_pc/linux.rs"]
mod devices;
#[cfg(windows)]
#[path = "unit_pc/windows.rs"]
mod devices;

use devices::Devices;

/// What the echo canceller takes at a time: 10 ms.
const TEN: usize = RATE / 100;
/// A microphone that gives nothing for so long is opened again.
const STALLED: Duration = Duration::from_secs(2);
/// And after so long without any the sound is over.
const GONE: Duration = Duration::from_secs(5);

/// Before a call: may it use the microphone, and is there one. "denied" or "missing" where not.
pub async fn ready() -> Result<(), &'static str> {
    let (say, said) = oneshot::channel();
    thread::spawn(move || say.send(Devices::look()));
    said.await.unwrap_or(Err("busy"))
}

/// Runs from `start` until it is dropped.
pub struct Unit {
    sound: Arc<Sound>,
    stop: Arc<AtomicBool>,
    thread: Option<JoinHandle<()>>,
}

impl Unit {
    /// `broke` is called once if the sound stops for good. Fails with "missing" or "busy".
    pub fn start(
        sound: Arc<Sound>,
        broke: impl Fn(&'static str) + Send + 'static,
    ) -> Result<Self, &'static str> {
        let stop = Arc::new(AtomicBool::new(false));
        let (say, opened) = mpsc::channel();
        let (theirs, over) = (sound.clone(), stop.clone());
        let thread = thread::Builder::new()
            .name("noob-sound".to_owned())
            .spawn(move || {
                // On Windows they belong to the thread that opened them.
                let devices = match Devices::open() {
                    Ok(devices) => devices,
                    Err(why) => {
                        let _ = say.send(Err(why));
                        return;
                    }
                };
                theirs.out.skip(); // nobody else takes from it before the unit runs
                theirs.on.store(true, Release);
                let _ = say.send(Ok(()));
                if let Err(why) = run(devices, &mut Ear::new(theirs), &over) {
                    broke(why);
                }
            })
            .map_err(|_| "busy")?;
        opened.recv().unwrap_or(Err("busy"))?;
        Ok(Self {
            sound,
            stop,
            thread: Some(thread),
        })
    }
}

impl Drop for Unit {
    fn drop(&mut self) {
        self.sound.on.store(false, Release);
        self.stop.store(true, Release);
        if let Some(thread) = self.thread.take() {
            let _ = thread.join(); // the devices are free again
        }
    }
}

/// Until `stop`, on whatever devices there are. Fails when none is left.
fn run(mut devices: Devices, ear: &mut Ear, stop: &AtomicBool) -> Result<(), &'static str> {
    loop {
        let opened = Instant::now();
        while ear.last.max(opened).elapsed() < STALLED && devices.serve(ear).is_ok() {
            if stop.load(Acquire) {
                return Ok(());
            }
        }
        drop(devices);
        // Another one takes over, or this one comes back: unplugging a headset takes the system a moment.
        devices = loop {
            if stop.load(Acquire) {
                return Ok(());
            }
            let gone = ear.last.elapsed() >= GONE;
            match Devices::open() {
                Ok(devices) if !gone => break devices,
                Ok(_) => return Err("missing"), // there is one, and it gives nothing
                Err(why) if gone => return Err(why),
                Err(_) => thread::sleep(Duration::from_millis(200)),
            }
        };
        ear.anew();
    }
}

/// Between the devices and the line.
struct Ear {
    sound: Arc<Sound>,
    voices: AudioProcessing,
    heard: Part,
    said: Part,
    step: Step,
    /// When the microphone last gave something.
    last: Instant,
}

impl Ear {
    fn new(sound: Arc<Sound>) -> Self {
        Self {
            sound,
            voices: voices(),
            heard: Part::default(),
            said: Part::default(),
            step: Step::default(),
            last: Instant::now(),
        }
    }

    /// The echo now comes another way. Learned anew it is gone at once; corrected, it would be heard for a second or two. An
    /// owner who speaks over Noob just then is some 10 dB quieter for a second.
    fn anew(&mut self) {
        self.voices = voices();
        self.step = Step::default();
    }

    fn count(&mut self, samples: f64, now: Instant) {
        if self.step.add(samples, now) {
            self.anew();
        }
    }

    /// The loudspeaker wants something.
    fn heard(&mut self, out: &mut [i16], now: Instant) {
        self.count(out.len() as f64, now);
        self.sound.out.pop(out);
        self.heard.add(out, |ten| {
            let _ = self.voices.process_render_i16(ten, &mut [0; TEN]); // fails for another length alone
        });
    }

    /// The microphone has something.
    fn said(&mut self, got: &[i16], now: Instant) {
        self.last = now;
        self.count(-(got.len() as f64), now);
        self.said.add(got, |ten| {
            let mut clean = [0; TEN];
            let _ = self.voices.process_capture_i16(ten, &mut clean);
            self.sound.mic.push(&clean);
        });
    }
}

/// Takes the far voice out of the near one, and the noise of the room.
fn voices() -> AudioProcessing {
    // These three as in the WebRTC library that Linux ships (1.3). With the crate's own values more of a real voice came back
    // in the first ten seconds, and once as loud as it went in.
    let mut echo = EchoCanceller3Config::default();
    echo.filter.coarse_reset_hangover_blocks = 0;
    echo.ep_strength.use_conservative_tail_frequency_response = false;
    echo.suppressor
        .dominant_nearend_detection
        .use_unbounded_echo_spectrum = false;
    AudioProcessing::builder()
        .config(Config {
            pipeline: Pipeline {
                maximum_internal_processing_rate: MaxProcessingRate::Rate48kHz,
                ..Default::default()
            },
            echo_canceller: Some(EchoCanceller::default()),
            high_pass_filter: Some(HighPassFilter::default()),
            noise_suppression: Some(NoiseSuppression::default()),
            ..Default::default()
        })
        .echo_canceller3_config(echo)
        .capture_config(StreamConfig::new(RATE as u32, 1))
        .render_config(StreamConfig::new(RATE as u32, 1))
        .build()
}

/// Notices when a device has lost something, as on a busy machine: from then on the echo comes just that much earlier or
/// later.
#[derive(Default)]
struct Step {
    /// By how many samples the loudspeaker is ahead of the microphone. It swings, as each takes several at once, and with
    /// clocks that differ they change places. So what counts is the mean over a tenth of a second.
    ahead: f64,
    sum: f64,
    /// The most that came at once.
    most: f64,
    /// When that tenth began, and when the last samples came.
    time: Option<(Instant, Instant)>,
    /// The mean of the last two tenths. The next is held against the older one: in the other the loss may have begun.
    usual: [Option<f64>; 2],
    off: bool,
}

impl Step {
    /// The loudspeaker took so many, or the microphone gave them: then it is less than nothing. True after a loss.
    fn add(&mut self, samples: f64, now: Instant) -> bool {
        let (from, last) = self.time.unwrap_or((now, now));
        self.sum += self.ahead * (now - last).as_secs_f64();
        self.ahead += samples;
        self.most = self.most.max(samples.abs());
        self.time = Some((from, now));
        let time = (now - from).as_secs_f64();
        if time < 0.1 {
            return false;
        }
        let mean = self.sum / time;
        // 3 ms. What comes in large pieces is lost in such, and its mean is less exact.
        let much = (self.most / 4.).max(150.);
        (self.sum, self.most, self.time) = (0., 0., Some((now, now)));
        // Once is this thread being late, and nothing is lost.
        if self.usual[0].is_some_and(|usual| (mean - usual).abs() > much) {
            return std::mem::replace(&mut self.off, true);
        }
        (self.usual, self.off) = ([self.usual[1], Some(mean)], false);
        false
    }
}

/// Devices take and give as much as they like. This makes it pieces of ten milliseconds.
struct Part {
    samples: [i16; TEN],
    len: usize,
}

impl Default for Part {
    fn default() -> Self {
        Self {
            samples: [0; TEN],
            len: 0,
        }
    }
}

impl Part {
    fn add(&mut self, mut more: &[i16], mut whole: impl FnMut(&[i16; TEN])) {
        while !more.is_empty() {
            let (now, later) = more.split_at(more.len().min(TEN - self.len));
            self.samples[self.len..][..now.len()].copy_from_slice(now);
            self.len += now.len();
            more = later;
            if self.len == TEN {
                self.len = 0;
                whole(&self.samples);
            }
        }
    }
}

#[cfg(test)]
#[path = "unit_pc/tests.rs"]
mod tests;
