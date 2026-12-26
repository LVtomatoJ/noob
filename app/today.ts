// What the Today page says, worked out from the pushed status: no UI and no I/O, so the repository's bun tests run it.
import { L } from "./i18n";
import type { Route } from "./route";
import { readBlocks } from "./blocks";
import { canAsk, cliName, clock, type HubEvent, isAsk, isHub, needsWords, type Status, type TaskInfo, whyFailed } from "./hub";

export type Problem = { id: string; tone: "danger" | "warn"; title: string; detail?: string; /** Where it is dealt with. */ route?: Route };

const DAY = 86_400_000;
const LOW_DISK_GB = 10;
/** Below this a machine starts nothing new (`disk_hard_min_gb` in src/resources.ts). Above it, a small disk with a fifth free is fine. */
const STOP_DISK_GB = 5;
/** Failed work older than this is history, not something to act on now. */
const FAILED_FOR = 3 * DAY;

/** What is wrong right now and needs a look, worst first. What waits for an answer is not here: that is a card. */
export function problems(s: Status | null, now = Date.now()): Problem[] {
  if (!s) return [];
  const out: Problem[] = [];
  if (s.hub?.online === false) out.push({
    id: "primary", tone: "danger", title: L("The primary machine is offline", "主控机离线"),
    detail: L("Automations, judging and Slack or Discord stop until it is back. Other machines go on with work they have.", "它回来之前，自动化、自动判断和 Slack、Discord 都暂停；其他机器继续做手上的任务。"), route: { name: "machines" },
  });
  const cards = new Set(s.decisions.flatMap((d) => [d.id, d.task ?? ""]));
  for (const t of s.recent ?? []) {
    if (t.state === "failed" && now - Date.parse(t.updated ?? "") < FAILED_FOR) out.push({ id: t.id, tone: "danger", title: t.title, detail: L("Failed", "失败了") + (t.summary || t.runs?.at(-1)?.summary ? ` · ${firstLine(whyFailed((t.summary || t.runs!.at(-1)!.summary)!).text)}` : ""), route: { name: "task", id: t.id } });
    // a blocked task without an open card would wait for ever: nobody is asked anything
    if (t.state === "blocked" && !cards.has(t.id) && !cards.has(t.decision ?? "-")) out.push({ id: t.id, tone: "warn", title: t.title, detail: L("Stopped, with no open question to answer", "停下了，但没有待回答的问题"), route: { name: "task", id: t.id } });
  }
  // one machine signed out is that machine's problem; every account of a runner out of quota is everybody's
  const accounts = s.hosts.flatMap((h) => (h.accounts ?? []).filter((a) => a.state !== "off").map((a) => ({ ...a, host: h.host })));
  for (const a of accounts) if (a.state === "login") out.push({ id: `login:${a.host}:${a.cli}:${a.name}`, tone: "warn", title: L(`${cliName(a.cli)} needs signing in on ${a.host}`, `${a.host} 上的 ${cliName(a.cli)} 需要重新登录`), detail: a.label || (a.name !== "default" ? a.name : undefined), route: { name: "host", host: a.host } });
  for (const cli of new Set(accounts.map((a) => a.cli))) {
    const mine = accounts.filter((a) => a.cli === cli && a.state !== "login");
    if (!mine.length || mine.some((a) => a.state !== "cooldown")) continue;
    const until = mine.map((a) => a.until ?? "").filter(Boolean).sort()[0];
    out.push({ id: `quota:${cli}`, tone: "warn", title: L(`${cliName(cli)} is out of quota on every account`, `${cliName(cli)} 所有账号的额度都用完了`),
      detail: until ? L(`Back ${clock(until, new Date(now))}. Work goes to the next runner in its order, or waits.`, `${clock(until, new Date(now))} 恢复。期间任务换用顺序里的下一个运行器，没有就等着。`) : undefined, route: { name: "setting", section: "claude" } });
  }
  for (const h of s.hosts) {
    const free = h.stats?.diskFreeGB;
    if (free != null && free < LOW_DISK_GB && (free < STOP_DISK_GB || (h.stats?.diskFreePct ?? 0) < 20)) out.push({ id: `disk:${h.host}`, tone: free < 3 ? "danger" : "warn", title: L(`${h.host} is almost out of disk space`, `${h.host} 磁盘快满了`), detail: L(`${free} GB free`, `剩余 ${free} GB`), route: { name: "host", host: h.host } });
  }
  const stranded = new Map<string, TaskInfo[]>();
  for (const t of s.recent ?? []) if (t.state === "nohost") stranded.set(t.needs ?? "", [...(stranded.get(t.needs ?? "") ?? []), t]);
  for (const [needs, tasks] of stranded) out.push({ id: `nohost:${needs}`, tone: "warn", title: L(`${tasks.length} ${tasks.length === 1 ? "task waits" : "tasks wait"} for: ${needsWords(needs)}`, `${tasks.length} 个任务在等 ${needsWords(needs)}`), detail: tasks.map((t) => t.title).join(L(", ", "、")), route: tasks.length === 1 ? { name: "task", id: tasks[0].id } : { name: "tasks", state: "waiting" } });
  return out.sort((a, b) => Number(a.tone !== "danger") - Number(b.tone !== "danger"));
}

const firstLine = (s: string) => s.split("\n").find((l) => l.trim())?.replace(/[*`#]/g, "").trim() ?? "";

/** Finished work worth reading: newest first, without runs that found nothing to do. */
export const results = (s: Status | null, max = 8): TaskInfo[] => (s?.recent ?? []).filter((t) => t.state === "done" && !t.quiet).slice(0, max);

/** Something finished work could go on with, as Noob suggested it with the result: `id` is that message. */
export type FollowUp = { id: string; task: TaskInfo; line: string };
/** The newest of the last day, one for each task: only what is still the last word on it, with nothing asked or under way there. Three are an offer, more would be a list to work off. */
export function followUps(events: HubEvent[], s: Status | null, gone: Set<string>, now = Date.now()): FollowUp[] {
  if (!canAsk(s)) return [];
  const tasks = new Map((s!.recent ?? []).map((t) => [t.id, t])), busy = new Set([...s!.active.map((t) => t.id), ...s!.decisions.map((d) => d.task)]), seen = new Set<string>(), out: FollowUp[] = [];
  for (let i = events.length - 1; i >= 0 && out.length < 3; i--) {
    const e = events[i], task = tasks.get(e.ref ?? "");
    if (now - Date.parse(e.ts) > DAY) break;
    if (!task || e.re || e.mode === "ask" || seen.has(task.id)) continue;
    seen.add(task.id);
    if (task.state !== "done" || busy.has(task.id) || e.kind === "owner" || isHub(e.from) || isAsk(e) || gone.has(e.id)) continue;
    const line = readBlocks(e.blocks).blocks.flatMap((b) => (b.type === "next" ? b.items : []))[0];
    if (line) out.push({ id: e.id, task, line });
  }
  return out;
}

/** The state of everything in a few words: what waits for the owner comes first, then what is wrong. */
export const headline = (waiting: number, wrong: number): string =>
  waiting ? L(`${waiting} waiting for you`, `${waiting} 件等你`) : wrong ? L(`${wrong} went wrong`, `${wrong} 件出了问题`) : L("Nothing waits for you", "没有事等你");
