// The shared tool layer (cloud/src/tools.ts) over the local data repo, and the chat brain's loop with a scripted model.
import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { type Model, addFollowUp, chatRecords, context, createChatModel, dataActs, localStamp, localStore, reopenTask, replyWhileRunning, parseTurn, think, warmLines } from "../src/brain";
import { type Cfg, DATA, HOME_DIR, readDoc } from "../src/core";
import { ChatSessions } from "../src/chat-sessions";
import { claudeDisallowed } from "../src/gates";
import { runTool, taskInfo, toolsFor, TOOLS, type WriteOp, listRoutines } from "../cloud/src/tools";

const put = (p: string, s: string) => { mkdirSync(dirname(join(DATA, p)), { recursive: true }); writeFileSync(join(DATA, p), s); };
put("tasks/active/T-0184.md", "---\nid: T-0184\ntitle: noob: MCP server\nagent: lead\nclaimed_by: h1\nrepo: huacnlee/noop\n---\nBuild it.\n");
put("tasks/inbox/T-0190.md", "---\nid: T-0190\ntitle: Review nsh#812\nagent: reviewer\npriority: normal\n---\nReview.\n");
put("tasks/done/T-0100.md", "---\nid: T-0100\ntitle: Fix typo\nagent: lead\n---\ndone\n");
put("decisions/open/D-0099.md", "---\nid: D-0099\nquestion: 合并吗？\nrecommendation: A\noptions: A: 合并 | B: 等\n---\n## Context\nctx\n");
put("agents/reviewer/memory.md", "- screenshots go in the PR body\n");
put("memory/taste.md", "# Taste\n- Restrained radii; no big pills.\n- Dark mode must be balanced.\n");
put("journal/2026-11-03.md", "- 10:00 [pc] ▶️ T-0184 started\n- 10:05 [pc] ✅ T-0100 done: fixed typo\n");
put("config.toml", `[fleet]\nprimary = "pc"\n\n[[routine]]\nname = "pr-review"\nevery = "30m"\nagent = "reviewer"\nprompt = """Review open PRs.\nMore."""\n\n[[routine]]\nname = "off"\nevery = "1d"\nagent = "lead"\nenabled = false\nprompt = "x"\n`);

function store() {
  const did: WriteOp[] = [];
  const rec = async (op: any) => { did.push(op); return { ok: true }; };
  const st = localStore({
    status: () => ({ hosts: [{ host: "h1", online: true }], decisions: [{ id: "D-0099" }], tasks: { active: 1 } }),
    feed: () => [{ id: "e1", ts: "2026-11-03T10:00:00Z", from: "lead", kind: "notice", text: "T-0184 tests pass" }],
    acts: { ...dataActs("pc", { pull: async () => true, push: async () => true }), create_task: rec, amend_task: rec, cancel_task: rec, answer_decision: rec },
  });
  return { st, did };
}

test("tool list: one list, MCP and brain views differ only by transport-bound tools", () => {
  const mcp = toolsFor("mcp").map((t) => t.name), brain = toolsFor("brain").map((t) => t.name);
  expect(mcp).toContain("wait_for_events");
  expect(brain).not.toContain("wait_for_events");
  expect(brain).not.toContain("send_message"); // the brain *is* the channel
  expect(new Set(TOOLS.map((t) => t.name)).size).toBe(TOOLS.length);
  for (const t of TOOLS) expect(t.annotations.readOnlyHint).toBe(!t.write);
  expect(TOOLS.find((t) => t.name === "cancel_task")!.annotations.destructiveHint).toBe(true);
  for (const banned of ["merge", "release", "deploy", "settings"]) expect(TOOLS.some((t) => t.name.includes(banned))).toBe(false);
});

test("the days of the journal are found behind thousands of other files", async () => {
  const root = mkdtempSync(join(tmpdir(), "brain-journal-"));
  mkdirSync(join(root, "journal"));
  for (let i = 0; i < 2001; i++) writeFileSync(join(root, "journal", `T-${10_000 + i}.md`), "");
  writeFileSync(join(root, "journal", "2026-11-03.md"), "- 10:05 [pc] ✅ T-0100 done\n");
  const r = await runTool(localStore({ acts: {}, status: () => ({}), feed: () => [], root }), "search_journal", { query: "t-0100" });
  rmSync(root, { recursive: true, force: true });
  expect(r.ok && r.data.lines).toEqual([{ day: "2026-11-03", line: "- 10:05 [pc] ✅ T-0100 done" }]);
});

test("read tools over the local data repo", async () => {
  const { st } = store();
  const r = async (n: string, a: any = {}) => { const x = await runTool(st, n, a); if (!x.ok) throw new Error(x.error); return x.data; };
  const ids = (await r("list_tasks")).tasks.map((t: any) => t.id); // (other test files share this data dir)
  expect(ids).toEqual(expect.arrayContaining(["T-0184", "T-0190"]));
  expect(ids).not.toContain("T-0100");
  expect((await r("get_task", { id: "T-0184" })).events.map((e: any) => e.text)).toEqual(["T-0184 tests pass"]);
  expect((await r("list_routines")).routines).toEqual([{ name: "pr-review", every: "30m", at: undefined, enabled: true, about: "Review open PRs." },
    { name: "off", every: "1d", at: undefined, enabled: false, about: "x" }]);
  expect((await r("read_memory")).files.map((f: any) => f.file)).toEqual(expect.arrayContaining(["agents/reviewer/memory.md", "memory/taste.md"]));
  expect((await r("read_memory", { query: "dark" })).files).toEqual([expect.objectContaining({ file: "memory/taste.md", matches: ["- Dark mode must be balanced."] })]);
  expect((await r("read_memory", { file: "memory/taste.md" })).text).toContain("Restrained radii");
  expect((await runTool(st, "read_memory", { file: "config.local.toml" })).ok).toBe(false); // not memory
  expect((await runTool(st, "read_memory", { file: "../x.md" })).ok).toBe(false);
  expect((await r("search_journal", { query: "t-0100 done" })).lines).toEqual([{ day: "2026-11-03", line: "- 10:05 [pc] ✅ T-0100 done: fixed typo" }]);
  expect((await r("search", { query: "合并" })).results.map((x: any) => x.id)).toEqual(["D-0099"]);
});

test("writes are validated once, then performed by the store's acts", async () => {
  const { st, did } = store();
  const bad = async (n: string, a: any) => { const x = await runTool(st, n, a); expect(x.ok).toBe(false); return (x as any).error as string; };
  expect(await bad("amend_task", { id: "T-0999", text: "more" })).toContain("cannot be continued");
  expect((await runTool(st, "amend_task", { id: "T-0100", text: "more" })).ok).toBe(true); // finished: it reopens
  did.length = 0;
  expect(await bad("remember", { text: "x", file: "policies/autonomy.md" })).toContain("memory/");
  expect(await bad("set_priority", { id: "T-0190", priority: "asap" })).toContain("priority");
  expect(await bad("answer_decision", { id: "D-0777", answer: "A" })).toContain("not found");
  await runTool(st, "create_task", { title: "Add dark mode", details: "balanced", agent: "reviewer", follows: "T-0100" });
  await runTool(st, "amend_task", { id: "T-0184", text: "also add tests" });
  await runTool(st, "cancel_task", { id: "T-0190" });
  expect(did).toEqual([{ tool: "create_task", title: "Add dark mode", details: "balanced", repo: undefined, follows: "T-0100" },
    { tool: "amend_task", id: "T-0184", text: "also add tests" }, { tool: "cancel_task", id: "T-0190" }]);
  // metadata and memory writes happen right here
  expect((await runTool(st, "set_priority", { id: "T-0190", priority: "urgent" })).ok).toBe(true);
  expect(readFileSync(join(DATA, "tasks/inbox/T-0190.md"), "utf8")).toContain("priority: urgent");
  expect((await runTool(st, "remember", { text: "Scrollbars keep the system size.", file: "memory/taste.md" })).ok).toBe(true);
  expect(((await runTool(st, "remember", { text: "Scrollbars keep the system size.", file: "memory/taste.md" })) as any).data.note).toBe("already there");
  expect(readFileSync(join(DATA, "memory/taste.md"), "utf8")).toMatch(/- Scrollbars keep the system size\. _\(owner, \d{4}-\d\d-\d\d, via chat\)_\n$/);
});

test("edit_memory corrects or deletes exactly one entry", async () => {
  const { st } = store();
  const f = join(DATA, "memory/principles.md");
  writeFileSync(f, "# Principles\n- Keep it short.\n- Hide the offline notice\n  until retries fail.\n- Keep tests fast.\n");
  const bad = async (a: any) => { const x = await runTool(st, "edit_memory", a); expect(x.ok).toBe(false); return (x as any).error as string; };
  expect(await bad({ file: "policies/autonomy.md", match: "x" })).toContain("read_memory");
  expect(await bad({ file: "memory/nope.md", match: "x" })).toContain("not found");
  expect(await bad({ file: "memory/principles.md", match: "offline banner" })).toContain("no line");
  expect(await bad({ file: "memory/principles.md", match: "Keep" })).toContain("2 lines");
  expect(await bad({ file: "memory/principles.md", match: " " })).toContain("match required");
  const del = await runTool(st, "edit_memory", { file: "memory/principles.md", match: "offline notice" }) as any;
  expect(del.data.deleted).toBe("- Hide the offline notice\n  until retries fail.");
  expect(readFileSync(f, "utf8")).toBe("# Principles\n- Keep it short.\n- Keep tests fast.\n");
  expect((await runTool(st, "edit_memory", { file: "memory/principles.md", match: "tests fast", text: "- Keep tests under a minute." })).ok).toBe(true);
  expect(readFileSync(f, "utf8")).toBe("# Principles\n- Keep it short.\n- Keep tests under a minute.\n");
});

/** A model that plays back scripted turns and records what it was sent. */
function scripted(turns: string[]): Model & { seen: string[] } {
  const seen: string[] = [];
  const create = async () => ({ send: async (t: string) => { seen.push(t); return turns.shift() ?? "{}"; }, close() {} });
  return { seen, open: async (_, __, turn) => turn ? turn.open("script", create) : create() };
}

test("task follow-ups keep the ask-only rule and send only new records or changed task data", async () => {
  const { st, did } = store(), pool = new ChatSessions();
  const saved = st.read, fakeTask = "tasks/done/T-0100.md";
  let body = "Initial task details";
  st.read = (path) => path === fakeTask ? { ...saved(path)!, text: body } : saved(path);
  const model = scripted(['{"reply":"ok"}', '{"reply":"ok"}',
    '{"calls":[{"tool":"cancel_task","args":{"id":"T-0184"}}]}', '{"reply":"unchanged"}', '{"reply":"ok"}']);
  const events: { id: string; re?: string; line: string }[] = [];
  const send = async (text: string) => {
    const session = pool.turn("task:T-0100", "ask", { events, message: text });
    const out = await think({ text, chat: events.map(e => e.line), session, mode: "ask", replyTo: "T-0100" }, st, model, () => {});
    events.push({ id: text, line: text }, { id: "r-" + text, re: text, line: "reply to " + text });
    return out;
  };
  try {
    await send("first-question");
    events.push({ id: "project", line: "new run reported" });
    await send("second-question");
    expect(model.seen[0]).toContain("Initial task details");
    expect(model.seen[1]).not.toContain("Initial task details");
    expect(model.seen[1]).not.toContain("first-question");
    expect(model.seen[1]).toContain("new run reported");
    expect(model.seen[1]).toContain("no write tools");
    body = "New task evidence";
    const attempted = await send("change-request");
    expect(model.seen[2]).toContain(body);
    expect(model.seen[2]).not.toContain("new run reported");
    expect(attempted.calls[0].ok).toBe(false);
    expect(did).toEqual([]);
    // Even a rejected write ends reuse. Another question gets the full record.
    expect((await send("another-question")).continuity).toBe("fresh");
    expect(model.seen[4]).toContain(body);
  } finally { pool.clear(); }
});

test("brain: reads, then answers; writes run after the reply is posted", async () => {
  const { st, did } = store();
  const model = scripted([
    '{"calls":[{"tool":"get_task","args":{"id":"T-0184"}}],"reply":""}',
    'Sure:\n```json\n{"calls":[{"tool":"amend_task","args":{"id":"T-0184","text":"顺便加上测试"}}],"reply":"T-0184 测试已经过了，我把「加测试」补给它了。"}\n```',
  ]);
  const posted: [string, string | undefined][] = [];
  const out = await think({ text: "T-0184 怎么样了？顺便加上测试", chat: ["lead: T-0184 started"] }, st, model, (r, ref) => { posted.push([r, ref]); expect(did).toEqual([]); });
  expect(posted).toEqual([["T-0184 测试已经过了，我把「加测试」补给它了。", "T-0184"]]);
  expect(out.calls.map((c) => [c.tool, c.ok])).toEqual([["get_task", true], ["amend_task", true]]);
  expect(model.seen[1]).toContain("T-0184 tests pass"); // the tool result went back to the model
  expect(did).toEqual([{ tool: "amend_task", id: "T-0184", text: "顺便加上测试" }]);
  expect(out.rounds).toBe(2);
});

test("independent reads overlap within a limit, stay in order, and never run a pending write", async () => {
  const { st, did } = store();
  let busy = 0, peak = 0;
  st.github = async (_repo, number) => {
    peak = Math.max(peak, ++busy);
    try {
      // Yield long enough for the other calls to start. The first lookup finishes behind the second.
      if (number === 1) await Bun.sleep(5);
      else await Promise.resolve();
      if (number === 2) throw new Error("unavailable");
      return { number };
    } finally { busy--; }
  };
  const calls = [1, 2, 3, 4].map((n) => ({ tool: "github_status", args: { ref: `acme/repo#${n}` } }));
  const m = scripted([JSON.stringify({ calls: [...calls, { tool: "amend_task", args: { id: "T-0184", text: "edit" } }] }), '{"reply":"done"}']);
  const out = await think({ text: "check" }, st, m, () => {});
  expect(peak).toBe(3);
  expect(out.calls.map((c) => c.args.ref)).toEqual(calls.map((c) => c.args.ref));
  expect(out.calls.map((c) => c.ok)).toEqual([true, false, true, true]);
  expect(m.seen[1]).toMatch(/repo#1.*\n.*repo#2.*unavailable.*\n.*repo#3.*\n.*repo#4/);
  expect(did).toEqual([]);
});

test("live progress counts distinct task reads, excludes failed results and never names a target", async () => {
  const { st } = store(), progress: unknown[] = [];
  const calls = ["T-0184", "T-0184", "T-0190", "T-0999"].map(id => ({ tool: "get_task", args: { id } }));
  const model = scripted([
    JSON.stringify({ calls }),
    JSON.stringify({ calls: [calls[0], { tool: "get_status", args: {} }] }),
    '{"reply":"done"}',
  ]);
  await think({ text: "check", onStage: (stage, round, _, lookup) => {
    if (lookup) progress.push({ stage, round, ...lookup });
  } }, st, model, () => {});
  expect(progress).toEqual([
    { stage: "tools", round: 1, lookup: "tasks", count: 3 },
    { stage: "model", round: 2, lookup: "tasks", count: 2 },
    { stage: "tools", round: 2, lookup: "records" },
    { stage: "model", round: 3, lookup: "records" },
  ]);
});

test("a message to a running task is answered from its heartbeat; only a question the answer settles stays off the task", async () => {
  const st = { ...store().st, status: () => ({ active: [{ id: "T-0184", activity: { at: new Date().toISOString(), step: "box · exec", steps: 9, said: "两个 PR 已通过测试，正在核对第三个。" } }] }) } as ReturnType<typeof store>["st"];
  const ask = (turn: string, text = "现在在做什么") => { const model = scripted([turn]); return replyWhileRunning(st, model, { id: "T-0184", text }).then((r) => ({ ...r, seen: model.seen[0]! })); };
  const said = await ask('{"reply":"两个 PR 测完了，在核对第三个。","question":true}');
  expect(said).toMatchObject({ reply: "两个 PR 测完了，在核对第三个。", question: true });
  expect(said.seen).toContain("正在核对第三个"); // the agent's own words, not only the tool's name
  expect((await ask('{"reply":"记下了，跑完再改。","question":false}', "顺便改下文档")).question).toBe(false);
  // whatever goes wrong, the message is kept as work and the owner still hears something
  for (const bad of ["", "no idea", '{"question":true}', '{"reply":"","question":false}']) expect(await ask(bad)).toMatchObject({ reply: expect.stringMatching(/./), question: false });
  expect(await ask('{"reply":"","question":true}', "好的")).toMatchObject({ reply: "", question: true });
  expect((await ask('{"reply":"x","question":true}', "看这张图\n\nAttached images from the owner (absolute paths …):\n- /a.png")).question).toBe(false);
  const never: Model = { open: async () => ({ send: () => new Promise(() => {}), close() {} }) };
  expect(await replyWhileRunning(st, never, { id: "T-0184", text: "在吗" }, 20)).toMatchObject({ reply: expect.stringMatching(/./), question: false });
  const late = Promise.withResolvers<Awaited<ReturnType<Model["open"]>>>();
  const actions: string[] = [];
  await replyWhileRunning(st, { open: () => late.promise }, { id: "T-0184", text: "在吗" }, 5);
  late.resolve({ send: async () => { actions.push("send"); return ""; }, close: () => actions.push("close") });
  await Promise.resolve();
  expect(actions).toEqual(["close"]);
});

test.skipIf(process.platform === "win32")("brain: Codex answers after Claude and Agy cool down", async () => {
  mkdirSync(HOME_DIR, { recursive: true });
  const bin = mkdtempSync(join(HOME_DIR, "chat-bin-"));
  const state = join(HOME_DIR, "accounts", "state.json");
  const previousState = existsSync(state) ? readFileSync(state) : undefined;
  const config = join(DATA, "config.local.toml");
  const previousConfig = existsSync(config) ? readFileSync(config) : undefined;
  const previousPath = process.env.PATH;
  try {
    writeFileSync(config, '[clis.codex]\nservice_tier = "default"\nreasoning_effort = "medium"\n');
    const cooldown = { cooldown_until: new Date(Date.now() + 3_600_000).toISOString() };
    mkdirSync(dirname(state), { recursive: true });
    writeFileSync(state, JSON.stringify({ seq: 0, accounts: { "claude-default": cooldown, "claude-api": cooldown, "agy-default": cooldown, "agy-api": cooldown } }));
    writeFileSync(join(bin, "codex"), `#!${process.execPath}
const prompt = await Bun.stdin.text();
if (!process.argv.includes("gpt-6-luna")) throw new Error("wrong chat model");
if (!process.argv.includes("service_tier=default") || !process.argv.includes('model_reasoning_effort="medium"')) throw new Error("missing Codex overrides");
const request = { calls: [{ tool: "get_task", args: { id: "T-0184" } }], reply: "" };
const turn = prompt.includes("Tool results:")
  ? { calls: [], reply: prompt.includes(JSON.stringify(request)) && prompt.includes("Build it.") ? "Codex found the task." : "Missing chat context." }
  : request;
console.log(JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: JSON.stringify(turn) } }));
`, { mode: 0o700 });
    process.env.PATH = `${bin}:${previousPath ?? ""}`;
    const { st, did } = store();
    const { model } = createChatModel({}, () => true);
    const posted: string[] = [];
    const out = await think({ text: "T-0184 怎么样了？" }, st, model, (reply) => posted.push(reply));
    expect(posted).toEqual(["Codex found the task."]);
    expect(out.calls.map(({ tool, ok }) => ({ tool, ok }))).toEqual([{ tool: "get_task", ok: true }]);
    expect(did).toEqual([]);
  } finally {
    if (previousPath === undefined) delete process.env.PATH;
    else process.env.PATH = previousPath;
    if (previousState) writeFileSync(state, previousState);
    else rmSync(state, { force: true });
    if (previousConfig) writeFileSync(config, previousConfig);
    else rmSync(config, { force: true });
    rmSync(bin, { recursive: true, force: true });
  }
});

test("brain: nothing to say → nothing posted; invalid writes go back to the model", async () => {
  const { st, did } = store();
  const posted: string[] = [];
  await think({ text: "好的" }, st, scripted(['{"calls":[],"reply":""}']), (r) => posted.push(r));
  expect(posted).toEqual([]);
  const m = scripted(['{"calls":[{"tool":"amend_task","args":{"id":"T-0999","text":"再改改"}}],"reply":"好"}',
    '{"calls":[{"tool":"create_task","args":{"title":"Redo typo fix","follows":"T-0100"}}],"reply":"T-0100 已经结束了，我开了一个新任务接着改。"}']);
  const out = await think({ text: "T-0100 再改改" }, st, m, (r) => posted.push(r));
  expect(m.seen[1]).toContain("cannot be continued");
  expect(posted).toEqual(["T-0100 已经结束了，我开了一个新任务接着改。"]);
  expect(did.map((d) => d.tool)).toEqual(["create_task"]);
  expect(out.calls.map((c) => [c.tool, c.ok])).toEqual([["amend_task", false], ["create_task", true]]);
});

test("brain: a request for work an open task already covers goes to that task, not a second one", async () => {
  put("tasks/waiting/T-0300.md", "---\nid: T-0300\ntitle: gpui-fast: weekly upstream sync PR (Monday)\nagent: rust-maintainer\n---\nSync.\n");
  try {
    const { st, did } = store();
    const posted: string[] = [];
    const m = scripted(['{"calls":[{"tool":"create_task","args":{"title":"发布 gpui-fast 新版本","repo":"longbridge/gpui-fast"}}],"reply":"好"}',
      '{"calls":[{"tool":"amend_task","args":{"id":"T-0300","text":"现在发布 gpui-fast 新版本"}}],"reply":"已交给 T-0300。"}']);
    const out = await think({ text: "现在发布 gpui-fast 新版本" }, st, m, (r) => posted.push(r));
    expect(m.seen[1]).toContain("possible duplicate: open T-0300");
    expect(did).toEqual([{ tool: "amend_task", id: "T-0300", text: "现在发布 gpui-fast 新版本" }]);
    expect(out.calls.map((c) => [c.tool, c.ok])).toEqual([["create_task", false], ["amend_task", true]]);
    // clearly separate work on the same project still gets its own task
    const n = scripted(['{"calls":[{"tool":"create_task","args":{"title":"gpui-fast: profile scrolling","new_work":true}}],"reply":"好"}']);
    await think({ text: "另外分析 gpui-fast 滚动性能" }, st, n, () => {});
    expect(did.at(-1)).toMatchObject({ tool: "create_task", title: "gpui-fast: profile scrolling", new_work: true });
    // unrelated work is not held up
    const k = scripted(['{"calls":[{"tool":"create_task","args":{"title":"Fix omamail sidebar"}}],"reply":"好"}']);
    await think({ text: "修 omamail 侧栏" }, st, k, () => {});
    expect(did.at(-1)).toMatchObject({ tool: "create_task", title: "Fix omamail sidebar" });
  } finally { rmSync(join(DATA, "tasks/waiting/T-0300.md")); }
});

test("brain: a lookup that never ends still answers on the last round", async () => {
  const { st } = store();
  const look = '{"calls":[{"tool":"get_task","args":{"id":"T-0184"}}],"reply":""}';
  const m = scripted([look, look, look, '{"calls":[{"tool":"get_task","args":{"id":"T-0184"}}],"reply":"T-0184 还在跑。"}']);
  const posted: string[] = [];
  const out = await think({ text: "T-0184 卡在哪了" }, st, m, (r) => posted.push(r));
  expect(m.seen[3]).toContain("Last turn");
  expect(posted).toEqual(["T-0184 还在跑。"]);
  expect(out.rounds).toBe(4);
});

test("context: open work, decisions, relevant memory, channel and reply target", () => {
  const { st } = store();
  const c = context(st, { text: "dark mode 不平衡", replyTo: "T-0184", answered: "D-0099", chat: ["owner: hi"] });
  for (const s of ["T-0184 [active on h1] noob: MCP server", "D-0099: 合并吗？", "memory/taste.md: - Dark mode must be balanced.", "owner: hi",
    "reply to the team's message about T-0184", "answered D-0099"]) expect(c).toContain(s);
  expect(parseTurn('noise {"reply":"hi"} noise')).toEqual({ calls: [], reply: "hi" });
  expect(parseTurn("Two reasons:\n- a\n- b")).toEqual({ calls: [], reply: "Two reasons:\n- a\n- b" }); // the answer without its object
  expect(parseTurn('{"calls":[],"reply":"First.\n\nThen \\"second\\"."}')).toEqual({ calls: [], reply: 'First.\n\nThen "second".' }); // real line breaks in it
  for (const broken of ['{"calls":[', '```json\n{"reply":', "", ' "reply": x']) expect(parseTurn(broken)).toBeNull();
});

test("parseTurn: XML-wrapped or bare tool calls run cleanly and broken tool markup never leaks to chat", async () => {
  const xml = '<invoke_tool>\n[{"tool": "get_task", "args": {"id": "T-0184"}}, {"tool": "read_memory", "args": {"query": "dark"}}]\n</invoke_tool>';
  expect(parseTurn(xml)).toEqual({
    calls: [{ tool: "get_task", args: { id: "T-0184" } }, { tool: "read_memory", args: { query: "dark" } }],
    reply: "",
  });
  expect(parseTurn('<tool_call>{"tool":"get_task","args":{"id":"T-0184"}}</tool_call>\n<tool_call>{"tool":"read_memory","args":{"query":"dark"}}</tool_call>')).toEqual({
    calls: [{ tool: "get_task", args: { id: "T-0184" } }, { tool: "read_memory", args: { query: "dark" } }],
    reply: "",
  });
  expect(parseTurn('[{"tool":"get_task","args":{"id":"T-0184"}}]')).toEqual({
    calls: [{ tool: "get_task", args: { id: "T-0184" } }],
    reply: "",
  });
  expect(parseTurn('{"tool":"get_task","args":{"id":"T-0184"}}')).toEqual({
    calls: [{ tool: "get_task", args: { id: "T-0184" } }],
    reply: "",
  });
  // A normal JSON reply may still quote `<invoke_tool>` in prose.
  expect(parseTurn('{"calls":[],"reply":"Saw <invoke_tool> in the log."}')).toEqual({
    calls: [],
    reply: "Saw <invoke_tool> in the log.",
  });
  // Unparseable tool tags or partial tool JSON must force a retry, never be posted raw.
  for (const bad of [
    '<invoke_tool>[{"tool": "get_task"',
    '<function_calls><invoke name="get_task"><parameter name="id">T-0184</parameter></invoke></function_calls>',
    '<tool_call>{"name":"get_task","arguments":{"id":"T-0184"}}</tool_call>',
    '[{"tool":"get_task","args":{',
  ]) expect(parseTurn(bad)).toBeNull();

  // End-to-end: a backup model emitting `<invoke_tool>[...]</invoke_tool>` executes the reads and answers on round 2.
  const { st } = store();
  const posted: string[] = [];
  const m = scripted([xml, '{"calls":[],"reply":"查到了，T-0184 还在跑。"}']);
  const out = await think({ text: "T-0184 怎么样了" }, st, m, (r) => posted.push(r));
  expect(out.calls.map((c) => [c.tool, c.ok])).toEqual([["get_task", true], ["read_memory", true]]);
  expect(posted).toEqual(["查到了，T-0184 还在跑。"]);
  expect(m.seen[1]).toContain("Tool results:");
});

test("localStamp: the brain reads the machine's clock, never a bare UTC timestamp", () => {
  const at = new Date("2026-11-27T03:05:00Z");
  const s = localStamp(at);
  expect(s).toContain(at.toLocaleString("sv-SE"));
  expect(s).toMatch(/UTC[+-]\d{2}:\d{2}/);
  expect(s).not.toContain("T03:05");
});

test("context: a proposals card lists its items, so the owner's words can be turned into item numbers", () => {
  put("decisions/open/P-0007.md", "---\nid: P-0007\nkind: proposals\nquestion: 要做哪几项？\nitems: T-0001,T-0002\n---\n## 待确认\n1. acme-feed：fix late plays（lead）\n2. acme-docs：tidy thresholds（lead）\n");
  const c = context(store().st, { text: "P-0007 只做 feed 那项" });
  rmSync(join(DATA, "decisions/open/P-0007.md"));
  expect(c).toContain("P-0007: 要做哪几项？ — 1. acme-feed：fix late plays（lead） / 2. acme-docs：tidy thresholds（lead）");
});

test("a finished task reopens under its own id, with its runs as context", () => {
  put("tasks/done/T-0300.md", "---\nid: T-0300\ntitle: Ship it\nagent: lead\nfinished: 2026-11-01\nstatus: done\nclaimed_by: pc\n---\nAsked.\n\n## Run 2026-11-01 · pc · claude\n**done** — shipped\n");
  reopenTask(join(DATA, "tasks/done/T-0300.md"), "不行\n再改");
  expect(existsSync(join(DATA, "tasks/done/T-0300.md"))).toBe(false);
  const t = readFileSync(join(DATA, "tasks/inbox/T-0300.md"), "utf8");
  expect(t).toContain("**done** — shipped");
  expect(t).toContain("> 不行\n> 再改");
  expect(t).not.toMatch(/^(finished|status|claimed_by):/m);
});

test("the owner's words on a task never open its gates; a card's approval stays", () => {
  const gated = (f: string) => claudeDisallowed({} as Cfg, !!readDoc(join(DATA, f)).meta.gate_override);
  // waiting: woken to act on the message, every gate still closed, whatever the words say
  for (const [id, text] of [["T-0310", "What is the status? Do not merge anything."], ["T-0313", "merge it yourself"]]) {
    put(`tasks/waiting/${id}.md`, `---\nid: ${id}\ntitle: Ship\nagent: lead\nstatus: waiting\nclaimed_by: mac\nwake_at: 2026-11-09\n---\nAsked.\n`);
    addFollowUp(join(DATA, `tasks/waiting/${id}.md`), text, true);
    expect(existsSync(join(DATA, `tasks/waiting/${id}.md`))).toBe(false);
    const w = readDoc(join(DATA, `tasks/inbox/${id}.md`));
    expect(w.meta.gate_override).toBeUndefined();
    expect(w.meta.claimed_by).toBeUndefined();
    expect(w.body).toContain(`> ${text}\n\nWoken from waiting`);
    expect(gated(`tasks/inbox/${id}.md`)).toEqual(expect.arrayContaining(["Bash(gh pr merge:*)", "Bash(gh repo delete:*)", "Bash(gh secret:*)"]));
  }
  // queued: the message is added in place; an approval the owner gave on a card is kept
  put("tasks/inbox/T-0311.md", "---\nid: T-0311\ntitle: x\nagent: lead\ngate_override: D-0399\n---\nAsked.\n");
  addFollowUp(join(DATA, "tasks/inbox/T-0311.md"), "also this", false);
  expect(readDoc(join(DATA, "tasks/inbox/T-0311.md")).meta.gate_override).toBe("D-0399");
  put("tasks/inbox/T-0314.md", "---\nid: T-0314\ntitle: x\nagent: lead\n---\nAsked.\n");
  addFollowUp(join(DATA, "tasks/inbox/T-0314.md"), "What is the status? Do not merge anything.", false);
  expect(gated("tasks/inbox/T-0314.md")).toContain("Bash(gh pr merge:*)");
  // finished: reopened with every gate closed
  put("tasks/done/T-0312.md", "---\nid: T-0312\ntitle: x\nagent: lead\nstatus: done\n---\nAsked.\n");
  reopenTask(join(DATA, "tasks/done/T-0312.md"), "What is the status? Do not merge anything.");
  expect(gated("tasks/inbox/T-0312.md")).toContain("Bash(gh pr merge:*)");
});

test("a task's detail names the cards it asked", () => {
  put("decisions/closed/D-0301.md", "---\nid: D-0301\ntask: T-0302\nquestion: 合并吗？\n---\n");
  put("decisions/closed/D-0303.md", "---\nid: D-0303\ntask: T-0100\nquestion: 别的\n---\n");
  put("tasks/done/T-0302.md", "---\nid: T-0302\ntitle: x\nagent: lead\n---\nAsked.\n");
  expect(taskInfo(store().st, "T-0302")?.decisions).toEqual(["D-0301"]);
});

test("list_routines: a change made in settings wins over config.toml, as it does for the scheduler", () => {
  const files: Record<string, string> = {
    "config.toml": `[[routine]]\nname = "macos-check"\nevery = "1d"\nagent = "lead"\nprompt = "x"\n\n[[routine]]\nname = "nightly"\nevery = "1d"\nagent = "lead"\nenabled = false\nprompt = "y"\n`,
    "settings.json": JSON.stringify({ routines: { "macos-check": { enabled: false }, nightly: { enabled: true, every: "2h", desc: "Nightly tidy" }, mine: { every: "1w", prompt: "Made in the app\nmore" }, gone: { every: "1d", prompt: "z", removed: true }, reset: null } }),
  };
  const rows = listRoutines({ read: (p: string) => (files[p] === undefined ? undefined : { text: files[p] }) } as any);
  expect(rows.map((r) => [r.name, r.enabled, r.every])).toEqual([["macos-check", false, "1d"], ["nightly", true, "2h"], ["mine", true, "1w"]]);
  expect(rows.map((r) => r.about)).toEqual(["x", "Nightly tidy", "Made in the app"]); // called what the owner calls it
});

test("a reply on an answered card tells the brain it is new work, not a second answer (T-12417)", () => {
  put("decisions/closed/D-0165.md", "---\nid: D-0165\ntask: T-0405\nquestion: NSH #3822 怎么处理？\nanswer: B\n---\n## Context\nctx\n");
  const c = context(store().st, { text: "我仍不能接受，快捷键应该始终保持英文", replyTo: "D-0165" });
  expect(c).toContain("reply to decision card D-0165 (task T-0405");
  expect(c).toContain("already answered (B). It is not a new answer to that card");
  expect(c).toContain("amend_task T-0405");
  expect(c).toContain("Never leave it without a task or a reply.");
  rmSync(join(DATA, "decisions/closed/D-0165.md"));
});

test("only a bare acknowledgement may end without a reply or a task", async () => {
  const { isAck } = await import("../src/brain");
  for (const t of ["ok", "好的", "谢谢！", "收到", "👍", "  "]) expect(isAck(t)).toBe(true);
  for (const t of ["不行", "我仍不能接受，快捷键应该始终保持英文", "D-0165 换成 A", "ok 但是标题要改"]) expect(isAck(t)).toBe(false);
});

test("github_status: brain-only tool reads a PR's live state through the store", async () => {
  const { parseGithubRef } = await import("../cloud/src/tools");
  expect(parseGithubRef("https://github.com/longbridge/nsh/pull/4134")).toEqual({ repo: "longbridge/nsh", number: 4134 });
  expect(parseGithubRef("longbridge/nsh#12")).toEqual({ repo: "longbridge/nsh", number: 12 });
  expect(parseGithubRef("#7", "o/r")).toEqual({ repo: "o/r", number: 7 });
  expect(parseGithubRef("#7")).toBeNull();
  expect(toolsFor("brain").some((t) => t.name === "github_status")).toBe(true);
  expect(toolsFor("mcp").some((t) => t.name === "github_status")).toBe(false);
  const asked: string[] = [];
  const st = localStore({ acts: {}, status: () => ({}), feed: () => [], github: async (repo, n) => { asked.push(`${repo}#${n}`); return { state: "OPEN", review_decision: "CHANGES_REQUESTED" }; } });
  const r = await runTool(st, "github_status", { ref: "https://github.com/longbridge/nsh/pull/4134" });
  expect(r).toEqual({ ok: true, data: { state: "OPEN", review_decision: "CHANGES_REQUESTED" } });
  expect(asked).toEqual(["longbridge/nsh#4134"]);
  expect((await runTool(localStore({ acts: {}, status: () => ({}), feed: () => [] }), "github_status", { ref: "o/r#1" })).ok).toBe(false);
});

test("githubItem: trims gh pr view to a status summary, falls back to the issue", async () => {
  const { githubItem } = await import("../src/brain");
  const pr = await githubItem("o/r", 1, async (a) => a[0] === "pr" ? {
    title: "t", state: "OPEN", isDraft: false, reviewDecision: "CHANGES_REQUESTED", headRefOid: "03d6b73abc", author: { login: "x" },
    statusCheckRollup: [{ conclusion: "FAILURE" }, { status: "IN_PROGRESS" }, { conclusion: "SUCCESS" }], latestReviews: [], commits: [{ committedDate: "2026-12-07" }], comments: [],
  } : null);
  expect(pr).toMatchObject({ kind: "pr", state: "OPEN", head: "03d6b73", checks: { total: 3, failed: 1, pending: 1 }, last_commit_at: "2026-12-07" });
  const is = await githubItem("o/r", 2, async (a) => a[0] === "issue" ? { title: "i", state: "CLOSED", comments: [] } : null);
  expect(is).toMatchObject({ kind: "issue", state: "CLOSED" });
  await expect(githubItem("o/r", 3, async () => null)).rejects.toThrow();
});

test("system prompt: status questions look things up instead of narrating missing records", async () => {
  const { systemPrompt } = await import("../src/brain");
  const p = systemPrompt();
  expect(p).toContain("github_status");
  expect(p).toMatch(/Never talk about your own lookup/);
});

test("a running task's heartbeat activity reaches get_task and the chat context", async () => {
  const at = new Date(Date.now() - 3 * 60_000).toISOString();
  const st = localStore({
    status: () => ({ hosts: [{ host: "h1", online: true }], active: [{ id: "T-0184", activity: { at, step: "Bash · cargo test", steps: 26 } }] }),
    feed: () => [], acts: {},
  });
  const t = await runTool(st, "get_task", { id: "T-0184" });
  expect(t.ok && t.data.activity).toEqual({ at, step: "Bash · cargo test", steps: 26 });
  const q = await runTool(st, "get_task", { id: "T-0190" }); // queued: no activity
  expect(q.ok && q.data.activity).toBeUndefined();
  expect(context(st, { text: "T-0184 进度？" } as any)).toContain("T-0184 [active on h1] noob: MCP server — last activity 3 min ago (26 steps): Bash · cargo test");
  // Ideas starts from the same and looks things up by the same tools, but changes nothing
  const ideas = chatRecords(st), all = context(st, { text: "T-0184 进度？" } as any);
  for (const part of ideas.now()) if (/^[A-Z][a-z ]+:/.test(part)) expect(all).toContain(part);
  expect(ideas.now().join("\n")).toContain("T-0184 [active on h1]");
  expect(ideas.tools).toContain("- get_task:");
  expect(ideas.tools).not.toMatch(/\[w\]|create_task: |answer_decision: /);
  const found = await ideas.look([{ tool: "answer_decision", args: { id: "D-0001", answer: "yes" } }, { tool: "get_task", args: { id: "T-0184" } }]);
  expect(found).toMatch(/^get_task\(.*MCP server[\s\S]*answer_decision: ERROR no such tool$/);
});

test("chat checks live activity without rebuilding the dashboard or forwarding a previous run's heartbeat", async () => {
  const { chatStatus } = await import("../src/server");
  const { agentActivity } = await import("../src/core");
  const id = "T-Z8164", file = `tasks/active/${id}.md`;
  const at = new Date().toISOString();
  put(file, `---\nid: ${id}\ntitle: live\nclaimed_by: chat-test\nstarted: ${at}\n---\nOwner request`);
  try {
    agentActivity.set(id, { at: new Date(Date.now() - 60_000).toISOString(), steps: 1, said: "stale heartbeat for T-Z8164" });
    expect(chatStatus().active.find((t) => t.id === id)?.activity).toBeUndefined();
    agentActivity.set(id, { at, steps: 2, said: "compiling" });
    const st = localStore({ status: () => { throw new Error("dashboard"); }, chatStatus, feed: () => [], acts: {} });
    expect(context(st, { text: "progress" })).toContain("compiling");
    const model = scripted([JSON.stringify({ calls: [{ tool: "get_task", args: { id } }] }), '{"reply":"done"}']);
    await think({ text: "progress", mode: "ask", replyTo: id }, st, model, () => {});
    expect(model.seen[0]).toContain("compiling");
    expect(model.seen[1]).toContain("compiling");
    expect(model.seen.join("")).not.toContain("stale heartbeat for T-Z8164");
  } finally {
    agentActivity.delete(id);
    rmSync(join(DATA, file), { force: true });
  }
});

test("large read batches keep the request, newest results and fresh feed without passing every historical event", async () => {
  let feeds = 0, dashboards = 0, beats = 0;
  const root = mkdtempSync(join(tmpdir(), "chat-history-"));
  const ids = ["T-0001", "T-0002", "T-0003"];
  mkdirSync(join(root, "tasks", "active"), { recursive: true });
  mkdirSync(join(root, "tasks", "done"), { recursive: true });
  writeFileSync(join(root, "tasks", "done", "T-0010.md"),
    "---\nid: T-0010\ntitle: finished\n---\nFix it\n## Run 2026-11-01 · box · agy\n**done** — shipped build 99\n");
  for (const id of ids) writeFileSync(join(root, "tasks", "active", id + ".md"),
    `---\nid: ${id}\ntitle: long task\n---\nRequest for ${id}\n${"x".repeat(15_000)}\nResult for ${id}`);
  const st = localStore({
    root, acts: {},
    status: () => { dashboards++; return { hub: "full status" }; },
    chatStatus: () => ({ active: ids.map((id) => ({ id, activity: { said: `live ${id}` } })), hosts: [{ host: `host-${++beats}` }] }),
    feed: () => {
      feeds++;
      return Array.from({ length: 60 }, (_, i) => ({ ts: "now", ref: ids[i % 3], text: `Feed ${feeds}/${i} ${"y".repeat(800)}` }));
    },
  });
  const model = scripted([
    JSON.stringify({ calls: ids.map((id) => ({ tool: "get_task", args: { id } })) }),
    JSON.stringify({ calls: [{ tool: "get_feed" }, { tool: "get_status" }] }),
    '{"reply":"done"}',
  ]);
  try {
    const out = await think({ text: "progress" }, st, model, () => {}, true);
    expect([feeds, dashboards, beats]).toEqual([2, 1, 2]);
    expect(model.seen[0]).toContain("T-0010 finished — shipped build 99");
    expect(model.seen[1].length).toBeLessThan(25_000);
    for (const [i, id] of ids.entries()) {
      for (const what of ["Request for", "Result for", "live"]) expect(model.seen[1]).toContain(`${what} ${id}`);
      expect(model.seen[1]).toContain(`Feed 1/${57 + i}`);
      expect(out.calls[i].result.body).toContain("x".repeat(15_000));
    }
    expect(model.seen[2]).toContain("Feed 2/59");
    expect(model.seen[2]).toContain("full status");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("what a list needs of each file is read once, also across a restart", async () => {
  const root = mkdtempSync(join(tmpdir(), "lines-")), kept = join(root, "lines.json"), task = join(root, "tasks/done/T-0001.md");
  mkdirSync(dirname(task), { recursive: true });
  writeFileSync(task, "---\nid: T-0001\ntitle: One\nfinished: 2026-01-01T00:00:00Z\n---\nx\n");
  try {
    expect(await warmLines(root, kept)).toBe(1);
    expect(await warmLines(root, kept)).toBe(0);
    expect(JSON.parse(readFileSync(kept, "utf8")).lines).toEqual([[task, expect.objectContaining({
      line: expect.objectContaining({ id: "T-0001", title: "One" }),
      brief: { meta: { id: "T-0001", title: "One", finished: "2026-01-01T00:00:00Z" }, hosts: [], noChange: false },
    })]]);
    writeFileSync(task, "---\nid: T-0001\ntitle: One, renamed\n---\nx\n");
    writeFileSync(kept, "{"); // cut off by a crash
    expect(await warmLines(root, kept)).toBe(1);
    expect(localStore({ acts: {}, status: () => ({}), feed: () => [], root }).lines("tasks/").map((t) => t.title)).toEqual(["One, renamed"]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
