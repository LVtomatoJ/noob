//! The devices on Windows: those it has set for calls, opened as a call's.

use std::time::{Duration, Instant};

use wasapi::{
    AudioCaptureClient, AudioClient, AudioClientProperties, AudioRenderClient, Device,
    DeviceEnumerator, Direction, Handle, Role, SampleType, StreamCategory, StreamMode, WasapiError,
    WaveFormat,
};
use windows_sys::Win32::{
    Foundation::{E_ACCESSDENIED, ERROR_NOT_FOUND},
    System::Threading::{GetCurrentThread, SetThreadPriority, THREAD_PRIORITY_TIME_CRITICAL},
};

use super::{Ear, RATE, TEN};

/// What lies ready in the loudspeaker's buffer. Windows takes 10 ms at a time.
const AHEAD: usize = 3 * TEN;

pub struct Devices {
    system: DeviceEnumerator,
    /// Which ones these are.
    names: [String; 2],
    mic: AudioClient,
    said: AudioCaptureClient,
    /// The microphone has something.
    ready: Handle,
    out: AudioClient,
    heard: AudioRenderClient,
    looked: Instant,
    samples: Vec<i16>,
    bytes: Vec<u8>,
}

impl Devices {
    /// Is there a microphone, and may it be used. Windows tells when it is opened, and not before.
    pub fn look() -> Result<(), &'static str> {
        Self::ask().map(drop).map_err(why)
    }

    pub fn open() -> Result<Self, &'static str> {
        let devices = Self::ask().map_err(why)?;
        // SAFETY: names the calling thread alone.
        unsafe { SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_TIME_CRITICAL) };
        devices.mic.start_stream().map_err(why)?;
        devices.out.start_stream().map_err(why)?;
        Ok(devices)
    }

    fn ask() -> Result<Self, WasapiError> {
        #[allow(deprecated)] // its successor only adds an end, and the thread's own end is that
        wasapi::initialize_mta().ok()?;
        let system = DeviceEnumerator::new()?;
        let (mic, mic_name) = client(&system, Direction::Capture)?;
        let (out, out_name) = client(&system, Direction::Render)?;
        Ok(Self {
            system,
            names: [mic_name, out_name],
            said: mic.get_audiocaptureclient()?,
            ready: mic.set_get_eventhandle()?,
            mic,
            heard: out.get_audiorenderclient()?,
            out,
            looked: Instant::now(),
            samples: Vec::new(),
            bytes: Vec::new(),
        })
    }

    /// The next thing the microphone has, or a moment without any.
    pub fn serve(&mut self, ear: &mut Ear) -> Result<(), WasapiError> {
        // Not for long: the loudspeaker is filled here, too.
        match self.ready.wait_for_event(10) {
            Ok(()) | Err(WasapiError::EventTimeout) => {}
            Err(e) => return Err(e),
        }
        while let Some(n) = self.said.get_next_packet_size()?.filter(|n| *n > 0) {
            self.bytes.resize(n as usize * 2, 0);
            let (n, _) = self.said.read_from_device(&mut self.bytes)?;
            self.samples.clear();
            self.samples.extend(
                self.bytes[..n as usize * 2]
                    .as_chunks()
                    .0
                    .iter()
                    .map(|b| i16::from_le_bytes(*b)),
            );
            ear.said(&self.samples, Instant::now());
        }
        let more = AHEAD.saturating_sub(self.out.get_current_padding()? as usize);
        if more > 0 {
            self.samples.resize(more, 0);
            ear.heard(&mut self.samples, Instant::now());
            self.bytes.clear();
            self.bytes
                .extend(self.samples.iter().flat_map(|s| s.to_le_bytes()));
            self.heard.write_to_device(&self.bytes, None)?;
        }
        // An open stream stays where it is when the owner chooses another device.
        if self.looked.elapsed() > Duration::from_secs(1) {
            self.looked = Instant::now();
            let now = [Direction::Capture, Direction::Render]
                .map(|d| device(&self.system, d).and_then(|d| d.get_id()));
            for (now, name) in now.into_iter().zip(&self.names) {
                if now? != *name {
                    return Err(WasapiError::DeviceNotFound(name.clone()));
                }
            }
        }
        Ok(())
    }
}

fn device(system: &DeviceEnumerator, direction: Direction) -> Result<Device, WasapiError> {
    system.get_default_device_for_role(direction, Role::Communications)
}

/// The device for calls and its name. Windows brings its rate and its channels to ours.
fn client(
    system: &DeviceEnumerator,
    direction: Direction,
) -> Result<(AudioClient, String), WasapiError> {
    let device = device(system, direction)?;
    let mut client = device.get_iaudioclient()?;
    client.set_properties(
        AudioClientProperties::new().set_category(StreamCategory::Communications),
    )?;
    let (autoconvert, buffer_duration_hns) = (true, 1_000_000); // room for 100 ms; `AHEAD` says how much of it is used
    client.initialize_client(
        &WaveFormat::new(16, 16, SampleType::Int, RATE, 1, None),
        direction,
        match direction {
            Direction::Capture => StreamMode::EventsShared {
                autoconvert,
                buffer_duration_hns,
            },
            Direction::Render => StreamMode::PollingShared {
                autoconvert,
                buffer_duration_hns,
            },
        },
        None,
    )?;
    Ok((client, device.get_id()?))
}

fn why(e: WasapiError) -> &'static str {
    const NOT_FOUND: i32 = (0x8007_0000 | ERROR_NOT_FOUND) as i32;
    match e {
        WasapiError::Windows(e) if e.code().0 == E_ACCESSDENIED => "denied",
        WasapiError::Windows(e)
            if e.code().0 == NOT_FOUND || e.code() == wasapi::AUDCLNT_E_SERVICE_NOT_RUNNING =>
        {
            "missing"
        }
        _ => "busy",
    }
}
