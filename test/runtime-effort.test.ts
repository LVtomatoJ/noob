// The same model can run with different reasoning settings. A choice belongs to its scope and runner.
import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { taskPick } from "../src/cli";
import { chatTimeoutMs } from "../src/brain";
import { cliCommand, taskRunConfig } from "../src/runner";
import { scopedModel } from "../src/work";

const cfg = {
  clis: {
    models: { general: { codex: "astra", claude: "opus" }, web: { codex: "luna" }, sweep: { claude: "sonnet" } },
    efforts: { general: { codex: "persistent", claude: "max" }, web: { codex: "high" } },
  },
};
const task = { channels: "web", source: "approved:routine:sweep" };
test("task and retry efforts travel with the selected model, never with a previous run or another runner", () => {
  expect(scopedModel({}, cfg, "codex")).toEqual({ cli: "codex", model: "astra", effort: "persistent" });
  expect(scopedModel(task, cfg, "codex")).toEqual({ cli: "codex", model: "luna", effort: "high" });
  expect(scopedModel(task, cfg, "claude")).toEqual({ cli: "claude", model: "sonnet" });
  const picked = { ...task, ...taskPick("codex:astra", "low"), effort: "xhigh", model: "previous" };
  expect(scopedModel(picked, cfg, "codex")).toEqual({ cli: "codex", model: "astra", effort: "low" });
  const retry = { ...picked, cli: "codex", cli_restore: "auto", retry_model: "sol", retry_effort: "medium" };
  expect(scopedModel(retry, cfg, "codex")).toEqual({ cli: "codex", model: "sol", effort: "medium" });
  expect(scopedModel({ ...retry, retry_effort: undefined }, cfg, "codex")).toEqual({ cli: "codex", model: "sol" });
  expect(scopedModel({ ...retry, cli_restore: undefined }, cfg, "codex")).toEqual({ cli: "codex", model: "astra", effort: "low" });
  expect(scopedModel(retry, cfg, "claude")).toEqual({ cli: "claude", model: "sonnet" });
  expect(scopedModel({ ...task, effort_codex: "max", model_codex: "bad id" }, cfg, "codex")).toEqual({ cli: "codex", model: "luna", effort: "high" });
  expect(scopedModel({ ...task, effort_codex: "--bad", model_codex: "sol" }, cfg, "codex")).toEqual({ cli: "codex", model: "sol" });
});

test("long reasoning gets a longer per-generation deadline without changing automatic routes or owner timeouts", () => {
  for (const level of ["high", "xhigh", "max", "ultra", "persistent"] as const) {
    expect(chatTimeoutMs({}, level)).toBe(180_000);
    expect(chatTimeoutMs({ router: { timeout_seconds: 73 } }, level)).toBe(73_000);
    expect(chatTimeoutMs({ router: { timeout_seconds: 73 } }, level, true)).toBe(73_000);
  }
  for (const level of [undefined, "none", "minimal", "low", "medium"] as const) expect(chatTimeoutMs({}, level)).toBe(45_000);
  expect(chatTimeoutMs({}, undefined, true)).toBe(180_000);
});

test("offline Antigravity still honors the old, known Carbon levels without guessing other variants", () => {
  const model = "gemini-4-carbon-low", cli = "agy";
  const run = (level: string) => taskRunConfig({}, { model_agy: model, effort_agy: level }, cli).clis.agy.model;
  expect(run("medium")).toBe("gemini-4-carbon-medium");
  expect(run("xhigh")).toBe(model);
});

test("native flags ignore unknown values, allow Codex persistent and never rewrite a custom command", () => {
  const command = ["my-command", "literal"];
  expect(cliCommand("codex", { clis: { codex: { reasoning_effort: "persistent" } } })).toContain('model_reasoning_effort="persistent"');
  for (const cli of ["claude", "agy"]) {
    expect(cliCommand(cli, { clis: { [cli]: { effort: "--help" } } })).not.toContain("--effort");
    expect(cliCommand(cli, { clis: { [cli]: { effort: "persistent" } } })).not.toContain("--effort");
    expect(cliCommand(cli, { clis: { [cli]: { command, effort: "high" } } })).toBe(command);
  }
});

test.skipIf(process.platform === "win32")("the router, judge and each task attempt run with their own validated settings", () => {
  const bin = mkdtempSync(join(tmpdir(), "noob-efforts-"));
  try {
    for (const cli of ["claude", "codex", "agy"]) writeFileSync(join(bin, cli), `#!${process.execPath}
await Bun.stdin.text();
const args = process.argv.slice(2);
const response = JSON.stringify({ args });
console.log(${JSON.stringify(cli)} === "agy" ? JSON.stringify({event:"result", result:{status:"SUCCESS",response}}) : response);
`, { mode: 0o700 });
    // Keep the fake catalog and account state local to this child. The CLI invocations and wire formats are real.
    const child = Bun.spawnSync([process.execPath, "--preload", "./test/preload.ts", "--eval", `
      import { spyOn } from "bun:test";
      import assert from "node:assert/strict";
      import { mkdirSync } from "node:fs";
      import * as discovery from "./src/model-discovery";
      import { accountModel, resolveRouterChain } from "./src/model-routing";
      import { cliCommand, taskRunConfig, quickAsk, ask } from "./src/runner";
      import { serverLaunch } from "./src/codex-server";
      import { chatChoices, createChatModel, pickedModel } from "./src/brain";
      import { P, ROOT } from "./src/core";
      mkdirSync(ROOT, { recursive: true });
      spyOn(discovery, "currentCatalog").mockReturnValue([
        { id: "codex:astra", name: "Astra", fast: true, efforts: ["low", "high", "persistent"] },
        { id: "codex:strict", name: "Strict", fast: true, efforts: ["high"] },
        { id: "codex:luna", name: "Luna", fast: true, efforts: ["low", "high"] },
        { id: "claude:opus", name: "Opus", deep: true, efforts: ["low", "high", "max"] },
        { id: "claude:haiku", name: "Haiku", fast: true },
        { id: "agy:gemini-4-carbon-low", name: "Carbon", fast: true, efforts: ["low","medium"],
          variants: { low: "gemini-4-carbon-low", medium: "gemini-4-carbon-medium" } },
      ]);
      const name = { codex: "astra", claude: "opus", agy: "gemini-4-carbon-low" };
      const cfg = {
        clis: { models:{general:name}, efforts: {general:{codex:"persistent",claude:"max",agy:"medium"}},
          codex: { service_tier:"fast", reasoning_effort:"low" }, agy:{ effort:"high" } },
        router: { cli:"codex", model:"astra", fallback:["claude:opus"], efforts:{"codex:astra":"high","claude:opus":"low"} },
        judge: { cli:"codex", model:"astra", fallback:[], efforts:{"codex:astra":"low"} },
      };
      const before = structuredClone(cfg);
      const flag = (cmd, key) => cmd.includes(key) ? cmd[cmd.indexOf(key)+1] : undefined;
      const levels = cmd => cmd.filter(s => s.startsWith("model_reasoning_effort="));
      const command = (cli, meta = {}) => cliCommand(cli, taskRunConfig(cfg, meta, cli));
      const codex = command("codex");
      assert.deepEqual(levels(codex), ['model_reasoning_effort="persistent"']);
      assert.deepEqual(levels(serverLaunch(codex).cmd), levels(codex));
      assert(codex.includes("service_tier=fast"));
      assert.equal(flag(command("claude"), "--effort"), "max");
      assert.equal(flag(command("agy"), "--model"), "gemini-4-carbon-medium");
      assert.equal(accountModel(cfg, "agy"), "gemini-4-carbon-medium");
      assert(!command("agy").includes("--effort"));
      assert.equal(flag(command("agy", {model_agy:"gemini-4-carbon-low", effort_agy:"high"}), "--model"), "gemini-4-carbon-low");
      assert(!command("claude", {model_claude:"haiku", effort_claude:"max"}).includes("--effort"));
      assert.deepEqual(levels(command("codex", {model_codex:"luna", effort_codex:"persistent"})), []);
      assert.equal(pickedModel(cfg, "codex:astra", "persistent").deep, false);
      assert.equal(pickedModel(cfg, "codex:luna", "persistent").effort, "low"); // the owner's valid global setting still applies
      assert.equal(pickedModel(cfg, "codex:strict", "persistent").effort, undefined);
      assert.equal(pickedModel(cfg, "codex:unknown", "persistent"), null);
      assert.equal(pickedModel(cfg, "agy:gemini-4-carbon-medium").id, "agy:gemini-4-carbon-medium");
      assert.equal(pickedModel(cfg, "agy:gemini-4-carbon-low", "medium").id, "agy:gemini-4-carbon-medium");
      const legacy = {clis:{codex:{reasoning_effort:"persistent"}}, router:{cli:"codex",model:"astra",fallback:["codex:strict"]}};
      const choices = chatChoices(legacy);
      assert.equal(choices[0].routeEffort, "persistent");
      assert.equal(choices[1].routeEffort, undefined);
      assert.deepEqual(createChatModel(legacy).chain, [{cli:"codex",model:"astra",effort:"persistent"},{cli:"codex",model:"strict"}]);
      assert.equal(chatChoices(cfg)[0].routeEffort, "high");
      assert.equal(pickedModel(legacy, "codex:astra", "low").effort, "low");
      assert.deepEqual(resolveRouterChain(cfg), [{cli:"codex",model:"astra",effort:"high"},{cli:"claude",model:"opus",effort:"low"}]);
      const plan = (await quickAsk("plan", cfg, P("plan.log"))).args;
      const review = (await ask("judge", cfg, P("review.log"))).args;
      assert.deepEqual(levels(plan), ['model_reasoning_effort="high"']);
      assert.deepEqual(levels(review), ['model_reasoning_effort="low"']);
      assert(plan.includes("read-only"));
      const strict = await quickAsk("plan", {router:{cli:"codex", model:"strict", fallback:[]}}, P("strict.log"));
      assert.deepEqual(levels(strict.args), []); // never force the old low default on a model that cannot accept it
      for (const cli of ["agy","claude"]) {
        const model = name[cli];
        const order = { cli, model, fallback:[], efforts:{[cli+":"+model]: cli==="agy"?"medium":"high"} };
        const p = (await quickAsk("plan", {router:order}, P("plan.log"))).args;
        const j = (await ask("judge", {judge:order}, P("review.log"))).args;
        for (const cmd of [p,j]) {
          assert.equal(flag(cmd, "--model"), cli === "agy" ? "gemini-4-carbon-medium" : "opus");
          assert.equal(flag(cmd, "--effort"), cli === "agy" ? undefined : "high");
        }
      }
      assert.deepEqual(cfg, before);
    `], { cwd: join(import.meta.dir, ".."), env: { HOME: bin, PATH: bin, TMPDIR: bin }, timeout: 25_000 });
    expect(child.exitCode, child.stderr.toString()).toBe(0);
  } finally { rmSync(bin, { recursive: true, force: true }); }
});
