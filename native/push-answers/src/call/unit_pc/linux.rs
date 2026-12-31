//! The devices on Linux: those of a PulseAudio server, or of PipeWire, which answers as one. Spoken to over its socket, so
//! that the app needs no sound library to start. The server brings any rate and any number of channels to ours, and tells
//! when it moves a call to a new default device.

use std::{
    io::{Error, ErrorKind, Read},
    os::unix::net::UnixStream,
    path::Path,
    time::{Duration, Instant},
};

use pulseaudio::protocol::{
    AuthParams, AuthReply, ChannelMap, Command, CommandReply, CreatePlaybackStreamReply,
    CreateRecordStreamReply, DESCRIPTOR_SIZE, MAX_VERSION, PlaybackStreamParams, Prop, Props,
    ProtocolError, PulseError, RecordStreamParams, SampleFormat, SampleSpec, SetClientNameReply,
    SourceInfoList, read_command_message, read_descriptor, read_reply_message,
    stream::{BufferAttr, StreamFlags},
    write_command_message, write_memblock,
};

use super::{Ear, RATE, TEN};

/// Commands and what belongs to them come on this channel, everything else is sound.
const COMMANDS: u32 = u32::MAX;
/// What the server is asked to have ready for the loudspeaker, and in what pieces: as Chrome does.
/// shortcut: served by an ordinary thread, which can be late on a machine that is very busy; ask rtkit for more if it is heard.
const AHEAD: usize = 3 * TEN;

pub struct Devices {
    server: Server,
    mic: u32,
    out: u32,
    /// Bytes the loudspeaker has asked for.
    wanted: usize,
    samples: Vec<i16>,
    bytes: Vec<u8>,
}

impl Devices {
    /// Is there a microphone, and may it be used.
    pub fn look() -> Result<(), &'static str> {
        Server::connect()
            .and_then(|mut server| server.microphone())
            .map_err(why)
    }

    pub fn open() -> Result<Self, &'static str> {
        Self::ask().map_err(why)
    }

    fn ask() -> Result<Self, ProtocolError> {
        let mut server = Server::connect()?;
        server.microphone()?;
        let bytes = |samples: usize| samples as u32 * 2;
        let sample_spec = SampleSpec {
            format: SampleFormat::S16Le,
            channels: 1,
            sample_rate: RATE as u32,
        };
        // Short all the way through the device, not only here.
        let flags = StreamFlags {
            adjust_latency: true,
            ..Default::default()
        };
        let mut props = Props::new();
        props.set(Prop::MediaName, c"Noob");
        // A headset then goes over to its microphone.
        props.set(Prop::MediaRole, c"phone");
        // PulseAudio would put its own in front of this one.
        props.set(Prop::FilterSuppress, c"echo-cancel");
        // First the microphone: what it gives while the loudspeaker is asked for is not missed.
        let mic: CreateRecordStreamReply =
            server.ask(&Command::CreateRecordStream(RecordStreamParams {
                sample_spec,
                channel_map: ChannelMap::mono(),
                buffer_attr: BufferAttr {
                    fragment_size: bytes(TEN),
                    ..Default::default()
                },
                flags,
                props: props.clone(),
                ..Default::default()
            }))?;
        let out: CreatePlaybackStreamReply =
            server.ask(&Command::CreatePlaybackStream(PlaybackStreamParams {
                sample_spec,
                channel_map: ChannelMap::mono(),
                buffer_attr: BufferAttr {
                    target_length: bytes(AHEAD),
                    minimum_request_length: bytes(TEN),
                    ..Default::default()
                },
                flags,
                props,
                ..Default::default()
            }))?;
        Ok(Self {
            server,
            mic: mic.channel,
            out: out.channel,
            wanted: out.requested_bytes as usize,
            samples: Vec::new(),
            bytes: Vec::new(),
        })
    }

    /// The next thing the server has, or a tenth of a second without any.
    pub fn serve(&mut self, ear: &mut Ear) -> Result<(), ProtocolError> {
        if self.wanted > 1 {
            self.samples.resize(self.wanted / 2, 0);
            ear.heard(&mut self.samples, Instant::now());
            self.bytes.clear();
            self.bytes
                .extend(self.samples.iter().flat_map(|s| s.to_le_bytes()));
            write_memblock(&mut self.server.socket, self.out, &self.bytes, 0)?;
            self.wanted -= self.bytes.len();
        }
        let Some(message) = self.server.next()? else {
            return Ok(());
        };
        let channel = read_descriptor(&mut &message[..])?.channel;
        if channel == self.mic {
            self.samples.clear();
            self.samples.extend(
                message[DESCRIPTOR_SIZE..]
                    .as_chunks()
                    .0
                    .iter()
                    .map(|b| i16::from_le_bytes(*b)),
            );
            ear.said(&self.samples, Instant::now());
        } else if channel == COMMANDS {
            match read_command_message(&mut &message[..], self.server.version) {
                Ok((_, Command::Request(more))) if more.channel == self.out => {
                    self.wanted += more.length as usize;
                }
                // Begun anew after a move, too: the echo is another, and what it was moved to may be no microphone at all.
                Ok((
                    _,
                    Command::PlaybackStreamKilled(_)
                    | Command::RecordStreamKilled(_)
                    | Command::PlaybackStreamMoved(_)
                    | Command::RecordStreamMoved(_),
                )) => return Err(ProtocolError::ServerError(PulseError::Killed)),
                _ => {}
            }
        }
        Ok(())
    }
}

fn why(e: ProtocolError) -> &'static str {
    match e {
        ProtocolError::ServerError(PulseError::AccessDenied | PulseError::AuthKey) => "denied",
        // Without a server there is no microphone for us.
        ProtocolError::ServerError(PulseError::NoEntity) | ProtocolError::Io(_) => "missing",
        _ => "busy",
    }
}

/// The line to the server. It takes back all it gave when this is dropped.
struct Server {
    socket: UnixStream,
    version: u16,
    /// Of the last question.
    seq: u32,
    /// What has come and is no whole message yet.
    come: Vec<u8>,
}

impl Server {
    fn connect() -> Result<Self, ProtocolError> {
        let path = pulseaudio::socket_path_from_env().ok_or(Error::from(ErrorKind::NotFound))?;
        let socket = UnixStream::connect(path)?;
        socket.set_read_timeout(Some(Duration::from_millis(100)))?;
        socket.set_write_timeout(Some(Duration::from_secs(1)))?;
        let mut server = Self {
            socket,
            version: MAX_VERSION,
            seq: 0,
            come: Vec::new(),
        };
        let cookie = std::env::var_os("XDG_CONFIG_HOME") // the crate does not look there
            .and_then(|dir| std::fs::read(Path::new(&dir).join("pulse/cookie")).ok())
            .or_else(|| std::fs::read(pulseaudio::cookie_path_from_env()?).ok());
        let auth: AuthReply = server.ask(&Command::Auth(AuthParams {
            version: MAX_VERSION,
            supports_shm: false,
            supports_memfd: false,
            // PipeWire makes no such file and asks for none, but refuses any other length.
            cookie: cookie.unwrap_or_else(|| vec![0; 256]),
        }))?;
        server.version = MAX_VERSION.min(auth.version);
        let mut props = Props::new();
        props.set(Prop::ApplicationName, c"Noob");
        let _: SetClientNameReply = server.ask(&Command::SetClientName(props))?;
        Ok(server)
    }

    /// What a loudspeaker plays can be recorded like a microphone: such a source is none.
    fn microphone(&mut self) -> Result<(), ProtocolError> {
        let sources: SourceInfoList = self.ask(&Command::GetSourceInfoList)?;
        if sources.iter().any(|s| s.monitor_of_sink_index.is_none()) {
            Ok(())
        } else {
            Err(ProtocolError::ServerError(PulseError::NoEntity))
        }
    }

    /// One question at a time. What else comes meanwhile is dropped.
    fn ask<T: CommandReply>(&mut self, question: &Command) -> Result<T, ProtocolError> {
        self.seq += 1;
        write_command_message(&mut self.socket, self.seq, question, self.version)?;
        let by = Instant::now() + Duration::from_secs(3);
        while Instant::now() < by {
            let Some(message) = self.next()? else {
                continue;
            };
            if read_descriptor(&mut &message[..])?.channel != COMMANDS {
                continue;
            }
            match read_reply_message(&mut &message[..], self.version) {
                Ok((seq, reply)) if seq == self.seq => return Ok(reply),
                Ok(_) | Err(ProtocolError::UnexpectedCommand(_)) => {}
                Err(e) => return Err(e),
            }
        }
        Err(ProtocolError::Timeout)
    }

    /// One whole message with its header. None: nothing has come for a tenth of a second.
    fn next(&mut self) -> Result<Option<Vec<u8>>, ProtocolError> {
        loop {
            if self.come.len() >= DESCRIPTOR_SIZE {
                let body = read_descriptor(&mut &self.come[..])?.length as usize;
                if self.come.len() >= DESCRIPTOR_SIZE + body {
                    let later = self.come.split_off(DESCRIPTOR_SIZE + body);
                    return Ok(Some(std::mem::replace(&mut self.come, later)));
                }
            }
            let mut part = [0; 8192];
            match self.socket.read(&mut part) {
                Ok(0) => return Err(Error::from(ErrorKind::UnexpectedEof).into()),
                Ok(n) => self.come.extend(&part[..n]),
                Err(e) if matches!(e.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut) => {
                    return Ok(None);
                }
                Err(e) if e.kind() == ErrorKind::Interrupted => {}
                Err(e) => return Err(e.into()),
            }
        }
    }
}
