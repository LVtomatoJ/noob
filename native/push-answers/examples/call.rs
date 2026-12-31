//! Tries the line of a call on a machine with no iPhone about: a WAV is the microphone, and what comes back is written to
//! another. Both 48 kHz, one channel, 16 bits: `ffmpeg -i any.wav -ar 48000 -ac 1 mic.wav`.
//!
//!     cargo run --example call -- mic.wav heard.wav [seconds]
//!
//! The offer goes to stdout and the answer is read from stdin, to its end; who carries them is up to the caller. The call
//! lasts as long as the microphone. After `seconds` its sockets are taken away, as a phone's are that changes its network.

#[cfg(unix)]
use std::os::fd::{AsRawFd, FromRawFd};
use std::{
    io::Read,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering::*},
    },
    time::{Duration, Instant},
};

use noob_push_answers::call::{
    LineEvent,
    line::{Line, RATE},
};

fn main() {
    let args: Vec<_> = std::env::args().skip(1).collect();
    let wav = std::fs::read(&args[0]).unwrap();
    let data = wav.windows(4).position(|w| w == b"data").expect("a WAV") + 8;
    let mic: Vec<_> = wav[data..]
        .chunks_exact(2)
        .map(|b| i16::from_le_bytes([b[0], b[1]]))
        .collect();
    let moves = args.get(2).map(|s| Duration::from_secs(s.parse().unwrap()));

    let (start, over, live) = (
        Instant::now(),
        Arc::new(AtomicBool::new(false)),
        Arc::new(AtomicBool::new(false)),
    );
    let (ended, open) = (over.clone(), live.clone());
    let (line, offer) = Line::open(move |e| {
        eprintln!("{:6.1} {e:?}", start.elapsed().as_secs_f32());
        match e {
            LineEvent::Live => open.store(true, Release),
            LineEvent::Over { .. } => ended.store(true, Release),
            _ => {}
        }
    })
    .unwrap();
    println!("{offer}");
    let mut answer = String::new();
    std::io::stdin().read_to_string(&mut answer).unwrap();
    line.answer(&answer).unwrap();
    while !live.load(Acquire) && !over.load(Acquire) {
        std::thread::sleep(Duration::from_millis(10));
    }

    line.sound.on.store(true, Release);
    let (start, mut heard, mut moved) = (Instant::now(), Vec::new(), false);
    for (n, part) in mic.chunks_exact(RATE / 100).enumerate() {
        if over.load(Acquire) {
            break;
        }
        line.sound.mic.push(part);
        let mut out = [0; RATE / 100];
        line.sound.out.pop(&mut out);
        heard.extend(out.iter().flat_map(|s| s.to_le_bytes()));
        if !moved && moves.is_some_and(|t| start.elapsed() > t) {
            moved = true;
            eprintln!("other sockets: {}", other_sockets());
        }
        std::thread::sleep(
            (start + Duration::from_millis(10) * (n as u32 + 1))
                .saturating_duration_since(Instant::now()),
        );
    }
    drop(line);
    std::thread::sleep(Duration::from_millis(200)); // its goodbye

    let (len, rate) = (heard.len() as u32, RATE as u32);
    let mut wav = b"RIFF".to_vec();
    wav.extend((36 + len).to_le_bytes());
    wav.extend(b"WAVEfmt \x10\0\0\0\x01\0\x01\0");
    wav.extend(rate.to_le_bytes());
    wav.extend((rate * 2).to_le_bytes());
    wav.extend(b"\x02\0\x10\0data");
    wav.extend(len.to_le_bytes());
    wav.extend(heard);
    std::fs::write(&args[1], wav).unwrap();
}

#[cfg(not(unix))]
fn other_sockets() -> usize {
    0 // shortcut: not tried on Windows, whose sockets cannot be put in each other's place
}

/// Breaks every connection of this process, and puts another UDP socket, with a port of its own, in the place of each.
#[cfg(unix)]
fn other_sockets() -> usize {
    let mut n = 0;
    for fd in 3..64 {
        // SAFETY: only looks whether `fd` is a socket with an address. It stays the line's.
        let old = std::mem::ManuallyDrop::new(unsafe { std::net::UdpSocket::from_raw_fd(fd) });
        let Ok(at) = old.local_addr() else { continue };
        // SAFETY: a call to the system about a socket that is open; it says no to one without a connection.
        if unsafe { libc::shutdown(fd, libc::SHUT_RDWR) } == 0 {
            n += 1;
            continue;
        }
        let new = std::net::UdpSocket::bind((at.ip(), 0)).unwrap();
        new.set_nonblocking(true).unwrap();
        // SAFETY: both are open sockets of the same kind.
        n += usize::from(unsafe { libc::dup2(new.as_raw_fd(), fd) } == fd);
    }
    n
}
