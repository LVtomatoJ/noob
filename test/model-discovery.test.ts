import { expect, spyOn, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { currentCatalog, pendingCatalog, refreshCatalog } from "../src/model-discovery";
import { resolveSelection, type AgentCli } from "../app/models";
import type { Cfg } from "../src/core";

// Run the real protocol adapters, but only against executables in a private PATH.
const fixture = async (run: (cfg: Cfg, bin: (cli: AgentCli, code: string) => void, dir: string) => Promise<void>) => {
  const dir = mkdtempSync(join(tmpdir(), "noob-catalog-"));
  const env = { PATH: dir, HOME: dir, CODEX_HOME: join(dir, "codex-home"), CLAUDE_CONFIG_DIR: join(dir, "claude-home"), AGY_ACCOUNT: "ignored" };
  const old = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  const cfg = { accounts: ["claude", "codex", "agy"].map(cli => ({ cli, name: "first", dir: join(dir, cli + "-home") })) };
  try {
    Object.assign(process.env, env);
    for (const a of cfg.accounts) mkdirSync(a.dir);
    const bin = (cli: AgentCli, code: string) => writeFileSync(join(dir, cli), `#!${process.execPath}
import { appendFileSync } from "node:fs";
appendFileSync(process.env.HOME + "/calls", "${cli}\\n");
const emit = data => console.log(JSON.stringify(data));
${code}`, { mode: 0o700 });
    await run(cfg, bin, dir);
  } finally {
    for (const [k, value] of Object.entries(old)) if (value === undefined) delete process.env[k]; else process.env[k] = value;
    rmSync(dir, { recursive: true, force: true });
  }
};

test.skipIf(process.platform === "win32")("discovery finds a runner added to PATH after Bun started", () =>
  fixture(async (cfg, bin, dir) => {
    bin("agy", 'console.log("gemini-4-carbon-low\\tGemini Carbon (Low)")');
    // The developer machine may have all three runners installed. Start with none,
    // then expose just this fixture, as a service loading its environment does.
    const empty = join(dir, "empty");
    mkdirSync(empty);
    const child = Bun.spawn([process.execPath, "-e", `
      import { refreshCatalog, currentCatalog } from "./src/model-discovery";
      import { chatChoices } from "./src/brain";
      import { accountsInfo, taskAccount } from "./src/accounts";
      process.env.PATH = process.env.HOME;
      const cfg = ${JSON.stringify(cfg)};
      await refreshCatalog(cfg, "agy");
      console.log(JSON.stringify({
        models: currentCatalog(cfg).map(c => c.id),
        chat: chatChoices(cfg).map(c => c.id),
        accounts: accountsInfo(cfg).map(a => a.cli),
        task: taskAccount(cfg, {cli:"agy"})?.cli,
      }));
    `], { cwd: join(import.meta.dir, ".."), env: { ...process.env, PATH: empty }, stdout: "pipe" });
    const result = await new Response(child.stdout).text();
    expect(await child.exited).toBe(0);
    const info = JSON.parse(result);
    expect(info.models).toEqual(["agy:gemini-4-carbon-low"]);
    expect(info.chat).toContain("agy:gemini-4-carbon-low");
    expect(info.accounts).toEqual(["agy"]);
    expect(info.task).toBe("agy");
  }));

test.skipIf(process.platform === "win32")("lists model metadata without sending a prompt, choosing a session or sharing CLI account data", () =>
  fixture(async (cfg, bin, dir) => {
    bin("claude", `
if (!process.argv.includes("--no-session-persistence") || !process.argv.includes("--strict-mcp-config")) process.exit(2);
const request = JSON.parse(await Bun.stdin.text());
if (request.type !== "control_request" || request.request.subtype !== "initialize") process.exit(3);
emit({type:"control_response",response:{subtype:"success",request_id:request.request_id,response:{
  account:{email:"private@example.com"},models:[
    {value:"default",resolvedModel:"claude-opus-5-6",displayName:"Default (recommended)"},
    {value:"opus",resolvedModel:"claude-opus-5-6",displayName:"Opus 5.6",supportedEffortLevels:["low","high","xhigh","max","persistent","bogus"]},
    {value:"fable",resolvedModel:"claude-fable-5-2",displayName:"Fable 5.2",supportedEffortLevels:["medium"]},
    {value:"claude-haiku-4-5-20251001",displayName:"Haiku 4.5",description:"private",supportsEffort:false,supportedEffortLevels:["high"]},
    {value:"--invalid",displayName:"private"}]}}});
`);
    bin("codex", `
if (!process.argv.includes("app-server")) process.exit(4);
let initialized = false;
for await (const line of console) {
  if (!line.trim()) continue;
  const {id, method, params} = JSON.parse(line);
  if (method === "initialize") emit({id,result:{}});
  else if (method === "initialized") initialized=true;
  else if (initialized && method === "model/list" && !params.includeHidden) {
    if (!params.cursor) emit({id,result:{data:[
      {id:"gpt-6.3-astra",displayName:"GPT-6.3-Astra",defaultReasoningEffort:"medium",
       supportedReasoningEfforts:[{reasoningEffort:"medium"},{reasoningEffort:"persistent"},{reasoningEffort:"bogus"}]},
      {id:"private",hidden:true}, {id:"sk-private"}],nextCursor:"page2"}});
    else if(params.cursor === "page2") emit({id,result:{data:[{id:"gpt-6.2-sol",displayName:"sk-private"}],nextCursor:null}});
  } else process.exit(5);
}`);
    bin("agy", `
if (process.argv.at(-1) !== "models" || process.env.AGY_ACCOUNT !== "first") process.exit(6);
console.log("Fetching available models...");
console.log("gemini-4-neon-medium\\tGemini Neon (Medium)");
console.log("gemini-4-neon-high\\tGemini Neon (High)");
console.log("gemini-4-carbon-medium\\tGemini Carbon (Medium)");
console.log("gemini-4-carbon-low\\tGemini Carbon (Low)");
console.log("gemini-pro-orchestrator-neon\\tOrchestrator (Neon)");
console.log("gemini-pro-orchestrator\\tOrchestrator (Carbon)");
console.log("--invalid\\tprivate");`);
    expect(currentCatalog(cfg)).toEqual([]);
    expect(pendingCatalog("claude")).toBeUndefined();
    const first = refreshCatalog(cfg);
    expect(pendingCatalog("claude")).toBeDefined();
    await Promise.all([first, refreshCatalog(cfg), refreshCatalog(cfg, "agy")]);
    expect(pendingCatalog("claude")).toBeUndefined();
    await refreshCatalog(cfg);
    expect(readFileSync(join(dir, "calls"), "utf8").trim().split("\n").sort()).toEqual(["agy", "claude", "codex"]);
    const rows = currentCatalog(cfg), get = (id: string) => rows.find(c => c.id === id);
    expect(rows).toHaveLength(9);
    expect(JSON.stringify(rows)).not.toMatch(/private|bogus|--invalid|recommended/);
    expect(get("claude:claude-opus-5-6")).toMatchObject({ name: "Opus 5.6", deep: true, efforts: ["low", "high", "xhigh", "max"] });
    expect(get("claude:claude-fable-5-2")).toMatchObject({ fast: true, efforts: ["medium"] });
    expect(get("claude:claude-haiku-4-5-20251001")?.efforts).toBeUndefined();
    expect(get("codex:gpt-6.3-astra")).toMatchObject({ name: "GPT-6.3 Astra", deep: true, defaultEffort: "medium", efforts: ["medium", "persistent"] });
    expect(get("codex:gpt-6.2-sol")?.name).toBe("gpt-6.2-sol");
    expect(get("agy:gemini-4-neon-high")).toMatchObject({ name: "Gemini 4 Neon", deep: true, defaultEffort: "high", efforts: ["medium", "high"] });
    expect(get("agy:gemini-4-carbon-low")).toMatchObject({ name: "Gemini 4 Carbon", defaultEffort: "low", efforts: ["low", "medium"] });
    expect(resolveSelection(rows, "agy:gemini-4-carbon-low", "medium")).toEqual({ cli: "agy", model: "gemini-4-carbon-medium" });
    expect(resolveSelection(rows, "agy:gemini-4-carbon-low", "high")).toBeUndefined();
    expect(get("agy:gemini-pro-orchestrator-neon")?.efforts).toBeUndefined();
    expect(get("agy:gemini-pro-orchestrator")).toBeDefined();
  }));

test.skipIf(process.platform === "win32")("a late result from the previous login never replaces the new active account's models", () =>
  fixture(async (cfg, bin, dir) => {
    bin("agy", `
if (process.env.AGY_ACCOUNT === "first") {
  while (!(await Bun.file(process.env.HOME + "/ready").exists())) await Bun.sleep(10);
  console.log("gemini-4-neon-high\\tGemini Neon (High)");
} else if (process.env.AGY_ACCOUNT === "second") {
  console.log("gemini-4-hydrogen-high\\tGemini Hydrogen (High)");
}`);
    cfg.accounts.push({ cli: "agy", name: "second", dir });
    const old = refreshCatalog(cfg);
    cfg.claude_accounts = { "agy.second": { priority: 1 } };
    await refreshCatalog(cfg);
    writeFileSync(join(dir, "ready"), "");
    await old;
    expect(currentCatalog(cfg).map(c => c.id)).toEqual(["agy:gemini-4-hydrogen-high"]);
    cfg.clis = { agy: { command: ["custom"] } };
    expect(currentCatalog(cfg)).toEqual([]);
    await refreshCatalog(cfg);
    expect(readFileSync(join(dir, "calls"), "utf8")).toBe("agy\nagy\n");
  }));

test.skipIf(process.platform === "win32")("an unavailable CLI uses only its current account's visible cached models and drops them on a switch", () =>
  fixture(async (cfg, bin, dir) => {
    bin("codex", "process.exit(1)");
    writeFileSync(join(dir, "codex-home/models_cache.json"), JSON.stringify({ models: [
      { slug: "gpt-6.1-terra", display_name: "GPT-6.1 Terra", visibility: "list", default_reasoning_level: "low",
        supported_reasoning_levels: [{ effort: "low" }, { effort: "high" }, { effort: "unsupported" }] },
      { slug: "hidden", visibility: "hide" }, { slug: "unknown" }, { slug: "--bad", visibility: "list" },
    ] }));
    await refreshCatalog(cfg);
    expect(currentCatalog(cfg)).toEqual([{ id: "codex:gpt-6.1-terra", name: "GPT-6.1 Terra", fast: true, defaultEffort: "low", efforts: ["low", "high"] }]);
    const second = join(dir, "second");
    mkdirSync(second);
    // A different login was written to this profile after its last model list.
    const stale = join(second, "models_cache.json");
    writeFileSync(stale, JSON.stringify({ models: [{ slug: "old-account-only", visibility: "list" }] }));
    utimesSync(stale, 1, 1);
    writeFileSync(join(second, "auth.json"), "{}");
    cfg.accounts.push({ cli: "codex", name: "second", dir: second });
    cfg.claude_accounts = { "codex.first": { enabled: false } };
    expect(currentCatalog(cfg)).toEqual([]);
    await refreshCatalog(cfg);
    expect(currentCatalog(cfg)).toEqual([]);
    cfg.claude_accounts["codex.second"] = { enabled: false };
    await refreshCatalog(cfg);
    cfg.clis = { codex: { command: ["custom"] } };
    cfg.claude_accounts = {};
    await refreshCatalog(cfg);
    expect(currentCatalog(cfg)).toEqual([]);
    expect(readFileSync(join(dir, "calls"), "utf8")).toBe("codex\ncodex\n");
  }));

test.skipIf(process.platform === "win32")("bad listings keep the last successful result, back off and never overrun the output budget", () =>
  fixture(async (cfg, bin, dir) => {
    bin("agy", 'console.log("gemini-helium-xhigh\\tGemini Helium (XHigh)")');
    let now = Date.now();
    const clock = spyOn(Date, "now").mockImplementation(() => now);
    try {
      await refreshCatalog(cfg);
      const good = currentCatalog(cfg);
      expect(good[0]?.id).toBe("agy:gemini-helium-xhigh");
      bin("agy", 'console.log("not-a-model\\tWrong"); console.log("x".repeat(2_100_000))');
      now += 7 * 3600_000;
      await refreshCatalog(cfg);
      expect(currentCatalog(cfg)).toEqual(good);
      now += 90_000;
      await refreshCatalog(cfg);
      expect(readFileSync(join(dir, "calls"), "utf8")).toBe("agy\nagy\n");
      bin("agy", 'console.log("gemini-4-hydrogen-low\\tGemini Hydrogen (Low)")');
      now += 3600_000;
      await refreshCatalog(cfg);
      expect(currentCatalog(cfg)[0]?.id).toBe("agy:gemini-4-hydrogen-low");
    } finally { clock.mockRestore(); }
  }));
