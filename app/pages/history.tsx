// 全部任务: every task, with live counts per status as filters, debounced search and infinite scroll.
import { cleanup, computed, effect, signal, untracked, View } from "nsh";
import { Menu } from "nsh/base";
import type { Desk, Waiting } from "../desk";
import {
  activityLine, dayKey, dayRangeLabel, groupByDay, needsWords, type TaskInfo, timeOf,
} from "../hub";
import { L } from "../i18n";
import { clock, since, STATE_OF } from "../parts";
import { HISTORY_PAGE } from "../reads";
import { firstLine } from "../rich";
import {
  Button, colors, dense, float, focusRing, Frame, Group, H, hovered, Icon, Live, menuBox, menuEnter, MenuLabel, MenuPanel,
  MenuRow, Nothing, Ring, Row as ListItemRow, Screen, SearchField, T, thumb, touch, V, well,
} from "../ui";
import { asks } from "./today";

export type FilterId = "" | "active" | "waiting" | "blocked" | "done" | "failed";
type SortId = "" | "created";

const WAITING_STATES = new Set(["inbox", "waiting", "nohost", "parked", "proposed"]);
const FAILED_STATES = new Set(["failed", "cancelled"]);
const FILTER_IDS: readonly FilterId[] = ["", "active", "waiting", "blocked", "done", "failed"];
const SEARCH_DEBOUNCE_MS = 220;
/** The most rows the server gives at once. */
const MOST = 200;

const normalizeState = (s?: string): FilterId => {
  const v = s ?? "";
  return FILTER_IDS.includes(v as FilterId) ? (v as FilterId) : "";
};

type FilterDef = { id: FilterId; label: string; a11y: string };
const FILTERS = (): FilterDef[] => [
  { id: "", label: L("All", "全部"), a11y: L("All tasks", "全部") },
  { id: "active", label: L("Active", "在做"), a11y: L("Running", "在做") },
  { id: "waiting", label: L("Queued", "排队"), a11y: L("Queued", "排队") },
  { id: "blocked", label: L("For you", "等你"), a11y: L("Waiting for you", "等你") },
  { id: "done", label: L("Done", "完成"), a11y: L("Done", "完成") },
  { id: "failed", label: L("Failed", "失败"), a11y: L("Failed", "失败") },
];

const SORTS = (): [SortId, string][] => [
  ["", L("Recently updated", "最近更新")],
  ["created", L("Recently created", "最近创建")],
];

/** Matches a task against every word of `q`, in any order, across id, title, summary and open question. */
export function taskMatchesQuery(t: TaskInfo, q: string, openQuestion?: string): boolean {
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = `${t.id} ${t.title} ${t.agent ?? ""} ${t.summary ?? t.runs?.at(-1)?.summary ?? ""} ${openQuestion ?? ""}`.toLowerCase();
  return words.every((w) => hay.includes(w));
}

/** Counts every status bucket across `list`. A finished task with an open question counts in both "done" and "blocked". */
export function countTasksByFilter(list: readonly TaskInfo[], openTaskIds: ReadonlySet<string>): Record<FilterId, number> {
  const out: Record<FilterId, number> = { "": list.length, active: 0, waiting: 0, blocked: 0, done: 0, failed: 0 };
  for (const t of list) {
    const s = t.state ?? "";
    if (s === "active") out.active++;
    if (WAITING_STATES.has(s)) out.waiting++;
    if (s === "blocked" || openTaskIds.has(t.id)) out.blocked++;
    if (s === "done") out.done++;
    if (FAILED_STATES.has(s)) out.failed++;
  }
  return out;
}

const headingFor = (state: FilterId, n: number | null): string => {
  if (n === null) return L("All tasks", "全部任务");
  switch (state) {
    case "active": return L(`${n} running`, `${n} 件在做`);
    case "waiting": return L(`${n} in line`, `${n} 件排队`);
    case "blocked": return L(`${n} waiting for you`, `${n} 件等你`);
    case "done": return L(`${n} done`, `${n} 件完成`);
    case "failed": return L(`${n} failed`, `${n} 件失败`);
    default: return L(`${n} ${n === 1 ? "task" : "tasks"}`, `${n} 件任务`);
  }
};

const stateWord = (t: TaskInfo): string =>
  t.state === "nohost" && t.needs ? L(`Waiting for ${needsWords(t.needs)}`, `等 ${needsWords(t.needs)}`) : STATE_OF()[t.state ?? ""]?.[0] ?? t.state ?? "";

/** Sort order button in the page bar: keeps recently updated vs recently created without adding clutter. */
function SortButton(props: { value: SortId; onPick: (v: SortId) => void; wide: boolean }) {
  const round = () => !props.wide;
  const box = () => (round() ? 44 : touch ? 36 : 28);
  return (
    <Menu
      align="end"
      offset={6}
      margin={8}
      popupStyle={menuBox()}
      popupStartingStyle={menuEnter()}
      trigger={
        <View
          role="button"
          testID="task-sort"
          accessibilityLabel={L("Sort tasks", "排序")}
          hoverStyle={round() ? { opacity: 0.86 } : hovered()}
          activeStyle={{ opacity: 0.78 }}
          focusStyle={focusRing()}
          style={{
            width: box(), height: box(), alignItems: "center", justifyContent: "center",
            borderRadius: round() ? box() / 2 : 9, borderCurve: "continuous", cursor: "default",
            ...(round() ? float() : { backgroundColor: props.value ? colors.selected : "transparent" }),
          }}
        >
          <Icon name="updown" size={round() ? 20 : 16} weight={round() ? 2 : 1.8} tint={colors.text} />
        </View>
      }
    >
      <MenuPanel style={{ minWidth: 190 }}>
        <MenuLabel label={L("Sort by", "排序")} />
        <Each of={SORTS()}>
          {(o) => (
            <MenuRow
              testID={`task-sort-${o()[0] || "updated"}`}
              label={o()[1]}
              checked={o()[0] === props.value}
              onSelect={() => o()[0] !== props.value && props.onPick(o()[0])}
            />
          )}
        </Each>
      </MenuPanel>
    </Menu>
  );
}

/** 全部任务: every task, newest first, filtered by status counts or live debounced search. */
export function TaskHistory(props: { desk: Desk; state?: string }) {
  const d = props.desk, frame = Frame();
  const tasks = signal<TaskInfo[]>([]);
  /** How many rows of the server's list have been read: the next page starts there. A task that moved up meanwhile came twice. */
  const rowsRead = signal(0);
  const total = signal<number | null>(null);
  // Complete unfiltered catalog when all tasks fit in one response (exact counts across filters and searches).
  const fullCatalog = signal<TaskInfo[] | null>(null);
  // Complete query catalog when a search returned all matches in one response.
  const queryCatalog = signal<{ q: string; tasks: TaskInfo[] } | null>(null);
  const serverCounts = signal<Partial<Record<FilterId, number>> | null>(null);
  const error = signal("");
  const loading = signal(false);
  const loadingMore = signal(false);
  const query = signal("");
  const searched = signal("");
  const state = signal<FilterId>(normalizeState(untracked(() => props.state)));
  const sort = signal<SortId>("");

  // Strictly one request in flight at a time; newer intents increment `want` so any late answer is dropped.
  let want = 0;
  let inflight = false;
  let queued: boolean | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let alive = true;
  cleanup(() => { alive = false; clearTimeout(timer); want++; });

  /** What the rows and the total answer: another filter, search or order shows neither until its own answer is in. */
  let shown = "";
  const forget = (q: string) => {
    const key = JSON.stringify([q, untracked(state), untracked(sort)]);
    if (key === shown) return;
    shown = key;
    if (q !== untracked(searched)) serverCounts.set(null);
    searched.set(q);
    tasks.set([]);
    rowsRead.set(0);
    total.set(null);
  };

  /** `reset`: the list from its start, as far as it was read. Else its next page. */
  async function run(reset: boolean) {
    if (reset) forget(untracked(query).trim());
    if (inflight) {
      queued = queued === true || reset;
      if (reset) want++;
      return;
    }
    inflight = true;
    const mine = reset ? ++want : want;
    const q = untracked(searched);
    const st = untracked(state);
    const so = untracked(sort);
    const from = reset ? 0 : untracked(rowsRead), end = reset ? Math.max(HISTORY_PAGE, untracked(rowsRead)) : from + HISTORY_PAGE;
    loading.set(true);
    loadingMore.set(!reset);
    if (reset) error.set("");
    const got: TaskInfo[] = [];
    let r: Awaited<ReturnType<Desk["hub"]["api"]>>, full: boolean;
    do {
      const offset = from + got.length, limit = Math.min(MOST, end - offset);
      r = await d.hub.api("GET", `/api/tasks?limit=${limit}&offset=${offset}&q=${encodeURIComponent(q)}&state=${encodeURIComponent(st)}&sort=${encodeURIComponent(so)}`);
      const page = (r.data.tasks as TaskInfo[] | undefined) ?? [];
      got.push(...page);
      full = r.ok && page.length === limit;
    } while (full && from + got.length < end && alive && mine === want);
    inflight = false;
    if (!alive) return;
    if (mine !== want) {
      const next = queued;
      queued = null;
      if (next !== null) void run(next);
      else { loading.set(false); loadingMore.set(false); }
      return;
    }
    if (!r.ok) {
      loading.set(false);
      loadingMore.set(false);
      error.set(r.status ? L(`Couldn’t load (${r.status})`, `读取失败（${r.status}）`) : L("Can’t reach the server", "连不上服务器"));
      const next = queued;
      queued = null;
      if (next !== null) void run(next);
      return;
    }
    error.set("");
    const n = Number(r.data.total ?? got.length);
    const old = reset ? [] : untracked(tasks), byId = new Map([...old, ...got].map((t) => [t.id, t]));
    const merged = [...byId.values()];
    const moved = !reset && merged.length < old.length + got.length;
    tasks.set(merged);
    rowsRead.set(from + got.length);
    total.set(n);
    if (r.data.counts && typeof r.data.counts === "object") {
      const c = r.data.counts as Record<string, unknown>;
      const parsed: Partial<Record<FilterId, number>> = {};
      if (typeof c.all === "number") parsed[""] = c.all;
      for (const id of FILTER_IDS) if (id && typeof c[id] === "number") parsed[id] = c[id] as number;
      serverCounts.set(parsed);
    } else {
      serverCounts.set(null);
    }
    if (st === "" && merged.length >= n) {
      if (!q) fullCatalog.set(merged);
      else queryCatalog.set({ q, tasks: merged });
    }
    loading.set(false);
    loadingMore.set(false);
    // a row that came twice was pushed down by one that is now above: only the whole range has it
    const next = queued ?? (moved || null);
    queued = null;
    if (next !== null) void run(next);
  }

  // Also on the way back from a task, which may have been cancelled or restored there.
  effect(() => {
    if (frame.top()) untracked(() => {
      if (state()) { fullCatalog.set(null); queryCatalog.set(null); } // a server without counts of its own: a filtered list does not bring these up to date
      void run(true);
    });
  });

  const scheduleSearch = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (untracked(query).trim() === untracked(searched) && !inflight) return;
      void run(true);
    }, SEARCH_DEBOUNCE_MS);
  };
  const submitNow = () => { clearTimeout(timer); void run(true); };
  const clearQuery = () => {
    clearTimeout(timer);
    query.set("");
    if (untracked(searched) || inflight) void run(true);
  };
  const pickState = (next: FilterId) => {
    if (untracked(state) === next) return;
    clearTimeout(timer);
    state.set(next);
    void run(true);
  };
  const pickSort = (next: SortId) => {
    clearTimeout(timer);
    sort.set(next);
    void run(true);
  };
  const clearAll = () => {
    clearTimeout(timer);
    query.set("");
    state.set("");
    void run(true);
  };
  const loadMore = () => {
    if (untracked(loading) || untracked(error)) return;
    const t = untracked(total);
    if (t === null || untracked(rowsRead) >= t) return;
    void run(false);
  };

  // Open questions keyed by task id: a finished task with an open decision still waits for the owner.
  const openByTask = computed(() => {
    const m = new Map<string, Waiting>();
    for (const w of d.waiting()) if (w.task && !m.has(w.task)) m.set(w.task, w);
    return m;
  });
  const liveById = computed(() => {
    const m = new Map<string, TaskInfo>();
    for (const t of d.hub.status()?.active ?? []) m.set(t.id, t);
    return m;
  });
  const knownById = computed(() => {
    const m = new Map<string, TaskInfo>();
    for (const t of d.hub.status()?.recent ?? []) m.set(t.id, t);
    for (const t of d.hub.status()?.active ?? []) m.set(t.id, t);
    for (const t of fullCatalog() ?? []) m.set(t.id, { ...m.get(t.id), ...t });
    for (const t of tasks()) m.set(t.id, { ...m.get(t.id), ...t });
    return m;
  });
  const projectName = (slug?: string) => (slug ? d.projects.list().find((c) => c.slug === slug)?.name : undefined);

  // Extra tasks that have an open question (e.g. a done task waiting on PR merge) not already in the server's `blocked` list.
  const extraWaiting = computed((): TaskInfo[] => {
    const open = openByTask();
    if (!open.size) return [];
    const have = new Set(tasks().map((t) => t.id));
    const known = knownById();
    const q = searched();
    const out: TaskInfo[] = [];
    for (const [tid, w] of open) {
      if (have.has(tid)) continue;
      const base = known.get(tid) ?? { id: tid, title: asks(w).title, agent: "noob", state: "done", updated: w.event?.ts ?? "" };
      if (taskMatchesQuery(base, q, asks(w).title)) out.push(base);
    }
    return out;
  });

  const shownTasks = computed((): TaskInfo[] => {
    const live = liveById();
    const enrich = (t: TaskInfo): TaskInfo => {
      const a = live.get(t.id);
      return a?.activity ? { ...t, activity: a.activity, started: t.started ?? a.started } : t;
    };
    const base = tasks().map(enrich);
    if (state() !== "blocked") return base;
    const extras = extraWaiting().map(enrich);
    if (!extras.length) return base;
    const key = sort() === "created" ? "created" : "updated";
    return [...base, ...extras].sort((a, b) => String(b[key] ?? b.updated ?? "").localeCompare(String(a[key] ?? a.updated ?? "")));
  });

  const shownTotal = computed((): number | null => {
    const n = total();
    if (n === null) return null;
    return state() === "blocked" ? n + extraWaiting().length : n;
  });

  // Counts for each of the 6 status filters, always truthful (never stale across a search).
  const counts = computed((): Record<FilterId, number | null> => {
    const q = searched();
    const open = openByTask();
    const openIds = new Set(open.keys());
    const qc = queryCatalog();
    const fc = fullCatalog();
    const curState = state();
    const curTotal = shownTotal();

    // 1. A newer server counts every filter for this query with each answer.
    const sc = serverCounts();
    if (sc) {
      const known = knownById();
      const extraOpen = [...open].filter(([tid, w]) => known.get(tid)?.state !== "blocked" && taskMatchesQuery(known.get(tid) ?? { id: tid, title: asks(w).title, agent: "noob" }, q, asks(w).title)).length;
      const out: Record<FilterId, number | null> = {
        "": sc[""] ?? null,
        active: sc.active ?? null,
        waiting: sc.waiting ?? null,
        blocked: sc.blocked !== undefined ? sc.blocked + extraOpen : null,
        done: sc.done ?? null,
        failed: sc.failed ?? null,
      };
      if (curTotal !== null) out[curState] = curTotal;
      return out;
    }

    // 2. Complete catalog for this query (or complete unfiltered catalog filtered by `q`): exact for every bucket.
    if (q && qc && qc.q === q) return countTasksByFilter(qc.tasks, openIds);
    if (fc) {
      const matched = q ? fc.filter((t) => taskMatchesQuery(t, q, open.get(t.id) ? asks(open.get(t.id)!).title : undefined)) : fc;
      return countTasksByFilter(matched, openIds);
    }

    // 3. Large hub without a full catalog: when unfiltered, derive from pushed status + current exact total; when searching, show only known counts.
    if (!q) {
      const st = d.hub.status();
      if (st?.tasks) {
        const known = knownById();
        const extraOpen = [...openIds].filter((tid) => known.get(tid)?.state !== "blocked").length;
        const waitingExtra = (st.recent ?? []).filter((t) => t.state === "waiting" || t.state === "nohost" || t.state === "parked").length;
        const active = st.tasks.active ?? st.active.length;
        const waiting = (st.tasks.inbox ?? 0) + (st.tasks.proposed ?? 0) + waitingExtra;
        const blockedOnly = st.tasks.blocked ?? 0;
        const done = st.tasks.done ?? 0;
        const failed = st.tasks.failed ?? 0;
        const out: Record<FilterId, number | null> = {
          "": curState === "" && curTotal !== null ? curTotal : active + waiting + blockedOnly + done + failed,
          active,
          waiting,
          blocked: blockedOnly + extraOpen,
          done,
          failed,
        };
        if (curTotal !== null) out[curState] = curTotal;
        return out;
      }
    }

    const out: Record<FilterId, number | null> = { "": null, active: null, waiting: null, blocked: null, done: null, failed: null };
    if (curTotal !== null) out[curState] = curTotal;
    return out;
  });

  const dateOf = (t: TaskInfo) => (sort() === "created" ? t.created ?? t.updated ?? "" : t.updated ?? "");
  const groups = computed(() => groupByDay(shownTasks(), dateOf, 1));

  const subLine = computed(() => {
    const n = shownTotal();
    if (n === null) return loading() ? L("Loading…", "读取中…") : "";
    if (n === 0) return searched() || state() ? L("No matches", "没有匹配的") : L("No tasks yet", "还没有任务");
    const list = shownTasks();
    const now = new Date();
    const todayKey = dayKey(now.toISOString());
    const yestKey = dayKey(new Date(now.getTime() - 86_400_000).toISOString());
    let today = 0, yesterday = 0;
    for (const t of list) {
      const k = dateOf(t) ? dayKey(dateOf(t)) : "";
      if (k === todayKey) today++;
      else if (k === yestKey) yesterday++;
    }
    const dayParts = [
      today ? L(`${today} today`, `今天 ${today} 件`) : "",
      yesterday ? L(`${yesterday} yesterday`, `昨天 ${yesterday} 件`) : "",
    ].filter(Boolean);
    if (searched()) {
      return L(`${n} ${n === 1 ? "task matches" : "tasks match"} “${searched()}”`, `与「${searched()}」匹配`);
    }
    if (dayParts.length) return dayParts.join(L(", ", "，"));
    const gs = groups();
    return gs.length ? dayRangeLabel(gs[0].newest, gs[gs.length - 1].oldest, now) : "";
  });

  const heading = () => headingFor(state(), shownTotal() ?? counts()[state()]);
  const kindLabel = (id: FilterId) => FILTERS().find((f) => f.id === id)?.label ?? "";
  const left = () => (total() !== null ? Math.max(0, total()! - rowsRead()) : 0);

  const taskLead = (t: TaskInfo) => {
    const s = dense() ? 17 : 20;
    switch (t.state) {
      case "active": return <Ring size={s} />;
      case "done": return <Icon name="check" size={s} weight={2.2} tint={colors.muted} />;
      case "failed": return <Icon name="warning" size={dense() ? 18 : 21} weight={2} tint={colors.warn} />;
      case "cancelled": return <Icon name="close" size={s} weight={2} tint={colors.faint} />;
      case "blocked": return <Icon name="noob" size={s} tint={colors.youText} />;
      default: return <Icon name="clock" size={dense() ? 17 : 21} weight={1.8} tint={colors.muted} />;
    }
  };

  const taskTrail = (t: TaskInfo, singleDay: boolean): string => {
    if (t.state === "active" && t.started) return since(t.started);
    if ((t.state === "inbox" || t.state === "proposed") && (t.summary || projectName(t.channels?.[0]))) return L("Queued", "排队");
    const iso = dateOf(t);
    if (!iso) return "";
    return singleDay ? timeOf(iso) : clock(iso);
  };

  const taskSub = (t: TaskInfo) => {
    const open = openByTask().get(t.id);
    if (open) {
      return (
        <H gap={6}>
          <T t="subh" w={600} c={colors.youText} style={{ flexShrink: 0 }}>{L("Needs your decision", "等你决定")}</T>
          <T t="subh" w={600} c={colors.youText} lines={1} style={{ flex: 1 }}>{`· ${asks(open).title}`}</T>
        </H>
      );
    }
    if (t.state === "active") {
      const a = t.activity;
      const line = activityLine(a);
      const step = a?.command ? { text: a.command, mono: true } : a?.step ? { text: a.step, mono: false } : line ? { text: line.text, mono: false } : null;
      if (step) {
        return (
          <H gap={6}>
            <T t="subh" c={colors.muted} style={{ flexShrink: 0 }}>{stateWord(t)}</T>
            <T t="subh" c={colors.faint} style={{ flexShrink: 0 }}>·</T>
            <Live mono={step.mono}>{step.text}</Live>
          </H>
        );
      }
      return <T t="subh" c={colors.muted} lines={1}>{[stateWord(t), t.host].filter(Boolean).join(" · ")}</T>;
    }
    const summary = t.summary ? firstLine(t.summary) : "";
    const proj = projectName(t.channels?.[0]);
    if (t.state === "blocked") {
      return (
        <H gap={6}>
          <T t="subh" w={600} c={colors.youText} style={{ flexShrink: 0 }}>{stateWord(t)}</T>
          <If when={summary}><T t="subh" c={colors.muted} lines={1} style={{ flex: 1 }}>{`· ${summary}`}</T></If>
        </H>
      );
    }
    if (t.state === "failed") {
      return (
        <H gap={6}>
          <T t="subh" w={500} c={colors.warn} style={{ flexShrink: 0 }}>{stateWord(t)}</T>
          <If when={summary}><T t="subh" c={colors.muted} lines={1} style={{ flex: 1 }}>{`· ${summary}`}</T></If>
        </H>
      );
    }
    const detail = summary || proj;
    if ((t.state === "inbox" || t.state === "proposed") && detail) {
      return <T t="subh" c={colors.muted} lines={1}>{detail}</T>;
    }
    return (
      <H gap={6}>
        <T t="subh" c={colors.muted} style={{ flexShrink: 0 }}>{stateWord(t)}</T>
        <If when={detail}><T t="subh" c={colors.muted} lines={1} style={{ flex: 1 }}>{`· ${detail}`}</T></If>
      </H>
    );
  };

  const emptyText = () => {
    const k = state(), q = searched();
    const tasks = k === "blocked" ? "tasks waiting for you" : `${kindLabel(k).toLowerCase()} tasks`;
    if (k && q) return L(`No ${tasks} match “${q}”.`, `「${kindLabel(k)}」里没有与「${q}」匹配的任务。`);
    if (q) return L(`No tasks match “${q}”.`, `没有与「${q}」匹配的任务。`);
    return L(`No ${tasks}.`, `没有${kindLabel(k)}的任务。`);
  };

  return (
    <Screen
      testID="task-history"
      head="huge"
      title={L("All tasks", "全部任务")}
      heading={heading()}
      sub={d.wide() ? undefined : subLine()}
      actions={<SortButton value={sort()} onPick={pickSort} wide={d.wide()} />}
      onScroll={(y, e) => { if (e.contentSize.height - y - e.size.height < 240) loadMore(); }}
    >
      <If when={d.wide()}>
        <V gap={2}>
          <T t="huge" header testID="task-heading">{heading()}</T>
          <If when={subLine()}><T t="subh" c={colors.muted} num testID="task-sub">{subLine()}</T></If>
        </V>
      </If>

      <V gap={12}>
        <SearchField
          testID="task-search"
          value={query()}
          onChange={(v) => { query.set(v); scheduleSearch(); }}
          onSubmit={submitNow}
          onClear={clearQuery}
          placeholder={L("Search by ID, title, or result", "搜索编号、标题或结果")}
          clearLabel={L("Clear search", "清空")}
          loading={loading() && !loadingMore() && (!!query().trim() || !!searched())}
        />

        <View
          role="group"
          testID="task-filters"
          accessibilityLabel={L("Filter by status", "按状态看")}
          style={{ flexDirection: "row", gap: 2, padding: 3, borderRadius: dense() ? 14 : 22, borderCurve: "continuous", ...well() }}
        >
          <Each of={FILTERS()} key={(f) => f.id || "all"}>
            {(f) => {
              const on = () => state() === f().id;
              const n = () => counts()[f().id];
              const you = () => f().id === "blocked" && (n() ?? 0) > 0;
              const numColor = () => (you() ? colors.youText : n() === null ? colors.faint : colors.text);
              const labelColor = () => (you() ? colors.youText : on() ? colors.text : colors.muted);
              return (
                <View
                  role="button"
                  testID={`task-filter-${f().id || "all"}`}
                  accessibilityLabel={n() === null ? f().a11y : `${f().a11y} ${n()}`}
                  accessibilityState={{ selected: on() }}
                  onPress={() => pickState(f().id)}
                  hoverStyle={on() ? undefined : { backgroundColor: colors.wash }}
                  activeStyle={{ opacity: 0.78 }}
                  focusStyle={focusRing(-2)}
                  style={{
                    flex: 1, minWidth: 0, height: dense() ? 52 : 62, borderRadius: dense() ? 11 : 19,
                    borderCurve: "continuous", alignItems: "center", justifyContent: "center", gap: dense() ? 0 : 1,
                    cursor: "default", ...(on() ? thumb() : {}),
                  }}
                >
                  <T w={700} num c={numColor()} lines={1} style={{ fontSize: dense() ? 20 : 25, lineHeight: dense() ? 24 : 29, letterSpacing: -0.5 }}>
                    {n() === null ? "–" : String(n())}
                  </T>
                  <T t="foot" w={on() ? 600 : 500} c={labelColor()} lines={1}>{f().label}</T>
                </View>
              );
            }}
          </Each>
        </View>
      </V>

      <If when={error()}>
        <Group testID="task-error">
          <View style={{ padding: 16, gap: 12, alignItems: "flex-start" }}>
            <H gap={8}>
              <Icon name="warning" size={18} tint={colors.warn} />
              <T c={colors.warn} style={{ flex: 1 }}>{error()}</T>
            </H>
            <Button testID="task-retry" size="sm" label={L("Try again", "重试")} onPress={() => void run(true)} />
          </View>
        </Group>
      </If>

      <If when={!error() && total() === null && loading()}>
        <T t="subh" c={colors.muted} testID="task-loading">{L("Loading…", "读取中…")}</T>
      </If>

      <If when={!error() && total() !== null && shownTasks().length === 0 && !loading()}>
        <If
          when={!!searched() || !!state()}
          else={<Nothing testID="task-empty" icon="layers" title={L("No tasks yet", "还没有任务")} />}
        >
          <Nothing testID="task-empty" title={L("Nothing found", "没有找到")} text={emptyText()}>
            <Button testID="task-filter-clear" label={L("Show all", "显示全部")} onPress={clearAll} />
          </Nothing>
        </If>
      </If>

      <Each of={groups()} key={(g) => g.key}>
        {(g) => {
          const singleDay = () => g().newest === g().oldest;
          return (
            <Group title={dayRangeLabel(g().newest, g().oldest)}>
              <Each of={g().items} key={(t) => t.id}>
                {(t) => (
                  <ListItemRow
                    testID="task-row"
                    lead={taskLead(t())}
                    title={t().title}
                    w={t().state === "active" ? 600 : undefined}
                    sub={taskSub(t())}
                    trail={taskTrail(t(), singleDay())}
                    onPress={() => d.open({ name: "task", id: t().id })}
                  />
                )}
              </Each>
            </Group>
          );
        }}
      </Each>

      <If when={!error() && left() > 0}>
        <View style={{ alignItems: "center", paddingTop: 2 }}>
          <Button
            testID="task-more"
            size="sm"
            label={loadingMore() ? L("Loading…", "读取中…") : L(`Load more (${left()} left)`, `加载更多（还有 ${left()} 件）`)}
            disabled={loading()}
            onPress={loadMore}
          />
        </View>
      </If>
    </Screen>
  );
}
