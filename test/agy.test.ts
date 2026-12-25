import { expect, spyOn, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  AGY_DEFAULT_MODEL, AGY_FAST_FALLBACK_MODEL, AGY_FAST_MODEL,
  agyError, agyInitModel, agyMessages, agyResult, agySettingsJson, agyTextDelta, agyToolStep, agyUserMessage,
} from "../src/agy-output";
import { agyDenied, toAgyDenyRule } from "../src/gates";
import { cliCommand, mcpLaunch, parseResult, runAgent, startModel } from "../src/runner";
import { AGENT_CLIS, HOME_DIR, P, allowedClis, cliHintPatch, cliName, fleetClis, today } from "../src/core";
import { accountEnv, classify, failoverAccount, networkBlocked, reportFailure, usable, type Account } from "../src/accounts";
import { resolveRouterChain } from "../src/brain";
import { guestCommand } from "../src/guest";
import * as notifications from "../src/notify";

const RESULT_OK = '{"event":"result","result":{"conversation_id":"c1","status":"SUCCESS","response":"done ```json\\n{\\"status\\":\\"done\\"}\\n```","error":"","finished_reason":"stop"}}';
const RESULT_REGION = '{"event":"result","result":{"conversation_id":"","status":"ERROR","response":"","error":"Eligibility check failed: Your current account is not eligible for Antigravity, because it is not currently available in your location.","finished_reason":"error"}}';
const RESULT_VERIFY = '{"event":"result","result":{"conversation_id":"","status":"ERROR","response":"","error":"Eligibility check failed: Your current account is not eligible for Antigravity. Verify your account to continue.\\n\\nAlternatively, try signing in with another personal Google account.\\n\\nPlease verify your account in your browser to continue:\\nhttps://accounts.google.com/v3/signin/continue?plt=SECRET_PLT_TOKEN&continue=https://developers.google.com/gemini-code-assist/auth/auth_success_gemini&sarp=1&scc=1&flowName=GlifWebSignIn&authuser","finished_reason":"error"}}';

test("toAgyDenyRule and agyDenied enforce hard gates and relax approvable gates on override", () => {
  const translate = (rule: string) => toAgyDenyRule(rule, "linux");
  expect(translate("Bash(gh pr merge:*)")).toBe("command(gh pr merge)");
  expect(translate("Bash(gh api repos/:*)")).toBe("command(regex:gh api repos/.*)");
  expect(translate("Bash(rm -rf /:*)")).toBe("command(regex:rm -rf /.*)");
  expect(translate("Bash(git push * main)")).toBe("command(git push)");
  expect(translate("Bash(git -C * push * main)")).toBe("command(git -C)");
  expect(translate("Bash(curl https://example.test/* --output *)")).toBe("command(regex:curl https://example\\.test/.*)");
  expect(translate("Bash(* publish)")).toBe("command(*)");
  expect(translate("command(kubectl delete)")).toBe("command(kubectl delete)");
  expect(translate("Write(/etc/*)")).toBeNull();

  const cfg = { gates: { extra: ["Bash(kubectl * delete)", "command(npm access)"] } } as any;
  const full = agyDenied(cfg, false, "linux");
  expect(full).toContain("command(gh pr merge)");
  expect(full).toContain("command(gh repo delete)");
  expect(full).toContain("command(kubectl)");

  const relaxed = agyDenied(cfg, true, "linux");
  expect(relaxed).not.toContain("command(gh pr merge)");
  expect(relaxed).toContain("command(gh repo delete)");
  expect(relaxed).toContain("command(pkill)");
  expect(relaxed).toContain("command(kubectl)");
  expect(relaxed).toContain("command(npm access)");
  const customPush = { gates: { extra: ["Bash(git push * main)"] } } as any;
  expect(agyDenied(customPush, true, "linux")).toContain("command(git push)");
});

test("agy push gates deny protected destinations and allow ordinary Git commands on POSIX", () => {
  // Model agy's documented POSIX matcher for these unquoted test commands.
  // It checks each subcommand and anchors each regex token independently.
  const denies = (line: string, override = false) => {
    return line.split(" && ").some((command) => {
      const tokens = command.split(" ");
      return agyDenied({} as any, override, "linux").some((rule) => {
        if (rule === "command(*)") return true;
        const [, regex, pattern] = rule.match(/^command\((regex:)?(.*)\)$/) ?? [];
        if (!pattern) return false;
        return pattern.split(" ").every((part, i) => tokens[i] !== undefined
          && (regex ? new RegExp(`^(?:${part})$`).test(tokens[i]!) : part === tokens[i]));
      });
    });
  };

  for (const push of [
    "git push origin main",
    "git push origin master",
    "cd . && git push origin main",
    "git push -u origin main",
    "git push origin HEAD:main --tags",
    "git -C project push -u origin main",
    "git push origin +master",
    "git -C project push origin HEAD:refs/heads/master",
    "git -C project -C nested push origin HEAD:refs/heads/main",
    "git push origin agent/fix HEAD:master",
    "git push -u --atomic --porcelain upstream +refs/heads/main",
    "git push origin --delete master",
    "git push --all upstream",
    "git push upstream --mirror",
    "git -C project push -f origin agent/fix",
    "git push origin :",
    "git push origin refs/heads/*:refs/heads/*",
    `git push origin${" --verbose".repeat(10)} master`,
    `git push origin${" --verbose".repeat(11)} agent/fix`,
  ]) {
    expect([push, denies(push)]).toEqual([push, true]);
    expect([push, denies(push, true)]).toEqual([push, false]);
  }
  for (const command of [
    "git status", "git checkout -b agent/fix", "noob push",
    "git push origin agent/fix", "git push -u origin HEAD:agent/fix",
    "git -C project status --short", "git -C project log -1",
    "git -C project -C nested status --short",
    "git -C project push origin agent/fix", "git push origin main-docs",
    "git push origin HEAD:refs/heads/agent/main",
    `git push origin${" --verbose".repeat(10)} agent/fix`,
  ]) {
    expect([command, denies(command)]).toEqual([command, false]);
  }
});

test("agy push gates match full command lines on Windows", () => {
  const denies = (line: string, override = false) => agyDenied({} as any, override, "win32").some((rule) => {
    const [, pattern] = rule.match(/^command\(regex:(.*)\)$/) ?? [];
    return pattern ? new RegExp(`^(?:${pattern})$`).test(line) : rule === `command(${line})`;
  });

  for (const push of [
    "git push -u origin main", "git push origin HEAD:main --tags",
    'git -C "C:/my project" push origin "HEAD:refs/heads/master"',
    "git push origin agent/fix HEAD:master", "git -C project push origin --mirror",
  ]) {
    expect([push, denies(push)]).toEqual([push, true]);
    expect([push, denies(push, true)]).toEqual([push, false]);
  }
  expect(denies("noob push")).toBe(false);
  expect(denies("git status")).toBe(false);
  expect(denies("git -C project status --short")).toBe(false);
  expect(denies('git -C "C:/my project" status --short')).toBe(false);
  expect(denies("git -C project push origin agent/fix")).toBe(false);
  expect(denies("git push -u origin HEAD:agent/fix")).toBe(false);
  expect(denies("git push-extra")).toBe(false);
});

test("mcpLaunch never passes --mcp-config to agy", async () => {
  const cfg = { mcp_servers: [{ name: "demo", type: "stdio", command: "echo", args: ["ok"], enabled: true }] } as any;
  expect(await mcpLaunch("agy", cfg, {})).toEqual({ args: [], env: {} });
});

test("agy stream-json: parses init, tool steps, text deltas, result, and failures", () => {
  expect(JSON.parse(agyUserMessage("hello"))).toEqual({ event: "user", message: { content: "hello" } });
  expect(agyInitModel({ event: "init", init: { model: "gemini-4-neon-high" } })).toBe("gemini-4-neon-high");
  expect(agyToolStep({
    event: "step_update",
    step_update: { step_index: 2, state: "ACTIVE", step_type: "tool", tool_name: "run_command", tool_info: { parameters: { CommandLine: "bun test" } } },
  })).toEqual({ id: "2", state: "ACTIVE", name: "run_command", input: { CommandLine: "bun test" }, isSubagent: false });
  expect(agyToolStep({
    event: "step_update",
    step_update: { step_index: 3, state: "ACTIVE", step_type: "tool", tool_name: "invoke_subagent", subagent_info: { subagents: [] } },
  })?.isSubagent).toBe(true);
  expect(agyTextDelta({ event: "step_update", step_update: { step_type: "agent_response", text_delta: "hi" } })).toBe("hi");

  expect(agyResult(JSON.parse(RESULT_OK))).toContain('"status":"done"');
  expect(agyError(JSON.parse(RESULT_OK))).toBeUndefined();
  expect(agyResult({ event: "step" })).toBeUndefined();
  expect(agyError(JSON.parse(RESULT_REGION))).toContain("not eligible for Antigravity");
  expect(agyMessages(`{"event":"step"}\n${RESULT_REGION}\nnoise`)).toStartWith("ERROR: Eligibility");
  const raw = [
    JSON.stringify({ event: "init", init: { model: "gemini-4-carbon-low" } }),
    JSON.stringify({ event: "step_update", step_update: { step_type: "agent_response", text_delta: "part" } }),
    JSON.stringify({ event: "result", result: { status: "ERROR", response: "", error: "authentication required" } }),
  ].join("\n");
  expect(agyMessages(raw)).toContain("ERROR: authentication required");

  const ro = JSON.parse(agySettingsJson([], { readOnly: true }));
  expect(ro.permissions.deny).toContain("command(*)");
  expect(ro.permissions.deny).toContain("write_file(*)");
  expect(JSON.parse(agySettingsJson(["command(gh pr merge)"])).permissions.deny).toEqual(["command(gh pr merge)"]);
});

test("runAgent streams large prompts over agy stream-json stdin with no temp files and parses stdout result", async () => {
  const dir = mkdtempSync(join(tmpdir(), "agy-run-"));
  const log = join(dir, "T-9999-1700000000000-agy.log");
  const script = join(dir, "fake-agy.ts");
  writeFileSync(script, `
    const stdin = await Bun.stdin.text();
    const msg = JSON.parse(stdin.trim());
    console.log(JSON.stringify({ event: "init", init: { model: "gemini-4-neon-high" } }));
    console.log(JSON.stringify({ event: "step_update", step_update: { step_index: 1, state: "ACTIVE", step_type: "tool", tool_name: "run_command", tool_info: { parameters: { CommandLine: "echo hi" } } } }));
    console.log(JSON.stringify({ event: "step_update", step_update: { step_index: 1, state: "DONE", step_type: "tool", tool_name: "run_command" } }));
    const content = msg.message.content;
    const reply = "len:" + content.length + " tail:" + content.slice(-13) + "\\n\\\`\\\`\\\`json\\n{\\"status\\":\\"done\\",\\"summary\\":\\"ok\\"}\\n\\\`\\\`\\\`";
    console.log(JSON.stringify({ event: "result", result: { status: "SUCCESS", response: reply } }));
  `);
  // Pass --output-format stream-json so runAgent enables agyJson mode on the fake script too
  const cfg = { clis: { agy: { command: [process.execPath, script, "--output-format", "stream-json"] }, timeout_minutes: 1 } } as any;
  const prompt = "x".repeat(200_000) + " END-OF-PROMPT"; // past Linux's 128 KB single-argument limit
  const out = await runAgent("agy", prompt, dir, cfg, log);
  expect(parseResult(out)).toEqual({ status: "done", summary: "ok" });
  expect(out).toContain(`len:${prompt.length} tail:END-OF-PROMPT`);
  expect(readFileSync(log, "utf8")).toContain("gemini-4-neon-high");
  const run = join(HOME_DIR, "run");
  expect(existsSync(run) ? readdirSync(run).filter((f) => f.startsWith("agy-prompt-")) : []).toEqual([]);
});

const eligibilityEOF = 'Eligibility check failed: Post "https://api.example.org/check": EOF';
const startupFailure = { status: "ERROR", response: "", num_turns: 0, usage: { total_tokens: 0 }, error: eligibilityEOF };

async function runWithStartupFailure(events: unknown[], recover = true, stderr = "") {
  const dir = mkdtempSync(join(tmpdir(), "agy-start-"));
  const script = join(dir, "fake-agy.ts");
  const log = join(dir, "run.log");
  writeFileSync(script, `
    await Bun.stdin.text();
    if (${recover} && await Bun.file("tried").exists()) {
      console.log(${JSON.stringify(RESULT_OK)});
    } else {
      await Bun.write("tried", "1");
      for (const e of ${JSON.stringify(events)}) console.log(JSON.stringify(e));
      console.error(${JSON.stringify(stderr)});
      process.exitCode = 1;
    }
  `);
  const cfg = { clis: { agy: { command: [process.execPath, script, "stream-json"] } } } as any;
  const out = await runAgent("agy", "prompt", dir, cfg, log);
  return { out, log: readFileSync(log, "utf8") };
}

test("agy retries an eligibility request that disconnected before the first turn", async () => {
  const { out, log } = await runWithStartupFailure([{ event: "result", result: startupFailure }]);
  expect(parseResult(out).status).toBe("done");
  expect(log).toContain(JSON.stringify(eligibilityEOF));
  expect(log).toContain(RESULT_OK);
});

test("a persistent agy eligibility EOF exhausts the inline retry and keeps both failures", async () => {
  const { out, log } = await runWithStartupFailure([{ event: "result", result: startupFailure }], false);
  expect(parseResult(out).status).toBe("failed");
  expect(out).toContain(eligibilityEOF);
  expect(log.match(/\(exit 1\)/g)).toHaveLength(2);
});

test("an unrelated connection warning cannot trigger replay after a turn", async () => {
  const used = { ...startupFailure, num_turns: 1 };
  const { out } = await runWithStartupFailure([{ event: "result", result: used }], true, "ECONNRESET");
  expect(parseResult(out).status).toBe("failed");
});

test("agy does not replay a used, ambiguous or ineligible session", async () => {
  const failure = { event: "result", result: startupFailure };
  for (const events of [
    [{ event: "step_update", step_update: { step_type: "tool", state: "ACTIVE" } }, failure],
    [{ event: "result", result: { ...startupFailure, response: "started" } }, failure],
    [{ ...failure, result: { ...startupFailure, num_turns: 1 } }],
    [{ ...failure, result: { ...startupFailure, usage: { total_tokens: 1 } } }],
    [{ ...failure, result: { ...startupFailure, usage: undefined } }],
    [{ ...failure, result: { ...startupFailure, error: "read file: EOF" } }],
    [{ ...failure, result: { ...startupFailure, error: JSON.parse(RESULT_REGION).result.error } }],
  ]) {
    const { out, log } = await runWithStartupFailure(events);
    expect(parseResult(out).status).toBe("failed");
    expect(log).not.toContain(RESULT_OK);
  }
});

test("agy failures, accounts and failover support region block, account verification, auth, quota, and named accounts", () => {
  expect(classify(agyMessages(RESULT_REGION))).toBeNull();
  expect(networkBlocked(agyMessages(RESULT_REGION))).toBe(true);
  expect(networkBlocked("Eligibility check failed: Your current account is not eligible for Antigravity in your region.")).toBe(true);
  expect(classify("Eligibility check failed: Your current account is not eligible for Antigravity in your region.")).toBeNull();

  // T-6049: Google account verification carries "not eligible for Antigravity" without a location block.
  // It is an account-level auth wall, not a network block, so Noob must park agy and fail over.
  const verifyOut = agyMessages(RESULT_VERIFY);
  expect(networkBlocked(verifyOut)).toBe(false);
  expect(classify(verifyOut)).toBe("auth");
  expect(parseResult(verifyOut).status).toBe("failed");
  expect(networkBlocked("Eligibility check failed: Your current account is not eligible for Antigravity. Contact your administrator.")).toBe(false);
  expect(classify("Eligibility check failed: Your current account is not eligible for Antigravity. Contact your administrator.")).toBe("auth");
  expect(classify("Eligibility check failed: Verify your account to continue.")).toBe("auth");

  expect(classify("ERROR: authentication required")).toBe("auth");
  expect(classify("Error: No valid authentication found (none). Starting login...")).toBe("auth");
  expect(classify('AGY_ACCOUNT="work" matches no signed-in account')).toBe("auth");
  expect(classify("ERROR: RESOURCE_EXHAUSTED: quota exceeded")).toBe("quota");
  expect(classify("ERROR: quota exhausted, try again in 2h")).toBe("quota");
  const quotaOut =
    'ERROR: Individual quota reached. Resets in 2h6m7s.\n' +
    '[exit 3] error: Individual quota reached. Resets in 2h6m7s.\n' +
    'AGY_ERROR: {"short_error":"RESOURCE_EXHAUSTED (code 429): Individual quota reached. Resets in 2h6m7s.","status":"RESOURCE_EXHAUSTED","error_code":429,"code_kind":"http","retryable":true}';
  // AGY_ERROR's bare JSON has a "status" field; parseResult must not mistake it for an agent result,
  // or cli.ts skips classify() and kills the task instead of parking the account on cooldown.
  expect(parseResult(quotaOut).status).toBe("failed");
  expect(classify(quotaOut)).toBe("quota");
});

test("agy account verification parks the account on cooldown, notifies without the sign-in token, and allows failover", async () => {
  const dir = join(HOME_DIR, "accounts");
  const stateFile = join(dir, "state.json");
  mkdirSync(dir, { recursive: true });
  mkdirSync(P("journal"), { recursive: true });
  const previous = existsSync(stateFile) ? readFileSync(stateFile) : undefined;
  const agyAcct: Account = { cli: "agy", name: "verify-test", dir: mkdtempSync(join(dir, "agy-verify-")), auth: "oauth" };
  const codexAcct: Account = { cli: "codex", name: "verify-fallback", dir: "" };
  const cfg = { clis: { preference: ["agy", "codex"] }, accounts: [agyAcct, codexAcct] } as any;
  const notices: string[] = [];
  const which = spyOn(Bun, "which").mockImplementation((cli) => cli === "agy" || cli === "codex" ? `/fake/${cli}` : null);
  const notify = spyOn(notifications, "notify").mockImplementation(async (text) => { notices.push(text); return []; });
  const journalFile = P("journal", `${today()}.md`);
  try {
    writeFileSync(stateFile, JSON.stringify({ seq: 0, accounts: {} }));
    const verifyOut = agyMessages(RESULT_VERIFY);
    await reportFailure(agyAcct, classify(verifyOut), verifyOut, cfg);
    await reportFailure(agyAcct, classify(verifyOut), verifyOut, cfg); // deduped once per day

    expect(usable(agyAcct)).toBe(false);
    expect(failoverAccount(cfg, agyAcct, ["agy", "codex"], (c) => c === "agy" || c === "codex")?.cli).toBe("codex");
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatch(/verification|账号验证/i);
    expect(notices[0]).not.toContain("SECRET_PLT_TOKEN");
    expect(readFileSync(journalFile, "utf8")).toContain("agy-verify-test needs account verification → cooldown 1h");
  } finally {
    which.mockRestore();
    notify.mockRestore();
    rmSync(agyAcct.dir, { recursive: true, force: true });
    if (previous) writeFileSync(stateFile, previous);
    else rmSync(stateFile, { force: true });
  }
});

test("agy command: stream-json stdin/stdout, session-only --settings with hard gates, model from config", () => {
  const defCmd = cliCommand("agy", {} as any);
  expect(startModel("agy", defCmd)).toBe(AGY_DEFAULT_MODEL);

  const cmd = cliCommand("agy", { clis: { agy: { model: "gemini-x", effort: "high", mode: "auto", sandbox: true } } } as any, false, [], { NOOB_AGY_AUTH: "api" });
  expect(cmd.slice(0, 6)).toEqual(["agy", "--input-format", "stream-json", "--output-format", "stream-json", "--disable-slash-commands"]);
  expect(cmd).not.toContain("--dangerously-skip-permissions");
  expect(cmd).toContain("--add-dir");
  expect(cmd[cmd.indexOf("--model") + 1]).toBe("gemini-x");
  expect(cmd).toContain("--effort");
  expect(cmd).toContain("--mode");
  expect(cmd).toContain("--sandbox");
  expect(cmd.some((c) => c.startsWith("-p"))).toBe(false);

  const settings = JSON.parse(cmd[cmd.indexOf("--settings") + 1]!);
  expect(settings.toolPermission).toBe("always-proceed");
  expect(settings.allowNonWorkspaceAccess).toBe(true);
  expect(settings.artifactReviewPolicy).toBe("always-proceed");
  expect(settings.modelProvider).toBe("gemini");
  expect(settings.permissions.deny).toContain(toAgyDenyRule("Bash(gh pr merge:*)"));
  expect(settings.permissions.deny).toEqual(agyDenied({} as any));

  const overrideCmd = cliCommand("agy", {} as any, true);
  const overrideSettings = JSON.parse(overrideCmd[overrideCmd.indexOf("--settings") + 1]!);
  expect(overrideSettings.permissions.deny).not.toContain(toAgyDenyRule("Bash(gh pr merge:*)"));
  expect(overrideSettings.permissions.deny).toContain(toAgyDenyRule("Bash(gh repo delete:*)"));
});

test("agy accounts: a named account picks agy's signed-in account by name", () => {
  expect(accountEnv({ cli: "agy", name: "work", dir: "/nonexistent" })).toEqual({ AGY_ACCOUNT: "work" });
  expect(accountEnv({ cli: "agy", name: "default", dir: "", default: true })).toEqual({});
  expect(AGENT_CLIS).toContain("agy");
  expect(cliName("agy")).toBe("Antigravity");

  const solo = { accounts: [{ cli: "claude", name: "zz-agy-test-a" }, { cli: "codex", name: "zz-agy-test-c" }, { cli: "agy", name: "zz-agy-test-b" }] } as any;
  const failedClaude = { cli: "claude", name: "zz-agy-test-a", dir: "" };
  expect(failoverAccount(solo, failedClaude, ["claude"], (c) => c === "claude" || c === "agy")?.cli).toBe("agy");
  expect(failoverAccount({ ...solo, clis: { preference: ["agy", "claude", "codex"] } } as any, failedClaude, ["claude"], () => true)?.cli).toBe("agy");
  expect(failoverAccount(solo, { cli: "agy", name: "zz-agy-test-b", dir: "" }, ["agy"], () => true)?.cli).toBe("claude");
});

test("core CLI policy and fleetClis recognize agy and preference", () => {
  expect(fleetClis([["cli:agy", "cli:gh"]])).toEqual(["agy"]);
  expect(allowedClis({ agent: "lead", cli: "auto", cli_hint: "agy" }, {} as any)).toEqual(["agy"]);
  expect(allowedClis({ agent: "lead", cli: "auto" }, { clis: { preference: ["agy", "claude"] } } as any)).toEqual(["agy", "claude"]);
  expect(cliHintPatch({ agent: "lead", cli: "auto" }, undefined, "agy", ["claude", "agy"])).toEqual({ cli_hint: "agy" });
  expect(cliHintPatch({ agent: "lead", cli: "auto" }, undefined, "agy", ["claude"])).toEqual({});
});

test("resolveRouterChain preserves Claude and Agy routing without Codex", () => {
  const both = (cli: string) => cli !== "codex";
  const onlyClaude = (c: string) => c === "claude";

  // Default: claude primary + sonnet + agy safety net when installed
  expect(resolveRouterChain({} as any, both)).toEqual([
    { cli: "claude", model: "claude-haiku-5-5" },
    { cli: "claude", model: "claude-sonnet-5-6" },
    { cli: "agy", model: AGY_FAST_MODEL },
  ]);
  expect(resolveRouterChain({} as any, onlyClaude)).toEqual([
    { cli: "claude", model: "claude-haiku-5-5" },
    { cli: "claude", model: "claude-sonnet-5-6" },
  ]);

  // Opt-in agy primary
  expect(resolveRouterChain({ router: { cli: "agy" } } as any, both)).toEqual([
    { cli: "agy", model: AGY_FAST_MODEL },
    { cli: "agy", model: AGY_FAST_FALLBACK_MODEL },
    { cli: "claude", model: "claude-haiku-5-5" },
  ]);

  // Explicit cross-CLI fallback entries (string, cli:model, cli, object)
  expect(resolveRouterChain({
    router: {
      cli: "agy",
      model: "gemini-4-neon-low",
      fallback: ["agy:gemini-4-carbon-low", { cli: "claude", model: "claude-sonnet-5-6" }, "claude"],
    },
  } as any, both)).toEqual([
    { cli: "agy", model: "gemini-4-neon-low" },
    { cli: "agy", model: "gemini-4-carbon-low" },
    { cli: "claude", model: "claude-sonnet-5-6" },
    { cli: "claude", model: "claude-haiku-5-5" },
  ]);

  // Explicit empty fallback disables fallback
  expect(resolveRouterChain({ router: { cli: "agy", fallback: [] } } as any, both)).toEqual([
    { cli: "agy", model: AGY_FAST_MODEL },
  ]);
});

test("resolveRouterChain adds Codex by default and honors explicit chat routing", () => {
  const all = () => true;
  const codex = { cli: "codex", model: "gpt-6-luna" } as const;
  expect(resolveRouterChain({}, all).at(-1)).toEqual(codex);
  expect(resolveRouterChain({}, (cli) => cli === "codex")).toEqual([codex]);
  expect(resolveRouterChain({ router: { cli: "codex" } }, all)[0]).toEqual(codex);
  expect(resolveRouterChain({ router: { fallback: ["codex:gpt-6.2-sol", { cli: "codex" }] } }, all).slice(1)).toEqual([
    { cli: "codex", model: "gpt-6.2-sol" }, codex,
  ]);
  expect(resolveRouterChain({ router: { fallback: [] } }, all)).toEqual([{ cli: "claude", model: "claude-haiku-5-5" }]);
});

test("guestCommand restricts agy to workspace edits with no shell, network, or MCP", () => {
  const cmd = guestCommand("agy");
  expect(cmd[0]).toBe("agy");
  const settings = JSON.parse(cmd[cmd.indexOf("--settings") + 1]!);
  expect(settings.allowNonWorkspaceAccess).toBe(false);
  expect(settings.permissions.deny).toEqual(["command(*)", "read_url(*)", "execute_url(*)", "mcp(*)"]);
});

test.skipIf(process.platform === "win32")("runAgent streams a 200 KB prompt over agy stream-json stdin with no temp files", async () => {
  const bin = mkdtempSync(join(tmpdir(), "noob-agy-"));
  // a fake agy: reads the NDJSON user message from stdin, checks the full prompt arrived, prints init + step_update + result
  writeFileSync(join(bin, "agy"), `#!/usr/bin/env bun
const line = (await Bun.stdin.text()).trim();
const msg = JSON.parse(line);
const content = msg?.event === "user" && typeof msg?.message?.content === "string" ? msg.message.content : "";
console.log(JSON.stringify({ event: "init", init: { model: "gemini-4-neon-high" } }));
console.log(JSON.stringify({ event: "step_update", step_update: { step_index: 1, state: "ACTIVE", step_type: "tool", tool_name: "run_command", tool_info: { parameters: { CommandLine: "bun test" } } } }));
console.log(JSON.stringify({ event: "step_update", step_update: { step_index: 1, state: "DONE", step_type: "tool", tool_name: "run_command" } }));
const r = content.endsWith("END-OF-PROMPT") ? "ok " + content.length : "missing";
console.log(JSON.stringify({ event: "result", result: { status: "SUCCESS", response: r, error: "" } }));
`);
  chmodSync(join(bin, "agy"), 0o755);
  const path = process.env.PATH;
  process.env.PATH = `${bin}:${path}`;
  try {
    const prompt = "x".repeat(200_000) + " END-OF-PROMPT"; // past Linux's 128 KB single-argument limit
    const out = await runAgent("agy", prompt, tmpdir(), {} as any, P("logs", "runs", "T-9999-1234567890-agy.log"));
    expect(out.trim()).toBe(`ok ${prompt.length}`);
    const run = join(HOME_DIR, "run");
    expect(existsSync(run) ? readdirSync(run).filter((f) => f.startsWith("agy-prompt-")) : []).toEqual([]); // never created
  } finally { process.env.PATH = path; }
});
