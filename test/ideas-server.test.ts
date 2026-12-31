// Ideas on the server's side: the Worker's own code over local SQLite, the local server over files, and the bridge between
// the Worker and the engine on the primary (docs/ideas.md).
import { afterEach, expect, setSystemTime, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { HostOp, Idea, IdeaFrame, IdeaHead, OwnerOp } from "../app/ideas";
import { TALK_MAX } from "../cloud/src/ideas";
import { cloudIdeas, startCloudBridge } from "../src/cloud";
import { fileIdeas } from "../src/idea-store";
import type { IdeaEngine } from "../src/ideas";
import { localIdeas, resumeIdeas, setIdeas, setMirror, startServer } from "../src/server";
import { localHub } from "./hub-local";

const A = "talk-aaaa-1", SDP = "v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\n", AT = "2026-12-30T10:00:00.000Z";
const say = (id: string, text = "How is it built?"): OwnerOp => ({ op: "say", line: { id, text } });
const said = (id: string, text = "Of three parts."): HostOp => ({ op: "said", line: { id, at: AT, who: "noob", text } });
const cards: HostOp = { op: "cards", cards: [{ type: "stats", items: [{ label: "Parts", value: 3 }] }], now: 0 };
const until = async (ok: () => unknown) => { for (let i = 0; i < 1500 && !ok(); i++) await Bun.sleep(10); expect(ok()).toBeTruthy(); };
afterEach(() => { setSystemTime(); setIdeas(null); });

/** The Worker with its primary there or away, and what each kind of socket got. */
async function worker(o: { online?: boolean } = { online: true }) {
  const h = await localHub(), got = { host: [] as any[], ideas: [] as { $idea: IdeaFrame }[], owner: [] as any[] };
  const host = { send: (s: string) => void got.host.push(JSON.parse(s)) }, app = { send: (s: string) => void got.ideas.push(JSON.parse(s)) }, older = { send: (s: string) => void got.owner.push(JSON.parse(s)) };
  h.hub.ctx.getWebSockets = (tag: string) => (tag === "host" ? (o.online ? [host] : []) : tag === "ideas" ? [app] : tag === "owner" ? [app, older] : []);
  const post = (as: "owner" | "machine", id: string, ...ops: unknown[]) => h[as]("/api/ideas", { body: { id, ops } });
  return { ...h, got, host, app, post,
    talk: async (id = A) => (await h.owner(`/api/ideas/get?id=${id}`)).json as Idea,
    list: async () => (await h.owner("/api/ideas")).json.ideas as IdeaHead[],
    inbox: async (after = 0) => (await h.machine(`/api/host/inbox?after=${after}`)).json.items as any[],
    rows: () => Number(h.hub.sql.exec("SELECT total_changes() AS n").toArray()[0].n) };
}

test("a question is kept, shown to the apps that asked, given to the primary, and its answer comes back", async () => {
  const w = await worker();
  expect((await w.post("owner", A, say("line-0001"))).json).toEqual({ ok: true, rev: 1 });
  expect(await w.inbox()).toEqual([{ seq: 1, type: "idea", id: A, ops: [say("line-0001")] }]);
  expect(w.got.host).toEqual([{ type: "inbox" }]);
  expect((await w.list())[0]).toMatchObject({ id: A, rev: 1, title: "How is it built?", kinds: [], waits: true });
  // the same request again, as after an answer that got lost: nothing new, nowhere
  expect((await w.post("owner", A, say("line-0001"))).json).toEqual({ ok: true, rev: 1 });
  expect((await w.inbox())).toHaveLength(1);
  expect((await w.post("machine", A, said("line-0002"), cards, { op: "busy", busy: "" })).json).toEqual({ ok: true, rev: 2 });
  expect(await w.talk()).toMatchObject({ rev: 2, lines: [{ id: "line-0001", who: "me" }, { id: "line-0002", who: "noob" }], cards: [{ type: "stats" }] });
  expect((await w.list())[0]).not.toHaveProperty("waits");
  expect(w.got.ideas.map((f) => [f.$idea.rev, f.$idea.ops.map((o) => o.op)])).toEqual([[1, ["say"]], [2, ["said", "cards", "busy"]]]);
  expect(w.got.owner).toEqual([]); // an older app never hears of it
  expect((await w.owner("/api/feed")).json.events).toEqual([]); // no message, no event
  expect((await w.owner("/api/status")).json.hub.ideas).toBe(true);
});

test("the model picked for a line reaches the primary and stays with the talk, and the app hears who answers otherwise", async () => {
  const w = await worker(), pick = { model: "claude:claude-sonnet-5-6", effort: "high" }, line = { op: "say", line: { id: "line-0001", text: "How?", ...pick } };
  expect((await w.post("owner", A, line)).status).toBe(200);
  expect((await w.inbox())[0].ops).toEqual([line]);
  expect((await w.talk()).lines[0]).toMatchObject(pick);
  await w.machine("/api/host/state", { method: "PUT", body: { status: { ideas: { call: false, model: "claude:claude-opus-5-6" } } } });
  expect((await w.owner("/api/status")).json.ideas).toEqual({ call: false, model: "claude:claude-opus-5-6" });
});

test("each side has its own changes, and connectors, guests and strangers have none", async () => {
  const w = await worker();
  await w.post("owner", A, say("line-0001"));
  expect((await w.post("owner", A, said("line-0002"))).status).toBe(400);
  expect((await w.post("machine", A, say("line-0003"))).status).toBe(400);
  expect((await w.post("owner", A, say("line-0004"), { op: "cards", cards: [], now: 0 })).status).toBe(400); // then none is taken
  expect((await w.post("owner", "../up", say("line-0005"))).status).toBe(400);
  expect((await w.owner("/api/ideas", { method: "POST" })).status).toBe(400);
  expect((await w.owner("/api/ideas", { body: { id: A, ops: [], pad: "x".repeat(1_000_001) } })).status).toBe(413);
  const mcp = await w.hub.newSession("owner@example.com", "mcp:test");
  const { code } = (await w.owner("/api/guests/code", { body: { label: "g" } })).json;
  const guest = (await w.call("", "/api/guest/join", { body: { code } })).json.token;
  expect(guest).toMatch(/^g_/);
  for (const token of [mcp, guest, "nobody"]) {
    for (const path of ["/api/ideas", `/api/ideas/get?id=${A}`]) expect((await w.call(token, path)).status).toBeGreaterThanOrEqual(400);
    expect((await w.call(token, "/api/ideas", { body: { id: A, ops: [say("line-0006")] } })).status).toBeGreaterThanOrEqual(400);
  }
  expect((await w.talk()).lines).toHaveLength(1);
});

test("a talk that is not there takes only its first words, and one that was dropped only comes back", async () => {
  const w = await worker();
  expect((await w.owner(`/api/ideas/get?id=${A}`)).status).toBe(404);
  expect((await w.owner("/api/ideas/get?id=%27")).status).toBe(404);
  for (const op of [{ op: "stop" }, { op: "give" }, { op: "drop" }, { op: "back" }, { op: "hang", call: "call-0001" }]) expect((await w.post("owner", A, op)).status).toBe(404);
  for (const op of [said("line-0001"), cards, { op: "busy", busy: "think" }]) expect((await w.post("machine", A, op)).status).toBe(404);
  expect(await w.inbox()).toEqual([]);

  await w.post("owner", A, say("line-0001"));
  expect((await w.post("owner", A, { op: "drop" })).status).toBe(200);
  expect((await w.inbox()).at(-1)).toMatchObject({ type: "idea", id: A, ops: [{ op: "drop" }] }); // the primary stops working on it
  expect(await w.list()).toEqual([]);
  expect((await w.owner(`/api/ideas/get?id=${A}`)).status).toBe(404);
  expect((await w.post("machine", A, said("line-0002"))).status).toBe(404);
  expect((await w.post("owner", A, say("line-0003"))).status).toBe(404);
  expect((await w.post("owner", A, { op: "back" })).status).toBe(200);
  expect((await w.list()).map((x) => x.id)).toEqual([A]);
  expect((await w.talk()).lines).toHaveLength(1);

  // a week later it goes with the next one that is dropped
  await w.post("owner", A, { op: "drop" });
  const B = "talk-bbbb-1", kept = () => w.hub.sql.exec("SELECT id FROM ideas ORDER BY id").toArray().map((r: any) => r.id);
  await w.post("owner", B, say("line-0004"));
  await w.post("owner", B, { op: "drop" });
  expect(kept()).toEqual([A, B]);
  setSystemTime(Date.now() + 8 * 86_400_000);
  await w.post("owner", B, { op: "drop" });
  expect(kept()).toEqual([B]);
});

test("the list has the last one spoken in first, a hundred at most, and a damaged row hides only itself", async () => {
  const w = await worker(), ids = Array.from({ length: 103 }, (_, i) => `talk-${String(i).padStart(4, "0")}`), t0 = Date.now();
  for (const [i, id] of ids.entries()) { setSystemTime(t0 + i * 1000); await w.post("owner", id, say("line-0001", `Talk ${i}`)); }
  setSystemTime(t0 + 200_000);
  await w.post("machine", ids[50], said("line-0002")); // spoken in now
  await w.post("machine", ids[7], cards); // cards alone do not move a talk
  const list = await w.list();
  expect(list).toHaveLength(100);
  expect(list.slice(0, 3).map((x) => x.id)).toEqual([ids[50], ids[102], ids[101]]);
  w.hub.sql.exec("UPDATE ideas SET head = '{', json = '{' WHERE id = ?", ids[102]);
  expect((await w.list()).slice(0, 2).map((x) => x.id)).toEqual([ids[50], ids[101]]);
  expect((await w.owner(`/api/ideas/get?id=${ids[102]}`)).status).toBe(404);
});

test("a call passes through: the talk is made, its line is never kept, and only the primary's passing ops cross its socket", async () => {
  const w = await worker();
  expect((await w.post("owner", A, { op: "call", call: "call-0001", sdp: SDP })).json).toEqual({ ok: true, rev: 0 });
  expect((await w.inbox())[0].ops).toEqual([{ op: "call", call: "call-0001", sdp: SDP }]);
  expect(await w.list()).toEqual([]); // nobody has said a word
  expect(w.got.ideas).toEqual([]);
  expect(await w.inbox(1)).toEqual([]);
  const before = w.rows(), pass = (ops: unknown, from: unknown = w.host) => w.hub.webSocketMessage(from, JSON.stringify({ $idea: { id: A, ops } }));
  pass([{ op: "busy", busy: "look" }]);
  pass([{ op: "answer", call: "call-0001", sdp: SDP.repeat(300) }]);
  expect(w.got.ideas.map((f) => f.$idea.ops[0].op)).toEqual(["busy", "answer"]);
  expect(w.got.ideas.every((f) => f.$idea.rev === undefined && f.$idea.id === A)).toBe(true);
  pass([{ op: "busy", busy: "" }], w.app); // not from the primary
  pass([said("line-0001")]); pass([{ op: "busy", busy: "" }, cards]); pass([{ op: "hang", call: "call-0001" }]); // kept ones, and the owner's
  pass([{ op: "answer", call: "call-0001", sdp: "v=0" + "x".repeat(40_000) }]);
  expect(w.got.ideas).toHaveLength(2);
  expect(w.rows()).toBe(before);
  expect((await w.post("machine", A, { op: "over", call: "call-0001" })).json).toEqual({ ok: true, rev: 0 });
  expect((await w.post("owner", A, { op: "hang", call: "call-0001" })).json).toEqual({ ok: true, rev: 0 });
  await w.post("machine", A, { op: "said", line: { id: "line-0001", at: AT, who: "me", text: "Hello", spoken: true } });
  expect(await w.list()).toHaveLength(1);
  expect(JSON.stringify(w.hub.sql.exec("SELECT * FROM ideas").toArray())).not.toContain("v=0");
  expect(w.got.owner).toEqual([]);
});

test("an older primary has no ideas; one that is away gets the question later, but no call", async () => {
  const w = await worker({ online: false });
  await w.machine("/api/host/state", { method: "PUT", body: { status: { tasks: {} } } });
  const old = await w.post("owner", A, say("line-0001"));
  expect(old.status).toBe(404);
  expect(old.json.error).toBeTruthy();
  expect(w.hub.sql.exec("SELECT id FROM ideas").toArray()).toEqual([]);
  await w.machine("/api/host/state", { method: "PUT", body: { status: { tasks: {} }, inbox: ["idea"] } });
  setSystemTime(Date.now() + 10 * 60_000);
  const away = await w.post("owner", A, { op: "call", call: "call-0001", sdp: SDP });
  expect(away.status).toBe(503);
  expect(away.json.error).toBeTruthy();
  expect(await (await w.post("owner", A, say("line-0001"))).status).toBe(200);
  expect((await w.inbox()).map((x) => x.ops[0].op)).toEqual(["say"]);
});

test("a talk still works on a day over budget", async () => {
  const w = await worker();
  w.hub.today().rowsWritten = 90_000;
  expect(w.hub.level()).toBe("shed");
  expect((await w.post("owner", A, say("line-0001"))).status).toBe(200);
  expect((await w.post("machine", A, said("line-0002"), cards)).status).toBe(200);
  expect(await w.inbox()).toHaveLength(1);
});

test("a talk of 1.5 MB is kept whole, a longer one loses its oldest words, and a copy to another Worker has it all", async () => {
  const w = await worker(), words = "想".repeat(4000); // 12 KB each
  await w.post("owner", A, say("line-0000"));
  await w.post("machine", A, cards);
  let n = 0;
  const more = (k: number) => w.post("machine", A, ...Array.from({ length: k }, () => said(`long-${String(n++).padStart(4, "0")}`, words)));
  const size = () => Number(w.hub.sql.exec("SELECT length(CAST(json AS BLOB)) AS n FROM ideas").toArray()[0].n);
  for (let i = 0; i < 5; i++) expect((await more(25)).status).toBe(200);
  expect(size()).toBeGreaterThan(1_500_000);
  expect((await w.talk()).lines).toHaveLength(126);
  for (let i = 0; i < 2; i++) expect((await more(40)).status).toBe(200);
  expect(size()).toBeLessThanOrEqual(TALK_MAX);
  const x = await w.talk();
  expect(x.lines[0].id).not.toBe("line-0000");
  expect(x.lines.at(-1)!.id).toBe("long-0204");
  expect(x.cards).toHaveLength(1);

  const to = await worker(), { rows } = (await w.machine("/api/host/export?table=ideas&after=0&limit=1")).json;
  expect((await w.machine("/api/host/export")).json.tables.ideas).toBe(1);
  expect((await to.machine("/api/host/import", { body: { table: "ideas", rows, reset: true } })).json).toEqual({ ok: true, n: 1 });
  expect(await to.talk()).toEqual(x);
  expect(await to.list()).toEqual(await w.list());
});

test("only a socket that asks for ideas gets the tag", async () => {
  const { hub, session } = await localHub(), tags: string[][] = [];
  const had = (globalThis as any).WebSocketPair;
  (globalThis as any).WebSocketPair = class { 0 = {}; 1 = {}; };
  hub.ctx.acceptWebSocket = (_: unknown, t: string[]) => tags.push(t);
  try { for (const q of ["v=2&chat=1", "v=2&chat=1&ideas=1"]) await hub.fetch(new Request(`http://hub/api/stream?token=${session}&${q}`, { headers: { upgrade: "websocket" } })); }
  finally { (globalThis as any).WebSocketPair = had; }
  expect(tags).toEqual([["owner", "v2", "chat"], ["owner", "v2", "chat", "ideas"]]);
});

const engine = (over: Partial<IdeaEngine> = {}) => {
  const took: [string, OwnerOp[]][] = [], e = { resumed: 0 };
  return { took, e, engine: { take: (id, ops) => void took.push([id, ops]), resume: async () => void e.resumed++, state: () => ({ call: true }), close() {}, ...over } as IdeaEngine };
};

test("without a Worker the local server keeps them in files and asks the engine directly", async () => {
  const { took, e: ran, engine: e } = engine();
  const server = startServer({ server: { host: "127.0.0.1", port: 0, token: "tok" } }, async () => {})!, at = `127.0.0.1:${server.port}`;
  const api = async (path: string, body?: unknown, token = "tok") => { const r = await fetch(`http://${at}${path}`, { method: body ? "POST" : "GET", body: body ? JSON.stringify(body) : undefined, headers: { authorization: `Bearer ${token}` } }); return { status: r.status, json: await r.json() as any }; };
  const open = async (q: string) => { const got: any[] = [], ws = new WebSocket(`ws://${at}/api/stream?token=tok${q}`); ws.onmessage = (m) => got.push(JSON.parse(String(m.data))); await new Promise((r) => (ws.onopen = r)); return { ws, got }; };
  const app = await open("&ideas=1"), older = await open("");
  try {
    expect((await api("/api/ideas", { id: A, ops: [say("line-0001")] })).status).toBe(404); // no engine: nobody would answer
    expect((await api("/api/status")).json).not.toHaveProperty("ideas");
    setIdeas(e);
    resumeIdeas(); resumeIdeas();
    expect(ran.resumed).toBe(1);
    expect((await api("/api/status")).json.ideas).toEqual({ call: true });
    expect((await api("/api/ideas", { id: A, ops: [say("line-0001")] }, "no")).status).toBe(401);
    expect((await api("/api/ideas", { id: A, ops: [said("line-0001")] })).status).toBe(400);
    expect((await api("/api/ideas", { id: A, ops: [say("line-0001")] })).json).toEqual({ ok: true, rev: 1 });
    expect((await api("/api/ideas", { id: A, ops: [say("line-0001")] })).json).toEqual({ ok: true, rev: 1 });
    expect(took).toEqual([[A, [say("line-0001")]]]);
    localIdeas.pass(A, [{ op: "busy", busy: "think" }]);
    expect(await localIdeas.put(A, [said("line-0002"), cards])).toBe(true);
    expect(await localIdeas.put("talk-none-1", [cards])).toBe(false);
    expect((await localIdeas.get(A))!.lines).toHaveLength(2);
    expect((await api(`/api/ideas/get?id=${A}`)).json).toEqual(await localIdeas.get(A));
    expect((await api("/api/ideas")).json.ideas).toEqual(await localIdeas.list());
    expect((await api("/api/ideas/get?id=..%2Finbound")).status).toBe(404);
    await until(() => app.got.length === 3);
    expect(app.got.map((f) => [f.$idea.rev, f.$idea.ops[0].op])).toEqual([[1, "say"], [undefined, "busy"], [2, "said"]]);
    expect(older.got).toEqual([]);
    expect((await api("/api/ideas", { id: A, ops: [{ op: "drop" }] })).status).toBe(200);
    expect(took.at(-1)).toEqual([A, [{ op: "drop" }]]);
    expect((await api("/api/ideas")).json.ideas).toEqual([]);
    expect(await localIdeas.get(A)).toBeNull();
    expect((await api("/api/ideas", { id: A, ops: [{ op: "back" }] })).status).toBe(200);
    expect((await api("/api/ideas")).json.ideas).toHaveLength(1);
  } finally { app.ws.close(); older.ws.close(); server.stop(true); }

  const cloud = startServer({ cloud: { url: "http://127.0.0.1:1" }, server: { host: "127.0.0.1", port: 0, token: "tok" } }, async () => {})!;
  try { // one store only
    const get = (path: string) => fetch(`http://127.0.0.1:${cloud.port}${path}`, { headers: { authorization: "Bearer tok" } });
    expect((await get("/api/ideas")).status).toBe(404);
    expect(await (await get("/api/status")).json()).not.toHaveProperty("ideas");
  } finally { cloud.stop(true); }
});

test("files: a new start reads them again, a damaged one hides only itself, and old dropped ones go", () => {
  const dir = join(mkdtempSync(join(tmpdir(), "noob-ideas-")), "ideas"), talk = (id: string, at: string): Idea => ({ id, rev: 1, title: id, made: at, at, lines: [], cards: [], now: 0, plans: [] });
  const s = fileIdeas(dir);
  expect(s.list()).toEqual([]);
  s.put({ idea: talk(A, "2026-12-01"), gone: null }, null);
  s.put({ idea: talk("talk-bbbb-1", "2026-12-02"), gone: null }, null);
  s.put({ idea: talk("talk-cccc-1", "2026-12-03"), gone: 5 }, null);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "talk-dddd-1.json"), "{");
  const again = fileIdeas(dir);
  expect(again.list().map((x) => x.id)).toEqual(["talk-bbbb-1", A]);
  expect(again.get("talk-dddd-1")).toBeNull();
  again.purge(5);
  expect(again.get("talk-cccc-1")?.gone).toBe(5);
  again.purge(6);
  expect(again.get("talk-cccc-1")).toBeNull();
  expect(fileIdeas(dir).list()).toHaveLength(2);
});

test("the bridge hands a question to the engine, which answers over the Worker, in order and through an outage", async () => {
  const w = await worker(), sockets = new Set<any>(), first: string[] = [];
  let down = 0;
  const server = Bun.serve({
    port: 0,
    async fetch(req, srv) {
      const { pathname } = new URL(req.url);
      if (pathname === "/api/host/stream") return srv.upgrade(req) ? undefined as unknown as Response : new Response("", { status: 400 });
      if (pathname === "/api/ideas" && req.method === "POST" && down > 0) { down--; return new Response("", { status: 503 }); }
      return w.hub.fetch(req);
    },
    websocket: { open(ws) { sockets.add(ws); }, close(ws) { sockets.delete(ws); }, message(ws, m) { if (m !== "ping") w.hub.webSocketMessage(ws, m); } },
  });
  const others = w.hub.ctx.getWebSockets;
  w.hub.ctx.getWebSockets = (tag: string) => (tag === "host" ? [...sockets] : others(tag));
  const cfg: any = { cloud: { url: `http://127.0.0.1:${server.port}`, poll_seconds: 0.05 }, server: { token: "machine-key" } }, hub = cloudIdeas(cfg, 10);
  let answered: boolean | undefined;
  const { took, e, engine: x } = engine({ take(id, ops) {
    took.push([id, ops]);
    if (ops[0].op !== "say") throw new Error("the bridge goes on");
    hub.pass(id, [{ op: "busy", busy: "think" }]);
    void hub.put(id, [said("line-0002", "First.")]).then(() => first.push("words"));
    void hub.put(id, [cards]).then((ok) => { first.push("cards"); answered = ok; });
  } });
  setIdeas(x);
  // a bridge runs for ever: what it does again and again must not reach the tests that follow in this process
  const beats: Timer[] = [], every = globalThis.setInterval;
  globalThis.setInterval = ((...a: Parameters<typeof every>) => { const t = every(...a); beats.push(t); return t; }) as typeof every;
  try {
    startCloudBridge(cfg);
    await until(() => sockets.size && e.resumed);
    down = 3;
    await w.post("owner", A, say("line-0001"));
    await until(() => answered !== undefined);
    expect([answered, first, took[0]]).toEqual([true, ["words", "cards"], [A, [say("line-0001")]]]);
    expect(await hub.get(A)).toMatchObject({ rev: 3, lines: [{ id: "line-0001" }, { text: "First." }], cards: [{ type: "stats" }] });
    expect((await hub.list()).map((h) => h.id)).toEqual([A]);
    expect(await hub.get("talk-none-1")).toBeNull();
    expect(await hub.put("talk-none-1", [cards])).toBe(false);
    await until(() => w.got.ideas.some((f) => f.$idea.ops[0].op === "busy"));
    await w.post("owner", A, { op: "stop" }); // the engine fails: that item is done with, the inbox goes on
    await w.post("owner", A, { op: "give" });
    await until(() => took.length === 3);
    await until(() => !w.hub.sql.exec("SELECT 1 FROM inbox").toArray().length);
    await Bun.sleep(200);
    expect([took.length, e.resumed]).toEqual([3, 1]);
  } finally { globalThis.setInterval = every; beats.forEach(clearInterval); setMirror(() => {}); server.stop(true); }
});
