//! The voice unit on a Mac: `Unit` as desktop.rs wants it. There is no audio session here, so this asks for the microphone
//! itself and follows the devices the owner chooses.

use std::{
    cell::Cell,
    mem::size_of,
    ptr::NonNull,
    sync::{
        Arc,
        mpsc::{Sender, channel},
    },
    thread::JoinHandle,
    time::Duration,
};

use block2::RcBlock;
use objc2::{class, msg_send, runtime::Bool};
use objc2_core_audio::{
    AudioObjectGetPropertyData, AudioObjectID, AudioObjectPropertyAddress,
    AudioObjectPropertySelector, kAudioHardwarePropertyDefaultInputDevice,
    kAudioHardwarePropertyDefaultOutputDevice, kAudioObjectPropertyElementMain,
    kAudioObjectPropertyScopeGlobal, kAudioObjectSystemObject, kAudioObjectUnknown,
};
use objc2_foundation::{NSBundle, NSString};
use tokio::sync::oneshot;

use crate::call::{keep::keep, line::Sound};

/// How often it looks after the devices and the sound: silent for 3 s, it is started again (`keep`).
const LOOK: Duration = Duration::from_millis(500);

#[link(name = "AVFoundation", kind = "framework")]
unsafe extern "C" {
    static AVMediaTypeAudio: &'static NSString;
}

/// Before a call: may it use the microphone, and is there one. "denied" or "missing" where not.
pub async fn ready() -> Result<(), &'static str> {
    // The system ends an app that asks without saying why.
    let why = NSString::from_str("NSMicrophoneUsageDescription");
    if NSBundle::mainBundle()
        .objectForInfoDictionaryKey(&why)
        .is_none()
    {
        log::error!("calls need {why} in the app's Info.plist");
        return Err("denied");
    }
    drop(why);
    if !allowed().await {
        return Err("denied");
    }
    if chosen(kAudioHardwarePropertyDefaultInputDevice) == kAudioObjectUnknown {
        return Err("missing");
    }
    Ok(())
}

/// Asks the owner, once in the life of the app.
async fn allowed() -> bool {
    let (say, said) = oneshot::channel();
    let say = Cell::new(Some(say));
    let answered = RcBlock::new(move |yes: Bool| {
        if let Some(say) = say.take() {
            let _ = say.send(yes.as_bool());
        }
    });
    // SAFETY: a documented method, from any thread, and a constant of the system. It keeps the block and calls it once, on a
    // thread of its own; all the block holds may go there.
    let () = unsafe {
        msg_send![
            class!(AVCaptureDevice),
            requestAccessForMediaType: AVMediaTypeAudio,
            completionHandler: &*answered,
        ]
    };
    drop(answered);
    said.await.unwrap_or(false)
}

/// The device the owner has chosen in the system's settings, or the system itself when that one went.
fn chosen(which: AudioObjectPropertySelector) -> AudioObjectID {
    let mut what = AudioObjectPropertyAddress {
        mSelector: which,
        mScope: kAudioObjectPropertyScopeGlobal,
        mElement: kAudioObjectPropertyElementMain,
    };
    let mut id = kAudioObjectUnknown; // and it stays that if the system has no answer
    let mut size = size_of::<AudioObjectID>() as u32;
    // SAFETY: all three live through the call, and it writes one id, the size it is told.
    unsafe {
        AudioObjectGetPropertyData(
            kAudioObjectSystemObject as AudioObjectID,
            NonNull::from(&mut what),
            0,
            std::ptr::null(),
            NonNull::from(&mut size),
            NonNull::from(&mut id).cast(),
        )
    };
    id
}

fn devices() -> [AudioObjectID; 2] {
    [
        kAudioHardwarePropertyDefaultInputDevice,
        kAudioHardwarePropertyDefaultOutputDevice,
    ]
    .map(chosen)
}

/// Runs from `start` until it is dropped.
/// shortcut: started when the line is open, and the first unit of a process can take 3 s (Firefox measured it on macOS 14).
/// If that is felt, make it while the line still opens and only start it then.
pub struct Unit {
    /// Taken away, the thread stops.
    on: Option<Sender<()>>,
    thread: Option<JoinHandle<()>>,
}

impl Unit {
    /// `broke` is called once if the sound stops for good. Fails with "missing" or "busy".
    pub fn start(
        sound: Arc<Sound>,
        broke: impl Fn(&'static str) + Send + 'static,
    ) -> Result<Self, &'static str> {
        let ((on, stopped), (say, said)) = (channel(), channel());
        let thread = std::thread::Builder::new()
            .name("noob-unit".to_owned())
            .spawn(move || {
                let start = || {
                    if chosen(kAudioHardwarePropertyDefaultInputDevice) == kAudioObjectUnknown {
                        return Err("missing");
                    }
                    super::Unit::start(sound.clone()).map_err(|status| {
                        log::warn!("no sound for a call: {status}");
                        "busy"
                    })
                };
                // Asked before, so that a change meanwhile is one.
                let on = devices();
                let unit = match start() {
                    Ok(unit) => unit,
                    Err(why) => {
                        let _ = say.send(Err(why));
                        return;
                    }
                };
                let _ = say.send(Ok(()));
                let given_up = keep(
                    LOOK,
                    &stopped,
                    (on, unit),
                    devices,
                    super::Unit::sounds,
                    start,
                );
                if let Some(why) = given_up {
                    broke(why);
                }
            })
            .map_err(|_| "busy")?;
        said.recv().unwrap_or(Err("busy"))?;
        Ok(Self {
            on: Some(on),
            thread: Some(thread),
        })
    }
}

impl Drop for Unit {
    /// Returns when the microphone is let go.
    fn drop(&mut self) {
        self.on = None;
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}
