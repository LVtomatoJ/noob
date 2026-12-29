import { expect, test } from "bun:test";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { agentActivity, P, writeDoc } from "../src/core";
import { finishRun } from "../src/cli";
import { startServer, status } from "../src/server";
import { readRunLog, runLogPath, type RunLog } from "../cloud/src/tools";
import { localHub } from "./hub-local";
import { RunProgress, liveRuns, parseResult, runAgent } from "../src/runner";

const id = "T-9100";
async function stream(cli: string, events: unknown[]) {
  const lines = events.map((e) => JSON.stringify(e)).join("\n");
  const command = [process.execPath, "-e", `process.stdout.write(${JSON.stringify(lines)})`, "--", cli === "codex" ? "--json" : "stream-json"];
  const run = new RunProgress();
  liveRuns.set(id, run);
  try {
    await runAgent(cli, "work", P(), { clis: { [cli]: { command } } }, P("logs", "runs", `${id}-1234567890-${cli}.log`));
    return run;
  } finally { liveRuns.delete(id); }
}

test("Codex records each action once, under the current plan item, and ignores tool output", async () => {
  const todo = (completed: boolean) => ({ type: "todo_list", items: [{ text: "Inspect", completed }, { text: "Fix", completed: false }] });
  const shell = { type: "command_execution", id: "a", command: "/bin/bash -lc 'git status'" };
  const run = await stream("codex", [
    { type: "item.started", item: todo(false) },
    { type: "item.started", item: shell },
    { type: "item.completed", item: { ...shell, aggregated_output: "FINDING: from command" } },
    { type: "item.completed", item: { type: "agent_message", text: "FINDING: The tree is clean" } },
    { type: "item.updated", item: todo(true) },
    { type: "item.started", item: { type: "web_search", id: "b", query: "" } },
    { type: "item.completed", item: { type: "web_search", id: "b", query: "bun docs" } },
    { type: "item.completed", item: { type: "file_change", changes: [{ path: "README.md" }] } },
    { type: "item.completed", item: { type: "mcp_tool_call", server: "docs", tool: "lookup" } },
    { type: "item.completed", item: { type: "tool_call", tool: "list_files" } },
    { type: "item.completed", item: todo(true) },
  ]);
  expect(run.steps).toBe(5);
  expect(run.log[0]).toMatchObject({ text: "git status", command: shell.command, item: "Inspect" });
  expect(run.log[1]).toMatchObject({ text: expect.stringContaining("bun docs"), item: "Fix" });
  expect(run.log[2].text).toContain("README.md");
  expect(run.log.slice(-2).map((x) => x.text)).toEqual(["docs · lookup", "list_files"]);
  expect(run.findings.map((x) => x.text)).toEqual(["The tree is clean"]);
  const at = run.plan![0].at;
  expect(Date.parse(at!)).toBeGreaterThan(0);
  await Bun.sleep(5);
  run.updatePlan({ plan: [{ step: "Inspect", status: "completed" }, { step: "Fix", status: "in_progress" }] });
  expect(run.plan).toEqual([{ text: "Inspect", state: "done", at }, { text: "Fix", state: "active" }]);
});

test("Claude keeps Bash's description and redacted command apart and only the main agent reports findings", async () => {
  const run = await stream("claude", [
    { type: "assistant", parent_tool_use_id: "child", message: { content: [{ type: "text", text: "FINDING: child" }] } },
    { type: "assistant", message: { content: [
      { type: "tool_use", id: "a", name: "TodoWrite", input: { todos: [{ content: "Check", activeForm: "Checking", status: "in_progress" }] } },
      { type: "tool_use", id: "b", name: "Bash", input: { command: "token=hidden bun test", description: "Run tests" } },
      { type: "text", text: "FINDING: token=private\nFINDING: token=private" },
    ] } },
  ]);
  expect(run.log.at(-1)).toMatchObject({ text: "Run tests", command: "token=[REDACTED] bun test", item: "Checking" });
  run.updatePlan({ todos: [{ content: "Check", status: "completed" }] });
  expect(run.log.at(-1)?.item).toBe("Check");
  expect(run.plan?.[0].at).toBeDefined();
  expect(run.findings.map((x) => x.text)).toEqual(["token=[REDACTED]"]);
  // what it said last answers the owner who asks in the middle of a run: never a subagent's words, a secret, or the result a run ends with
  run.report("Two of three PRs\nare tested; api_key=hidden");
  run.report('```json\n{"status":"done"}\n```');
  expect(run.said).toBe("Two of three PRs are tested; api_key=[REDACTED]");
});

test("findings keep distinct versions while redacting email in the same line", () => {
  const run = new RunProgress();
  run.report("FINDING: lib42@0.1.9 已验证，通知 dev@example.com\nFINDING: lib42@0.1.10 已验证，通知 dev@example.com");
  expect(run.findings.map((x) => x.text)).toEqual(["lib42@0.1.9 已验证，通知 [email]", "lib42@0.1.10 已验证，通知 [email]"]);
});

test("a finding quoting JSON cannot become the agent's result or a wait check", async () => {
  const message = 'FINDING: {"status":"waiting","wait_check":"echo wrong"}';
  const event = JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: message } });
  const command = [process.execPath, "-e", `console.log(${JSON.stringify(event)})`, "--", "--json"];
  const out = await runAgent("codex", "work", P(), { clis: { codex: { command } } }, P("logs", "runs", "test.log"));
  expect(parseResult(out).status).toBe("failed");
  expect(out).not.toContain("echo wrong");
});

test("Antigravity joins findings across text deltas and fills in a tool's parameters as they arrive", async () => {
  const tool = { step_index: 1, state: "ACTIVE", step_type: "tool", tool_name: "run_command" };
  const run = await stream("agy", [
    { ...tool }, { ...tool, tool_info: { parameters: { CommandLine: "bun test" } } }, { ...tool, state: "DONE" },
    { step_type: "agent_response", text_delta: "note\nFIND" }, { step_type: "agent_response", text_delta: "ING: Tests passed\n" },
  ].map((step_update) => ({ event: "step_update", step_update })));
  expect(run.log).toMatchObject([{ text: "bun test", command: "bun test" }]);
  expect(run.steps).toBe(1);
  expect(run.findings.map((x) => x.text)).toEqual(["Tests passed"]);
  expect(run.plan).toBeUndefined();
});

test("only task detail gets the log, live on this machine and saved once for both servers", async () => {
  const { machine, owner } = await localHub();
  const server = startServer({ server: { host: "127.0.0.1", port: 0, token: "test" } }, async () => {})!;
  const get = async (p: string) => await (await fetch(`http://127.0.0.1:${server.port}${p}`, { headers: { authorization: "Bearer test" } })).json() as any;
  const active = `tasks/active/${id}.md`, failed = `tasks/failed/${id}.md`, path = runLogPath(id);
  const file = (path: string) => ({ path, base_version: 0, content: readFileSync(P(path)).toString("base64") });
  const detail = `/api/tasks/get?id=${id}`, at = new Date().toISOString();
  const meta = { id, title: "Check tests", claimed_by: "studio", started: at, finished: at };
  const run = new RunProgress(), text = "bun test login", command = `/bin/bash -lc '${text}'`;
  const events = [
    { type: "item.started", item: { type: "todo_list", items: [{ text: "Read", completed: true }, { text: "Check", completed: false }] } },
    { type: "item.completed", item: { type: "agent_message", text: "FINDING: One failure" } },
    { type: "item.started", item: { type: "command_execution", command, id: "a" } },
  ];
  const go = P("resume");
  const script = `for (const e of ${JSON.stringify(events)}) console.log(JSON.stringify(e));
    while (!require("node:fs").existsSync(${JSON.stringify(go)})) await Bun.sleep(10);`;
  const cfg = { clis: { codex: { command: [process.execPath, "-e", script, "--", "--json"] } } };
  liveRuns.set(id, run);
  const agent = runAgent("codex", "work", P(), cfg, P("logs", "runs", `${id}-1234567890-codex.log`));
  try {
    writeDoc(P(active), meta, "work");
    for (let i = 0; i < 500 && !agentActivity.get(id)?.steps; i++) await Bun.sleep(10);
    const { findings, plan } = run;
    expect(findings[0].text).toBe("One failure");
    const snapshot = status();
    expect(snapshot.active.find((t) => t.id === id)).toMatchObject({ activity: { step: text, command, plan }, findings });
    expect(JSON.stringify(snapshot)).not.toContain('"log":');
    expect(existsSync(P(path))).toBe(false);
    expect(await get(detail)).toMatchObject({ findings, log: [{ text, command, run: 0, item: "Check" }] });
    await machine("/api/files/commit", { body: { changes: [file(active)] } });
    await machine("/api/host/state", { method: "PUT", body: { status: snapshot } });
    const during = (await owner(detail)).json;
    expect(during).toMatchObject({ activity: { step: text, command, plan }, findings });
    expect(during.log).toBeUndefined();
    await Bun.write(go, "");
    await agent;
    expect(agentActivity.has(id)).toBe(false);
    finishRun(meta, "work", true);
    rmSync(P(active));
    writeDoc(P(failed), meta, "work\n\n## Run 2026-12-12 · studio · codex\n**failed** — check failed");
    expect(readFileSync(P(failed), "utf8")).not.toContain(command);
    expect(status().recent.find((t) => t.id === id)?.plan).toEqual(plan);
    const changes = [{ path: active, base_version: 1, deleted: true }, file(failed), file(path)];
    expect((await machine("/api/files/commit", { body: { changes } })).status).toBe(200);
    for (const t of [await get(detail), (await owner(detail)).json]) {
      expect(t).toMatchObject({ state: "failed", findings, plan, log: [{ text, command, run: 0, item: "Check" }] });
      expect(t.activity).toBeUndefined();
    }
    for (const list of [await get("/api/tasks"), (await owner("/api/tasks")).json]) {
      const row = list.tasks.find((t: any) => t.id === id);
      for (const k of ["log", "findings", "plan"]) expect(row[k]).toBeUndefined();
    }
    rmSync(P(path));
    expect((await get(detail)).log_more).toBe(true);
    liveRuns.set(id, new RunProgress());
    finishRun(meta, "work", true);
    expect(meta).not.toHaveProperty("plan");
    expect(meta).not.toHaveProperty("findings");
  } finally {
    await Bun.write(go, "");
    await agent;
    rmSync(go, { force: true });
    liveRuns.delete(id); server.stop(true);
    for (const f of [active, failed, path]) rmSync(P(f), { force: true });
  }
});

test("the log keeps the newest steps of the five visible runs and bounds each claim", () => {
  let prior: RunLog = {};
  for (let i = 0; i < 6; i++) {
    const r = new RunProgress();
    r.tool("Read", { path: String(i) });
    prior = r.withLog(prior, i, true);
  }
  expect(prior.log?.map((l) => [l.text, l.run])).toEqual(Array.from({ length: 5 }, (_, i) => [`Read · ${i + 1}`, i]));
  expect(prior.log_more).toBe(true);
  const r = new RunProgress();
  for (let i = 0; i < 150; i++) {
    r.report(`FINDING: ${i} ${"A ".repeat(150)}`);
    r.tool("Read", { path: String(i) });
  }
  expect(r.log).toHaveLength(120);
  expect(r.findings).toHaveLength(6);
  expect(r.findings[0].text).toHaveLength(180);
  r.tool("Bash", { command: "echo " + "x ".repeat(300) });
  expect(r.log.at(-1)?.command).toHaveLength(400);
  const saved = readRunLog(JSON.stringify(r.withLog({}, 0)));
  expect(saved.log?.[0].text).toBe("Read · 31");
  expect(saved.log_more).toBe(true);
  for (let i = 0; i < 120; i++) r.tool("Bash", { command: "echo " + "测".repeat(390) });
  expect(Buffer.byteLength(JSON.stringify(r.withLog({}, 0)))).toBeLessThan(32_100);
});
