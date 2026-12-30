// 自动化: the prompts Noob runs on a schedule or when something changes, and one of them with its runs.
import { cleanup, computed, effect, lifecycle, signal, untracked, View, windowSize } from "nsh";
import { Input, Menu } from "nsh/base";
import { type Desk, keepsWriting, type Route } from "../desk";
import { areaAutonomy, type Automation, automationOf, automationTitle, autonomyLabel, cliKey, cliLabel, doing, everyLabel, legacyOrder, needsLabel, patches, type TaskInfo } from "../hub";
import { L } from "../i18n";
import { longInstructions } from "../message";
import { isAgentCli, type ModelPatch } from "../models";
import { ago, AutonomyPick, Dropdown, Field, FieldLabel, giveUp, RunnerPick, since, TextArea } from "../parts";
import { BarButton, Button, colors, dense, fieldFocus, float, focusRing, Frame, Group, H, hovered, Icon, IconButton, ListColumn, ListGroup, ListRow, Live, menuBox, menuEnter, MenuPanel, MenuRow, Note, Nothing, Panel, Para, Ring, Row, RowLine, Screen, showAlert, Switch, T, TimeRuler, V, well } from "../ui";
import { lastSeen, RunButton, RunMessage, running, Runs } from "./automation-runs";
import { byPrimary, Days, reads, Schedule, zoneNote } from "./automation-schedule";
import { type FleetClock, fleetClock, everyOf, type Plan, planOf, skipsDays, UNITS } from "./automation-time";

// ---------------------------------------------------------------- one automation in words

/** What stands in its name field. */
const named = (a?: Automation) => (a?.titles || a?.desc ? automationTitle(a) : "");
/** The primary knows only its own start of one that every machine runs. */
const lastOf = (a: Automation) => a.last && !a.each ? (a.on_change ? L(`Last looked ${ago(a.last)}`, `上次查看 ${ago(a.last)}`) : L(`Last run ${ago(a.last)}`, `上次运行 ${ago(a.last)}`)) : "";
const whenOf = (a: Automation, short = false) => {
  const plan = planOf(a.every);
  if (plan.kind === "other") return L(`Never runs: the schedule “${a.every}” is unknown`, `不会运行：看不懂「${a.every}」这个时间`);
  return everyLabel(everyOf(plan)) + (a.on_change && !short ? L(" on change", "，有变化才跑") : "") + (a.only_if === "discord" ? L(", needs Discord turned on", "，需要开启 Discord") : "");
};

// names the primary, its statistics and the settings already give a meaning to
const TAKEN = /^(?:general|constructor|learn|evolve.*|triage-inbound|daily-report|slack-watch|discord-watch|discord-digest|security-check|usage-report|workflow-coach)$/;
/** The key of a new automation, made from its description. The primary writes it into task titles and sources, so it keeps the letters of any script. */
export function automationName(desc: string, used: (name: string) => boolean): string {
  const words = [...desc.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-")].slice(0, 40).join("").replace(/^-+|-+$/g, "") || "automation";
  const base = TAKEN.test(words) ? `my-${words}` : words;
  for (let i = 1; ; i++) { const name = i === 1 ? base : `${base}-${i}`; if (!used(name)) return name; }
}
/** Runs that never wait for approval, whatever the level (src/autonomy.ts needsApproval). One that works without a prompt learns from the machine’s own history. */
const neverWaits = (a: Automation) => !!a.readonly || /^(?:evolve|evolve-deep|triage-inbound|daily-report|learn|workflow-coach)$/.test(a.name) || (!!a.task && !a.prompt);
// ---------------------------------------------------------------- shared by both pages

/** Reads the settings when the page opens and saves changes. The primary works out what a change means (the next run, an
 *  original text) a moment later, so the page reads them again with its next few reports. True when it was saved. */
function useSettings(d: Desk, refresh = false) {
  let look = 0;
  effect(() => { d.hub.status(); untracked(() => { if (look > 0) { look--; void d.settings.load(); } }); });
  if (refresh || !d.settings.view()) d.settings.load();
  return async (patch: Record<string, unknown>) => {
    undo.set(null);
    await d.settings.save(patch);
    if (d.settings.error()) return false;
    look = 3;
    return true;
  };
}
type Save = ReturnType<typeof useSettings>;

/** What is being written, by automation ("" a new one): leaving the page does not lose it. */
type Written = { desc?: string; prompt?: string; plan?: Plan; project?: string; /** the text and name it had when writing began */ from?: { prompt: string; desc: string } };
const drafts = signal<Record<string, Written>>({});
keepsWriting(() => drafts.set({}));
const drop = (id: string) => drafts.update(({ [id]: _, ...rest }) => rest);
const written = <K extends keyof Written>(id: string, key: K) => Object.assign((): Written[K] => drafts()[id]?.[key], { set: (v: Written[K]) => drafts.update((all) => ({ ...all, [id]: { ...all[id], [key]: v } })) });

// ---------------------------------------------------------------- the list

const route = (id: string): Route => ({ name: "automation", id });
const projectName = (d: Desk, slug?: string) => slug && (d.projects.list().find((p) => p.slug === slug)?.name ?? slug);
const title = () => L("Automations", "自动化");
const newTitle = () => L("New automation", "新建自动化");
const onTitle = () => L("On", "已开启");
const offTitle = () => L("Off", "已关闭");
const ownTitle = () => L("Noob’s own upkeep", "Noob 自己的维护");
const empty = () => L("Nothing runs by itself yet. Describe something you do regularly and Noob can do it on time.", "还没有会自己运行的事。把定期要做的事写下来，Noob 到点就做。");
const loading = () => L("Loading…", "读取中…");
type Next = (a: Automation) => number | undefined;
export const nextBy = (d: Desk, clock: FleetClock, now: number): Next => (a) => a.enabled ? clock.starts(a, now, d.hub.status()?.hub?.online !== false, a.last ? undefined : lastSeen(d, a.name)) : undefined;
const routines = (d: Desk) => d.settings.view()?.effective.routines ?? [];
const on = (d: Desk, next: Next) => routines(d).filter((a) => a.enabled && a.task !== false).sort((a, b) => (next(a) ?? Infinity) - (next(b) ?? Infinity));
export const firstAutomation = (d: Desk): Route | null => {
  const all = routines(d);
  const first = all.find((x) => running(d, x.name).length) ?? on(d, nextBy(d, fleetClock(d.settings.view()?.effective.tz), Date.now()))[0] ?? all.find((x) => x.task !== false) ?? all[0];
  return first ? route(first.name) : null;
};
const until = (ms: number) => {
  const m = Math.ceil(ms / 60_000), h = Math.floor(m / 60), days = Math.floor(h / 24);
  return m <= 0 ? L("Due now", "即将运行") : m < 60 ? L(`In ${m} min`, `${m} 分钟后`) : (days
    ? L(`In ${days} d ${h % 24} h`, `${days} 天 ${h % 24} 小时后`) : L(`In ${h} h ${m % 60} min`, `${h} 小时 ${m % 60} 分钟后`)).replace(/ 0 (h|min|小时|分钟)/, "");
};

function useClock(d: Desk) {
  const now = signal(Date.now());
  const timer = setInterval(() => now.set(Date.now()), 30_000);
  cleanup(() => clearInterval(timer));
  const tz = computed(() => d.settings.view()?.effective.tz);
  const clock = computed(() => fleetClock(tz()));
  const next: Next = (a) => nextBy(d, clock(), now())(a);
  return { now, clock, next };
}
const GAP = 5 * 60_000;
let asked = 0;
/** The primary works out the next start after each run, so it is read again when a run starts or ends. Some starts leave no run to see: while one is overdue it is
 *  read every five minutes. That is a few requests a run and at most 288 a day, only from a page somebody looks at, and writes nothing. */
function follow(d: Desk, now: () => number) {
  const frame = Frame();
  const runs = computed(() => { const s = d.hub.status(); return s && [...s.active, ...(s.recent ?? [])].filter((t) => automationOf(t)).map((t) => `${t.id}:${t.state}`).join(); });
  const late = () => !d.hub.offline() && d.hub.status()?.hub?.online !== false && routines(d).some((a) => a.enabled && !a.each && (a.last || planOf(a.every).kind !== "every") && Date.parse(a.next ?? "") < now() - 60_000);
  let seen: string | null | undefined = null;
  effect(() => {
    const key = runs(), due = late() && now() - asked >= GAP;
    if (!d.settings.view() || key == null || lifecycle() !== "active" || !frame.top()) return;
    const moved = seen !== null && seen !== key;
    seen = key;
    if (!moved && !due) return;
    asked = Date.now();
    untracked(() => void d.settings.load());
  });
}
function board(d: Desk) {
  const save = useSettings(d, true), { now, clock, next } = useClock(d);
  asked = Date.now();
  follow(d, now);
  const enabled = computed(() => on(d, next));
  const off = () => routines(d).filter((a) => !a.enabled && a.task !== false);
  const own = () => routines(d).filter((a) => a.task === false);
  const active = computed(() => (d.hub.status()?.active ?? []).filter((t) => !!automationOf(t)));
  // Show each enabled automation's next known start once. Match by absolute minute, including across midnight.
  const starts = computed(() => {
    const groups: { minute: number; at: number; items: Automation[] }[] = [];
    for (const a of enabled()) {
      const at = next(a);
      if (!at || (at <= now() && running(d, a.name).length)) continue;
      // Several overdue starts can be waiting for the same update from the primary.
      const minute = Math.floor(Math.max(at, now()) / 60_000), prev = groups.at(-1);
      if (prev?.minute === minute) prev.items.push(a);
      else groups.push({ minute, at, items: [a] });
    }
    return groups;
  });
  // Keep the selected time when another start appears ahead of it. Return to live work when it disappears.
  const picked = signal<number | "now" | null>(null);
  const index = computed(() => {
    if (picked() === "now") return 0;
    const i = starts().findIndex((s) => s.minute === picked());
    if (i >= 0) return i + 1;
    return active().length || !starts().length ? 0 : 1;
  });
  const pick = (i: number) => picked.set(starts()[i - 1]?.minute ?? "now");
  const slot = () => starts()[index() - 1];
  const headline = () => {
    if (!d.settings.view()) return d.settings.error() ? title() : loading();
    const s = slot();
    if (s) return s.at - now() < 3_600_000 ? until(s.at - now()) : clock().at(s.at, now()).label;
    if (active().length) return L(`${active().length} running`, `${active().length} 项运行中`);
    if (starts().length) return L("Idle now", "当前空闲");
    return enabled().length || !off().length ? title() : L("All off", "都关着");
  };
  const sub = () => {
    const browsing = slot(), s = browsing ?? starts()[0];
    const words: string[] = [];
    if (s) {
      const at = clock().at(s.at, now()), left = s.at - now();
      const soon = left > 0 && left < 3_600_000;
      if (!browsing) words.push(L("Up next", "接下来"));
      if (!browsing || soon) words.push(left <= 0 ? until(left) : at.today ? at.time : at.label);
      words.push(L(`${s.items.length} scheduled`, `${s.items.length} 项自动化`));
      if (!browsing && soon) words.push(until(left));
    } else if (enabled().length) words.push(L("No next run yet", "暂无下次运行时间"));
    return [...words, zoneNote(clock())].filter(Boolean).join(" · ");
  };
  const sources = () => {
    const e = d.settings.view()?.effective;
    const state = { off: L("Off", "未开启"), setup: L("Not set up", "还没连好"), connecting: L("Connecting", "连接中"), connected: L("Connected", "已连接"), error: L("Can’t connect", "连不上") };
    return [
      { id: "slack" as const, title: "Slack", status: e?.slack?.state, detail: L("Direct messages and mentions", "有人私信或 @ 你时") },
      { id: "discord" as const, title: "Discord", status: e?.discord?.state, detail: L("Questions in watched channels", "关注的频道里有人提问时") },
    ].flatMap(({ status, ...x }) => status ? [{ ...x, state: state[status], off: status === "off", connected: status === "connected", warn: status === "error" }] : []);
  };
  return { d, now, clock, next, save, enabled, off, own, starts, active, index, pick, slot, headline, sub, sources };
}
type Board = ReturnType<typeof board>;
function NewButton(props: { desk: Desk }) {
  const d = props.desk, making = signal(false);
  // A window keeps the selected automation in view behind the dialog.
  const open = () => { if (d.wide()) making.set(true); else d.open(route("")); };
  return (
    <>
      <BarButton testID="new-automation" label={newTitle()} icon="plus" onPress={open} />
      <If when={making()}><NewAutomation desk={d} close={() => making.set(false)} /></If>
    </>
  );
}
const OnOff = (props: { a: Automation; save: Save; detail?: boolean }) => (
  <Switch testID={`${props.detail ? "detail-" : ""}switch-${props.a.name}`} label={L(`Run “${automationTitle(props.a)}”`, `运行「${automationTitle(props.a)}」`)}
    checked={props.a.enabled} onChange={(enabled) => { if (enabled !== props.a.enabled) void props.save(patches.routine(props.a.name, { enabled })); }} />
);

function Problem(props: { desk: Desk }) {
  return <If when={props.desk.settings.error()}><H gap={8}><T testID="problem" c={colors.warn} style={{ flex: 1 }}>{props.desk.settings.error()}</T>
    <If when={!props.desk.settings.view()}><Button label={L("Try again", "重试")} onPress={() => void props.desk.settings.load()} /></If></H></If>;
}

function Due(props: { board: Board; a: Automation; list?: boolean }) {
  const b = props.board, d = b.d, a = () => props.a, id = a().name, r = route(id);
  const plan = computed(() => planOf(a().every));
  const when = () => {
    const ms = b.next(a());
    return !ms ? undefined : ms > b.now() ? b.clock().at(ms, b.now()) : { today: true, day: "", time: L("Soon", "即将"), label: L("Due now", "即将运行") };
  };
  const time = () => when()?.time ?? (["every", "other"].includes(plan().kind) ? "—" : plan().time);
  const day = () => when()?.today ? "" : when()?.day ?? "";
  // That it starts only on a change is on its own page: here it took the project's room.
  const cadence = () => whenOf(a(), true).replace(` ${time()}`, "");
  const live = () => running(d, id)[0];
  const words = () => [live() ? L("Running", "正在运行") : cadence(), projectName(d, a().project), !when() ? lastOf(a()) : ""].filter(Boolean).join(" · ");
  const controls = () => <H gap={3}><RunButton desk={d} a={a()} small /><OnOff a={a()} save={b.save} /></H>;
  const label = () => [automationTitle(a()), whenOf(a()), when()?.label, !a().enabled ? offTitle() : ""].filter(Boolean).join(" · ");
  const bad = () => a().enabled && plan().kind === "other";
  return (
    <>
      <If when={props.list} else={
        <H gap={6} style={{ paddingRight: 14, minHeight: 64 }}>
          <RowLine />
          <View testID={`automation-${id}`} role="button" accessibilityLabel={label()} onPress={() => d.pick(r)} hoverStyle={hovered()} activeStyle={{ backgroundColor: colors.press }} focusStyle={focusRing(-2)}
            style={{ flex: 1, minWidth: 0, paddingLeft: 16, paddingVertical: 9, gap: 8, minHeight: 64, flexDirection: "row", alignItems: "center" }}>
            <V style={{ width: 56 }}>
              <T t="head" num lines={1} fit w={a().enabled ? 700 : 500} c={a().enabled ? colors.text : colors.muted}>{time()}</T>
              <If when={day()}><T t="cap" lines={1} fit c={colors.muted}>{day()}</T></If>
            </V>
            <V gap={1} style={{ flex: 1 }}>
              <T t="row" lines={2}>{automationTitle(a())}</T>
              <T t="subh" c={bad() ? colors.warn : colors.muted} lines={2}>{words()}</T>
              <RunMessage desk={d} id={id} />
            </V>
          </View>
          {controls()}
        </H>
      }>
        <ListRow testID={`automation-${id}`} label={label()} title={automationTitle(a())} lines={2} selected={d.selected(r)} onPress={() => d.pick(r)}
          sub={<V><T t="subh" c={bad() ? colors.warn : colors.muted} num lines={2}>{[when()?.today ? time() : when()?.label ?? (!a().enabled ? offTitle() : ""), when() ? cadence() : whenOf(a(), true)].filter(Boolean).join(" · ")}</T>
            <If when={live()}>{(task) => <H gap={5}><Ring size={13} /><Live>{doing(task().activity) || L("Running", "正在运行")}</Live></H>}</If>
            <RunMessage desk={d} id={id} /></V>} beside={controls()} />
      </If>
    </>
  );
}

/** The ruler only browses. Starting a run takes an explicit press on the list or detail page. */
function Timeline(props: { board: Board }) {
  const b = props.board, d = b.d;
  const name = (t: TaskInfo) => {
    const a = routines(d).find((r) => r.name === automationOf(t));
    return a ? automationTitle(a) : t.title;
  };
  const stops = computed(() => {
    const clock = b.clock(), now = b.now(), time = clock.at(now, now).time;
    return [{ id: "now", time, day: "", badge: L("Now", "现在"), label: L(`Now, ${time}, ${b.active().length} running`, `现在 ${time}，${b.active().length} 项运行中`) },
      ...b.starts().map(({ minute, at, items }) => {
        const when = at <= now ? { today: true, day: "", time: L("Soon", "即将"), label: until(0) } : clock.at(at, now), n = items.length;
        return { id: String(minute), time: when.time, day: when.today ? "" : when.day, badge: String(n),
          label: L(`${when.label}, ${n} scheduled`, `${when.label}，${n} 项自动化`) };
      })];
  });
  const expanded = signal<number | undefined>(undefined);
  const more = () => (b.slot()?.items.length ?? 0) > 3 && expanded() !== b.slot()?.minute;
  return (
    <Group testID="automation-timeline">
      <TimeRuler stops={stops()} index={b.index()} pick={b.pick} />
      <If when={b.slot()} else={
        <Each of={b.active()} key={(t) => t.id}>{(t) =>
          <Row testID={`running-${t().id}`} lead={<Ring />} title={name(t())} lines={2}
            sub={<Live>{doing(t().activity, b.now()) || t().host || L("Running", "正在运行")}</Live>} trail={since(t().started)}
            go onPress={() => d.open({ name: "task", id: t().id })} />}
        </Each>
      }>{(s) => <>
        <Each of={more() ? s().items.slice(0, 3) : s().items} key={(a) => a.name}>{(a) =>
          <Row testID={`scheduled-${a().name}`} title={automationTitle(a())} lines={2} go onPress={() => d.pick(route(a().name))} />}
        </Each>
        <If when={more()}><Row testID="scheduled-all" title={L(`Show all ${s().items.length}`, `查看全部 ${s().items.length} 项`)} c={colors.muted}
          end={<Icon name="chevron-down" size={16} tint={colors.muted} />} onPress={() => expanded.set(s().minute)} /></If>
      </>}</If>
    </Group>
  );
}
export function AutomationsPage(props: { desk: Desk }) {
  const d = props.desk, b = board(d);
  const events = (off: boolean) => (
    <Each of={b.sources().filter((e) => e.off === off)} key={(e) => e.id}>{(e) =>
      <Row testID={`event-${e().id}`} icon="bubble" iconTint={e().warn ? colors.warn : colors.text} title={L(`Started from ${e().title}`, `${e().title} 来消息时开始`)}
        sub={off ? undefined : [e().state, e().connected ? e().detail : ""].filter(Boolean).join(L(" · ", "，"))} subLines={2} go onPress={() => d.openSettings(e().id)} />}
    </Each>
  );
  return (
    <Screen testID="automations" title={title()} head="huge" heading={b.headline()} sub={b.sub()} actions={<NewButton desk={d} />} root gap={20}>
      <UndoNote desk={d} />
      <Problem desk={d} />
      <If when={d.settings.view()}>
        <Timeline board={b} />
        <Group testID="automations-on" title={onTitle()} trailing={String(b.enabled().length)}>
          <If when={!b.enabled().length}><Para><T c={colors.muted}>{empty()}</T></Para></If>
          <Each of={b.enabled()} key={(a) => a.name}>{(a) => <Due board={b} a={a()} />}</Each>
          {events(false)}
        </Group>
        <If when={b.off().length || b.sources().some((e) => e.off)}><Group testID="automations-off" title={offTitle()}>
          <Each of={b.off()} key={(a) => a.name}>{(a) => <Due board={b} a={a()} />}</Each>
          {events(true)}
        </Group></If>
        <If when={b.own().length}><Group testID="automations-own" title={ownTitle()}><Each of={b.own()} key={(a) => a.name}>{(a) => <Due board={b} a={a()} />}</Each></Group></If>
      </If>
    </Screen>
  );
}
export function AutomationsList(props: { desk: Desk }) {
  const d = props.desk, b = board(d);
  return (
    <ListColumn testID="automations-list" title={title()} big={b.headline()} sub={b.sub()} bar={<NewButton desk={d} />}>
      <UndoNote desk={d} />
      <Problem desk={d} />
      <If when={d.settings.view()}>
        <Timeline board={b} />
        <ListGroup title={L("On a schedule", "到了时间自己做")} testID="automations-on">
          <If when={!b.enabled().length}><Para><T t="subh" c={colors.muted}>{empty()}</T></Para></If>
          <Each of={b.enabled()} key={(a) => a.name}>{(a) => <Due board={b} a={a()} list />}</Each>
          <If when={b.off().length}><View testID="automations-off"><Each of={b.off()} key={(a) => a.name}>{(a) => <Due board={b} a={a()} list />}</Each></View></If>
        </ListGroup>
        <If when={b.sources().length}><ListGroup testID="automation-events" title={L("Started by events", "有事发生时开始")}>
          <Each of={b.sources()} key={(e) => e.id}>{(e) => <ListRow testID={`event-${e().id}`} title={e().title} icon="bubble" trail={e().state} lead={e().warn ? <Icon name="warning" tint={colors.warn} /> : undefined} onPress={() => d.openSettings(e().id)} />}</Each>
        </ListGroup></If>
        <If when={b.own().length}><ListGroup testID="automations-own" title={ownTitle()}><Each of={b.own()} key={(a) => a.name}>{(a) => <Due board={b} a={a()} list />}</Each></ListGroup></If>
      </If>
    </ListColumn>
  );
}
export const NoAutomation = (props: { desk: Desk }) => <Screen title={title()}><Nothing icon="automation" title={props.desk.settings.view() ? L("Choose an automation", "选择一个自动化") : props.desk.settings.error() ? L("Couldn’t load automations", "没能读取自动化") : loading()} /></Screen>;

// ---------------------------------------------------------------- one automation

export function AutomationPage(props: { desk: Desk; id: string }) {
  return <If when={props.id} else={<NewAutomation desk={props.desk} />}><OneAutomation desk={props.desk} id={props.id} /></If>;
}

/** The project whose notes and repositories every run is given; its results show there. */
function ProjectPick(props: { desk: Desk; slug: string; onPick: (slug: string) => void; hideLabel?: boolean }) {
  const projects = () => props.desk.projects.list().filter((p) => p.status !== "archived" || p.slug === props.slug);
  const none = () => L("None", "无");
  return <Dropdown hideLabel={props.hideLabel} testID="automation-project" label={L("Project", "项目")} value={props.slug ? projects().find((p) => p.slug === props.slug)?.name ?? props.slug : none()} selected={props.slug} onPick={props.onPick}
    options={[{ id: "", label: none(), testID: "project-none" }, ...projects().map((p) => ({ id: p.slug, label: p.name, detail: p.goal || undefined, testID: `project-${p.slug}` }))]} />;
}

const NAME_LABEL = () => L("Name", "名称"), PROMPT_LABEL = () => L("What Noob does each time", "每次运行时要做什么");
const editorHeight = () => Math.max(132, Math.floor(windowSize().height / 2));

// A change can be undone from the list or the open automation. The next save retires the offer.
type Undo = { id: string; text: string; created?: Written; first?: number };
const undo = signal<Undo | null>(null);
keepsWriting(() => undo.set(null));
const offer = (d: Desk, change: Undo) => {
  d.settings.toast.dismiss();
  undo.set(change);
  setTimeout(() => { if (undo() === change) undo.set(null); }, 5000);
};
function UndoNote(props: { desk: Desk; id?: string }) {
  const d = props.desk;
  const here = () => {
    const top = d.top();
    return top.name === "automation" ? props.id === top.id : top.name === "automations" && !props.id;
  };
  const takeBack = async () => {
    const change = undo();
    if (!change) return;
    undo.set(null);
    await d.settings.save(patches.routine(change.id, { removed: !!change.created }));
    if (d.settings.error()) return;
    if (change.created) {
      drafts.update((all) => ({ ...all, "": change.created! }));
      if (here()) { if (props.id) d.back(); d.open(route("")); }
    } else if (here() && props.id !== change.id) d.pick(route(change.id));
  };
  return <If when={here() ? undo() : null}>{(u) => <Note testID="automation-undo" text={u().text} action={{ label: L("Undo", "撤回"), onPress: () => void takeBack() }} />}</If>;
}

function NewAutomation(props: { desk: Desk; close?: () => void }) {
  const d = props.desk, save = useSettings(d), c = useClock(d);
  const draft = { desc: written("", "desc"), prompt: written("", "prompt"), plan: written("", "plan"), project: written("", "project") }, busy = signal(false);
  const desc = () => draft.desc() ?? "", prompt = () => draft.prompt() ?? "", plan = () => draft.plan() ?? planOf("daily 09:00"), project = () => draft.project() ?? "";
  const name = () => desc().trim() || [...prompt().trim().split(/\n|(?<=[。！？])|(?<=[.!?])\s/)[0]].slice(0, 80).join("");
  const ready = () => !!d.settings.view() && !d.settings.saving() && !!prompt().trim() && !!everyOf(plan()) && !busy();
  const first = computed(() => d.settings.view()?.effective.tz ? c.clock().following(everyOf(plan()), c.now()) : undefined);
  const when = () => {
    const ms = first();
    return ms ? c.clock().at(ms, c.now()).label : "";
  };
  const sub = () => [when() ? L(`First run ${when()}`, `第一次：${when()}`) : "", d.wide() && first() ? until(first()! - c.now()) : "", zoneNote(c.clock()) || (!d.settings.view()?.effective.tz ? byPrimary() : ""),
    project() ? L(`Results go to ${projectName(d, project())}`, `结果出现在「${projectName(d, project())}」里`) : ""].filter(Boolean).join(" · ");
  const close = props.close ?? d.back;
  const here = () => { const r = d.top(); return !!props.close || (r.name === "automation" && r.id === ""); };
  const create = async () => {
    if (!ready()) return;
    c.now.set(Date.now());
    // A removed automation's settings stay under its own name. Projects use these names for their permissions, too.
    const view = d.settings.view()!, set = view.current as { routines?: object; clis?: { areas?: object }; autonomy?: { areas?: object } };
    const names = new Set([...view.effective.routines.map((a) => a.name), ...d.projects.list().map((p) => p.slug), ...[set.routines, set.clis?.areas, set.autonomy?.areas].flatMap((t) => Object.keys(t ?? {}))]);
    const id = automationName(name(), (n) => names.has(n)), created = drafts()[""];
    const slot = first();
    const text = when() ? L(`Created · ${when()}`, `已新建，${when()} 开始`) : L("Automation created", "已新建自动化");
    busy.set(true);
    const saved = await save(patches.routine(id, { desc: name(), prompt: prompt().trim(), every: everyOf(plan()), enabled: true, ...(project() ? { project: project() } : {}) }));
    busy.set(false);
    if (!saved) return;
    if (drafts()[""] === created) drop("");
    offer(d, { id, created, text, first: slot });
    if (here()) { close(); d.pick(route(id)); }
  };
  const cancel = async () => {
    if (busy() || ((desc().trim() || prompt().trim()) && !(await giveUp()))) return;
    drop("");
    if (here()) close();
  };
  const submit = () => <Button testID="automation-create" variant="primary" label={L("Create", "新建")} disabled={!ready()} loading={busy()} onPress={() => void create()} />;
  const hint = () => L("What to check, what to do and when to ask you.", "像在对话里交代一样写：看什么、做什么、什么情况要来问你。");
  const placeholder = () => L("Leave blank to use the instructions", "不填就由 Noob 起");
  const projectField = () => <ProjectPick hideLabel desk={d} slug={project()} onPick={draft.project.set} />;
  return (
    <Panel testID="automation-new" title={newTitle()} open={here()} fields tall width={640} gap={18} onClose={() => { if (!busy() && here()) close(); }}
      action={<If when={!d.wide()}>{submit()}</If>}
      foot={d.wide() ? <H gap={8}>
        <T t="subh" c={colors.muted} style={{ flex: 1 }}>{L("Noob will tell you when there’s news.", "有值得知道的结果会告诉你")}</T>
        <Button testID="automation-discard" label={L("Cancel", "取消")} disabled={busy()} onPress={() => void cancel()} />
        {submit()}
      </H> : undefined}>
      <Problem desk={d} />
      <If when={!d.wide()}>
        <Group>
          <V gap={8} style={{ paddingHorizontal: 16, paddingVertical: 14 }}>
            <T t="subh" w={600} c={colors.muted}>{PROMPT_LABEL()}</T>
            <Input testID="automation-prompt" accessibilityLabel={PROMPT_LABEL()} autoComplete="off" multiline disabled={busy()} value={prompt()} placeholder={hint()} class="placeholder:text-faint"
              onChange={({ value }) => draft.prompt.set(value)} style={{ color: colors.text, fontSize: 20, fontWeight: "500", lineHeight: 30, minHeight: 120 }} />
          </V>
        </Group>
      </If>
      <V gap={4}>
        <T testID="schedule-reads" t="large" num header lines={3}>{d.wide() && name() && everyOf(plan()) ? L(`${reads(plan())} · ${name()}`, `${everyLabel(everyOf(plan()))}，Noob 自己做：${name()}`) : reads(plan())}</T>
        <T testID="schedule-first" t={dense() ? "body" : "subh"} num c={colors.muted}>{sub()}</T>
      </V>
      <Schedule plan={plan()} onChange={draft.plan.set} creating />
      <If when={d.wide()} else={
        <Group>
          <H gap={12} style={{ paddingHorizontal: 16, minHeight: 50 }}>
            <T t="row">{NAME_LABEL()}</T>
            <Input testID="automation-desc" accessibilityLabel={NAME_LABEL()} autoComplete="off" maxLength={80} value={desc()} onChange={({ value }) => draft.desc.set(value)} placeholder={placeholder()}
              class="placeholder:text-faint" focusStyle={fieldFocus()} style={{ flex: 1, minWidth: 0, minHeight: 44, textAlign: "right", fontSize: 15, color: colors.text }} />
          </H>
          <Row title={L("Project", "项目")} end={<View style={{ maxWidth: "68%" }}>{projectField()}</View>} />
        </Group>
      }>
        <TextArea testID="automation-prompt" label={PROMPT_LABEL()} minHeight={82} maxHeight={editorHeight()} value={prompt()} onChange={draft.prompt.set} disabled={busy()} placeholder={hint()} />
        <H gap={14} style={{ alignItems: "flex-end" }}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Field testID="automation-desc" label={NAME_LABEL()} placeholder={placeholder()} value={desc()} onChange={draft.desc.set} maxLength={80} />
          </View>
          <V gap={6} style={{ maxWidth: "45%", minWidth: 100 }}><FieldLabel label={L("Project", "项目")} />{projectField()}</V>
        </H>
      </If>
      <If when={!d.wide()}><Button testID="automation-discard" variant="ghost" label={L("Discard draft", "放弃草稿")} onPress={() => void cancel()} disabled={busy()} /></If>
    </Panel>
  );
}

function OneAutomation(props: { desk: Desk; id: string }) {
  const d = props.desk, id = props.id, c = useClock(d);
  const save = useSettings(d), checking = signal(false), busy = () => checking() || !!d.settings.saving();
  follow(d, c.now);
  const a = () => routines(d).find((x) => x.name === id);
  const works = (x: Automation) => x.task !== false;
  const current = () => running(d, id)[0];
  const first = undo()?.id === id ? undo() : null;
  const slot = () => {
    const x = a();
    if (!x?.enabled || !c.clock().known) return;
    if (c.next(x)) return c.next(x);
    // The primary may not have reported the first slot of a new schedule yet.
    if (!x.last && first?.created && everyOf(first.created.plan ?? planOf("daily 09:00")) === x.every) return first.first;
  };
  const upcoming = () => {
    const ms = slot();
    if (!ms) {
      const p = planOf(a()?.every ?? ""), unit = UNITS().find((u) => u[0] === p.unit)![1];
      if (!a()?.enabled) return L("None", "没有");
      if (d.hub.status()?.hub?.online === false) return L("When the primary is back", "等主控机上线");
      // Another machine starts it, and the primary does not hear when.
      return p.kind === "every" && a()?.next ? L(`Within ${p.n} ${p.n === 1 ? unit.slice(0, -1) : unit}`, `${p.n} ${unit}内`) : L("Not set yet", "暂未确定");
    }
    return ms <= c.now() ? until(0) : c.clock().at(ms, c.now()).label;
  };

  const desc = written(id, "desc"), prompt = written(id, "prompt"), plan = written(id, "plan"), from = written(id, "from");
  const editRequested = signal(false), timing = signal(false);
  const editing = () => editRequested() || prompt() !== undefined || desc() !== undefined;
  // A tall native editor can leave newly exposed lines blank as the page scrolls.
  // Read long instructions as selectable text. Keep short fields and unsaved drafts directly editable.
  const reading = computed(() => {
    const text = a()?.prompt;
    return text !== undefined && !editing() && (!d.wide() || longInstructions(text));
  });
  const planNow = () => plan() ?? planOf(a()?.every ?? "");
  const planned = () => !!plan() && everyOf(plan()!) !== everyOf(planOf(a()?.every ?? ""));
  const content = () => {
    const said = prompt()?.trim(), called = desc()?.trim();
    return { ...(said === undefined || said === a()?.prompt?.trim() ? {} : { prompt: said }),
      ...(a()?.builtin || called === undefined || called === named(a()).trim() ? {} : { desc: called }) };
  };
  const edited = () => Object.keys(content()).length > 0;
  const texts = () => ({ prompt: a()?.prompt?.trim() ?? "", desc: named(a()).trim() });
  const type = (field: typeof desc) => (v: string) => { if (!from()) from.set(texts()); field.set(v); };
  /** What saving would replace that was not there when writing began. */
  const others = () => (Object.keys(content()) as ("prompt" | "desc")[]).filter((k) => from() && texts()[k] !== from()![k]).map((k) => texts()[k]).join("\n\n");
  const savePlan = async () => {
    const p = plan();
    if (busy() || !p || !planned() || !everyOf(p)) return;
    if (await save(patches.routine(id, { every: everyOf(p) })) && plan() === p) { plan.set(undefined); timing.set(false); }
  };
  const saveText = async () => {
    if (busy() || !edited() || !(prompt() ?? a()?.prompt)?.trim()) return;
    // another device may have changed it since this one last read it
    const seen = others();
    checking.set(true);
    await d.settings.load();
    checking.set(false);
    if (d.settings.error() || !a() || others() !== seen) return;
    if (!edited()) return discardText();
    const said = prompt(), called = desc();
    if (!(await save(patches.routine(id, content())))) return;
    if (prompt() === said) prompt.set(undefined);
    if (desc() === called) desc.set(undefined);
    from.set(edited() ? texts() : undefined);
    if (!edited()) editRequested.set(false);
  };
  const discardText = () => { prompt.set(undefined); desc.set(undefined); from.set(undefined); editRequested.set(false); };
  const discardPlan = () => { plan.set(undefined); timing.set(false); };
  const draft = (schedule: boolean) => {
    const what = schedule ? "schedule" : "content";
    const valid = () => schedule ? planned() && !!everyOf(planNow()) : edited() && !!(prompt() ?? a()?.prompt)?.trim();
    return (
      <H gap={8} style={{ justifyContent: "flex-end" }}>
        <Button testID={`discard-${what}`} variant="ghost" label={L("Discard", "放弃")} disabled={busy()} onPress={schedule ? discardPlan : discardText} />
        <Button testID={`save-${what}`} label={L("Save", "保存")} disabled={!valid() || busy()} onPress={() => void (schedule ? savePlan() : saveText())} />
      </H>
    );
  };
  const removable = () => a()?.custom && !a()?.builtin;
  const edits = () => (d.settings.view()?.current as { routines?: Record<string, Partial<Automation> | null> } | undefined)?.routines?.[id];
  const changed = () => !!a() && !a()?.custom && Object.keys(edits() ?? {}).some((k) => k !== "enabled" && k !== "cli");
  const asIs = () => JSON.stringify([a()?.desc, a()?.prompt, a()?.every, a()?.project]);
  /** What it said when it was reset: only the primary knows the original, so this stays on screen until it reports. */
  const left = signal("");
  const reset = async () => {
    const r = await showAlert({
      title: L("Go back to the original?", "恢复成原来的样子？"), description: L("Your changes to its text, time and project are dropped.", "你对内容、时间和项目的改动都会丢掉。"),
      actions: [{ id: "cancel", label: L("Cancel", "取消"), role: "cancel" }, { id: "reset", label: L("Go back", "恢复"), role: "destructive" }],
    });
    if (r.action !== "reset" || !changed() || busy()) return;
    const enabled = a()?.enabled !== false, cli = edits()?.cli, was = asIs();
    // Restore the switch and any released CLI pin too. A content reset must not silently undo the runner order.
    if (!await save({ routines: { [id]: null } })) return;
    left.set(was);
    drop(id);
    while (!await save(patches.routine(id, { enabled, ...(cli ? { cli } : {}) }))) {
      const again = await showAlert({
        title: L("The switch was not saved", "开关没有保存"),
        description: enabled ? L("The original is back. It was on, but until this is saved it may stay off.", "已恢复原来的内容。它本来是开着的，保存之前可能不会运行。") : L("The original is back. It was off, but until this is saved it may run by itself.", "已恢复原来的内容。它本来是关着的，保存之前可能会自己运行。"),
        actions: [{ id: "leave", label: L("Not now", "先不管"), role: "cancel" }, { id: "again", label: L("Try again", "重试") }],
      });
      if (again.action !== "again") return;
    }
  };
  const remove = async () => {
    if (!removable() || busy()) return;
    const name = automationTitle(a()!);
    const r = await showAlert({
      title: L(`Delete “${name}”?`, `删除「${name}」？`), description: L("It will not run again. What its runs did and their records stay.", "它不会再运行。以前运行的结果和记录都还在。"),
      actions: [{ id: "cancel", label: L("Cancel", "取消"), role: "cancel" }, { id: "delete", label: L("Delete", "删除"), role: "destructive" }],
    });
    if (r.action !== "delete" || !removable() || busy()) return;
    if (!await save(patches.routine(id, { removed: true }))) return;
    drop(id);
    offer(d, { id, text: L(`Deleted “${name}”`, `已删除「${name}」`) });
    const top = d.top();
    if (top.name === "automation" && top.id === id) d.openPlace("automations");
  };

  /** What applies when it is not what the pickers show: a project's own choice, or one in the primary's files. */
  const inherited = (x: Automation) => {
    const e = d.settings.view()!.effective;
    return [!x.clis_own && x.clis?.length && cliKey(x.clis) !== cliKey(e.clis ?? x.clis) ? cliLabel(x.clis) : "", !x.autonomy_own && x.autonomy && x.autonomy !== e.autonomy ? autonomyLabel(x.autonomy) : ""].filter(Boolean).join(L(", ", "、"));
  };
  const rules = (x: Automation) => [
    x.readonly ? L("It only looks and reports. It changes no code, pull request, issue or setting; it asks before anything else.", "它只看和汇报，不改代码、PR、issue 和设置，想改什么会先来问你。") : "",
    inherited(x) ? L(`Its project or the primary’s files set: ${inherited(x)}.`, `按项目或主控机上的设置，实际用：${inherited(x)}。`) : "",
    // as the primary decides it (src/autonomy.ts needsApproval): its own level, else its project's, else that of all work
    (x.autonomy_own ?? (x.project ? areaAutonomy(d.settings.view()!, x.project) : null) ?? d.settings.view()!.effective.autonomy) === "onboarding" && !neverWaits(x) ? L("While it is onboarding, each scheduled run waits for your approval. “Run now” does not.", "还在学习期：按时间开始的每次运行要你先批准，「现在运行」不用。") : "",
  ].filter(Boolean).join(L(" ", ""));
  const noPrompt = (x: Automation) => x.task === undefined ? L("Update Noob on the primary to see and change the instructions.", "更新主控机上的 Noob 后就能查看和修改内容。")
    : x.each ? L("Each machine reads what you wrote to Claude Code and Codex, removes the keys and passwords it recognises and summarises your preferences locally. Machines where you declined skip this. What you wrote to Antigravity is read only where you allowed that separately.", "每台机器读你在那里写给 Claude Code 和 Codex 的话，去掉认得出的密钥和密码，在本机把偏好总结进知识库。安装时你没同意的机器不读这些对话。写给 Antigravity 的话要你在那台机器上另外同意才读。")
      + (d.wide() ? L(" To change it, run “noob edit config.local.toml” there and set history (Claude Code and Codex) or antigravity under [learn].", "想改的话，在那台机器上运行「noob edit config.local.toml」，改 [learn] 下的 history（Claude Code 和 Codex）或 antigravity。") : "")
    : works(x) ? L("The primary supplies the instructions.", "运行内容由主控机提供。") : L("A program does this. There are no instructions to edit.", "由程序完成，这里没有要写的内容。");
  const scheduleTitle = () => L("Schedule", "时间");
  const scheduleEditor = () => <Schedule plan={planNow()} onChange={plan.set} zone={zoneNote(c.clock())} />;
  const discardLabel = () => L("Delete automation", "删除自动化");
  const ask = () => L("Hand over a job", "交代一件事");
  const resetLabel = () => L("Go back to the original", "恢复原来的");
  const machine = (x: Automation) => x.each ? L("Every machine, on schedule only", "每台机器，只按时间运行") : x.requires ? needsLabel(x.requires) : L("Any available machine", "空闲的执行节点");
  // Its runs are listed below. A look that found no change leaves none.
  const sub = (x: Automation) => [whenOf(x), x.enabled ? "" : offTitle(), x.on_change || !works(x) ? lastOf(x) : "", zoneNote(c.clock())].filter(Boolean).join(" · ");
  const upcomingCard = (x: () => Automation) => (
    <V gap={dense() ? 16 : 10} style={{ padding: d.wide() ? 0 : 12 }}>
      <H gap={12} style={{ paddingHorizontal: d.wide() ? 0 : 4, alignItems: dense() ? "flex-end" : "center", flexWrap: "wrap" }}>
        <V style={{ flex: 1, minWidth: dense() ? 190 : 150 }}>
          <T t="subh" c={colors.muted}>{L("Next run", d.wide() ? "下一次运行" : "下次")}</T>
          <T t="large" testID="automation-next" num style={dense() ? { fontSize: 40, lineHeight: 50, letterSpacing: -1 } : undefined}>{upcoming()}</T>
          <If when={d.wide() && slot() && slot()! > c.now()}><T t="body" c={colors.muted} num>{until(slot()! - c.now())}</T></If>
        </V>
        <If when={!d.wide() || !d.selected(route(id))}><OnOff detail a={x()} save={save} /></If>
        <If when={d.wide()}><RunButton desk={d} a={x()} /></If>
      </H>
      <If when={c.clock().known && skipsDays(planOf(x().every))}><Days clock={c.clock()} every={x().every} next={slot()} now={c.now()} running={!!current()} /></If>
      <If when={!d.wide()}>
        <If when={current()}>{(t) =>
          <View testID="running-step" role="button" accessibilityLabel={`${L("Running", "正在运行")} · ${doing(t().activity)}`} onPress={() => d.open({ name: "task", id: t().id })} activeStyle={{ opacity: 0.75 }} focusStyle={focusRing(-2)}
            style={{ flexDirection: "row", paddingHorizontal: 14, alignItems: "center", minHeight: 52, gap: 10, borderRadius: 18, ...well() }}>
            <Ring size={18} /><T t="head">{L("Running", "正在运行")}</T><V style={{ flex: 1 }}><Live t="foot">{doing(t().activity) || t().host || ""}</Live></V>
            <T t="subh" c={colors.muted} num>{since(t().started)}</T><Icon name="chevron" size={16} tint={colors.muted} />
          </View>}
        </If>
        <RunButton desk={d} a={x()} />
      </If>
      <RunMessage desk={d} id={id} />
    </V>
  );
  const limits = (x: () => Automation) => (
    <Group testID="limits" title={d.wide() ? L("Project and permissions", "项目和权限") : L("How it runs", "怎么运行")} foot={works(x()) ? rules(x()) : undefined}>
      <If when={!d.wide()}>
        <Row testID="schedule" icon="clock" title={scheduleTitle()} sub={planned() ? L(`Not saved yet: ${reads(planNow())}`, `还没保存：${reads(planNow())}`) : undefined} end={<H gap={4} style={{ maxWidth: "68%" }}><T t="subh" num c={colors.muted} lines={2}>{everyLabel(x().every)}</T><Icon name="updown" size={16} tint={colors.muted} /></H>} onPress={() => timing.set(true)} />
      </If>
      <If when={works(x())}>
        <Options desk={d} a={x()} save={save} />
        <If when={x().task !== undefined}><Row title={L("Machine", "执行节点")} icon={d.wide() ? undefined : "machine"} end={<T t="subh" c={colors.muted} lines={3} style={{ maxWidth: "65%" }}>{machine(x())}</T>} /></If>
      </If>
    </Group>
  );
  return (
    <>
      <Screen testID="automation" head="huge" title={a() ? automationTitle(a()!) : title()} sub={a() ? sub(a()!) : undefined} gap={d.wide() ? 24 : 20}
        actions={<If when={d.wide()} else={<If when={removable() || changed()}>
          <Menu margin={8} align="end" popupStyle={menuBox()} popupStartingStyle={menuEnter()} trigger={
            <View role="button" testID="automation-more" accessibilityLabel={L("More", "更多")} activeStyle={{ opacity: 0.7 }} focusStyle={focusRing()}
              style={{ width: 44, height: 44, borderRadius: 22, justifyContent: "center", alignItems: "center", ...float() }}><Icon name="more" size={21} tint={colors.text} /></View>
          }>
            <MenuPanel>
              <If when={changed()}><MenuRow testID="reset" icon="refresh" label={resetLabel()} disabled={busy()} onSelect={() => void reset()} /></If>
              <If when={removable()}><MenuRow testID="remove" icon="trash" label={discardLabel()} disabled={busy()} onSelect={() => void remove()} /></If>
            </MenuPanel>
          </Menu>
        </If>}>
          <BarButton icon="compose" label={ask()} text={ask()} primary onPress={() => d.ask()} />
        </If>}>
        <If when={!a() || !(edited() || (planned() && (d.wide() || timing())))}><Problem desk={d} /></If>
        <If when={a()} else={<If when={!d.settings.error()}><Nothing title={!d.settings.view() || busy() ? loading() : undo()?.id === id ? L("Automation deleted", "已删除自动化") : L("There is no such automation. It may have been deleted.", "没有这个自动化，可能已经删除了。")} /></If>}>
          {(x) => (
            <>
              <If when={d.wide()} else={<Group>{upcomingCard(x)}</Group>}>{upcomingCard(x)}</If>
              <If when={works(x())}><Runs desk={d} id={id} now={c.now()} clock={c.clock()} /></If>
              <If when={d.wide()}>
                <Group testID="schedule" title={scheduleTitle()}>
                  <V gap={10} style={{ padding: 14 }}>
                    {scheduleEditor()}
                    <If when={planned()}><Problem desk={d} /></If>
                    <If when={planned()}><H gap={8} style={{ flexWrap: "wrap" }}><T t="subh" style={{ flex: 1 }}>{reads(planNow())}</T>{draft(true)}</H></If>
                  </V>
                </Group>
              </If>
              <If when={!d.wide()}>{limits(x)}</If>
              <Group testID="content" title={PROMPT_LABEL()} trailing={<If when={reading()}>
                <IconButton testID="edit-content" icon="pencil" label={L("Edit instructions", "编辑运行内容")} onPress={() => editRequested.set(true)} />
              </If>}>
                <If when={left() === asIs()}><Para><T t="subh" c={colors.muted}>{L("Reset. The original shows here once the primary has reported it.", "已恢复。主控机报告后，这里会换成原来的内容。")}</T></Para></If>
                <If when={x().prompt !== undefined} else={<Para><T c={colors.muted}>{noPrompt(x())}</T></Para>}>
                  <If when={!reading()} else={<Para><T testID="instructions" t={dense() ? "body" : "title3"} w={dense() ? 400 : 500} style={dense() ? undefined : { lineHeight: 30 }} select>{x().prompt!}</T></Para>}>
                    <V gap={10} style={{ padding: 14 }}>
                      <TextArea testID="automation-prompt" name={PROMPT_LABEL()} minHeight={dense() ? 42 : 132} maxHeight={d.wide() ? editorHeight() : undefined}
                        autoFocus={dense() && editRequested()} value={prompt() ?? x().prompt!} onChange={type(prompt)} />
                      <If when={!x().builtin}><Field testID="automation-desc" label={NAME_LABEL()} value={desc() ?? named(x())} onChange={type(desc)} maxLength={200} /></If>
                      <If when={others()}><V testID="content-changed" gap={4}>
                        <T t="subh" c={colors.warn}>{L("This was changed elsewhere after you started writing. Saving replaces it with yours. It now says:", "你开始写之后，这里在别处改过。保存会换成你写的。现在是：")}</T>
                        <T t="subh" select>{others()}</T>
                      </V></If>
                      <If when={edited()}><Problem desk={d} /></If>
                      <If when={editing()}>{draft(false)}</If>
                    </V>
                  </If>
                </If>
              </Group>
              <If when={d.wide() && works(x())}>{limits(x)}</If>
              <If when={d.wide() && (removable() || changed())}><H gap={8}>
                <If when={changed()}><Button testID="reset" icon="refresh" label={resetLabel()} disabled={busy()} onPress={() => void reset()} /></If>
                <If when={removable()}><Button testID="remove" icon="trash" label={discardLabel()} disabled={busy()} onPress={() => void remove()} /></If>
              </H></If>
            </>
          )}
        </If>
      </Screen>
      <If when={timing() && !d.wide()}>
        <Panel testID="time-sheet" title={scheduleTitle()} open={timing()} onClose={() => timing.set(false)} fields
          action={<Button testID="save-schedule" variant="primary" label={L("Save", "保存")} disabled={busy() || !planned() || !everyOf(planNow())} onPress={() => void savePlan()} />}>
          <T t="title" num>{reads(planNow())}</T>
          {scheduleEditor()}
          <Problem desk={d} />
          <If when={planned()}><Button testID="discard-schedule" label={L("Discard changes", "放弃改动")} variant="ghost" onPress={discardPlan} /></If>
        </Panel>
      </If>
      <UndoNote desk={d} id={id} />
    </>
  );
}

function Options(props: { desk: Desk; a: Automation; save: Save }) {
  const d = props.desk, id = props.a.name;
  const pin = () => props.a.cli && props.a.cli !== "auto" ? props.a.cli : undefined;
  const runnerView = () => {
    const view = d.settings.view()!, legacy = legacyOrder(props.a, view.effective.models);
    const custom = pin() && !isAgentCli(pin());
    // A legacy list is the fallback below the project. Unrecognised pins can only use the plain runner menu.
    if (!legacy && !custom) return view;
    return { ...view, effective: { ...view.effective, clis: legacy ?? view.effective.clis, models: custom ? undefined : view.effective.models } };
  };
  const saveRunners = (patch: Record<string, unknown>) => {
    // Changing a model alone keeps the pin. Replacing or resetting the order releases it in the very same save.
    const replace = pin() && (patch as ModelPatch).clis?.areas?.[id] !== undefined;
    return props.save(replace ? { ...patch, ...patches.routine(id, { cli: "auto" }) } : patch);
  };
  return (
    <>
      <Row title={L("Project", "项目")} icon={d.wide() ? undefined : "project"} end={<View style={{ maxWidth: "62%" }}><ProjectPick hideLabel desk={d} slug={props.a.project ?? ""} onPick={(project) => void props.save(patches.routine(id, { project }))} /></View>} />
      <If when={d.settings.view()?.options.clis.length}><Row title={runnerView().effective.models ? L("Task models", "任务模型") : L("Runners", "运行器")} icon={d.wide() ? undefined : "terminal"}
        end={<View style={{ maxWidth: "65%" }}><RunnerPick hideLabel view={runnerView()} area={id} project={props.a.project} own={pin() ? [pin()!] : props.a.clis_own ?? null} save={saveRunners} /></View>} /></If>
      <If when={d.settings.view()?.options.autonomy.length}><Row title={L("Autonomy", "自主程度")} icon={d.wide() ? undefined : "gauge"}
        end={<View style={{ maxWidth: "62%" }}><AutonomyPick hideLabel view={d.settings.view()!} area={id} own={props.a.autonomy_own ?? null} save={props.save} /></View>} /></If>
    </>
  );
}
