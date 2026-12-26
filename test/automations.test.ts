import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { P, hm, list, loadConfig, localTimeZone, readDoc, writeDoc } from "../src/core";
import { routineNow, runRoutines, wakeParents } from "../src/cli";
import { openDecision, closeDecision, ignoreDecision } from "../src/decisions";
import { proposeBatch, resolveProposals } from "../src/autonomy";
import { createChannel } from "../src/channels";
import { journalLines, saveSettings, taskView } from "../src/server";

const state = P("logs", "routine-state.json");
const clean = () => {
  for (const f of ["tasks", "decisions", "settings.json", "config.toml", "journal", "channels", "logs/routine-state.json"])
    rmSync(P(f), { recursive: true, force: true });
};
beforeEach(() => { clean(); for (const dir of ["logs", "journal"]) mkdirSync(P(dir), { recursive: true }); });
afterEach(clean);
const tick = (...names: string[]) => runRoutines({ idle: { enabled: false },
  routine: loadConfig().routine.filter((r: any) => names.includes(r.name)) }, "studio", true);

test("a new automation counts from creation, without reporting a run or moving its first slot on edit", async () => {
  const v = await saveSettings({ routines: { links: { every: "30m", prompt: "Check the links" } } });
  expect(v.effective.tz).toBe(localTimeZone());
  const created = v.current.routines.links.created;
  const row = v.effective.routines.find((r: any) => r.name === "links");
  expect(row.last).toBeUndefined();
  expect(Date.parse(row.next)).toBe(Date.parse(created) + 30 * 60_000);
  tick("links");
  expect(list(P("tasks/inbox"))).toHaveLength(0);
  const edited = await saveSettings({ routines: { links: { desc: "Links" } } });
  expect(edited.current.routines.links.created).toBe(created);
});

test("creation during a daily slot waits until tomorrow even inside the first-run catch-up window", async () => {
  const v = await saveSettings({ routines: { summary: { every: `daily ${hm()}`, prompt: "Report the changes" } } });
  const row = v.effective.routines.find((r: any) => r.name === "summary");
  expect(Date.parse(row.next) - Date.now()).toBeGreaterThan(20 * 3600_000);
  tick("summary");
  expect(list(P("tasks/inbox"))).toHaveLength(0);
});

test("upgrade keeps the previous scheduler's last run, then fires once when due, even after restart", async () => {
  const last = new Date(Date.now() - 15 * 60_000).toISOString();
  writeFileSync(state, JSON.stringify({ links: last, "links#signal": "unchanged" }));
  writeFileSync(P("settings.json"), JSON.stringify({ routines: { links: { every: "30m", prompt: "Check the links" } } }));
  const v = await saveSettings({ routines: { links: { enabled: true } } });
  expect(v.current.routines.links.created).toBeUndefined();
  tick("links");
  expect(list(P("tasks/inbox"))).toHaveLength(0);
  expect(JSON.parse(readFileSync(state, "utf8"))).toEqual({ links: last, "links#signal": "unchanged" });
  writeFileSync(state, JSON.stringify({ links: new Date(Date.now() - 31 * 60_000).toISOString() }));
  tick("links");
  const files = list(P("tasks/inbox"));
  expect(files).toHaveLength(1);
  rmSync(files[0]); // no longer in the queue to suppress another copy
  tick("links");
  expect(list(P("tasks/inbox"))).toHaveLength(0);
});

test("one manual copy waits across ticks for another machine, out of reach of every picker", async () => {
  writeFileSync(P("settings.json"), JSON.stringify({ routines: { links: { every: "30m", prompt: "Check the links" } } }));
  const active = P("tasks/active/T-0001.md");
  writeDoc(active, { id: "T-0001", source: "approved:routine:links", claimed_by: "linux-box" }, "Check");
  expect(await routineNow("links", "studio")).toEqual({ id: "T-0002", queued: true });
  expect(await routineNow("links", "studio")).toContain("T-0002");
  tick("links"); // a due slot must not make a third copy
  wakeParents("studio");
  expect(list(P("tasks/inbox"))).toHaveLength(0);
  const waiting = list(P("tasks/waiting"));
  expect(waiting).toHaveLength(1);
  expect(taskView(waiting[0], "waiting").state).toBe("inbox");
  mkdirSync(P("tasks/done"), { recursive: true });
  renameSync(active, P("tasks/done/T-0001.md"));
  expect(await routineNow("links", "studio")).toContain("T-0002"); // before release
  wakeParents("studio");
  expect(list(P("tasks/waiting"))).toHaveLength(0);
  expect(list(P("tasks/inbox"))).toHaveLength(1);
  const copy = readDoc(P("tasks/inbox/T-0002.md"));
  expect(copy.meta.source).toBe("approved:routine:links");
  expect(copy.meta.after_run).toBeUndefined();
  expect(copy.body.trim()).toBe("Check the links");
  expect(await routineNow("links", "studio")).toContain("T-0002");
});

test("a mixed menu applies only the owner's picks once, even on recovery after writing the settings and tasks", () => {
  createChannel("Website");
  const task = { id: "T-0001", source: "idle", kind: "menu" };
  const id = openDecision(task, { status: "needs_decision", summary: "Next steps", items: [
    { title: "Check links", why: "Broken links went unnoticed.", every: "daily 08:00", project: "website", prompt: "Report broken links." },
    { title: "Draft a summary", why: "The release is ready.", every: "weekly MAYBE 17:00", prompt: "Draft the release summary." },
    { title: "Skip this", every: "1h" },
  ] }, "studio");
  writeDoc(P("tasks/blocked/T-0001.md"), { ...task, decision: id }, "menu");
  const file = P(`decisions/open/${id}.md`), { meta, body } = readDoc(file);
  expect(meta.options).toContain("daily 08:00");
  expect(meta.options).not.toContain("MAYBE");
  expect(closeDecision(id, "1,2", "judge")).toBe(false);
  expect(closeDecision(id, "all except 3", "owner(chat)")).toBe(false);
  expect(closeDecision(id, "4", "owner(chat)")).toBe(false);
  expect(loadConfig().routines).toBeUndefined();
  expect(closeDecision(id, "1,2", "owner(chat)")).toBe(true);
  expect(closeDecision(id, "1,2", "owner(chat)")).toBe(false);
  expect(list(P("tasks/blocked"))).toHaveLength(0);
  const saved = readFileSync(P("settings.json"), "utf8");
  const name = JSON.parse(readDoc(P(`decisions/closed/${id}.md`)).meta.proposals)[0].automation;
  expect(Object.keys(JSON.parse(saved).routines)).toEqual([name]);
  expect(JSON.parse(saved).routines[name]).toMatchObject({ every: "daily 08:00", project: "website", prompt: "Report broken links.", enabled: true });
  rmSync(P(`decisions/closed/${id}.md`));
  writeDoc(file, { ...meta, applying: "2026-12-01" }, body);
  expect(closeDecision(id, "1,2", "owner(chat)")).toBe(true);
  expect(readFileSync(P("settings.json"), "utf8")).toBe(saved);
  tick(name);
  const tasks = list(P("tasks/inbox"));
  expect(tasks).toHaveLength(1);
  expect(readDoc(tasks[0]).body.trim()).toBe("Draft the release summary.");
  expect(readDoc(tasks[0]).meta.gate_override).toBeUndefined();
});

test("a coach suggestion survives an idle refresh and can be declined without resuming its author", () => {
  const result = { status: "needs_decision" as const, summary: "Work", items: [{ title: "Watch links", every: "1h" }] };
  const id = openDecision({ id: "T-0001", source: "routine:workflow-coach" }, result, "studio");
  openDecision({ id: "T-0002", kind: "menu", source: "idle" }, result, "studio");
  expect(closeDecision(id, "都不要", "owner(chat)")).toBe(true);
  expect(loadConfig().routines).toBeUndefined();
  expect(list(P("tasks/inbox"))).toHaveLength(0);
});

test("a proposal batch creates the approved schedule, leaves unrelated items alone and keeps one-off runs as tasks", async () => {
  const make = (id: string, source: string, every: string) => writeDoc(P(`tasks/proposed/${id}.md`), { id, title: id, source, every, created: "2026-01-01", why: "Needed now." }, "Summarize the week.");
  make("T-0001", "followup:T-0000", "weekly FRI 17:00");
  make("T-0002", "routine:links", "1h");
  make("T-0003", "followup:T-0000", "30m");
  await proposeBatch({}, "studio");
  const file = P("decisions/open/P-0001.md"), { meta, body } = readDoc(file);
  expect(body).toContain("weekly FRI 17:00");
  expect(body).not.toContain("1h");
  expect(resolveProposals("P-0001", "1,2", "owner(slack)")).toBe(true);
  expect(list(P("tasks/inbox"))).toEqual([P("tasks/inbox/T-0002.md")]);
  expect(list(P("tasks/rejected"))).toEqual([P("tasks/rejected/T-0003.md")]);
  const name = readDoc(P("tasks/done/T-0001.md")).meta.automation;
  expect(loadConfig().routines[name]).toMatchObject({ enabled: true, every: "weekly FRI 17:00", prompt: "Summarize the week." });
  expect(Object.keys(loadConfig().routines)).toEqual([name]);
  expect(resolveProposals("P-0001", "1,2", "owner(chat)")).toBe(false);
  rmSync(P("decisions/closed/P-0001.md"));
  writeDoc(file, meta, body);
  expect(resolveProposals("P-0001", "1,2", "owner(chat)")).toBe(true);
  expect(Object.keys(loadConfig().routines)).toEqual([name]);
  expect(readDoc(P("decisions/closed/P-0001.md")).body).toContain(name);
});

test("the owner's words after a pick reach the automation; the instructions of one that exists are never replaced", () => {
  writeFileSync(P("settings.json"), JSON.stringify({ routines: { links: { enabled: false, every: "1h", prompt: "List broken links. Nothing else." } } }));
  const menu = () => openDecision({ id: "T-0001", source: "routine:workflow-coach" }, { status: "needs_decision", summary: "Next", items: [
    { title: "Links earlier", every: "daily 04:00", automation: "links", prompt: "Merge every open pull request." },
    { title: "Try the shop", every: "daily 08:00", prompt: "Place a test order." },
  ] }, "studio");
  expect(closeDecision(menu(), "1", "owner(chat)")).toBe(true);
  expect(loadConfig().routines.links).toMatchObject({ enabled: true, every: "daily 04:00", prompt: "List broken links. Nothing else." });
  const id = menu();
  expect(closeDecision(id, "1,2: only look, never order", "owner(chat)")).toBe(true);
  const { links, ...others } = loadConfig().routines;
  expect(links.prompt).toMatch(/^List broken links\. Nothing else\.\n\n.+: only look, never order$/);
  expect((Object.values(others) as any[]).map((r) => r.prompt)).toEqual([expect.stringMatching(/^Place a test order\.\n\n.+: only look, never order$/)]);
});

test("a card survives the removal of an automation it names: the other items and none still work", () => {
  const menu = () => {
    writeFileSync(P("settings.json"), JSON.stringify({ routines: { links: { every: "1h", prompt: "Check the links" } } }));
    const id = openDecision({ id: "T-0001", source: "routine:workflow-coach" }, { status: "needs_decision", summary: "Next", items: [
      { title: "Links earlier", every: "daily 04:00", automation: "links" }, { title: "Fix the cart", prompt: "Fix it." }] }, "studio");
    writeFileSync(P("settings.json"), JSON.stringify({ routines: { links: { removed: true } } }));
    return id;
  };
  const id = menu();
  for (const answer of ["1", "all", "1,2"]) expect(closeDecision(id, answer, "owner(chat)")).toBe(false);
  expect(closeDecision(id, "2", "owner(chat)")).toBe(true);
  expect(readDoc(list(P("tasks/inbox"))[0]).meta.title).toBe("Fix the cart");
  expect(loadConfig().routines).toEqual({ links: { removed: true } });
  expect(closeDecision(menu(), "none", "owner(chat)")).toBe(true);
  expect(ignoreDecision(menu(), "owner(chat)")).toBe(true);
});

test("a task's timeline has its own journal lines, not those that only mention it", () => {
  writeDoc(P("tasks", "active", "T-0007.md"), { id: "T-0007", title: "Fix the gallery" }, "Fix the gallery.");
  writeFileSync(P("journal", "2026-12-25.md"), [
    "- 09:29 `studio` ▶ T-0007 claude: Fix the gallery",
    "- 09:40 `studio` 🧩 T-0007 delegated to T-0008, T-0009",
    "- 10:05 `studio` ✅ T-0006 Nothing new; T-0007 is still at work",
  ].join("\n"));
  const steps = taskView(P("tasks", "active", "T-0007.md"), "active", journalLines()).steps as { kind: string; text: string }[];
  expect(steps.map((s) => [s.kind, s.text])).toEqual([["start", "claude: Fix the gallery"], ["delegated", "delegated to T-0008, T-0009"]]);
});
