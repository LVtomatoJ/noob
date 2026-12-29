// A task opened from a project or the main conversation keeps its own set of neighbours.
// All data is already on the device. Following a link must not fetch another page of history.
import { cleanup, computed, effect, View, type ViewRef } from "nsh";
import { bare, type Channel } from "../channels";
import type { Desk } from "../desk";
import type { TaskInfo } from "../hub";
import { L } from "../i18n";
import { ago, since, stateText } from "../parts";
import { BarButton, ListColumn, ListGroup, ListRow, Ring, Row, TaskMark } from "../ui";

/** A deep selection in a long queue can be offscreen when the list first narrows. */
export function TaskPick(props: Parameters<typeof ListRow>[0] & { table?: boolean }) {
  let row: ViewRef | undefined;
  effect(() => {
    if (!props.selected) return;
    const frame = requestAnimationFrame(() => row?.reveal({ vertical: "nearest", animated: false }));
    cleanup(() => cancelAnimationFrame(frame));
  });
  return <View ref={row}>{props.table ? <Row {...props} /> : <ListRow {...props} />}</View>;
}

export function TaskSteps(props: { desk: Desk; rows: TaskInfo[]; id?: string; pick: (task: TaskInfo) => void }) {
  const index = () => props.rows.findIndex((t) => t.id === props.id);
  const step = (by: number) => { const i = index(), t = props.rows[i + by]; if (i >= 0 && t) props.pick(t); };
  const nav = props.desk.workspace.navigation;
  effect(() => {
    if (!props.id || props.rows.length <= 1) return;
    nav.set({ id: props.id, step });
    cleanup(() => nav.set(null));
  });
  return (
    <If when={props.rows.length > 1 && index() >= 0}>
      <BarButton testID="previous-task" icon="chevron-up" label={L("Previous task", "上一个任务")} disabled={index() === 0} onPress={() => step(-1)} />
      <BarButton testID="next-task" icon="chevron-down" label={L("Next task", "下一个任务")} disabled={index() + 1 === props.rows.length} onPress={() => step(1)} />
    </If>
  );
}

function inChat(d: Desk) {
  const status = d.hub.status(), order = new Map<string, number>();
  for (const [i, e] of d.hub.events().entries()) {
    if (e.thread || e.channel) continue;
    if (e.ref) order.set(e.ref, i);
    if (e.re) order.set(e.re, i);
    for (const id of e.text.match(/\bT-[A-Z]?\d{4,}\b/g) ?? []) order.set(id, i);
  }
  const tasks = new Map<string, TaskInfo>();
  for (const t of status?.recent ?? []) tasks.set(t.id, t);
  for (const t of status?.active ?? []) tasks.set(t.id, { ...t, state: "active" });
  const index = (t: TaskInfo) => Math.max(order.get(t.id) ?? -1, order.get(t.message ?? "") ?? -1);
  return [...tasks.values()].filter((t) => index(t) >= 0).sort((a, b) => index(b) - index(a));
}

export function RelatedTasks(props: { desk: Desk; project?: Channel; id: string; pick: (id: string) => void }) {
  const d = props.desk, c = () => props.project;
  const nearby = computed(() => {
    const project = c();
    if (!project) return inChat(d);
    const source = d.workspace.projectRows();
    return source?.slug === project.slug ? source.rows : [];
  });
  const rows = computed(() => {
    const project = c(), list = nearby();
    // An old link may be outside the recent window. Keep its place even then.
    if (list.some((t) => t.id === props.id)) return list;
    const t = project?.items.find((i) => i.id === props.id);
    return [{ id: props.id, title: t?.title ?? props.id, state: t?.state, updated: t?.updated, agent: "" }, ...list];
  });
  const pick = (t: TaskInfo) => props.pick(t.id);
  const label = (t: TaskInfo) => t.state ? stateText(t.state) : "";
  return (
    <ListColumn testID="related-tasks" title={c()?.name ?? L("Chat", "对话")} {...d.workspace.scroll(`related:${c()?.slug ?? ""}`)}
      bar={<TaskSteps desk={d} rows={rows()} id={props.id} pick={pick} />}>
      <ListGroup title={c() ? L("Project tasks", "项目任务") : L("Tasks from this chat", "对话里的任务")}>
        <Each of={rows()} key={(t) => t.id}>{(t) =>
          <TaskPick testID={`related-${t().id}`} title={c() ? bare(t().title, c()!.name) : t().title} lines={2} sub={label(t())}
            lead={t().state === "active" ? <Ring size={17} /> : <TaskMark state={t().state} label={label(t())} />}
            trail={t().state === "active" ? since(t().started) : ago(t().updated)} selected={t().id === props.id} onPress={() => pick(t())} />
        }</Each>
      </ListGroup>
    </ListColumn>
  );
}
