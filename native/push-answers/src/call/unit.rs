//! The microphone and the loudspeaker of a call: the system's unit for voices, which takes the far voice out of what the
//! microphone hears, and room noise too.

use std::{
    ffi::c_void,
    mem::size_of,
    ptr::NonNull,
    slice,
    sync::{
        Arc,
        atomic::{AtomicU8, Ordering::*},
    },
};

use objc2_audio_toolbox::{
    AURenderCallbackStruct, AudioComponentDescription, AudioComponentFindNext,
    AudioComponentInstanceDispose, AudioComponentInstanceNew, AudioOutputUnitStart,
    AudioOutputUnitStop, AudioUnit, AudioUnitInitialize, AudioUnitRender,
    AudioUnitRenderActionFlags, AudioUnitSetProperty, AudioUnitUninitialize,
    kAudioOutputUnitProperty_EnableIO, kAudioOutputUnitProperty_SetInputCallback,
    kAudioUnitManufacturer_Apple, kAudioUnitProperty_SetRenderCallback,
    kAudioUnitProperty_StreamFormat, kAudioUnitScope_Global, kAudioUnitScope_Input,
    kAudioUnitScope_Output, kAudioUnitSubType_VoiceProcessingIO, kAudioUnitType_Output,
};
#[cfg(target_os = "macos")]
use objc2_audio_toolbox::{
    AUVoiceIOOtherAudioDuckingConfiguration, AUVoiceIOOtherAudioDuckingLevel,
    kAUVoiceIOProperty_OtherAudioDuckingConfiguration, kAudioUnitProperty_MaximumFramesPerSlice,
};
#[cfg(target_os = "ios")]
use objc2_audio_toolbox::{AudioUnitGetProperty, kAudioOutputUnitProperty_IsRunning};
use objc2_core_audio_types::{
    AudioBuffer, AudioBufferList, AudioStreamBasicDescription, AudioTimeStamp,
    kAudioFormatFlagIsPacked, kAudioFormatFlagIsSignedInteger, kAudioFormatLinearPCM,
};

use super::line::{RATE, Sound};

#[cfg(target_os = "macos")]
pub mod mac;

type Status = i32;

/// The unit's two sides.
const MIC: u32 = 1;
const OUT: u32 = 0;

/// Runs from `start` until it is dropped.
pub struct Unit {
    unit: AudioUnit,
    /// Lent to the callbacks. Freed when none can run any more.
    ear: NonNull<Ear>,
}

struct Ear {
    unit: AudioUnit,
    sound: Arc<Sound>,
    /// Which sides had something since it was last asked: `1 << MIC`, `1 << OUT`.
    had: AtomicU8,
}

impl Unit {
    /// On the iPhone the audio session must be active. A Mac takes the devices that are chosen now.
    pub fn start(sound: Arc<Sound>) -> Result<Self, Status> {
        let mut what = AudioComponentDescription {
            componentType: kAudioUnitType_Output,
            componentSubType: kAudioUnitSubType_VoiceProcessingIO,
            componentManufacturer: kAudioUnitManufacturer_Apple,
            componentFlags: 0,
            componentFlagsMask: 0,
        };
        let mut unit: AudioUnit = std::ptr::null_mut();
        // SAFETY: both structures live through the calls; `FindNext` takes null for "from the first".
        unsafe {
            let component = AudioComponentFindNext(std::ptr::null_mut(), NonNull::from(&mut what));
            if component.is_null() {
                return Err(-1);
            }
            done(AudioComponentInstanceNew(
                component,
                NonNull::from(&mut unit),
            ))?;
        }
        // From here on dropping it cleans up, however far it got.
        let this = Self {
            unit,
            ear: NonNull::from(Box::leak(Box::new(Ear {
                unit,
                sound: sound.clone(),
                had: AtomicU8::new(0),
            }))),
        };

        let format = AudioStreamBasicDescription {
            mSampleRate: RATE as f64,
            mFormatID: kAudioFormatLinearPCM,
            mFormatFlags: kAudioFormatFlagIsSignedInteger | kAudioFormatFlagIsPacked,
            mBytesPerPacket: 2,
            mFramesPerPacket: 1,
            mBytesPerFrame: 2,
            mChannelsPerFrame: 1,
            mBitsPerChannel: 16,
            mReserved: 0,
        };
        let calls = |f| AURenderCallbackStruct {
            inputProc: f,
            inputProcRefCon: this.ear.as_ptr().cast(),
        };
        this.set(
            kAudioOutputUnitProperty_EnableIO,
            kAudioUnitScope_Input,
            MIC,
            &1_u32,
        )?;
        this.set(
            kAudioUnitProperty_StreamFormat,
            kAudioUnitScope_Output,
            MIC,
            &format,
        )?;
        this.set(
            kAudioUnitProperty_StreamFormat,
            kAudioUnitScope_Input,
            OUT,
            &format,
        )?;
        this.set(
            kAudioOutputUnitProperty_SetInputCallback,
            kAudioUnitScope_Global,
            // Apple's own examples, and what is known to work: one of the unit as a whole on a Mac.
            if cfg!(target_os = "macos") { 0 } else { MIC },
            &calls(Some(said)),
        )?;
        this.set(
            kAudioUnitProperty_SetRenderCallback,
            kAudioUnitScope_Input,
            OUT,
            &calls(Some(heard)),
        )?;
        // The call goes on where the unit refuses one of these.
        #[cfg(target_os = "macos")]
        {
            // Else a Mac turns the sound of every other app far down for the length of the call.
            let _ = this.set(
                kAUVoiceIOProperty_OtherAudioDuckingConfiguration,
                kAudioUnitScope_Global,
                0,
                &AUVoiceIOOtherAudioDuckingConfiguration {
                    mEnableAdvancedDucking: 0,
                    mDuckingLevel: AUVoiceIOOtherAudioDuckingLevel::Min,
                },
            );
            // What a slow microphone gives at once is several times as much at our rate.
            let _ = this.set(
                kAudioUnitProperty_MaximumFramesPerSlice,
                kAudioUnitScope_Global,
                0,
                &4096_u32,
            );
        }
        sound.out.skip(); // nobody else takes from it before the unit runs
        // SAFETY: a live unit, set up as the documentation asks.
        unsafe {
            done(AudioUnitInitialize(unit))?;
            done(AudioOutputUnitStart(unit))?;
        }
        sound.on.store(true, Release);
        Ok(this)
    }

    /// The type of `value` must be the one the documentation names for `property`.
    fn set<T>(&self, property: u32, scope: u32, side: u32, value: &T) -> Result<(), Status> {
        // SAFETY: a live unit, which copies `value` within the call and is told its size.
        done(unsafe {
            AudioUnitSetProperty(
                self.unit,
                property,
                scope,
                side,
                std::ptr::from_ref(value).cast(),
                size_of::<T>() as u32,
            )
        })
    }

    /// The microphone gave something and the loudspeaker took something since this was last asked.
    #[cfg(target_os = "macos")]
    fn sounds(&self) -> bool {
        // SAFETY: alive as long as `self` is.
        unsafe { self.ear.as_ref() }.had.swap(0, Relaxed) == 1 << MIC | 1 << OUT
    }

    /// The system stops it when the hardware changes under it.
    #[cfg(target_os = "ios")]
    pub fn runs(&self) -> bool {
        let (mut runs, mut size) = (0_u32, size_of::<u32>() as u32);
        // SAFETY: a live unit; it writes one `u32`, the size it is told.
        let status = unsafe {
            AudioUnitGetProperty(
                self.unit,
                kAudioOutputUnitProperty_IsRunning,
                kAudioUnitScope_Global,
                0,
                NonNull::from(&mut runs).cast(),
                NonNull::from(&mut size),
            )
        };
        status == 0 && runs != 0
    }
}

impl Drop for Unit {
    fn drop(&mut self) {
        // SAFETY: a live unit, used by no one after this; each call is allowed in every state of it. `Stop` returns when the
        // last callback has, and the unit is gone before `ear` is.
        unsafe {
            self.ear.as_ref().sound.on.store(false, Release);
            AudioOutputUnitStop(self.unit);
            AudioUnitUninitialize(self.unit);
            AudioComponentInstanceDispose(self.unit);
            drop(Box::from_raw(self.ear.as_ptr()));
        }
    }
}

fn done(status: Status) -> Result<(), Status> {
    if status == 0 { Ok(()) } else { Err(status) }
}

/// The microphone has something. On the audio thread: no lock, no memory, no waiting.
/// Unsafe as the unit calls it: `ear` is the `Ear` it was given, the rest is good until this returns.
unsafe extern "C-unwind" fn said(
    ear: NonNull<c_void>,
    flags: NonNull<AudioUnitRenderActionFlags>,
    at: NonNull<AudioTimeStamp>,
    side: u32,
    frames: u32,
    _: *mut AudioBufferList,
) -> Status {
    // SAFETY: what `Unit` handed over, alive until the unit is gone.
    let ear = unsafe { ear.cast::<Ear>().as_ref() };
    // Without memory of ours the unit lends its own.
    let mut list = AudioBufferList {
        mNumberBuffers: 1,
        mBuffers: [AudioBuffer {
            mNumberChannels: 1,
            mDataByteSize: frames * 2,
            mData: std::ptr::null_mut(),
        }],
    };
    // SAFETY: the unit and the arguments of this very callback.
    let status = unsafe {
        AudioUnitRender(
            ear.unit,
            flags.as_ptr(),
            at,
            side,
            frames,
            NonNull::from(&mut list),
        )
    };
    let [got] = list.mBuffers;
    if status == 0 && !got.mData.is_null() {
        // SAFETY: the unit filled so many bytes with samples of the format it was given, and keeps them until this returns.
        ear.sound.mic.push(unsafe {
            slice::from_raw_parts(got.mData.cast(), got.mDataByteSize as usize / 2)
        });
        ear.had.fetch_or(1 << MIC, Relaxed);
    }
    status
}

/// The loudspeaker wants something. On the audio thread, too, and unsafe as `said` is.
unsafe extern "C-unwind" fn heard(
    ear: NonNull<c_void>,
    _: NonNull<AudioUnitRenderActionFlags>,
    _: NonNull<AudioTimeStamp>,
    _: u32,
    _: u32,
    list: *mut AudioBufferList,
) -> Status {
    // SAFETY: as above; `list` is null or a list of one buffer, as the format has one channel.
    let (ear, list) = unsafe { (ear.cast::<Ear>().as_ref(), list.as_ref()) };
    if let Some(AudioBuffer {
        mData,
        mDataByteSize,
        ..
    }) = list.map(|l| l.mBuffers[0])
        && !mData.is_null()
    {
        // SAFETY: the unit's own memory of that size, for this callback to fill with samples of the format it was given.
        ear.sound
            .out
            .pop(unsafe { slice::from_raw_parts_mut(mData.cast(), mDataByteSize as usize / 2) });
        ear.had.fetch_or(1 << OUT, Relaxed);
    }
    0
}
