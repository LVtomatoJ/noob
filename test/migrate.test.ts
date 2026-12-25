// `noob migrate` on a fleet set up around roles: the same work keeps its CLIs, nothing is lost, nothing runs again.
import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { clisFor } from "../src/work";

const root = mkdtempSync(join(tmpdir(), "noob-migrate-test-")), home = join(root, "home"), data = join(home, "data"), bundle = join(root, "bundle");
afterAll(() => rmSync(root, { recursive: true, force: true }));
const put = (p: string, s: string) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, s); };
const CONFIG = `[fleet]
primary = "pc"

[clis]
routine_agents = ["dispatcher"]
[clis.agents]
# a note on this list
release-manager = ["claude"]

# what may run by itself
[autonomy]
level = "assisted"

[[routine]]
name = "inbound"
every = "60m"
agent = "dispatcher"
prompt = """Look at what came in.
agent = "dispatcher" in this text stays.
Hand fixes to rust-maintainer."""

[[routine]]
name = "own-prs"
every = "30m"
agent = "rust-maintainer"
prompt = "Keep my pull requests mergeable."
`;
put(join(data, "config.toml"), CONFIG);
put(join(data, "settings.json"), JSON.stringify({ clis: { agents: { lead: ["claude", "codex"], dispatcher: ["agy", "codex"], "rust-maintainer": ["claude", "agy"], architect: ["codex"] } }, routines: { inbound: { every: "2h", agent: "dispatcher" } } }));
put(join(data, "policies", "autonomy.md"), "# Autonomy\nAsk before a release.\n");
put(join(data, "policies", "review.md"), "# Review\nEvery change gets a reviewer.\n");
put(join(data, "memory", "projects.md"), "# Projects\n- shop: hand work to the lead\n");
put(join(data, "agents", "rust-maintainer", "memory.md"), "- Build with --locked\n");
put(join(data, "channels", "shop.md"), "---\nname: Shop\nstatus: active\n---\n");
put(join(data, "tasks", "waiting", "T-0001.md"), "---\nid: T-0001\ntitle: ship it\nagent: rust-maintainer\nsource: owner\nwaiting_on: D-0001\n---\nbody\n");
put(join(data, "decisions", "open", "D-0001.md"), "---\nid: D-0001\ntask: T-0001\nquestion: ship?\noptions: A: yes | B: no\n---\n");
put(join(data, "journal", ".gitkeep"), "");
put(join(data, "logs", "routine-state.json"), JSON.stringify({ inbound: "2026-12-25T00:00:00Z" }));
put(join(bundle, "data.patch"), `diff --git a/memory/projects.md b/memory/projects.md
--- a/memory/projects.md
+++ b/memory/projects.md
@@ -1,2 +1,2 @@
 # Projects
-- shop: hand work to the lead
+- shop: deploys on Fridays never
diff --git a/policies/autonomy.md b/policies/autonomy.md
--- a/policies/autonomy.md
+++ b/policies/autonomy.md
@@ -1,2 +1,2 @@
 # Autonomy
-Ask before a refund.
+Ask before a refund or a release.
`);
put(join(bundle, "skills", "shop", "shop-deploy", "SKILL.md"), "---\nname: shop-deploy\ndescription: Deploy the shop. Use when a change to the shop goes live.\n---\n# Deploy\nBuild, copy, check the front page.\n");

const run = (...args: string[]) => {
  const r = Bun.spawnSync([process.execPath, join(import.meta.dir, "..", "src", "cli.ts"), ...args], { env: { ...process.env, NOOB_HOME: home, HUB_DATA: data, HUB_HOST: "pc", NOOB_TASK: "" }, stdout: "pipe", stderr: "pipe" });
  return { code: r.exitCode, out: r.stdout.toString() + r.stderr.toString() };
};
const files = (dir: string): Record<string, string> => Object.fromEntries(readdirSync(dir).flatMap((f) => { const p = join(dir, f); return statSync(p).isDirectory() ? Object.entries(files(p)) : [[p, readFileSync(p, "utf8")]]; }));
const cfg = () => { const c = Bun.TOML.parse(readFileSync(join(data, "config.toml"), "utf8")) as any, ui = JSON.parse(readFileSync(join(data, "settings.json"), "utf8")); return { ...c, clis: { ...c.clis, ...ui.clis, agents: { ...c.clis?.agents, ...ui.clis?.agents } } }; };
const work = [{ source: "routine:inbound", agent: "noob" }, { source: "routine:own-prs", agent: "noob" }, { source: "owner", agent: "noob" }, { source: "owner", agent: "rust-maintainer" }];

test("a dry run shows the change and makes none", () => {
  const before = files(data), r = run("migrate", bundle);
  expect(r.code).toBe(0);
  expect(r.out).toContain('-agent = "rust-maintainer"');
  expect(r.out).toContain("Nothing was changed");
  expect(files(data)).toEqual(before);
});

test("applied: same CLIs for the same work, records untouched, a second run changes nothing", () => {
  const before = files(data), clis = work.map((m) => clisFor(m, cfg()));
  const r = run("migrate", bundle, "--apply");
  expect(r.code).toBe(0);
  expect(work.map((m) => clisFor(m, cfg()))).toEqual(clis);
  const toml = readFileSync(join(data, "config.toml"), "utf8"), ui = JSON.parse(readFileSync(join(data, "settings.json"), "utf8"));
  expect(toml).toContain('agent = "dispatcher" in this text stays.');
  expect(toml).toContain("# what may run by itself\n[autonomy]");
  expect(toml).not.toMatch(/^agent = "(dispatcher|rust-maintainer)"$/m);
  expect(ui.clis.agents).toEqual({ "rust-maintainer": ["claude", "agy"] }); // T-0001 still names it
  expect(ui.routines.inbound).toEqual({ every: "2h" });
  // the method policy is out of the prompts but not lost; prepared text landed where it fits and is reported where not
  expect(existsSync(join(data, "policies", "review.md"))).toBe(false);
  expect(readFileSync(join(data, "memory", "archive", "policies", "review.md"), "utf8")).toContain("Every change");
  expect(readFileSync(join(data, "memory", "projects.md"), "utf8")).toContain("Fridays");
  expect(r.out).toContain("policies/autonomy.md: changed since the bundle was made");
  expect(r.out).toContain("automation inbound: its prompt still names rust-maintainer");
  expect(r.out).toContain("shop/shop-deploy@1 waits for the owner");
  expect(run("skill", "list").out).toContain("decision-card@1 "); // the shipped ones are in use, not proposals beside it
  for (const p of ["tasks/waiting/T-0001.md", "decisions/open/D-0001.md", "logs/routine-state.json", "agents/rust-maintainer/memory.md"])
    expect(readFileSync(join(data, p), "utf8")).toBe(before[join(data, p)]);
  const kept = join(home, "migrated", readdirSync(join(home, "migrated"))[0]);
  expect(readFileSync(join(kept, "config.toml"), "utf8")).toBe(CONFIG);

  const after = files(data), again = run("migrate", bundle, "--apply");
  expect(again.code).toBe(0);
  expect(again.out).toContain("Settings and policies need no change.");
  expect(again.out).toContain("memory/projects.md: already has the prepared text");
  expect(again.out).toContain("shop/shop-deploy: v1 already says this");
  expect(files(data)).toEqual(after);
});

test("a run cannot migrate, and a machine that is not the primary only looks", () => {
  const env = { ...process.env, NOOB_HOME: home, HUB_DATA: data, HUB_HOST: "laptop", NOOB_TASK: "" };
  const as = (extra: Record<string, string>) => Bun.spawnSync([process.execPath, join(import.meta.dir, "..", "src", "cli.ts"), "migrate", "--apply"], { env: { ...env, ...extra }, stdout: "pipe", stderr: "pipe" });
  expect(as({ NOOB_TASK: "T-0001", HUB_HOST: "pc" }).stderr.toString()).toContain("for the owner");
  expect(as({}).stderr.toString()).toContain("primary");
});

test("moving to skills loosens no level: a freer role's automation goes by the level of all work, and the owner is told", async () => {
  const { areaSettings } = await import("../src/migrate");
  const notes: string[] = [], cfg = { autonomy: { level: "assisted", agents: { a: "autonomous", b: "onboarding", c: "assisted" } } };
  const next = areaSettings({}, cfg, { free: "a", strict: "b", same: "c" }, new Set(), notes);
  expect(next.autonomy).toEqual({ areas: { strict: "onboarding" } });
  expect(notes.map((n) => n.split(":")[0])).toEqual(["automation free", "automation strict"]);
});

test("the automations that come with the code keep what was set for the role they used to run as", () => {
  const ask = ["security-check", "learn-me", "discord-digest"];
  const look = (dir: string, ...args: string[]) => {
    const r = Bun.spawnSync([process.execPath, ...(args.length ? [join(import.meta.dir, "..", "src", "cli.ts"), ...args] : ["-e", `
      const { loadConfig } = await import("./src/core"), { clisFor, level } = await import("./src/work"), cfg = loadConfig();
      console.log(JSON.stringify(${JSON.stringify(ask)}.map((n) => { const m = { source: "routine:" + n, agent: "noob" }; return [clisFor(m, cfg) ?? null, level(cfg, m)]; })));`])],
      { cwd: join(import.meta.dir, ".."), env: { ...process.env, NOOB_HOME: dir, HUB_DATA: join(dir, "data"), HUB_HOST: "pc", NOOB_TASK: "" }, stdout: "pipe", stderr: "pipe" });
    return args.length ? r.stdout.toString() : JSON.parse(r.stdout.toString());
  };
  // with the role's folder, and on a fleet that never had it: lead ran the check there
  for (const [name, role, want] of [["had", "ops-watcher", [[["claude"], "onboarding"], [["claude"], "autonomous"], [null, "autonomous"]]],
    ["never", "lead", [[["claude"], "onboarding"], [["codex"], "autonomous"], [["claude"], "onboarding"]]]] as const) {
    const dir = join(root, name);
    put(join(dir, "data", "config.toml"), `[fleet]\nprimary = "pc"\n[clis.agents]\n${role} = ["claude"]\napprentice = ["${name === "had" ? "claude" : "codex"}"]\n[autonomy]\nlevel = "autonomous"\n[autonomy.agents]\n${role} = "onboarding"\n[[routine]]\nname = "learn-me"\nevery = "1d"\nkind = "learn"\n`);
    put(join(dir, "data", "journal", ".gitkeep"), "");
    if (name === "had") put(join(dir, "data", "agents", role, "profile.md"), "# Watches the machines\n");
    expect([name, look(dir)]).toEqual([name, want]);
    expect(look(dir, "migrate", "--apply")).toContain('! automation security-check: "onboarding" came from its role');
    expect(readFileSync(join(dir, "data", "config.toml"), "utf8")).not.toContain(".agents]");
    expect([name, look(dir)]).toEqual([name, want]);
  }
});
