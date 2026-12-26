// A manual run can be requested from the timeline, the list or the detail. They share one pending request.
import { computed, effect, signal, untracked, View } from "nsh";
import { type Desk, keepsWriting } from "../desk";
import { activityLine, type Automation, automationOf, automationTitle, cliName, doing, isQueued, type TaskInfo } from "../hub";
import { L } from "../i18n";
import { failure, since, stateText } from "../parts";
import { Button, colors, dense, Group, H, Icon, IconButton, Live, Para, Ring, Row, T, TaskMark } from "../ui";
import type { FleetClock } from "./automation-time";
import { confirmEndTask } from "./task";

const FIRST = 5;
const waiting = (t: TaskInfo) => t.state === "inbox" || t.state === "nohost";
export const canRun = (a: Automation) => a.task !== false && !a.each && !!a.prompt;
export const running = (d: Desk, id: string) => d.hub.status()?.active.filter((t) => automationOf(t) === id) ?? [];
const live = (d: Desk, id: string) => [
  ...running(d, id).map((t) => ({ ...t, state: "active" })),
  ...(d.hub.status()?.recent ?? []).filter((t) => automationOf(t) === id),
];
/** When it was last seen to start: of one that another machine starts the primary knows no more. */
export const lastSeen = (d: Desk, id: string) => live(d, id).map((t) => t.created || t.started || "").sort().at(-1) || undefined;
/** What a run is doing, or for how long it has done nothing: short, because it stands in narrow places and the task's page has the rest. */
export const step = (t: TaskInfo) => activityLine(t.activity)?.quiet ? L(`Quiet for ${since(t.activity!.at)}`, `${since(t.activity!.at)}没有动静`) : doing(t.activity);
/** A result in a row: its links and marks take the room of the words. */
const plain = (text = "") => text.replace(/https?:\/\/github\.com\/[\w.-]+\/[\w.-]+\/(?:issues|pull)\/(\d+)[^\s（）()，。；、]*/g, "#$1").replace(/https?:\/\/(?:www\.)?([\w.-]+)[^\s（）()，。；、]*/g, "$1").replace(/\*\*|`/g, "").trim();
const idle = (t?: TaskInfo) => !!t?.quiet && t.state === "done";
const startedAt = (t: TaskInfo) => Date.parse(t.started || t.created || t.updated || "");
const refusal = (text: string, name: string) => {
  const start = [`Automation ${name} was not started: `, `自动化 ${name} 没有启动：`].find((s) => text.startsWith(s));
  return start && text.slice(start.length, start.length + 300);
};

type Request = { posting?: boolean; queued?: boolean; error?: string; runs: Set<string>; events: Set<string> };
const requests = signal(new Map<string, Request>()), unavailable = signal(false);
keepsWriting(() => { requests.set(new Map()); unavailable.set(false); });
/** This long without a sign of the run, it has come and gone unseen: a status leaves out quiet ones. Counted up so its page reads the runs again. */
const ANSWER = 2 * 60_000, unseen = signal(0);
const forget = (id: string) => requests.update((all) => { const rest = new Map(all); rest.delete(id); return rest; });
export function manual(d: Desk, id: string) {
  const request = () => requests().get(id);
  const queued = () => live(d, id).some(waiting);
  const more = () => !!running(d, id).length;
  const reason = () => {
    const r = request();
    if (!r || r.posting) return "";
    return r.error || d.hub.events().filter((e) => e.kind === "system" && !r.events.has(e.id)).map((e) => refusal(e.text, id)).find(Boolean) || "";
  };
  const pending = () => {
    const r = request();
    return r && !reason() && !live(d, id).some((t) => !r.runs.has(t.id)) ? r : undefined;
  };
  const disabled = () => queued() || !!pending() || unavailable();
  const label = () => queued() || pending()?.queued ? L("Queued", "排队中") : pending() ? L("Starting…", "正在启动…") : more() ? L("Queue another run", "再跑一次") : L("Run now", "现在运行");
  const message = () => {
    const r = pending(), why = reason();
    if (why) return L(`Not started: ${why}`, `没有启动：${why}`);
    if (!r || r.posting) return "";
    if (d.hub.status()?.hub?.online === false) return L("The primary is offline. It starts when the primary is back.", "主控机离线，等它回来就开始。");
    return r.queued ? L("Queued to run when this one finishes.", "正在跑的这次做完就开始。") : L("Asked the primary to start it.", "已经交给主控机。");
  };
  const run = async () => {
    if (disabled()) return;
    const before = { runs: new Set(live(d, id).map((t) => t.id)), events: new Set(d.hub.events().map((e) => e.id)) };
    const posted = { ...before, posting: true };
    requests.update((all) => new Map(all).set(id, posted));
    const r = await d.hub.api("POST", "/api/routines/run", { name: id });
    if (request() !== posted) return;
    if (r.status === 404) { unavailable.set(true); forget(id); return; }
    const error = r.ok ? "" : r.status === 409 && !r.data.error ? L("One run is already queued.", "已经有一次在排队了。") : failure(r);
    const sent = { ...before, queued: r.data.queued === true, error };
    requests.update((all) => new Map(all).set(id, sent));
    const settle = () => {
      if (request() !== sent || reason()) return;
      if (d.hub.offline() || d.hub.status()?.hub?.online === false) { setTimeout(settle, ANSWER); return; }
      forget(id);
      unseen.update((n) => n + 1);
    };
    setTimeout(settle, ANSWER);
  };
  return { label, message, disabled, run, reason, unavailable };
}
export function RunButton(props: { desk: Desk; a: Automation; small?: boolean }) {
  const id = props.a.name, m = manual(props.desk, id);
  // A cancelled or quiet run will disappear from status again. It still answered the request.
  effect(() => {
    const r = requests().get(id);
    if (r && !r.posting && live(props.desk, id).some((t) => !r.runs.has(t.id))) untracked(() => forget(id));
  });
  return (
    <If when={canRun(props.a) && !m.unavailable()}>
      <If when={props.small} else={<Button testID="run-now" icon={m.disabled() ? "clock" : "play"} label={m.label()} disabled={m.disabled()} onPress={() => void m.run()} />}>
        <IconButton testID={`run-${id}`} icon={m.disabled() ? "clock" : "play"} label={`${m.label()} · ${automationTitle(props.a)}`} disabled={m.disabled()} onPress={() => void m.run()} />
      </If>
    </If>
  );
}
export function RunMessage(props: { desk: Desk; id: string }) {
  const m = manual(props.desk, props.id);
  return <If when={m.message()}><T t="subh" testID={m.reason() ? "problem" : "requested"} c={m.reason() ? colors.warn : colors.muted}>{m.message()}</T></If>;
}

function RunRow(props: { desk: Desk; task: TaskInfo; clock: FleetClock; now: number }) {
  const d = props.desk, t = () => props.task;
  const active = () => t().state === "active", cancel = () => waiting(t()) || t().state === "parked";
  const at = () => {
    const stamp = startedAt(t());
    return Number.isFinite(stamp) ? props.clock.at(stamp, props.now).label : "";
  };
  const title = () => {
    const x = t();
    if (x.parent) return x.title;
    if (active()) return L("Running", "正在运行");
    return (!isQueued(x.state) && x.state !== "proposed" && plain(x.summary).slice(0, 300)) || (idle(x) ? L("Nothing to do", "没有要做的事") : stateText(x.state));
  };
  const detail = () => {
    const x = t(), state = stateText(x.state);
    return [x.parent && L("Follow-up", "后续任务"), x.state !== "done" && !active() && title() !== state && state,
      (active() && step(x)) || at(), ...(dense() ? [x.host, x.cli && cliName(x.cli)] : [])].filter(Boolean).join(" · ");
  };
  const busy = signal(false), error = signal(""), unavailable = signal(false);
  const stop = async () => {
    if (busy() || !cancel()) return;
    const id = t().id;
    busy.set(true);
    if (await confirmEndTask(id, false, false) && cancel()) {
      const r = await d.hub.api("POST", "/api/tasks/cancel", { id });
      if (r.ok) { d.settings.toast.show(L("Cancellation requested", "已请求取消")); return; }
      if (r.status === 404) unavailable.set(true); else error.set(failure(r));
    }
    busy.set(false);
  };
  return (
    <>
      <Row testID={idle(t()) ? `quiet-${t().id}` : "task-row"} title={title()} lines={2} c={idle(t()) ? colors.muted : colors.text}
        lead={active() ? <Ring size={dense() ? 17 : 20} /> : <TaskMark state={t().state} label={stateText(t().state)} />}
        sub={active() ? <Live>{detail()}</Live> : detail()} trail={active() ? since(t().started) : undefined}
        beside={<If when={cancel() && !unavailable()}><Button variant="ghost" testID={`cancel-${t().id}`} label={L("Cancel", "取消")} disabled={busy()} onPress={() => void stop()} /></If>}
        onPress={() => d.open({ name: "task", id: t().id })} go />
      <If when={error()}><Para><T c={colors.warn}>{error()}</T></Para></If>
    </>
  );
}

/** Runs in a row that found nothing to do stand as one, until it is opened. */
const fold = (tasks: TaskInfo[], opened: Set<string>) => tasks.reduce<TaskInfo[][]>((out, t) => {
  const folds = (x?: TaskInfo) => idle(x) && !opened.has(x!.id);
  if (folds(t) && folds(out.at(-1)?.[0])) out.at(-1)!.push(t); else out.push([t]);
  return out;
}, []);
function QuietRuns(props: { runs: TaskInfo[]; clock: FleetClock; now: number; open: () => void }) {
  const at = (t: TaskInfo) => props.clock.at(startedAt(t), props.now);
  const span = () => {
    const from = at(props.runs.at(-1)!), to = at(props.runs[0]);
    return `${from.label} – ${from.day === to.day ? to.time : to.label}`;
  };
  return <Row testID="quiet-runs" title={L(`Nothing to do, ${props.runs.length} times`, `${props.runs.length} 次没有要做的事`)} c={colors.muted} sub={span()}
    lead={<TaskMark state="done" label={stateText("done")} />} end={<Icon name="updown" size={16} tint={colors.muted} />} onPress={props.open} />;
}

export function Runs(props: { desk: Desk; id: string; clock: FleetClock; now: number }) {
  const d = props.desk, id = props.id;
  const tasks = signal<TaskInfo[] | null>(null), total = signal(0), error = signal(""), opened = signal(new Set<string>()), missing = signal(false);
  let turn = 0, limit = FIRST;
  const load = async () => {
    const mine = ++turn;
    const r = await d.hub.api("GET", `/api/tasks?routine=${encodeURIComponent(id)}&followups=1&limit=${limit}`);
    if (mine !== turn) return;
    const rows: TaskInfo[] = r.ok && Array.isArray(r.data.tasks) ? r.data.tasks : [];
    // Old servers may ignore the filter. They must never turn another automation's runs into ours.
    const ours = rows.filter((t) => automationOf(t) === id || t.parent);
    missing.set(r.status === 404 || (!!rows.length && !ours.length));
    error.set(!r.ok && r.status !== 404 ? failure(r) : "");
    if (r.ok || missing()) { tasks.set(ours); total.set(ours.length ? Number(r.data.total) || ours.length : 0); }
  };
  const moves = computed(() => live(d, id).map((t) => `${t.id}:${t.state}`).join());
  effect(() => { moves(); unseen(); untracked(() => void load()); });
  const rows = computed(() => {
    const current = live(d, id), seen = new Set((tasks() ?? []).map((t) => t.id));
    // A run waiting on CI can be older than a whole page of results. Status still knows where it is.
    const open = current.filter((t) => !seen.has(t.id) && (t.state === "active" || isQueued(t.state)));
    const byId = new Map(current.map((t) => [t.id, t]));
    return [...open, ...(tasks() ?? []).map((t) => ({ ...t, ...byId.get(t.id) }))];
  });
  // On a phone the run under way stands right above, with what it is doing.
  const above = () => !d.wide() && rows().length > 1 ? running(d, id)[0]?.id : undefined;
  const groups = computed(() => fold(rows().filter((t) => t.id !== above()), opened()));
  return (
    <If when={!missing() || rows().length}>
      <Group testID="runs" title={L("Runs", "运行记录")}>
        <If when={error()}><Para><H gap={8}><T testID="problem" c={colors.warn} style={{ flex: 1 }}>{error()}</T><Button label={L("Try again", "重试")} onPress={() => void load()} /></H></Para></If>
        <Each of={groups()} key={(g) => `${g[0].id}${g.length > 1 ? "+" : ""}`}>{(g) =>
          <If when={g().length > 1} else={<RunRow desk={d} task={g()[0]} clock={props.clock} now={props.now} />}>
            <QuietRuns runs={g()} clock={props.clock} now={props.now} open={() => opened.set(new Set([...opened(), ...g().map((t) => t.id)]))} />
          </If>}</Each>
        <If when={!error() && !rows().length}><Para><T c={colors.muted}>{tasks() ? L("It has not run yet. Each run and its result will show here.", "还没有运行过。以后每次运行和结果都会出现在这里。") : L("Loading…", "读取中…")}</T></Para></If>
        <If when={tasks() && limit < Math.min(200, total())}><Para><View style={{ alignItems: "flex-start" }}><Button testID="more-runs" label={L("Earlier runs", "更早的运行")} onPress={() => { limit = Math.min(200, limit + 20); void load(); }} /></View></Para></If>
      </Group>
    </If>
  );
}
