// A proposal with a schedule changes an automation. One without a schedule starts a task.
import { computed, effect, untracked, View, windowSize } from "nsh";
import type { Desk } from "../desk";
import { automationTitle, everyLabel, type HubEvent, type ProposalItem } from "../hub";
import { L } from "../i18n";
import { Card, colors, corner, dense, duration, focusRing, follow, Group, GroupHead, H, Icon, key, Row, RowLine, soft, T, V, well } from "../ui";

export function offersOf(e: HubEvent): ProposalItem[] {
  if (e.kind !== "proposals" && e.kind !== "menu") return [];
  if (e.items?.length) return e.items.filter((x) => x && Number.isSafeInteger(x.n) && x.n > 0 && typeof x.title === "string");
  // Older batches put titles only in the text, menus in options. Match by number, not position.
  const rows = new Map<number, ProposalItem>();
  const numbers = new Set((e.options ?? []).flatMap((o) => o.match(/^\s*(\d+)\b/)?.[1] ?? []));
  for (const raw of [...(e.options ?? []), ...e.text.split("\n")]) {
    const m = raw.replace(/\*\*/g, "").trim().match(/^(\d+)(?:[.、:：)]|\s)\s*(?:\[[\w-]+\]\s*)?(.+)$/);
    if (!m || !+m[1] || !Number.isSafeInteger(+m[1]) || rows.has(+m[1]) || numbers.size && !numbers.has(m[1])) continue;
    rows.set(+m[1], { n: +m[1], title: m[2].replace(/\\\s*$/, "").trim() });
  }
  return [...rows.values()];
}

const days = ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"];
const names = () => L("Mon Tue Wed Thu Fri Sat Sun", "一 二 三 四 五 六 日").split(" ");
const day = (i: number) => L(names()[i], `周${names()[i]}`);
const tomorrow = () => L("Tomorrow", "明天");
const today = () => L("Today", "今天");

/** Minutes into the primary's day and its weekday, Monday first. Some runtimes have no time-zone database. */
function local(tz?: string) {
  if (!tz) return;
  try {
    const parts = new Intl.DateTimeFormat("en-GB", { timeZone: tz, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date());
    const part = (type: string) => parts.find((x) => x.type === type)?.value ?? "";
    const at = days.indexOf(part("weekday").toUpperCase());
    if (at >= 0) return { at, minutes: Number(part("hour")) * 60 + Number(part("minute")) };
  } catch { /* Keep the schedule in words. */ }
}
function slots(every: string, now: ReturnType<typeof local>) {
  const m = every.trim().match(/^(daily|weekdays|weekly\s+([a-z]{3})[a-z]*)\s+(\d\d?):(\d\d)$/i);
  if (!m || +m[3] > 23 || +m[4] > 59) return;
  if (m[2] && !days.includes(m[2].toUpperCase())) return;
  const on = days.map((d, i) => m[2] ? d === m[2].toUpperCase() : m[1].toLowerCase() !== "weekdays" || i < 5);
  const time = `${m[3]}:${m[4]}`;
  // The runs of the next 7 days, in days from today: a time that has passed today comes again on day 7.
  const past = !now || now.minutes >= +m[3] * 60 + +m[4];
  const runs = Array.from({ length: 8 }, (_, i) => i).filter((i) => on[((now?.at ?? 6) + i) % 7] && (i ? i < 7 || past : !past));
  const first = runs[0]!;
  return { on, time, runs, first: !now ? "" : `${!first ? today() : first === 1 ? tomorrow() : day((now.at + first) % 7)} ${time}` };
}

/** A new interval starts at creation. For an existing automation we don't know its last run. */
function interval(x: ProposalItem) {
  const every = x.every?.trim();
  const m = (every === "hourly" ? "1h" : every)?.match(/^(\d+)([mhd])$/);
  if (!m || !+m[1]) return;
  const n = +m[1], minutes = n * (m[2] === "d" ? 1440 : m[2] === "h" ? 60 : 1);
  const unit = m[2] === "d" ? L("d", "天") : m[2] === "h" ? L("h", "小时") : L("min", "分钟");
  return { count: Math.floor(7 * 1440 / minutes), first: x.automation ? "" : L(`${n} ${unit} after setup`, `设置 ${n} ${unit}后`) };
}

export function Approved(props: { d: Desk; items: ProposalItem[] }) {
  const zone = () => props.d.settings.view()?.effective.tz;
  const schedule = (x: ProposalItem) => x.every && (slots(x.every, local(zone()))?.first || interval(x)?.first || everyLabel(x.every));
  return <Group testID="approved">
    <Each of={props.items} key={(x) => x.n}>{(x) =>
      <Row icon={x().every ? "automation" : "today"} title={x().title} sub={schedule(x())} lines={0} subLines={0} />}</Each>
  </Group>;
}

function Offer(props: { d: Desk; id: string; item: ProposalItem; on: boolean; disabled: boolean; toggle: () => void }) {
  const { d, item: x } = props;
  const mark = follow(() => props.on ? 1 : 0);
  const project = () => x.project ? d.projects.list().find((c) => c.slug === x.project)?.name ?? x.project : L("All projects", "所有项目");
  const schedule = computed(() => x.every ? slots(x.every, local(d.settings.view()?.effective.tz)) : null);
  const first = () => schedule()?.first || interval(x)?.first;
  const existing = () => d.settings.view()?.effective.routines.find((r) => r.name === x.automation);
  const name = () => existing() ? automationTitle(existing()!) : x.automation;
  const change = () => !x.every || !x.automation ? "" : existing()?.enabled === false && existing()?.every === x.every
    ? L("Already set up. Approval turns it on.", "已有这一条，批准后打开。")
    : L(`Updates “${name()}” on approval.`, `批准后更新「${name()}」。`);
  const when = () => [x.every && everyLabel(x.every), x.project || x.every ? project() : ""].filter(Boolean).join(" · ");
  const fact = (label: string, value: string) => <H gap={8}><T t="subh" c={colors.muted}>{label}</T><T t="subh" w={500} num align="right" style={{ flex: 1 }}>{value}</T></H>;
  return (
    <View testID={`proposal-${props.id}-${x.n}`} role="checkbox" accessibilityLabel={[x.title, when(), x.why, change()].filter(Boolean).join(" · ")}
      accessibilityState={{ checked: props.on, disabled: props.disabled }} onPress={props.disabled ? undefined : props.toggle}
      hoverStyle={props.disabled ? undefined : { backgroundColor: colors.codeFill }} activeStyle={props.disabled ? undefined : { backgroundColor: colors.wash }}
      focusStyle={focusRing(-3)} style={{ flexDirection: "row", padding: 16, gap: 14, transitionProperty: "background-color", transitionDuration: duration.quick }}>
      <RowLine inset={dense() ? 56 : 0} />
      <View style={{ width: dense() ? 24 : 32, height: dense() ? 24 : 32, borderRadius: dense() ? corner.icon : 16, alignItems: "center", justifyContent: "center", ...(props.on ? key() : well()) }}>
        <View style={{ opacity: mark }}><Icon name="check" size={dense() ? 16 : 20} weight={2.4} tint={colors.onAccent} /></View>
      </View>
      <V gap={5} style={{ flex: 1 }}>
        <H gap={6} style={{ flexWrap: "wrap" }}>
          <T t="title3" w={600} style={{ flexGrow: 1, flexShrink: 1 }}>{x.title.slice(0, 400)}</T>
          <If when={d.wide() && when()}><T t="subh" num c={colors.muted}>{when()}</T></If>
        </H>
        <If when={x.why}><T t={dense() ? "body" : "subh"} c={dense() ? colors.text : colors.muted}>{x.why?.slice(0, 800)}</T></If>
        <If when={d.wide()} else={<>
          <If when={schedule()}>{(s) => (
            <H gap={6} style={{ paddingVertical: 10 }}>
              <Each of={names()}>{(name, i) => <View style={{ flex: 1, maxWidth: 34, height: 34, alignItems: "center", justifyContent: "center", borderRadius: 17, ...(s().on[i()] ? well() : {}) }}>
                <T t="foot" w={s().on[i()] ? 600 : 400} c={s().on[i()] ? colors.text : colors.muted}>{name()}</T>
              </View>}</Each>
            </H>
          )}</If>
          <If when={x.project || x.every}>
            <V gap={4} style={{ paddingTop: 10 }}><RowLine />
              {fact(L("Project", "项目"), project())}
              <If when={x.every}>{fact(first() ? L("First run", "第一次") : L("Schedule", "时间"), first() || everyLabel(x.every ?? ""))}</If>
              <If when={change()}>{fact(L("Automation", "自动化"), change())}</If>
            </V>
          </If>
        </>}>
          <If when={change()}><T t="subh" c={colors.muted}>{change()}</T></If>
        </If>
      </V>
    </View>
  );
}

function Week(props: { d: Desk; items: ProposalItem[] }) {
  const tz = () => props.d.settings.view()?.effective.tz;
  const now = computed(() => local(tz()));
  const plan = computed(() => props.items.flatMap((item) => {
    const s = slots(item.every!, now());
    return s ? [{ ...s, item }] : [];
  }));
  const intervals = computed(() => props.items.flatMap((item) => {
    const s = interval(item);
    return s ? [{ ...s, item }] : [];
  }));
  // From today while something still runs today, else from tomorrow; day 7 beside today only for a time that has passed today.
  const columns = computed(() => {
    const runs = plan().flatMap((x) => x.runs), now = runs.includes(0);
    return Array.from({ length: 8 }, (_, i) => i).filter((i) => i ? i < 7 || !now || runs.includes(7) : now);
  });
  const count = () => plan().reduce((n, x) => n + x.runs.length, 0) + intervals().reduce((n, x) => n + x.count, 0);
  return <If when={plan().length || intervals().length}>
    <V testID="next-week" gap={12}>
      <V gap={2}>
        <T t="subh" c={colors.muted}>{L("Scheduled in the next 7 days", "接下来 7 天的定时运行")}{tz() ? ` · ${tz()}` : ""}</T>
        <T t="large" num>{L(`${count()} ${count() === 1 ? "run" : "runs"}`, `${count()} 次`)}</T>
      </V>
      <If when={plan().length && windowSize().width < 1060}>
        <Each of={plan()} key={(x) => x.item.n}>{(x) =>
          <H gap={8}><T t="row" style={{ flex: 1 }}>{x().item.title}</T><T t="subh" c={colors.muted}>{x().first || everyLabel(x().item.every!)}</T></H>}</Each>
      </If>
      <If when={plan().length && windowSize().width >= 1060}><H gap={6} style={{ alignItems: "stretch" }}>
        <Each of={columns()}>{(i) => {
          const at = () => ((now()?.at ?? 6) + i()) % 7;
          return <V gap={6} style={{ flex: 1 }}>
            <T t="cap" c={colors.muted} align="center">{now() && !i() ? today() : now() && i() === 1 ? tomorrow() : day(at())}</T>
            <V gap={4} style={{ flex: 1, minHeight: 64, borderRadius: corner.item, backgroundColor: colors.codeFill, padding: 4 }}>
              <Each of={plan().filter((x) => x.runs.includes(i()))} key={(x) => x.item.n}>{(x) =>
                <V gap={1} style={{ padding: 6, borderRadius: corner.icon, ...soft() }}>
                  <T t="cap" w={600} lines={2}>{x().item.title}</T>
                  <T t="cap" num c={colors.muted}>{x().time}</T>
                </V>}</Each>
            </V>
          </V>;
        }}</Each>
      </H></If>
      <Each of={intervals()} key={(x) => x.item.n}>{(x) =>
        <H gap={8}><T t="row" style={{ flex: 1 }}>{x().item.title}</T><T t="subh" c={colors.muted}>{x().first || everyLabel(x().item.every!)}</T></H>}</Each>
    </V>
  </If>;
}

export function Offers(props: { d: Desk; id: string; items: ProposalItem[]; selected: Set<number>; toggle: (n: number) => void; disabled: boolean }) {
  const d = props.d;
  effect(() => { if (props.items.some((x) => x.every) && !untracked(d.settings.view)) d.settings.load(); });
  const running = () => d.settings.view()?.effective.routines.filter((x) => x.task !== false && x.enabled) ?? [];
  const one = (x: ProposalItem) => <Offer d={d} id={props.id} item={x} on={props.selected.has(x.n)} disabled={props.disabled} toggle={() => props.toggle(x.n)} />;
  return <If when={d.wide()} else={<V gap={12}><Each of={props.items} key={(x) => x.n}>{(x) => <Card>{one(x())}</Card>}</Each></V>}>
    <Card><Each of={props.items} key={(x) => x.n}>{(x) => one(x())}</Each></Card>
    <If when={props.items.some((x) => x.every)}>
      <Week d={d} items={props.items.filter((x) => x.every && props.selected.has(x.n))} />
      <If when={running().length}>
        <V gap={8}><GroupHead title={L("Running automatically", "已经在自己跑的")} />
          <H gap={10} style={{ flexWrap: "wrap" }}>
            <Each of={running().slice(0, 3)} key={(r) => r.name}>{(r) =>
              <View role="button" accessibilityLabel={automationTitle(r())} onPress={() => d.open({ name: "automation", id: r().name })} hoverStyle={{ opacity: 0.86 }} activeStyle={{ opacity: 0.7 }} focusStyle={focusRing()} style={{ flexGrow: 1, flexBasis: 140 }}>
                <Card><V style={{ paddingHorizontal: 14, paddingVertical: 10 }}><T t="row" lines={1}>{automationTitle(r())}</T><T t="subh" c={colors.muted}>{everyLabel(r().every)}</T></V></Card>
              </View>}</Each>
          </H>
        </V>
      </If>
    </If>
  </If>;
}
