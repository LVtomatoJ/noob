import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { classify } from "../src/accounts";
import { addFollowUp } from "../src/brain";
import { agentActivity, DATA, HOME_DIR, readDoc, writeDoc } from "../src/core";
import { agentProcs, cliCommand, parseResult, runAgent, RUN_LIMIT } from "../src/runner";
import { splitReplies } from "../src/steer";
import * as sync from "../src/sync";

const fake = (script: string) => ({ clis: { timeout_minutes: 0.5, claude: {
  command: [process.execPath, "-e", `
    import { createInterface } from "node:readline";
    import assert from "node:assert/strict";
    const input = createInterface({ input: process.stdin })[Symbol.asyncIterator]();
    const next = async () => JSON.parse((await input.next()).value);
    const send = e => console.log(JSON.stringify(e));
    const prompt = await next();
    assert.equal(prompt.type, "user");
    assert.equal(prompt.message.role, "user");
    assert.equal(prompt.parent_tool_use_id, null);
    send({ ...prompt, isReplay: true });
    ${script}
  `, "--", ...cliCommand("claude", {}).slice(1)],
} } });
const until = async (ready: () => boolean) => {
  const end = Date.now() + 20_000;
  while (!ready() && Date.now() < end) await Bun.sleep(10);
  expect(ready()).toBe(true);
};

test("Claude takes local and synced replies once, only the ones its result names skip the rerun", async () => {
  const root = mkdtempSync(join(tmpdir(), "steer-")), id = "T-9001", host = "linux-box", started = "2026-01-01T00:00:00Z";
  const worker = await sync.fakeTransport(":memory:");
  const at = (name: string) => {
    const data = join(root, name, "data");
    sync.setSyncData(data);
    sync.setTransport(worker);
    return join(data, "tasks", "active", id + ".md");
  };
  const path = at(host), log = join(root, id + "-1234567890-claude.log");
  try {
    writeDoc(path, { id, claimed_by: host, started }, "the task");
    const body = readDoc(path).body, answered = new Set<string>();
    const cfg = fake(`
      assert.equal(prompt.message.content.length, 200000);
      send({ type: "system", subtype: "init", model: "ready" });
      const a = await next();
      assert.match(a.message.content, /> D-0001 A\\n> \\/second line/);
      assert.equal(a.client_composed, true);
      assert.equal(a.priority, "now");
      assert.equal(a.origin.kind, "human");
      send({ type: "result", subtype: "error_during_execution", num_turns: 1, user_message_uuid: prompt.uuid, queued_turn_count: 1 });
      send({ ...a, isReplay: true });
      const b = await next(), c = await next();
      assert.match(b.message.content, /> second/);
      assert.match(c.message.content, /> third/);
      send({ type: "result", subtype: "success", num_turns: 2, user_message_uuids: [prompt.uuid, a.uuid, c.uuid], result: "both" });
      assert.ok((await input.next()).done); // waits for the parent to close stdin
      send({ type: "result", result: "background" });
    `);
    const work = runAgent("claude", "x".repeat(200000), root, cfg, log, false, {}, true, undefined, { path, host, started, body, answered });
    await until(() => agentActivity.get(id)?.model === "ready");
    addFollowUp(path, "D-0001 A\n/second line", false, "first");
    await until(() => agentActivity.get(id)?.heard === "first");
    expect(answered.size).toBe(0); // replay alone is insufficient
    expect(await sync.commitPush("claim")).toBe(true);
    const other = at("studio");
    expect(await sync.pull()).toBe(true);
    addFollowUp(other, "second", false, "second");
    addFollowUp(other, "third", false, "third");
    expect(await sync.commitPush("replies")).toBe(true);
    at(host);
    expect(await sync.pull()).toBe(true);
    expect((await work).trim()).toBe("both\n\nbackground");
    expect(readFileSync(log, "utf8")).not.toContain("x".repeat(100));
    expect(agentActivity.has(id)).toBe(false);
    const doc = readDoc(path);
    expect(doc.meta.gate_override).toBeUndefined();
    const { handled, pending } = splitReplies(doc.body.slice(body.length), answered);
    expect(handled).toContain("> D-0001 A");
    expect(handled).toContain("> third");
    expect(handled).not.toContain("> second");
    expect(pending).toContain("> second");
    expect(pending).not.toContain("> third");
  } finally {
    agentProcs.get(id)?.kill();
    sync.setSyncData(DATA, HOME_DIR);
    rmSync(root, { recursive: true, force: true });
  }
});

test("quota on a reply queued during startup still reaches account failover, even after an earlier result", async () => {
  const root = mkdtempSync(join(tmpdir(), "steer-")), path = join(root, "T-9003.md");
  try {
    const host = "studio", started = "2026-01-01T00:00:00Z";
    writeDoc(path, { claimed_by: host, started }, "task");
    const body = readDoc(path).body, answered = new Set<string>();
    addFollowUp(path, "also the docs", false, "extra");
    const cfg = fake(`
      const reply = await next();
      send({ type: "result", result: JSON.stringify({ status: "done", summary: "first" }), queued_turn_count: 1 });
      send({ ...reply, isReplay: true });
      send({ type: "result", subtype: "success", num_turns: 1, user_message_uuid: reply.uuid, is_error: true, result: "Usage limit reached" });
      assert.ok((await input.next()).done);
    `);
    const out = await runAgent("claude", "task", root, cfg, join(root, "run.log"), false, {}, true, undefined, { path, host, started, body, answered });
    expect(parseResult(out).status).toBe("failed");
    expect(classify(out)).toBe("quota");
    expect(answered.size).toBe(0);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("Claude closes streamed stdin on an empty turn, retries once and still obeys the work deadline", async () => {
  const root = mkdtempSync(join(tmpdir(), "steer-")), log = join(root, "T-9002-1234567890-claude.log");
  try {
    const cfg = fake(`
      const fs = require("node:fs");
      const again = fs.existsSync("tried");
      fs.writeFileSync("tried", "");
      send({ type: "result", result: again ? "ok" : "" });
      assert.ok((await input.next()).done);
    `);
    expect(await runAgent("claude", "task", root, cfg, log)).toBe("ok");
    expect(readFileSync(log, "utf8")).toContain("[retried after an empty response]");
    const quiet = fake("await input.next();");
    const work = runAgent("claude", "task", root, quiet, log);
    await until(() => agentProcs.has("T-9002"));
    agentProcs.get("T-9002")!.kill();
    expect(await work).toContain("[exit ");
    quiet.clis.timeout_minutes = 0.005;
    expect(await runAgent("claude", "task", root, quiet, log)).toContain(RUN_LIMIT);
    expect(agentProcs.has("T-9002")).toBe(false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
