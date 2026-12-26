import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { P, list, loadConfig, localTimeZone } from "../src/core";
import { runRoutines } from "../src/cli";
import { saveSettings } from "../src/server";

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
