// 自动化: the prompts Noob runs on a schedule or when something changes, and one of them with its runs.
import { cleanup, computed, effect, signal, untracked, View } from "nsh";
import { type Desk, keepsWriting, type Route } from "../desk";
import { areaAutonomy, type Automation, automationOf, automationTitle, autonomyLabel, cliKey, cliLabel, dayKey, dayLabel, everyLabel, needsLabel, patches, type TaskInfo, timeOf } from "../hub";
import { L } from "../i18n";
import { ago, AutonomyPick, Block, clock, Dropdown, Empty, failure, Field, FieldHint, giveUp, Head, Line, Page, Problem as OldProblem, RunnerPick, showAlert, TaskLine, TextArea } from "../parts";
import { BarButton, Button, colors, Dot, dense, focusRing, Group, H, hovered, Icon, ListColumn, ListGroup, ListRow, Live, Nothing, Para, Ring, Row, RowLine, Screen, T, V, Input as TextField, NumberField, size, Switch, TaskMark } from "../ui";

import { canRun, manual, RunButton, RunMessage, running, Runs, step } from "./automation-runs";
import { fleetClock, type FleetClock, clockOf, DAYS, everyOf, KINDS, type Plan, planOf, UNITS } from "./automation-time";
export { clockOf, everyOf, planOf } from "./automation-time";

// ---------------------------------------------------------------- one automation in words

/** What stands in its name field. */
const named = (a?: Automation) => (a?.titles || a?.desc ? automationTitle(a) : "");
const nextOf = (a: Automation) => {
  if (!a.enabled || !a.next) return "";
  const day = dayKey(a.next);
  return Date.parse(a.next) <= Date.now() ? L("Runs any moment", "即将运行")
    : L("Next: ", "下次：") + `${day === dayKey(new Date(Date.now() + 86_400_000).toISOString()) ? L("Tomorrow", "明天") : dayLabel(day)} ${timeOf(a.next)}`;
};
const lastOf = (a: Automation) => a.last ? (a.on_change ? L(`Last looked ${ago(a.last)}`, `上次查看 ${ago(a.last)}`) : L(`Last run ${ago(a.last)}`, `上次运行 ${ago(a.last)}`)) : "";
const whenOf = (a: Automation) => {
  const plan = planOf(a.every);
  if (plan.kind === "other") return L(`Never runs: the schedule “${a.every}” is unknown`, `不会运行：看不懂「${a.every}」这个时间`);
  return everyLabel(everyOf(plan)) + (a.on_change ? L(", only when something changed", "，有变化才运行") : "") + (a.only_if === "discord" ? L(", needs Discord turned on", "，需要开启 Discord") : "");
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
/** Why the primary did not start a run it was asked for: it answers in the chat (src/server.ts `runRoutineNow`). */
const refusal = (text: string, name: string) => [`Automation ${name} was not started: `, `自动化 ${name} 没有启动：`].filter((s) => text.startsWith(s)).map((s) => text.slice(s.length))[0];

// ---------------------------------------------------------------- shared by both pages

/** Reads the settings when the page opens and saves changes. The primary works out what a change means (the next run, an
 *  original text) a moment later, so the page reads them again with its next few reports. True when it was saved. */
function useSettings(d: Desk, refresh = false) {
  let look = 0;
  effect(() => { d.hub.status(); untracked(() => { if (look > 0) { look--; void d.settings.load(); } }); });
  if (refresh || !d.settings.view()) d.settings.load();
  return async (patch: Record<string, unknown>) => {
    await d.settings.save(patch);
    if (d.settings.error()) return false;
    look = 3;
    return true;
  };
}
type Save = ReturnType<typeof useSettings>;

/** What is being written, by automation ("" a new one): leaving the page does not lose it. */
type Written = { desc?: string; prompt?: string; plan?: Plan; project?: string };
const drafts = signal<Record<string, Written>>({});
keepsWriting(() => drafts.set({}));
const drop = (id: string) => drafts.update(({ [id]: _, ...rest }) => rest);
const written = <K extends keyof Written>(id: string, key: K) => Object.assign((): Written[K] => drafts()[id]?.[key], { set: (v: Written[K]) => drafts.update((all) => ({ ...all, [id]: { ...all[id], [key]: v } })) });

// ---------------------------------------------------------------- the list

const route = (id: string): Route => ({ name: "automation", id });
const projectName = (d: Desk, slug?: string) => slug && (d.projects.list().find((p) => p.slug === slug)?.name ?? slug);
const zoneNote = (c: FleetClock) => c.zone ? L(`Times in ${c.zone}`, `按 ${c.zone} 时间`) : "";
const title = () => L("Automations", "自动化");
const newTitle = () => L("New automation", "新建自动化");
const onTitle = () => L("On", "已开启");
const offTitle = () => L("Off", "已关闭");
const ownTitle = () => L("Noob’s own upkeep", "Noob 自己的维护");
const empty = () => L("Nothing runs by itself yet. Describe something you do regularly and Noob can do it on time.", "还没有会自己运行的事。把定期要做的事写下来，Noob 到点就做。");
const loading = () => L("Loading…", "读取中…");
const byTime = (a: Automation, b: Automation) => (next(a) ?? Infinity) - (next(b) ?? Infinity);
const next = (a: Automation) => a.enabled && a.next && Number.isFinite(Date.parse(a.next)) ? Date.parse(a.next) : undefined;
const routines = (d: Desk) => d.settings.view()?.effective.routines ?? [];
const on = (d: Desk) => routines(d).filter((a) => a.enabled && a.task !== false).sort(byTime);
export const firstAutomation = (d: Desk): Route | null => {
  const all = routines(d);
  const first = all.find((x) => running(d, x.name).length) ?? on(d)[0] ?? all.find((x) => x.task !== false) ?? all[0];
  return first ? route(first.name) : null;
};
const until = (ms: number) => {
  const m = Math.ceil(ms / 60_000), h = Math.floor(m / 60), days = Math.floor(h / 24);
  return m <= 0 ? L("Due now", "即将运行") : m < 60 ? L(`In ${m} min`, `${m} 分钟后`) : days
    ? L(`In ${days} d ${h % 24} h`, `${days} 天 ${h % 24} 小时后`) : L(`In ${h} h ${m % 60} min`, `${h} 小时 ${m % 60} 分钟后`);
};

function useClock(d: Desk) {
  const now = signal(Date.now());
  const timer = setInterval(() => now.set(Date.now()), 30_000);
  cleanup(() => clearInterval(timer));
  const tz = computed(() => d.settings.view()?.effective.tz);
  const clock = computed(() => fleetClock(tz()));
  return { now, clock };
}
function board(d: Desk) {
  const save = useSettings(d, true), { now, clock } = useClock(d);
  const enabled = computed(() => on(d));
  const off = () => routines(d).filter((a) => !a.enabled && a.task !== false);
  const own = () => routines(d).filter((a) => a.task === false);
  const active = () => (d.hub.status()?.active ?? []).filter((t) => !!automationOf(t));
  const first = () => enabled().find((a) => next(a));
  const headline = () => {
    if (!d.settings.view()) return d.settings.error() ? title() : loading();
    const a = first();
    if (!a) return enabled().length || !off().length ? title() : L("All off", "都关着");
    const at = next(a)!;
    return at - now() < 3_600_000 ? until(at - now()) : clock().at(at, now()).label;
  };
  const sub = () => {
    const a = first(), at = a && clock().at(next(a)!, now());
    return [a && at ? L(`${automationTitle(a)} at ${at.time}`, `${automationTitle(a)}，${at.time} 开始`) : "", zoneNote(clock())].filter(Boolean).join(" · ");
  };
  const sources = () => {
    const e = d.settings.view()?.effective;
    const state = { off: L("Off", "未开启"), setup: L("Not set up", "还没连好"), connecting: L("Connecting", "连接中"), connected: L("Connected", "已连接"), error: L("Can’t connect", "连不上") };
    return [
      { id: "slack", title: "Slack", status: e?.slack?.state, detail: L("Direct messages and mentions", "有人私信或 @ 你时") },
      { id: "discord", title: "Discord", status: e?.discord?.state, detail: L("Questions in watched channels", "关注的频道里有人提问时") },
    ].flatMap(({ status, ...x }) => status ? [{ ...x, state: state[status], connected: status === "connected", warn: status === "error" }] : []);
  };
  return { d, now, clock, save, enabled, off, own, first, active, headline, sub, sources };
}
type Board = ReturnType<typeof board>;
const NewButton = (props: { desk: Desk }) => <BarButton testID="new-automation" label={newTitle()} icon="plus" onPress={() => props.desk.open(route(""))} />;
const OnOff = (props: { a: Automation; save: Save; detail?: boolean }) => (
  <Switch testID={`${props.detail ? "detail-" : ""}switch-${props.a.name}`} label={L(`Run “${automationTitle(props.a)}”`, `运行「${automationTitle(props.a)}」`)}
    checked={props.a.enabled} onChange={(enabled) => { if (enabled !== props.a.enabled) void props.save(patches.routine(props.a.name, { enabled })); }} />
);

function Problem(props: { desk: Desk }) {
  return <If when={props.desk.settings.error()}><H gap={8}><T testID="problem" c={colors.warn} style={{ flex: 1 }}>{props.desk.settings.error()}</T>
    <If when={!props.desk.settings.view()}><Button label={L("Try again", "重试")} onPress={props.desk.settings.load} /></If></H></If>;
}

function Due(props: { board: Board; a: Automation; list?: boolean }) {
  const b = props.board, d = b.d, a = () => props.a, id = a().name, r = route(id);
  const plan = computed(() => planOf(a().every));
  const when = () => next(a()) ? b.clock().at(next(a())!, b.now()) : undefined;
  const time = () => when()?.time ?? (["every", "other"].includes(plan().kind) ? "—" : plan().time);
  const day = () => when()?.day ?? (!a().enabled ? offTitle() : "");
  const live = () => running(d, id)[0];
  const words = () => [whenOf(a()).replace(` ${time()}`, ""), projectName(d, a().project), !when() ? lastOf(a()) : ""].filter(Boolean).join(" · ");
  const controls = () => <H gap={6}><RunButton desk={d} a={a()} small /><OnOff a={a()} save={b.save} /></H>;
  const label = () => [automationTitle(a()), whenOf(a()), when()?.label, !a().enabled ? offTitle() : ""].filter(Boolean).join(" · ");
  const bad = () => a().enabled && plan().kind === "other";
  return (
    <>
      <If when={props.list} else={
        <H gap={6} style={{ paddingRight: 14, minHeight: 64 }}>
          <RowLine />
          <View testID={`automation-${id}`} role="button" accessibilityLabel={label()} onPress={() => d.pick(r)} hoverStyle={hovered()} activeStyle={{ backgroundColor: colors.press }} focusStyle={focusRing(-2)}
            style={{ flex: 1, minWidth: 0, paddingLeft: 16, paddingVertical: 9, gap: 12, minHeight: 64, flexDirection: "row", alignItems: "center" }}>
            <V style={{ width: 52 }}>
              <T t="head" num w={a().enabled ? 700 : 500} c={a().enabled ? colors.text : colors.muted}>{time()}</T>
              <If when={day()}><T t="foot" c={colors.muted}>{day()}</T></If>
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
          sub={<V><T t="subh" c={bad() ? colors.warn : colors.muted} num lines={2}>{[when()?.label ?? day(), when() ? whenOf(a()).replace(` ${when()!.time}`, "") : whenOf(a())].filter(Boolean).join(" · ")}</T>
            <If when={live()}>{(task) => <H gap={5}><Ring size={13} /><Live mono={!!task().activity?.command}>{step(task()) || L("Running", "正在运行")}</Live></H>}</If>
            <RunMessage desk={d} id={id} /></V>} end={controls()} />
      </If>
    </>
  );
}

/** On the phone the clock marks now, with work in progress to its left and the next start on its right. */
function Timeline(props: { board: Board }) {
  const b = props.board, d = b.d, current = () => b.active()[0], nextOne = () => b.first();
  const name = (t: TaskInfo) => {
    const a = routines(d).find((r) => r.name === automationOf(t));
    return a ? automationTitle(a) : t.title;
  };
  const time = (ms: number) => b.clock().at(ms, b.now()).time;
  const marks = () => {
    const mm = Number(time(b.now()).slice(-2));
    return Array.from({ length: 3 }, (_, i) => {
      const minutes = 60 * (i + 1) - mm + (mm > 26 ? 60 : 0);
      return { label: time(b.now() + minutes * 60_000), left: 32 + minutes * 0.38 };
    }).filter((t) => t.left <= 94);
  };
  return (
    <Group testID="automation-timeline">
      <View style={{ height: 118, paddingHorizontal: 14 }}>
        <H style={{ height: 76, paddingTop: 12 }}>
          <View style={{ width: "31%", paddingRight: 8 }}>
            <If when={current()}>{(t) =>
              <View role="button" testID={`running-${t().id}`} accessibilityLabel={`${name(t())} · ${step(t())}`} onPress={() => d.open({ name: "task", id: t().id })}
                activeStyle={{ opacity: 0.7 }} focusStyle={focusRing()} style={{ minHeight: 44, justifyContent: "center", gap: 2 }}>
                <H gap={4}><T t="foot" w={500} lines={1} style={{ flex: 1 }}>{name(t())}</T><Ring size={15} /></H>
                <If when={step(t())}><Live mono={!!t().activity?.command} t="cap">{step(t())}</Live></If>
              </View>}
            </If>
          </View>
          <View style={{ flex: 1, paddingLeft: 16, alignItems: "flex-start" }}>
            <If when={nextOne()} else={<T t="subh" c={colors.muted}>{L("No next run yet", "暂无下次运行时间")}</T>}>
              {(a) => <NextStart desk={d} a={a()} />}
            </If>
          </View>
        </H>
        <H style={{ height: 14, justifyContent: "space-between", alignItems: "flex-start" }}>
          <Each of={Array.from({ length: 25 }, (_, i) => i)} key={(i) => i}>{(i) => <View style={{ width: 1.5, borderRadius: 1, height: i() % 6 ? 8 : 14, backgroundColor: colors.faint, opacity: i() % 6 ? 0.35 : 0.7 }} />}</Each>
        </H>
        <View style={{ position: "absolute", left: "32%", top: 8, alignItems: "center", width: 52, marginLeft: -26, pointerEvents: "none" }}>
          <Dot c={colors.text} size={10} /><View style={{ width: 2, height: 74, backgroundColor: colors.text }} /><T t="cap" w={700} num>{time(b.now())}</T>
        </View>
        <Each of={marks()} key={(m) => m.label}>{(m) => <View style={{ position: "absolute", left: `${m().left}%`, marginLeft: -22, top: 92, width: 44 }}><T t="cap" align="center" c={colors.muted} num>{m().label}</T></View>}</Each>
      </View>
      <Each of={b.active().slice(1)} key={(t) => t.id}>{(t) => <Row lead={<Ring />} title={name(t())} sub={<Live mono={!!t().activity?.command}>{step(t()) || t().host || L("Running", "正在运行")}</Live>} go onPress={() => d.open({ name: "task", id: t().id })} />}</Each>
    </Group>
  );
}
function NextStart(props: { desk: Desk; a: Automation }) {
  const d = props.desk, a = () => props.a;
  const action = () => manual(d, a().name);
  const play = () => canRun(a()) && !action().unavailable();
  return <Button testID="timeline-next" icon={play() ? action().disabled() ? "clock" : "play" : "clock"} label={automationTitle(a())}
    accessibilityLabel={play() ? `${action().label()} · ${automationTitle(a())}` : automationTitle(a())} disabled={play() && action().disabled()}
    onPress={() => play() ? void action().run() : d.pick(route(a().name))} />;
}
export function AutomationsPage(props: { desk: Desk }) {
  const d = props.desk, b = board(d);
  return (
    <Screen testID="automations" title={title()} head="huge" heading={b.headline()} sub={b.sub()} actions={<NewButton desk={d} />} root gap={20}>
      <Problem desk={d} />
      <If when={d.settings.view()}>
        <If when={b.first() || b.active().length}><Timeline board={b} /></If>
        <Group testID="automations-on" title={onTitle()} trailing={String(b.enabled().length)}>
          <If when={!b.enabled().length}><Para><T c={colors.muted}>{empty()}</T></Para></If>
          <Each of={b.enabled()} key={(a) => a.name}>{(a) => <Due board={b} a={a()} />}</Each>
          <If when={b.sources().length}>
            <View testID="automation-events"><Each of={b.sources()} key={(e) => e.id}>{(e) =>
              <Row testID={`event-${e().id}`} icon="bubble" iconTint={e().warn ? colors.warn : colors.text} title={L("Started by events", "有事发生时开始")}
                sub={[`${e().title} ${e().state}`, e().connected ? e().detail : ""].filter(Boolean).join(L(" · ", "，"))} subLines={2} go onPress={() => d.openSettings(e().id)} />}
            </Each></View>
          </If>
        </Group>
        <If when={b.off().length}><Group testID="automations-off" title={offTitle()}><Each of={b.off()} key={(a) => a.name}>{(a) => <Due board={b} a={a()} />}</Each></Group></If>
        <If when={b.own().length}><Group testID="automations-own" title={ownTitle()}><Each of={b.own()} key={(a) => a.name}>{(a) => <Due board={b} a={a()} />}</Each></Group></If>
      </If>
    </Screen>
  );
}
export function AutomationsList(props: { desk: Desk }) {
  const d = props.desk, b = board(d);
  return (
    <ListColumn testID="automations-list" title={title()} big={b.headline()} sub={b.sub()} bar={<NewButton desk={d} />}>
      <Problem desk={d} />
      <If when={d.settings.view()}>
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

function Schedule(props: { plan: Plan; onChange: (p: Plan) => void; note?: string }) {
  const p = () => props.plan;
  const set = (change: Partial<Plan>) => props.onChange({ ...p(), ...change });
  const name = (list: [string, string][], id: string) => list.find((x) => x[0] === id)?.[1] ?? id;
  const pick = (list: [string, string][], prefix: string) => list.map(([id, label]) => ({ id, label, testID: `${prefix}-${id}` }));
  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
        <Dropdown testID="schedule-kind" label={L("Runs", "运行")} value={p().kind === "other" ? p().raw : name(KINDS(), p().kind)} options={pick(KINDS(), "kind")} selected={p().kind} onPick={(kind) => set({ kind: kind as Plan["kind"] })} />
        <If when={p().kind === "every"}>
          <NumberField testID="schedule-n" accessibilityLabel={L("How many", "间隔多少")} value={p().n} min={1} max={999} onChange={(n) => set({ n: Math.round(n) })} />
          <Dropdown testID="schedule-unit" label={L("Unit", "单位")} value={name(UNITS(), p().unit)} options={pick(UNITS(), "unit")} selected={p().unit} onPick={(unit) => set({ unit: unit as Plan["unit"] })} />
        </If>
        <If when={p().kind === "weekly"}>
          <Dropdown testID="schedule-day" label={L("Day", "哪天")} value={name(DAYS(), p().day)} options={pick(DAYS(), "day")} selected={p().day} onPick={(day) => set({ day })} />
        </If>
        <If when={p().kind !== "every" && p().kind !== "other"}>
          <TextField testID="schedule-time" accessibilityLabel={L("Time", "几点")} placeholder="09:00" value={p().time} onChange={(time) => set({ time })} style={{ width: 84 }} />
        </If>
      </View>
      <FieldHint text={(p().kind === "other" ? L("The primary does not know this schedule, so it will not run. Pick one here.", "主控机看不懂这个时间，所以它不会运行。在这里重新选一个。")
        : !everyOf(p()) ? L("Write the time like 09:00.", "时间请写成 09:00 这样。")
        : p().kind === "every" ? L("Counted from the last run.", "从上次运行算起。")
        : L("By the primary machine’s clock.", "按主控机的时间。")) + (props.note ? L(" ", "") + props.note : "")} />
    </View>
  );
}

/** The project whose notes and repositories every run is given; its results show there. */
function ProjectPick(props: { desk: Desk; slug: string; onPick: (slug: string) => void }) {
  const projects = () => props.desk.projects.list().filter((p) => p.status !== "archived" || p.slug === props.slug);
  const none = () => L("None", "无");
  return <Dropdown testID="automation-project" label={L("Project", "项目")} value={props.slug ? projects().find((p) => p.slug === props.slug)?.name ?? props.slug : none()} selected={props.slug} onPick={props.onPick}
    options={[{ id: "", label: none(), testID: "project-none" }, ...projects().map((p) => ({ id: p.slug, label: p.name, detail: p.goal || undefined, testID: `project-${p.slug}` }))]} />;
}

const NAME_LABEL = () => L("Name", "名称"), PROMPT_LABEL = () => L("What Noob does each time", "每次运行时要做什么");

function NewAutomation(props: { desk: Desk }) {
  const d = props.desk;
  const save = useSettings(d);
  const draft = { desc: written("", "desc"), prompt: written("", "prompt"), plan: written("", "plan"), project: written("", "project") }, busy = signal(false);
  const desc = () => draft.desc() ?? "", prompt = () => draft.prompt() ?? "", plan = () => draft.plan() ?? planOf("daily 09:00"), project = () => draft.project() ?? "";
  const ready = () => !!d.settings.view() && !!desc().trim() && !!prompt().trim() && !!everyOf(plan()) && !busy();
  const create = async () => {
    if (!ready()) return;
    // runners, autonomy and projects share one set of names, and a removed automation's settings stay under its own
    const view = d.settings.view()!, set = view.current as { routines?: object; clis?: { areas?: object }; autonomy?: { areas?: object } };
    const names = new Set([...view.effective.routines.map((a) => a.name), ...d.projects.list().map((p) => p.slug), ...[set.routines, set.clis?.areas, set.autonomy?.areas].flatMap((t) => Object.keys(t ?? {}))]);
    const id = automationName(desc(), (n) => names.has(n));
    busy.set(true);
    const saved = await save(patches.routine(id, { desc: desc().trim(), prompt: prompt().trim(), every: everyOf(plan()), enabled: true, ...(project() ? { project: project() } : {}) }));
    busy.set(false);
    if (saved) { drop(""); d.back(); d.open({ name: "automation", id }); }
  };
  const cancel = async () => {
    if ((desc().trim() || prompt().trim()) && !(await giveUp())) return;
    drop("");
    d.back();
  };
  return (
    <Page testID="automation-new" wide={d.wide()}>
      <Head detail={L("Noob does this by itself at the time you set, and tells you when there is something to know.", "到了设定的时间 Noob 自己去做，有值得知道的结果会告诉你。")} />
      <View style={{ gap: 18 }}>
        <Field testID="automation-desc" label={NAME_LABEL()} placeholder={L("e.g. Check the website for broken links", "例如：检查网站死链")} value={desc()} onChange={draft.desc.set} maxLength={80} />
        <TextArea testID="automation-prompt" label={PROMPT_LABEL()} minHeight={140} value={prompt()} onChange={draft.prompt.set}
          placeholder={L("Write it as you would ask in the chat: what to look at, what to do, and when to ask you.", "像在对话里交代一样写：看什么、做什么、什么情况要来问你。")} />
        <Schedule plan={plan()} onChange={draft.plan.set} />
        <View style={{ gap: 8, alignItems: "flex-start" }}>
          <ProjectPick desk={d} slug={project()} onPick={draft.project.set} />
          <FieldHint text={L("With a project, every run knows its repositories and notes, and results show in it.", "选了项目，每次运行都会带上它的仓库和说明，结果也出现在项目里。")} />
        </View>
        <OldProblem testID="problem" text={d.settings.error()} />
        <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
          <Button testID="automation-discard" variant="ghost" label={L("Cancel", "取消")} disabled={busy()} onPress={() => void cancel()} />
          <Button testID="automation-create" variant="primary" label={L("Create", "新建")} disabled={!ready()} loading={busy()} onPress={() => void create()} />
        </View>
      </View>
    </Page>
  );
}

const FIRST = 5;

function OneAutomation(props: { desk: Desk; id: string }) {
  const d = props.desk, id = props.id;
  const save = useSettings(d);
  const a = () => d.settings.view()?.effective.routines.find((x) => x.name === id);
  const works = (x: Automation) => x.task !== false;

  // the runs: read again when the pushed status shows one of them starting or ending
  const runs = signal<TaskInfo[] | null>(null), total = signal(0), runsError = signal(""), hide = signal(false);
  let turn = 0;
  const load = async (limit = Math.max(FIRST, untracked(runs)?.length ?? 0)) => {
    const mine = ++turn;
    const r = await d.hub.api("GET", `/api/tasks?routine=${encodeURIComponent(id)}&limit=${limit}`);
    if (mine !== turn) return;
    const rows = r.ok && Array.isArray(r.data.tasks) ? (r.data.tasks as TaskInfo[]) : [], ours = rows.filter((t) => automationOf(t) === id);
    // an older server does not know `routine` and answers with every task
    runsError.set(!r.ok ? failure(r) : rows.length && !ours.length ? failure({ status: 404 }) : "");
    if (r.ok) { runs.set(ours); total.set(ours.length ? Number(r.data.total) || ours.length : 0); }
  };
  const live = () => [...(d.hub.status()?.active ?? []), ...(d.hub.status()?.recent ?? [])].filter((t) => automationOf(t) === id);
  const moves = computed(() => live().map((t) => `${t.id}:${t.state}`).join());
  effect(() => { moves(); untracked(() => void load()); });
  const quiet = () => (runs() ?? []).filter((t) => t.quiet).length;

  // "run now": the primary answers with a run in the history, or in the chat with why not
  const asked = signal<{ runs: Set<string>; events: Set<string> } | null>(null), posting = signal(false), refused = signal("");
  const queued = () => live().find((t) => t.state === "active" || t.state === "inbox" || t.state === "nohost");
  const whyNot = () => refused() || (asked() ? d.hub.events().filter((e) => e.kind === "system" && !asked()!.events.has(e.id)).map((e) => refusal(e.text, id)).find(Boolean) ?? "" : "");
  const starting = () => !!asked() && !whyNot() && !(runs() ?? []).some((t) => !asked()!.runs.has(t.id));
  const run = async () => {
    const before = { runs: new Set((runs() ?? []).map((t) => t.id)), events: new Set(d.hub.events().map((e) => e.id)) };
    asked.set(null); refused.set(""); posting.set(true);
    const r = await d.hub.api("POST", "/api/routines/run", { name: id });
    posting.set(false);
    if (r.ok) asked.set(before); else refused.set(failure(r));
  };

  // edits stay a draft until Save; one that failed to save stays too
  const desc = written(id, "desc"), prompt = written(id, "prompt"), plan = written(id, "plan");
  const planNow = () => plan() ?? planOf(a()?.every ?? "");
  const planned = () => !!plan() && everyOf(plan()!) !== everyOf(planOf(a()?.every ?? ""));
  const edited = () => (prompt() !== undefined && prompt() !== a()?.prompt) || (desc() !== undefined && desc() !== named(a()));
  const savePlan = async () => { const p = plan()!; if (await save(patches.routine(id, { every: everyOf(p) })) && plan() === p) plan.set(undefined); };
  const saveText = async () => {
    const said = prompt(), called = desc();
    if (!(await save(patches.routine(id, { ...(said === undefined ? {} : { prompt: said.trim() }), ...(called === undefined || called.trim() === named(a()) ? {} : { desc: called.trim() }) })))) return;
    if (prompt() === said) prompt.set(undefined);
    if (desc() === called) desc.set(undefined);
  };
  const Draft = (p: { what: string; ok: boolean; save: () => unknown; discard: () => void }) => (
    <View style={{ gap: 8 }}>
      <OldProblem testID="problem" text={d.settings.error()} />
      <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
        <Button testID={`discard-${p.what}`} variant="ghost" label={L("Discard", "放弃")} onPress={p.discard} />
        <Button testID={`save-${p.what}`} variant="primary" label={L("Save", "保存")} disabled={!p.ok} onPress={() => void p.save()} />
      </View>
    </View>
  );

  const changed = () => !a()?.custom && Object.keys((d.settings.view()?.current as { routines?: Record<string, object | null> } | undefined)?.routines?.[id] ?? {}).some((k) => k !== "enabled");
  const asIs = () => JSON.stringify([a()?.desc, a()?.prompt, a()?.every, a()?.project]);
  /** What it said when it was reset: only the primary knows the original, so this stays on screen until it reports. */
  const left = signal("");
  const reset = async () => {
    const r = await showAlert({
      title: L("Go back to the original?", "恢复成原来的样子？"), description: L("Your changes to its text, time and project are dropped.", "你对内容、时间和项目的改动都会丢掉。"),
      actions: [{ id: "cancel", label: L("Cancel", "取消"), role: "cancel" }, { id: "reset", label: L("Go back", "恢复"), role: "destructive" }],
    });
    if (r.action !== "reset") return;
    const enabled = a()?.enabled !== false, was = asIs();
    drop(id);
    // null drops everything set here, the switch too: put that back, so nothing starts that was off
    if (await save({ routines: { [id]: null } })) { left.set(was); await save(patches.routine(id, { enabled })); }
  };
  const remove = async () => {
    const r = await showAlert({
      title: L(`Delete “${automationTitle(a()!)}”?`, `删除「${automationTitle(a()!)}」？`), description: L("It will not run again. What its runs did and their records stay.", "它不会再运行。以前运行的结果和记录都还在。"),
      actions: [{ id: "cancel", label: L("Cancel", "取消"), role: "cancel" }, { id: "delete", label: L("Delete", "删除"), role: "destructive" }],
    });
    if (r.action !== "delete") return;
    drop(id);
    void save(patches.routine(id, { removed: true }));
    d.back(); // the list shows it gone, or back again with why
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
  const limits = (x: Automation) => [
    x.each ? L("Every machine runs its own copy, on schedule only.", "每台机器各运行一份，只按时间运行。") : "",
    x.requires ? L(`Runs on: ${needsLabel(x.requires)}.`, `运行它的机器：${needsLabel(x.requires)}。`) : "",
  ].filter(Boolean).join(L(" ", ""));

  return (
    <Page testID="automation" wide={d.wide()}>
      <If when={a()} else={<If when={!d.settings.error()} else={<OldProblem testID="problem" text={d.settings.error()} again={d.settings.load} />}><Empty text={d.settings.view() ? L("There is no such automation. It may have been deleted.", "没有这个自动化，可能已经删除了。") : L("Loading…", "读取中…")} /></If>}>
        {(x) => (
          <>
            <View style={{ gap: 10 }}>
              <Head title={automationTitle(x())} detail={[x().enabled ? "" : L("Off", "已关闭"), whenOf(x()), nextOf(x()), lastOf(x())].filter(Boolean).join(" · ")}
                aside={<>
                  <View style={{ height: size.control, justifyContent: "center" }}><OnOff a={x()} save={save} detail /></View>
                  {/* the primary refuses to run these by hand */}
                  <If when={works(x()) && !x().each && x().prompt}>
                    <Button testID="run-now" variant="primary" icon="play" label={queued() ? (queued()!.state === "active" ? L("Running", "正在运行") : L("Queued", "排队中")) : L("Run now", "现在运行")} loading={posting() || starting()} disabled={!!queued()} onPress={() => void run()} />
                  </If>
                </>} />
              <If when={starting()}><FieldHint text={d.hub.status()?.hub?.online === false ? L("The primary is offline. It starts when the primary is back.", "主控机离线，等它回来就开始。") : L("Asked the primary to start it. The run shows below.", "已经交给主控机，开始后会出现在下面。")} /></If>
              <OldProblem testID="problem" text={whyNot() && L(`Not started: ${whyNot()}`, `没有启动：${whyNot()}`)} />
              <OldProblem testID="problem" text={planned() || edited() ? "" : d.settings.error()} />
            </View>

            <If when={works(x())}>
              <Block testID="runs" title={L("Runs", "运行记录")} count={total() || undefined}
                aside={<If when={quiet()}><Button size="sm" variant="ghost" testID="toggle-quiet" label={hide() ? L(`Show ${quiet()} with nothing to do`, `显示 ${quiet()} 次没事可做的`) : L("Hide runs with nothing to do", "隐藏没事可做的")} onPress={() => hide.set(!hide())} /></If>}>
                <OldProblem testID="problem" text={runsError()} />
                <View>
                  <Each of={(runs() ?? []).filter((t) => !hide() || !t.quiet)} key={(t) => t.id}>
                    {(t) => (
                      // every run carries the automation's name: what came out of it tells them apart
                      <If when={t().quiet} else={<TaskLine task={{ ...t(), title: t().summary || t().title, summary: undefined }} onPress={(task) => d.open({ name: "task", id: task })} />}>
                        <Line dim testID={`quiet-${t().id}`} title={t().summary || L("Nothing to do", "没有要做的事")} end={clock(t().updated ?? "")} mark={<View style={{ opacity: 0.4 }}><TaskMark state={t().state} /></View>} onPress={() => d.open({ name: "task", id: t().id })} />
                      </If>
                    )}
                  </Each>
                  <If when={runs() && !runsError() && !runs()!.length}><Empty text={L("It has not run yet. Each run and what came out of it shows here.", "还没有运行过。以后每次运行和结果都会出现在这里。")} /></If>
                </View>
                <If when={runs() && runs()!.length < Math.min(200, total())}><View style={{ flexDirection: "row" }}><Button testID="more-runs" label={L("Earlier runs", "更早的运行")} onPress={() => void load(Math.min(200, runs()!.length + 20))} /></View></If>
              </Block>
            </If>

            <Block testID="schedule" title={L("Schedule", "运行时间")}>
              <Schedule plan={planNow()} onChange={plan.set} note={limits(x())} />
              <If when={planned()}><Draft what="schedule" ok={!!everyOf(plan()!)} save={savePlan} discard={() => plan.set(undefined)} /></If>
            </Block>

            <Block testID="content" title={L("Instructions", "内容")} aside={<If when={changed()}><Button size="sm" variant="ghost" testID="reset" label={L("Go back to the original", "恢复原来的")} onPress={() => void reset()} /></If>}>
              <If when={left() === asIs()}><FieldHint text={L("Reset. The original shows here once the primary has reported it.", "已恢复。主控机报告后，这里会换成原来的内容。")} /></If>
              <If when={x().prompt !== undefined} else={<Empty text={x().task === undefined ? L("The primary does not say what this one does. Update Noob there to see and change it.", "主控机没有报告它的内容。更新主控机上的 Noob 后就能查看和修改。")
                : works(x()) ? L("Each machine reads what you wrote to Claude Code and Codex there, removes the keys and passwords it recognises, and has the AI on that machine sum up your preferences into the knowledge. A machine where you said no at the install leaves your conversations out. To change that, run “noob edit config.local.toml” there and set history under [learn]. This text cannot be changed here.",
                  "每台机器读你在那里写给 Claude Code 和 Codex 的话，去掉认得出的密钥和密码，让那台机器上的 AI 把你的偏好总结进知识库。安装时你没同意的机器不读这些对话。想改的话，在那台机器上运行「noob edit config.local.toml」，改 [learn] 下的 history。这段内容不能在这里改。") : L("A program does this, no AI runs. There is nothing to write here.", "由程序完成，不用 AI，这里没有要写的内容。")} />}>
                <View style={{ gap: 14 }}>
                  <If when={!x().builtin}><Field testID="automation-desc" label={NAME_LABEL()} value={desc() ?? named(x())} onChange={desc.set} maxLength={200} /></If>
                  <TextArea testID="automation-prompt" label={PROMPT_LABEL()} minHeight={140} value={prompt() ?? x().prompt!} onChange={prompt.set} />
                  <If when={edited()}><Draft what="content" ok={!!(prompt() ?? x().prompt!).trim()} save={saveText} discard={() => { prompt.set(undefined); desc.set(undefined); }} /></If>
                </View>
              </If>
            </Block>

            <If when={works(x())}>
              <Block testID="limits" title={L("Project and permissions", "项目和权限")} hint={rules(x()) || undefined}>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                  <ProjectPick desk={d} slug={x().project ?? ""} onPick={(project) => void save(patches.routine(id, { project }))} />
                  <RunnerPick view={d.settings.view()!} area={id} own={x().clis_own ?? null} save={save} />
                  <AutonomyPick view={d.settings.view()!} area={id} own={x().autonomy_own ?? null} save={save} />
                </View>
              </Block>
            </If>

            <If when={x().custom}><View style={{ flexDirection: "row" }}><Button testID="remove" label={L("Delete automation", "删除自动化")} onPress={() => void remove()} /></View></If>
          </>
        )}
      </If>
    </Page>
  );
}
