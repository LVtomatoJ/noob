// Graduated autonomy. Start conservative ("onboarding"): self-generated work needs owner approval,
// the judge only shadows. The weekly review may propose graduation from the metrics; the owner decides.
import { existsSync, unlinkSync } from "node:fs";
import { type Cfg, L, P, fileId, journal, list, newTask, nextId, now, readDoc, writeDoc } from "./core";
import { cardOffers, howToPick, proposal, proposalLine, publicItems, schedulePicks, type Proposal } from "./proposals";
import { notify } from "./notify";
import { guardRules } from "./guard";
import { type Level, areaOf, level, startLevel } from "./work";

export { type Level, level };

/** Should a task from this source wait for owner approval? Owner-created & approved work never does. */
/** `filed`: the projects a run put its follow-up in, where they are not `channels`, the ones its level comes from. */
export function needsApproval(cfg: Cfg, source: string, channels?: string, filed?: string): boolean {
  if (/^owner|^override|^approved|^decision/.test(source)) return false;
  const l = startLevel(cfg, filed === undefined ? { source, channels } : { source, channels: filed, gate_channels: channels ?? "" });
  if (l === "autonomous") return false;
  if (l === "assisted") return /^followup/.test(source) && cfg.autonomy?.assisted_approve_followups === true;
  // read-only routines ([[routine]] readonly = true, or [autonomy] auto_routines) only observe; whatever they
  // want changed comes back as followups, which are still gated
  const rn = source.match(/^routine:(.+)$/)?.[1];
  if (rn && ((cfg.autonomy?.auto_routines ?? []).includes(rn) || (cfg.routine ?? []).some((r: any) => r.name === rn && (r.readonly === true || r.kind === "learn")))) return false;
  // onboarding: everything self-generated, except the hub's own housekeeping and the coach, whose runs end in a card. Match the exact source, not a prefix:
  // `routine:evolve` used to pass `routine:evolve-deep` (and `learn` would pass any `learn-*` routine), so a new
  // routine could bypass the owner's approval just by starting with one of these words.
  return !/^(?:idle|routine:(?:evolve|evolve-deep|triage-inbound|daily-report|learn|workflow-coach))$/.test(source);
}

const QUEUED = ["inbox", "waiting", "blocked", "active"]; // a waiting copy takes precedence over an active one
const isRoutine = (m: Record<string, string>, name: string) => (m.source ?? "").replace(/^approved:/, "") === `routine:${name}`;

/** A copy parked by the work-limit checkpoint (src/cli.ts checkpointFallback): its pass is NOT finished — the daemon
 *  resumes it — so it must keep blocking a fresh copy, or the resumed run races one minted meanwhile. */
const isCheckpointWait = (m: Record<string, string>) =>
  m.wait_kind === "ci" && (m.waiting_on ?? "").startsWith("checkpoint saved after the work limit");

/** Id of a copy of this routine that is queued or running (so a new run would be redundant), else "".
 *  `host`: a per-machine routine (scheduler "each") only counts its own machine's copies. */
export function routineQueued(name: string, host?: string, except?: string): string {
  for (const s of QUEUED) for (const p of list(P("tasks", s), /^T-.*\.md$/)) {
    const m = readDoc(p).meta;
    if (m.id === except || !isRoutine(m, name) || (host && m.host !== host)) continue;
    // a copy parked on something slow (CI, the owner clicking merge) has finished its pass: the next run must still
    // pick up new PRs/issues instead of the backlog piling up behind it. A work-limit checkpoint is the exception:
    // it resumes, so minting now gives the same routine two concurrent runs (T-2270 + T-2274, 2026-11-21).
    if ((s === "waiting" || s === "blocked") && !m.after_run && !isCheckpointWait(m)) continue;
    return m.id;
  }
  return "";
}

/** Id of a copy of this routine parked on an unanswered decision, else "".
 *  Such a copy already asked the only question every later run would ask again: until the owner answers, a new run can
 *  only repeat the same report (routine `skip_while_decision_open = true`). Waits on CI or a merge do not count.
 *  `host`: a per-machine routine (scheduler "each") only counts its own machine's copies. */
export function routineParkedOnDecision(name: string, host?: string): string {
  const open = (id: string) => /^D-[A-Z]?\d+$/.test(id) && existsSync(P("decisions", "open", `${id}.md`));
  for (const p of list(P("tasks", "waiting"), /^T-.*\.md$/)) {
    const m = readDoc(p).meta;
    if (!isRoutine(m, name) || (host && m.host !== host)) continue;
    if ((m.wait_kind ?? "human") !== "human") continue;
    // the card path, not a bare id: a wait on a PR that merely mentions "D-0004" must not silence the routine
    const id = (m.waiting_on ?? "").match(/decisions\/open\/(D-[A-Z]?\d+)\.md/)?.[1];
    if (id && open(id)) return m.id;
  }
  // the standard path: a run that returns needs_decision is parked in tasks/blocked with meta.decision (src/cli.ts,
  // src/supervisor.ts). Most routine copies ask the owner this way, so waiting-only left the flag doing nothing for them.
  for (const p of list(P("tasks", "blocked"), /^T-.*\.md$/)) {
    const m = readDoc(p).meta;
    if (!isRoutine(m, name) || (host && m.host !== host)) continue;
    if (open(m.decision ?? "")) return m.id;
  }
  return "";
}

/** A routine skipped behind a copy no online host can run (parked in the inbox) for 30+ minutes: tell the owner once per copy.
 *  The skips only reach the journal and the stall supervisor only sees waiting/blocked tasks, so such a copy silences the routine. */
export function noteStuckRoutine(cfg: Cfg, name: string, id: string, state: Record<string, string>) {
  const key = `${name}#stuck`, f = P("tasks", "inbox", `${id}.md`);
  if (state[key] === id || !existsSync(f)) return; // running, waiting and card tasks are progress, not a stuck copy
  const m = readDoc(f).meta;
  const mins = Math.floor((Date.now() - Date.parse(m.parked ?? "")) / 60_000);
  if (!(mins >= 30)) return; // not parked (NaN), or parked only briefly
  state[key] = id;
  void notify(L(`Automation ${name} has had no new run for ${mins} minutes: its last one, ${id}, waits for a machine that is online and has ${m.requires}. Every run after it is skipped.`, `自动化 ${name} 已经 ${mins} 分钟没有新的一轮：上一次的 ${id} 在等一台满足 ${m.requires} 的在线主机，之后每轮都被跳过。`), cfg, { kind: "notice", ref: id });
}

/** Routines that fire on schedule but can only start once the owner approves a batch: their copies wait in
 *  tasks/proposed. In config.toml such a routine looks healthy and the scheduler really does mint a copy every
 *  period, so nothing anywhere says it never produced anything — an owner who does not answer cards gets a dead
 *  routine that reads as a working one (`weekly-report` under onboarding, 2026-11-20). */
export function routinesAwaitingApproval(cfg: Cfg): { name: string; copies: string[]; since: string }[] {
  const out = new Map<string, { name: string; copies: string[]; since: number }>();
  for (const p of list(P("tasks", "proposed"), /^T-.*\.md$/)) {
    const m = readDoc(p).meta;
    const source = m.source ?? "";
    const name = source.match(/^routine:(.+)$/)?.[1];
    if (!name || !needsApproval(cfg, source, m.channels)) continue; // runs without approval, or not a routine copy
    // The routine itself may have been removed from config.toml (its copies then sit in tasks/proposed for good).
    // Nothing will ever mint or approve it again, so it is a leftover, not a routine waiting on the owner.
    if (!(cfg.routine ?? []).some((r: any) => r.name === name)) continue;
    const created = Date.parse(m.created ?? "");
    const e = out.get(name) ?? { name, copies: [], since: Number.isNaN(created) ? Date.now() : created };
    e.copies.push(m.id);
    if (!Number.isNaN(created)) e.since = Math.min(e.since, created);
    out.set(name, e);
  }
  return [...out.values()]
    .map((e) => ({ name: e.name, copies: e.copies, since: new Date(e.since).toISOString() }))
    .sort((a, b) => a.since.localeCompare(b.since));
}

/** A copy waiting for approval whose own requirements no known host meets can never run: approving it only moves
 *  it into the inbox, where retireUnrunnableCopy discards it one tick later. After #288 the scheduler stops minting
 *  new copies of such a routine, so `supersedeProposed` never fires either and the copy sits in tasks/proposed for
 *  good — keeping `routines_starved` red (pr-review T-2264 since 2026-11-20) and able to surface in an approval
 *  batch as an option that cannot run. Retire it at the routine's next due tick, exactly like the inbox copy. */
export function retireUnrunnableProposed(name: string, missing: (reqs: string[]) => string): { id: string; why: string }[] {
  const out: { id: string; why: string }[] = [];
  for (const p of list(P("tasks", "proposed"), /^T-.*\.md$/)) {
    const { meta, body } = readDoc(p);
    if (!isRoutine(meta, name) || meta.id !== fileId(p)) continue;
    const pin = meta.host && meta.host !== "any" ? `host:${meta.host}` : "";
    const why = missing([...(meta.requires ?? "").split(","), pin].map((s) => s.trim()).filter(Boolean));
    if (!why) continue;
    writeDoc(P("tasks", "rejected", `${meta.id}.md`), { ...meta, approval: "superseded:unrunnable" }, body + `\n\n## Note\nno known host has ${why}\n`);
    unlinkSync(p);
    out.push({ id: meta.id, why });
  }
  return out;
}

/** A newer run of a routine replaces its older unapproved copies: move them to rejected with a note. */
export function supersedeProposed(name: string, newId: string, host?: string): string[] {
  const out: string[] = [];
  for (const p of list(P("tasks", "proposed"), /^T-.*\.md$/)) {
    const { meta, body } = readDoc(p);
    if (meta.id === newId || !isRoutine(meta, name) || (host && meta.host !== host)) continue;
    writeDoc(P("tasks", "rejected", `${meta.id}.md`), { ...meta, approval: `superseded:${newId}` }, body + `\n\n## Note\nsuperseded by ${newId}\n`);
    unlinkSync(p);
    out.push(meta.id);
  }
  return out;
}

/** Key of a parked routine copy: copies with the same key wait on the same thing for the same machine. "" if not one. */
const parkedKey = (m: Record<string, string>) => {
  const source = (m.source ?? "").replace(/^approved:/, "");
  return source.startsWith("routine:") && m.waiting_on ? [source, m.host ?? "", m.waiting_on].join("\n") : "";
};
const parkedAt = (m: Record<string, string>) => `${m.created ?? ""} ${m.id ?? ""}`;

/** Newest parked copy per routine, host pin and `waiting_on`, read once per wake pass.
 *  Copies parked on one condition wake together when it comes true and each repeats the same pass: macos-check
 *  T-1742, T-1921 and T-2136 all woke on D-0002 at once (T-3085), and 1119 uptime-watch copies wait on D-0001.
 *  Only the newest needs to run; the caller retires the older ones. */
export function newestParkedCopies(): Map<string, { id: string; at: string }> {
  const out = new Map<string, { id: string; at: string }>();
  for (const p of list(P("tasks", "waiting"), /^T-.*\.md$/)) {
    const m = readDoc(p).meta;
    const key = parkedKey(m);
    if (!key) continue;
    const at = parkedAt(m);
    if ((out.get(key)?.at ?? "") < at) out.set(key, { id: m.id, at });
  }
  return out;
}

/** Id of a newer copy of the same routine parked on the same `waiting_on` for the same host, else "". */
export function newerParkedCopy(meta: Record<string, string>, newest = newestParkedCopies()): string {
  const n = newest.get(parkedKey(meta));
  return n && n.id !== meta.id && n.at > parkedAt(meta) ? n.id : "";
}

/** Retires a parked routine copy that a newer copy of the same wait replaces (see newerParkedCopy). */
export function retireParkedCopy(path: string, newerId: string): void {
  const { meta, body } = readDoc(path);
  writeDoc(P("tasks", "rejected", `${meta.id}.md`), { ...meta, status: undefined, wake_at: undefined, approval: `superseded:${newerId}` },
    body + `\n\n## Note\nsuperseded by ${newerId}, which waits on the same ${meta.waiting_on}\n`);
  unlinkSync(path);
}

/** A copy waiting in the inbox for a capability no known host has never starts, and while it waits every later run is
 *  skipped as "still queued", so editing the routine's `requires` never takes effect (own-prs-ci T-0406 asked for
 *  cli:git, which no host reports, and held the routine from 2026-11-10 on). Retires such a copy to tasks/rejected
 *  and returns the missing capability, else "". `missing` returns the first requirement no known host meets. */
export function retireUnrunnableCopy(id: string, missing: (reqs: string[]) => string): string {
  const f = P("tasks", "inbox", `${id}.md`);
  if (!existsSync(f)) return "";
  const { meta, body } = readDoc(f);
  const pin = meta.host && meta.host !== "any" ? `host:${meta.host}` : "";
  const why = missing([...(meta.requires ?? "").split(","), pin].map((s) => s.trim()).filter(Boolean));
  if (!why) return "";
  writeDoc(P("tasks", "rejected", `${id}.md`), { ...meta, approval: "superseded:unrunnable" }, body + `\n\n## Note\nno known host has ${why}\n`);
  unlinkSync(f);
  return why;
}

/** Judge may only auto-decide outside onboarding. */
export const judgeMayDecide = (cfg: Cfg, card?: Record<string, string | undefined>) => level(cfg, card) !== "onboarding";

/** Batch tasks/proposed into one numbered approval message. */
export async function proposeBatch(cfg: Cfg, host: string) {
  // only real task files: an agent appending a note to a task's old path leaves a stub without frontmatter,
  // which would show as "undefined（undefined）" and, never matching the batch, rebuild it on every tick
  const all = list(P("tasks", "proposed"), /^T-.*\.md$/).filter((p) => readDoc(p).meta.id === fileId(p));
  const openPath = list(P("decisions", "open")).find((p) => readDoc(p).meta.kind === "proposals");
  const listed = openPath ? (readDoc(openPath).meta.items ?? "").split(",").filter(Boolean) : [];
  // An unanswered batch must not hide later work: a proposal the owner has not been shown yet goes before one
  // he already saw and left unanswered, so a rebuild surfaces new tasks instead of re-offering the same nine
  // forever. Priority breaks ties, then path order, so the oldest of a group is still first.
  const offered = new Set(listed);
  const meta_ = new Map(all.map((p) => [p, readDoc(p).meta])); // one read per file, not one per comparator call
  const rank = (p: string): [number, number] => {
    const m = meta_.get(p)!;
    return [offered.has(m.id) ? 1 : 0, m.priority === "high" ? 0 : m.priority === "low" ? 2 : 1];
  };
  const items = [...all].sort((a, b) => {
    const [ra, rb] = [rank(a), rank(b)];
    return ra[0] - rb[0] || ra[1] - rb[1] || a.localeCompare(b);
  }).slice(0, 9);
  const itemIds = items.map((p) => meta_.get(p)!.id);
  if (openPath) {
    // An unanswered batch must not block later work forever: rebuild it when it went stale
    // (its tasks left tasks/proposed) or new proposals arrived, but notify at most every few hours.
    const { meta } = readDoc(openPath);
    // judged against every proposed task, not against the nine above: once an unanswered batch is rebuilt
    // with newer items, an older one can drop out of the slice without having been acted on
    const proposed = new Set(all.map((p) => meta_.get(p)!.id));
    const stale = listed.some((t) => !proposed.has(t));
    // Only proposals that arrived after this batch went out make it fresh. Measuring against every proposed task
    // meant a backlog larger than nine rebuilt the menu on every renotify window forever (26 proposals → a new
    // menu every 3h, even when nothing arrived), which is the noise this batch is meant to remove.
    const since = Date.parse(meta.created ?? meta.notified ?? "");
    const arrived = all.some((p) => {
      const m = meta_.get(p)!;
      if (listed.includes(m.id)) return false;
      const created = Date.parse(m.created ?? "");
      return Number.isNaN(created) || Number.isNaN(since) || created >= since;
    });
    // Proposals older than the batch that never made the nine still get their turn, just daily rather than
    // every renotify window, so an ignored backlog rotates without re-notifying the owner all day.
    const unseen = [...proposed].some((t) => !listed.includes(t));
    if (!stale && !arrived && !unseen) return;
    const alive = listed.some((t) => proposed.has(t));
    const waitHours = stale || arrived ? (cfg.autonomy?.renotify_hours ?? 3) : (cfg.autonomy?.rotate_hours ?? 24);
    const age = Date.now() - Date.parse(meta.notified ?? meta.created);
    if (alive && age < waitHours * 3600_000) return;
    closeBatch(openPath, itemIds.length ? "superseded (rebuilt)" : "superseded (nothing left)");
    if (!itemIds.length) return;
  } else {
    if (!items.length) return;
    const oldest = Math.min(...items.map((p) => Date.parse(meta_.get(p)!.created)));
    const batchWait = (cfg.autonomy?.batch_minutes ?? 15) * 60_000;
    if (Date.now() - oldest < batchWait && items.length < 5) return; // let a few accumulate
  }
  const id = nextId("P", P("decisions"));
  const proposals = items.map((p, i) => {
    const { meta: m, body } = readDoc(p);
    // A scheduled copy waiting for approval is a single run, never an offer to change the schedule.
    const every = /^routine:/.test(m.source) ? undefined : m.every;
    const why = m.why || (/^routine:/.test(m.source) ? L("This run needs your approval.", "这次运行需要你批准。") : body.trim().split(/[。！？!?]|\.\s|\n/)[0]);
    return proposal({ title: m.title || m.id, why, project: m.project || m.channels?.split(",")[0], every, automation: m.automation, prompt: every ? m.prompt || body : undefined }, i + 1);
  });
  const lines = proposals.map(proposalLine);
  writeDoc(P("decisions", "open", `${id}.md`), {
    id, kind: "proposals", created: now(), notified: now(), host, items: itemIds.join(","), proposals: JSON.stringify(proposals),
    question: L("Which of these should go ahead?", "要做哪几项？"),
  }, L(`## To confirm\n${lines.join("\n")}\n`, `## 待确认\n${lines.join("\n")}\n`));
  await notify([L(`*${id}* would like to do the following, please confirm:`, `*${id}* 想做这几件事，请确认：`), ...lines,
    howToPick(id, lines.length)].join("\n"), cfg,
    { kind: "proposals", ref: id, items: publicItems(proposals), options: ["all", "none", ...lines.map((_, i) => String(i + 1))] });
  journal(host, `${id} asked owner to approve ${items.length} proposed tasks`);
}

/** Close an unanswered proposals batch without touching its tasks (they stay in tasks/proposed). */
function closeBatch(path: string, answer: string) {
  const { meta, body } = readDoc(path);
  writeDoc(P("decisions", "closed", `${meta.id}.md`), { ...meta, answer, answered_by: "system", answered: now() }, body + `\n## Answer\n${answer}\n`);
  unlinkSync(path);
}

/** One-based selections in a batch reply. An empty set represents an explicit "none". */
export function proposalPicks(answer: string, items: string[]) {
  const a = answer.trim() === "全部" ? "all" : answer.trim() === "都不要" ? "none" : answer.trim().toLowerCase();
  // words without a pick are not "none": keep the card open rather than reject every item.
  // numbers count only when nothing but a colon follows them: "1、不做 2、做" or "1 no 2 yes" are words, not a pick of 1
  if (!/^(all|none)\b|^\d[\d,\s，]*($|[:：])/.test(a)) return undefined;
  return new Set<number>(a.startsWith("all") ? items.map((_, i) => i + 1)
    : a.startsWith("none") ? [] : (a.match(/^[\d,\s，]+/)?.[0] ?? "").split(/[,，\s]+/).filter(Boolean).map(Number));
}

/** Whether an answer to a card with items picks from them. Anything else is the owner's words: "none of these. Do X first". */
export const isPick = (answer: string) => !!proposalPicks(answer, []) && !/^(all|none)\b(?!\s*[:：]|\s*$)/i.test(answer.trim());

/** Where a task id sits now, for a pick whose file left tasks/proposed before the answer arrived: the queue
 *  state, plus its approval tag when it has one ("rejected · superseded:T-0009"), so the card points at what
 *  replaced it instead of reading like the owner's pick was refused. */
const taskHome = (tid: string): string => {
  for (const s of ["inbox", "active", "waiting", "blocked", "done", "rejected", "failed"]) {
    const p = P("tasks", s, `${tid}.md`);
    if (!existsSync(p)) continue;
    const how = readDoc(p).meta.approval;
    return how ? `${s} · ${how}` : s;
  }
  return "gone";
};

/** A structured menu is complete once its picks are made. Never resume the author with a gate override. */
function applyMenu(meta: Record<string, string>, picked: Proposal[], note: string) {
  const { id, task } = meta;
  const pending = P("tasks", "blocked", `${task}.md`);
  // Only a restart partway through the answer needs a search. The task may have finished on another machine by now.
  const made = new Set<string>();
  if (meta.applying) for (const folder of [...QUEUED, "done", "failed", "rejected"]) {
    for (const f of list(P("tasks", folder), /^T-.*\.md$/)) {
      const m = readDoc(f).meta;
      if (m.approval === id) made.add(m.item);
    }
  }
  for (const p of picked) if (!p.every && !made.has(String(p.n))) {
    newTask(p.title, (p.prompt || p.title) + note, { source: `approved:followup:${task}`, gate: meta.gate_channels ?? meta.channels,
      extra: { origin: "owner", approval: id, item: String(p.n), ...(p.project ? { channels: p.project } : {}) } });
  }
  if (existsSync(pending)) {
    const d = readDoc(pending);
    writeDoc(P("tasks", "done", `${task}.md`), { ...d.meta, status: "done", finished: now(), gate_override: undefined }, d.body);
    unlinkSync(pending);
  }
}

/** Owner's answer to a proposals batch: approve picked ones, reject the rest (rejections are a learning signal). */
export function resolveProposals(id: string, answer: string, by: string): boolean {
  const f = P("decisions", "open", `${id}.md`);
  if (!existsSync(f)) return false;
  const { meta, body } = readDoc(f);
  if (meta.proposals && !/^owner(?:\(|$)/.test(by)) return false;
  if (meta.proposals) guardRules(); // validate existing automation names against the owner's settings
  const proposals = cardOffers(meta), menu = meta.kind === "menu";
  if (meta.proposals && !isPick(answer)) return false;
  // Keep empty slots, or every later pick would shift by one.
  const ids = menu ? [] : (meta.items ?? "").split(",");
  const picked = proposalPicks(answer, menu ? proposals.map((p) => p.title) : ids);
  if (!picked) return false;
  // "none" closes a card whatever has become of its items; a pick needs its item, and the automation that one names
  if (meta.proposals && (picked.size ? [...picked].some((n) => !proposals[n - 1] || proposals[n - 1].gone) : !/^(none\b|都不要)/i.test(answer.trim()))) return false;
  // "1,3: 2 waits" picks 1 and 3, the rest is the note
  const note = answer.replace(/^([\d,\s，]+|all|none|全部|都不要)\s*[:：]?/i, "").trim();
  const chosen = proposals.filter((p) => picked.has(p.n) && (menu || existsSync(P("tasks", "proposed", `${ids[p.n - 1]}.md`))));
  if (menu && !meta.applying) writeDoc(f, { ...meta, applying: now() }, body);
  schedulePicks(id, chosen, note);
  const ownerNote = note ? `\n\n## Owner note (${id})\n${note}\n` : "";
  if (menu) applyMenu(meta, chosen, ownerNote);
  const vanished: string[] = [];
  ids.forEach((tid, i) => {
    if (!tid) return;
    const p = P("tasks", "proposed", `${tid}.md`);
    const ok = picked.has(i + 1);
    // A picked task that was approved elsewhere, superseded or finished between the menu and the answer used to
    // disappear silently: the card closed as if the pick had run. Record where it went instead.
    if (!existsSync(p)) {
      const done = P("tasks", "done", `${tid}.md`);
      if (ok && proposals[i]?.every && existsSync(done)) {
        const m = readDoc(done).meta;
        if (m.approval === id && m.automation) { proposals[i].automation = m.automation; chosen.push(proposals[i]); return; }
      }
      if (ok) vanished.push(`${tid}（${taskHome(tid)}）`);
      return;
    }
    const { meta: tm, body: tb } = readDoc(p);
    const automation = ok && proposals[i]?.every && proposals[i].automation;
    if (automation) writeDoc(P("tasks", "done", `${tid}.md`), { ...tm, automation, approval: id, finished: now(), status: "done" }, tb);
    else writeDoc(P("tasks", ok ? "inbox" : "rejected", `${tid}.md`), { ...tm, source: ok ? `approved:${tm.source}` : tm.source, approval: ok ? id : `rejected:${id}` },
      tb + (ok ? ownerNote : ""));
    unlinkSync(p);
  });
  const gone = vanished.length ? "\n" + L("## Picked but no longer proposed", "## 已选中，但已不在待确认") + "\n" + vanished.map((v) => `- ${v}`).join("\n") + "\n" : "";
  const made = chosen.filter((p) => p.automation).map((p) => `${p.n} → ${p.automation}`).join("\n");
  writeDoc(P("decisions", "closed", `${id}.md`), { ...meta, applying: undefined, proposals: proposals.length ? JSON.stringify(proposals) : meta.proposals,
    answer, answered_by: by, answered: now() }, body + `\n## Answer\n${answer}\n` + gone + made);
  unlinkSync(f);
  return true;
}

/** Shadow-judge accuracy: how often the judge's would-be answer matched the owner's. */
export function judgeAccuracy(area?: string, closedCards = list(P("decisions", "closed")).map((p) => readDoc(p).meta)) {
  const rows = closedCards.filter((m) => m.shadow_verdict && /^owner/.test(m.answered_by ?? "") && (!area || areaOf(m) === area));
  // every owner-answered decision the judge also answered counts (held ones too): shadow_agree is set by closeDecision
  const scored = rows.filter((m) => m.shadow_agree === "yes" || m.shadow_agree === "no");
  const agree = scored.filter((m) => m.shadow_agree === "yes");
  const decided = rows.filter((m) => m.shadow_verdict === "decided");
  return { samples: rows.length, would_decide: decided.length, scored: scored.length, agreed: agree.length,
    accuracy: scored.length ? +(agree.length / scored.length).toFixed(2) : null };
}
