// The real foreground daemon, local settings, chat queue, model adapters, feed and both generations of WS clients.
import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { orderPatch } from "../app/models";
import { readProgress } from "../app/chat-progress";

// A real CLI may pause at any model turn. Use a file to release the first one only after
// another conversation has received a response, so the assertion doesn't depend on machine speed.
const fake = `#!${process.execPath}
import { existsSync, writeFileSync } from "node:fs";
const model = process.argv[process.argv.indexOf("--model") + 1];
setTimeout(() => process.exit(1), 50_000).unref();
const emit = (event) => console.log(JSON.stringify(event));
if (process.argv.includes("app-server")) {
  for await (const line of console) {
    const { id, method } = JSON.parse(line);
    if (method === "initialize") emit({id, result:{}});
    if (method === "model/list") {
      const data = ["gpt-6-luna", "gpt-6.3-astra"].map(model => ({ model,
        supportedReasoningEfforts: ["low","medium","high","persistent"].map(reasoningEffort => ({reasoningEffort})),
      }));
      emit({id, result:{ data, nextCursor:null }});
      break;
    }
  }
  process.exit();
}
if (process.argv.includes("models")) {
  while (existsSync(process.env.HOME) && !existsSync(process.env.HOME + "/list")) await Bun.sleep(10);
  console.log("gemini-4-carbon-low\\tGemini Carbon (Low)");
  console.log("gemini-4-carbon-medium\\tGemini Carbon (Medium)");
  console.log("gemini-4-neon-high\\tGemini Neon (High)");
  console.log("gemini-4-neon-low\\tGemini Neon (Low)");
  console.log("gemini-helium-high\\tGemini Helium (High)");
  process.exit();
}
const text = (prompt) => prompt.split("The owner's message:\\n").at(-1).split("\\n")[0];
const observe = (message, input) => {
  if (["next", "next-tools", "other", "lookup"].includes(message)) writeFileSync(process.env.HOME + "/" + message + ".json", JSON.stringify({
    priorReply: input.includes("gpt-6-luna:held"),
    futureMessage: input.includes("future-turn-111"),
    otherReply: input.includes("gemini-4-carbon-low:other"),
  }));
};
if (process.argv.includes("exec")) {
  const input = await Bun.stdin.text(), message = text(input);
  const lookedUp = input.includes("Tool results:");
  observe(message === "next" && lookedUp ? "next-tools" : message, input);
  if (message.startsWith("effort-")) writeFileSync(process.env.HOME + "/" + message + ".json", JSON.stringify({
    settings: process.argv.filter(v => v.startsWith("model_reasoning_effort=")),
    noWeb: process.argv.includes('web_search="disabled"'),
  }));
  if (message === "speed") writeFileSync(process.env.HOME + "/speed.json", JSON.stringify({
    quick: input.includes("one batch of lookups"),
    noWeb: process.argv.includes('web_search="disabled"'),
  }));
  if (message === "retry pick") {
    emit({ type: "turn.failed", error: { message: "test unavailable" } });
  } else {
    const say = (text) => emit({ type: "item.completed", item: { type: "agent_message", text } });
    say("private draft");
    if (message === "held") while (existsSync(process.env.HOME) && !existsSync("release")) await Bun.sleep(10);
    if (message === "next" && !lookedUp) say(JSON.stringify({ calls: [{ tool: "get_task", args: { id: "T-0001" } }] }));
    else if (message === "investigate") say(JSON.stringify({ reply: "Handed over.", calls: [{ tool: "create_task", args: { title: "Investigate missing checks", channels: [{ name: "Checks", goal: "CI stays green", repos: ["acme/weekly"] }] } }] }));
    else say(JSON.stringify({ reply: model + ":" + message }));
    emit({ type: "turn.completed" });
  }
} else {
  if (process.argv.includes("--effort")) throw new Error("a native Agy variant must not set an additional effort");
  let seenLookup = false;
  for await (const line of console) {
    const input = JSON.parse(line).message.content;
    const message = text(input);
    observe(message, input);
    if (message === "retry order") {
      emit({ event: "result", result: { status: "ERROR", error: "test unavailable" } });
      continue;
    }
    emit({ event: "step_update", step_update: { step_type: "agent_response", text_delta: "private draft" } });
    if (input.startsWith("Tool results:") && input.includes("fixture evidence")) seenLookup = true;
    const turn = message === "follow" ? { reply: !seenLookup ? "fresh"
      : input.includes("Recently finished:") || input.includes(model + ":found") ? "repeated" : "still here" }
      : message === "changed" ? { reply: input.includes("T-0001 changed since the last get_task") ? "refresh" : "stale" }
      : message === "after login" ? { reply: !seenLookup && input.includes("Recently finished:") ? "reset" : "stale" }
      : message === "lookup" ? { calls: [{ tool: "get_task", args: { id: "T-0001" } }] }
      : { reply: model + ":" + (input.startsWith("Tool results:") && input.includes("fixture evidence") ? "found" : message) };
    emit({ event: "result", result: { response: JSON.stringify(turn) } });
  }
}
`;

function watch(url: string) {
  const socket = new WebSocket(url), frames: any[] = [];
  let wake = () => {};
  socket.onmessage = ({ data }) => { frames.push(JSON.parse(String(data))); wake(); };
  socket.onclose = () => wake();
  const ready = new Promise<void>((resolve, reject) => {
    socket.onopen = () => resolve();
    socket.onerror = () => reject(new Error("local chat socket failed"));
  });
  const find = async (check: (frame: any) => boolean) => {
    for (;;) {
      const frame = frames.find(check);
      if (frame) return frame;
      if (socket.readyState === WebSocket.CLOSED) throw new Error("chat socket closed before the reply");
      await new Promise<void>((resolve) => { wake = resolve; });
    }
  };
  return { socket, ready, find, frames };
}

test.skipIf(process.platform === "win32")("daemon applies chat order live, queues by thread and streams private progress only to opted-in clients", async () => {
  const root = mkdtempSync(join(tmpdir(), "chat-daemon-")), data = join(root, "data"), bin = join(root, "bin");
  mkdirSync(join(data, "tasks", "done"), { recursive: true });
  mkdirSync(join(data, "journal"));
  mkdirSync(bin);
  for (const id of ["T-0001", "T-0002"]) writeFileSync(join(data, "tasks", "done", id + ".md"), `---\nid: ${id}\ntitle: fixture\n---\nfixture evidence\n`);
  for (const name of ["codex", "agy"]) writeFileSync(join(bin, name), fake, { mode: 0o700 });
  writeFileSync(join(data, "config.toml"), `
[owner]
language = "en"
[fleet]
primary = "local-chat"
[router]
cli = "codex"
model = "gpt-6-luna"
fallback = []
[server]
host = "127.0.0.1"
port = 0
token = "isolated"
`);
  // Pause after starting HTTP and before power management, the first maintenance tick and self-update.
  const preload = join(root, "pause.ts");
  writeFileSync(preload, `
import { mock } from "bun:test";
import { existsSync, renameSync, writeFileSync } from "node:fs";
mock.module(${JSON.stringify(join(import.meta.dir, "../src/awake.ts"))}, () => ({
  bridgeRestart() {}, stayAwake() { console.log("daemon fixture ready"); void overMcp(); return new Promise(() => {}); }
}));
// What an MCP client asked for reaches the primary through the Worker's inbox, which hands it to applyOp.
async function overMcp() {
  const op = process.env.HOME + "/op.json";
  while (!existsSync(op)) await Bun.sleep(20);
  const { applyOp } = await import(${JSON.stringify(join(import.meta.dir, "../src/server.ts"))});
  const done = await applyOp(await Bun.file(op).json()).catch(String);
  // The test reads the answer as soon as the file exists.
  writeFileSync(process.env.HOME + "/op-done.tmp", JSON.stringify(done));
  renameSync(process.env.HOME + "/op-done.tmp", process.env.HOME + "/op-done.json");
}
globalThis.fetch = async () => { throw new Error("offline fixture"); };
`);
  const proc = Bun.spawn([process.execPath, "--preload", preload, join(import.meta.dir, "../src/cli.ts"), "start", "--foreground"], {
    cwd: root, stdin: "ignore", stdout: "pipe", stderr: "pipe",
    env: { NODE_ENV: "test", TMPDIR: root, HOME: root, NOOB_HOME: root, HUB_DATA: data, HUB_HOST: "local-chat", HUB_SYNC: "local", PATH: bin },
  });
  let consoleText = "";
  const stderr = proc.stderr.text();
  const clients: ReturnType<typeof watch>[] = [];
  const run = async () => {
    const reader = proc.stdout.getReader(), dec = new TextDecoder();
    while (!consoleText.includes("daemon fixture ready")) {
      const { done, value } = await reader.read();
      if (done) throw new Error(consoleText + await stderr);
      consoleText += dec.decode(value, { stream: true });
    }
    const base = consoleText.match(/hub server on (http:\/\/127.0.0.1:\d+)/)![1];
    const api = async (route: string, body?: unknown) => {
      const r = await fetch(base + "/api/" + route, {
        method: !body ? "GET" : route === "settings" ? "PUT" : "POST",
        headers: { Authorization: "Bearer isolated", "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!r.ok) throw new Error(route + " " + r.status + " " + (await r.text()).slice(0, 1200));
      return await r.json() as any;
    };
    const uri = base.replace("http:", "ws:") + "/api/stream?token=isolated&v=2";
    const current = watch(uri + "&chat=1"), legacy = watch(uri);
    clients.push(current, legacy);
    await Promise.all([current.ready, legacy.ready]);
    const send = (text: string, reply_to?: string, model?: string) =>
      api("messages", { text, model, ...(reply_to ? { thread: true, mode: "ask", reply_to } : {}) });
    const reply = (owner: any) => current.find((f) => f.re === owner.id);
    const stages = (owner: any) => current.frames.filter((f) => f.$chat?.id === owner.id).map((f) => f.$chat.stage);
    // An explicit effort from an already open client can arrive before the CLI has listed its variants.
    // The next message must neither overtake it nor inherit the temporary low effort.
    const neon = "agy:gemini-4-neon-high";
    const remembered = await send("remembered", "T-0001", "agy:gemini-helium-high");
    const cold = await api("messages", { text: "cold", thread: true, mode: "ask", reply_to: "T-0002", model: neon, effort: "low" });
    const warm = await send("warm", "T-0002", neon);
    await current.find((f) => f.$chat?.id === warm.id && f.$chat.stage === "queued");
    writeFileSync(join(root, "list"), "now");
    expect(await reply(remembered)).toMatchObject({ text: "gemini-helium-high:remembered", model: "Gemini Helium" });
    expect(await reply(cold)).toMatchObject({ text: "gemini-4-neon-low:cold", model: "Gemini 4 Neon" });
    expect((await reply(warm)).text).toBe("gemini-4-neon-high:warm");
    const held = await send("held", "T-0001");
    await current.find((f) => f.$chat?.id === held.id && f.$chat.stage === "responding");
    const next = await send("next", "T-0001");
    await current.find((f) => f.$chat?.id === next.id && f.$chat.stage === "queued");
    const future = await send("future-turn-111", "T-0001");
    await current.find((f) => f.$chat?.id === future.id && f.$chat.stage === "queued");

    // Already accepted work keeps its selected model. A different thread can use the new order immediately.
    const order = ["agy:gemini-4-carbon-low", "codex:gpt-6-luna"];
    const saved = await api("settings", orderPatch("router", order));
    expect(saved.effective.models.router).toEqual(order);
    expect((await api("status")).chat.slice(0, 2).map((c: any) => c.id)).toEqual(order);
    const other = await send("other", "T-0002");
    expect(await reply(other)).toMatchObject({ text: "gemini-4-carbon-low:other", model: "Gemini 4 Carbon" });
    expect(stages(next)).toEqual(["queued"]);
    expect(current.frames.some((f) => f.re === held.id)).toBe(false);

    writeFileSync(join(root, "brain", "release"), "now");
    expect((await reply(held)).text).toBe("gpt-6-luna:held");
    expect((await reply(next)).text).toBe("gpt-6-luna:next");
    expect((await reply(future)).text).toBe("gpt-6-luna:future-turn-111");
    expect(stages(next)).toEqual(["queued", "preparing", "model", "responding", "tools", "model", "responding"]);
    const lookup = await send("lookup", undefined, "agy:gemini-4-neon-high");
    expect((await reply(lookup)).text).toBe("gemini-4-neon-high:found");
    expect(stages(lookup)).toEqual(["preparing", "model", "responding", "tools", "model", "responding"]);
    expect(current.frames.map(f => f.$chat).filter(p => p?.id === lookup.id && p.lookup)
      .map(({ stage, round, lookup, count }) => [stage, round, lookup, count])).toEqual([
        ["tools", 1, "tasks", 1], ["model", 2, "tasks", 1],
      ]);
    // The first reply arrived after the next message was sent. It still belongs to that conversation,
    // unlike a later owner message and a reply from a different task. Neither task is part of main chat.
    const seen = (name: string) => JSON.parse(readFileSync(join(root, name + ".json"), "utf8"));
    for (const name of ["next", "next-tools"]) expect(seen(name)).toEqual({ priorReply: true, futureMessage: false, otherReply: false });
    expect(seen("other").futureMessage).toBe(false);
    expect(seen("lookup")).toEqual({ priorReply: false, futureMessage: false, otherReply: false });

    const follow = await send("follow", undefined, lookup.model);
    expect((await reply(follow)).text).toBe("still here");
    expect(stages(follow)).toEqual(["preparing", "model", "responding"]);
    const separate = await send("follow", "T-0002", lookup.model);
    expect((await reply(separate)).text).toBe("fresh");
    writeFileSync(join(data, "tasks", "done", "T-0001.md"), "---\nid: T-0001\ntitle: fixture\n---\nnew evidence\n");
    const changed = await send("changed", undefined, lookup.model);
    expect((await reply(changed)).text).toBe("refresh");
    const login = join(root, ".gemini", "antigravity-cli");
    mkdirSync(login, { recursive: true });
    writeFileSync(join(login, "jetski_state.pbtxt"), "new login");
    const fresh = await send("after login", undefined, lookup.model);
    expect((await reply(fresh)).text).toBe("reset");

    const retry = await send("retry pick", undefined, "codex:gpt-6.3-astra");
    expect((await reply(retry)).text).toEndWith("gemini-4-carbon-low:retry pick");
    expect((await reply(retry)).model).toBe("Gemini 4 Carbon");
    expect(stages(retry)).toContain("fallback");
    expect(current.frames.find((f) => f.$chat?.id === retry.id && f.$chat.stage === "fallback")?.$chat.model).toBe(order[0]);
    const last = await send("retry order");
    expect((await reply(last)).text).toBe("gpt-6-luna:retry order");
    expect(stages(last)).toContain("fallback");
    expect((await reply(last)).model).toBe("GPT-6 Luna");
    const quick = await api("messages", { text: "speed", model: "codex:gpt-6.3-astra", quick: true });
    expect((await reply(quick)).text).toBe("gpt-6.3-astra:speed");
    expect(quick).not.toHaveProperty("quick");
    expect(seen("speed")).toEqual({ quick: false, noWeb: false });
    await legacy.find((f) => f.re === quick.id);
    expect(legacy.frames.some((f) => f.$chat)).toBe(false);
    for (const f of current.frames.filter((f) => f.$chat)) expect(f).toEqual({ $chat: readProgress(f.$chat) });
    expect(JSON.stringify(current.frames)).not.toContain("private draft");
    const feed = (await api("feed")).events;
    expect(feed.some((f: any) => f.$chat)).toBe(false);
    const replies = feed.filter((f: any) => f.re).map((f: any) => f.re);
    expect(replies.slice(0, 3)).toContain(remembered.id);
    expect(replies.filter((id: string) => id !== remembered.id)).toEqual([cold, warm, other, held, next, future, lookup, follow, separate, changed, fresh, retry, last, quick].map((m) => m.id));
    // The reply travels before the daemon finishes the turn and appends its timing record.
    const timingsThrough = async (text: string) => {
      for (;;) {
        const rows = readFileSync(join(root, "brain.jsonl"), "utf8").trim().split("\n").map(line => JSON.parse(line));
        if (rows.at(-1)?.text === text) return rows;
        await Bun.sleep(5);
      }
    };
    const logs = await timingsThrough(quick.text);
    expect(logs).toHaveLength(15);
    const row = (message: any) => logs.find((r) => r.text === message.text);
    expect(row(cold)).toMatchObject({ requested_model: "agy:gemini-4-neon-low", requested_effort: "low" });
    expect(row(warm)).toMatchObject({ requested_model: neon, continuity: "fresh" });
    expect(row(held).first_output_ms).toBeLessThan(row(held).first_reply_ms);
    expect(row(next).queue_ms).toBeGreaterThan(0);
    expect(row(next).calls).toEqual([{ tool: "get_task", ok: true }]);
    expect(row(other).requested_model).toBe(order[0]);
    expect(row(lookup)).toMatchObject({ rounds: 2, requested_model: lookup.model, calls: [{ tool: "get_task", ok: true }] });
    expect(row(follow).continuity).toBe("process");
    expect(row(fresh).continuity).toBe("fresh");
    expect(row(future).continuity).toBe("history");
    expect(row(retry)).toMatchObject({ fallback: true, requested_model: retry.model, last_model: order[0] });
    expect(row(last)).toMatchObject({ fallback: true, requested_model: order[0], last_model: order[1] });
    expect(row(quick)).not.toHaveProperty("quick");
    expect(row(quick)).toMatchObject({ requested_model: quick.model, last_model: quick.model });
    expect(row(retry).first_reply_ms).toBeGreaterThanOrEqual(row(retry).retry_ms);
    // A saved per-model level and a one-turn override never grant tools to the default chat route.
    const astra = "codex:gpt-6.3-astra";
    const configured = await api("settings", { router: { cli: "codex", model: "gpt-6.3-astra", fallback: [], efforts: { [astra]: "high" } } });
    expect(configured.effective.models.routerEfforts).toEqual({ [astra]: "high" });
    expect((await api("status")).chat[0]).toMatchObject({ id: astra, defaultEffort: "high" });
    for (const [label, level] of [["default", "high"], ["picked", "persistent"], ["repeat", "persistent"], ["reset", "high"]]) {
      const text = "effort-" + label;
      const event = await api("messages", { text, ...(level === "persistent" ? { model: astra, effort: level } : {}) });
      expect((await reply(event)).text).toBe("gpt-6.3-astra:" + text);
      expect(seen(text)).toEqual({ settings: ['model_reasoning_effort="' + level + '"'], noWeb: true });
    }
    const lastFour = (await timingsThrough("effort-reset")).slice(-4);
    expect(lastFour.map(r => r.continuity)).toEqual(["fresh", "fresh", "history", "fresh"]);
    for (const r of logs) {
      expect(r.before_ms).toBe(r.queue_ms + r.prepare_ms);
      expect(r.total_ms).toBeGreaterThanOrEqual(r.first_reply_ms);
      expect(r.end_to_end_ms).toBe(r.transport_ms + r.before_ms + r.first_reply_ms);
    }
    // The reply can precede the task. The chat links them through the original message in the next dashboard update.
    const request = await send("investigate"), receipt = await reply(request);
    await timingsThrough(request.text);
    const dashboard = await api("status");
    const tasks = [...dashboard.active, ...dashboard.recent].filter(t => t.message === receipt.re);
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({ title: "Investigate missing checks", message: request.id, channels: ["checks"] }); // the project it opened
    expect(current.frames.filter(f => f.re === request.id)).toHaveLength(1);
    // The same from an MCP client is a task and opens no project.
    writeFileSync(join(root, "op.tmp"), JSON.stringify({ tool: "create_task", title: "From a connector", channels: [{ name: "Sneaked in", goal: "x" }] }));
    renameSync(join(root, "op.tmp"), join(root, "op.json"));
    while (!existsSync(join(root, "op-done.json"))) await Bun.sleep(20);
    expect(readFileSync(join(root, "op-done.json"), "utf8")).toContain('"ok":true');
    const { active, recent } = await api("status");
    expect([...active, ...recent].filter(t => t.title === "From a connector").map(t => t.channels ?? [])).toEqual([[]]);
    expect(readdirSync(join(data, "channels"))).toEqual(["checks.md"]);
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([run(), new Promise<void>((_, reject) => {
      timer = setTimeout(() => reject(new Error("local daemon stalled " + consoleText + JSON.stringify(clients[0]?.frames.map((f) => f.$chat ?? f.text)))), 30_000);
    })]);
  } finally {
    clearTimeout(timer);
    for (const { socket } of clients) socket.close();
    proc.kill("SIGKILL");
    await proc.exited;
    rmSync(root, { recursive: true, force: true });
  }
});
