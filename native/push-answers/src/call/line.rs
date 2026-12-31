//! The line of a call: WebRTC straight to the other end, with one voice each way. Nothing of the device's sound in it, so
//! that it can be tried on any machine (examples/call.rs). `unit` brings the microphone and the loudspeaker, `ios.rs` and
//! `desktop.rs` the call.

use std::{
    io::{ErrorKind, Read, Write},
    net::{IpAddr, Ipv4Addr, SocketAddr, TcpStream, UdpSocket},
    sync::{
        Arc,
        atomic::{AtomicBool, AtomicI16, AtomicUsize, Ordering::*},
        mpsc::{Receiver, Sender, TryRecvError, channel},
    },
    time::{Duration, Instant},
};

use super::LineEvent;
use neteq::{AudioFrame, NetEq, RtpHeader, RtpPacketInfo, SdpAudioFormat};
use str0m::{
    Candidate, Event, IceConnectionState as Ice, Input, Output, Rtc,
    change::{SdpAnswer, SdpPendingOffer},
    media::{Direction, MediaKind, Mid},
    net::{Protocol, Receive, TcpType, Transmit},
    rtp::RtpWrite,
};
use system::*;

/// Samples a second, one channel, in both directions.
pub const RATE: usize = 48_000;
/// One packet of ours: 20 ms.
const FRAME: usize = RATE / 50;
/// What lies ready for the loudspeaker: 40 ms. More where the device takes much at a time, as some headsets do.
const AHEAD: usize = RATE / 25;
/// Opus on this line, whatever number its packets carry.
const OPUS: u8 = 111;

const SECOND: Duration = Duration::from_secs(1);
/// The page waits half as long for the answer (app/pages/idea-call.tsx): this is for one that is gone.
const NO_ANSWER: Duration = Duration::from_secs(60);
const NOT_OPEN: Duration = Duration::from_secs(20);
/// Nothing at all from the other end, which answers `ASK` even when it is silent. A line that is cut often comes back by
/// itself: another network, a lift.
const LOST: Duration = Duration::from_secs(15);
/// How often it is asked whether it is there, and so how soon it learns of a new way to this device.
const ASK: Duration = SECOND;

/// Samples from one thread to another. Neither ever waits: the system's audio thread may not.
pub struct Ring {
    cells: Box<[AtomicI16]>,
    /// Counted on for ever; a cell is the count modulo the length.
    read: AtomicUsize,
    written: AtomicUsize,
    /// The most that was asked for at once.
    most: AtomicUsize,
}

impl Ring {
    fn new(len: usize) -> Self {
        Self {
            cells: (0..len).map(|_| AtomicI16::new(0)).collect(),
            read: AtomicUsize::new(0),
            written: AtomicUsize::new(0),
            most: AtomicUsize::new(0),
        }
    }
    pub fn len(&self) -> usize {
        self.written
            .load(Acquire)
            .wrapping_sub(self.read.load(Acquire))
    }
    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }
    /// By one thread alone. What there is no room for is dropped.
    pub fn push(&self, samples: &[i16]) {
        let at = self.written.load(Relaxed);
        let n = samples.len().min(self.cells.len() - self.len());
        for (i, s) in samples[..n].iter().enumerate() {
            self.cells[at.wrapping_add(i) % self.cells.len()].store(*s, Relaxed);
        }
        self.written.store(at.wrapping_add(n), Release);
    }
    /// By one thread alone. What is not there is silence.
    pub fn pop(&self, out: &mut [i16]) {
        self.most.fetch_max(out.len(), Relaxed);
        let at = self.read.load(Relaxed);
        let n = out.len().min(self.len());
        for (i, s) in out[..n].iter_mut().enumerate() {
            *s = self.cells[at.wrapping_add(i) % self.cells.len()].load(Relaxed);
        }
        out[n..].fill(0);
        self.read.store(at.wrapping_add(n), Release);
    }
    /// By the thread that pops.
    pub fn skip(&self) {
        self.read.store(self.written.load(Acquire), Release);
    }
}

/// What the line shares with the sound of the device.
pub struct Sound {
    pub mic: Ring,
    pub out: Ring,
    /// The device takes and gives samples now.
    pub on: AtomicBool,
    pub muted: AtomicBool,
}

impl Sound {
    pub fn new() -> Arc<Self> {
        Arc::new(Self {
            mic: Ring::new(RATE / 2),
            out: Ring::new(RATE / 2),
            on: AtomicBool::new(false),
            muted: AtomicBool::new(false),
        })
    }
}

/// Hung up when it is dropped.
pub struct Line {
    answers: Sender<Answer>,
    pub sound: Arc<Sound>,
}

type Answer = (SdpAnswer, Vec<Candidate>);

impl Line {
    /// The line and the description of this end. `hears` is called on a thread of the line's own.
    pub fn open(
        hears: impl Fn(LineEvent) + Send + 'static,
    ) -> Result<(Self, String), &'static str> {
        let (mut rtc, ways) = this_end()?;
        let mut change = rtc.sdp_api();
        let mid = change.add_media(MediaKind::Audio, Direction::SendRecv, None, None, None);
        // The other end tells here when it has heard a word: see `Quiet`.
        change.add_channel("oai-events".to_owned());
        let (offer, pending) = change.apply().ok_or("offer")?;
        Ok((
            Self::start(rtc, ways, mid, Some(pending), hears)?,
            offer.to_sdp_string(),
        ))
    }

    fn start(
        rtc: Rtc,
        ways: Ways,
        mid: Mid,
        pending: Option<SdpPendingOffer>,
        hears: impl Fn(LineEvent) + Send + 'static,
    ) -> Result<Self, &'static str> {
        let sound = Sound::new();
        let (answers, answered) = channel();
        let voice = Voice::new(mid).ok_or("codec")?;
        let mut end = End {
            rtc,
            ways,
            pending,
            voice,
            quiet: Quiet::default(),
            sound: sound.clone(),
            live: false,
            by: Some(Instant::now() + NO_ANSWER),
            heard: Instant::now(),
            due: Instant::now(),
            far: Vec::new(),
            hears: Box::new(hears),
        };
        std::thread::Builder::new()
            .name("noob-call".to_owned())
            .spawn(move || {
                on_time();
                match end.run(&answered) {
                    Ok(Ended::Here) => end.goodbye(),
                    Ok(Ended::There) => (end.hears)(LineEvent::Over { why: None }),
                    Err(why) => (end.hears)(LineEvent::Over {
                        why: Some(why.to_owned()),
                    }),
                }
            })
            .map_err(|_| "thread")?;
        Ok(Self { answers, sound })
    }

    /// The other end's description.
    pub fn answer(&self, sdp: &str) -> Result<(), &'static str> {
        let answer = SdpAnswer::from_sdp_string(sdp).map_err(|_| "answer")?;
        let far = sdp
            .lines()
            .filter_map(|l| Candidate::from_sdp_string(l.trim().strip_prefix("a=")?).ok())
            .collect();
        self.answers.send((answer, far)).map_err(|_| "over")
    }
}

fn this_end() -> Result<(Rtc, Ways), &'static str> {
    let mut how = Rtc::builder()
        .set_crypto_provider(Arc::new(str0m_rust_crypto::default_provider()))
        .clear_codecs()
        .enable_opus(true, false)
        .set_rtp_mode(true);
    how.set_max_stun_rto(ASK);
    let mut rtc = how.build(Instant::now());
    let mut ways = Ways::default();
    ways.look(&mut rtc);
    if ways.open.is_empty() {
        Err("network")
    } else {
        Ok((rtc, ways))
    }
}

enum Ended {
    Here,
    There,
}

/// This end of the line, on its own thread.
struct End {
    rtc: Rtc,
    ways: Ways,
    pending: Option<SdpPendingOffer>,
    voice: Voice,
    quiet: Quiet,
    sound: Arc<Sound>,
    live: bool,
    /// Given up then: not answered, or not open.
    by: Option<Instant>,
    /// When something last came.
    heard: Instant,
    /// When `rtc` wants to be woken.
    due: Instant,
    /// Where the other end can be reached.
    far: Vec<Candidate>,
    hears: Box<dyn Fn(LineEvent) + Send>,
}

impl End {
    fn run(&mut self, answers: &Receiver<Answer>) -> Result<Ended, &'static str> {
        let (mut looked, mut told) = (Instant::now(), Instant::now());
        let mut buf = [0; 2000];
        loop {
            match answers.try_recv() {
                Ok((answer, far)) => {
                    let pending = self.pending.take().ok_or("answer")?;
                    self.rtc
                        .sdp_api()
                        .accept_answer(pending, answer)
                        .map_err(|_| "answer")?;
                    self.far = far;
                    self.by = Some(Instant::now() + NOT_OPEN);
                    if self.drain()? {
                        return Ok(Ended::There);
                    }
                }
                Err(TryRecvError::Disconnected) => return Ok(Ended::Here),
                Err(TryRecvError::Empty) => {}
            }

            let now = Instant::now();
            // Never longer than the sound can wait.
            self.ways.wait(
                self.due
                    .saturating_duration_since(now)
                    .min(Duration::from_millis(5)),
            );
            while let Some((n, proto, source, destination)) = self.ways.read(&mut buf) {
                let Ok(contents) = buf[..n].try_into() else {
                    continue;
                }; // not a packet of ours
                let packet = Receive {
                    proto,
                    source,
                    destination,
                    contents,
                };
                self.heard = Instant::now();
                self.rtc
                    .handle_input(Input::Receive(self.heard, packet))
                    .map_err(|_| "network")?;
                if self.drain()? {
                    return Ok(Ended::There);
                }
            }

            let now = Instant::now();
            if now >= self.due {
                self.rtc
                    .handle_input(Input::Timeout(now))
                    .map_err(|_| "network")?;
                if self.drain()? {
                    return Ok(Ended::There);
                }
            }
            if self.by.is_some_and(|t| now >= t) || self.live && now - self.heard >= LOST {
                return Err("network");
            }
            if now - looked >= SECOND {
                looked = now;
                if self.ways.look(&mut self.rtc) {
                    self.drain()?;
                }
            }
            self.talk(now)?;
            if self.live && now - told >= SECOND / 10 {
                told = now;
                let (me, noob) = self.voice.loud();
                (self.hears)(LineEvent::Level { me, noob });
            }
        }
    }

    /// Everything `rtc` has to say after it was told something: it wants that before the next thing. True: the other end hung up.
    fn drain(&mut self) -> Result<bool, &'static str> {
        loop {
            match self.rtc.poll_output().map_err(|_| "network")? {
                Output::Timeout(t) => {
                    self.due = t;
                    return Ok(!self.rtc.is_alive());
                }
                Output::Transmit(t) => self.ways.send(&t),
                Output::Event(Event::Connected) => {
                    self.live = true;
                    self.by = None;
                    (self.hears)(LineEvent::Live);
                }
                Output::Event(Event::IceConnectionStateChange(Ice::Disconnected)) => {
                    self.ways.pipes.clear();
                    // It has given these up: it is to go on trying.
                    for c in &self.far {
                        self.rtc.add_remote_candidate(c.clone());
                    }
                }
                Output::Event(Event::RtpPacket(p)) => self.voice.heard(&p),
                Output::Event(Event::ChannelData(d)) => {
                    if !d.binary
                        && String::from_utf8_lossy(&d.data).contains("\"input_transcript.added\"")
                    {
                        self.quiet.word(Instant::now());
                    }
                }
                Output::Event(Event::Closed) => return Ok(true),
                Output::Event(_) => {}
            }
        }
    }

    /// Takes what was said and has ready what is to be heard.
    fn talk(&mut self, now: Instant) -> Result<(), &'static str> {
        if !self.sound.on.load(Acquire) {
            // shortcut: what arrives meanwhile stays in the jitter buffer, which empties itself when full; take it out here
            // if old words are ever heard after another call.
            self.sound.mic.skip();
            return Ok(());
        }
        while self.sound.mic.len() >= FRAME {
            let mut said = [0; FRAME];
            self.sound.mic.pop(&mut said);
            if self.sound.muted.load(Relaxed) {
                said.fill(0);
            }
            if self.live && self.voice.say(&mut self.rtc, &said, now) {
                self.drain()?;
            }
        }
        let ahead = AHEAD
            .max(2 * self.sound.out.most.load(Relaxed))
            .min(RATE / 4);
        while self.sound.out.len() < ahead {
            let quiet = self.quiet.now(now);
            self.sound
                .out
                .push(self.voice.next(now, &mut self.quiet, quiet));
        }
        Ok(())
    }

    /// Says that it hangs up, so that the other end need not wait for this one.
    fn goodbye(&mut self) {
        if self.rtc.close().is_ok() {
            let _ = self.drain();
        }
    }
}

/// The two voices as packets and as sound.
struct Voice {
    mid: Mid,
    encoder: ropus::Encoder,
    packet: [u8; 1275],
    seq: u64,
    time: u64,
    since: Option<Instant>,
    /// Puts late and lost packets right, and decodes: Chrome's own, in Rust.
    jitter: NetEq,
    frame: AudioFrame,
    /// The loudest sample since it was last asked for.
    me: i16,
    noob: i16,
}

impl Voice {
    fn new(mid: Mid) -> Option<Self> {
        use ropus::{Application, Bitrate, Channels, Encoder, InbandFec};
        let encoder = Encoder::builder(RATE as u32, Channels::Mono, Application::Voip)
            .bitrate(Bitrate::Bits(32_000))
            .complexity(5)
            .inband_fec(InbandFec::Enabled)
            .packet_loss_perc(5)
            .build()
            .ok()?;
        let mut jitter = NetEq::builder(neteq::Config::default()).build();
        (jitter.register_payload_type(OPUS.into(), &SdpAudioFormat::new("opus", RATE as i32, 2))
            && jitter.create_decoder(OPUS.into()))
        .then_some(())?;
        Some(Self {
            mid,
            encoder,
            packet: [0; 1275],
            seq: 1,
            time: 0,
            since: None,
            jitter,
            frame: AudioFrame::new(),
            me: 0,
            noob: 0,
        })
    }

    fn say(&mut self, rtc: &mut Rtc, said: &[i16; FRAME], now: Instant) -> bool {
        self.me = self.me.max(peak(said));
        let Some(pt) = rtc
            .media(self.mid)
            .and_then(|m| m.remote_pts().first().copied())
        else {
            return false;
        };
        let Ok(n) = self.encoder.encode(said, &mut self.packet) else {
            return false;
        };
        // The clock goes on while the microphone is off: a call that comes in, another app.
        let real = (now - *self.since.get_or_insert(now)).as_millis() as u64 * (RATE as u64 / 1000);
        if real > self.time + RATE as u64 / 4 {
            self.time = real;
        }
        let packet = RtpWrite::new(
            pt,
            self.seq.into(),
            self.time as u32,
            now,
            &self.packet[..n],
        );
        self.seq += 1;
        self.time += FRAME as u64;
        let mut line = rtc.direct_api();
        let Some(line) = line.stream_tx_by_mid(self.mid, None) else {
            return false;
        };
        line.write_rtp(packet);
        true
    }

    fn heard(&mut self, p: &str0m::rtp::RtpPacket) {
        let header = RtpHeader {
            marker_bit: p.header.marker,
            payload_type: OPUS,
            sequence_number: p.header.sequence_number,
            timestamp: p.header.timestamp,
            ssrc: *p.header.ssrc,
        };
        // One that cannot be used is a lost one.
        let _ = self
            .jitter
            .insert_packet(&header, &p.payload, RtpPacketInfo::new(&header, None));
    }

    /// The next 10 ms.
    fn next(&mut self, now: Instant, quiet: &mut Quiet, silent: bool) -> &[i16] {
        const NONE: [i16; FRAME / 2] = [0; FRAME / 2];
        if self.jitter.get_audio(&mut self.frame, None).is_err() {
            return &NONE;
        }
        let sound = &self.frame.data()[..FRAME / 2];
        let loud = peak(sound);
        if loud > LOUD {
            quiet.speaks(now);
        }
        if silent {
            return &NONE;
        }
        self.noob = self.noob.max(loud);
        sound
    }

    fn loud(&mut self) -> (f64, f64) {
        let part = |s: i16| f64::from(s) / f64::from(i16::MAX);
        (
            part(std::mem::take(&mut self.me)),
            part(std::mem::take(&mut self.noob)),
        )
    }
}

fn peak(samples: &[i16]) -> i16 {
    samples.iter().fold(0, |m, s| m.max(s.saturating_abs()))
}

/// Above this somebody speaks: 0.02 of the loudest.
const LOUD: i16 = 655;

/// The voice goes on for a second or two after it is cut in on. It is silenced here once two bits of the owner's words have
/// arrived (words, not loudness: a noisy room must not silence it), until it has paused: what it says next is its answer.
/// The words come up to three seconds after they were said, so those that come in that pause must not silence the answer.
/// For a browser: `hush` in app/host.js.
#[derive(Default)]
struct Quiet {
    words: Vec<Instant>,
    spoke: Option<Instant>,
    on: bool,
}

impl Quiet {
    /// In two calls it paused for up to 0.67 s within what it said, and for 3.2 s before an answer.
    const PAUSE: u64 = 800;

    fn word(&mut self, now: Instant) {
        self.words.push(now);
        self.words.drain(..self.words.len().saturating_sub(4));
    }
    fn speaks(&mut self, now: Instant) {
        self.spoke = Some(now);
    }
    fn now(&mut self, now: Instant) -> bool {
        let within = |t: Option<&Instant>, ms| {
            t.is_some_and(|t| now.saturating_duration_since(*t) < Duration::from_millis(ms))
        };
        if !within(self.spoke.as_ref(), Self::PAUSE) {
            self.words.clear();
        }
        let last = self.words.last();
        self.on = if self.on {
            within(last, 2500)
        } else {
            within(last, 300) && self.words.iter().filter(|t| within(Some(t), 1200)).count() > 1
        };
        self.on
    }
}

/// The ways out of this device.
#[derive(Default)]
struct Ways {
    /// One for each kind of address it has.
    open: Vec<Way>,
    /// For networks that let no UDP out: opened when `rtc` first asks for the address at the other end of one.
    pipes: Vec<Pipe>,
}

struct Way {
    socket: UdpSocket,
    /// This device's address on this way, now.
    ip: IpAddr,
    /// What `rtc` knows this way as. It stays when the network changes: the other end sees where packets come from.
    known: SocketAddr,
}

impl Ways {
    /// Looks how this device reaches others now, and takes a new socket where that has changed. True: `rtc` was told of a new way.
    fn look(&mut self, rtc: &mut Rtc) -> bool {
        let mut new = false;
        for any in ["0.0.0.0:0", "[::]:0"] {
            let Some(ip) = own(any) else { continue };
            let way = self
                .open
                .iter_mut()
                .find(|w| w.known.is_ipv4() == ip.is_ipv4());
            if way.as_ref().is_some_and(|w| w.ip == ip) {
                continue;
            }
            let Ok(socket) = UdpSocket::bind(any) else {
                continue;
            };
            let (Ok(at), Ok(())) = (socket.local_addr(), socket.set_nonblocking(true)) else {
                continue;
            };
            if let Some(way) = way {
                (way.ip, way.socket) = (ip, socket);
                self.pipes.retain(|p| p.known.is_ipv4() != ip.is_ipv4());
                continue;
            }
            let known = SocketAddr::new(ip, at.port());
            // Port 9 stands for "calls, and cannot be called" (RFC 6544).
            let calls = Candidate::builder()
                .tcp()
                .host(SocketAddr::new(ip, 9))
                .tcptype(TcpType::Active)
                .build();
            for c in [Candidate::host(known, "udp"), calls] {
                new |= c.is_ok_and(|c| rtc.add_local_candidate(c).is_some());
            }
            self.open.push(Way { socket, ip, known });
        }
        new
    }

    /// Until something has arrived, at most this long.
    fn wait(&mut self, at_most: Duration) {
        let one = |fd, events| pollfd {
            fd,
            events,
            revents: 0,
        };
        let mut fds: Vec<_> = self
            .open
            .iter()
            .map(|w| one(fd(&w.socket), POLLIN))
            .collect();
        fds.extend(self.pipes.iter().map(|p| {
            one(
                fd(&p.socket),
                if p.out.is_empty() {
                    POLLIN
                } else {
                    POLLIN | POLLOUT
                },
            )
        }));
        poll(&mut fds, at_most);
        let mut seen = fds[self.open.len()..].iter().map(|f| f.revents);
        self.pipes.retain_mut(|p| {
            let seen = seen.next().unwrap_or(0);
            // Something to read comes first, though it was hung up behind it.
            (seen & POLLIN != 0
                || seen & (POLLERR | POLLHUP | POLLNVAL) == 0 && !refused(&p.socket))
                && p.flush()
        });
    }

    fn read(&mut self, buf: &mut [u8]) -> Option<(usize, Protocol, SocketAddr, SocketAddr)> {
        for w in &mut self.open {
            loop {
                match w.socket.recv_from(buf) {
                    Ok((n, from)) => return Some((n, Protocol::Udp, from, w.known)),
                    Err(e) if e.kind() == ErrorKind::WouldBlock => break,
                    // Something sent earlier did not arrive: no reason to stop listening.
                    Err(e) if of_a_packet(&e) => {}
                    Err(_) => {
                        // The system took it away. `look` brings another.
                        w.ip = Ipv4Addr::UNSPECIFIED.into();
                        break;
                    }
                }
            }
        }
        let mut found = None;
        self.pipes.retain_mut(|p| {
            if found.is_some() {
                return true;
            }
            let packet = p.read(buf);
            found = packet
                .unwrap_or(None)
                .map(|n| (n, Protocol::Tcp, p.to, p.known));
            packet.is_ok()
        });
        found
    }

    /// What cannot be sent is lost, as on the way.
    fn send(&mut self, t: &Transmit) {
        if t.proto == Protocol::Udp {
            if let Some(way) = self.open.iter().find(|w| w.known == t.source) {
                let _ = way.socket.send_to(&t.contents, t.destination);
            }
            return;
        }
        // Its question whether anybody is there, which is also what tells the other end whose connection this is.
        let asks = t.contents.first().is_some_and(|b| *b < 4);
        let pipe = match self.pipes.iter_mut().position(|p| p.to == t.destination) {
            Some(at) => &mut self.pipes[at],
            None if asks => {
                let Ok(pipe) = Pipe::new(t.source, t.destination) else {
                    return;
                };
                self.pipes.push(pipe);
                self.pipes.last_mut().unwrap()
            }
            None => return,
        };
        // A voice that has to wait is better lost.
        if (asks || pipe.answered) && pipe.out.len() < Pipe::FULL {
            pipe.out.extend((t.contents.len() as u16).to_be_bytes());
            pipe.out.extend(&t.contents[..]);
            pipe.flush(); // one that is broken is found by `wait`
        }
    }
}

/// A connection to one address of the other end: the packets one behind the other, each after its length (RFC 4571).
struct Pipe {
    socket: TcpStream,
    /// What `rtc` knows this end as.
    known: SocketAddr,
    to: SocketAddr,
    out: Vec<u8>,
    come: Vec<u8>,
    answered: bool,
}

impl Pipe {
    /// Half a second of a voice.
    const FULL: usize = 4000;

    /// Does not wait for the connection.
    fn new(known: SocketAddr, to: SocketAddr) -> std::io::Result<Self> {
        use socket2::{Domain, Socket, Type};
        let socket = Socket::new(Domain::for_address(to), Type::STREAM, None)?;
        socket.set_nonblocking(true)?;
        socket.set_tcp_nodelay(true)?;
        match socket.connect(&to.into()) {
            Err(e) if e.raw_os_error() != Some(CONNECTING) => return Err(e),
            _ => {}
        }
        Ok(Self {
            socket: socket.into(),
            known,
            to,
            out: Vec::new(),
            come: Vec::new(),
            answered: false,
        })
    }

    /// False: it is broken.
    fn flush(&mut self) -> bool {
        while !self.out.is_empty() {
            match self.socket.write(&self.out) {
                Ok(0) => return false,
                Ok(n) => drop(self.out.drain(..n)),
                Err(e) => return waits(&e),
            }
        }
        true
    }

    /// One whole packet, if there is one.
    fn read(&mut self, buf: &mut [u8]) -> Result<Option<usize>, ()> {
        loop {
            if let Some((len, rest)) = self.come.split_first_chunk() {
                let n = usize::from(u16::from_be_bytes(*len));
                if n > buf.len() {
                    return Err(());
                }
                if let Some(packet) = rest.get(..n) {
                    buf[..n].copy_from_slice(packet);
                    self.come.drain(..2 + n);
                    self.answered = true;
                    return Ok(Some(n));
                }
            }
            let mut part = [0; 4096];
            match self.socket.read(&mut part) {
                Ok(0) => return Err(()),
                Ok(n) => self.come.extend(&part[..n]),
                Err(e) => return if waits(&e) { Ok(None) } else { Err(()) },
            }
        }
    }
}

/// Nothing now, or not connected yet.
fn waits(e: &std::io::Error) -> bool {
    matches!(
        e.kind(),
        ErrorKind::WouldBlock | ErrorKind::NotConnected | ErrorKind::Interrupted
    )
}

/// This device's address towards others. Nothing is sent.
/// shortcut: asked anew every second, two sockets each time; NWPathMonitor would tell, if this shows in the battery.
fn own(any: &str) -> Option<IpAddr> {
    let socket = UdpSocket::bind(any).ok()?;
    let far: SocketAddr = if any.starts_with('[') {
        "[2606:4700:4700::1111]:9"
    } else {
        "1.1.1.1:9"
    }
    .parse()
    .ok()?;
    socket.connect(far).ok()?;
    Some(socket.local_addr().ok()?.ip())
}

/// The sound waits for this thread.
fn on_time() {
    // SAFETY: names the calling thread alone.
    #[cfg(target_vendor = "apple")]
    unsafe {
        libc::pthread_set_qos_class_self_np(libc::qos_class_t::QOS_CLASS_USER_INTERACTIVE, 0);
    }
    // Its waits still end up to 16 ms late there, as Windows counts time in such steps: `AHEAD` covers that.
    // SAFETY: as above.
    #[cfg(windows)]
    unsafe {
        use windows_sys::Win32::System::Threading::*;
        SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_HIGHEST);
    }
}

/// What sockets are like on this system.
#[cfg(unix)]
mod system {
    use std::{
        io::{Error, ErrorKind},
        net::TcpStream,
        os::fd::{AsRawFd, RawFd},
        time::Duration,
    };

    pub use libc::{
        EINPROGRESS as CONNECTING, POLLERR, POLLHUP, POLLIN, POLLNVAL, POLLOUT, pollfd,
    };

    pub fn fd(socket: &impl AsRawFd) -> RawFd {
        socket.as_raw_fd()
    }

    pub fn poll(fds: &mut [pollfd], at_most: Duration) {
        // SAFETY: `fds` holds as many entries as it is said to, of sockets that stay open meanwhile.
        unsafe {
            libc::poll(
                fds.as_mut_ptr(),
                fds.len() as libc::nfds_t,
                at_most.as_micros().div_ceil(1000) as i32,
            )
        };
    }

    /// An error about one packet: the socket is still good.
    pub fn of_a_packet(e: &Error) -> bool {
        e.kind() == ErrorKind::ConnectionRefused
    }

    /// `poll` has told already.
    pub fn refused(_: &TcpStream) -> bool {
        false
    }
}

#[cfg(windows)]
mod system {
    use std::{io::Error, net::TcpStream, os::windows::io::AsRawSocket, time::Duration};

    pub use windows_sys::Win32::Networking::WinSock::{
        POLLERR, POLLHUP, POLLIN, POLLNVAL, POLLOUT, WSAEWOULDBLOCK as CONNECTING,
        WSAPOLLFD as pollfd,
    };
    use windows_sys::Win32::Networking::WinSock::{
        SOCKET, SOCKET_ERROR, WSAECONNRESET, WSAEMSGSIZE, WSAENETRESET, WSAPoll,
    };

    pub fn fd(socket: &impl AsRawSocket) -> SOCKET {
        socket.as_raw_socket() as SOCKET
    }

    pub fn poll(fds: &mut [pollfd], at_most: Duration) {
        // SAFETY: `fds` holds as many entries as it is said to, of sockets that stay open meanwhile.
        let n = unsafe {
            WSAPoll(
                fds.as_mut_ptr(),
                fds.len() as u32,
                at_most.as_micros().div_ceil(1000) as i32,
            )
        };
        if n == SOCKET_ERROR {
            std::thread::sleep(at_most); // it did not wait
        }
    }

    /// An error about one packet: the socket is still good. One of ours did not arrive, or one that came is longer than any
    /// of theirs, which is cut without a word elsewhere.
    pub fn of_a_packet(e: &Error) -> bool {
        matches!(
            e.raw_os_error(),
            Some(WSAECONNRESET | WSAENETRESET | WSAEMSGSIZE)
        )
    }

    /// Before its version 2004, Windows 10 does not tell `poll` that a connection came to nothing.
    pub fn refused(socket: &TcpStream) -> bool {
        !matches!(socket.take_error(), Ok(None))
    }
}

#[cfg(test)]
mod tests;
