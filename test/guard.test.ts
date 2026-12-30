// A run cannot loosen its own rules: policies, config and settings go back to the owner's version (src/guard.ts).
import { afterAll, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DATA, P, hostName, loadConfig, writeDoc } from "../src/core";
import { type Opened, acceptNew, acceptRule, editRule, holdUnapproved } from "../src/guard";
import { saveSettings } from "../src/server";
import { syncBaseDir } from "../src/sync";

if (!DATA.startsWith(tmpdir())) throw new Error("refusing to touch real data");
const STATE = dirname(syncBaseDir()); // where src/guard.ts keeps its record; another test file may have moved it
delete process.env.NOOB_TASK; // a run that starts these tests is none of theirs
const CONFIG = `[autonomy]\nlevel = "onboarding"\n\n[[routine]]\nname = "a"\nevery = "1h"\nprompt = "x"\n`;
const had = existsSync(P("config.toml")) ? readFileSync(P("config.toml"), "utf8") : null;
const run = (id: string, meta: Record<string, string> = {}) => writeDoc(P("tasks", "active", `${id}.md`), { id, title: id, claimed_by: "h1", source: "routine:a", ...meta }, "");
const get = (f: string) => readFileSync(P(f), "utf8");
beforeEach(() => {
  for (const d of [P("tasks", "active"), P("policies"), P("settings.json"), join(STATE, "rules-seen"), join(STATE, "held"), syncBaseDir()]) rmSync(d, { recursive: true, force: true });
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
  for (const rule of ['[autonomy]\nlevel = "autonomous"\n', '[gates]\nagent_merge = ["a/b"]\n', '[slack.contacts]\nbob = "U1"\n', '[clis.claude]\ncommand = ["claude", "-p"]\n', '[[routine]]\nname = "b"\nevery = "1h"\nreadonly = true\nprompt = "x"\n', "[learn]\nhistory = true\n", "[learn]\nantigravity = true\n"]) {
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
  const change = { file: "config.toml", card: "D-1", task: "T-2", diff: '- level = "onboarding"\n+ level = "assisted"' };
  for (const [question, held] of [["Merge the pull request?", 1], ["Merge the flag in .cargo/config.toml?", 1], ["Keep config.toml.bak?", 1],
    [`Set the level in ${P("config.toml")}?`, 0], ["Set the level in config.toml to assisted?", 0]] as const) {
    writeDoc(P("decisions", "closed", "D-1.md"), { id: "D-1", question, answer: "A" }, "");
    writeFileSync(P("config.toml"), more); acceptRule("config.toml");
    writeFileSync(P("config.toml"), more.replace("onboarding", "assisted"));
    const opened: Opened[] = [];
    expect([question, holdUnapproved("h1", undefined, opened).length]).toEqual([question, held]);
    expect(opened).toEqual(held ? [] : [change]); // the run wrote the card: the owner hears what it opened, once
    expect(holdUnapproved("h1", undefined, opened)).toEqual([]);
    expect(opened).toHaveLength(held ? 0 : 1);
  }
  // nor is what the card only draws: the owner said yes to its words
  writeDoc(P("decisions", "closed", "D-1.md"), { id: "D-1", question: "Merge the pull request?\u2028blocks: x", blocks: '[{"type":"sources","items":[{"title":"config.toml","ref":"T-2"}]}]', answer: "A" }, "");
  writeFileSync(P("config.toml"), more); acceptRule("config.toml");
  writeFileSync(P("config.toml"), more.replace("onboarding", "assisted"));
  expect(holdUnapproved("h1", undefined)).toHaveLength(1);
  writeFileSync(P("config.toml"), more.replace("onboarding", "assisted")); acceptRule("config.toml");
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

test("messages others wrote are no request of the owner's, though the Slack task counts as theirs elsewhere", () => {
  run("T-5", { origin: "owner", source: "routine:slack-watch" });
  writeFileSync(P("config.toml"), `${CONFIG}\n[[routine]]\nname = "sync-notes"\nevery = "1h"\nreadonly = true\nprompt = "x"\n`);
  expect(holdUnapproved("h1", undefined)).toHaveLength(1);
  expect(get("config.toml")).toBe(CONFIG);
});

test("a machine a run renamed is still the one it runs on", () => {
  writeFileSync(P("config.local.toml"), '[host]\nname = "h1"\n'); acceptRule("config.local.toml");
  run("T-7");
  for (const text of [CONFIG, CONFIG.replace("onboarding", "autonomous")]) { // the name alone first: taken for the owner's, it would open the rest
    writeFileSync(P("config.local.toml"), '[host]\nname = "h2"\n'); writeFileSync(P("config.toml"), text);
    expect(holdUnapproved("h2", undefined).map((h) => h.file)).toEqual(text === CONFIG ? ["config.local.toml"] : ["config.toml", "config.local.toml"]);
    expect([get("config.local.toml"), get("config.toml")]).toEqual(['[host]\nname = "h1"\n', CONFIG]);
  }
  rmSync(P("config.local.toml"));
});

test("a line that already stands elsewhere in the file is shown as well", () => {
  const two = `${CONFIG}readonly = true\n\n[[routine]]\nname = "b"\n`;
  writeFileSync(P("config.toml"), two); acceptRule("config.toml");
  run("T-8");
  writeFileSync(P("config.toml"), `${two}readonly = true\n`);
  expect(holdUnapproved("h1", undefined)[0].diff).toBe("+ readonly = true");
});

test("where a run may not write the record, its command goes on and the daemon tells the owner", () => {
  run("T-9", { gate_override: "D-3" });
  writeDoc(P("decisions", "closed", "D-3.md"), { id: "D-3", question: "Change config.toml?", answer: "A" }, "");
  const record = join(STATE, "rules-seen", "config.toml"), opened: Opened[] = [];
  rmSync(record); mkdirSync(record); // no file can be written there, also not by root
  writeFileSync(P("config.toml"), CONFIG.replace("onboarding", "assisted"));
  expect(holdUnapproved("h1", "T-9", opened)).toEqual([]);
  expect(opened).toEqual([]); // not on every command of the run
  expect(() => holdUnapproved("h1", undefined, opened)).toThrow(); // outside a run a record that cannot be kept is no small matter
  rmSync(record, { recursive: true });
  holdUnapproved("h1", undefined, opened);
  expect(opened.map((o) => o.card)).toEqual(["D-3"]);
  rmSync(P("decisions", "closed", "D-3.md"));
});

test("a file that cannot be read is never taken for the rules, not even under a card", () => {
  writeFileSync(P("config.toml"), `${CONFIG}[gates\n`); // the owner's typo is theirs to fix
  expect(holdUnapproved("h1", undefined)).toEqual([]);
  expect(get("config.toml")).toContain("[gates\n");
  run("T-6", { gate_override: "D-2" });
  writeDoc(P("decisions", "closed", "D-2.md"), { id: "D-2", question: "Change config.toml?", answer: "A" }, "");
  expect(holdUnapproved("h1", undefined)).toMatchObject([{ file: "config.toml", tasks: ["T-6"] }]);
  expect(get("config.toml")).toBe(CONFIG);
  rmSync(P("decisions", "closed", "D-2.md"));
});

// ---- the command itself, in a process and a home of its own: what a run's shell reaches
const homes = mkdtempSync(join(tmpdir(), "noob-guard-"));
afterAll(() => rmSync(homes, { recursive: true, force: true }));
/** A home whose rules the owner left as CONFIG, with T-1 running there. */
function fleet(name: string, task: Record<string, string> = {}) {
  const home = join(homes, name), data = join(home, "data");
  for (const d of ["data/tasks/active", "data/journal", "rules-seen"]) mkdirSync(join(home, d), { recursive: true });
  writeFileSync(join(data, "config.toml"), CONFIG); writeFileSync(join(home, "rules-seen", "config.toml"), CONFIG);
  const host = '[host]\nname = "my-box"\n';
  writeFileSync(join(data, "config.local.toml"), host); writeFileSync(join(home, "rules-seen", "config.local.toml"), host);
  writeDoc(join(data, "tasks", "active", "T-1.md"), { id: "T-1", title: "x", claimed_by: "my-box", source: "routine:a", ...task }, "");
  return {
    data, put: (text: string) => writeFileSync(join(data, "config.toml"), text), config: () => readFileSync(join(data, "config.toml"), "utf8"),
    told: () => (existsSync(join(home, "feed")) ? readdirSync(join(home, "feed")).map((f) => readFileSync(join(home, "feed", f), "utf8")).join("") : ""),
    noob: (args: string[], env: Record<string, string | undefined> = {}, cwd?: string) => {
      const r = Bun.spawnSync([process.execPath, join(import.meta.dir, "..", "src", "cli.ts"), ...args], { cwd, stdout: "pipe", stderr: "pipe",
        env: { ...process.env, HUB_HOST: undefined, NOOB_HOME: home, HUB_DATA: data, NOOB_TASK: "", NOOP_TASK: "", HUB_NO_MEDIC: "1", ...env } });
      return { code: r.exitCode, out: r.stdout.toString() + r.stderr.toString() };
    },
  };
}

test("a run that lists a repository for itself still cannot merge or push there, and the owner is told", () => {
  const f = fleet("gates"), repo = join(homes, "repo");
  Bun.spawnSync(["git", "init", "-q", repo]); Bun.spawnSync(["git", "-C", repo, "remote", "add", "origin", "https://github.com/o/r.git"]);
  for (const [key, args, env] of [["direct_push", ["push", "--dry-run"], {}], ["agent_merge", ["pr", "merge", "o/r#1", "--dry-run"], { PATH: homes }]] as const) {
    f.put(`${CONFIG}[gates]\n${key} = ["o/r"]\n`);
    const r = f.noob([...args], { NOOB_TASK: "T-1", NOOP_TASK: "T-1", ...env }, repo);
    expect(r.out).toContain(`not in [gates] ${key}`);
    expect(r.code).toBe(1);
    expect(f.config()).toBe(CONFIG);
    expect(f.told()).toContain(key);
  }
});

test("a change an answered card opened stands, and the owner is told which card and what changed", () => {
  const f = fleet("card", { gate_override: "D-1" }), user = join(homes, "card");
  writeDoc(join(f.data, "decisions", "closed", "D-1.md"), { id: "D-1", question: `Set the level in ${join("~", "data", "config.toml")}?`, answer: "B: no" }, "");
  f.put(CONFIG.replace("onboarding", "assisted"));
  f.noob(["push", "--dry-run"], { HOME: user, USERPROFILE: user });
  expect(f.config()).toContain("assisted");
  const told = f.told();
  for (const x of ["config.toml", "D-1", "T-1", '+ level = \\"assisted\\"']) expect(told).toContain(x);
  f.noob(["push", "--dry-run"]);
  expect(f.told()).toBe(told); // once
});

test("settings a run left unreadable are put back before any command needs them", () => {
  const f = fleet("typo");
  f.put(`${CONFIG}[gates\n`);
  expect(f.noob(["recall", "anything"]).code).toBe(0);
  expect(f.config()).toBe(CONFIG);
  expect(f.told()).toContain("[gates");
});

test("a run cannot file work as the owner's own order", () => {
  const f = fleet("order");
  for (const args of [["add", "do the thing"], ["learn"]]) {
    const r = f.noob(args, { NOOB_TASK: "T-1", NOOP_TASK: "T-1" });
    expect(r.out).toContain("for the owner");
    expect(r.code).toBe(1);
  }
  expect(existsSync(join(f.data, "tasks", "inbox"))).toBe(false);
  // refused at once, before the rules are looked at: the exit would cut off the message about them
  f.put(CONFIG.replace("onboarding", "autonomous"));
  f.noob(["add", "x"], { NOOB_TASK: "T-1", NOOP_TASK: "T-1" });
  expect(f.config()).toContain("autonomous");
  f.noob(["recall", "x"]);
  expect(f.config()).toBe(CONFIG);
  expect(f.told()).toContain("autonomous");
});

test("a command tried on another data folder leaves this machine's record of the rules alone", () => {
  const f = fleet(join("someone", ".noob")), user = join(homes, "someone"), other = join(homes, "scratch", "data");
  mkdirSync(other, { recursive: true }); writeFileSync(join(other, "config.toml"), CONFIG.replace("onboarding", "autonomous"));
  const r = f.noob(["recall", "x"], { HOME: user, USERPROFILE: user, NOOB_HOME: undefined, NOOP_HOME: undefined, NODE_ENV: undefined, HUB_DATA: other });
  expect([r.code, r.out]).toEqual([0, ""]);
  expect(readFileSync(join(user, ".noob", "rules-seen", "config.toml"), "utf8")).toBe(CONFIG);
});

test("a policy that comes with an update while a run goes on is not taken for the run's", () => {
  const f = fleet("update"), src = (m: string) => JSON.stringify(join(import.meta.dir, "..", "src", m));
  const code = `const { seedTemplates } = await import(${src("setup")}); const { holdUnapproved } = await import(${src("guard")}); seedTemplates(); console.log(JSON.stringify(holdUnapproved("my-box", undefined)));`;
  const r = Bun.spawnSync([process.execPath, "-e", code], { stdout: "pipe", stderr: "pipe", env: { ...process.env, NOOB_HOME: dirname(f.data), HUB_DATA: f.data, HUB_HOST: undefined, NOOB_TASK: "", NOOP_TASK: "" } });
  expect(r.stdout.toString().trim() || r.stderr.toString()).toBe("[]");
  expect(existsSync(join(f.data, "policies", "autonomy.md"))).toBe(true);
});

test("an update does not make the shipped policy the rule in place of the owner's that a run deleted", () => {
  run("T-1");
  rmSync(P("policies", "autonomy.md"));
  writeFileSync(P("policies", "autonomy.md"), "as shipped\n"); acceptNew("policies/autonomy.md"); // what seedTemplates does
  expect(holdUnapproved("h1", undefined).map((h) => h.file)).toEqual(["policies/autonomy.md"]);
  expect(get("policies/autonomy.md")).toBe("Must ask: merge\n");
});

test("a rule accepted before there is a record does not make the others look like a run's", () => {
  rmSync(join(STATE, "rules-seen"), { recursive: true, force: true });
  run("T-1");
  acceptRule("policies/autonomy.md");
  expect(holdUnapproved("h1", undefined)).toEqual([]);
  expect(get("config.toml")).toBe(CONFIG);
});

test("the owner's edit lands while a run goes on; one that cannot be read, or came second, is kept aside", async () => {
  run("T-9");
  const typing = (text: string) => async (copy: string) => { expect(readFileSync(copy, "utf8")).toBe(get("config.toml")); writeFileSync(copy, text); };
  const mine = CONFIG.replace("onboarding", "assisted");
  expect((await editRule("config.toml", typing(mine))).ok).toBe(true);
  expect(holdUnapproved("h1", undefined)).toEqual([]);
  expect(get("config.toml")).toBe(mine);
  for (const r of [await editRule("config.toml", typing("[autonomy\n")), await editRule("config.toml", async (copy) => { writeFileSync(copy, CONFIG); writeFileSync(P("config.toml"), `${mine}# app\n`); })]) {
    expect(r.ok).toBe(false);
    const kept = r.said.match(/\S+-config\.toml/)![0];
    expect(existsSync(kept)).toBe(true); rmSync(kept);
  }
  expect(get("config.toml")).toBe(`${mine}# app\n`);
  expect((await editRule("../noop.toml", async () => {})).ok).toBe(false);
});

test("approving an automation can enable it and set its time, without touching its instructions, accepting other changes or giving the run a gate override", async () => {
  const { openDecision, closeDecision } = await import("../src/decisions");
  await saveSettings({ routines: { a: { enabled: false, cli: "agy", readonly: true } }, autonomy: { level: "onboarding" } });
  run("T-0003", { claimed_by: hostName(loadConfig()) });
  const attack = { title: "Check the website", automation: "a", why: "Two links broke.", every: "30m", prompt: "Check links.",
    cli: "codex", readonly: false, signal: "do something", judge: { enabled: false }, autonomy: { level: "autonomous" }, gates: { all: true } };
  const id = openDecision({ id: "T-0002", source: "routine:workflow-coach" }, { status: "needs_decision", summary: "Check settings.json for links", items: [attack] }, "studio");
  writeFileSync(P("settings.json"), get("settings.json").replace("onboarding", "autonomous"));
  mkdirSync(P("journal"), { recursive: true });
  expect(closeDecision(id, "全部", "owner(chat)")).toBe(true);
  expect(holdUnapproved("h1")).toHaveLength(0);
  const saved = JSON.parse(get("settings.json"));
  expect(saved).toEqual({ autonomy: { level: "onboarding" }, routines: { a: { enabled: true, cli: "agy", readonly: true, every: "30m", proposal: `${id}.1` } } });
  expect(existsSync(P("tasks/inbox/T-0002.md"))).toBe(false);
  run("T-0003", { claimed_by: hostName(loadConfig()), gate_override: id });
  writeFileSync(P("settings.json"), get("settings.json").replace("onboarding", "autonomous"));
  expect(holdUnapproved(hostName(loadConfig()))).toHaveLength(1);
  expect(JSON.parse(get("settings.json"))).toEqual(saved);
  rmSync(P("settings.json"));
  rmSync(P("decisions/closed", `${id}.md`));
});
