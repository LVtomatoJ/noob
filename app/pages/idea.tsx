// One talk of Ideas: what was said, its cards and the field; a call stands in the place of all of it while it is looked at.
import { cleanup, computed, createMotion, effect, type InputRef, type JSX, keyboardFrame, List, type ListRef, platform, reduceMotion, safeArea, signal, untracked, View } from "nsh";
import { Input } from "nsh/base";
import { createDictation } from "../composer";
import { boxModel, pickBoxModel } from "../connect";
import type { Desk } from "../desk";
import { canAsk, ideasOn, linkedTasks } from "../hub";
import { L } from "../i18n";
import { BOARD, IdeaCard, IdeaCards } from "../idea-cards";
import { type Busy, type Picked, unanswered } from "../ideas";
import type { Talk } from "../ideas-store";
import { Fold } from "../message";
import { ModelPicker } from "../model-pick";
import { findModel, modelChoice } from "../models";
import { Problem, stateText } from "../parts";
import { releaseKeyboard } from "../reader";
import { BarButton, BigKey, Button, Cap, colors, composerLook, controlFont, corner, dense, float, focusRing, H, Icon, IconButton, isDark, isWide, key, Live, press, raise, Ring, Row, Screen, size, T, Tooltip, touch, V, well } from "../ui";
import type { Calls } from "../route";
import { callsHere, IdeaCall } from "./idea-call";

/** A question that was sent again stands in the talk twice; it is shown once. */
const once = <X extends { who: string; text: string }>(all: X[]) => all.filter((l, i) => !(l.who === "me" && all[i + 1]?.who === "me" && all[i + 1].text === l.text));

// ---------------------------------------------------------------- the words

type Under = { top: number; bottom: number };
const BUSY = (b: Busy) => (b === "look" ? L("Looking it up…", "在查…") : b === "plan" ? L("Laying out the plan…", "在理计划…") : L("Thinking…", "在想…"));

/** `inline`: the cards stand among the words, because no board is beside them. */
function Words(props: { desk: Desk; talk: Talk; under: Under; inline: boolean }) {
  const { talk, desk } = props, idea = talk.idea;
  const said = computed(() => once([...(idea()?.lines ?? []), ...talk.unsent().map((l) => ({ id: l.id, who: "me" as const, text: l.text }))]));
  const lines = computed(() => new Map(said().map((l) => [l.id, l])));
  const rows = computed(() => {
    const x = idea();
    if (!x) return [];
    const out: string[] = [];
    const under = (turn: string) => {
      if (props.inline) x.cards.forEach((c, i) => { if (c.type !== "ideas" && c.turn === turn) out.push(`card:${i}:${turn}`); });
      x.plans.forEach((p, i) => { if ((p.turn ?? "") === turn) out.push(`plan:${i}:${turn}`); });
    };
    let turn = "";
    for (const l of said()) {
      if (l.who === "me") { under(turn); turn = l.id; }
      out.push(`said:${l.id}`);
    }
    under(turn);
    if (talk.busy()) { if (talk.busy() !== "give") out.push("busy"); } else if (x.failed) out.push("failed");
    return out;
  });

  // ---- where the reader is: at the last question, with what came of it below
  let list: ListRef | undefined, atEnd = true, high = 0;
  /** The row the page began with when it last moved, and how far into it. */
  let stood: { key: string; offset: number } | undefined;
  cleanup(() => { list = undefined; });
  const question = () => untracked(() => rows().findLastIndex((k) => lines().get(k.slice(5))?.who === "me"));
  const show = (index: number, animated: boolean) => { if (index < 0) list?.scrollToEnd({ animated }); else list?.scrollToIndex({ index, viewOffset: props.under.top + 14, animated }); };
  setTimeout(() => show(question(), false), 40);
  /** What was there needs no movement to come in. */
  const seen = new Set(untracked(rows));
  let had = new Set(seen), asked = untracked(rows)[question()];
  effect(() => {
    const now = rows(), fresh = now.filter((k) => !had.has(k)), mine = now[question()], own = mine !== asked;
    had = new Set(now);
    asked = mine;
    // a new plan is shown to its end, where it can be taken back
    const plan = fresh.some((k) => k.startsWith("plan:"));
    if (!own && !plan && !(fresh.length && atEnd)) return; // reading further up
    const was = stood;
    setTimeout(() => {
      const all = untracked(rows), to = plan ? -1 : question(), at = was ? all.indexOf(was.key) : -1;
      // What comes to a question moves the page down to it, no further and never back up. A list at its end has gone along with it by now.
      if (!own && !plan && at >= to) list?.scrollToIndex({ index: at, viewOffset: -was!.offset, animated: false });
      else show(to, (own || plan) && !untracked(reduceMotion));
    }, 40);
  });

  // ---- an answer that did not come
  const again = () => {
    const last = unanswered(idea()?.lines ?? []).at(-1);
    return last && (() => talk.say(last.text, picked(desk, talk.id))); // else the plan has its own key
  };

  const row = (name: string): JSX.Element => {
    if (name === "busy") return <View testID="idea-busy" role="status" accessibilityLiveRegion="polite" style={{ flexDirection: "row" }}><Each of={[talk.busy()]}>{(b) => <Live t="body" c={colors.muted}>{BUSY(b())}</Live>}</Each></View>;
    if (name === "failed") return <Problem testID="idea-failed" text={idea()?.failed ?? ""} again={again()} />;
    if (name.startsWith("plan:")) return <PlanCard desk={desk} talk={talk} at={Number(name.split(":")[1])} />;
    if (name.startsWith("card:")) return <If when={idea()?.cards[Number(name.split(":")[1])]}>{(c) => <IdeaCard testID="idea-inline" card={c()} small />}</If>;
    const id = name.slice(5), l = untracked(lines).get(id);
    if (!l) return null;
    if (l.who === "noob") return <T select testID="idea-answer" label={`Noob: ${l.text}`} style={{ paddingHorizontal: touch ? 4 : 0 }}>{l.text}</T>;
    return (
      <V gap={7} style={{ alignItems: "flex-end" }}>
        {/* a width, not a limit, as in the chat: under a limit alone a long text is measured as wide as the row */}
        <View style={{ width: "84%", alignItems: "flex-end" }}>
          <View style={{ maxWidth: "100%", paddingHorizontal: dense() ? 14 : 18, paddingVertical: dense() ? 9 : 11, borderRadius: dense() ? 16 : 24, borderCurve: "continuous", ...raise() }}><Fold id={id} text={l.text}><T select testID="idea-said" label={`${L("You", "你")}: ${l.text}`}>{l.text}</T></Fold></View>
        </View>
        <If when={talk.unsent().find((u) => u.id === id)?.failed}><Problem testID="idea-unsent" text={L("Not sent", "没有发出去")} again={() => talk.again(id)} /></If>
      </V>
    );
  };
  const side = () => (isWide() ? 20 : 16);
  return (
    <List testID="idea-words" each={rows()} keyExtractor={(k) => k} ref={(r) => { list = r; }} alignment="bottom" maintainVisibleContentPosition={{}} estimatedItemSize={90} keyboardShouldPersistTaps="handled" onTouchStartCapture={releaseKeyboard}
      scrollEventThrottle={60} onScroll={(e) => { atEnd = e.contentSize.height - e.offset.y - e.size.height <= 24; void list?.measureScrollPosition().then((p) => { stood = p ? { key: untracked(rows)[p.index], offset: p.offset } : undefined; }); }}
      // the keyboard came up or the field grew: the end stays in sight
      onLayout={({ bounds }) => { if (atEnd && high && bounds.size.height < high) list?.scrollToEnd({ animated: false }); high = bounds.size.height; }}
      style={{ flex: 1 }} contentStyle={{ paddingTop: props.under.top + 12, paddingBottom: props.under.bottom + 16 }}>
      {(name) => <View style={{ width: "100%", maxWidth: size.column + 2 * side(), alignSelf: "center", paddingHorizontal: side() }}><Each of={[name()]}>{(k) => {
        const fresh = !seen.has(k()) && !untracked(reduceMotion);
        seen.add(k());
        const enter = fresh ? createMotion({ enter: { keyframes: { opacity: [0, 1], translateY: [10, 0] }, duration: 220, easing: "easeOut" } }).style : undefined;
        return <View style={{ paddingVertical: 8, ...enter }}>{row(k())}</View>;
      }}</Each></View>}
    </List>
  );
}

// ---------------------------------------------------------------- the plan

function PlanCard(props: { desk: Desk; talk: Talk; at: number }) {
  const { talk, desk } = props, plans = () => talk.idea()?.plans ?? [], plan = () => plans()[props.at];
  /** How its task stands; "" once the status no longer names it. */
  const stands = () => { const t = linkedTasks(desk.hub.status(), undefined, plan()?.task)[0]; return t ? stateText(t.state || "active") : ""; };
  const pad = () => (dense() ? 18 : 22);
  return (
    <View testID="idea-plan" role="group" accessibilityLabel={plan()?.title} style={{ borderRadius: corner.card, borderCurve: "continuous", ...raise() }}>
      <View style={{ borderRadius: corner.card, borderCurve: "continuous", overflow: "hidden" }}>
        <V gap={dense() ? 16 : 20} style={{ padding: pad() }}>
          <T t="title3" header>{plan()?.title}</T>
          <V gap={dense() ? 10 : 14}><Each of={plan()?.steps ?? []} key="index">{(s, i) => (
            <H gap={dense() ? 12 : 14} style={{ alignItems: "flex-start" }}>
              <View style={{ width: 30, height: 30, borderRadius: 15, flexShrink: 0, alignItems: "center", justifyContent: "center", backgroundColor: well().backgroundColor }}><T t="subh" w={600} num>{String(i() + 1)}</T></View>
              <T t="body" style={{ flex: 1, paddingTop: dense() ? 4 : 2 }}>{s()}</T>
            </H>
          )}</Each></V>
          <If when={!plan()?.task && props.at === plans().length - 1}>
            <H gap={12} style={{ minHeight: size.controlLg }}>
              <If when={talk.busy() === "give"} else={<Button testID="idea-give" grow size="lg" variant="primary" label={L("Hand to Noob", "交给 Noob")} disabled={!!talk.busy() || !!cannot(desk)} onPress={talk.give} />}>
                <View role="status" accessibilityLiveRegion="polite" style={{ flex: 1 }}><Live t="head" c={colors.muted}>{L("Handing over…", "正在交给 Noob…")}</Live></View>
                <Button testID="idea-take-back" label={L("Undo", "撤回")} onPress={talk.stop} />
              </If>
            </H>
          </If>
        </V>
        <If when={plan()?.task}>{(id) => <Row testID="idea-task" icon="today" title={L(`Handed over as ${id()}`, `已交代：${id()}`)} sub={stands()} go onPress={() => desk.open({ name: "task", id: id() })} />}</If>
      </View>
    </View>
  );
}

// ---------------------------------------------------------------- who answers

/** The primary says who answers here, and takes another one for a line. */
const picks = (d: Desk) => { const s = d.hub.status(); return canAsk(s) ? s!.ideas?.model : undefined; };
const pinned = (d: Desk, id: string) => (picks(d) ? boxModel(d.hub.status(), d.hub.cfg.url, `idea:${id}`) : undefined);
/** What goes along with a line. */
const picked = (d: Desk, id: string): Picked | undefined => untracked(() => { const c = pinned(d, id); return c && { model: c.id, ...(c.effort ? { effort: c.effort } : {}) }; });

/** The model of this talk, on this device. */
function Model(props: { desk: Desk; id: string }) {
  const { desk, id } = props, pin = () => pinned(desk, id), pick = (c?: Parameters<typeof pickBoxModel>[2]) => pickBoxModel(desk.hub.cfg.url, `idea:${id}`, c);
  return (
    <If when={picks(desk)}>{(usual) => {
      const main = () => findModel(desk.hub.status()?.chat ?? [], usual()) ?? modelChoice(usual());
      return (
        // on a phone the words of the talk pass under it
        <View style={{ alignSelf: "flex-start", maxWidth: "100%", ...(dense() ? {} : { paddingHorizontal: 8, borderRadius: 22, ...float(true) }) }}>
          <ModelPicker testID="idea-model" title={L("Model for this talk", "这段想法用的模型")} choices={desk.hub.status()?.chat ?? []} compact defaultId={usual()} selected={pin()?.id} effort={pin()?.effort}
            inherited={pin() ? undefined : main()} label={pin() ? undefined : main().name} onPick={pick} onReset={() => pick()} resetLabel={L(`Follow default · ${main().name}`, `跟随默认 · ${main().name}`)} />
        </View>
      );
    }}</If>
  );
}

// ---------------------------------------------------------------- the field

/** Why nothing can be sent now; "" when it can. */
function cannot(d: Desk) {
  const s = d.hub.status();
  return d.hub.offline() ? L("No connection. What you write stays here.", "没有连接，写的话会留在这里。")
    : s?.hub && !s.hub.ideas ? L("The server can’t take this yet: update the Worker.", "服务器还收不了：请先更新 Worker。")
    : s && !ideasOn(s) ? L("The primary can’t answer here yet: update Noob there and sign in to an AI account.", "主控机还答不了：请先更新它的 Noob，并登录一个 AI 账号。") : "";
}
const away = (d: Desk) => (d.hub.status()?.hub?.online === false ? L("The primary is offline. It answers when it is back.", "主控机离线，等它回来就会回答。") : "");

const callLabel = () => L("Call", "打电话");

function Field(props: { desk: Desk; talk: Talk; focus: boolean; call?: () => void }) {
  const { talk, desk } = props, box = desk.boxes.of(`idea:${talk.id}`), grown = signal(0);
  let input: InputRef | undefined, caret: { start: number; end: number } | null = null;
  const speech = createDictation(box, () => caret, (at) => input?.setSelection(at, at)), heard = () => speech.state() !== "off";
  const why = () => cannot(desk), ready = () => !!box.text().trim() && !why();
  const send = () => { if (!untracked(ready)) return; speech.stop(true); const text = untracked(box.text); desk.boxes.clear(box); talk.say(text, picked(desk, talk.id)); input?.focus(); };
  /** With nothing written, the key of a question that is being answered stops it. What is written or being said goes into that answer. */
  const stops = () => !box.text().trim() && !heard() && !!talk.busy() && talk.busy() !== "give" && !talk.unsent().length && !!unanswered(talk.idea()?.lines ?? []).length;
  const line = touch ? 24 : 21, high = () => (dense() ? 44 : 60), knob = () => (dense() ? 32 : 46), edge = () => (high() - knob()) / 2;
  return (
    <V gap={10}>
      <If when={why() || box.files.note() || away(desk)}>{(text) => (
        // on a phone the words of the talk pass under it
        <View role="status" accessibilityLiveRegion="polite" style={{ alignSelf: "center", ...(dense() ? {} : { paddingHorizontal: 16, paddingVertical: 8, borderRadius: 18, ...float(true) }) }}><T testID="idea-why" t="subh" c={dense() ? colors.muted : colors.text} align="center">{text()}</T></View>
      )}</If>
      <Model desk={desk} id={talk.id} />
      <H gap={10} style={{ alignItems: "flex-end" }}>
        <H style={{ flex: 1, minHeight: high(), alignItems: "flex-end", ...(dense() ? composerLook() : { borderRadius: high() / 2, borderCurve: "continuous", ...raise(), ...(isDark() ? { backgroundColor: colors.raised } : {}) }) }}>
          <Input testID="idea-field" ref={(r) => { input = r; }} multiline autoComplete="off" autoFocus={props.focus} accessibilityLabel={L("Write to Noob", "写给 Noob")} placeholder={heard() ? L("Listening…", "正在听…") : L("Think out loud", "想到什么写什么")}
            submitBehavior={touch ? "newline" : "submit"} onSubmit={send} value={box.text()} onChange={({ value }) => { box.text.set(value); speech.typed(value); }} onSelectionChange={({ start, end }) => (caret = { start, end })}
            // the text's height and the 2 + 2 of padding, or the last line scrolls under the edge
            onContentSizeChange={({ size: s }) => grown.set(s.height + 4)}
            class={platform.os === "ios" ? "placeholder:text-muted-foreground" : "placeholder:text-faint"}
            style={{ flex: 1, minWidth: 0, height: Math.min(6 * line + 4, Math.max(line + 4, grown())), marginVertical: (high() - line - 4) / 2, paddingLeft: dense() ? 16 : 22, paddingRight: 8, paddingVertical: 2, color: colors.text, fontSize: controlFont, lineHeight: line }} />
          <If when={speech.can()}><View style={{ marginBottom: (high() - (touch ? 44 : 28)) / 2, marginRight: dense() && props.call ? 0 : 2 }}><IconButton testID="idea-dictate" icon={heard() ? "stop" : "mic"} label={heard() ? L("Stop voice input", "停止语音输入") : L("Voice input", "语音输入")} selected={heard()} onPress={speech.toggle} /></View></If>
          <If when={dense() && props.call}><View style={{ marginBottom: edge() + 2, marginRight: 4 }}><IconButton testID="idea-call" icon="call" label={callLabel()} onPress={props.call!} /></View></If>
          <If when={!stops()} else={
            <View role="button" testID="idea-stop" accessibilityLabel={L("Stop", "停下")} tooltip={touch ? undefined : <Tooltip label={L("Stop", "停下")} />} onPress={talk.stop}
              hoverStyle={{ opacity: 0.86 }} activeStyle={{ opacity: 0.78, transform: [{ scale: press.control }] }} focusStyle={focusRing()}
              style={{ width: knob(), height: knob(), margin: edge(), marginLeft: 0, borderRadius: knob() / 2, flexShrink: 0, alignItems: "center", justifyContent: "center", ...key() }}>
              <View style={{ width: knob() * 0.3, height: knob() * 0.3, borderRadius: 3, backgroundColor: colors.onAccent }} />
            </View>
          }>
          <View role="button" testID="idea-send" accessibilityLabel={L("Send", "发送")} accessibilityState={ready() ? undefined : { disabled: true }} tooltip={touch ? undefined : <Tooltip label={L("Send", "发送")} shortcut="Enter" />} onPress={send}
            hoverStyle={ready() ? { opacity: 0.86 } : undefined} activeStyle={ready() ? { opacity: 0.78, transform: [{ scale: press.control }] } : undefined} focusStyle={focusRing()}
            style={{ width: knob(), height: knob(), margin: edge(), marginLeft: 0, borderRadius: knob() / 2, flexShrink: 0, alignItems: "center", justifyContent: "center", ...(ready() ? key() : well()) }}>
            <Icon name="arrow-up" size={dense() ? 17 : 22} weight={2.4} tint={ready() ? colors.onAccent : colors.muted} />
          </View>
          </If>
        </H>
        {/* what is being written gets its room */}
        <If when={!dense() && !box.text() && props.call}><BigKey testID="idea-call" icon="call" label={callLabel()} width={high()} height={high()} onPress={props.call!} /></If>
      </H>
    </V>
  );
}

// ---------------------------------------------------------------- the page

/** Calls that a route asked for, by talk: going back to such a page must not open the microphone again. */
// shortcut: a second route that asks for a call in the same talk shows its words only, and nothing opens one today; take `call` out of a route that has started its call to tell them apart.
const rung = new Set<string>();
/** Opens a talk to call in: also one where a call has been before. */
export function callIn(desk: Desk, id: string) {
  const c = untracked(desk.call.now);
  if (c && !untracked(c.off)) return desk.call.large(); // the one that goes on, not a second one
  rung.delete(id); desk.open({ name: "idea", id, call: "now" });
}

export function IdeaPage(props: { desk: Desk; id: string; call?: Calls }): JSX.Element {
  const { desk, id } = props, talk = desk.ideas.talk(id), idea = talk.idea;
  const calls = () => callsHere(desk) !== null, calling = () => { const c = desk.call.now(); return c && c.talk.id === id && !desk.call.small() ? c : null; };
  effect(() => { if (props.call && !rung.has(id) && calls()) { rung.add(id); const ask = props.call === "ask"; untracked(() => desk.call.start(talk, ask)); } }); // the status that says so may still be on its way
  /** A phone shows the words or the cards; a window has both. */
  const deck = signal(false), page = signal(0);
  const cards = () => idea()?.cards ?? [], empty = () => !idea()?.lines.length && !talk.unsent().length;
  /** The owner chose to type: the field has the keyboard as soon as it is there, as it has while nothing was said yet. */
  let focus = false;
  /** Known apart from what it says, or every answer would build the field anew. */
  const known = computed(() => !!idea()), narrow = computed(() => !isWide());
  const call = () => (calls() ? () => desk.call.start(talk) : undefined);
  const field = () => { const now = focus || untracked(empty); return <Field desk={desk} talk={talk} focus={now} call={call()} />; };

  const body = (under: Under, inline: boolean) => (
    <If when={known()} else={
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 24 }}><If when={talk.error()} else={<Ring size={22} tint={colors.muted} />}><Problem testID="idea-error" text={talk.error()!} again={talk.load} /></If></View>
    }>
      <If when={!empty() || cards().length || talk.busy()} else={<View testID="idea-empty" style={{ flex: 1, alignItems: "center", justifyContent: "center", paddingTop: under.top, paddingBottom: under.bottom }}><Cap size={dense() ? 88 : 104} /></View>}>
        <Words desk={desk} talk={talk} under={under} inline={inline} />
      </If>
    </If>
  );
  const foot = () => (
    <If when={deck()} else={field()}>
      <H gap={12} style={{ justifyContent: "center" }}>
        <BigKey testID="idea-type" icon="keyboard" label={L("Type", "打字")} width={96} main={!calls()} onPress={() => { focus = true; deck.set(false); }} />
        <If when={call()}><BigKey testID="idea-call" icon="call" label={callLabel()} width={96} main onPress={call()!} /></If>
      </H>
    </If>
  );
  /** The words are narrow beside the cards, which get what a board needs as soon as there is room for one. */
  const column = () => Math.max(312, Math.min(420, page() - BOARD));

  return (
    <If when={calling()} else={
      <Screen testID="idea" head="small" title={idea()?.title || (known() ? L("New idea", "新想法") : "")} back={narrow() && deck() ? () => { focus = false; deck.set(false); } : undefined}
        actions={<If when={narrow() && !deck() && cards().length}><BarButton testID="idea-to-cards" icon="cards" label={L("Cards", "卡片")} onPress={() => deck.set(true)} /></If>}
        foot={narrow() && known() ? foot() : undefined}
        fill={(under) => (
          <If when={!narrow()} else={<If when={deck()} else={body(under, true)}><View style={{ flex: 1, paddingTop: under.top, paddingBottom: under.bottom + 10 }}><IdeaCards cards={cards()} now={idea()?.now ?? 0} /></View></If>}>
            <View onLayout={({ bounds }) => page.set(bounds.size.width)} style={{ flex: 1, flexDirection: "row" }}>
              <View style={{ ...(cards().length ? { width: column(), borderRightWidth: 1, borderRightColor: colors.line, backgroundColor: colors.list } : { flex: 1 }), minWidth: 0, paddingBottom: keyboardFrame().height || safeArea().bottom }}>
                <View style={{ flex: 1, minHeight: 0 }}>{body(under, false)}</View>
                <If when={known()}><View style={{ width: "100%", maxWidth: size.column + 40, alignSelf: "center", paddingHorizontal: cards().length ? 14 : 20, paddingTop: 8, paddingBottom: 16 }}>{field()}</View></If>
              </View>
              <If when={cards().length}><IdeaCards cards={cards()} now={idea()?.now ?? 0} /></If>
            </View>
          </If>
        )} />
    }>
      <Each of={[calling()].filter((c) => c !== null)} key={(c) => c}>{(c) => <IdeaCall desk={desk} call={untracked(c)} />}</Each>
    </If>
  );
}
