//! A room, made up: the far voice comes back into the microphone late, reflected, quieter and a little distorted, and the
//! owner speaks into it. `examples/sound.rs` does the same with real devices.

use std::{
    f32::consts::{PI, TAU},
    ops::Range,
};

use super::*;

/// Numbers that look random and are the same every time: -1 to 1.
struct Dice(u32);

impl Dice {
    fn roll(&mut self) -> f32 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 17;
        self.0 ^= self.0 << 5;
        self.0 as f32 / u32::MAX as f32 * 2. - 1.
    }
}

/// Something like a voice: every syllable a tone or a hiss through three formants of its own, and pauses.
fn voice(seconds: usize, pitch: f32, seed: u32) -> Vec<f32> {
    let (mut dice, mut out) = (Dice(seed), Vec::new());
    let (mut phase, mut formants) = (0., [[0_f32; 2]; 3]);
    while out.len() < seconds * RATE {
        let len = (RATE as f32 * (0.2 + 0.08 * dice.roll())) as usize;
        let (hisses, pauses) = (dice.roll() > 0.5, dice.roll() > 0.75);
        let at = [500., 1500., 2700.].map(|f| f * (1. + 0.4 * dice.roll()));
        let tone = pitch * (1. + 0.2 * dice.roll());
        for i in 0..len {
            phase += tone / RATE as f32;
            let pulse = if phase >= 1. { 1. } else { 0. };
            phase = phase.fract();
            let source = match (pauses, hisses) {
                (true, _) => 0.,
                (_, true) => 0.06 * dice.roll(),
                _ => pulse + 0.01 * dice.roll(),
            };
            let source = source * (PI * i as f32 / len as f32).sin();
            let mut sum = 0.;
            for (f, [last, before]) in at.iter().zip(&mut formants) {
                let r = 1. - 160. * PI / RATE as f32;
                let y = source + 2. * r * (TAU * f / RATE as f32).cos() * *last - r * r * *before;
                (*last, *before) = (y, *last);
                sum += y * f;
            }
            out.push(sum);
        }
    }
    out.truncate(seconds * RATE);
    let top = out.iter().fold(0_f32, |m, s| m.max(s.abs()));
    out.iter().map(|s| s / top * 0.5).collect()
}

/// The far voice as it is in the room: the loudspeaker bends it, and forty walls send it back within 150 ms.
fn room(far: &[f32], loud: f32) -> Vec<f32> {
    let mut dice = Dice(5);
    let mut walls = vec![(0, loud)];
    walls.extend((0..40).map(|_| {
        let late = (dice.roll() + 1.) / 2. * 0.15;
        let part = dice.roll() * 0.4 * (-late * 23.).exp(); // 60 dB in 0.3 s
        ((late * RATE as f32) as usize, loud * part)
    }));
    let bent: Vec<_> = far.iter().map(|s| (s * 1.5).tanh() / 1.5).collect();
    (0..far.len())
        .map(|n| {
            walls
                .iter()
                .map(|(late, part)| if n < *late { 0. } else { bent[n - late] * part })
                .sum()
        })
        .collect()
}

struct Case {
    /// How late the far voice reaches the microphone, in ms, by the second of the call.
    late: fn(f64) -> f64,
    /// How much faster the loudspeaker's clock runs, in millionths.
    drift: f64,
    /// Samples the loudspeaker takes at once.
    takes: usize,
    /// What the microphone never gives, in pieces of 10 ms.
    loses: Range<usize>,
}

const PLAIN: Case = Case {
    late: |_| 60.,
    drift: 0.,
    takes: TEN,
    loses: 0..0,
};

fn int(s: f32) -> i16 {
    (s * 32768.) as i16
}

/// What the line gets of a microphone that hears `echo` and `near`, while the loudspeaker plays `far`.
fn call(case: &Case, far: &[f32], echo: &[f32], near: &[f32]) -> Vec<f32> {
    let mut ear = Ear::new(Sound::new());
    let (mut dice, mut played, mut line) = (Dice(77), 0, Vec::new());
    let clock = 1. + case.drift * 1e-6;
    let start = Instant::now();
    let time = |samples: usize| start + Duration::from_secs_f64(samples as f64 / RATE as f64);
    let mut ten = [0; TEN];
    for from in (0..far.len()).step_by(TEN) {
        // The loudspeaker has a clock of its own, and takes what it needs until then.
        while (played as f64) < (from + TEN) as f64 * clock {
            let mut out = vec![0; case.takes];
            let end = far.len().min(played + case.takes);
            let next: Vec<_> = far[played.min(end)..end].iter().map(|s| int(*s)).collect();
            ear.sound.out.push(&next);
            ear.heard(&mut out, time(played));
            played += case.takes;
        }
        if case.loses.contains(&(from / TEN)) {
            continue;
        }
        for (n, s) in ten.iter_mut().enumerate() {
            let n = from + n;
            // Where the loudspeaker was when this left it. Between two samples: a line.
            let at = n as f64 * clock - (case.late)(n as f64 / RATE as f64) * RATE as f64 / 1000.;
            let of = |i: f64| echo.get(i as usize).copied().unwrap_or(0.);
            let part = at.fract() as f32;
            let back = if at < 0. {
                0.
            } else {
                of(at.floor()) * (1. - part) + of(at.floor() + 1.) * part
            };
            *s = int(back + near[n] + 0.0008 * dice.roll());
        }
        ear.said(&ten, time(from + TEN));
        ear.sound.mic.pop(&mut ten);
        line.extend(ten.iter().map(|s| f32::from(*s) / 32768.));
    }
    line
}

/// In dB of the loudest there is.
fn level(sound: &[f32]) -> f32 {
    let power = sound.iter().map(|s| s * s).sum::<f32>() / sound.len() as f32;
    10. * power.max(1e-10).log10()
}

/// The loudest tenth of a second.
fn loudest(sound: &[f32]) -> f32 {
    sound.chunks(RATE / 10).map(level).fold(-100., f32::max)
}

/// How much of `near` is in `line`, in dB of what it was, wherever in the first 30 ms it fits best.
fn kept(line: &[f32], near: &[f32]) -> f32 {
    let n = near.len() - RATE * 3 / 100;
    let product = |late: usize, step| {
        let pairs = line[late..].iter().zip(&near[..n]).step_by(step);
        pairs.map(|(a, b)| a * b).sum::<f32>()
    };
    let late = (0..RATE * 3 / 100)
        .max_by(|a, b| product(*a, 11).total_cmp(&product(*b, 11)))
        .unwrap();
    20. * (product(late, 1) / near[..n].iter().map(|s| s * s).sum::<f32>())
        .max(1e-5)
        .log10()
}

#[test]
fn the_far_voice_does_not_come_back() {
    let (far, silence) = (voice(8, 120., 7), vec![0.; 8 * RATE]);
    let echo = room(&far, 0.5);
    let lates: [fn(f64) -> f64; 5] = [|_| 20., |_| 60., |_| 120., |_| 200., |_| 300.];
    thread::scope(|s| {
        for (n, late) in lates.into_iter().enumerate() {
            let (far, echo, silence) = (&far, &echo, &silence);
            s.spawn(move || {
                // Whatever the loudspeaker takes at once.
                let takes = [TEN, 2 * TEN, 1024, 2048, 441][n];
                let case = Case {
                    late,
                    takes,
                    ..PLAIN
                };
                let line = call(&case, far, echo, silence);
                let (before, after) = (level(&echo[2 * RATE..]), level(&line[2 * RATE..]));
                let worst = loudest(&line[2 * RATE..]);
                println!(
                    "{} ms late: {before:.0} dB, then {after:.0} dB, at worst {worst:.0} dB",
                    late(0.)
                );
                assert!(before - after > 25. && worst < -40.);
            });
        }
    });
}

#[test]
fn the_owner_is_heard_while_the_far_voice_speaks() {
    let (far, near) = (voice(10, 120., 7), voice(10, 210., 99));
    let half = 5 * RATE;
    let near: Vec<_> = near
        .iter()
        .enumerate()
        .map(|(n, s)| if n < half { 0. } else { *s })
        .collect();
    let alone = call(&PLAIN, &vec![0.; far.len()], &[], &near);
    let both = call(&PLAIN, &far, &room(&far, 0.3), &near);
    let (alone, both) = (
        kept(&alone[half..], &near[half..]),
        kept(&both[half..], &near[half..]),
    );
    println!("kept of the near voice: {alone:.1} dB alone, {both:.1} dB with the far one");
    assert!(alone > -4. && both > -10.);
}

#[test]
fn clocks_that_differ_and_another_way_back_are_learned() {
    let far = voice(16, 120., 7);
    let case = Case {
        // Another loudspeaker takes over.
        late: |t| if t < 8. { 60. } else { 150. },
        drift: 100.,
        takes: 2 * TEN,
        ..PLAIN
    };
    let line = call(&case, &far, &room(&far, 0.5), &vec![0.; far.len()]);
    let (first, then) = (&line[2 * RATE..8 * RATE], &line[11 * RATE..]);
    println!(
        "at worst {:.0} dB, then {:.0} dB",
        loudest(first),
        loudest(then)
    );
    assert!(loudest(first) < -40. && loudest(then) < -40.);
}

/// This voice comes back at -35 dB if it is not noticed.
#[test]
fn what_a_device_loses_does_not_bring_the_far_voice_back() {
    let far = voice(9, 120., 9);
    let case = Case {
        takes: 512,
        loses: 510..514,
        ..PLAIN
    };
    let line = call(&case, &far, &room(&far, 0.5), &vec![0.; far.len()]);
    let worst = loudest(&line[5 * RATE..]);
    println!("at worst {worst:.0} dB after 40 ms were lost");
    assert!(worst < -45.);
}

/// Whatever the devices take and give at once, with clocks that differ, and with a thread that is a little late.
#[test]
fn only_a_loss_counts_as_one() {
    for takes in [441, 480, 512, 1024, 2048] {
        for gives in [128, 441, 480, 1024, 2048] {
            let (start, mut dice) = (Instant::now(), Dice(7));
            let (mut step, mut lost, mut gone) = (Step::default(), Vec::new(), false);
            // When each comes next, in seconds.
            let (mut out, mut mic) = (0., 0.005);
            while mic < 200. {
                let (samples, at) = if out < mic {
                    let at = out;
                    out += takes as f64 / RATE as f64 / 1.0001;
                    (takes as f64, at)
                } else {
                    let at = mic;
                    mic += gives as f64 / RATE as f64;
                    if mic > 100. && !gone {
                        gone = true;
                        mic += takes.max(gives) as f64 / RATE as f64; // these never come
                    }
                    (-(gives as f64), at)
                };
                let late = f64::from(dice.roll() + 1.) / 2000.;
                if step.add(samples, start + Duration::from_secs_f64(at + late)) {
                    step = Step::default();
                    lost.push(at);
                }
            }
            println!("takes {takes}, gives {gives}: {lost:?}");
            assert!(matches!(lost[..], [at] if (100. ..100.5).contains(&at)));
        }
    }
}

/// With devices or without: it says so, and nothing hangs.
#[test]
fn it_starts_or_says_why_not() {
    let (say, said) = mpsc::channel();
    thread::spawn(move || {
        let ready = tokio::runtime::Builder::new_current_thread()
            .build()
            .unwrap()
            .block_on(ready());
        let sound = Sound::new();
        let unit = Unit::start(sound.clone(), |_| {}).map(drop);
        let _ = say.send((ready, unit, sound.on.load(Acquire)));
    });
    let (ready, unit, on) = said.recv_timeout(Duration::from_secs(20)).unwrap();
    println!("ready: {ready:?}, started: {unit:?}");
    assert!(matches!(ready, Ok(()) | Err("denied" | "missing" | "busy")));
    assert_eq!(ready.is_ok(), unit.is_ok());
    assert!(!on);
}
