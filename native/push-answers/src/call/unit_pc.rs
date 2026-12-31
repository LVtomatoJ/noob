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
        ear.sound.out.skip();
    }
}

/// Between the devices and the line.
struct Ear {
    sound: Arc<Sound>,
    voices: AudioProcessing,
    heard: Part,
    said: Part,
    /// When the microphone last gave something.
    last: Instant,
}

impl Ear {
    fn new(sound: Arc<Sound>) -> Self {
        // These three as in the WebRTC library that Linux ships (1.3). With the crate's own values more of a real voice came
        // back in the first ten seconds, and once as loud as it went in.
        let mut echo = EchoCanceller3Config::default();
        echo.filter.coarse_reset_hangover_blocks = 0;
        echo.ep_strength.use_conservative_tail_frequency_response = false;
        echo.suppressor
            .dominant_nearend_detection
            .use_unbounded_echo_spectrum = false;
        let voices = AudioProcessing::builder()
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
            .build();
        Self {
            sound,
            voices,
            heard: Part::default(),
            said: Part::default(),
            last: Instant::now(),
        }
    }

    /// The loudspeaker wants something.
    fn heard(&mut self, out: &mut [i16]) {
        self.sound.out.pop(out);
        self.heard.add(out, |ten| {
            let _ = self.voices.process_render_i16(ten, &mut [0; TEN]); // fails for another length alone
        });
    }

    /// The microphone has something.
    fn said(&mut self, got: &[i16]) {
        self.last = Instant::now();
        self.said.add(got, |ten| {
            let mut clean = [0; TEN];
            let _ = self.voices.process_capture_i16(ten, &mut clean);
            self.sound.mic.push(&clean);
        });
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
