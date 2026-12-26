import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { P, list, loadConfig, localTimeZone, readDoc, writeDoc } from "../src/core";
import { routineNow, runRoutines, wakeParents } from "../src/cli";
import { saveSettings, taskView } from "../src/server";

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
