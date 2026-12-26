// 今天: what waits for the owner, what went wrong, what is under way and what came out of it, in that order. On a phone a
// page; in a window the list beside what is picked in it.
import { effect, platform, View } from "nsh";
import { type Block, readBlocks } from "../blocks";
import type { Desk, Route, Waiting } from "../desk";
import { activityLine, cardText, choicesOf, type HubEvent, isQueued, recommended, type TaskInfo } from "../hub";
import { L, lang } from "../i18n";
import { askLine, optionText } from "../message";
import { ago, since } from "../parts";
import { skillSummary } from "../skills";
import { headline, type Problem, problems, results } from "../today";
import { BarButton, Button, colors, dense, focusRing, Group, H, Icon, type IconName, ListColumn, ListGroup, ListRow, Live, Ring, Row, Screen, T } from "../ui";

const KIND: Record<string, IconName> = { decision: "today", menu: "noob", proposals: "noob", login: "lock" };
/** What a waiting card asks, in one line, and a second line where it says more. */
export function asks(w: Waiting): { title: string; sub: string; icon: IconName } {
  const e = w.event, items = e?.items ?? [];
  const icon = /\bPR\b|pull request/i.test(w.question ?? "") ? "merge" : KIND[e?.kind ?? w.kind ?? "decision"] ?? "today";
  if (items.length) return { icon: "noob", title: L(`Noob would like to do ${items.length === 1 ? "this" : `these ${items.length} things`}`, `Noob 想做这 ${items.length} 件事`), sub: items.map((i) => i.title).join(L(", ", "，")) };
  const text = cardText(e?.text ?? ""), lines = text.split("\n").map(askLine).filter(Boolean);
  const title = w.question || lines[0] || w.id;
  return { icon, title, sub: lines.find((l) => l !== title && !title.startsWith(l) && !/^\*?[DLP]-/.test(l)) ?? "" };
}
const model = (d: Desk) => {
  effect(() => { if (d.skills.pending()) d.skills.open(); }); // a waiting change is named by its skill
  const s = d.hub.status;
  const wrong = () => problems(s());
  const queued = () => (s()?.recent ?? []).filter((t) => isQueued(t.state));
  const running = () => s()?.active ?? [];
  const done = () => results(s());
  const today = () => done().filter((t) => new Date(t.updated ?? 0).toDateString() === new Date().toDateString()).length;
  const top = () => headline(d.waits(), wrong().length);
  const day = () => new Date().toLocaleDateString(lang() === "zh" ? "zh-CN" : "en-US", { weekday: "long" });
  const sub = () => [day(), running().length ? L(`${running().length} running`, `${running().length} 件在做`) : "", queued().length ? L(`${queued().length} in line`, `${queued().length} 件排队`) : ""].filter(Boolean).join(L(" · ", " · "));
  return { s, wrong, queued, running, done, today, title: () => (s() ? top() : L("Loading…", "读取中…")), sub };
};
export const skillLine = (d: Desk) => { const n = d.skills.pending(); return L(`${n} skill ${n === 1 ? "change waits" : "changes wait"} for your word`, `${n} 条 Skill 改动等你确认`); };
/** The change to a skill that has waited longest, and what it says. */
export const change = (d: Desk) => { const s = d.skills.list()?.find((x) => x.pending); return s && { route: { name: "change", id: s.id, version: s.pending } as Route, sub: `${s.name}${L(": ", "：")}${skillSummary(s)}` }; };
export const step = (t: TaskInfo) => { const a = activityLine(t.activity); return t.activity?.command ? { text: t.activity.command, mono: true } : a ? { text: a.text, mono: false } : null; };
const warn = (p: Problem) => <Icon name="warning" size={dense() ? 18 : 23} weight={2} tint={p.tone === "danger" ? colors.danger : colors.warn} />;
const ring = () => <Ring size={dense() ? 17 : 20} />;
const mark = (name: IconName) => <Icon name={name} size={dense() ? 17 : 20} weight={2} tint={colors.muted} />;

// ---------------------------------------------------------------- a phone

export type Compare = Extract<Block, { type: "compare" }>;
/** An option in words, without its letter. */
export const answerLabel = (e: HubEvent, c: string) => optionText(e, c).replace(/^\s*[A-Z]\s*[:：.、)]\s*/, "");
/** The first thing that waits, opened up: the question large, the proof as figures, the answer under the thumb. */
function First(props: { desk: Desk; w: Waiting }) {
  const d = props.desk, a = () => asks(props.w);
  const e = () => props.w.event;
  const best = () => { const x = e(); if (!x || x.kind !== "decision") return null; const c = choicesOf(x); return c.find((k) => k === recommended(x)) ?? null; };
  const figures = () => readBlocks(e()?.blocks).blocks.find((b): b is Compare => b.type === "compare");
  const route = (): Route => ({ name: "card", id: props.w.id });
  const label = (c: string) => answerLabel(e()!, c);
  return (
    <View testID={`first-${props.w.id}`} style={{ gap: 14, paddingTop: 18, paddingHorizontal: 16, paddingBottom: 16 }}>
      <View role="button" accessibilityLabel={a().title} onPress={() => d.pick(route())} activeStyle={{ opacity: 0.8 }} focusStyle={focusRing()} style={{ gap: 12 }}>
        <T t="title2" c={colors.onYou} lines={4}>{a().title}</T>
        <If when={figures()} else={<If when={a().sub}><T t="subh" c={colors.onYou} lines={3}>{a().sub}</T></If>}>{(f) => <Figures of={f()} />}</If>
      </View>
      <H gap={10}>
        <If when={best()} else={<Button testID="first-open" size="lg" variant="onYou" grow label={L("Take a look", "看看")} onPress={() => d.pick(route())} />}>
          {(c) => <>
            <Button testID="first-yes" size="lg" variant="onYou" grow label={label(c())} onPress={() => d.answer(props.w.id, c())} />
            <Button testID="first-open" size="lg" variant="youLine" label={L("See why", "看依据")} onPress={() => d.pick(route())} />
          </>}
        </If>
      </H>
    </View>
  );
}
/** "50 / 50" as the number to show large and what follows it. */
export const figure = (v: string | number, unit?: string) => { const [, n, rest] = String(v).match(/^([\d.,%+-]+)\s*(.*)$/) ?? ["", String(v), ""]; return { n, rest: [rest, unit].filter(Boolean).join(" ") }; };
/** The first row of a comparison, its numbers large. */
function Figures(props: { of: Compare }) {
  const r = props.of.rows[0], cut = (v: string | number) => figure(v, r.unit);
  const one = (v: string | number, label: string, dim?: boolean) => (
    <H gap={7} style={{ alignItems: "baseline", flexShrink: 1 }}>
      <T w={700} num lines={1} c={colors.onYou} style={{ fontSize: 40, lineHeight: 44, letterSpacing: -1, opacity: dim ? 0.86 : 1 }}>{cut(v).n}</T>
      <T t="subh" c={colors.onYou} lines={1}>{[cut(v).rest, label].filter(Boolean).join(" ")}</T>
    </H>
  );
  return <H gap={24} style={{ alignItems: "baseline" }}>{one(r.from, props.of.from, true)}{one(r.to, props.of.to)}</H>;
}

export function TodayPage(props: { desk: Desk }) {
  const d = props.desk, m = model(d);
  const rest = () => d.waiting().slice(1);
  return (
    <Screen testID="today" root head="huge" title={L("Today", "今天")} heading={m.title()} sub={m.sub()} actions={<><BarButton testID="search" icon="search" label={L("Search", "搜索")} onPress={d.search} /><If when={platform.os === "web"}><BarButton testID="settings" icon="settings" label={L("Settings", "设置")} onPress={() => d.openSettings()} /></If></>}>
      <If when={d.waits()}>
        <Group you testID="needs-you">
          <If when={d.waiting()[0]}>{(w) => <Each of={[w()]} key={(x) => x.id}>{(x) => <First desk={d} w={x()} />}</Each>}</If>
          <Each of={rest()} key={(w) => w.id}>
            {(w) => <Row you testID={`waits-${w().id}`} icon={asks(w()).icon} title={asks(w()).title} w={600} sub={asks(w()).sub} minHeight={64} onPress={() => d.pick({ name: "card", id: w().id })} />}
          </Each>
          <If when={d.skills.pending()}><Row you testID="skill-changes" icon="skill" title={skillLine(d)} w={600} sub={change(d)?.sub} minHeight={64} onPress={() => d.pick(change(d)?.route ?? { name: "skills" })} /></If>
        </Group>
      </If>
      <If when={m.wrong().length}>
        <Group title={L("Went wrong", "出了问题")} testID="problems">
          <Each of={m.wrong()} key={(p) => p.id}>{(p) => <Row testID={`problem-${p().id}`} lead={warn(p())} title={p().title} sub={p().detail} go={!!p().route} onPress={p().route && (() => d.pick(p().route!))} />}</Each>
        </Group>
      </If>
      <If when={m.running().length || m.queued().length}>
        <Group title={L("Under way", "进行中")} testID="under-way">
          <Each of={m.running()} key={(t) => t.id}>
            {(t) => <Row testID={`running-${t().id}`} lead={ring()} title={t().title} sub={step(t()) ? <Live mono={step(t())!.mono}>{step(t())!.text}</Live> : t().host} trail={since(t().started)} go onPress={() => d.pick({ name: "task", id: t().id })} />}
          </Each>
          <Each of={m.queued()} key={(t) => t.id}>{(t) => <Row testID={`queued-${t().id}`} lead={mark("clock")} title={t().title} trail={L("in line", "排队")} go onPress={() => d.pick({ name: "task", id: t().id })} />}</Each>
        </Group>
      </If>
      <If when={m.s()}>
        <Group title={L("Done", "已完成")} trailing={m.today() ? L(`${m.today()} today`, `今天 ${m.today()}`) : undefined} testID="results">
          <Each of={m.done().slice(0, 3)} key={(t) => t.id}>{(t) => <Row testID={`done-${t().id}`} lead={mark("check")} title={t().title} trail={ago(t().updated)} go onPress={() => d.pick({ name: "task", id: t().id })} />}</Each>
          <Row testID="open-tasks" icon="layers" title={L("All tasks", "全部任务")} go onPress={() => d.open({ name: "tasks" })} />
          <Row testID="open-reports" icon="document" title={L("Reports", "报告")} go onPress={() => d.open({ name: "reports" })} />
        </Group>
      </If>
    </Screen>
  );
}

// ---------------------------------------------------------------- a window's middle column

export function TodayList(props: { desk: Desk }) {
  const d = props.desk, m = model(d);
  const row = (r: Route) => ({ selected: d.selected(r), onPress: () => d.pick(r) });
  return (
    <ListColumn testID="today-list" title={L("Today", "今天")} big={m.title()} sub={m.sub()} bar={<BarButton testID="search" icon="search" label={L("Search", "搜索")} shortcut="⌘K" onPress={d.search} />}>
      <If when={d.waits()}>
        <ListGroup you testID="needs-you">
          <Each of={d.waiting()} key={(w) => w.id}>{(w) => <ListRow you testID={`waits-${w().id}`} icon={asks(w()).icon} title={asks(w()).title} sub={asks(w()).sub} {...row({ name: "card", id: w().id })} />}</Each>
          <If when={d.skills.pending()}><ListRow you testID="skill-changes" icon="skill" title={skillLine(d)} sub={change(d)?.sub} {...row(change(d)?.route ?? { name: "skills" })} /></If>
        </ListGroup>
      </If>
      <If when={m.wrong().length}>
        <ListGroup title={L("Went wrong", "出了问题")} testID="problems">
          <Each of={m.wrong()} key={(p) => p.id}>{(p) => <ListRow testID={`problem-${p().id}`} lead={warn(p())} title={p().title} sub={p().detail} {...(p().route ? row(p().route!) : {})} />}</Each>
        </ListGroup>
      </If>
      <If when={m.running().length || m.queued().length}>
        <ListGroup title={L("Under way", "进行中")} testID="under-way">
          <Each of={m.running()} key={(t) => t.id}>{(t) => <ListRow testID={`running-${t().id}`} lead={ring()} title={t().title} sub={step(t()) ? <Live mono={step(t())!.mono}>{step(t())!.text}</Live> : t().host} trail={since(t().started)} {...row({ name: "task", id: t().id })} />}</Each>
          <Each of={m.queued()} key={(t) => t.id}>{(t) => <ListRow testID={`queued-${t().id}`} lead={mark("clock")} title={t().title} trail={L("in line", "排队")} {...row({ name: "task", id: t().id })} />}</Each>
        </ListGroup>
      </If>
      <If when={m.s()}>
        <ListGroup title={L("Done", "已完成")} trailing={m.today() ? L(`${m.today()} today`, `今天 ${m.today()}`) : undefined} testID="results">
          <Each of={m.done()} key={(t) => t.id}>{(t) => <ListRow testID={`done-${t().id}`} lead={mark("check")} title={t().title} trail={ago(t().updated)} {...row({ name: "task", id: t().id })} />}</Each>
          <ListRow testID="open-tasks" icon="layers" title={L("All tasks", "全部任务")} w={400} {...row({ name: "tasks" })} />
          <ListRow testID="open-reports" icon="document" title={L("Reports", "报告")} w={400} {...row({ name: "reports" })} />
        </ListGroup>
      </If>
    </ListColumn>
  );
}
/** What the last column opens with: what waits, else what runs, else what was finished last. */
export const firstToday = (d: Desk): Route | null => {
  const m = model(d), w = d.waiting()[0];
  if (w) return { name: "card", id: w.id };
  if (d.skills.pending()) return change(d)?.route ?? null;
  const t = m.running()[0] ?? m.done()[0];
  return t ? { name: "task", id: t.id } : null;
};
