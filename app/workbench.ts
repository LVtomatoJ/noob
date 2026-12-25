// What the workbench's overview says, worked out from the pushed status: no UI and no I/O, so the repository's bun tests run it.
import { L } from "./i18n";
import { cliName, isQueued, needsLabel, type Status, type TaskInfo } from "./hub";

/** The pages the navigation and the pages themselves open. App.tsx adds the ones only it knows (settings). */
export type PageRoute =
  | { name: "projects" }
  | { name: "automations" }
  /** One automation; "" makes a new one. */
  | { name: "automation"; id: string }
  | { name: "skills" }
  /** One skill; "" makes a new one. */
  | { name: "skill"; id: string }
  | { name: "machines" }
  | { name: "host"; host: string }
  | { name: "knowledge" }
  | { name: "doc"; path: string }
  /** `state`: the status it opens filtered by (HISTORY_FILTER in App.tsx). */
  | { name: "tasks"; state?: string }
  | { name: "reports" }
  | { name: "task"; id: string };

export type Problem = { id: string; tone: "danger" | "warn"; title: string; detail?: string; /** Where it is dealt with. */ route?: PageRoute; settings?: string };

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
    if (t.state === "failed" && now - Date.parse(t.updated ?? "") < FAILED_FOR) out.push({ id: t.id, tone: "danger", title: t.title, detail: L("Failed", "失败了") + (t.summary || t.runs?.at(-1)?.summary ? ` · ${firstLine(t.summary || t.runs!.at(-1)!.summary)}` : ""), route: { name: "task", id: t.id } });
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
      detail: until ? L(`Back ${when(until)}. Work goes to the next runner in its order, or waits.`, `${when(until)} 恢复。期间任务换用顺序里的下一个运行器，没有就等着。`) : undefined, settings: "claude" });
  }
  for (const h of s.hosts) {
    const free = h.stats?.diskFreeGB;
    if (free != null && free < LOW_DISK_GB && (free < STOP_DISK_GB || (h.stats?.diskFreePct ?? 0) < 20)) out.push({ id: `disk:${h.host}`, tone: free < 3 ? "danger" : "warn", title: L(`${h.host} is almost out of disk space`, `${h.host} 磁盘快满了`), detail: L(`${free} GB free`, `剩余 ${free} GB`), route: { name: "host", host: h.host } });
  }
  const stranded = new Map<string, TaskInfo[]>();
  for (const t of s.recent ?? []) if (t.state === "nohost") stranded.set(t.needs ?? "", [...(stranded.get(t.needs ?? "") ?? []), t]);
  for (const [needs, tasks] of stranded) out.push({ id: `nohost:${needs}`, tone: "warn", title: L(`${tasks.length} ${tasks.length === 1 ? "task waits" : "tasks wait"} for: ${needsLabel(needs)}`, `${tasks.length} 个任务在等 ${needsLabel(needs)}`), detail: tasks.map((t) => t.title).join(L(", ", "、")), route: tasks.length === 1 ? { name: "task", id: tasks[0].id } : { name: "tasks", state: "waiting" } });
  return out.sort((a, b) => Number(a.tone !== "danger") - Number(b.tone !== "danger"));
}

const firstLine = (s: string) => s.split("\n").find((l) => l.trim())?.replace(/[*`#]/g, "").trim() ?? "";
const when = (iso: string) => { const d = new Date(iso), p = (n: number) => String(n).padStart(2, "0"); return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`; };

/** Finished work worth reading: newest first, without runs that found nothing to do. */
export const results = (s: Status | null, max = 8): TaskInfo[] => (s?.recent ?? []).filter((t) => t.state === "done" && !t.quiet).slice(0, max);

/** The state of everything in one sentence: what the owner has to do comes first, then what is wrong, then what goes on. */
export function headline(s: Status | null, waiting: number, wrong: number): { title: string; detail: string } {
  const running = s?.active.length ?? 0, queued = (s?.recent ?? []).filter((t) => isQueued(t.state)).length;
  // the primary sends the list of machines, so once it is gone the list still has it (as on the Machines page)
  const online = s?.hosts.filter((h) => !(s.hub?.online === false && h.primary)).length ?? 0;
  const going = [
    running ? L(`${running} running`, `${running} 个任务进行中`) : "",
    queued ? L(`${queued} waiting`, `${queued} 个在排队或等待`) : "",
    s ? L(`${online} ${online === 1 ? "machine" : "machines"} online`, `${online} 台机器在线`) : "",
  ].filter(Boolean).join(L(" · ", " · "));
  const title = waiting ? L(`${waiting} ${waiting === 1 ? "thing needs" : "things need"} you`, `有 ${waiting} 件事等你决定`)
    : wrong ? L(`${wrong} ${wrong === 1 ? "problem" : "problems"} to look at`, `有 ${wrong} 处异常要看一下`)
    : running ? L("Work is under way, nothing needs you", "工作正在进行，没有事需要你处理") : L("All quiet, nothing needs you", "一切正常，没有事需要你处理");
  return { title, detail: going };
}
