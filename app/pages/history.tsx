// 全部任务: what runs now, then every task by day. An automation's finished runs of a day are one row; filters by status,
// debounced search and infinite scroll.
import { cleanup, computed, effect, Scroll, signal, untracked, View, type ViewRef } from "nsh";
import { Menu } from "nsh/base";
import type { Desk, Waiting } from "../desk";
import {
  automationOf, automationTitle, dayKey, dayRangeLabel, doing, groupByDay, needsWords, type TaskInfo, timeOf, whyFailed,
} from "../hub";
import { L } from "../i18n";
import { askLine, shortGitHubRefs } from "../message";
import { since, stateText } from "../parts";
import { HISTORY_PAGE } from "../reads";
import {
  Button, colors, dense, float, focusRing, Frame, Group, H, hovered, Icon, key, Live, menuBox, menuEnter, MenuLabel, MenuPanel,
  MenuRow, Nothing, Ring, Row as ListItemRow, Screen, SearchField, soft, T, TaskMark, touch, V,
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

/** `count`: how many there are says something. Of everything, and of what is done, it only ever grows. */
type FilterDef = { id: FilterId; label: string; count?: boolean };
const FILTERS = (): FilterDef[] => [
  { id: "", label: L("All", "全部") },
  { id: "active", label: L("Running", "在做"), count: true },
  { id: "waiting", label: L("Queued", "排队"), count: true },
  { id: "blocked", label: L("For you", "等你"), count: true },
  { id: "failed", label: L("Failed", "失败"), count: true },
  { id: "done", label: L("Done", "完成") },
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

const headingFor = (state: FilterId, n: number): string => {
  switch (state) {
    case "active": return L(`${n} running`, `${n} 件在做`);
    case "waiting": return L(`${n} in line`, `${n} 件排队`);
    case "blocked": return L(`${n} waiting for you`, `${n} 件等你`);
    case "failed": return L(`${n} failed`, `${n} 件失败`);
    default: return L("Done", "已完成");
  }
};

const stateWord = (t: TaskInfo): string =>
  t.state === "nohost" && t.needs ? L(`Waiting for ${needsWords(t.needs)}`, `等 ${needsWords(t.needs)}`) : stateText(t.state);

/** What came of a task, in one line that can be read: no addresses, and nothing of what a run that broke off had printed. */
export function resultLine(summary = ""): string {
  return askLine(shortGitHubRefs(whyFailed(summary).text)).replace(/(#\d+)#[\w-]+/g, "$1")
    .replace(/https?:\/\/[^\s，。；、）)]*/g, "").replace(/\s*[（(][\s、,，和]*(?:[）)]|$)/g, "").replace(/^[\s，。；：、,;:.]+/, "");
}

/** One row of a day: a task, or an automation's runs of that day that ended the same way, newest first. */
export type Line = { key: string; runs: TaskInfo[] };
/** Folds what an automation did in a day into one row, what failed apart from what is done. What `apart` picks stays a row of its own. */
export function foldRuns(items: readonly TaskInfo[], apart: (t: TaskInfo) => boolean = () => false): Line[] {
  const out: Line[] = [], by = new Map<string, Line>();
  for (const t of items) {
    const name = (t.state === "done" || t.state === "failed") && !apart(t) ? automationOf(t) : undefined, key = name ? `${t.state} ${name} ${t.title}` : t.id;
    const line = by.get(key);
    if (line) { line.runs.push(t); continue; }
    out.push({ key, runs: [t] });
    by.set(key, out.at(-1)!);
  }
  return out;
}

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

/** The filters: capsules in a row that scrolls sideways, so neither a long word, a large number nor larger text has to fit. */
function Filters(props: { value: FilterId; counts: Record<FilterId, number | null>; wide: boolean; onPick: (id: FilterId) => void }) {
  const chips = new Map<FilterId, ViewRef>();
  effect(() => { const id = props.value; const t = setTimeout(() => chips.get(id)?.reveal({ vertical: "nearest", horizontal: "center" }), 0); cleanup(() => clearTimeout(t)); });
  return (
    // to the edges of a phone's screen, where the capsules leave it
    <Scroll horizontal scrollbar={false} keyboardShouldPersistTaps="handled" style={{ flexGrow: 0, flexShrink: 0, marginHorizontal: props.wide ? -2 : -16 }}>
      <View role="group" testID="task-filters" accessibilityLabel={L("Filter by status", "按状态看")} style={{ flexDirection: "row", gap: touch ? 8 : 6, paddingHorizontal: props.wide ? 2 : 16, paddingVertical: touch ? 4 : 2 }}>
        <Each of={FILTERS()} key={(f) => f.id || "all"}>
          {(f) => {
            const on = () => props.value === f().id;
            const n = () => (f().count ? props.counts[f().id] || 0 : 0);
            return (
              <View
                ref={(r: ViewRef) => { chips.set(f().id, r); }}
                role="button"
                testID={`task-filter-${f().id || "all"}`}
                accessibilityLabel={n() ? `${f().label} ${n()}` : f().label}
                accessibilityState={{ selected: on() }}
                onPress={() => props.onPick(f().id)}
                hitSlop={touch ? { top: 4, bottom: 4 } : undefined}
                hoverStyle={on() ? undefined : { opacity: 0.86 }}
                activeStyle={{ opacity: 0.78 }}
                focusStyle={focusRing()}
                style={{ minHeight: touch ? 36 : 28, paddingHorizontal: touch ? 15 : 12, paddingVertical: 4, flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 0,
                  borderRadius: 18, borderCurve: "continuous", cursor: "default", ...(on() ? key() : soft()) }}
              >
                <T t="subh" w={on() ? 600 : 500} c={on() ? colors.onAccent : colors.text} lines={1}>{f().label}</T>
                <If when={n()}><T t="subh" w={600} num lines={1} c={f().id === "blocked" && !on() ? colors.youText : on() ? colors.onAccent : colors.muted}>{String(n())}</T></If>
              </View>
            );
          }}
        </Each>
      </View>
    </Scroll>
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
  /** What was known from the status when the last answer came: also what waits in line further down than the list was read. */
  const knownThen = signal<TaskInfo[]>([]);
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
    // the rows that stay are brought up to the counts of this answer
    const old = reset ? [] : untracked(() => tasks().map(asNow)), byId = new Map([...old, ...got].map((t) => [t.id, t]));
    const merged = [...byId.values()];
    const moved = !reset && merged.length < old.length + got.length;
    tasks.set(merged);
    rowsRead.set(from + got.length);
    total.set(n);
    knownThen.set(untracked(() => [...heard.values()].map(asNow)));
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
  const liveById = computed(() => new Map((d.hub.status()?.active ?? []).map((t) => [t.id, t])));
  // the status has a task's runs, the list what came of the last one
  const recentById = computed(() => new Map((d.hub.status()?.recent ?? []).map((t) => [t.id, { ...t, summary: t.summary ?? t.runs?.at(-1)?.summary }])));
  /** The last the status said of each task while the page is open: it names what ended only for a while. `ran`: what the page has shown under way. */
  const heard = new Map<string, TaskInfo>(), ran = new Set<string>();
  effect(() => {
    for (const t of recentById().values()) heard.set(t.id, t);
    for (const t of d.hub.status()?.active ?? []) { heard.set(t.id, { ...t, state: "active" }); ran.add(t.id); }
  });
  /** A task as the status has it, where that is newer than the list: it started or ended since the list was read. */
  const asNow = (t: TaskInfo): TaskInfo => {
    const a = liveById().get(t.id), r = recentById().get(t.id) ?? heard.get(t.id);
    if (a) return { ...t, state: "active", activity: a.activity, started: a.started ?? t.started };
    if (!r || (t.state !== "active" && (r.updated ?? "") <= (t.updated ?? ""))) return t;
    // of what ends, the status leaves out an automation's run that found nothing to do, and what was cancelled
    return { ...t, ...r, summary: r.summary ?? t.summary, ...(r.state !== "active" ? {} : automationOf(r) ? { state: "done", quiet: true } : { state: "cancelled" }) };
  };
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

  const dateOf = (t: TaskInfo) => (sort() === "created" ? t.created ?? t.updated ?? "" : t.updated ?? "");
  const shownTasks = computed((): TaskInfo[] => {
    const live = liveById(), have = new Set(tasks().map((t) => t.id));
    const more = state() === "blocked" ? extraWaiting() : state() || searched() || total() === null ? [] : [...ran].filter((id) => !have.has(id) && !live.has(id)).map((id) => heard.get(id)!);
    return [...tasks(), ...more].map(asNow).sort((a, b) => dateOf(b).localeCompare(dateOf(a)));
  });

  const shownTotal = computed((): number | null => {
    const n = total();
    if (n === null) return null;
    return state() === "blocked" ? n + extraWaiting().length : n;
  });

  // Counts for each of the 6 status filters, always truthful (never stale across a search).
  const counted = computed((): Record<FilterId, number | null> => {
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

  /** Of the whole list, what runs is known as it changes. The rest is as of the last answer, moved by what is known to have started or ended since: a task counts once. */
  const counts = computed((): Record<FilterId, number | null> => {
    const out = counted(), active = d.hub.status()?.active.length;
    if (active === undefined || searched() || state()) return out;
    if (!serverCounts() && !fullCatalog()) return { ...out, active }; // counted from the status itself
    const open = new Set(openByTask().keys()), count = (list: TaskInfo[]) => countTasksByFilter([...new Map(list.map((t) => [t.id, t])).values()], open);
    const was = count([...knownThen(), ...tasks()]), is = count([...knownThen().map(asNow), ...shownTasks()]);
    const moved = (id: FilterId) => (out[id] === null ? null : out[id]! + is[id] - was[id]);
    return { ...out, active, waiting: moved("waiting"), blocked: moved("blocked"), failed: moved("failed") };
  });

  /** The whole list, neither filtered nor searched: what runs now stands on top of the days. */
  const underWay = computed((): TaskInfo[] => {
    if (state() || searched() || total() === null) return [];
    const read = new Map(tasks().map((t) => [t.id, t]));
    return (d.hub.status()?.active ?? []).map((a) => ({ ...read.get(a.id), ...a, state: "active" }));
  });
  const groups = computed(() => {
    const above = new Set(underWay().map((t) => t.id));
    return groupByDay(shownTasks().filter((t) => !above.has(t.id)), dateOf, 1)
      .map((g) => ({ ...g, lines: searched() ? g.items.map((t): Line => ({ key: t.id, runs: [t] })) : foldRuns(g.items, (t) => openByTask().has(t.id)) }));
  });
  const left = () => (total() !== null ? Math.max(0, total()! - rowsRead()) : 0);
  /** The day the next page goes on with: what has been read of it is not all of it. */
  const cutDay = () => { const last = left() ? tasks().at(-1) : undefined; return last && dateOf(last) ? dayKey(dateOf(last)) : ""; };
  /** A day's number, "46+" while only a part of the day has been read. */
  const ofDay = (n: number, day: string) => `${n}${day === cutDay() ? "+" : ""}`;

  const heading = () => {
    const s = state(), c = counts(), n = shownTotal() ?? c[s];
    if (searched()) return n ? L(`${n} found`, `找到 ${n} 件`) : L("All tasks", "全部任务");
    if (s) return n || s === "done" ? headingFor(s, n ?? 0) : L("All tasks", "全部任务");
    return c.active ? headingFor("active", c.active) : c.waiting ? headingFor("waiting", c.waiting) : L("All tasks", "全部任务");
  };
  const subLine = () => {
    const s = state(), c = counts();
    if (searched() || (s && s !== "done")) return "";
    const today = dayKey(new Date().toISOString());
    const done = sort() ? 0 : shownTasks().filter((t) => t.state === "done" && dayKey(t.updated ?? "") === today).length;
    return [
      !s && c.active && c.waiting ? headingFor("waiting", c.waiting) : "",
      done ? L(`${ofDay(done, today)} finished today`, `今天做完 ${ofDay(done, today)} 件`) : "",
    ].filter(Boolean).join(" · ");
  };
  const kindLabel = (id: FilterId) => FILTERS().find((f) => f.id === id)?.label ?? "";

  // The runs of an earlier version are called by their automation's id. Its name is in the settings, asked for once: a server that cannot answer is not asked again with every status.
  let asked = false;
  const idOf = (t: TaskInfo) => { const id = automationOf(t); return id && (t.title === id || t.title.startsWith(`${id} ·`)) ? id : ""; };
  effect(() => { if (!asked && shownTasks().some(idOf)) untracked(() => { asked = true; if (!d.settings.view()) void d.settings.load(); }); });
  const titleOf = (t: TaskInfo) => {
    const id = idOf(t), a = id ? d.settings.view()?.effective?.routines?.find((r) => r.name === id) : undefined;
    return a ? automationTitle(a) + t.title.slice(id.length) : shortGitHubRefs(t.title);
  };

  const mark = (t: TaskInfo) => (t.state === "active" ? <Ring size={dense() ? 17 : 20} /> : <TaskMark state={t.state} label={stateWord(t)} />);
  const when = (t: TaskInfo) => (t.state === "active" && t.started ? since(t.started) : dateOf(t) ? timeOf(dateOf(t)) : "");

  /** Under the title: what it waits for or does, or what came of it. The mark says that it is queued, done or failed. */
  const taskSub = (t: TaskInfo) => {
    const open = openByTask().get(t.id), said = resultLine(t.summary);
    if (open) return <T t="subh" w={600} c={colors.youText} lines={1}>{`${L("Needs your decision", "等你决定")} · ${asks(open).title}`}</T>;
    if (t.state === "active") { const step = doing(t.activity); return step ? <Live>{step}</Live> : [stateWord(t), t.host].filter(Boolean).join(" · "); }
    if (t.state === "done" || (t.state === "failed" && said)) return said;
    const line = [t.state === "inbox" ? "" : stateWord(t), said || projectName(t.channels?.[0])].filter(Boolean).join(" · ");
    return t.state === "blocked" ? <T t="subh" w={600} c={colors.youText} lines={1}>{line}</T> : line;
  };
  const row = (t: () => TaskInfo) => (
    <ListItemRow testID="task-row" lead={mark(t())} title={titleOf(t())} lines={2} w={t().state === "active" ? 600 : undefined} sub={taskSub(t())} trail={when(t())} onPress={() => d.open({ name: "task", id: t().id })} />
  );

  /** The folded rows that are open. */
  const opened = signal<ReadonlySet<string>>(new Set());
  const toggle = (id: string) => opened.update((s) => { const n = new Set(s); if (!n.delete(id)) n.add(id); return n; });
  /** An automation's runs of one day: how many and what came of the latest; open, each run by its own result, since their titles are the same. */
  const Fold = (props: { day: string; line: Line }) => {
    const id = () => `${props.day} ${props.line.key}`, last = () => props.line.runs[0], isOpen = () => opened().has(id());
    const times = () => L(`${ofDay(props.line.runs.length, props.day)} runs`, `${ofDay(props.line.runs.length, props.day)} 次`);
    return (
      <>
        <ListItemRow
          testID="task-fold"
          lead={mark(last())}
          title={titleOf(last())}
          lines={2}
          sub={[times(), isOpen() ? "" : resultLine(last().summary)].filter(Boolean).join(" · ")}
          trail={when(last())}
          end={<Icon name={isOpen() ? "chevron-up" : "chevron-down"} size={dense() ? 14 : 16} weight={2.4} tint={colors.muted} />}
          onPress={() => toggle(id())}
        />
        <If when={isOpen()}>
          <Each of={props.line.runs} key={(t) => t.id}>
            {(t) => (
              <ListItemRow testID="task-row" lead={<View />} trail={when(t())} onPress={() => d.open({ name: "task", id: t().id })}
                title={<T t="subh" c={t().quiet ? colors.muted : colors.text} lines={2}>{resultLine(t().summary) || stateWord(t())}</T>} />
            )}
          </Each>
        </If>
      </>
    );
  };

  const emptyText = () => {
    const k = state(), q = searched();
    const tasks = k === "blocked" ? "tasks waiting for you" : `${kindLabel(k).toLowerCase()} tasks`;
    if (k && q) return L(`No ${tasks} match “${q}”`, `「${kindLabel(k)}」里没有与「${q}」匹配的任务`);
    if (q) return L(`No tasks match “${q}”`, `没有与「${q}」匹配的任务`);
    return L(`No ${tasks}`, `没有${kindLabel(k)}的任务`);
  };

  return (
    <Screen
      testID="task-history"
      head="huge"
      title={L("All tasks", "全部任务")}
      heading={heading()}
      sub={d.wide() ? undefined : subLine() || undefined}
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

        <Filters value={state()} counts={counts()} wide={d.wide()} onPick={pickState} />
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

      <If when={!error() && total() !== null && !shownTasks().length && !underWay().length && !loading()}>
        <If
          when={!!searched() || !!state()}
          else={<Nothing testID="task-empty" icon="layers" title={L("No tasks yet", "还没有任务")} />}
        >
          <Nothing testID="task-empty" title={emptyText()}>
            <Button testID="task-filter-clear" label={L("Show all", "显示全部")} onPress={clearAll} />
          </Nothing>
        </If>
      </If>

      <If when={underWay().length}>
        <Group title={L("Under way", "进行中")} testID="task-under-way"><Each of={underWay()} key={(t) => t.id}>{(t) => row(t)}</Each></Group>
      </If>
      <Each of={groups()} key={(g) => g.key}>
        {(g) => (
          <Group title={dayRangeLabel(g().newest, g().oldest)}>
            <Each of={g().lines} key={(l) => l.key}>
              {(l) => <If when={l().runs.length > 1} else={row(() => l().runs[0])}><Fold day={g().key} line={l()} /></If>}
            </Each>
          </Group>
        )}
      </Each>

      <If when={!error() && left() > 0}>
        <View style={{ alignItems: "center", paddingTop: 2 }}>
          <Button
            testID="task-more"
            size="sm"
            label={loadingMore() ? L("Loading…", "读取中…") : L("Show earlier ones", "看更早的")}
            disabled={loading()}
            onPress={loadMore}
          />
        </View>
      </If>
    </Screen>
  );
}
