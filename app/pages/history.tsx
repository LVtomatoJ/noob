// Every task, with a search and a filter.
import { View, Text, signal, untracked, Scroll } from "nsh";
import { Menu } from "nsh/base";
import { type Row, type TaskInfo, groupByDay, dayRangeLabel } from "../hub";
import { L } from "../i18n";
import { type Hub } from "../look";
import { TaskLine } from "../parts";
import { type Channels, HISTORY_PAGE } from "../reads";
import {
  colors, Badge, type IndicatorStatus, menuBox, menuEnter, hovered, size, radius, alpha, Icon, MenuPanel, MenuLabel,
  MenuRow, TaskMark, menuRow, MenuSep, SearchField, Button,
} from "../ui";

export type TaskRow = Row | { key: string; head: true } | { key: string; section: true } | { key: string; activity: true };

/** A project's head above its conversation: what it is for. Everything else about it is under its other tabs. */
export function ChannelHeader(props: { channels: Channels; slug: string }) {
  const ch = () => props.channels.list().find((c) => c.slug === props.slug);
  return (
    <View testID="channel-page" style={{ paddingTop: 8, paddingBottom: 12 }}>
      <If when={ch()} else={<Text style={{ fontSize: 14, color: colors.faint }}>{L("Loading…", "读取中…")}</Text>}>
        {(c) => (
          <View testID="channel-header" style={{ gap: 4, paddingBottom: 8 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Text style={{ flexShrink: 1, fontSize: 20, fontWeight: "700", color: colors.text, numberOfLines: 1 }}>{c().name}</Text>
              <If when={c().status === "archived"}><View testID="channel-archived"><Badge label={L("Archived", "已归档")} variant="warn" /></View></If>
              <If when={c().status === "active" && c().stale}><View testID="channel-stale"><Badge label={L("Quiet 7 days", "7 天无动静")} /></View></If>
            </View>
            <Text testID="channel-goal" style={{ fontSize: 14.5, lineHeight: 21, color: c().goal ? colors.muted : colors.faint, userSelect: "text" }}>{c().goal || L("No goal yet", "还没有目标")}</Text>
          </View>
        )}
      </If>
    </View>
  );
}

/** The history's status filter: id, label and the dot it shows (cloud/src/tools.ts HISTORY_FILTERS holds the states). */
const HISTORY_FILTER = (): [string, string, IndicatorStatus][] => [
  ["", L("All tasks", "全部任务"), "idle"],
  ["active", L("In progress", "进行中"), "running"],
  ["blocked", L("Needs your decision", "等你决定"), "waiting"],
  ["waiting", L("Queued or waiting", "排队或等待"), "queued"],
  ["done", L("Done", "完成"), "done"],
  ["failed", L("Failed or cancelled", "失败或取消"), "error"],
];
/** The history's order: id and label (cloud/src/tools.ts taskHistory sorts). */
const HISTORY_SORT = (): [string, string][] => [
  ["", L("Recently updated", "最近更新")],
  ["created", L("Recently created", "最近创建")],
];
const historyFilterLabel = (id: string) => HISTORY_FILTER().find((f) => f[0] === id)?.[1] ?? "";

/** The filter button beside the history's search: a menu of states, each marked with its dot; tinted while a filter is on. */
function StatusFilter(props: { value: string; onPick: (id: string) => void; sort: string; onSort: (id: string) => void }) {
  const on = () => !!props.value;
  return (
    <Menu
      align="end"
      offset={6}
      margin={8}
      popupStyle={menuBox()} popupStartingStyle={menuEnter()}
      trigger={
        <View
          role="button"
          testID="task-filter"
          accessibilityLabel={on() ? L(`Filter: ${historyFilterLabel(props.value)}`, `筛选：${historyFilterLabel(props.value)}`) : L("Filter by status", "按状态筛选")}
          hoverStyle={hovered()}
          style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, height: size.control, minWidth: size.control, paddingHorizontal: on() ? 10 : 0, borderRadius: radius.control, borderCurve: "continuous", borderWidth: 0.5,
            borderColor: on() ? alpha(colors.accent, 0.4) : alpha(colors.text, 0.14), backgroundColor: on() ? alpha(colors.accent, 0.1) : "transparent" }}
        >
          <Icon name="filter" size={15} tint={on() ? colors.accent : colors.muted} />
          <If when={on()}><Text style={{ fontSize: 13, fontWeight: "500", color: colors.accent }}>{historyFilterLabel(props.value)}</Text></If>
        </View>
      }
    >
      <MenuPanel style={{ minWidth: 200 }}>
        <MenuLabel label={L("Status", "状态")} />
        <Each of={HISTORY_FILTER()}>
          {(f) => (
            <MenuRow testID={`task-filter-${f()[0] || "all"}`} label={f()[1]} checked={f()[0] === props.value}
              lead={f()[0] ? <TaskMark state={f()[0]} /> : <Icon name="layers" size={menuRow.icon} tint={colors.muted} />}
              onSelect={() => f()[0] !== props.value && props.onPick(f()[0])} />
          )}
        </Each>
        <MenuSep />
        <MenuLabel label={L("Sort by", "排序")} />
        <Each of={HISTORY_SORT()}>
          {(o) => (
            <MenuRow testID={`task-sort-${o()[0] || "updated"}`} label={o()[1]} checked={o()[0] === props.sort}
              icon={o()[0] ? "plus" : "pencil"}
              onSelect={() => o()[0] !== props.sort && props.onSort(o()[0])} />
          )}
        </Each>
      </MenuPanel>
    </Menu>
  );
}

/** 全部任务: every task the team has, newest first, a page at a time. */
export function TaskHistory(props: { hub: Hub; wide: boolean; state?: string; onTask: (id: string) => void }) {
  const tasks = signal<TaskInfo[]>([]);
  const total = signal<number | null>(null);
  const error = signal("");
  const loading = signal(false);
  const query = signal("");
  const searched = signal(""); // the query the shown results are for
  const searching = signal(false); // a first page is on its way (the field's spinner), not a "Load more"
  const state = signal(untracked(() => props.state) ?? ""); // the status filter: "" for every task, else a HISTORY_FILTER id
  const sort = signal(""); // the order: "" newest change first, "created" newest task first
  let asked = 0; // the newest request; an older answer that lands late is dropped
  async function load(reset: boolean) {
    const mine = ++asked;
    loading.set(true);
    const offset = reset ? 0 : untracked(tasks).length;
    const q = reset ? untracked(query).trim() : untracked(searched);
    if (reset) { searched.set(q); searching.set(true); }
    const r = await props.hub.api("GET", `/api/tasks?limit=${HISTORY_PAGE}&offset=${offset}&q=${encodeURIComponent(q)}&state=${untracked(state)}&sort=${untracked(sort)}`);
    if (mine !== asked) return;
    loading.set(false);
    searching.set(false);
    if (!r.ok) { error.set(r.status ? L(`Couldn’t load (${r.status})`, `读取失败（${r.status}）`) : L("Can’t reach the server", "连不上服务器")); return; }
    error.set("");
    const page = (r.data.tasks as TaskInfo[] | undefined) ?? [];
    tasks.set(reset ? page : [...untracked(tasks), ...page]);
    total.set(Number(r.data.total ?? 0));
  }
  void load(true);
  return (
    <Scroll testID="task-history" style={{ flex: 1 }}>
      <View style={{ width: "100%", maxWidth: size.column, alignSelf: "center", gap: 12, paddingHorizontal: props.wide ? 32 : 16, paddingVertical: 20 }}>
        {/* searched on Return, not on every keystroke: each search reads every task on the server */}
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <SearchField
          style={{ flex: 1 }}
          testID="task-search"
          value={query()}
          onChange={query.set}
          onSubmit={() => void load(true)}
          onClear={() => { query.set(""); if (searched()) void load(true); }}
          placeholder={L("Search by ID or title", "搜索编号或标题")}
          clearLabel={L("Clear search", "清除搜索")}
          loading={searching()}
          hint={query().trim() !== searched()}
        />
          <StatusFilter value={state()} onPick={(v) => { state.set(v); void load(true); }} sort={sort()} onSort={(v) => { sort.set(v); void load(true); }} />
        </View>
        <If when={error()}><Text style={{ fontSize: 14, color: colors.danger }}>{error()}</Text></If>
        <If when={state() && !searched() && total() !== null && !error()}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Text testID="task-filter-count" style={{ fontSize: 13, color: colors.faint }}>
              {total() === 0 ? L(`No ${historyFilterLabel(state()).toLowerCase()} tasks`, `没有${historyFilterLabel(state())}的任务`) : L(`${total()} ${historyFilterLabel(state()).toLowerCase()}`, `${total()} 个${historyFilterLabel(state())}`)}
            </Text>
            <Text role="button" testID="task-filter-clear" onPress={() => { state.set(""); void load(true); }} hoverStyle={{ color: colors.text }} style={{ fontSize: 13, color: colors.muted, cursor: "pointer" }}>{L("Show all", "显示全部")}</Text>
          </View>
        </If>
        <If when={searched() && total() !== null && !error()}>
          <Text style={{ fontSize: 13, color: colors.faint }}>
            {total() === 0
              ? L(`No tasks match “${searched()}”`, `没有与“${searched()}”匹配的任务`)
              : L(`${total()} ${total() === 1 ? "task matches" : "tasks match"} “${searched()}”`, `${total()} 个任务与“${searched()}”匹配`)}
          </Text>
        </If>
        <If when={!searched() && total() === 0 && !loading()}><Text style={{ fontSize: 14, color: colors.faint }}>{L("No tasks yet", "还没有任务")}</Text></If>
        <Each of={groupByDay(tasks(), (t) => t.updated ?? "")} key={(g) => g.key}>
          {(g) => (
        <View>
          <Text style={{ fontSize: 13, fontWeight: "500", color: colors.faint, marginTop: 8, marginBottom: 4 }}>{dayRangeLabel(g().newest, g().oldest)}</Text>
          <Each of={g().items} key={(t) => t.id}>
            {(t) => <TaskLine task={t()} onPress={props.onTask} />}
          </Each>
        </View>
          )}
        </Each>
        <If when={total() !== null && tasks().length < total()!}>
          <View style={{ alignSelf: "flex-start" }}>
            <Button testID="task-more" label={loading() ? L("Loading…", "读取中…") : L(`Load more (${total()! - tasks().length} left)`, `加载更多（还有 ${total()! - tasks().length} 个）`)} variant="secondary" disabled={loading()} onPress={() => void load(false)} />
          </View>
        </If>
      </View>
    </Scroll>
  );
}
