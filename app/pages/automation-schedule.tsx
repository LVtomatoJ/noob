// How a schedule reads, the days it lands on and the controls to change it.
import { computed, reduceMotion, Scroll, type ScrollRef, signal, View } from "nsh";
import { everyLabel } from "../hub";
import { L } from "../i18n";
import { Dropdown } from "../parts";
import { colors, corner, dense, Dot, duration, focusRing, H, hovered, Icon, Input, NumberField, Ring, Segmented, soft, T, V, well } from "../ui";
import { clockOf, DAYS, everyOf, type FleetClock, KINDS, type Plan, UNITS } from "./automation-time";

const timeLabel = () => L("Time", "几点");
export const byPrimary = () => L("By the primary machine’s clock", "按主控机的时间");
const hours = (c: FleetClock) => Math.abs(Math.round(c.behind * 4) / 4);
export const zoneNote = (c: FleetClock) => !c.known ? L(`Schedule in ${c.zone} · Dates in device time`, `计划按 ${c.zone} 时间，日期按本机时间`) : !c.zone ? "" : !hours(c) ? byPrimary()
  : L(`${byPrimary()}, ${hours(c)} h ${c.behind > 0 ? "behind" : "ahead of"} here`, `${byPrimary()}，比这里${c.behind > 0 ? "慢" : "快"} ${hours(c)} 小时`);
export const reads = (p: Plan) => {
  const every = everyOf(p);
  if (p.kind === "other") return L("Unknown schedule", "看不懂这个时间");
  if (!every) return L("Enter a time", "请填写时间");
  const words = everyLabel(every);
  return L(`Runs ${words[0].toLowerCase()}${words.slice(1)}`, words + (p.kind === "every" ? "一次" : " 开始"));
};

export function Days(props: { clock: FleetClock; every: string; next?: number; now: number; running: boolean }) {
  const days = computed(() => props.clock.ahead(props.every, props.next, props.now));
  return (
    <H testID="next-days" style={{ borderRadius: corner.dialog - 4, padding: 3, ...well() }}>
      <Each of={days()} key={(_, i) => i}>
        {(x, index) => (
          <V gap={4} testID={`next-day-${index()}`} style={{ flex: 1, minHeight: dense() ? 58 : 50, alignItems: "center", justifyContent: "center", borderRadius: 15, ...(x().time ? soft() : {}) }}>
            <T t="cap" w={index() && !x().time ? 500 : 700} c={index() && !x().time ? colors.muted : colors.text} lines={1}>{x().day}</T>
            <If when={dense() && x().time} else={
              <View accessibilityLabel={x().time || undefined} style={{ height: 16, justifyContent: "center" }}>
                <If when={x().next} else={<If when={!index() && props.running} else={<Dot c={x().time ? colors.text : colors.faint} size={x().time ? 7 : 4} />}><Ring size={14} /></If>}>
                  <Icon name="flag" tint={colors.text} size={14} weight={2.4} />
                </If>
              </View>
            }><T t="row" w={600} num lines={1}>{x().time}</T></If>
          </V>
        )}
      </Each>
    </H>
  );
}

function Week(props: { plan: Plan; pick: (day: string) => void }) {
  const picked = (day: string) => props.plan.kind === "daily" || (props.plan.kind === "weekdays" ? !["SAT", "SUN"].includes(day) : props.plan.kind === "weekly" && props.plan.day === day);
  return (
    <H testID="schedule-day" style={{ borderRadius: 18, padding: 3, flexWrap: "wrap", ...well() }}>
      <Each of={DAYS()} key={(day) => day[0]}>
        {(day) => {
          const on = () => picked(day()[0]);
          return (
            <View testID={`day-${day()[0]}`} role="button" accessibilityLabel={day()[1]} accessibilityState={{ selected: on() }}
              onPress={() => props.pick(day()[0])} hoverStyle={on() ? undefined : hovered()} activeStyle={{ opacity: 0.7 }} focusStyle={focusRing(-2)}
              style={{ flex: 1, minWidth: dense() ? 36 : 44, minHeight: dense() ? 58 : 46, borderRadius: 15, justifyContent: "center", alignItems: "center", gap: 2,
                transitionProperty: "background-color", transitionDuration: reduceMotion() ? 0 : duration.quick, ...(on() ? soft() : {}) }}>
              <T t={dense() ? "cap" : "subh"} w={on() ? 700 : 500} c={on() ? colors.text : colors.muted}>{day()[1].slice(0, 3)}</T>
              <If when={dense() && on() && clockOf(props.plan.time)}><T num t="row" w={600}>{clockOf(props.plan.time)}</T></If>
            </View>
          );
        }}
      </Each>
    </H>
  );
}

const pad = (n: number) => String(n).padStart(2, "0");
/** A native scroll view snaps to one row. Padding leaves room to put both ends in the middle. */
function Wheel(props: { hour?: boolean; value: number; set: (n: number) => void; type: () => void }) {
  const label = () => props.hour ? L("Hour", "小时") : L("Minute", "分钟");
  const count = props.hour ? 24 : 60, start = props.value, values = Array.from({ length: count + 4 }, (_, i) => (i + count - 2) % count);
  let scroll: ScrollRef | undefined;
  const choose = (i: number) => {
    if (i < 0 || i >= values.length) return;
    props.set(values[i]);
    if (i < 2 || i >= count + 2) scroll?.scrollTo({ y: (values[i] + 2) * 44, animated: false });
  };
  return (
    <Scroll testID={props.hour ? "hours" : "minutes"} ref={scroll} scrollbar={false} contentOffset={{ y: (start + 2) * 44 }} snapToInterval={44} decelerationRate="fast" bounces={false}
      onScrollEnd={({ offset }) => choose(Math.round(offset.y / 44))} style={{ height: 186, width: 96 }} contentStyle={{ paddingVertical: 71 }} fadingEdgeLength={62}>
      <Each of={values} key={(_, i) => i}>
        {(n, i) => {
          const on = () => props.value === n();
          return (
            <View role="button" accessibilityLabel={on() ? L(`Type time, ${label()} ${pad(n())}`, `输入时间，${label()} ${pad(n())}`) : `${label()} ${pad(n())}`} accessibilityState={{ selected: on() }}
              onPress={() => { if (on()) props.type(); else { choose(i()); scroll?.scrollTo({ y: (n() + 2) * 44, animated: !reduceMotion() }); } }}
              activeStyle={{ opacity: 0.65 }} focusStyle={focusRing(-2)} style={{ height: 44, alignItems: "center", justifyContent: "center" }}>
              <T t={on() ? "title" : "title3"} w={on() ? 700 : 400} c={on() ? colors.text : colors.muted} num>{pad(n())}</T>
            </View>
          );
        }}
      </Each>
    </Scroll>
  );
}

function Time(props: { value: string; onChange: (v: string) => void }) {
  const typing = signal(false), parts = () => (clockOf(props.value) || "09:00").split(":").map(Number);
  return (
    <If when={!dense() && !typing()} else={
      <H gap={8}>
        <T t="row" c={colors.muted}>{timeLabel()}</T>
        <Input testID="schedule-time" accessibilityLabel={timeLabel()} placeholder="09:00" autoComplete="off" autoFocus={typing()} value={props.value} onChange={props.onChange} style={{ width: dense() ? 80 : 110 }} />
      </H>
    }>
      <H style={{ height: 186, justifyContent: "center", borderRadius: corner.card, ...well() }}>
        <View style={{ position: "absolute", left: 5, right: 5, top: 69, height: 48, borderRadius: 16, ...soft() }} />
        <Wheel hour value={parts()[0]} type={() => typing.set(true)} set={(n) => props.onChange(`${pad(n)}:${pad(parts()[1])}`)} />
        <T t="title">{":"}</T>
        <Wheel value={parts()[1]} type={() => typing.set(true)} set={(n) => props.onChange(`${pad(parts()[0])}:${pad(n)}`)} />
      </H>
    </If>
  );
}

export function Schedule(props: { plan: Plan; onChange: (p: Plan) => void; creating?: boolean; zone?: string }) {
  const p = () => props.plan;
  const set = (change: Partial<Plan>) => props.onChange({ ...p(), ...change });
  const name = (list: [string, string][], id: string) => list.find((x) => x[0] === id)?.[1] ?? id;
  const pick = (list: [string, string][], prefix: string) => list.map(([id, label]) => ({ id, label, testID: `${prefix}-${id}` }));
  const full = () => props.creating || !dense();
  const options = () => KINDS().map(([value], i) => ({ value, label: [L("Daily", "每天"), L("Weekdays", "工作日"), L("Weekly", "每周"), L("Interval", dense() ? "每隔一段时间" : "每隔")][i], testID: `kind-${value}` }));
  const hint = () => p().kind === "other" ? L("The primary can’t read this schedule. Pick one here.", "主控机看不懂这个时间，请重新选择。")
    : !everyOf(p()) ? L("Write the time like 09:00.", "时间请写成 09:00 这样。")
    : p().kind === "every" && !props.creating ? L("From the last run", "从上次运行算起") : props.creating ? "" : props.zone ?? "";
  return (
    <V gap={12}>
      <If when={full() && (p().kind === "weekly" || (dense() && p().kind !== "every"))}>
        <Week plan={p()} pick={(day) => set({ kind: "weekly", day })} />
      </If>
      <H gap={8} style={{ flexWrap: "wrap" }}>
        <If when={full()} else={
          <Dropdown testID="schedule-kind" hideLabel label={L("Runs", "运行")} value={p().kind === "other" ? p().raw : name(KINDS(), p().kind)} options={pick(KINDS(), "kind")} selected={p().kind} onPick={(kind) => set({ kind: kind as Plan["kind"] })} />
        }>
          <View testID="schedule-kind" style={{ flex: 1, minWidth: dense() ? 300 : "100%" }}>
            <Segmented label={L("How often", "多久运行一次")} fill options={options()} value={p().kind} onChange={(kind) => set({ kind })} />
          </View>
        </If>
        <If when={p().kind === "every"}>
          <NumberField testID="schedule-n" accessibilityLabel={L("How many", "间隔多少")} value={p().n} min={1} max={999} onChange={(n) => set({ n: Math.round(n) })} />
          <Dropdown testID="schedule-unit" label={L("Unit", "单位")} value={name(UNITS(), p().unit)} options={pick(UNITS(), "unit")} selected={p().unit} onPick={(unit) => set({ unit: unit as Plan["unit"] })} />
        </If>
        <If when={!full() && p().kind === "weekly"}>
          <Dropdown testID="schedule-day" hideLabel label={L("Day", "哪天")} value={name(DAYS(), p().day)} options={pick(DAYS(), "day")} selected={p().day} onPick={(day) => set({ day })} />
        </If>
        <If when={p().kind !== "every" && p().kind !== "other"}>
          <View style={{ width: dense() ? undefined : "100%" }}><Time value={p().time} onChange={(time) => set({ time })} /></View>
        </If>
        <If when={hint()}><T t="foot" c={!everyOf(p()) || p().kind === "other" ? colors.warn : colors.muted} align={dense() ? "right" : undefined} style={{ flexGrow: 1 }}>{hint()}</T></If>
      </H>
    </V>
  );
}
