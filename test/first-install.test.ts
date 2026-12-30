// What a new install asks, and what its automations are called.
import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { TITLES } from "../src/builtin-routines";
import { P, loadConfig } from "../src/core";
import { settingsView } from "../src/server";

const CLI = resolve(import.meta.dir, "../src/cli.ts"), root = resolve(import.meta.dir, "..");
/** `noob init` on a machine with nothing on it. `answers`: someone at the terminal, who types them in turn. */
async function install(answers?: string[], args = ["--primary"], home = mkdtempSync(join(tmpdir(), "noob-first-")), hub = home) {
  const env = { ...process.env, HOME: home, USERPROFILE: home, NOOB_HOME: home, NOOP_HOME: home, HUB_DATA: join(home, "data"), HUB_HOST: args[0] === "--primary" ? "pc" : "w2", HUB_SYNC_FAKE: join(hub, "worker.sqlite"), NOOB_TASK: undefined, NOOP_TASK: undefined };
  let out = "", left = [...(answers ?? [])];
  const proc = answers
    ? Bun.spawn(["bun", CLI, "init", ...args], { env, terminal: { cols: 400, rows: 50, data: (t, d) => {
        out += new TextDecoder().decode(d);
        if (/\[(?:1|y\/N)\]\s*$/.test(out) && left.length) { out += "\n"; t.write(`${left.shift()}\r`); }
      } } })
    : Bun.spawn(["bun", CLI, "init", ...args], { env, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  if (!answers) out = await new Response(proc.stdout as ReadableStream).text();
  expect(await proc.exited).toBe(0);
  const read = (f: string) => Bun.TOML.parse(readFileSync(join(home, "data", f), "utf8")) as any;
  return { home, out, left, config: read("config.toml"), local: read("config.local.toml") };
}

// Windows has no pseudo-terminal in Bun
test.skipIf(process.platform === "win32")("a new install asks for the language, then whether Noob may read the conversations on this machine; only a yes is one", async () => {
  const [yes, no, enter] = await Promise.all([install(["2", "y"]), install(["1", "n"]), install(["", ""])]);
  expect([yes.config.owner.language, yes.local.learn.history, yes.left]).toEqual(["en", true, []]);
  expect(yes.out).toContain("May it read them?");
  expect([no.config.owner.language, no.local.learn.history, no.left]).toEqual([undefined, false, []]);
  expect(no.out).toContain("允许它读吗？");
  expect(no.out).toContain("noob edit config.local.toml");
  expect([enter.config.owner.language, enter.local.learn.history]).toEqual([undefined, false]);
  // the next machine is asked about the conversations on it, in the language chosen on the first
  const next = await install(["y"], ["--worker", "http://unused", "--token", "x"], undefined, yes.home);
  expect([next.out.includes("May it read them?"), next.local.learn.history, next.left]).toEqual([true, true, []]);
  // a second run asks nothing, and neither does it touch a machine set up before there was a question
  const again = await install([], ["--primary"], yes.home);
  expect([again.config.owner.language, again.local.learn.history]).toEqual(["en", true]);
  writeFileSync(join(no.home, "data", "config.local.toml"), "[host]\n");
  expect((await install([], ["--primary"], no.home)).local).toEqual({ host: {} });
  // nor is the answer taken for something a run did, when one is under way here
  rmSync(join(enter.home, "data", "config.local.toml"));
  mkdirSync(join(enter.home, "data", "tasks", "active"), { recursive: true });
  writeFileSync(join(enter.home, "data", "tasks", "active", "T-0001.md"), `---\nid: T-0001\ntitle: x\nsource: routine:evolve\nclaimed_by: pc\n---\n`);
  expect((await install(["n"], ["--primary"], enter.home)).local.learn.history).toBe(false);
  for (const x of [yes, no, enter, next]) rmSync(x.home, { recursive: true, force: true });
}, 60_000);

// where Antigravity was used, it has a question of its own: a yes to the other two is not one to it
test.skipIf(process.platform === "win32")("a new install asks about Antigravity separately, where it was used", async () => {
  const used = () => { const home = mkdtempSync(join(tmpdir(), "noob-first-")); mkdirSync(join(home, ".gemini", "antigravity-cli"), { recursive: true }); writeFileSync(join(home, ".gemini", "antigravity-cli", "history.jsonl"), ""); return home; };
  const [without, no, yes] = await Promise.all([install(["2", "y"]), install(["2", "y", ""], undefined, used()), install(["1", "n", "y"], undefined, used())]);
  expect([without.local.learn, without.out.includes("Antigravity")]).toEqual([{ history: true, antigravity: false }, false]);
  expect([no.local.learn, no.left]).toEqual([{ history: true, antigravity: false }, []]);
  expect(no.out).toContain("set antigravity = true");
  expect([yes.local.learn, yes.left]).toEqual([{ history: false, antigravity: true }, []]);
  for (const x of [without, no, yes]) rmSync(x.home, { recursive: true, force: true });
}, 60_000);

test("with nobody to ask, the conversations are left alone, and the output says how to change that", async () => {
  const r = await install();
  expect([r.config.owner.language, r.local.learn.history]).toEqual([undefined, false]);
  expect(r.out).toContain("noob edit config.local.toml");
  rmSync(r.home, { recursive: true, force: true });
}, 30_000);

test("every automation of a new install has a name in both languages, until the owner gives it one", () => {
  const config = readFileSync(join(root, "templates", "config.toml"), "utf8");
  const shown = () => Object.fromEntries(settingsView().effective.routines.map((r: any) => [r.name, [r.desc, r.titles]]));
  mkdirSync(P(), { recursive: true });
  writeFileSync(P("config.toml"), config);
  const names = loadConfig().routine.map((r: any) => r.name);
  expect(names.sort()).toEqual(Object.keys(TITLES).sort());
  expect(shown()).toEqual(Object.fromEntries(names.map((n: string) => [n, [TITLES[n].zh, TITLES[n]]])));
  writeFileSync(P("config.toml"), config.replace('# language = "en"', 'language = "en"'));
  expect(shown()).toEqual(Object.fromEntries(names.map((n: string) => [n, [TITLES[n].en, TITLES[n]]])));
  writeFileSync(P("settings.json"), JSON.stringify({ routines: { evolve: { desc: "Mine" }, "security-check": { desc: "我的检查" }, own: { every: "1h", prompt: "Look at it. Then stop." } } }));
  expect(shown()).toMatchObject({ evolve: ["Mine", undefined], "security-check": ["我的检查", undefined], own: ["Look at it.", undefined] });
  rmSync(P("settings.json")); rmSync(P("config.toml"));
});
