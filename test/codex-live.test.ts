import { afterAll, afterEach, expect, test } from "bun:test";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Account, classify } from "../src/accounts";
import { type CallHears, type Codex, canCall, openCodex, program, TOO_OLD } from "../src/codex-live";
import { L } from "../src/core";

const W = mkdtempSync(join(tmpdir(), "codex-live-")), HOME = join(W, "home"), LOG = join(W, "log");
// Speaks the app-server's protocol. The words of a question, or the offer of a call, say what is to happen.
const FAKE = `#!${process.execPath}
import { appendFileSync } from "node:fs";
const LOG = ${JSON.stringify(LOG)}, HOME = ${JSON.stringify(HOME)}, log = (m) => appendFileSync(LOG, JSON.stringify(m) + "\\n");
log({ args: process.argv.slice(2), home: process.env.CODEX_HOME, pid: process.pid });
const send = (...ms) => process.stdout.write(ms.map((m) => JSON.stringify(m) + "\\n").join(""));
const tell = (method, params, ...more) => { send({ method, params }); for (const [m, p] of more) setTimeout(() => tell(m, p), 30); };
let turns = 0, threads = 0, hung, refused = [], asked = 0;
const said = (threadId, turnId, text, phase = "final_answer") => ({ method: "item/completed", params: { threadId, turnId, item: { type: "agentMessage", id: "m", text, phase } } });
const looks = (threadId, turnId) => ({ method: "item/started", params: { threadId, turnId, item: { type: "commandExecution", id: "c", command: "rg x" } } });
const done = (threadId, id, status = "completed", error = null) => ({ method: "turn/completed", params: { threadId, turn: { id, status, error } } });
const began = (threadId, id) => ({ method: "turn/started", params: { threadId, turn: { id, status: "inProgress" } } });
async function on(m) {
  log(m);
  const p = m.params ?? {}, t = p.threadId, ok = (result = {}) => ({ id: m.id, result });
  if (!m.method) { refused.push(m.result ?? m.error); if (refused.length === asked) send(said(hung.t, hung.id, JSON.stringify(refused)), done(hung.t, hung.id)); return; }
  if (m.method === "initialize") return send(ok({ codexHome: HOME }));
  if (m.method === "config/read") return send(ok({ config: { mcp_servers: { "their own": { command: "x" } } } }));
  if (m.method === "thread/start") return send(ok({ thread: { id: "t" + ++threads }, approvalPolicy: "never", instructionSources: [HOME + "/AGENTS.md", ...(p.cwd.endsWith("/orders") ? [p.cwd + "/AGENTS.md"] : [])], activePermissionProfile: p.cwd.endsWith("/old") ? null : { id: p.config.default_permissions }, sandbox: { type: p.cwd.endsWith("/open") ? "workspaceWrite" : "readOnly", networkAccess: false } }));
  if (m.method === "turn/interrupt") return send(ok(), done(t, p.turnId, "interrupted"));
  if (m.method === "turn/steer") return send(ok({ turnId: p.expectedTurnId }));
  if (m.method === "turn/start") {
    const id = "turn" + ++turns, text = p.input[0].text;
    if (text === "all at once") return send(began(t, id), looks(t, id), said(t, id, "quick"), done(t, id), ok({ turn: { id } }));
    send(ok({ turn: { id } }), began(t, id));
    if (text === "pieces") { // inside a letter, and inside a line
      const bytes = Buffer.from([said(t, id, "先看一下", "commentary"), looks(t, id), looks(t, id), said(t, id, "慢慢来 🐢"), done(t, id)].map((x) => JSON.stringify(x) + "\\n").join(""));
      for (let i = 0; i < bytes.length; i += 97) { process.stdout.write(bytes.subarray(i, i + 97)); await Bun.sleep(1); }
    }
    else if (text === "shape") send(said(t, id, JSON.stringify({ schema: p.outputSchema, effort: p.effort })), done(t, id));
    else if (text === "search") { const l = looks(t, id); l.params.item = { type: "webSearch", id: "w", query: "x" }; send(l, said(t, id, "found"), done(t, id)); }
    else if (text === "limit") send({ method: "error", params: { threadId: t, turnId: id, willRetry: true, error: { message: "once more" } } }, done(t, id, "failed", { message: "No more for now.", codexErrorInfo: "usageLimitExceeded" }));
    else if (text === "signed out") send(done(t, id, "failed", { message: "Sign in.", codexErrorInfo: { responseTooManyFailedAttempts: { httpStatusCode: 401 } } }));
    else if (text === "die") { process.stderr.write("\\x1b[31mit broke: 坏了\\x1b[0m"); setTimeout(() => process.exit(3), 20); }
    else if (text === "may I") { hung = { t, id }; asked = 5; ["item/commandExecution/requestApproval", "item/fileChange/requestApproval", "item/tool/requestUserInput", "mcpServer/elicitation/request", "item/tool/call"].forEach((method, i) => send({ id: "q" + i, method, params: { threadId: t, turnId: id } })); }
    else if (text !== "for ever") send(said(t, id, "you said " + text), done(t, id));
    return;
  }
  if (m.method === "thread/realtime/start") {
    const sdp = p.transport.sdp;
    if (sdp === "refused") return send({ id: m.id, error: { code: -1, message: "no calls today" } });
    send(ok());
    if (sdp === "wrong") return tell("thread/realtime/error", { threadId: t, message: "unexpected status 401 Unauthorized" });
    if (sdp === "nothing") return;
    tell("thread/realtime/started", { threadId: t }); return tell("thread/realtime/sdp", { threadId: t, sdp: "answer to " + sdp }, ...(sdp === "nobody" ? [["thread/realtime/closed", { threadId: t, reason: "transport_closed" }]] : []));
  }
  if (m.method === "thread/realtime/stop") return send(ok(), { method: "thread/realtime/closed", params: { threadId: t, reason: "requested" } });
  if (m.method === "thread/realtime/appendSpeech") return send(ok(), { method: "thread/realtime/transcript/done", params: { threadId: t, role: "assistant", text: p.text } });
  if (m.method === "thread/realtime/appendText") {
    send(ok());
    const text = p.text, id = "voice" + ++turns;
    if (text === "talk") { for (const delta of ["你", "好"]) tell("thread/realtime/transcript/delta", { threadId: t, role: "user", delta }); tell("thread/realtime/transcript/done", { threadId: t, role: "user", text: " 你好 " }); tell("thread/realtime/transcript/done", { threadId: t, role: "assistant", text: "嗯" }); }
    if (text === "look") send(began(t, id), looks(t, id), looks(t, id), said(t, id, "one moment", "commentary"), said(t, id, "two files"), done(t, id));
    if (text === "look in vain") send(began(t, id), looks(t, id), done(t, id, "failed", { message: "no" }));
    if (text === "look for ever") send(began(t, id), looks(t, id));
    if (text === "gone") tell("thread/realtime/closed", { threadId: t, reason: "transport_closed" });
    if (text === "break") tell("thread/realtime/error", { threadId: t, message: "it broke" });
    if (text === "die") process.exit(3);
    return;
  }
  if (m.id !== undefined) send(ok());
}
let rest = ""; const text = new TextDecoder();
for await (const c of Bun.stdin.stream()) { const lines = (rest + text.decode(c, { stream: true })).split("\\n"); rest = lines.pop(); for (const l of lines) void on(JSON.parse(l)); }
`;
const bin = join(W, "bin"), path = process.env.PATH;
mkdirSync(bin); mkdirSync(HOME);
writeFileSync(join(bin, "codex"), FAKE); chmodSync(join(bin, "codex"), 0o755);
const account: Account = { cli: "codex", name: "second", dir: HOME };
const folder = (name: string) => { const dir = join(realpathSync(W), name); mkdirSync(dir, { recursive: true }); return dir; };
const log = (): any[] => (existsSync(LOG) ? readFileSync(LOG, "utf8").split("\n").slice(0, -1).map((l) => JSON.parse(l)) : []);
const sent = (method: string) => log().filter((m) => m.method === method).map((m) => m.params);
const until = async (f: () => unknown) => { for (let i = 0; i < 400 && !f(); i++) await Bun.sleep(10); expect(f()).toBeTruthy(); };
const running = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

let codex: Codex | undefined;
async function open(limits = {}, cfg: any = {}) {
  process.env.PATH = `${bin}:${path}`;
  codex = await openCodex(account, cfg, limits);
  return { codex, thread: await codex.thread({ cwd: folder("shop"), instructions: "Be short." }) };
}
afterEach(() => { codex?.close(); codex = undefined; rmSync(LOG, { force: true }); });
afterAll(() => { process.env.PATH = path; rmSync(W, { recursive: true, force: true }); });
// The fake is a script with a shebang.
const live = test.skipIf(process.platform === "win32");

live("a thread takes a model and the web of its own, a question its level; the rest stays shut", async () => {
  const { codex, thread } = await open({}, { clis: { codex: { model: "gpt-x" } } });
  const web = await codex.thread({ cwd: folder("shop"), instructions: "", model: "gpt-y", web: true });
  const [plain, other] = sent("thread/start");
  expect(other).toMatchObject({ model: "gpt-y", config: { web_search: "cached", mcp_servers: { "their own": { enabled: false } } } });
  expect({ ...other.config, web_search: "disabled" }).toEqual(plain.config);
  let looks = 0;
  await codex.ask(web, "search", { effort: "high", onLook: () => looks++ });
  await codex.ask(thread, "all at once");
  expect([looks, sent("turn/start").map((t: any) => t.effort)]).toEqual([1, ["high", "low"]]);
});

live("a thread can read and change nothing, and one that could do more is not used", async () => {
  const { codex, thread } = await open({}, { clis: { codex: { model: "gpt-x", service_tier: "fast" } } });
  expect(thread).toBe("t1");
  const { args, home } = log()[0], start = sent("thread/start")[0];
  expect(home).toBe(HOME);
  for (const c of ['sandbox_mode="read-only"', 'approval_policy="never"', 'web_search="disabled"', "project_doc_max_bytes=0", "service_tier=fast"]) expect(args[args.indexOf(c) - 1]).toBe("-c");
  for (const f of ["apps", "plugins", "hooks", "memories"]) expect(args[args.indexOf(f) - 1]).toBe("--disable");
  expect(start).toMatchObject({ cwd: folder("shop"), ephemeral: true, model: "gpt-x", config: { web_search: "disabled", mcp_servers: { "their own": { enabled: false } } } });
  // its commands see the system's programs and this folder, not the disk
  expect(start.config.permissions[start.config.default_permissions]).toEqual({ filesystem: { ":minimal": "read", [folder("shop")]: "read" } });
  expect(start.sandbox).toBeUndefined(); // it would write the folder into the owner's config.toml
  for (const name of ["open", "orders"]) await expect(codex.thread({ cwd: folder(name), instructions: "" })).rejects.toThrow("read-only");
  await expect(codex.thread({ cwd: folder("old"), instructions: "" })).rejects.toThrow(TOO_OLD);
});

test.skipIf(process.platform !== "linux")("its own program is found among its processes, for the commands it starts", async () => {
  const file = join(folder("own"), "codex");
  copyFileSync(Bun.which("bash")!, file); chmodSync(file, 0o755); // not `sleep`: where that is one program with many names, it refuses this one
  const p = Bun.spawn(["sh", "-c", `${file} -c 'sleep 30; true'; true`], { detached: true }), other = Bun.spawn([file, "-c", "sleep 30; true"], { detached: true });
  try { let at: string | undefined; await until(() => (at = program(p.pid))); expect(at).toBe(file); expect(program(process.pid)).toBeUndefined(); } finally { for (const g of [p, other]) process.kill(-g.pid, "SIGKILL"); }
});

live("an answer arrives whole: in pieces, before its turn is known, in a shape", async () => {
  const { codex, thread } = await open();
  let looks = 0;
  expect(await codex.ask(thread, "pieces", { onLook: () => looks++ })).toBe("慢慢来 🐢");
  expect(looks).toBe(1);
  expect(await codex.ask(thread, "all at once", { onLook: () => looks++ })).toBe("quick");
  expect(looks).toBe(2);
  expect(JSON.parse(await codex.ask(thread, "shape", { schema: { type: "object" } }))).toEqual({ schema: { type: "object" }, effort: "low" });
  expect(await Promise.all([codex.ask(thread, "one"), codex.ask(thread, "two")])).toEqual(["you said one", "you said two"]);
});

live("what went wrong is said in words that name a limit or the sign-in", async () => {
  const { codex, thread } = await open();
  const wrong = (text: string) => codex.ask(thread, text).then(() => "", (e) => e.message as string);
  const limit = await wrong("limit");
  expect(limit).toStartWith("No more for now.");
  expect(classify(limit)).toBe("quota");
  expect(classify(await wrong("signed out"))).toBe("auth");
  expect(await codex.ask(thread, "still there")).toBe("you said still there");
});

live("a question that takes too long is stopped, and the next one is answered", async () => {
  const { codex, thread } = await open();
  await expect(codex.ask(thread, "for ever", { timeoutMs: 50 })).rejects.toThrow("timeout");
  expect(sent("turn/interrupt")).toEqual([{ threadId: thread, turnId: "turn1" }]);
  // words are added to a question that is being answered, and to nothing else; and it can be left
  expect(await codex.add(thread, "too late")).toBe(false);
  const left = new AbortController(), asking = codex.ask(thread, "for ever", { signal: left.signal }).catch(() => "left");
  await until(() => sent("turn/start").length === 2);
  await Bun.sleep(20);
  expect(await codex.add(thread, "and this")).toBe(true);
  expect(sent("turn/steer")).toEqual([{ threadId: thread, expectedTurnId: "turn2", input: [{ type: "text", text: "and this", text_elements: [] }] }]);
  left.abort();
  expect([await asking, sent("turn/interrupt").length]).toEqual(["left", 2]);
  expect(await codex.ask(thread, "next")).toBe("you said next");
});

live("whatever the server asks for is refused", async () => {
  const { codex, thread } = await open();
  expect(JSON.parse(await codex.ask(thread, "may I"))).toEqual([{ decision: "decline" }, { decision: "decline" }, { answers: {} }, { action: "cancel", content: null, _meta: null }, expect.objectContaining({ code: -32601 })]);
});

live("when the server dies every question fails with what it printed", async () => {
  const { codex, thread } = await open(), other = await codex.thread({ cwd: folder("shop"), instructions: "" });
  const waiting = codex.ask(other, "for ever").catch((e) => e.message);
  await expect(codex.ask(thread, "die")).rejects.toThrow("it broke: 坏了");
  expect(await waiting).toBe("it broke: 坏了");
  expect(codex.alive()).toBe(false);
  await expect(codex.ask(thread, "x")).rejects.toThrow("it broke");
});

live("close ends the process and whoever waits", async () => {
  const { codex, thread } = await open(), pid = log()[0].pid;
  const waiting = codex.ask(thread, "for ever").catch((e) => e.message);
  await until(() => sent("turn/start").length);
  expect(running(pid)).toBe(true);
  codex.close();
  expect(await waiting).toBe("closed");
  expect(codex.alive()).toBe(false);
  await until(() => !running(pid));
});

/** A call, and all that was told of it. */
async function call(limits = {}, found: CallHears["found"] = () => "", sdp = "offer", before = "") {
  const { codex, thread } = await open(limits), told: any[] = [];
  const line = await codex.call(thread, { sdp, voice: "slowly", reads: "carefully", before }, { heard: (who, text) => told.push([who, text]), look: (on) => told.push(["look", on]), found, over: (why) => told.push(["over", why]) });
  return { codex, thread, told, line };
}

live("a call: each word once, typed ones not told, and hung up once", async () => {
  const { codex, thread, told, line } = await call({}, undefined, "offer", "早" + "晚".repeat(20_000));
  expect(line.sdp).toBe("answer to offer");
  const start = sent("thread/realtime/start")[0], text = start.initialItems[0].text;
  expect(start).toMatchObject({ threadId: thread, version: "v3", clientManagedHandoffs: true, transport: { type: "webrtc", sdp: "offer" } });
  expect(start.realtimeStartInstructions).toStartWith("carefully");
  expect(text).toMatch(/^slowly\n\n晚+$/);
  expect(Buffer.byteLength(text)).toBeLessThan(8192 * 4);
  await expect(codex.call(thread, { sdp: "x", voice: "", reads: "", before: "" }, {} as CallHears)).rejects.toThrow("open already");
  await line.type("talk");
  await until(() => told.length === 2);
  await line.stop();
  await line.stop();
  await Bun.sleep(30);
  expect(told).toEqual([["me", "你好"], ["noob", "嗯"], ["over", undefined]]);
  expect(sent("thread/realtime/stop")).toHaveLength(1);
  await expect(line.type("x")).rejects.toThrow("over");
  // The thread takes another call, and the end of the last one is not the end of this.
  expect((await codex.call(thread, { sdp: "again", voice: "", reads: "", before: "" }, { heard() {}, look() {}, found: () => "", over: () => told.push("again over") })).sdp).toBe("answer to again");
  expect(told).toHaveLength(3);
});

live("the voice hands off a look at the code: what is found is said, after another question on the same thread", async () => {
  let ask: (answer: string) => Promise<string>;
  const { codex, thread, told, line } = await call({}, (answer) => ask(answer));
  ask = async (answer) => `${answer}, ${await codex.ask(thread, "which")}`;
  await line.type("look");
  await until(() => told.length === 5);
  expect(told).toEqual([["look", true], ["look", false], ["look", true], ["look", false], ["noob", "two files, you said which"]]);
  await line.type("look in vain");
  await until(() => sent("thread/realtime/appendText").some((p) => p.role === "developer"));
  expect(sent("thread/realtime/appendSpeech")).toHaveLength(1);
  // the look went well, but what it led to did not
  ask = async () => { throw new Error("usage limit"); };
  await line.type("look");
  await until(() => sent("thread/realtime/appendText").filter((p) => p.role === "developer").length === 2);
  // A look that nobody waits for any more is stopped.
  await line.type("look for ever");
  await until(() => told.length === 10);
  await line.stop();
  await until(() => sent("turn/interrupt").length);
  expect(told.slice(9)).toEqual([["look", true], ["look", false], ["over", undefined]]);
});

live("a call is over once, whoever ends it", async () => {
  for (const [word, limits, why] of [["gone", {}, undefined], ["break", {}, "it broke"], ["die", {}, "Codex ended (3)"], ["", { quiet: 60 }, undefined], ["", { call: 60 }, undefined]] as const) {
    const { codex, told, line } = await call(limits);
    if (word) await line.type(word).catch(() => {});
    await until(() => told.length);
    await line.stop();
    codex.close();
    await Bun.sleep(20);
    expect([word, told]).toEqual([word, [["over", why]]]);
  }
  const { codex, told } = await call();
  codex.close();
  expect(told).toEqual([["over", undefined]]);
  // Codex answers the offer, and gives the line up when nobody comes.
  const lost = await call({}, undefined, "nobody");
  await until(() => lost.told.length);
  expect(lost.told).toEqual([["over", L("The line did not connect", "没接通")]]);
});

live("a call that never opened throws, and is not over as well", async () => {
  for (const [sdp, why] of [["refused", "no calls today"], ["wrong", "401 Unauthorized"], ["nothing", L("The line did not connect", "没接通")]] as const) {
    await expect(call({ connect: 200 }, undefined, sdp)).rejects.toThrow(why);
    await until(() => sent("thread/realtime/stop").length);
    codex!.close();
    rmSync(LOG, { force: true });
  }
});

test("only a ChatGPT login can open a call", () => {
  const auth = (x: unknown) => { writeFileSync(join(HOME, "auth.json"), JSON.stringify(x)); return canCall(account); };
  expect(auth({ auth_mode: "chatgpt", tokens: { access_token: "x" } })).toBe(true);
  expect(auth({ OPENAI_API_KEY: null, tokens: { access_token: "x" } })).toBe(true);
  expect(auth({ auth_mode: "apikey", OPENAI_API_KEY: "x" })).toBe(false);
  expect(auth({ auth_mode: "chatgpt", tokens: null })).toBe(false);
  auth({ auth_mode: "chatgpt", tokens: { access_token: "x" } });
  expect(canCall({ ...account, cli: "claude" })).toBe(false);
  expect(canCall({ ...account, auth: "api" })).toBe(false);
  writeFileSync(join(HOME, "config.toml"), 'model_provider = "gate"\n[model_providers.gate]\nbase_url = "https://gate.example/v1"\n');
  expect(canCall(account)).toBe(false);
  rmSync(join(HOME, "config.toml"));
  rmSync(join(HOME, "auth.json"));
  expect(canCall(account)).toBe(false);
});
