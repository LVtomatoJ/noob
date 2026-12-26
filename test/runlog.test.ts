import { expect, test } from "bun:test";
import { P } from "../src/core";
import { RunProgress, liveRuns, runAgent } from "../src/runner";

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
      { type: "tool_use", id: "a", name: "TodoWrite", input: { todos: [{ content: "Check", status: "in_progress" }] } },
      { type: "tool_use", id: "b", name: "Bash", input: { command: "token=hidden bun test", description: "Run tests" } },
      { type: "text", text: "FINDING: token=private\nFINDING: token=private" },
    ] } },
  ]);
  expect(run.log.at(-1)).toMatchObject({ text: "Run tests", command: "token=[REDACTED] bun test", item: "Check" });
  expect(run.findings.map((x) => x.text)).toEqual(["token=[REDACTED]"]);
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
