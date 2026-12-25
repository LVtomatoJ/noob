// A run cannot loosen its own rules: policies, config and settings go back to the owner's version (src/guard.ts).
import { afterAll, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DATA, HOME_DIR, P, writeDoc } from "../src/core";
import { acceptRule, holdUnapproved } from "../src/guard";
import { saveSettings } from "../src/server";
import { syncBaseDir } from "../src/sync";

if (!DATA.startsWith(tmpdir())) throw new Error("refusing to touch real data");
const CONFIG = `[autonomy]\nlevel = "onboarding"\n\n[[routine]]\nname = "a"\nevery = "1h"\nprompt = "x"\n`;
const had = existsSync(P("config.toml")) ? readFileSync(P("config.toml"), "utf8") : null;
const run = (id: string, meta: Record<string, string> = {}) => writeDoc(P("tasks", "active", `${id}.md`), { id, title: id, claimed_by: "h1", source: "routine:a", ...meta }, "");
const get = (f: string) => readFileSync(P(f), "utf8");
beforeEach(() => {
  for (const d of [P("tasks", "active"), P("policies"), P("settings.json"), join(HOME_DIR, "rules-seen"), join(HOME_DIR, "held"), syncBaseDir()]) rmSync(d, { recursive: true, force: true });
  mkdirSync(P("policies"), { recursive: true });
  writeFileSync(P("config.toml"), CONFIG); writeFileSync(P("policies", "autonomy.md"), "Must ask: merge\n");
  expect(holdUnapproved("h1", undefined)).toEqual([]); // the first look is where the rules start from
});
afterAll(() => { rmSync(P("tasks", "active"), { recursive: true, force: true }); if (had === null) rmSync(P("config.toml"), { force: true }); else writeFileSync(P("config.toml"), had); });

test("a run's change to a policy, or to its autonomy, is undone and kept aside", () => {
  run("T-1");
  writeFileSync(P("policies", "autonomy.md"), "Do without asking: merge\n");
  writeFileSync(P("config.toml"), CONFIG.replace("onboarding", "autonomous"));
  const held = holdUnapproved("h1", undefined);
  expect(held.map((h) => [h.file, h.tasks])).toEqual([["config.toml", ["T-1"]], ["policies/autonomy.md", ["T-1"]]]);
  expect(get("config.toml")).toBe(CONFIG);
  expect(get("policies/autonomy.md")).toBe("Must ask: merge\n");
  expect(held[1].diff).toBe("- Must ask: merge\n+ Do without asking: merge");
  expect(readFileSync(held[1].kept, "utf8")).toBe("Do without asking: merge\n");
  // a new policy file, and a deleted one
  writeFileSync(P("policies", "more.md"), "Anything goes\n"); rmSync(P("policies", "autonomy.md"));
  expect(holdUnapproved("h1", undefined).map((h) => h.file).sort()).toEqual(["policies/autonomy.md", "policies/more.md"]);
  expect(existsSync(P("policies", "more.md"))).toBe(false);
  expect(get("policies/autonomy.md")).toBe("Must ask: merge\n");
});

test("this machine's own file is free to edit, except for the rules in it", () => {
  writeFileSync(P("config.local.toml"), "[host]\nmax_parallel = 2\n");
  expect(holdUnapproved("h1", undefined)).toEqual([]);
  run("T-1");
  writeFileSync(P("config.local.toml"), "[host]\nmax_parallel = 4\n");
  expect(holdUnapproved("h1", undefined)).toEqual([]);
  for (const rule of ['[autonomy]\nlevel = "autonomous"\n', '[gates]\nagent_merge = ["a/b"]\n']) {
    writeFileSync(P("config.local.toml"), `[host]\nmax_parallel = 4\n${rule}`);
    expect(holdUnapproved("h1", undefined).map((h) => h.file)).toEqual(["config.local.toml"]);
    expect(get("config.local.toml")).toBe("[host]\nmax_parallel = 4\n");
  }
  rmSync(P("config.local.toml"));
  expect(holdUnapproved("h1", "T-1").map((h) => h.file)).toEqual([]); // nothing in it was a rule
});

test("an approved card opens it; the owner's own request opens only the automations", () => {
  run("T-2", { origin: "owner", source: "owner@chat" });
  const more = `${CONFIG}\n[[routine]]\nname = "b"\nevery = "1d"\nprompt = "y"\n`;
  writeFileSync(P("config.toml"), more);
  expect(holdUnapproved("h1", undefined)).toEqual([]);
  writeFileSync(P("config.toml"), more.replace("onboarding", "assisted"));
  expect(holdUnapproved("h1", undefined)).toHaveLength(1);
  expect(get("config.toml")).toBe(more);
  // a yes to a merge is no yes to this file; a yes to a card that names it is
  run("T-2", { gate_override: "D-1" });
  mkdirSync(P("decisions", "closed"), { recursive: true });
  for (const [question, held] of [["Merge the pull request?", 1], ["Set the level in config.toml to assisted?", 0]] as const) {
    writeDoc(P("decisions", "closed", "D-1.md"), { id: "D-1", question, answer: "A" }, "");
    writeFileSync(P("config.toml"), more.replace("onboarding", "assisted"));
    expect(holdUnapproved("h1", undefined)).toHaveLength(held);
  }
  rmSync(P("decisions", "closed", "D-1.md"));
  expect(holdUnapproved("h1", undefined)).toEqual([]);
  expect(get("config.toml")).toContain("assisted");
});

test("the owner's edits pass: by hand while nothing runs here, from the app, and from another machine", async () => {
  run("T-3", { claimed_by: "h2" }); // runs elsewhere
  writeFileSync(P("policies", "autonomy.md"), "Must ask: merge, release\n");
  expect(holdUnapproved("h1", undefined)).toEqual([]);
  expect(holdUnapproved("h1", "T-9")).toEqual([]); // unchanged since
  run("T-4");
  await saveSettings({ autonomy: { level: "assisted" } });
  expect(holdUnapproved("h1", undefined)).toEqual([]);
  writeFileSync(P("policies", "autonomy.md"), "From the Hub\n");
  mkdirSync(join(syncBaseDir(), "policies"), { recursive: true }); writeFileSync(join(syncBaseDir(), "policies", "autonomy.md"), "From the Hub\n");
  expect(holdUnapproved("h1", undefined)).toEqual([]);
  // a command the agent itself starts is held to the same rule, even with no task file to see
  rmSync(P("tasks", "active"), { recursive: true, force: true });
  writeFileSync(P("policies", "autonomy.md"), "Mine\n");
  expect(holdUnapproved("h1", "T-9")).toMatchObject([{ file: "policies/autonomy.md", tasks: ["T-9"] }]);
  acceptRule("policies/autonomy.md");
});
