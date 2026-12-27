// What the owner says in the chat: only asked, handed over as work, or put to a model they picked. And the way there and back through the Worker.
import { expect, test } from "bun:test";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { chatChoices, localStore, type Model, parseTurn, pickedModel, routeWithoutModel, think } from "../src/brain";
import { type Cfg, P } from "../src/core";
import { handleOwnerMessage, pendingInbound, setOwnerTask, startServer } from "../src/server";
import { chatFields } from "../cloud/src/request";
import type { WriteOp } from "../cloud/src/tools";
import { localHub } from "./hub-local";

const scripted = (turns: unknown[]): Model & { seen: string[] } => {
  const seen: string[] = [];
  return { seen, open: async () => ({ send: async (t: string) => { seen.push(t); return JSON.stringify(turns.shift() ?? {}); }, close() {} }) };
};
const store = () => {
  const did: WriteOp[] = [], act = async (op: WriteOp) => { did.push(op); return { ok: true, id: "T-0900" }; };
  return { did, st: localStore({ status: () => ({ active: [] }), feed: () => [], acts: { create_task: act, amend_task: act, answer_decision: act } as any }) };
};
const put = (p: string, text: string) => { mkdirSync(dirname(P(p)), { recursive: true }); writeFileSync(P(p), text); };

test("words that only ask change nothing, whatever the model tries; the work it sees goes under the answer", async () => {
  put("tasks/done/T-0801.md", "---\nid: T-0801\ntitle: Slow homepage\n---\nWhy is it slow?\n\n## Run 1 · h1 · claude\n**done** — three images of 6 MB\n");
  try {
    const amend = { calls: [{ tool: "amend_task", args: { id: "T-0801", text: "fonts too" } }], reply: "I passed it on." };
    const { st, did } = store(), said: unknown[] = [], m = scripted([amend, { calls: [], reply: "You want the fonts done as well.", do: "Cut the fonts down, too" }]);
    await think({ text: "then do the fonts as well", replyTo: "T-0801", mode: "ask" }, st, m, (...x) => said.push(x));
    expect(m.seen[0]).toContain("three images of 6 MB"); // the whole task is in front of the model
    expect(m.seen[1]).toContain("only asks here");
    expect([said, did]).toEqual([[["You want the fonts done as well.", "T-0801", "Cut the fonts down, too"]], []]);
    // it insists to the last turn: the reply goes out, the change does not
    await think({ text: "then do the fonts as well", replyTo: "T-0801", mode: "ask" }, st, scripted([amend, amend, amend, amend]), () => {});
    expect(did).toEqual([]);
    expect(await routeWithoutModel(st, { text: "Make it blue", reply: "T-0801", why: "x", mode: "ask" })).toMatchObject({ ok: true, amended: false });
    expect(did).toEqual([]);
  } finally { rmSync(P("tasks/done/T-0801.md")); }
});

test("a line a model wrote never answers a card, not even once the owner pressed it", async () => {
  put("decisions/open/D-0801.md", "---\nid: D-0801\nquestion: Merge?\noptions: 'A: yes; B: no'\n---\nMerge?\n");
  const before = pendingInbound(), heard: unknown[] = [];
  setOwnerTask(async (text, o) => { heard.push([text, o.reply, o.mode]); });
  try {
    await handleOwnerMessage("D-0801 A", undefined, false, { mode: "do" });
    await handleOwnerMessage("A", "D-0801", false, { mode: "do" });
    expect(heard).toEqual([["D-0801 A", undefined, "do"], ["A", undefined, "do"]]);
    expect(pendingInbound()).toEqual(before);
    const { st, did } = store();
    await think({ text: "merge it", mode: "do" }, st, scripted([{ calls: [{ tool: "answer_decision", args: { id: "D-0801", answer: "A" } }], reply: "" }, { calls: [{ tool: "create_task", args: { title: "Merge it" } }], reply: "" }]), () => {});
    expect(did.map((x) => x.tool)).toEqual(["create_task"]);
    expect(parseTurn('{"reply":"x","do":"D-0801 A"}')).toEqual({ calls: [], reply: "x" });
    expect(parseTurn('{"reply":"x","do":" Cut the\\nfonts "}')?.do).toBe("Cut the fonts");
    expect(await routeWithoutModel(st, { text: "Why not cut the fonts?", why: "x", mode: "do" })).toMatchObject({ id: "T-0900" }); // pressed, so it is work, however it reads
  } finally { setOwnerTask(null as never); rmSync(P("decisions/open/D-0801.md")); }
});

test("an empty answer to more than an acknowledgement is asked for once more", async () => {
  const { st } = store(), said: string[] = [];
  await think({ text: "is that so" }, st, scripted([{ calls: [], reply: "" }, { calls: [], reply: "Yes." }]), (r) => said.push(r));
  expect(said).toEqual(["Yes."]);
});

test("the owner picks among the models this machine has; anything else means the usual one", () => {
  const all = chatChoices({} as Cfg, () => true);
  expect(all[0]).toEqual({ id: "claude:claude-haiku-5-5", name: "Haiku 5.5" });
  expect(all.slice(1).every((c) => (!!c.deep !== !!c.fast) && chatFields(undefined, c.id).model === c.id)).toBe(true);
  expect(all.slice(0, 4).map((c) => c.id)).toEqual(["claude:claude-haiku-5-5", "claude:claude-sonnet-5-6", "agy:gemini-4-carbon-low", "codex:gpt-6-luna"]);
  expect(all.find((c) => c.id === "agy:gemini-4-neon-high")?.deep).toBe(true);
  expect(all.find((c) => c.id === "codex:gpt-6-luna")?.fast).toBe(true);
  expect(chatChoices({} as Cfg, (c) => c === "claude").every((c) => c.id.startsWith("claude:"))).toBe(true);
  const paused = chatChoices({ claude_accounts: { default: { enabled: false }, api: { enabled: false } } } as Cfg, () => true);
  expect(paused[0].id).toBe("agy:gemini-4-carbon-low");
  expect(paused.some((choice) => choice.id.startsWith("claude:"))).toBe(false);
  // the usual one is not offered a second time as one that takes longer
  expect(chatChoices({ router: { cli: "claude", model: "claude-opus-5-6" } } as Cfg, () => true).map((c) => c.id).filter((id) => id.endsWith("opus-5-6")).length).toBe(1);
  for (const id of [undefined, "", all[0].id, "claude:claude-1"]) expect(pickedModel({} as Cfg, id)).toBeNull();
  for (const [mode, model] of [["run", "claude"], [1, {}], ["", "claude:x y"], [null, "bash:rm"]]) expect(chatFields(mode, model)).toEqual({});
});

test("how a message is to be answered, and what an answer offers, come through this server and the Worker", async () => {
  const got: unknown[] = [];
  const server = startServer({ server: { host: "127.0.0.1", port: 0, token: "test" } } as Cfg, async (text, o) => { got.push([text, o.mode, o.model]); })!;
  try {
    const r = await fetch(`http://127.0.0.1:${server.port}/api/messages`, { method: "POST", headers: { authorization: "Bearer test" }, body: JSON.stringify({ text: "why?", reply_to: "T-0001", thread: true, mode: "ask", model: "claude:claude-opus-5-6" }) });
    expect(await r.json() as unknown).toMatchObject({ mode: "ask", model: "claude:claude-opus-5-6", thread: true });
    expect(got).toEqual([["why?", "ask", "claude:claude-opus-5-6"]]);
  } finally { server.stop(true); }

  const h = await localHub();
  const ev = (await h.owner("/api/messages", { body: { text: "why?", mode: "ask", model: "claude:claude-opus-5-6" } })).json;
  expect((await h.machine("/api/host/inbox?after=0")).json.items.find((i: any) => i.event?.id === ev.id).event).toMatchObject({ mode: "ask", model: "claude:claude-opus-5-6" });
  const answer = { id: "e-1", ts: new Date().toISOString(), from: "Noob", kind: "system", text: "Because.", re: ev.id, do: "Cut the fonts down", model: "Opus 5.6" };
  await h.machine("/api/events", { body: answer });
  expect((await h.owner("/api/feed")).json.events.find((e: any) => e.id === "e-1")).toMatchObject(answer);
  expect((await h.owner("/api/status")).json.hub.asks).toBe(true);
  expect((await h.owner("/api/messages", { body: { text: "x", mode: "run", model: "nope" } })).json).not.toHaveProperty("mode");
});

test("quick answers get at most one batch of lookups, never use a deep search prompt, and keep ask read-only", async () => {
  const look = { calls: [{ tool: "get_feed", args: {} }, { tool: "list_tasks", args: {} }], reply: "" };
  const { st, did } = store(), m = scripted([look, { ...look, calls: [...look.calls, { tool: "create_task", args: { title: "skip" } }], reply: "Here it is" }, look]);
  const out = await think({ text: "How is it?", quick: true, mode: "ask" }, st, m, () => {}, true);
  expect(out.rounds).toBe(2);
  expect(out.reply).toBe("Here it is");
  expect(out.calls.map((c) => c.tool)).toEqual(["get_feed", "list_tasks"]);
  expect(did).toHaveLength(0);
  expect(m.seen[0]).toContain("one batch of lookups");
  expect(m.seen[0]).not.toContain("Use your CLI's web search");
  expect(m.seen[1]).toContain("Last turn");
  expect(chatFields("do", chatFields("ask", "codex:test").model, null, true)).not.toHaveProperty("quick");
  expect(chatFields("ask", undefined, null, "true")).not.toHaveProperty("quick");
  expect(chatFields("ask", undefined, null, true)).toMatchObject({ quick: true });
});
