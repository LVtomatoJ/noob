// Other machines post their results to the Worker, past the primary. The primary reads them back when the chat or Ideas is about to look.
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { existsSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseTaskBody, runTool, taskInfo } from "../cloud/src/tools";
import { chatRecords, localStore } from "../src/brain";
import { attachmentNote } from "../src/cli";
import { cloudFeedSync } from "../src/cloud";
import { agentActivity, DATA, P, readDoc, writeDoc } from "../src/core";
import { appendEvent, chatStatus, feed, recentChatRows, setMirror } from "../src/server";
import { localHub, MACHINE } from "./hub-local";

const FEED = join(DATA, "..", "feed");
let h: Awaited<ReturnType<typeof localHub>>, srv: ReturnType<typeof Bun.serve>, cfg: any, mirrored = 0;
const asked: string[] = [];
let answer: ((req: Request) => Response | Promise<Response>) | undefined;
beforeAll(async () => {
  h = await localHub();
  srv = Bun.serve({ port: 0, fetch: (req) => { asked.push(`${req.method} ${new URL(req.url).pathname}`); return answer ? answer(req) : h.hub.fetch(req); } });
  cfg = { cloud: { url: `http://127.0.0.1:${srv.port}` }, server: { token: MACHINE } };
  setMirror(() => { mirrored++; });
});
const clean = () => { rmSync(FEED, { recursive: true, force: true }); for (const d of ["inbox", "waiting", "active", "done", "failed"]) rmSync(P("tasks", d), { recursive: true, force: true }); };
beforeEach(() => { clean(); h.hub.sql.exec("DELETE FROM events"); asked.length = 0; answer = undefined; mirrored = 0; });
afterAll(() => { srv.stop(true); setMirror(() => {}); clean(); });

const post = async (e: object) => { expect((await h.machine("/api/events", { body: e })).status).toBe(200); };
const result = (ref: string, more = {}) => ({ from: "Noob@worker-1", kind: "notice", text: `Result of ${ref}`, ref, attachments: ["/media/1762650000011-report.md"], ...more });
const store = (syncFeed: () => Promise<void>, status: () => any = () => ({})) => localStore({ acts: {}, status, feed: () => feed("", 2000), syncFeed });

test("a worker's result and its files reach get_task, get_feed and the chat, once, and nothing goes back up", async () => {
  writeDoc(P("tasks", "done", "T-0801.md"), { id: "T-0801", title: "Report", claimed_by: "worker-1", finished: new Date().toISOString(), source: "owner@chat" }, "x\n\n## Run 1 · worker-1 · claude\n**done** — Result of T-0801\n");
  await post(result("T-0801"));
  const rows = () => Number(h.hub.sql.exec("SELECT total_changes() AS n").toArray()[0].n), before = rows();
  const sync = cloudFeedSync(cfg, { cooldownMs: 0, timeoutMs: 60_000 }), st = store(sync);
  const seen = await chatRecords(st).look([{ tool: "get_task", args: { id: "T-0801" } }]); // as Ideas looks
  expect(seen).toContain("/media/1762650000011-report.md");
  expect(await chatRecords(st).look([{ tool: "get_feed", args: {} }])).toContain("Result of T-0801");
  await sync();
  expect(feed("", 100).filter((e) => e.ref === "T-0801")).toHaveLength(1);
  expect(recentChatRows("").filter((r) => r.line.includes("T-0801"))).toHaveLength(1); // the event, not the finished task as well
  expect(new Set(asked)).toEqual(new Set(["GET /api/feed"]));
  expect(rows()).toBe(before);
  expect(mirrored).toBe(0);
});

test("only a look at a task or the feed asks the Worker, once per cooldown, and looks at the same time share one request", async () => {
  let clock = Date.now();
  const sync = cloudFeedSync(cfg, { cooldownMs: 50, timeoutMs: 60_000, now: () => clock }), st = chatRecords(store(sync));
  await st.look([{ tool: "list_tasks", args: {} }, { tool: "get_status", args: {} }]);
  expect(asked).toEqual([]);
  await Promise.all([sync(), sync(), st.look([{ tool: "get_feed", args: {} }])]);
  await sync();
  expect(asked).toHaveLength(1);
  await post(result("T-0802"));
  await Bun.sleep(100);
  expect(asked).toHaveLength(1); // no timer
  clock += 50;
  await sync();
  expect(asked).toHaveLength(2);
  expect(feed("", 10).map((e) => e.ref)).toEqual(["T-0802"]);
});

test("without a Worker or a token nothing is asked", async () => {
  await cloudFeedSync({ server: { token: "t" } } as any)();
  await cloudFeedSync({ cloud: cfg.cloud, server: {} } as any)();
  expect(asked).toEqual([]);
  expect(existsSync(FEED)).toBe(false);
});

test("a Worker that is slow, down or talks nonsense holds up one look and breaks none; the result comes with the next", async () => {
  appendEvent({ from: "Noob", kind: "notice", text: "kept here", ref: "T-0803" });
  await post(result("T-0803"));
  for (const bad of [() => new Response("no", { status: 500 }), () => new Response("{"), () => Response.json({ events: "x" }), () => Bun.sleep(400).then(() => Response.json({ events: [] }))]) {
    answer = bad;
    const sync = cloudFeedSync(cfg, { timeoutMs: 100, cooldownMs: 60_000 }), n = asked.length;
    await sync(); await sync();
    expect(asked.length - n).toBe(1); // a failure waits out the cooldown, too
    expect(feed("", 10)).toHaveLength(1);
  }
  await cloudFeedSync({ cloud: { url: "http://127.0.0.1:1" }, server: { token: "t" } } as any)();
  answer = () => Response.json({ events: [null, { text: "no id" }, { id: "x", ts: "never", text: "no time" }, { id: "y", ts: new Date().toISOString(), text: 7 }] });
  const sync = cloudFeedSync(cfg, { cooldownMs: 0, timeoutMs: 60_000 });
  await sync();
  expect(feed("", 10)).toHaveLength(1);
  answer = undefined;
  await sync();
  expect(feed("", 10).map((e) => e.text)).toEqual(["kept here", "Result of T-0803"]);
});

test("this machine's own events stay single and its fast clock hides nothing; the owner's words are left to the inbox", async () => {
  const ahead = appendEvent({ from: "Noob", kind: "notice", text: "mine", ts: new Date(Date.now() + 30 * 60_000).toISOString() });
  await post(ahead);
  await h.owner("/api/messages", { body: { text: "Hello" } });
  const sync = cloudFeedSync(cfg, { cooldownMs: 0, timeoutMs: 60_000 });
  await sync();
  expect(feed("", 10).filter((e) => e.kind === "owner")).toEqual([]);
  await post(result("T-0804"));
  await sync();
  expect(feed("", 10).filter((e) => e.text === "mine")).toHaveLength(1);
  // fetched last, yet in its place by time
  expect(feed("", 10).map((e) => e.text).slice(-2)).toEqual(["Result of T-0804", "mine"]);
});

test("while the Worker is away the finished task stands in for its event; with the event, a clock slightly off makes no second copy", () => {
  const finished = new Date(Date.now() - 60_000).toISOString();
  writeDoc(P("tasks", "done", "T-0805.md"), { id: "T-0805", title: "Compare", claimed_by: "worker-1", finished, source: "owner@chat" }, "x\n\n## Run 1 · worker-1 · claude\n**done** — Two of three fit\n");
  const about = () => recentChatRows("").filter((r) => r.line.includes("T-0805"));
  expect(about().map((r) => r.line).join()).toContain("Two of three fit");
  appendEvent(result("T-0805", { text: "Two of three fit", ts: new Date(Date.parse(finished) - 5_000).toISOString() }) as any);
  expect(about()).toHaveLength(1);
});

test("get_task tells a task that already runs from one that waits, and an old heartbeat brings nothing back", async () => {
  const t = (min: number) => new Date(Date.UTC(2026, 0, 5, 10, min)).toISOString();
  let active: any[] = [];
  const get = async (id: string) => { const r = await runTool(store(async () => {}, () => ({ active })), "get_task", { id }); if (!r.ok) throw new Error(r.error); return r.data; };
  const live = (id: string, started: string) => ({ id, host: "worker-1", started, activity: { at: started, steps: 3 } });
  writeDoc(P("tasks", "inbox", "T-0810.md"), { id: "T-0810", title: "new" }, "x");
  writeDoc(P("tasks", "waiting", "T-0811.md"), { id: "T-0811", title: "woken", claimed_by: "worker-2", started: t(1) }, "x");
  for (const d of ["done", "failed"]) writeDoc(P("tasks", d, `T-081${d === "done" ? 2 : 3}.md`), { id: `T-081${d === "done" ? 2 : 3}`, title: d, started: t(1) }, "x");
  expect(await get("T-0810")).toMatchObject({ state: "inbox" });
  active = ["T-0810", "T-0811", "T-0812", "T-0813"].map((id) => live(id, t(5)));
  for (const id of ["T-0810", "T-0811"]) expect(await get(id)).toMatchObject({ state: "active", host: "worker-1", started: t(5), activity: { steps: 3 } });
  expect((await get("T-0812")).state).toBe("done");
  expect((await get("T-0813")).state).toBe("failed");
  expect((await get("T-0812")).activity).toBeUndefined();
  active = [live("T-0811", t(1))]; // the run after which it began to wait
  expect(await get("T-0811")).toMatchObject({ state: "waiting", host: "worker-2" });
  expect((await get("T-0811")).activity).toBeUndefined();
});

test("a task that sync has in both folders for a moment is the running one, as the chat asks", async () => {
  const at = new Date().toISOString();
  writeDoc(P("tasks", "inbox", "T-0814.md"), { id: "T-0814", title: "both" }, "x");
  writeDoc(P("tasks", "active", "T-0814.md"), { id: "T-0814", title: "both", claimed_by: "worker-1", started: at }, "x");
  agentActivity.set("T-0814", { at, steps: 7 });
  try {
    const st = localStore({ acts: {}, status: () => { throw new Error("dashboard"); }, chatStatus, feed: () => [] });
    const seen = await chatRecords(st).look([{ tool: "get_task", args: { id: "T-0814" } }]);
    expect(JSON.parse(seen.slice(seen.indexOf("→") + 2))).toMatchObject({ state: "active", host: "worker-1", started: at, activity: { steps: 7 } });
  } finally { agentActivity.delete("T-0814"); }
});

test("a run's note names the files it handed over and still reads as before", () => {
  const f = join(DATA, "chart one.png");
  writeFileSync(f, "x");
  const note = attachmentNote([f, "/media/1762650000011-reports.md", join(DATA, "missing.png")]);
  expect(note).toBe("Attachments: chart one.png, /media/1762650000011-reports.md\n");
  for (const none of [undefined, [], "text", [null, 3], ["/nowhere/x.png"]]) expect(attachmentNote(none)).toBe("");
  expect(attachmentNote(Array(25).fill(f))).toEndWith("chart one.png, +5\n");
  const run = (n: number) => `\n\n## Run 2026-01-0${n}T00:00:00Z · worker-1 · claude\n**done** — Drew it ${n}\nSkills: charts\n${note}`;
  writeDoc(P("tasks", "done", "T-0820.md"), { id: "T-0820", title: "Draw" }, `Draw a chart${run(1)}${run(2)}`);
  const { body } = readDoc(P("tasks", "done", "T-0820.md"));
  expect(parseTaskBody("Draw", body)).toEqual({ request: "Draw a chart", runs: [1, 2].map((n) => ({ ts: `2026-01-0${n}T00:00:00Z`, host: "worker-1", cli: "claude", status: "done", summary: `Drew it ${n}` })) });
  expect(taskInfo(store(async () => {}), "T-0820")).toMatchObject({ summary: "Drew it 2" });
  rmSync(f);
  expect(readdirSync(P("tasks", "done"))).toEqual(["T-0820.md"]);
});
