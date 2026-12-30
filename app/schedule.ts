// When a routine runs: the schedules config.toml and the app may name. And what a new one is called.
/** Interval schedules in minutes: "15m", "2h", "1d", "hourly"; undefined for clock schedules. */
function intervalMinutes(every: string): number | undefined {
  const s = every.trim();
  if (s === "hourly") return 60;
  const m = s.match(/^(\d+)(m|h|d)$/);
  return m ? parseInt(m[1]) * { m: 1, h: 60, d: 1440 }[m[2] as "m" | "h" | "d"] : undefined;
}

/** True when `due` understands the schedule. An unknown one (say "1hr") is never due, so the routine would stop
 *  silently; the scheduler reports it instead. "1h" and "1d" were set from settings on 2026-11-10 and were read
 *  as clock times, which stopped issue-triage, triage-inbound and focus-check for over two weeks. */
export function validEvery(every: string | undefined): boolean {
  if (typeof every !== "string" || !every) return false;
  const mins = intervalMinutes(every);
  if (mins !== undefined) return mins > 0 && Number.isFinite(+new Date(Date.now() + mins * 60_000));
  const parts = every.trim().split(/\s+/);
  const clock = /^([01]?\d|2[0-3]):[0-5]\d$/.test(parts.at(-1)!);
  if (parts.length === 2) return clock && (parts[0] === "daily" || parts[0] === "weekdays");
  if (parts.length === 3) return clock && parts[0] === "weekly" && /^(SUN|MON|TUE|WED|THU|FRI|SAT)[a-z]*,?$/i.test(parts[1]);
  return false;
}

/** A new automation counts from creation. Older ones have just the scheduler's local timestamp. */
export const scheduleBase = (last?: string, created?: string) =>
  created && (!last || Date.parse(created) > Date.parse(last)) ? created : last;

/** every: "15m" | "2h" | "1d" | "hourly" | "daily HH:MM" | "weekdays HH:MM" | "weekly MON HH:MM" */
export function due(every: string, last: string | undefined, t = new Date()): boolean {
  const parts = every.trim().split(/\s+/);
  const lastT = last ? new Date(last) : null;
  const mins = intervalMinutes(every);
  if (mins !== undefined) return !lastT || +t - +lastT >= mins * 60_000;
  if (!validEvery(every)) return false;
  const [h, m] = parts.at(-1)!.split(":").map(Number);
  // Most recent slot at or before t, stepping back over days the schedule excludes.
  // A machine asleep at 19:00 used to skip that day's routine entirely: `target` was
  // allowed to move forward with the clock, so the next tick (say 03:00) saw today's
  // 19:00 still in the future and returned false for the whole day. Catch up instead.
  let target = new Date(t); target.setHours(h, m, 0, 0);
  // by the calendar: a day has 23 or 25 hours when the clocks change
  const before = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1, h, m);
  if (t < target) target = before(target);
  const onSchedule = (d: Date) => {
    if (parts[0] === "weekdays") return d.getDay() !== 0 && d.getDay() !== 6;
    if (parts[0] === "weekly") return ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"][d.getDay()] === parts[1].toUpperCase().slice(0, 3);
    return true;
  };
  for (let i = 0; i < 7 && !onSchedule(target); i++) target = before(target);
  if (!lastT) return +t - +target < 60 * 60_000; // first run ever: only fire near the scheduled time
  return lastT < target;
}

/** When the scheduler will next find it due, for the app; undefined for a schedule it does not understand. */
export function nextRun(every: string, last: string | undefined, t = new Date()): string | undefined {
  if (!validEvery(every)) return;
  if (due(every, last, t)) return t.toISOString();
  const mins = intervalMinutes(every);
  if (mins !== undefined) return new Date(+new Date(last!) + mins * 60_000).toISOString();
  const [h, m] = every.trim().split(/\s+/).at(-1)!.split(":").map(Number), at = new Date(t);
  at.setHours(h, m, 0, 0);
  for (let i = 0; i < 9; i++, at.setDate(at.getDate() + 1)) if (at > t && due(every, new Date(+at - 60_000).toISOString(), at)) return at.toISOString();
}

// names the primary, its statistics and the settings already give a meaning to
const TAKEN = /^(?:general|constructor|learn|evolve.*|triage-inbound|daily-report|slack-watch|discord-watch|discord-digest|security-check|usage-report|workflow-coach)$/;
/** The key of a new automation, made from its description. The primary writes it into task titles and sources, so it keeps the letters of any script. */
export function automationName(desc: string, used: (name: string) => boolean): string {
  const words = [...desc.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-")].slice(0, 40).join("").replace(/^-+|-+$/g, "") || "automation";
  const base = TAKEN.test(words) ? `my-${words}` : words;
  for (let i = 1; ; i++) { const name = i === 1 ? base : `${base}-${i}`; if (!used(name)) return name; }
}
