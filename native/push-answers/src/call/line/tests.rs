//! shortcut: these need a machine with a way out (a default route), as `own` asks for it; nothing leaves it.

use super::*;

use std::net::TcpListener;
use str0m::change::SdpOffer;

/// A machine with much else to do lets the line's thread wait now and then. The voice has a gap then, and is late for some
/// seconds: the tests wait that long for what must come.
const PATIENCE: Duration = Duration::from_secs(20);

impl Line {
    /// The other end of `offer`, and its answer.
    pub(in crate::call) fn take(
        offer: &str,
        hears: impl Fn(LineEvent) + Send + 'static,
    ) -> (Self, String) {
        let (mut rtc, ways) = this_end().unwrap();
        let answer = rtc
            .sdp_api()
            .accept_offer(SdpOffer::from_sdp_string(offer).unwrap())
            .unwrap()
            .to_sdp_string();
        let mid = answer
            .lines()
            .find_map(|l| l.strip_prefix("a=mid:"))
            .unwrap()
            .into();
        (Self::start(rtc, ways, mid, None, hears).unwrap(), answer)
    }
}

/// 440 Hz, from sample `at` on.
fn tone(at: usize, out: &mut [i16]) {
    for (i, s) in out.iter_mut().enumerate() {
        *s = ((at + i) as f32 * 440. * std::f32::consts::TAU / RATE as f32)
            .sin()
            .mul_add(10_000., 0.) as i16;
    }
}

/// How much of `sound` is a tone of `hz`, 0 to 1.
fn share(sound: &[i16], hz: f32) -> f32 {
    let (mut re, mut im, mut all) = (0., 0., 1.);
    for (i, s) in sound.iter().enumerate() {
        let (a, s) = (
            i as f32 * hz * std::f32::consts::TAU / RATE as f32,
            f32::from(*s),
        );
        (re, im, all) = (re + s * a.cos(), im + s * a.sin(), all + s * s);
    }
    2. * (re * re + im * im) / (sound.len() as f32 * all)
}

/// Has the tone, but for a click.
fn is_tone(sound: &[i16]) -> bool {
    let parts = sound.chunks_exact(FRAME);
    parts.len() > 0
        && 10 * parts.clone().filter(|p| share(p, 440.) > 0.9).count() >= 9 * parts.len()
}

/// Keeps time as the system's own audio thread does. Any other thread on a busy Mac may sleep 70 ms instead of 10, and that
/// empties the loudspeaker whatever the line does.
fn as_a_device() {
    #[cfg(target_vendor = "apple")]
    #[allow(deprecated)] // libc would rather have another crate for these
    // SAFETY: both structures live through the calls, and it names the calling thread alone.
    unsafe {
        let mut clock = libc::mach_timebase_info { numer: 1, denom: 1 };
        libc::mach_timebase_info(&mut clock);
        let ms = 1_000_000 * clock.denom / clock.numer;
        let mut policy = libc::thread_time_constraint_policy {
            period: 10 * ms,
            computation: ms,
            constraint: 5 * ms,
            preemptible: 1,
        };
        let set = libc::thread_policy_set(
            libc::mach_thread_self(),
            libc::THREAD_TIME_CONSTRAINT_POLICY as _,
            (&raw mut policy).cast(),
            libc::THREAD_TIME_CONSTRAINT_POLICY_COUNT,
        );
        assert_eq!(set, 0);
    }
}

/// Plays the sound of a device: `ms` in real time, speaking a tone where `speaks`. What was heard.
fn device(sound: &Sound, at: &mut usize, ms: usize, speaks: bool) -> Vec<i16> {
    as_a_device();
    let (mut heard, start) = (Vec::new(), Instant::now());
    for n in 0..ms / 10 {
        let mut part = [0; RATE / 100];
        sound.out.pop(&mut part);
        heard.extend(part);
        part.fill(0);
        if speaks {
            tone(*at, &mut part);
        }
        *at += part.len();
        sound.mic.push(&part);
        std::thread::sleep(
            (start + Duration::from_millis(10) * (n as u32 + 1))
                .saturating_duration_since(Instant::now()),
        );
    }
    heard
}

/// Stands where the other end takes connections, and passes the packets on to `to`. Where it listens, and a bell that makes
/// it hang up. The next connection comes to the other end from a new address, as after a change of network. Without its bell
/// it is gone for good.
fn relay(to: SocketAddr) -> (SocketAddr, Sender<()>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let (at, (bell, rung)) = (listener.local_addr().unwrap(), channel::<()>());
    std::thread::spawn(move || {
        for socket in listener.incoming() {
            let socket = socket.unwrap();
            socket.set_nonblocking(true).unwrap();
            let udp = UdpSocket::bind("0.0.0.0:0").unwrap();
            udp.set_nonblocking(true).unwrap();
            let mut pipe = Pipe {
                socket,
                known: at,
                to,
                out: Vec::new(),
                come: Vec::new(),
                answered: true,
            };
            let mut buf = [0; 2000];
            loop {
                match rung.try_recv() {
                    Ok(()) => break,
                    Err(TryRecvError::Disconnected) => return,
                    Err(TryRecvError::Empty) => {}
                }
                match pipe.read(&mut buf) {
                    Ok(Some(n)) => drop(udp.send_to(&buf[..n], to)),
                    Ok(None) => {}
                    Err(()) => return,
                }
                while let Ok(n) = udp.recv(&mut buf) {
                    pipe.out.extend((n as u16).to_be_bytes());
                    pipe.out.extend(&buf[..n]);
                }
                pipe.flush();
                std::thread::sleep(Duration::from_millis(1));
            }
        }
    });
    (at, bell)
}

#[test]
fn a_ring_goes_round_drops_what_is_too_much_and_fills_with_silence() {
    let ring = Ring::new(4);
    let mut out = [9; 3];
    for n in 0..5 {
        ring.push(&[n, n + 1, n + 2]);
        ring.pop(&mut out);
        assert_eq!(out, [n, n + 1, n + 2]);
    }
    ring.push(&[1, 2, 3, 4, 5, 6]);
    assert_eq!(ring.len(), 4);
    ring.pop(&mut out);
    ring.pop(&mut out);
    assert_eq!(out, [4, 0, 0]);
    ring.push(&[7]);
    ring.skip();
    assert!(ring.is_empty());
}

/// Which of the voice's 10 ms are silenced, when it speaks and words arrive as said, in ms.
fn silenced(speaks: &[std::ops::Range<u64>], words: &[u64]) -> Vec<u64> {
    let (mut q, start) = (Quiet::default(), Instant::now());
    (0..6000)
        .step_by(10)
        .filter(|ms| {
            let now = start + Duration::from_millis(*ms);
            if words.contains(ms) {
                q.word(now);
            }
            let quiet = q.now(now);
            let voice = speaks.iter().any(|s| s.contains(ms));
            if voice {
                q.speaks(now);
            }
            voice && quiet
        })
        .collect()
}

#[test]
fn two_words_silence_the_voice_until_it_pauses() {
    assert!(
        silenced(&[0..3000], &[1000]).is_empty(),
        "one bit may be a cough"
    );
    let cut = silenced(&[0..3000], &[1000, 1300]);
    assert_eq!((cut[0], cut.len()), (1300, 170), "to its end");
    let long = silenced(&[0..6000], &[1000, 1300]);
    assert_eq!(
        long.last(),
        Some(&3790),
        "it goes on: not about these words"
    );
    let on = silenced(&[0..1500, 2200..3000], &[1000, 1300, 1800, 2100]);
    assert_eq!((on[0], on.len()), (1300, 100), "it only took a breath");
    // In a real call an answer was lost: the last of the words had come right before it.
    let late = silenced(
        &[0..1500, 3000..5000],
        &[1000, 1300, 1700, 2100, 2600, 2900],
    );
    assert_eq!(late.last(), Some(&1490), "the answer to them is heard");
}

#[test]
fn packets_out_of_order_late_and_lost_are_still_one_sound() {
    let mut here = Voice::new("0".into()).unwrap();
    let (mut there, mut quiet) = (Voice::new("0".into()).unwrap(), Quiet::default());
    let mut waiting = Vec::new();
    let mut heard = Vec::new();
    for n in 0..150_usize {
        let mut said = [0; FRAME];
        tone(n * FRAME, &mut said);
        let len = here.encoder.encode(&said, &mut here.packet).unwrap();
        // Every 20th is lost; every 7th comes after the one behind it.
        if n % 20 != 19 {
            waiting.push((n, here.packet[..len].to_vec()));
        }
        if n % 7 != 3 {
            for (n, packet) in waiting.drain(..).rev() {
                let header = RtpHeader {
                    marker_bit: false,
                    payload_type: OPUS,
                    sequence_number: (65_500 + n) as u16,
                    timestamp: (n * FRAME) as u32,
                    ssrc: 1,
                };
                there
                    .jitter
                    .insert_packet(&header, &packet, RtpPacketInfo::new(&header, None))
                    .unwrap();
            }
        }
        for _ in 0..2 {
            heard.extend(there.next(Instant::now(), &mut quiet, false));
        }
    }
    // Once it has settled: the tone in every 20 ms, bent a little where a packet was lost and nowhere else.
    let parts: Vec<_> = heard[RATE / 2..]
        .chunks_exact(FRAME)
        .map(|p| (share(p, 440.), peak(p)))
        .collect();
    assert!(
        parts
            .iter()
            .all(|(tone, loud)| *tone > 0.5 && *loud > 7_000),
        "{parts:?}"
    );
    assert!(
        parts.iter().filter(|(tone, _)| *tone < 0.95).count() < 10,
        "{parts:?}"
    );
}

#[test]
fn a_whole_call_between_two_ends() {
    let (tell, here) = channel();
    let (line, offer) = Line::open(move |e| drop(tell.send(e))).unwrap();
    let (tell, there) = channel();
    let (other, answer) = Line::take(&offer, move |e| drop(tell.send(e)));
    line.answer(&answer).unwrap();
    for hears in [&here, &there] {
        assert_eq!(
            hears.recv_timeout(Duration::from_secs(10)),
            Ok(LineEvent::Live)
        );
    }

    let (mut a, mut b) = (0, 0);
    // Until half a second is as it should be. What came back meanwhile.
    let mut until = |what: &str, is: fn(&[i16]) -> bool| {
        for sound in [&line.sound, &other.sound] {
            sound.on.store(true, Release);
        }
        let (late, mut mine) = (Instant::now() + PATIENCE, Vec::new());
        loop {
            let theirs = std::thread::scope(|s| {
                let far = s.spawn(|| device(&other.sound, &mut b, 500, false));
                mine.extend(device(&line.sound, &mut a, 500, true));
                far.join().unwrap()
            });
            if is(&theirs) {
                return mine;
            }
            assert!(Instant::now() < late, "{what}");
        }
    };
    let mine = until("the tone arrives", is_tone);
    assert!(peak(&mine) < 50, "and does not come back: {}", peak(&mine));
    let loudest = |hears: &Receiver<LineEvent>| {
        hears.try_iter().fold((0., 0.), |m: (f64, f64), e| {
            if let LineEvent::Level { me, noob } = e {
                (m.0.max(me), m.1.max(noob))
            } else {
                panic!("{e:?}")
            }
        })
    };
    let ((me, noob), (_, far)) = (loudest(&here), loudest(&there));
    assert!(me > 0.25 && noob < 0.01 && far > 0.2, "{me} {noob} {far}");

    line.sound.muted.store(true, Relaxed);
    until("muted is silent", |theirs| peak(theirs) < 50);

    // The microphone is taken away for a while, as by another call, and comes back.
    line.sound.on.store(false, Release);
    device(&other.sound, &mut 0, 1000, false);
    line.sound.muted.store(false, Relaxed);
    until("it is heard again", is_tone);

    loudest(&here);
    drop(line);
    let end = std::iter::from_fn(|| there.recv_timeout(Duration::from_secs(5)).ok())
        .find(|e| !matches!(e, LineEvent::Level { .. }));
    assert_eq!(
        end,
        Some(LineEvent::Over { why: None }),
        "the other end learns that it was hung up"
    );
    assert!(
        here.iter().all(|e| matches!(e, LineEvent::Level { .. })),
        "this end is told nothing, and its thread is gone"
    );
}

#[test]
fn a_call_where_no_udp_gets_out_and_whose_connection_breaks() {
    let (tell, here) = channel();
    let (line, offer) = Line::open(move |e| drop(tell.send(e))).unwrap();
    assert!(offer.contains(" 9 typ host tcptype active"), "{offer}");
    let not_udp = |sdp: &str| {
        sdp.split_inclusive("\r\n")
            .filter(|l| !(l.starts_with("a=candidate") && l.contains(" udp ")))
            .collect::<String>()
    };
    let (other, answer) = Line::take(&not_udp(&offer), |_| {});
    let at = answer
        .lines()
        .find_map(|l| {
            Candidate::from_sdp_string(l.strip_prefix("a=")?)
                .ok()
                .filter(|c| c.proto() == Protocol::Udp && c.addr().is_ipv4())
        })
        .unwrap()
        .addr();
    let (relay, bell) = relay(at);
    let answer = not_udp(&answer).replacen(
        "a=ice-ufrag",
        &format!(
            "a=candidate:1 1 tcp 1671430143 {} {} typ host tcptype passive\r\na=ice-ufrag",
            relay.ip(),
            relay.port()
        ),
        1,
    );
    line.answer(&answer).unwrap();
    assert_eq!(
        here.recv_timeout(Duration::from_secs(10)),
        Ok(LineEvent::Live)
    );

    let (mut a, mut b) = (0, 0);
    for sound in [&line.sound, &other.sound] {
        sound.on.store(true, Release);
    }
    let mut heard = |ms| {
        std::thread::scope(|s| {
            s.spawn(|| device(&line.sound, &mut a, ms, true));
            device(&other.sound, &mut b, ms, false)
        })
    };
    let mut until = |what: &str| {
        heard(1000); // what was on its way before does not count
        let late = Instant::now() + PATIENCE;
        while !is_tone(&heard(500)) {
            assert!(Instant::now() < late, "{what}");
        }
    };
    until("the tone arrives");
    bell.send(()).unwrap();
    until("it goes on over a new connection");

    // And when the network does not come back, it ends and says why.
    drop(bell);
    let gone = Instant::now();
    let end = std::iter::from_fn(|| here.recv_timeout(Duration::from_secs(30)).ok())
        .find(|e| !matches!(e, LineEvent::Level { .. }));
    assert_eq!(
        end,
        Some(LineEvent::Over {
            why: Some("network".to_owned())
        })
    );
    assert!(gone.elapsed() < LOST + PATIENCE / 2, "{:?}", gone.elapsed());
}

#[test]
fn an_answer_that_is_none_or_comes_too_late() {
    let (line, _) = Line::open(|_| {}).unwrap();
    assert_eq!(line.answer("<html>"), Err("answer"));
    let (line, offer) = Line::open(|_| {}).unwrap();
    let (other, answer) = Line::take(&offer, |_| {});
    line.answer(&answer).unwrap();
    // Twice is a mistake that ends it.
    line.answer(&answer).unwrap();
    let late = Instant::now() + PATIENCE;
    while line.answer(&answer).is_ok() && Instant::now() < late {
        std::thread::sleep(SECOND / 100);
    }
    assert_eq!(line.answer(&answer), Err("over"));
    drop(other);
}

#[test]
fn a_change_of_network_takes_a_new_socket_under_the_old_name() {
    let (mut rtc, mut ways) = this_end().unwrap();
    let (known, port) = (
        ways.open[0].known,
        ways.open[0].socket.local_addr().unwrap().port(),
    );
    assert!(!ways.look(&mut rtc), "nothing has changed");
    assert_eq!(ways.open[0].socket.local_addr().unwrap().port(), port);

    ways.open[0].ip = Ipv4Addr::UNSPECIFIED.into(); // as after an error of the socket
    assert!(!ways.look(&mut rtc), "no new way for the other end");
    assert_ne!(ways.open[0].socket.local_addr().unwrap().port(), port);
    assert_eq!(ways.open[0].known, known);
}

/// One way out that goes no further than this machine, and another socket there.
fn at_home() -> (Ways, SocketAddr, UdpSocket) {
    let [socket, other] = [(); 2].map(|()| UdpSocket::bind("127.0.0.1:0").unwrap());
    socket.set_nonblocking(true).unwrap();
    let known = socket.local_addr().unwrap();
    let way = Way {
        socket,
        ip: known.ip(),
        known,
    };
    let ways = Ways {
        open: vec![way],
        pipes: Vec::new(),
    };
    (ways, known, other)
}

/// The next packet, waited for as the line does.
fn next(ways: &mut Ways, buf: &mut [u8]) -> (usize, Protocol) {
    let late = Instant::now() + 5 * SECOND;
    while Instant::now() < late {
        ways.wait(SECOND);
        if let Some((n, proto, ..)) = ways.read(buf) {
            return (n, proto);
        }
    }
    panic!("nothing came");
}

#[test]
fn a_packet_ends_the_wait_and_nothing_to_read_does_not() {
    let (mut ways, known, other) = at_home();
    let start = Instant::now();
    ways.wait(SECOND / 5);
    assert!(start.elapsed() > SECOND / 10, "{:?}", start.elapsed());
    std::thread::spawn(move || {
        std::thread::sleep(SECOND / 10);
        other.send_to(b"here", known).unwrap();
    });
    ways.wait(10 * SECOND);
    assert!(start.elapsed() < 5 * SECOND, "{:?}", start.elapsed());
    let mut buf = [0; 2000];
    assert_eq!(next(&mut ways, &mut buf), (4, Protocol::Udp));
}

#[test]
fn a_socket_outlives_a_packet_nobody_took_and_one_that_is_too_long() {
    let (mut ways, known, other) = at_home();
    let nobody = UdpSocket::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap();
    let mut buf = [0; 2000];
    for _ in 0..3 {
        // Windows tells of it at the next `recv_from`, as an error of that, or of the next `send_to`.
        let _ = ways.open[0].socket.send_to(b"anybody?", nobody);
    }
    std::thread::sleep(SECOND / 10);
    assert!(ways.read(&mut buf).is_none());
    other.send_to(&[1; 3000], known).unwrap();
    other.send_to(b"here", known).unwrap();
    while next(&mut ways, &mut buf).0 != 4 {}
    assert_eq!(&buf[..4], b"here");
    assert_eq!(ways.open[0].ip, known.ip(), "it was not given up");
}

#[test]
fn a_connection_is_made_while_the_line_goes_on() {
    let (mut ways, known, _other) = at_home();
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let mut pipe = Pipe::new(known, listener.local_addr().unwrap()).unwrap();
    pipe.out.extend(b"\0\x04here");
    ways.pipes.push(pipe);
    let far = std::thread::spawn(move || {
        let (mut far, _) = listener.accept().unwrap();
        let mut came = [0; 6];
        far.read_exact(&mut came).unwrap();
        assert_eq!(&came, b"\0\x04here");
        far.write_all(b"\0\x05there").unwrap(); // and hangs up behind it
    });
    let mut buf = [0; 2000];
    assert_eq!(next(&mut ways, &mut buf), (5, Protocol::Tcp));
    assert_eq!(&buf[..5], b"there");
    far.join().unwrap();
    let late = Instant::now() + 5 * SECOND;
    while !ways.pipes.is_empty() && Instant::now() < late {
        ways.wait(SECOND / 100);
        assert!(ways.read(&mut buf).is_none());
    }
    assert!(ways.pipes.is_empty(), "the end of it is seen");
}

#[test]
fn a_connection_nobody_takes_makes_room_for_the_next() {
    let (mut ways, known, _other) = at_home();
    let nobody = TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap();
    // Some systems refuse it at once, Windows after two seconds.
    ways.pipes.extend(Pipe::new(known, nobody));
    let late = Instant::now() + 10 * SECOND;
    while !ways.pipes.is_empty() && Instant::now() < late {
        ways.wait(SECOND / 100);
        ways.read(&mut [0; 2000]);
    }
    assert!(ways.pipes.is_empty());
}
