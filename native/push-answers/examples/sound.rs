//! Tries the microphone and the loudspeaker of a call, with the echo between them, on Windows or Linux: a WAV is Noob's voice
//! and plays from the loudspeaker, and what the line would get from the microphone is written to another. Both 48 kHz, one
//! channel, 16 bits: `ffmpeg -i any.wav -ar 48000 -ac 1 noob.wav`.
//!
//!     cargo run --release --example sound -- noob.wav heard.wav
//!
//! Speak over it, or say nothing: then `heard.wav` is to be silent. On Linux without a microphone and a loudspeaker,
//! `examples/sound.sh` makes a room of its own.

#[cfg(any(windows, target_os = "linux"))]
fn main() {
    use noob_push_answers::call::{
        line::{RATE, Sound},
        unit::{Unit, ready},
    };
    use std::{
        sync::atomic::{AtomicBool, Ordering::*},
        time::{Duration, Instant},
    };

    let args: Vec<_> = std::env::args().skip(1).collect();
    let wav = std::fs::read(&args[0]).unwrap();
    let data = wav.windows(4).position(|w| w == b"data").expect("a WAV") + 8;
    let noob: Vec<_> = wav[data..]
        .as_chunks()
        .0
        .iter()
        .map(|b| i16::from_le_bytes(*b))
        .collect();

    let runtime = tokio::runtime::Builder::new_current_thread().build();
    println!("ready: {:?}", runtime.unwrap().block_on(ready()));
    static OVER: AtomicBool = AtomicBool::new(false);
    let (start, sound) = (Instant::now(), Sound::new());
    let unit = Unit::start(sound.clone(), |why| {
        println!("broke: {why}");
        OVER.store(true, Release);
    })
    .expect("no sound");
    println!("open after {:?}", start.elapsed());

    // As the line does: 40 ms lie ready, looked after every 5 ms.
    let (start, mut parts, mut heard) = (Instant::now(), noob.chunks(RATE / 100), Vec::new());
    let mut told = 1;
    while !OVER.load(Acquire) && parts.len() > 0 {
        while sound.out.len() < RATE / 25 {
            let Some(part) = parts.next() else { break };
            sound.out.push(part);
        }
        let mut part = vec![0; sound.mic.len()];
        sound.mic.pop(&mut part);
        heard.extend(part);
        if start.elapsed().as_secs() >= told {
            let last = &heard[heard.len().saturating_sub(RATE)..];
            let power = last.iter().map(|s| f64::from(*s).powi(2)).sum::<f64>() / RATE as f64;
            let level = 10. * (power / 32768_f64.powi(2)).max(1e-10).log10();
            println!("{told:4} s: {level:4.0} dB, {} samples", heard.len());
            told += 1;
        }
        std::thread::sleep(Duration::from_millis(5));
    }
    let end = Instant::now();
    drop(unit);
    println!("closed after {:?}", end.elapsed());

    let bytes = heard.len() as u32 * 2;
    let mut wav = Vec::new();
    wav.extend(b"RIFF");
    wav.extend((36 + bytes).to_le_bytes());
    wav.extend(b"WAVEfmt \x10\0\0\0\x01\0\x01\0");
    wav.extend((RATE as u32).to_le_bytes());
    wav.extend((RATE as u32 * 2).to_le_bytes());
    wav.extend(b"\x02\0\x10\0data");
    wav.extend(bytes.to_le_bytes());
    wav.extend(heard.iter().flat_map(|s| s.to_le_bytes()));
    std::fs::write(&args[1], wav).unwrap();
}

#[cfg(not(any(windows, target_os = "linux")))]
fn main() {}
