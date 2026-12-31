// The call of a talk: the cards, how loud each end is, and mute, keyboard and hang-up. What was said is on the talk's own page.
// The call belongs to the app, not to that page: it goes on while the owner looks at something else, as a small window that leads back.
import { cleanup, createAnimatedValue, effect, type JSX, keyboardFrame, openUrl, Overlay, type PanEvent, platform, reduceMotion, safeArea, signal, untracked, View, windowSize } from "nsh";
import { currentWindow, isAvailable as hasWindow, titleBar } from "nsh/desktop";
import { BigCap, createBlade } from "../big-cap";
import { type CallLine, lineHere, onCall } from "../call";
import { isDemo } from "../demo";
import type { Desk } from "../desk";
import { L } from "../i18n";
import { IdeaCards } from "../idea-cards";
import type { Talk } from "../ideas-store";
import { alpha, BarButton, BigKey, colors, float, focusRing, ground, H, Icon, IconButton, Input, isWide, motion, size, T, tabRoom, touch, V } from "../ui";

/** A desktop app can hand a call to the browser. There a page gets no microphone unless it is https, and the app may open nothing else. */
const handsOver = (desk: Desk) => !touch && platform.os !== "web" && desk.hub.cfg.url.startsWith("https:");
/** A talk nothing was said in is not on the server yet: the browser starts one of its own. */
const handOver = (desk: Desk, talk: Talk) => void openUrl(`${desk.hub.cfg.url}/?idea=${untracked(talk.idea)?.rev ? talk.id : ""}&call=1`).catch(() => {});

/** `null` where this device can make no call at all. "web": it opens the talk in the browser, where it can. */
export const callsHere = (desk: Desk): "here" | "web" | null => {
  if (isDemo(desk.hub.cfg.url) || !desk.hub.status()?.ideas?.call) return null;
  return lineHere() ? "here" : handsOver(desk) ? "web" : null;
};

/** So long the other end has to answer, and then the line to open. */
const ANSWER_MS = 30_000;
/** A level above this is somebody speaking, and still is for a moment after. */
const LOUD = 0.02, PAUSE_MS = 400;
/** The primary ends a call after ten silent minutes and after two hours. Only this device can close the line, so it does it by itself where that word is lost. */
const SILENT_MS = 12 * 60_000, LONG_MS = 125 * 60_000;
/** What Noob says stands in the talk once it has said it all, and seconds later. So much of its voice, in tenths of a second, for so long without a sign of the primary: that is gone, and the voice alone goes on. */
const UNHEARD = 600, UNHEARD_MS = 180_000;

/** Why there is no microphone, "" where the reason is another. */
const noMicrophone = (why: string) => why === "denied" ? L("Noob can’t use the microphone. Allow it in the settings, then call again.", "没有麦克风权限，在设置里允许后再打一次")
  : why === "missing" ? L("No microphone found.", "找不到麦克风") : "";

/** Ends the call that goes on: there is never a second one. */
let current: (() => void) | null = null;

/** `busy`: what to do where the sound cannot be had, if there is anything. */
function createCall(line: CallLine, talk: Talk, ask: boolean, done: () => void, busy?: () => void) {
  const state = signal<"ready" | "connecting" | "live" | "failed">(ask ? "ready" : "connecting"), why = signal(""), muted = signal(false), since = signal(0);
  const me = signal(0), talks = signal(false);
  /** This call's id, "" once it is over. */
  let id = "", spoke = 0, sound = 0, unheard = 0, sign = 0, timer: ReturnType<typeof setTimeout> | undefined, ears: (() => void)[] = [];
  let sent: Promise<unknown> | undefined;

  const signOf = () => { unheard = 0; sign = Date.now(); };
  effect(() => { talk.idea(); signOf(); });

  /** The microphone is free after this, whatever happened before. */
  function stop(tell: boolean) {
    const call = id;
    id = "";
    current = null;
    onCall.set(false);
    clearTimeout(timer);
    line.hangUp();
    for (const off of ears) off();
    me.set(0); talks.set(false);
    if (tell) void sent?.then(() => talk.send([{ op: "hang", call }])); // never before the call itself
  }
  const fail = (words: string, tell = true) => { if (!id) return; stop(tell); why.set(words); state.set("failed"); };
  const hangUp = (tell = true) => { if (!id) return; stop(tell); done(); };
  const noSound = () => { if (!busy) return fail(L("The microphone can’t be used right now.", "现在用不了麦克风")); hangUp(); busy(); };

  async function start() {
    current?.();
    const call = (id = crypto.randomUUID()), on = () => id === call;
    current = hangUp;
    onCall.set(true);
    sent = undefined;
    state.set("connecting"); muted.set(false);
    const wait = () => { clearTimeout(timer); timer = setTimeout(() => fail(L("No answer. Try again in a moment.", "没有接通，过一会儿再打")), ANSWER_MS); };
    ears = [
      line.on((e) => {
        if (!on()) return;
        if (e.type === "live") { clearTimeout(timer); since.set((sound = Date.now())); signOf(); state.set("live"); }
        else if (e.type === "muted") muted.set(e.on);
        else if (e.type === "over") {
          if (!e.why) hangUp();
          else if (e.why === "busy" && untracked(state) !== "live") noSound(); // a computer starts the sound while it connects
          else fail(noMicrophone(e.why) || L("The line dropped.", "通话断了"));
        }
        else if (untracked(state) === "live") { // one of the line before may still come
          const now = Date.now();
          if (e.noob > LOUD) { spoke = now; unheard++; }
          if (e.noob > LOUD || e.me > LOUD) sound = now;
          me.set(e.me); talks.set(now - spoke < PAUSE_MS);
          if (unheard > UNHEARD && now - sign > UNHEARD_MS) fail(L("The line dropped.", "通话断了"));
          else if (now - sound > SILENT_MS || now - untracked(since) > LONG_MS) hangUp();
        }
      }),
      talk.hear((op) => {
        signOf();
        if (!on() || !("call" in op) || op.call !== call) return;
        if (op.op === "over") { if (op.why) fail(op.why, false); else hangUp(false); }
        // "over": the event says why
        else if (op.op === "answer") { wait(); line.answer(op.sdp).catch((e: Error) => { if (e.message !== "over") fail(L("The line could not be opened.", "线路没有接通")); }); }
      }),
    ];
    let sdp: string;
    try { sdp = await line.offer(untracked(talk.idea)?.title || "Noob"); } catch (e) {
      const said = (e as Error).message;
      if (!on()) return;
      if (said === "over") return hangUp(); // on the system's own screen, before the line was there
      const words = noMicrophone(said) || (said === "network" ? L("No connection. Try again in a moment.", "没有网络，过一会儿再打") : "");
      return words ? fail(words) : noSound();
    }
    if (!on()) return void (current || line.hangUp()); // hung up while the owner was still being asked
    wait();
    const send = (sent = talk.send([{ op: "call", call, sdp }]));
    if (!(await send) && on()) fail(L("Can’t reach Noob. Try again in a moment.", "连不上 Noob，过一会儿再打"));
  }
  // On macOS a closed window is only hidden and the app stays (app/tray.ts): nobody would see that the microphone is open.
  if (hasWindow) currentWindow().on("closePress", () => hangUp());
  const now = signal(0);
  effect(() => {
    if (state() !== "live") return;
    const t = setInterval(() => now.set(Date.now()), 500);
    cleanup(() => clearInterval(t));
  });
  const live = () => state() === "live", off = () => state() === "ready" || state() === "failed";
  const status = () => (state() === "connecting" ? L("Connecting", "正在接通") : live() && talk.busy() === "look" ? L("Looking it up", "在查") : live() && talk.busy() === "plan" ? L("Laying out the plan", "在理计划") : "");
  const time = () => {
    const s = Math.max(0, Math.floor((now() - since()) / 1000)), two = (n: number) => String(n).padStart(2, "0"), h = Math.floor(s / 3600);
    return `${h ? `${h}:${two(Math.floor(s / 60) % 60)}` : Math.floor(s / 60)}:${two(s % 60)}`;
  };
  return { talk, state, live, off, why, muted, me, talks, status, time, start, hangUp, mute: () => line.mute(!untracked(muted)), end: () => { hangUp(); done(); } };
}

type Call = ReturnType<typeof createCall>;
export type OnCall = ReturnType<typeof createOnCall>;
/** The one call of the app. It hangs up when the session ends, not when its page is left: then it gets small. */
export function createOnCall(desk: () => Desk) {
  const asked = signal<{ id: string; ask: boolean } | null>(null), now = signal<Call | null>(null), small = signal(false);
  /** The talk's page was opened for the call alone: the way out of the call is the page below. */
  let over = false;
  const here = (c: Call) => { const t = desk().top(); return t.name === "idea" && t.id === c.talk.id; };
  effect(() => {
    const a = asked();
    if (a) untracked(() => { // nothing that is read in here may begin the call anew
      const line = lineHere();
      if (!line) return;
      const d = desk(), talk = d.ideas.talk(a.id); // read as long as the call lasts, also where no page shows it
      const c = createCall(line, talk, a.ask, () => { if (untracked(asked) === a) asked.set(null); }, handsOver(d) ? () => handOver(d, talk) : undefined);
      small.set(false); over = false;
      now.set(c);
      if (!a.ask) void c.start();
      cleanup(() => { c.hangUp(); now.set(null); });
    });
  });
  effect(() => {
    const c = now();
    if (!c || small() || here(c)) return;
    if (untracked(c.off)) c.end(); else small.set(true); // the page was left
  });
  const large = () => untracked(() => {
    const c = now();
    if (!c) return;
    over = !here(c);
    if (over) desk().open({ name: "idea", id: c.talk.id });
    small.set(false);
  });
  return {
    now, small, large,
    /** `ask`: it waits for a press. While a call goes on, this leads back to it. */
    start: (id: string, ask = false) => untracked(() => {
      const c = now();
      if (c && !c.off()) return large();
      if (lineHere()) asked.set({ id, ask });
      else if (callsHere(desk()) === "web") handOver(desk(), desk().ideas.talk(id));
    }),
    /** Out of the call's page: the call goes on, and one that is over goes. */
    leave: () => untracked(() => {
      const c = now();
      if (!c) return;
      if (c.off()) c.end(); else small.set(true);
      if (over) desk().back();
      over = false;
    }),
  };
}

/** The page of a call. It only shows the call: leaving it ends nothing. */
export function IdeaCall(props: { desk: Desk; call: Call }): JSX.Element {
  const c = props.call, { talk, live, off, status, time } = c, typing = signal(false), box = props.desk.boxes.of(`idea:${talk.id}`), words = box.text;
  const cards = () => talk.idea()?.cards ?? [];
  // The sign is the propeller for Noob and a ring around the microphone for the owner.
  const blade = createBlade(() => c.state() === "connecting" || c.talks()), ring = createAnimatedValue(0);
  effect(() => {
    const to = c.me() > LOUD ? Math.min(1, 0.35 + Math.sqrt(c.me())) : 0;
    if (untracked(reduceMotion)) ring.set(to && 0.5); else void ring.timing(to, { duration: 140 });
  });
  const say = () => { const text = words().trim(); if (!text) return; props.desk.boxes.clear(box); talk.say(text); };

  return (
    <View testID="idea-call" style={{ flex: 1, minWidth: 0, ...(isWide() ? { backgroundColor: colors.window } : ground()), paddingTop: safeArea().top, paddingBottom: keyboardFrame().height || safeArea().bottom }}>
      <H gap={10} style={{ height: isWide() ? size.bar : 60, flexShrink: 0, justifyContent: "center" }}>
        <View style={{ position: "absolute", left: isWide() ? 10 : hasWindow ? Math.max(16, titleBar().left + 8) : 16 }}><BarButton testID="call-back" icon="back" label={off() ? L("Back", "返回") : L("Back, the call goes on", "返回，通话不断")} onPress={props.desk.call.leave} /></View>
        <If when={!off()}>
          <BigCap size={26} blade={blade} />
          <View testID="call-status" accessibilityLiveRegion={status() ? "polite" : "none"}><T t="title3" c={colors.muted} num lines={1}>{status() || time()}</T></View>
        </If>
      </H>
      <View style={{ flex: 1, minHeight: 0 }}>
        <If when={off() || !cards().length} else={<IdeaCards cards={cards()} now={talk.idea()!.now} />}>
          <V gap={30} style={{ flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 32 }}>
            <BigCap size={128} blade={blade} />
            <View testID="call-says" accessibilityLiveRegion="assertive" style={{ minHeight: 34, maxWidth: 420 }}>
              <T t={off() ? "title3" : "title"} c={off() ? colors.text : colors.muted} align="center">{off() ? c.why() : live() ? L("Go ahead", "说吧") : ""}</T>
            </View>
          </V>
        </If>
        {/* the board scrolls away under the keys, not behind an edge */}
        <If when={isWide()}><View style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: 30, pointerEvents: "none", backgroundImage: `linear-gradient(180deg, ${alpha(colors.window, 0)}, ${colors.window})` }} /></If>
      </View>
      <If when={typing() && live()}>
        <H gap={8} style={{ width: "100%", maxWidth: 460, alignSelf: "center", paddingHorizontal: 24, paddingTop: 12 }}>
          <Input testID="call-words" value={words()} onChange={(v) => words.set(v)} onSubmit={say} autoComplete="off" autoFocus autoCorrect accessibilityLabel={L("Write to Noob", "打字给 Noob")} style={{ flex: 1 }} />
          <IconButton testID="call-send" variant="primary" icon="arrow-up" label={L("Send", "发送")} disabled={!words().trim()} onPress={say} />
        </H>
      </If>
      <H style={{ width: "100%", maxWidth: 460, alignSelf: "center", justifyContent: off() ? "center" : "space-between", gap: 16, paddingHorizontal: 24, paddingTop: 12, paddingBottom: safeArea().bottom && !keyboardFrame().height ? 8 : 20 }}>
        <If when={!off()} else={<>
          <BigKey testID="call-type" icon="keyboard" label={L("Type instead", "改成打字")} width={96} onPress={c.end} />
          <BigKey testID="call-again" icon="call" label={c.why() ? L("Call again", "再打一次") : L("Call", "打电话")} width={96} main onPress={() => void c.start()} />
        </>}>
          <BigKey testID="call-keyboard" icon="keyboard" label={typing() ? L("Hide keyboard", "收起键盘") : L("Type", "打字")} width={64} off={typing()} disabled={!live()} onPress={() => typing.set(!typing())} />
          <BigKey testID="call-hang-up" icon="hang-up" label={L("Hang up", "挂断")} width={128} glyph={34} main onPress={() => c.hangUp()} />
          <View>
            <View style={{ position: "absolute", left: -5, top: -5, right: -5, bottom: -5, borderRadius: 37, borderWidth: 2.5, borderColor: colors.text, pointerEvents: "none",
              opacity: ring.interpolate({ inputRange: [0, 1], outputRange: [0, 0.7] }), transform: [{ scale: ring.interpolate({ inputRange: [0, 1], outputRange: [0.94, 1.08] }) }] }} />
            <BigKey testID="call-mute" icon={c.muted() ? "mic-off" : "mic"} label={c.muted() ? L("Unmute", "取消静音") : L("Mute", "静音")} width={64} off={c.muted()} disabled={!live()} onPress={c.mute} />
          </View>
        </If>
      </H>
    </View>
  );
}

const BUBBLE = 76, EDGE = 12;
/** The call while its page is not shown: a press leads back to it, a finger or the mouse moves it out of the way, to either side. */
export function CallBubble(props: { desk: Desk }): JSX.Element {
  const on = props.desk.call, left = signal(false), down = signal(0), x = createAnimatedValue(0), y = createAnimatedValue(0);
  const top = () => safeArea().top + (isWide() ? size.bar : 50) + EDGE;
  const most = () => Math.max(0, windowSize().height - top() - BUBBLE - EDGE - (keyboardFrame().height || Math.max(tabRoom(), safeArea().bottom)));
  /** Where it rests; `x` and `y` are how far a finger holds it off that. */
  const rest = () => ({ x: left() ? EDGE : windowSize().width - EDGE - BUBBLE, y: top() + Math.min(down(), most()) });
  const drop = (e: PanEvent) => untracked(() => {
    const was = rest(), at = { x: was.x + e.translation.x, y: was.y + e.translation.y };
    if (!e.cancelled) { left.set(at.x + BUBBLE / 2 + e.velocity.x * 0.12 < windowSize().width / 2); down.set(Math.max(0, Math.min(most(), at.y - top()))); }
    const to = rest();
    for (const [v, off] of [[x, at.x - to.x], [y, at.y - to.y]] as const) if (reduceMotion()) v.set(0); else { v.set(off); void v.spring(0, motion.move); }
  });
  return (
    <If when={on.small() ? on.now() : null}>{(call) => {
      const c = untracked(call), blade = createBlade(() => c.state() === "connecting" || c.talks()), says = () => (c.off() ? L("Ended", "已断开") : c.live() ? c.time() : L("Calling", "接通中"));
      return (
        <Overlay style={{ left: rest().x, top: rest().y }}>
          <View testID="call-bubble" role="button" accessibilityLabel={`${L("Back to the call", "回到通话")}, ${c.off() ? c.why() : says()}`} accessibilityLiveRegion={c.off() ? "assertive" : "none"} onPress={on.large} focusStyle={focusRing()} activeStyle={{ opacity: 0.8 }}
            pan={{ x, y }} onPanEnd={drop}
            style={{ width: BUBBLE, height: BUBBLE, borderRadius: 24, borderCurve: "continuous", alignItems: "center", justifyContent: "center", gap: 5, cursor: "default", ...float(true), transform: [{ translateX: x }, { translateY: y }] }}>
            <If when={c.off() || c.muted()} else={<BigCap size={30} blade={blade} />}><Icon name={c.off() ? "hang-up" : "mic-off"} size={28} weight={2} tint={c.off() ? colors.warn : colors.text} /></If>
            <T t="subh" w={600} num lines={1} grow={1}>{says()}</T>
          </View>
        </Overlay>
      );
    }}</If>
  );
}
