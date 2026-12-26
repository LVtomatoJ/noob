// The clock on the primary and the schedule the owner is editing.
import { type Automation, dateTimeOf, timeOf } from "../hub";
import { L } from "../i18n";
import { nextRun, validEvery } from "../schedule";

/** A schedule as its editor holds it. "other": a form the primary does not know, kept as it was written. */
export type Plan = { kind: "every" | "daily" | "weekdays" | "weekly" | "other"; n: number; unit: "m" | "h" | "d"; day: string; time: string; raw: string };
export const DAYS = (): [string, string][] => [["MON", L("Monday", "周一")], ["TUE", L("Tuesday", "周二")], ["WED", L("Wednesday", "周三")], ["THU", L("Thursday", "周四")], ["FRI", L("Friday", "周五")], ["SAT", L("Saturday", "周六")], ["SUN", L("Sunday", "周日")]];
export const KINDS = (): [Plan["kind"], string][] => [["daily", L("Every day", "每天")], ["weekdays", L("On weekdays", "工作日")], ["weekly", L("Every week", "每周")], ["every", L("At an interval", "每隔一段时间")]];
export const UNITS = (): [Plan["unit"], string][] => [["m", L("minutes", "分钟")], ["h", L("hours", "小时")], ["d", L("days", "天")]];

/** Reads the forms the primary runs (src/schedule.ts `validEvery`); it never runs any other. */
export function planOf(every: string): Plan {
  const plan: Plan = { kind: "other", n: 1, unit: "h", day: "MON", time: "09:00", raw: every }, e = every.trim();
  if (!validEvery(e)) return plan;
  const gap = e === "hourly" ? ["", "1", "h"] : e.match(/^(\d+)([mhd])$/);
  if (gap) return { ...plan, kind: "every", n: Number(gap[1]), unit: gap[2] as Plan["unit"] };
  const at = e.match(/^(daily|weekdays|weekly\s+([A-Za-z]{3})\S*)\s+((?:[01]?\d|2[0-3]):[0-5]\d)$/), day = at?.[2]?.toUpperCase();
  if (!at || (day && !DAYS().some((d) => d[0] === day))) return plan;
  return { ...plan, kind: day ? "weekly" : (at[1] as Plan["kind"]), day: day ?? plan.day, time: clockOf(at[3]) };
}
/** Whether days tell its slots apart. One that runs every day, or many times a day, has the same to say about each. */
export const skipsDays = (p: Plan) => p.kind === "weekdays" || p.kind === "weekly" || (p.kind === "every" && p.unit === "d" && p.n > 1);
/** "9", "930", "9：30" → "09:30"; "" when it is no time of day. */
export function clockOf(text: string): string {
  const m = text.trim().replace("：", ":").match(/^(\d{1,2}?):?(\d\d)?$/);
  return m && Number(m[1]) < 24 && Number(m[2] ?? 0) < 60 ? `${m[1].padStart(2, "0")}:${m[2] ?? "00"}` : "";
}
/** The plan as the settings keep it; "" while its time is not one. */
export function everyOf(p: Plan): string {
  if (p.kind === "every") return validEvery(`${p.n}${p.unit}`) ? `${p.n}${p.unit}` : "";
  if (p.kind === "other") return p.raw;
  const time = clockOf(p.time);
  return time && (p.kind === "weekly" ? `weekly ${p.day} ${time}` : `${p.kind} ${time}`);
}

const DAY = 86_400_000;
/** A start this fresh has not been reported yet: it is due, not missed. */
const SOON = 2 * 60_000;
const dateNumber = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY;
const short = (d: Date) => DAYS()[(d.getDay() + 6) % 7][1].slice(0, 3);

/** The primary's scheduler reads local Date fields. Give it the same fields on a device in another zone. */
export function fleetClock(tz?: string) {
  let format: Intl.DateTimeFormat | undefined, known = true;
  try {
    if (tz && tz !== new Intl.DateTimeFormat().resolvedOptions().timeZone)
      format = new Intl.DateTimeFormat("en-GB", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
  } catch { known = false; }
  const wall = (ms: number) => {
    if (!format) return new Date(ms);
    const p = Object.fromEntries(format.formatToParts(ms).map(({ type, value }) => [type, Number(value)]));
    return new Date(p.year, p.month - 1, p.day, p.hour, p.minute, p.second, ms % 1000);
  };
  const instant = (d: Date) => {
    // The offset may be different at the next slot, on the other side of a clock change.
    const guess = +d + (+d - +wall(+d));
    const exact = guess + (+d - +wall(guess));
    return +wall(exact) === +d ? exact : Math.max(guess, exact);
  };
  const following = (every: string, ms: number) => {
    if (!known) return;
    const gap = planOf(every).kind === "every";
    const base = gap ? new Date(ms) : wall(ms);
    const slot = nextRun(every, base.toISOString(), base);
    return slot ? (gap ? Date.parse(slot) : instant(new Date(slot))) : undefined;
  };
  /** When one next starts; undefined where nobody can say. The primary answers "now" for one it takes to be due, which one that other machines start stays
   *  for ever, and it reports a run with nothing to do only minutes later. So a time gone by is worked out again, unless the primary is about to start it.
   *  `seen`: a start the primary has not reported. */
  const starts = (a: Pick<Automation, "every" | "last" | "next" | "each" | "custom" | "builtin">, now: number, online = true, seen = "") => {
    const said = Date.parse(a.next ?? ""), plan = planOf(a.every);
    if (!online) return;
    if (said > now) return said;
    // Its own are those it has started before and those made in the app or shipped. It starts them as soon as they are due, also for a time it slept through.
    const own = !a.each && (a.last || a.custom || a.builtin);
    if (own && said > now - SOON) return said;
    if (own && a.last && !a.next && following(a.every, Date.parse(a.last))! <= now) return now; // just switched on: it has not answered yet
    if (plan.kind !== "every") return said > now - SOON && following(a.every, said - 1) === said ? said : following(a.every, now);
    const gap = plan.n * { m: 60_000, h: 3_600_000, d: DAY }[plan.unit], due = Date.parse(a.last ?? seen) + gap;
    if (a.each || !due) return;
    return due > now - SOON ? due : due + Math.ceil((now - due) / gap) * gap;
  };
  const at = (ms: number, now: number) => {
    const d = wall(ms), today = wall(now), days = dateNumber(d) - dateNumber(today), far = days > 7 || days < -1;
    const day = days === 0 ? L("Today", "今天") : days === 1 ? L("Tomorrow", "明天") : days === -1 ? L("Yesterday", "昨天")
      : far ? `${d.getMonth() + 1}/${d.getDate()}`
      : (today.getDay() + 6) % 7 + days >= 7 ? L(`Next ${short(d)}`, `下${short(d)}`) : short(d);
    const time = timeOf(d.toISOString());
    return { today: !days, day, time, label: far ? dateTimeOf(d.toISOString(), today) : `${day} ${time}` };
  };
  const ahead = (every: string, next: number | undefined, now: number) => {
    const today = wall(now);
    let slot = next;
    return Array.from({ length: 8 }, (_, i) => {
      const d = new Date(today);
      d.setDate(d.getDate() + i);
      const first = slot !== undefined && dateNumber(wall(slot)) === dateNumber(d) ? slot : undefined;
      if (first !== undefined) slot = following(every, first);
      return { day: i ? short(d) : L("Today", "今天"), time: first === undefined ? "" : at(first, now).time, next: first !== undefined && first === next };
    });
  };
  // Two zones can keep the same time: only a clock that differs, now or on a day shown here, is worth a word.
  const differs = [Date.now(), Date.now() + 8 * DAY].some((ms) => +wall(ms) !== ms);
  return { zone: differs || !known ? tz : undefined, /** Hours its clock is behind this device's. */ behind: (Date.now() - +wall(Date.now())) / 3_600_000, known, following, starts, at, ahead };
}
export type FleetClock = ReturnType<typeof fleetClock>;
