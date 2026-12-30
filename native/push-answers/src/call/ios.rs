//! The system's call. Everything here runs on one queue of its own, in order: starting the sound takes tenths of a second,
//! which the main thread does not have.

use std::{
    cell::Cell,
    ptr::NonNull,
    sync::{
        LazyLock, Mutex, PoisonError,
        atomic::{AtomicU64, Ordering::*},
    },
};

use block2::RcBlock;
use dispatch2::{DispatchQueue, DispatchQueueAttr, DispatchRetained};
use objc2::{
    AnyThread, define_class, msg_send,
    rc::Retained,
    runtime::{Bool, NSObject, NSObjectProtocol, ProtocolObject},
};
use objc2_avf_audio::{
    AVAudioSession, AVAudioSessionCategoryOptions, AVAudioSessionCategoryPlayAndRecord,
    AVAudioSessionInterruptionNotification, AVAudioSessionInterruptionType,
    AVAudioSessionInterruptionTypeKey, AVAudioSessionMediaServicesWereResetNotification,
    AVAudioSessionModeVoiceChat, AVAudioSessionRouteChangeNotification,
};
use objc2_call_kit::{
    CXCallAction, CXCallController, CXCallEndedReason, CXCallUpdate, CXEndCallAction, CXHandle,
    CXHandleType, CXProvider, CXProviderConfiguration, CXProviderDelegate, CXSetMutedCallAction,
    CXStartCallAction,
};
use objc2_foundation::{NSError, NSNotification, NSNotificationCenter, NSNumber, NSString, NSUUID};
use tokio::sync::oneshot;

use super::{LineEvent, line::Line, tell, unit::Unit};

static QUEUE: LazyLock<DispatchRetained<DispatchQueue>> =
    LazyLock::new(|| DispatchQueue::new("noob.call", DispatchQueueAttr::SERIAL));
static PHONE: Mutex<Option<Phone>> = Mutex::new(None);
/// Counts the calls and the hang-ups: what belongs to an earlier one is over.
static TURN: AtomicU64 = AtomicU64::new(0);

struct Phone {
    provider: Retained<CXProvider>,
    controller: Retained<CXCallController>,
    /// The provider does not retain it.
    _delegate: Retained<Delegate>,
    session: Retained<AVAudioSession>,
    call: Option<Current>,
    /// The system has given the sound to the call.
    active: bool,
    /// How the app had its sound before the call.
    before: Option<Before>,
}

// SAFETY: made and used on `QUEUE` alone, one closure after the other, and its objects belong to no thread.
unsafe impl Send for Phone {}

type Before = (
    Retained<NSString>,
    Retained<NSString>,
    AVAudioSessionCategoryOptions,
);

/// Hung up when it is dropped: first the sound, then the line.
struct Current {
    turn: u64,
    id: Retained<NSUUID>,
    unit: Option<Unit>,
    line: Line,
}

/// Later, on the queue.
fn then(f: impl FnOnce(&mut Phone) + Send + 'static) {
    QUEUE.exec_async(|| now(f));
}

/// On the queue.
fn now<R>(f: impl FnOnce(&mut Phone) -> R) -> R {
    f(PHONE
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .get_or_insert_with(Phone::new))
}

pub async fn offer(title: String) -> Result<String, String> {
    let turn = TURN.fetch_add(1, AcqRel) + 1;
    if !allowed().await {
        return Err("denied".to_owned());
    }
    if TURN.load(Acquire) != turn {
        return Err("over".to_owned()); // hung up while the owner was still being asked
    }
    let (line, sdp) = Line::open(move |event| match event {
        LineEvent::Live => then(move |phone| phone.live(turn)),
        LineEvent::Over { why } => then(move |phone| phone.broke(turn, why)),
        other => tell(other),
    })?;
    let (say, said) = oneshot::channel();
    then(move |phone| phone.start(turn, line, &title, say));
    said.await.map_err(|_| "over")??;
    Ok(sdp)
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
    // SAFETY: from any thread. It keeps the block and calls it once, on a thread of its own; all the block holds may go there.
    #[allow(deprecated)] // what replaces it came with iOS 17
    unsafe {
        AVAudioSession::sharedInstance().requestRecordPermission(&answered)
    };
    drop(answered);
    said.await.unwrap_or(false)
}

pub async fn answer(sdp: String) -> Result<(), &'static str> {
    let (say, said) = oneshot::channel();
    then(move |phone| {
        let _ = say.send(
            phone
                .call
                .as_ref()
                .map_or(Err("over"), |c| c.line.answer(&sdp)),
        );
    });
    said.await.unwrap_or(Err("over"))
}

/// Asks the system, whose own button must show the same.
pub fn mute(on: bool) {
    then(move |phone| {
        let Some(call) = &phone.call else { return };
        // SAFETY: a documented initializer.
        let action = unsafe {
            CXSetMutedCallAction::initWithCallUUID_muted(
                CXSetMutedCallAction::alloc(),
                &call.id,
                on,
            )
        };
        phone.ask(&action, |_, _| {});
    });
}

/// Silent at once. The system hears of it afterwards.
pub fn hang_up() {
    TURN.fetch_add(1, AcqRel);
    then(|phone| {
        let Some(id) = phone.end() else { return };
        // SAFETY: a documented initializer.
        let action = unsafe { CXEndCallAction::initWithCallUUID(CXEndCallAction::alloc(), &id) };
        phone.ask(&action, move |phone, refused| {
            if refused.is_some() {
                phone.ended(&id, CXCallEndedReason::RemoteEnded);
            }
        });
    });
}

impl Phone {
    fn new() -> Self {
        // SAFETY: documented initializers and properties, from any thread; the delegate is kept as long as the provider.
        unsafe {
            let how = CXProviderConfiguration::new();
            how.setIncludesCallsInRecents(false);
            how.setSupportsVideo(false);
            how.setMaximumCallGroups(1);
            how.setMaximumCallsPerCallGroup(1);
            let provider = CXProvider::initWithConfiguration(CXProvider::alloc(), &how);
            let delegate: Retained<Delegate> = msg_send![Delegate::alloc(), init];
            provider.setDelegate_queue(Some(ProtocolObject::from_ref(&*delegate)), Some(&QUEUE));
            let controller = CXCallController::initWithQueue(CXCallController::alloc(), &QUEUE);
            let session = AVAudioSession::sharedInstance();
            observe();
            Self {
                provider,
                controller,
                _delegate: delegate,
                session,
                call: None,
                active: false,
                before: None,
            }
        }
    }

    /// Asks the system to do something with a call. `answered` gets what it had against it.
    fn ask(
        &self,
        action: &CXCallAction,
        answered: impl FnOnce(&mut Phone, Option<String>) + Send + 'static,
    ) {
        let answered = Cell::new(Some(answered));
        let done = RcBlock::new(move |error: *mut NSError| {
            // SAFETY: null or alive through the call.
            let refused = unsafe { error.as_ref() }.map(|e| format!("{} {}", e.domain(), e.code()));
            if let Some(answered) = answered.take() {
                then(move |phone| answered(phone, refused));
            }
        });
        // SAFETY: a documented method; the controller keeps the block and calls it once, on its queue.
        unsafe {
            self.controller
                .requestTransactionWithAction_completion(action, &done)
        };
    }

    fn start(
        &mut self,
        turn: u64,
        line: Line,
        title: &str,
        say: oneshot::Sender<Result<(), String>>,
    ) {
        if let Some(id) = self.end() {
            self.ended(&id, CXCallEndedReason::RemoteEnded);
        }
        if TURN.load(Acquire) != turn {
            return; // hung up already; dropping `say` tells
        }
        let id = NSUUID::new();
        // SAFETY: documented initializers.
        let action = unsafe {
            let noob = CXHandle::initWithType_value(
                CXHandle::alloc(),
                CXHandleType::Generic,
                &NSString::from_str("Noob"),
            );
            CXStartCallAction::initWithCallUUID_handle(CXStartCallAction::alloc(), &id, &noob)
        };
        self.call = Some(Current {
            turn,
            id: id.clone(),
            unit: None,
            line,
        });
        let name = if title.is_empty() || title == "Noob" {
            "Noob".to_owned()
        } else {
            format!("Noob · {title}")
        };
        self.ask(&action, move |phone, refused| {
            let _ = say.send(match refused {
                Some(why) => {
                    log::warn!("no call: {why}");
                    phone.end_if(turn);
                    Err(format!("busy ({why})"))
                }
                None => {
                    phone.name(&id, &name);
                    Ok(())
                }
            });
        });
    }

    fn name(&self, id: &NSUUID, name: &str) {
        // SAFETY: documented properties and methods.
        unsafe {
            let update = CXCallUpdate::new();
            update.setLocalizedCallerName(Some(&NSString::from_str(name)));
            update.setSupportsHolding(false);
            update.setSupportsGrouping(false);
            update.setSupportsUngrouping(false);
            update.setSupportsDTMF(false);
            self.provider.reportCallWithUUID_updated(id, &update);
        }
    }

    fn live(&self, turn: u64) {
        if let Some(call) = self.call.as_ref().filter(|c| c.turn == turn) {
            // SAFETY: a documented method; no date is now.
            unsafe {
                self.provider
                    .reportOutgoingCallWithUUID_connectedAtDate(&call.id, None)
            };
            tell(LineEvent::Live);
        }
    }

    /// The line is gone: `why`, or the other end hung up.
    fn broke(&mut self, turn: u64, why: Option<String>) {
        if let Some(id) = self.end_if(turn) {
            if let Some(why) = &why {
                log::warn!("the call broke: {why}");
            }
            self.ended(
                &id,
                if why.is_some() {
                    CXCallEndedReason::Failed
                } else {
                    CXCallEndedReason::RemoteEnded
                },
            );
            tell(LineEvent::Over { why });
        }
    }

    /// Tells the system about an end that was not its doing.
    fn ended(&self, id: &NSUUID, reason: CXCallEndedReason) {
        // SAFETY: a documented method, which takes no notice of a call it does not know; no date is now.
        unsafe {
            self.provider
                .reportCallWithUUID_endedAtDate_reason(id, None, reason)
        };
    }

    fn end_if(&mut self, turn: u64) -> Option<Retained<NSUUID>> {
        if self.call.as_ref()?.turn == turn {
            self.end()
        } else {
            None
        }
    }

    /// The sound stops and the line is hung up. The system does not know yet.
    fn end(&mut self) -> Option<Retained<NSUUID>> {
        let id = self.call.take()?.id;
        if !self.active {
            self.restore();
        }
        Some(id)
    }

    /// The sound is set up for a call here, but started only when the system says so.
    fn prepare(&mut self) -> Result<(), String> {
        // SAFETY: documented properties and methods, from any thread; the names are constants of the system.
        unsafe {
            let session = &self.session;
            if self.before.is_none() {
                self.before = Some((
                    session.category(),
                    session.mode(),
                    session.categoryOptions(),
                ));
            }
            let (Some(category), Some(mode)) = (
                AVAudioSessionCategoryPlayAndRecord,
                AVAudioSessionModeVoiceChat,
            ) else {
                return Err("microphone".to_owned());
            };
            session
                .setCategory_mode_options_error(
                    category,
                    mode,
                    // The owner looks at the cards while they talk: not at the ear, unless a headset is there.
                    AVAudioSessionCategoryOptions::AllowBluetoothHFP
                        | AVAudioSessionCategoryOptions::DefaultToSpeaker,
                )
                .map_err(|e| format!("microphone ({} {})", e.domain(), e.code()))
        }
    }

    /// The app's other sounds are as they were.
    fn restore(&mut self) {
        let Some((category, mode, options)) = self.before.take() else {
            return;
        };
        // SAFETY: a documented method, given what the session said itself. It does not refuse what it had.
        let _ = unsafe {
            self.session
                .setCategory_mode_options_error(&category, &mode, options)
        };
    }

    /// Starts the sound, or starts it again.
    fn sound(&mut self) {
        let Some(call) = &mut self.call else { return };
        call.unit = None; // there is one microphone
        match Unit::start(call.line.sound.clone()) {
            Ok(unit) => call.unit = Some(unit),
            Err(status) => {
                let turn = call.turn;
                self.broke(turn, Some(format!("microphone ({status})")));
            }
        }
    }
}

/// Starts the sound again where the system stopped it: after an alarm, with another headset, when its sound service began
/// anew. Mostly the unit goes on by itself. Stays for the life of the app, as `Phone` does.
fn observe() {
    let again = RcBlock::new(|note: NonNull<NSNotification>| {
        // SAFETY: alive while it is delivered; the key is a constant of the system.
        let kind = unsafe {
            note.as_ref()
                .userInfo()
                .zip(AVAudioSessionInterruptionTypeKey)
                .and_then(|(info, key)| info.objectForKey(key))
        };
        let kind = kind.and_then(|k| Some(k.downcast_ref::<NSNumber>()?.unsignedIntegerValue()));
        if kind == Some(AVAudioSessionInterruptionType::Began.0) {
            return; // the other sound still plays
        }
        then(|phone| {
            let unit = phone.call.as_ref().and_then(|c| c.unit.as_ref());
            if phone.active && unit.is_some_and(|u| !u.runs()) {
                // SAFETY: a documented method. If it fails, the unit does, too, and the call ends with a reason.
                let _ = unsafe { phone.session.setActive_error(true) };
                phone.sound();
            }
        });
    });
    // The end of an interruption is not always told: coming back to the app counts as one.
    let front = NSString::from_str("UIApplicationDidBecomeActiveNotification");
    // SAFETY: names of the system's; the center keeps the block and calls it on any thread, and it holds nothing.
    unsafe {
        for name in [
            AVAudioSessionInterruptionNotification,
            AVAudioSessionRouteChangeNotification,
            AVAudioSessionMediaServicesWereResetNotification,
            Some(&*front),
        ] {
            let _ = NSNotificationCenter::defaultCenter()
                .addObserverForName_object_queue_usingBlock(name, None, None, &again);
        }
    }
}

// SAFETY: NSObject asks nothing of what is made from it, this has no state and no `Drop`, and each method below has the
// name and the arguments of its declaration in CallKit.
define_class!(
    #[unsafe(super(NSObject))]
    #[name = "NoobCallDelegate"]
    struct Delegate;

    unsafe impl NSObjectProtocol for Delegate {}

    /// The system calls these on the queue.
    unsafe impl CXProviderDelegate for Delegate {
        #[unsafe(method(providerDidReset:))]
        fn reset(&self, _: &CXProvider) {
            now(|phone| {
                phone.active = false;
                if phone.end().is_some() {
                    tell(LineEvent::Over { why: None });
                }
            });
        }

        #[unsafe(method(provider:performStartCallAction:))]
        fn start(&self, provider: &CXProvider, action: &CXStartCallAction) {
            now(|phone| {
                // SAFETY: documented properties and methods; the action is answered once.
                unsafe {
                    let id = action.callUUID();
                    let Some(turn) = phone.call.as_ref().filter(|c| c.id == id).map(|c| c.turn)
                    else {
                        return action.fail();
                    };
                    if let Err(why) = phone.prepare() {
                        action.fail();
                        return phone.broke(turn, Some(why));
                    }
                    action.fulfill();
                    provider.reportOutgoingCallWithUUID_startedConnectingAtDate(&id, None);
                }
            });
        }

        /// Hung up on the system's screen, in the car or on a headset; or here, and then there is nothing left to do.
        #[unsafe(method(provider:performEndCallAction:))]
        fn end(&self, _: &CXProvider, action: &CXEndCallAction) {
            now(|phone| {
                // SAFETY: documented properties and methods; the action is answered once.
                unsafe {
                    if phone
                        .call
                        .as_ref()
                        .is_some_and(|c| c.id == action.callUUID())
                    {
                        phone.end();
                        tell(LineEvent::Over { why: None });
                    }
                    action.fulfill();
                }
            });
        }

        #[unsafe(method(provider:performSetMutedCallAction:))]
        fn mute(&self, _: &CXProvider, action: &CXSetMutedCallAction) {
            now(|phone| {
                // SAFETY: documented properties and methods; the action is answered once.
                unsafe {
                    let Some(call) = phone.call.as_ref().filter(|c| c.id == action.callUUID())
                    else {
                        return action.fail();
                    };
                    let on = action.isMuted();
                    call.line.sound.muted.store(on, Relaxed);
                    tell(LineEvent::Muted { on });
                    action.fulfill();
                }
            });
        }

        #[unsafe(method(provider:didActivateAudioSession:))]
        fn activated(&self, _: &CXProvider, _: &AVAudioSession) {
            now(|phone| {
                phone.active = true;
                phone.sound();
            });
        }

        /// The call is over, or another one has the sound now.
        #[unsafe(method(provider:didDeactivateAudioSession:))]
        fn deactivated(&self, _: &CXProvider, _: &AVAudioSession) {
            now(|phone| {
                phone.active = false;
                match &mut phone.call {
                    Some(call) => call.unit = None,
                    None => phone.restore(),
                }
            });
        }
    }
);
