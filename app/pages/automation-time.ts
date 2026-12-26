// The clock on the primary and the schedule the owner is editing.
import { dateTimeOf, timeOf } from "../hub";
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
  const at = (ms: number, now: number) => {
    const d = wall(ms), today = wall(now), days = dateNumber(d) - dateNumber(today), far = days > 7 || days < -1;
    const day = days === 0 ? L("Today", "今天") : days === 1 ? L("Tomorrow", "明天") : days === -1 ? L("Yesterday", "昨天")
      : far ? `${d.getMonth() + 1}/${d.getDate()}`
      : (today.getDay() + 6) % 7 + days >= 7 ? L(`Next ${short(d)}`, `下${short(d)}`) : short(d);
    const time = timeOf(d.toISOString());
    return { day, time, label: far ? dateTimeOf(d.toISOString(), today) : `${day} ${time}` };
  };
  const ahead = (every: string, next: number | undefined, now: number) => {
    const today = wall(now);
    let slot = next;
    return Array.from({ length: 8 }, (_, i) => {
      const d = new Date(today);
      d.setDate(d.getDate() + i);
      const first = slot !== undefined && dateNumber(wall(slot)) === dateNumber(d) ? slot : undefined;
      if (first !== undefined) {
        const after = following(every, first);
        // Skip the rest of this day's intervals in one step, even for a one-minute schedule.
        if (after && after > first && dateNumber(wall(after)) === dateNumber(d)) {
          const tomorrow = new Date(d), gap = after - first;
          tomorrow.setHours(24, 0, 0, 0);
          slot = first + Math.ceil((instant(tomorrow) - first) / gap) * gap;
        } else slot = after;
      }
      return { day: i ? short(d) : L("Today", "今天"), time: first === undefined ? "" : at(first, now).time, next: first !== undefined && first === next };
    });
  };
  return { zone: format || !known ? tz : undefined, known, following, at, ahead };
}
export type FleetClock = ReturnType<typeof fleetClock>;
