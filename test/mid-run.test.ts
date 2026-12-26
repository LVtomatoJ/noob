// What the owner writes while Codex or Antigravity works, with a fake of each.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { tmpdir } from "node:os";
import { classify } from "../src/accounts";
import { addFollowUp } from "../src/brain";
import { serverLaunch } from "../src/codex-server";
import { agentActivity, readDoc, writeDoc } from "../src/core";
import { agentProcs, cliCommand, parseResult, runAgent } from "../src/runner";
import { splitReplies } from "../src/steer";

const PATH = process.env.PATH, host = "studio", started = "2026-01-01T00:00:00Z", id = "T-9005";
let root = "", path = "", log = "", cli = "codex";
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "mid-"));
  mkdirSync(join(root, "bin"));
  process.env.PATH = join(root, "bin") + delimiter + PATH;
  path = join(root, id + ".md");
  log = join(root, `${id}-1234567890-run.log`);
  writeDoc(path, { id, claimed_by: host, started }, "the task");
});
afterEach(() => { process.env.PATH = PATH; rmSync(root, { recursive: true, force: true }); });

const fake = (name: string, script: string) => {
  cli = name;
  writeFileSync(join(root, "bin", name), `#!${process.execPath}
    import { createInterface } from "node:readline";
    import assert from "node:assert/strict";
    const args = process.argv.slice(2), lines = createInterface({ input: process.stdin })[Symbol.asyncIterator]();
    const next = async () => JSON.parse((await lines.next()).value), over = async () => (await lines.next()).done;
    const send = (e) => console.log(JSON.stringify(e));
    ${script}`, { mode: 0o700 });
};
/** As far as the turn: what a Codex server is told, and what it says back. */
const SERVER = `
  if (args[0] !== "app-server") { console.log(JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: "exec: " + (await Bun.stdin.text()) } })); process.exit(0); }
  const init = await next(); assert.equal(init.method, "initialize"); send({ id: init.id, result: {} });
  assert.equal((await next()).method, "initialized");
  const begin = await next(); assert.equal(begin.method, "thread/start");
  send({ id: begin.id, result: { thread: { id: "th" }, sandbox: { type: "workspaceWrite", writableRoots: ["/kept"], networkAccess: true } } });
  const turn = await next(); assert.equal(turn.method, "turn/start"); assert.equal(turn.params.input[0].text, "do it");
  const say = (method, params) => send({ method, params: { threadId: "th", ...params } });
  const said = (text, threadId = "th") => say("item/completed", { threadId, item: { type: "agentMessage", id: text, text } });
  const done = (status = "completed", error = null) => say("turn/completed", { turn: { id: "tu", status, error } });
`;
const START = `send({ id: turn.id, result: { turn: { id: "tu" } } }); say("turn/started", { turn: { id: "tu" } });`;
const run = () => {
  const answered = new Set<string>(), body = readDoc(path).body;
  const work = runAgent(cli, "do it", root, { clis: { timeout_minutes: 0.4 } }, log, false, {}, true, undefined, { path, host, started, body, answered });
  /** What the next run still has to do. */
  const left = () => splitReplies(readDoc(path).body.slice(body.length), answered).pending;
  return { work, answered, left };
};
const until = async (ready: () => boolean) => {
  const end = Date.now() + 15_000;
  while (!ready() && Date.now() < end) await Bun.sleep(10);
  expect(ready()).toBe(true);
};

test("a run of Codex has its counterpart on the server, unless an argument has none", () => {
  const cmd = ["codex", "exec", "--skip-git-repo-check", "-c", "a=1", "--sandbox", "workspace-write", "--add-dir", "/x", "-m", "gpt-x", "--json", "-"];
  expect(serverLaunch(cmd)).toEqual({ cmd: ["codex", "app-server", "-c", "a=1", "-c", 'sandbox_mode="workspace-write"'], model: "gpt-x", dirs: ["/x"] });
  expect(serverLaunch(cliCommand("codex", {}))).toBeDefined();
  expect(serverLaunch([...cmd, "--new-flag", "1"])).toBeUndefined();
  expect(serverLaunch(["my-codex", "exec", "-"])).toBeUndefined();
});

test.skipIf(process.platform === "win32")("Codex takes a message into the turn that runs; one it did not answer stays for the next run", async () => {
  fake("codex", `${SERVER}
    assert.ok(turn.params.sandboxPolicy.writableRoots.includes("/kept") && turn.params.sandboxPolicy.writableRoots.length > 1);
    ${START}
    say("item/started", { item: { type: "commandExecution", id: "c", command: "make all", status: "inProgress" } });
    const steer = await next();
    assert.equal(steer.method, "turn/steer"); assert.equal(steer.params.expectedTurnId, "tu"); assert.match(steer.params.input[0].text, /> also the docs/);
    send({ id: steer.id, result: { turnId: "tu" } });
    send({ id: 900, method: "mcpServer/elicitation/request", params: { threadId: "th" } });
    assert.equal((await next()).result.action, "cancel");
    send({ id: 901, method: "item/tool/requestUserInput", params: { threadId: "th" } });
    assert.ok((await next()).error);
    said("a helper's words", "other");
    say("item/completed", { item: { type: "userMessage", id: "u", clientId: steer.params.clientUserMessageId, content: [] } });
    said("both done");
    const late = await next();
    send({ id: late.id, error: { code: -32600, message: "no active turn to steer" } });
    done();
    assert.ok(await over());`);
  const { work, answered, left } = run();
  await until(() => JSON.stringify(agentActivity.get(id) ?? {}).includes("make all"));
  addFollowUp(path, "also the docs", false, "first");
  await until(() => agentActivity.get(id)?.heard === "first");
  await until(() => readFileSync(log, "utf8").includes("both done"));
  expect(answered.size).toBe(0); // not before the turn has ended well
  addFollowUp(path, "and the site", false, "late");
  expect((await work).trim()).toBe("both done");
  expect(left()).toContain("> and the site");
  expect(left()).not.toContain("> also the docs");
  const text = readFileSync(log, "utf8");
  expect(text).toStartWith("$ codex app-server");
  expect(text).not.toContain("helper");
}, 25_000);

test.skipIf(process.platform === "win32")("a turn that ends at a usage limit reads as one, and the message stays", async () => {
  fake("codex", `${SERVER}${START}
    const steer = await next(); send({ id: steer.id, result: { turnId: "tu" } });
    say("item/completed", { item: { type: "userMessage", id: "u", clientId: steer.params.clientUserMessageId, content: [] } });
    said("half of it");
    say("error", { turnId: "tu", willRetry: false, error: { message: "You've hit your usage limit. Try again at 11:59 PM." } });
    done("failed", { message: "You've hit your usage limit. Try again at 11:59 PM." });
    assert.ok(await over());`);
  addFollowUp(path, "before the run", false, "before"); // part of the prompt
  const { work, answered } = run();
  await until(() => agentActivity.has(id));
  addFollowUp(path, "also the docs", false, "first");
  const out = await work;
  expect(classify(out)).toBe("quota");
  expect(parseResult(out).status).toBe("failed");
  expect(answered.size).toBe(0);
}, 25_000);

test.skipIf(process.platform === "win32")("an older Codex without the server, or one that refuses the thread, runs with exec", async () => {
  for (const server of [`if (args[0] === "app-server") { console.error("unrecognized subcommand"); process.exit(2); }`, `if (args[0] === "app-server") { const m = await next(); send({ id: m.id, error: { message: "no" } }); assert.ok(await over()); process.exit(0); }`]) {
    fake("codex", server + SERVER);
    expect((await run().work).trim()).toBe("exec: do it");
    const text = readFileSync(log, "utf8");
    expect(text).toStartWith("$ codex app-server");
    expect(text).toContain("$ codex exec");
  }
}, 25_000);

test.skipIf(process.platform === "win32")("a server stopped from outside ends with 0 and still counts as stopped: nothing runs a second time", async () => {
  for (const at of ["", START]) {
    fake("codex", `import { writeFileSync } from "node:fs"; process.on("SIGTERM", () => process.exit(0)); ${SERVER}${at} writeFileSync("ready", ""); await over();`);
    const { work } = run();
    await until(() => existsSync(join(root, "ready")));
    rmSync(join(root, "ready"));
    await Bun.sleep(50); // what it has said is read
    agentProcs.get(id)!.kill();
    expect(await work).toContain("[exit 143]");
    expect(readFileSync(log, "utf8")).not.toContain("codex exec");
  }
}, 25_000);

const RESULT = `
    const fence = (status, summary) => "\`\`\`json\\n" + JSON.stringify({ status, summary }) + "\\n\`\`\`\\n";
    const result = (response, error) => {
      if (response) send({ event: "step_update", step_update: { step_type: "agent_response", state: "DONE", text_delta: response } });
      send({ event: "result", result: { status: error ? "ERROR" : "SUCCESS", response, ...(error ? { error } : {}) } });
    };
    assert.equal((await next()).message.content, "do it");
    send({ event: "init", init: { model: "ready" } });
    await next();`;
test.skipIf(process.platform === "win32")("Antigravity's later result is the task's, and an earlier one does not hide a usage limit", async () => {
  for (const [first, then, status] of [["waiting", `result(fence("done", "with the docs"))`, "done"], ["done", `result("", "RESOURCE_EXHAUSTED: You have exhausted your quota")`, "failed"]] as const) {
    fake("agy", `${RESULT} result(fence("${first}", "the task")); ${then}; assert.ok(await over());`);
    writeDoc(path, { id, claimed_by: host, started }, "the task");
    const { work, answered } = run();
    await until(() => agentActivity.get(id)?.model === "ready");
    addFollowUp(path, "also the docs", false, "first");
    const out = await work;
    expect(parseResult(out).status).toBe(status);
    expect(answered.size).toBe(status === "done" ? 1 : 0);
    if (status === "failed") expect(classify(out)).toBe("quota");
    else expect(parseResult(out).summary).toBe("with the docs");
  }
}, 25_000);

test.skipIf(process.platform === "win32")("Antigravity takes a message as its next turn; one whose turn failed stays for the next run", async () => {
  fake("agy", `
    const result = (response, error) => send({ event: "result", result: { status: error ? "ERROR" : "SUCCESS", response, ...(error ? { error } : {}) } });
    assert.equal((await next()).message.content, "do it");
    send({ event: "init", init: { model: "ready" } });
    const first = await next(), second = await next();
    assert.match(first.message.content, /> also the docs/); assert.match(second.message.content, /> and the site/);
    result("the task");
    result("the docs");
    result("", "connection lost");
    assert.ok(await over());`);
  const { work, left } = run();
  await until(() => agentActivity.get(id)?.model === "ready");
  addFollowUp(path, "also the docs", false, "first");
  addFollowUp(path, "and the site", false, "second");
  const out = await work;
  expect(out).toBe("ERROR: connection lost\n");
  expect(left()).toContain("> and the site");
  expect(left()).not.toContain("> also the docs");
}, 25_000);
