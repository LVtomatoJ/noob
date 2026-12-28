// The owner answers here. A replacement event starts afresh, including its picks.
import { cleanup, computed, effect, keymap, openUrl, platform, safeArea, signal, untracked, View, type ViewRef, windowSize } from "nsh";
import { Radio, RadioGroup } from "nsh/base";
import { focusedWindow } from "nsh/desktop";
import { Haptics } from "nsh/mobile";
import { readBlocks, siteOf } from "../blocks";
import { Blocks } from "../blocks-view";
import { Composer } from "../composer";
import type { CardSource, Desk } from "../desk";
import { isDoc, recentDocs } from "../files";
import { answerOf, asksOf, automationOf, cardText, choicesOf, type HubEvent, mediaUrl, merge, offered, recommended, TAGS, type TaskInfo } from "../hub";
import { L } from "../i18n";
import { parsePrecedent, type Precedent } from "../knowledge";
import { MediaRow } from "../media";
import { answerText, askLine, buttonWords, isHeadline, type Option, optionName, optionOf, optionWords, pressable, roomOf, shortGitHubRefs } from "../message";
import { ago } from "../parts";
import { recoveredName } from "../reader";
import { BarButton, Button, Card, colors, dense, focusRing, footRoom, Group, H, Icon, Kbd, key, layers, menus, Para, Row, RowLine, Screen, Story, T, touch, V } from "../ui";
import { TRAY } from "../tray";
import { PastDecision } from "./knowledge";
import { Approved, Offers, offersOf } from "./offers";
import { asks, firstWords, nextToday, WaitingGroup } from "./today";

const skip = "忽略";
const other = () => L("Something else…", "其他指示…");
const later = () => L("Later", "以后再说");
const withoutLetter = (s: string) => s.replace(/^[A-Z]\s*[:：.、)]\s*/, "");
const titleOf = (e: HubEvent, question?: string) => {
  if (e.kind === "login") return firstWords(e.text) || question || e.ref!;
  return (question && !isHeadline(question) ? question : firstWords(e.text.split("\n").find((l) => l.trim() && !isHeadline(l)) ?? "")) || question || e.ref!;
};

/** A report can be attached to the question or to the work behind it. Only the hub's own media may go to the reader. */
function validName(p: string) { try { const name = decodeURIComponent(p.slice(7)); return !name.includes("/") && !name.includes("\\"); } catch { return false; } }
function reports(events: HubEvent[]) {
  const list = events.map((e) => ({ ...e, attachments: [...(e.attachments ?? []), ...Array.from(e.text.matchAll(/\]\((\/media\/[^/\\\s)]+\.m(?:arkdown|d))\)/gi), (m) => m[1])]
    .filter((p) => /^\/media\/[^/\\?#]+$/i.test(p) && isDoc(p) && validName(p)) }));
  return recentDocs(list, Date.now(), Infinity);
}

function Evidence(props: { d: Desk; e: HubEvent; task?: string; question: string }) {
  const { d, e } = props;
  const local = () => [...(d.hub.status()?.active ?? []), ...(d.hub.status()?.recent ?? [])].find((x) => x.id === props.task);
  const full = signal<(TaskInfo & { events?: HubEvent[] }) | null>(null);
  let requested: string | undefined;
  effect(() => {
    const id = props.task;
    if (!id || id === requested || !/^T-[A-Z]?\d{4,}$/.test(id) || untracked(local)?.request) return;
    requested = id; // a status push can replace the waiting row without changing its task
    void d.hub.api("GET", `/api/tasks/get?id=${id}`).then((r) => { if (r.ok && r.data.id === id && props.task === id) full.set(r.data as TaskInfo); });
  });
  const t = () => full()?.id === props.task ? full() ?? local() : local();
  const task = () => d.open({ name: "task", id: props.task! });
  const related = computed(() => props.task ? [...(full()?.events ?? []), ...d.hub.events().filter((x) => x.ref === props.task)].filter((x) => x.ts <= e.ts) : []);
  const docs = computed(() => reports([...related(), e]));
  const go = (id: string) => d.open({ name: "card", id });
  const similar = (e.similar ?? []).filter((x) => /^D-[A-Z]?\d{4,}$/.test(x.id) && x.question && x.answer).slice(0, 3);
  const named = () => readBlocks(e.blocks, true).blocks.some((b) => b.type === "sources" && b.items.some((x) => x.ref === props.task && !x.url));
  const words = () => {
    const text = cardText(e.text).trim();
    const lines = text.split("\n"), at = lines.findIndex((l) => l.trim() && !isHeadline(l)), linked = /\]\(|https?:\/\//; // the title is plain text: a link in it is opened here, or in the line above the question
    if (askLine(lines[at] ?? "") === props.question && (at > 0 || !linked.test(lines[at]))) return lines.filter((_, i) => i !== at).join("\n").trim();
    return text.startsWith(props.question) && !linked.test(props.question) ? text.slice(props.question.length).trim() : text;
  };
  const story = computed(() => {
    const x = t(), steps = [];
    const request = x?.request || (x?.message && d.hub.events().find((m) => m.id === x.message)?.text);
    if (x && request) steps.push({ time: ago(x.created ?? x.started), text: (automationOf(x) ? L("Started automatically: ", "自动开始：") : x.message || /^owner/.test(x.source ?? "") ? L("You asked: ", "你说：") : L("The job: ", "这件事：")) + request.slice(0, 450) });
    const run = x?.runs?.findLast((r) => r.ts <= e.ts && !!r.summary);
    const note = related().findLast((m) => m.kind === "notice");
    if (run || note) steps.push({ time: ago(run?.ts ?? note?.ts), text: (run?.summary ?? askLine(note!.text)).slice(0, 500) });
    if (steps.length) steps.push({ time: ago(e.ts), text: shortGitHubRefs(props.question) });
    return steps;
  });
  const rows = () => <>
    <Each of={docs()} key={(f) => f.path}>{(f) => {
      const src = mediaUrl(d.hub.cfg.url, d.hub.cfg.token, f().path);
      return <Row testID="card-report" icon="document" title={recoveredName(src, f().name, t()?.reportTitles?.[f().path]) ?? f().name} go onPress={() => d.read({ src, name: f().name })} />;
    }}</Each>
    <If when={!d.wide() && props.task && !named()}><Row testID="card-task" icon="today" title={L("From task", "来自任务")} trail={props.task} go onPress={task} /></If>
    <Each of={similar} key={(s) => s.id}>{(s) =>
      <Row testID={`similar-${s().id}`} icon="knowledge" title={L(`Earlier answer: ${withoutLetter(s().answer)}`, `类似的一次，答复是「${withoutLetter(s().answer)}」`)}
        sub={`${s().id}  ${s().question}  ${ago(s().at)}`} lines={0} subLines={0} go onPress={() => d.open({ name: "doc", path: `decisions/closed/${s().id}.md` })} />}</Each>
  </>;
  const more = () => docs().length || similar.length || (!d.wide() && props.task && !named());
  return (
    <>
      <If when={d.wide() && props.task}><View style={{ alignItems: "flex-start", marginTop: -14, marginLeft: -12 }}>
        <Button testID="card-task" size="sm" variant="ghost" label={[L("From task", "来自任务"), props.task, t()?.title].filter(Boolean).join(" ")} onPress={task} />
      </View></If>
      <If when={words()}>{d.rich(words())}</If>
      <If when={e.blocks || more()}>
        <Blocks event={e} ask detail onTask={(id) => d.open({ name: "task", id })} onCard={go} rows={more() ? rows : undefined} />
      </If>
      <If when={story().length}><V gap={10}><T t="row" header w={600}>{L("How we got here", "经过")}</T>
        <Each of={[story()]} key={(s) => JSON.stringify(s)}>{(s) => <Story items={s()} testID="card-story" />}</Each>
      </V></If>
    </>
  );
}

function Login(props: { e: HubEvent }) {
  const lines = props.e.text.split("\n");
  const url = props.e.text.match(/https?:\/\/[^\s)\]>]+/i)?.[0];
  return <Group>
    <If when={url && siteOf(url)}><Row testID="login-link" icon="lock" title={L("Sign in", "登录")} sub={siteOf(url!) ?? ""} subLines={0} go onPress={() => void openUrl(url!).catch(() => {})} /></If>
    <Each of={lines.filter((l, i) => !!i && !!l.trim() && !(url && siteOf(url) && l.includes(url)))}>{(l) => <Para>{l().replace(/^\d+\.\s*/, "").replace(/[*`]/g, "")}</Para>}</Each>
  </Group>;
}

export function CardPage(props: { desk: Desk; id: string; source?: CardSource }) {
  const d = props.desk, id = props.id;
  const w = () => d.waiting().find((x) => x.id === id);
  const source = props.source?.event.ref === id ? props.source : undefined;
  const card = () => {
    const live = d.card(id);
    return source && (!live || source.event.ts > live.ts) ? source.event : live;
  };
  // The feed holds the newest events only. The card of a question that has waited for days is still in its task's conversation.
  let asked = false;
  effect(() => {
    const task = w()?.task;
    if (asked || !task || !d.hub.loaded() || d.card(id)) return;
    asked = true;
    void d.hub.api("GET", `/api/tasks/get?id=${encodeURIComponent(task)}`).then((r) => {
      const e = Array.isArray(r.data.events) && asksOf(r.data.events as HubEvent[]).find((x) => x.ref === id);
      if (e) d.hub.events.update((all) => merge(all, [e]));
      else if (!r.status) asked = false; // no connection: again with the next status
    });
  });
  // An answer spoken in chat can close a decision without leaving a reply addressed to its id.
  // Read just that file, once on opening the page. An open card always wins over a late archive read.
  const archived = signal<Precedent | null>(null), looking = signal(false);
  const listed = () => d.hub.status()?.decisions.some((x) => x.id === id);
  let checked = false;
  effect(() => {
    if (checked || !/^[DP]-[A-Z]?\d{4,}$/.test(id) || !d.hub.loaded() || listed() !== false || d.hub.offline()) return;
    if (card() && (source?.answer || d.answered().has(id))) return;
    checked = true;
    looking.set(true);
    const path = `decisions/closed/${id}.md`;
    void d.hub.api("GET", `/api/files/read?path=${encodeURIComponent(path)}`).then((r) => {
      if (r.ok && typeof r.data.content === "string") archived.set(parsePrecedent(r.data.content));
      looking.set(false);
    });
  });
  /** Not here and still waiting: it can be answered in words. */
  const blind = () => !!w() && d.hub.loaded();
  const missing = () => looking() ? L("Loading…", "读取中…") : d.answered().has(id) ? L("Already answered", "已经答复") : !d.hub.loaded() ? L("Loading…", "读取中…")
    : d.hub.conn() === "offline" && !d.hub.status() ? L("Offline. Reconnect to read the question.", "已离线，连上后再看这个问题。")
    : w() ? L("The full question hasn’t arrived yet.", "还没收到完整的问题。") : L("This card is unavailable.", "找不到这张卡。");
  const current = () => <If when={card()} else={<Screen title={id} head="small" testID={`card-${id}`} foot={<If when={blind()}><Composer desk={d} box={`card:${id}`} about={id} placeholder={other()} /></If>}>
    <If when={w()?.question}><T t="large" header>{w()?.question}</T></If>
    <T c={colors.muted}>{missing()}</T>
    <If when={w()?.task}><Row title={w()!.task} go onPress={() => d.open({ name: "task", id: w()!.task! })} /></If>
    <If when={blind() && id.startsWith("D-")}><Ignore d={d} id={id} /></If>
  </Screen>}>{(event) => <Each of={[event()]} key={(x) => x.id}>{(x) => <Question d={d} e={x()} prior={source?.event.id === x().id ? source.answer : null} />}</Each>}</If>;
  return <If when={listed() === false ? archived() : null} else={current()}>{(record) =>
    <Screen title={L("Past decision", "以前的决定")} sub={id} head="small" testID={`card-${id}`}>
      <PastDecision desk={d} card={record()} />
      <If when={card()?.attachments?.length}><MediaRow hub={d.hub} paths={card()!.attachments!} gap={10} /></If>
    </Screen>
  }</If>;
}

const Ignore = (props: { d: Desk; id: string }) => <Button testID={`ignore-${props.id}`} label={L("Ignore", "忽略")} variant="ghost" disabled={props.d.hub.offline()} onPress={() => void props.d.sender.answer(props.id, skip)} />;

/** Picks an option on the page on top, for the number keys (shell.tsx). */
const onPage: ((c: string) => void)[] = [];
export const optionsNow = () => onPage.at(-1);

/** What each button at the foot means, where it holds only a short name. */
const Meanings = (props: { options: Option[] }) => (
  <Group title={L("Options", "选项")} testID="meanings">
    <Each of={props.options} key={(o) => o.id}>{(o) => (
      <V gap={3} style={{ paddingHorizontal: dense() ? 14 : 16, paddingVertical: dense() ? 11 : 13 }}>
        <RowLine inset={dense() ? 14 : 16} />
        <H gap={8} style={{ flexWrap: "wrap", rowGap: 2 }}>
          <T t="row" w={600} style={{ flexShrink: 1 }}>{o().name || o().whole}</T>
          <If when={o().best}><T t="foot" w={600} c={colors.youText}>{L("Recommended", "推荐")}</T></If>
        </H>
        <If when={o().name && o().more}><T t={dense() ? "body" : "subh"} c={colors.muted} select>{o().more}</T></If>
      </V>
    )}</Each>
  </Group>
);

/** Options in full, one picked. `first` is where the first of them stands, told again whenever that may have changed. */
function Choices(props: { id: string; options: Option[]; picked: string | null; onPick: (c: string) => void; first: (r: ViewRef) => void }) {
  let top: ViewRef | undefined;
  return (
    <RadioGroup accessibilityLabel={L("Options", "选项")}>
      <Card>
        <Each of={props.options} key={(o) => o.id}>{(o, i) => {
          const on = () => props.picked === o().id, best = L("Recommended", "推荐");
          return (
            <Radio testID={`opt-${props.id}-${o().id}`} checked={on()} onChange={() => props.onPick(o().id)} accessibilityLabel={[o().whole, o().best ? best : ""].filter(Boolean).join(L(", ", "，"))}
              hoverStyle={{ backgroundColor: colors.codeFill }} activeStyle={{ backgroundColor: colors.wash }} focusStyle={focusRing(-3)}
              ref={(r) => { if (!i()) top = r; }} onLayout={() => { if (!i() && top) props.first(top); }}
              style={{ flexDirection: "row", gap: dense() ? 11 : 13, paddingHorizontal: dense() ? 14 : 16, paddingVertical: dense() ? 12 : 15 }}>
              <RowLine inset={dense() ? 45 : 53} />
              <View style={{ width: dense() ? 20 : 24, height: dense() ? 20 : 24, borderRadius: 12, flexShrink: 0, alignItems: "center", justifyContent: "center", ...(on() ? key() : { borderWidth: 1.5, borderColor: colors.faint }) }}>
                <If when={on()}><Icon name="check" size={dense() ? 13 : 16} weight={2.6} tint={colors.onAccent} /></If>
              </View>
              <V gap={3} style={{ flex: 1 }}>
                <If when={o().name || o().best}><H gap={8} style={{ flexWrap: "wrap", rowGap: 2, minHeight: dense() ? 20 : 24 }}>
                  <If when={o().name}><T t="row" w={600} style={{ flexShrink: 1 }}>{o().name}</T></If>
                  <If when={o().best}><T t="foot" w={600} c={colors.youText}>{best}</T></If>
                </H></If>
                <If when={o().more}><T t={dense() ? "body" : "subh"} c={o().name ? colors.muted : colors.text}>{o().more}</T></If>
              </V>
              <If when={!touch && i() < 9}><Kbd keys={String(i() + 1)} /></If>
            </Radio>
          );
        }}</Each>
      </Card>
    </RadioGroup>
  );
}

function Question(props: { d: Desk; e: HubEvent; prior?: string | null }) {
  const { d, e } = props, id = e.ref!, box = `card:${id}`;
  const w = () => d.waiting().find((x) => x.id === id);
  // Keep the question and task while the answer leaves the waiting list.
  const original = signal(w());
  effect(() => { const x = w(); if (x) original.set(x); });
  const title = () => titleOf(e, original()?.question);
  const done = () => d.answered().has(id) || !!props.prior;
  const open = () => !done() && d.card(id)?.id === e.id && !!w();
  const writing = () => open() && d.replying() === id;
  const pending = () => d.sender.outbox().find((o) => o.ref === id || o.text.startsWith(id + " "));
  const answer = () => answerOf([...d.hub.events(), ...d.sender.events()], id) ?? props.prior;
  const items = offersOf(e);
  const media = (e.attachments ?? []).filter((p) => !isDoc(p) || items.length || e.kind === "login");
  const question = () => items.length && e.kind === "proposals" ? asks({ id, event: { ...e, items } }).title : shortGitHubRefs(title());
  const picked = signal(new Set(e.kind === "proposals" ? items.map((x) => x.n) : []));
  const approved = computed(() => {
    const a = answer() ?? "";
    if (/^(all|全部)$/i.test(a)) return items;
    const keys = a.split(/\s*[,，]\s*/);
    return items.filter((x) => keys.includes(String(x.n)));
  });
  const said = () => {
    const a = answer();
    if (!a) return L("Already answered", "已经答复");
    if (approved().length) return L(`Approve ${approved().length}`, `批准 ${approved().length} 件`);
    if (items.length && /^(none|都不要)$/i.test(a)) return L("None", "都不要");
    return choicesOf(e).includes(a) ? optionName(e, a) : a === skip ? answerText(`${id} ${a}`) : a;
  };
  // Keep the answer under the pointer while Undo is available. Only a local, delivered answer moves a window on.
  let sent = false;
  effect(() => {
    const o = pending();
    if (o) sent = true;
    if (!o && !done()) sent = false;
    if (!sent || o || !done() || !d.wide()) return;
    const timer = setTimeout(() => { const top = d.top(); if (d.selected({ name: "card", id }) && top.name === "card" && top.id === id && d.card(id)?.id === e.id) nextToday(d, id); }, 350);
    cleanup(() => clearTimeout(timer));
  });
  const choose = (c: string) => { if (open()) d.sender.answer(id, c); };
  const undo = () => { const o = pending(); if (o) d.sender.undo(o.id); };
  const rec = recommended(e), ordered = offered(e);
  /** Options that are whole instructions: a list to read and pick from, with one button that sends the pick. */
  const list = e.kind === "decision" && !pressable(e) ? ordered.map((c) => optionOf(e, c)) : null;
  const words = (c: string) => (e.kind === "decision" && buttonWords(e, c)) || optionWords(e, c);
  const meanings = e.kind === "decision" && !list && ordered.some((c) => words(c) !== optionOf(e, c).whole) ? ordered.map((c) => optionOf(e, c)) : null;
  const choice = signal(list?.find((o) => o.best)?.id ?? null);
  /** The button sends an option only once the first one has stood on the screen to its end. Until then it leads there. */
  const seen = signal(false);
  let first: ViewRef | undefined;
  const look = () => { if (first && !untracked(seen)) void first.measure().then((m) => { if (m && m.bounds.size.height && m.pagePosition.y + m.bounds.size.height <= windowSize().height - Math.max(footRoom(), safeArea().bottom)) seen.set(true); }); };
  const go = () => {
    if (!untracked(seen)) return first?.reveal({ vertical: "center" });
    const c = untracked(choice);
    if (c && untracked(open) && !untracked(d.hub.offline)) choose(c);
  };
  const pick = (c: string) => { choice.set(c); if (platform.os === "ios") Haptics.selection(); if (!untracked(seen)) first?.reveal({ vertical: "center" }); };
  if (list) {
    onPage.push(pick);
    cleanup(() => onPage.splice(onPage.indexOf(pick), 1));
    // only while this page is what the owner looks at: not under a panel or another page, nor from the window at the tray icon
    const inFront = () => { const t = d.top(); return t.name === "card" && t.id === id && !layers().length && !menus() && focusedWindow()?.id !== TRAY; };
    effect(() => { if (open() && !writing() && inFront()) cleanup(keymap.bind("mod+enter", go)); });
  }
  const send = () => {
    const o = list!.find((x) => x.id === choice());
    return <Button testID={`send-${id}`} size="lg" variant={seen() ? "you" : "secondary"} grow={!d.wide()} disabled={seen() && (!o || d.hub.offline())} onPress={go}
      label={!seen() ? L(`See the ${list!.length} options`, `看 ${list!.length} 个选项`) : !o ? L("Pick one above", "先在上面选一个") : o.name && roomOf(o.name) <= 28 ? o.name : L("Go with this", "就按这个办")} />;
  };
  const long = () => !!list || ordered.length > 3 || ordered.some((c) => words(c).length > (d.wide() ? 48 : 30));
  // the number that picks it is its place here, the recommended one first
  const digit = (c: string) => { const n = ordered.indexOf(c) + 1; return touch || n > 9 ? undefined : String(n); };
  const button = (c: string, grow = false) => <Button testID={`opt-${id}-${c}`} label={words(c)} kbd={digit(c)} variant={c === rec ? "you" : "secondary"}
    size="lg" grow={grow} disabled={d.hub.offline()} accessibilityLabel={c === rec ? L(`${words(c)}, recommended`, `${words(c)}，推荐`) : words(c)} onPress={() => choose(c)} />;
  const no = () => <Button testID={`opt-${id}-none`} size="lg" grow={!d.wide()} disabled={d.hub.offline()} label={L("None", "都不要")} onPress={() => choose(e.kind === "menu" ? "都不要" : "none")} />;
  const yes = () => <Button testID={`approve-${id}`} label={L(`Approve selected (${picked().size})`, `批准所选（${picked().size}）`)}
    size="lg" variant="you" disabled={!picked().size || d.hub.offline()} onPress={() => choose([...picked()].sort((a, b) => a - b).join(","))} />;
  const reply = () => <Button testID={`other-${id}`} size={items.length && !d.wide() ? "lg" : "md"} grow={!d.wide()} variant={items.length && !d.wide() ? "secondary" : "ghost"}
    label={e.kind === "login" ? L("Reply…", "回复…") : items.length && !d.wide() ? L("Other…", "其他指示…") : other()} onPress={() => d.replying.set(id)} />;
  const leave = () => <Button size="md" variant="ghost" grow={!d.wide()} testID="later" label={later()} onPress={() => nextToday(d, id)} />;
  const narrow = () => d.wide() && windowSize().width < 1060 && !items.length && !long() && ordered.length;
  const keys = () => <If when={d.wide()} else={
    <V gap={9}>
      <If when={d.hub.offline()}><T t="subh" c={colors.muted} style={{ textAlign: "center" }}>{L("No answers can leave now. Pick once connected.", "现在发不出答复，连上后再选。")}</T></If>
      <If when={items.length} else={<>
        <If when={list}><H>{send()}</H></If>
        <If when={!long() && ordered.length}>{button(ordered[0])}<If when={ordered.length > 1}><H gap={10} style={{ flexWrap: "wrap", alignItems: "stretch" }}><Each of={ordered.slice(1)}>{(c) => button(c(), true)}</Each></H></If></If>
        <H gap={8}>{reply()}{leave()}</H>
      </>}>
        {yes()}<H gap={10}>{no()}{reply()}</H>
      </If>
    </V>
  }>
    <If when={narrow()} else={<H gap={8} style={{ flexWrap: "wrap" }}>
      <If when={items.length} else={<If when={!long()} else={<If when={list}>{send()}</If>}><Each of={ordered}>{(c) => <View style={{ minWidth: c() === rec ? 120 : undefined, maxWidth: "100%" }}>{button(c())}</View>}</Each></If>}>{yes()}{no()}</If>
      <H gap={8} style={{ flexGrow: 1, justifyContent: "flex-end" }}>{reply()}{leave()}</H>
    </H>}>
      <V gap={8}>
        {/* the recommended one takes what is left of its line, but never less than its words need */}
        <H gap={8} style={{ flexWrap: "wrap" }}><Each of={ordered}>{(c, i) => <If when={i() === 0} else={button(c())}><H style={{ flexGrow: 1, flexShrink: 1, flexBasis: 220 }}>{button(c(), true)}</H></If>}</Each></H>
        <H>{reply()}<View style={{ flex: 1 }} />{leave()}</H>
      </V>
    </If>
  </If>;
  const status = () => pending()?.state === "failed" ? L("Not sent", "没有发出去") : done() ? L("Answered", "已答复") : L("No longer waiting", "无需答复");
  const foot = () => <If when={open()} else={<If when={done() && pending()?.state !== "failed"}>
    <H testID="answer-sent" gap={10}>
      <Icon name="check" size={18} tint={colors.text} />
      <T t="head" lines={2} style={{ flex: 1 }}>{L(`Answered: ${said()}`, `已答复：${said()}`)}</T>
      <If when={pending()?.state === "held"}><Button testID="undo-answer" label={L("Undo", "撤回")} onPress={undo} /></If>
    </H>
  </If>}>
    <If when={writing()} else={keys()}>
      <V gap={6}>
        <H><T t="subh" c={colors.muted} lines={1} testID="reply-chip" style={{ flex: 1 }}>{title()}</T>
          <Button label={L("Cancel", "取消")} variant="ghost" onPress={() => d.replying.set(null)} /></H>
        <Composer desk={d} box={box} about={id} autoFocus placeholder={e.kind === "login" ? L("Reply…", "回复…") : other()} onSent={() => d.replying.set(null)} />
      </V>
    </If>
  </If>;
  const pr = readBlocks(e.blocks, true).blocks.flatMap((b) => b.type === "sources" ? b.items : []).find((x) => x.url?.match(/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+/));
  const latest = () => {
    const events = d.hub.events(), replied = events.findLast((x) => x.kind === "owner" && (x.ref === id || x.text.startsWith(id + " ")));
    return replied && events.findLast((x) => x.ts > replied.ts && (x.kind === "notice" || x.kind === "system") && (x.ref === replied.id || x.ref === id || (!!original()?.task && x.ref === original()?.task)));
  };
  return (
    <Screen testID={`card-${id}`} head="small" title={open() ? TAGS()[e.kind] ?? id : status()} sub={`${id} · ${ago(e.ts)}`} gap={dense() ? 22 : 16} onScroll={list ? look : undefined}
      actions={<If when={d.wide()}>
        <If when={pr}><BarButton icon="merge" label={L(`Open ${pr?.title} on GitHub`, `在 GitHub 打开 ${pr?.title}`)} onPress={() => void openUrl(pr!.url!).catch(() => {})} /></If>
        <BarButton icon="compose" label={L("Hand over a job", "交代一件事")} onPress={() => d.ask()} />
      </If>} foot={foot()}>
      <If when={!open()}>
        <V testID="card-state" gap={6}>
          <T t="subh" c={pending()?.state === "failed" ? colors.warn : colors.muted}>{done() ? question() : status()}</T>
          <If when={done()}><T t={said().length > 20 ? "title2" : "huge"} header select>{said()}</T>
            <If when={latest()} else={<T c={colors.muted}>{pending()?.state === "held" ? L("You can still undo this answer.", "还可以撤回这次答复。") : pending()?.state === "failed" ? L("Try again to send your answer.", "重试后再发出答复。") : L("Look in Chat for follow-up messages.", "后续消息可以在对话里看。")}</T>}>{(x) => <Each of={[x()]} key={(event) => event.id}>{(event) => d.rich(event().text)}</Each>}</If>
          </If>
        </V>
        <If when={approved().length}><Approved d={d} items={approved()} /></If>
        <If when={!d.wide() && done() && pending()?.state !== "failed"}><WaitingGroup desk={d} more /></If>
      </If>
      <If when={!done()}><V gap={6}>
        <If when={e.priority === "urgent" && open()}><T t="subh" w={600} c={colors.warn}>{L("Urgent", "紧急")}</T></If>
        <T t={open() ? "large" : "title3"} header select testID="question">{d.wide() ? question() : question().replace(/^(.{5,11})(（[^（）]{3,8}）.{0,2})$/, "$1\n$2")}</T>
        <If when={items.length && open()}><T c={colors.muted}>{items.some((x) => x.every)
          ? L("Check what to approve. Automations start at their next scheduled time.", "勾上同意的，自动化到点就会自己开始。")
          : L("Choose what Noob should do next.", "勾选接下来要做的事。")}</T></If>
      </V></If>
      <If when={items.length} else={<If when={e.kind === "login"} else={<Evidence d={d} e={e} task={original()?.task} question={title()} />}><Login e={e} /></If>}>
        <If when={!done()}><Offers d={d} id={id} items={items} selected={open() ? picked() : new Set()} disabled={!open()}
          toggle={(n) => picked.update((s) => { const set = new Set(s); if (set.has(n)) set.delete(n); else set.add(n); return set; })} /></If>
        <If when={open() && !writing() && picked().size < items.length}><Button testID={`opt-${id}-all`} variant="ghost" disabled={d.hub.offline()} label={L("Approve all", "全部批准")} onPress={() => choose(e.kind === "menu" ? "全部" : "all")} /></If>
      </If>
      <If when={(items.length || e.kind === "login") && e.blocks}>
        <Blocks event={e} ask detail onTask={(id) => d.open({ name: "task", id })} onCard={(id) => d.open({ name: "card", id })} />
      </If>
      <If when={media.length}><MediaRow hub={d.hub} paths={media} gap={10} /></If>
      <If when={open() && !writing()}>
        <If when={list}><Choices id={id} options={list!} picked={choice()} onPick={(c) => { seen.set(true); pick(c); }} first={(r) => { first = r; look(); }} /></If>
        <If when={meanings}><Meanings options={meanings!} /></If>
        <If when={!items.length && !list && long()}><V gap={8}><Each of={ordered}>{(c) => button(c())}</Each></V></If>
        <If when={id.startsWith("D-")}><Ignore d={d} id={id} /></If>
      </If>
    </Screen>
  );
}
