// What a project shows and takes: which tasks are filed in it, what its page is given, and what the chat assistant knows of it.
import { afterAll, beforeEach, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { channels, createChannel, plannedChannels, resolveChannels, taskChannels } from "../src/channels";
import { P, writeDoc } from "../src/core";
import { appendEvent, recentChat, startServer } from "../src/server";
import { needsApproval } from "../src/autonomy";
import { level } from "../src/work";
import { channelFeed, channelsView, feedLimit, taskHistory } from "../cloud/src/tools";
import { localStore } from "../src/brain";
import { localHub } from "./hub-local";

const reset = () => { for (const d of ["channels", "tasks", "decisions", "feed"]) rmSync(P(d), { recursive: true, force: true }); };
beforeEach(reset);
afterAll(reset);
const store = () => localStore({ acts: {}, status: () => ({}), feed: () => [] });
const open = (...names: string[]) => { for (const n of names) createChannel(n, ""); };

test("an automation without a project is filed by what its run says, not by the planner's guess", () => {
  open("Website", "Docs", "App");
  const meta = { source: "routine:sweep" }, planned = plannedChannels(meta, ["website", "docs", "app"]);
  expect(planned).toBe("");
  expect(taskChannels({ ...meta, channels: planned, gate_channels: planned }, ["docs"])).toBe("docs");
  // it woke from a wait and its newest report is about something else: that is where it belongs, not in both
  expect(taskChannels({ ...meta, channels: "docs", gate_channels: "" }, ["website"])).toBe("website");
  expect(taskChannels({ ...meta, channels: "docs", gate_channels: "" }, [])).toBe("docs");
  // one with a project keeps it, whatever its run read
  expect(taskChannels({ ...meta, channels: "app", gate_channels: "app" }, ["docs"])).toBe("app");
});

test("a follow-up nobody filed goes by its own text, else to the one project it came from", () => {
  open("Watch", "Book", "Desk");
  const found = { source: "followup:T-0001", gate_channels: "watch" };
  expect(plannedChannels(found, ["book"])).toBe("book"); // found by a watch over everything: Book's problem is Book's
  expect(plannedChannels(found, [])).toBe("watch");
  expect(plannedChannels({ ...found, gate_channels: "book,desk" }, [])).toBe("");
  expect(plannedChannels({ ...found, channels: "desk" }, ["book"])).toBe("desk"); // already filed
  expect(plannedChannels({ source: "owner@chat" }, ["book"])).toBe("book");
});

test("a project is found by its exact short name first, and never by the Latin half of another name", () => {
  open("App 翻译");
  expect(resolveChannels(["App 文档"])).toEqual([]);
  expect(resolveChannels(["App 翻译"])).toEqual(["app"]);
  writeDoc(P("channels", "app.md"), { name: "Handbook", goal: "", status: "active" }, "");
  createChannel("Handbook", "");
  expect(channels().map((c) => c.slug).sort()).toEqual(["app", "handbook"]);
  expect(resolveChannels(["handbook"])).toEqual(["handbook"]);
});

test("filing work in a project the owner is stricter with never loosens or skips that setting", () => {
  const cfg = { autonomy: { level: "autonomous", areas: { prod: "onboarding", lab: "autonomous" } } } as any;
  expect(level(cfg, { source: "followup:T-1", channels: "prod", gate_channels: "" })).toBe("onboarding");
  expect(needsApproval(cfg, "followup:T-1", "", "prod")).toBe(true);
  expect(needsApproval(cfg, "followup:T-1", "", "lab")).toBe(false);
  const strict = { autonomy: { level: "onboarding", areas: { lab: "autonomous" } } } as any;
  expect(level(strict, { source: "followup:T-1", channels: "lab", gate_channels: "" })).toBe("onboarding"); // naming one raises nothing
  // careful everywhere, free in one project: what that one files elsewhere is not free
  expect(needsApproval(strict, "followup:T-1", "lab", "docs")).toBe(true);
  expect(level(strict, { source: "followup:T-1", channels: "lab,docs", gate_channels: "lab" })).toBe("onboarding");
  expect(needsApproval(strict, "followup:T-1", "lab", "lab")).toBe(false);
  // an automation's own level comes before any project's
  const own = { autonomy: { level: "onboarding", areas: { sweep: "autonomous", docs: "assisted" } } } as any;
  expect(level(own, { source: "routine:sweep", channels: "docs", gate_channels: "" })).toBe("autonomous");
});

test("what an automation reports shows in its project, with a word on how much more there is", () => {
  const evs = Array.from({ length: 5 }, (_, i) => ({ id: String(i), from: "Noob@pc", kind: "system", text: `run ${i}`, ref: "T-0001" }));
  expect(channelFeed(evs, { slug: "a", refs: ["T-0001"] }, feedLimit("2"))).toEqual({ events: evs.slice(3), more: true });
  expect(channelFeed(evs, { slug: "a", refs: ["T-0001"] }, feedLimit(null))).toEqual({ events: evs, more: false });
});

test("a copy of an automation nobody approved is no activity; words in the project are", () => {
  writeDoc(P("channels", "shop.md"), { name: "Shop", goal: "", status: "active", created: "2026-10-01T00:00:00Z" }, "");
  writeDoc(P("tasks", "rejected", "T-0002.md"), { id: "T-0002", title: "copy", channels: "shop", approval: "superseded:T-0003", created: new Date().toISOString() }, "x");
  expect(channelsView(store()).channels[0]).toMatchObject({ count: 0, stale: true });
  const now = new Date().toISOString();
  expect(channelsView(store(), undefined, undefined, () => now).channels[0]).toMatchObject({ last_activity: now, stale: false });
});

test("this machine's lists see every task past 2000 and past T-9999", () => {
  open("Shop");
  for (let n = 7950; n <= 10010; n++) writeDoc(P("tasks", "done", `T-${n}.md`), { id: `T-${n}`, title: "t", finished: "2026-10-01T00:00:00Z", ...(n % 1000 ? {} : { channels: "shop" }) }, "x");
  expect(taskHistory(store(), { channel: "shop" }).total).toBe(3);
  expect(channelsView(store()).channels[0].count).toBe(3);
});

test("tasks of the same second are listed newest number first; a project's list is not used up by a report everybody names", () => {
  open("Shop");
  writeDoc(P("reports", "weekly.md"), {}, "x");
  for (const n of [9999, 10000, 9998]) writeDoc(P("tasks", "done", `T-${n}.md`), { id: `T-${n}`, title: "t", channels: "shop", created: "2026-10-01T00:00:00Z", finished: "2026-10-01T00:00:00Z" }, "reports/weekly.md reports/gone.md");
  expect(taskHistory(store(), { sort: "created" }).tasks.map((t) => t.id)).toEqual(["T-10000", "T-9999", "T-9998"]);
  expect(channelsView(store(), undefined, 4).channels[0].items.map((i) => i.id).sort()).toEqual(["T-10000", "T-9998", "T-9999", "reports/weekly.md"]);
});

test("other machines' results never push the conversation out, nor come again once the owner closed the task", () => {
  const at = new Date().toISOString();
  const task = (id: string, meta: object) => writeDoc(P("tasks", "done", `${id}.md`), { id, title: id, finished: at, ...meta }, `x\n\n## Run ${at} · studio · claude\n**done** — did ${id}\n`);
  appendEvent({ from: "owner", kind: "owner", text: "paint it" });
  appendEvent({ from: "hub", kind: "system", text: "Blue or green?" });
  for (let i = 10; i < 30; i++) task(`T-O00${i}`, { claimed_by: "studio", source: i < 20 ? "owner@chat" : `followup:T-O00${i}` });
  task("T-0040", { source: "owner@chat" }); // marked done by the owner: no machine holds it
  const main = recentChat("blue");
  expect(main.some((l) => l.includes("Blue or green?"))).toBe(true);
  expect(main.filter((l) => l.includes("Noob@studio")).length).toBe(5);
  expect(main.join("\n")).not.toMatch(/T-0040|T-O002\d/);
});

test("the chat assistant reads a project's results, those of other machines too", () => {
  open("Shop");
  const at = (min: number) => new Date(Date.now() - min * 60_000).toISOString().replace(/\.\d+Z$/, "Z");
  const done = (id: string, title: string, summary: string, min: number, more: object = {}) =>
    writeDoc(P("tasks", "done", `${id}.md`), { id, title, claimed_by: "studio", finished: at(min), ...more }, `x\n\n## Run ${at(min)} · studio · claude\n**done** — ${summary}\n`);
  done("T-0001", "Button", "made it blue", 30, { channels: "shop", source: "owner@chat" });
  appendEvent({ from: "Noob@pc", kind: "notice", text: "made it blue", ref: "T-0001" });
  done("T-O0002", "Header", "made it green", 20, { channels: "shop", source: "owner@chat" }); // its result went straight to the Worker
  done("T-O0003", "Links", "found 3 dead links", 10, { channels: "shop", source: "routine:links" });
  done("T-O0004", "Elsewhere", "other work", 5, { source: "owner@chat" });
  appendEvent({ from: "owner", kind: "owner", text: "not this colour", channel: "shop" });
  const here = recentChat("not this colour", { channel: "shop" }).map((l) => l.slice(8));
  expect(here).toEqual(["Noob@studio (T-O0002): Header ⏎ made it green", "Noob@studio (T-O0003): Links ⏎ found 3 dead links", "Noob@pc (T-0001): made it blue"]);
  const main = recentChat("", { limit: 50 }).join("\n");
  expect(main).toContain("T-O0002");
  expect(main).toContain("T-O0004");
  expect(main).not.toContain("T-O0003"); // an automation's reports are not what the owner's next words are about
  expect(main).not.toContain("not this colour");
});

test("Worker: a project the primary has not written yet is listed and can be written in", async () => {
  const h = await localHub();
  expect((await h.owner("/api/channels", { body: { name: "New site", goal: "Launch" } })).json).toMatchObject({ slug: "new-site" });
  expect((await h.owner("/api/channels")).json.channels).toMatchObject([{ slug: "new-site", name: "New site", goal: "Launch", status: "active", count: 0 }]);
  expect((await h.owner("/api/messages", { body: { text: "first job", channel: "new-site" } })).status).toBe(200);
  expect((await h.owner("/api/messages", { body: { text: "x", channel: "nowhere" } })).status).toBe(400);
  expect((await h.owner("/api/channels/feed?slug=new-site")).json.events.map((e: any) => e.text)[0]).toBe("first job");
  expect((await h.machine("/api/host/inbox?after=0")).json.items.map((i: any) => i.type)).toEqual(["channel", "message"]);
  // sent again, a second name for the same file, and edited before the primary is back
  for (const b of [{ name: "New site", goal: "Launch" }, { name: "New-site" }, { slug: "new-site", goal: "Sell", archived: true }]) await h.owner("/api/channels", { body: b });
  expect((await h.owner("/api/channels")).json.channels).toMatchObject([{ slug: "new-site", name: "New site", goal: "Sell", status: "archived" }]);
});

/** A Worker with `n` ended tasks, and a way to write more. */
async function shop(n: number) {
  const h = await localHub();
  const write = (from: number, to: number) => h.machine("/api/files/commit", { body: { msg: "m", changes: Array.from({ length: to - from }, (_, i) => ({ path: `tasks/done/T-${1000 + from + i}.md`, base_version: 0, content: btoa(`---\nid: T-${1000 + from + i}\ntitle: t\n---\nx`) })) } });
  for (let i = 0; i < n; i += 100) await write(i, Math.min(n, i + 100));
  return { h, write, total: async () => (await h.owner("/api/tasks")).json?.total };
}

test("Worker: on a day whose writes are used up the lists are still read", async () => {
  const { h, write, total } = await shop(300);
  expect(await total()).toBe(300);
  for (let i = 300; i < 550; i += 50) await write(i, i + 50);
  const sql = h.hub.sql, exec = sql.exec;
  sql.exec = function (q: string, ...a: unknown[]) { if (/^\s*(INSERT|DELETE|UPDATE)/i.test(q) && q.includes("file_lines")) throw new Error("daily limit"); return exec.call(sql, q, ...a); };
  const err = console.error; console.error = () => {};
  try { expect(await total()).toBe(550); expect(await total()).toBe(550); } finally { sql.exec = exec; console.error = err; }
});

test("Worker: lists read while another Worker's data is copied in are complete afterwards", async () => {
  const from = await shop(600), to = await localHub();
  const rows = (await from.h.machine("/api/host/export?table=files&after=0&limit=1000")).json.rows;
  for (const r of rows.slice(0, 1)) r.rev = 100_000; // the oldest row was written last, as in real data
  await to.machine("/api/host/import", { body: { table: "files", rows: rows.slice(0, 300) } });
  expect((await to.owner("/api/tasks")).json.total).toBe(300);
  await to.machine("/api/host/import", { body: { table: "files", rows: rows.slice(300) } });
  expect((await to.owner("/api/tasks")).json.total).toBe(600);
});

test("Worker: a project's conversation is read a page at a time, counts as activity and outlasts the fleet's old events", async () => {
  const h = await localHub();
  await h.machine("/api/files/commit", { body: { msg: "m", changes: [{ path: "channels/shop.md", base_version: 0, content: btoa("---\nname: Shop\nstatus: active\ncreated: 2026-10-01T00:00:00Z\n---\n") }] } });
  for (let i = 0; i < 150; i++) h.hub.append({ from: "owner", kind: "owner", text: `m${i}`, channel: "shop" });
  const page = (await h.owner("/api/channels/feed?slug=shop&limit=100")).json;
  expect([page.events.length, page.events[0].text, page.more]).toEqual([100, "m50", true]);
  expect((await h.owner("/api/channels/feed?slug=shop&limit=400")).json).toMatchObject({ more: false });
  expect((await h.owner("/api/channels")).json.channels[0]).toMatchObject({ stale: false });
  const random = Math.random;
  Math.random = () => 0; // every append tidies up
  try { h.hub.ctx.storage.sql.exec("INSERT INTO events (seq, ts, json) VALUES (12000, '2026-10-02T00:00:00Z', '{\"from\":\"hub\",\"text\":\"old\"}'), (20000, '2026-10-02T00:00:00Z', '{\"from\":\"hub\",\"text\":\"new\"}')"); h.hub.append({ from: "hub", kind: "system", text: "x" }); } finally { Math.random = random; }
  expect(h.hub.ctx.storage.sql.exec("SELECT 1 FROM events WHERE seq = 12000").toArray()).toEqual([]);
  expect((await h.owner("/api/channels/feed?slug=shop&limit=400")).json.events.length).toBe(150);
});

test("Worker and local server: POST/GET /api/channels validate, store and clear due dates", async () => {
  const h = await localHub();
  for (const bad of ["2026-02-29", "not-a-date", 123])
    expect((await h.owner("/api/channels", { body: { name: "Launch", due: bad } })).status).toBe(400);
  expect((await h.owner("/api/channels", { body: { name: "Launch", goal: "Ship", due: "2026-12-31" } })).status).toBe(200);
  expect((await h.owner("/api/channels")).json.channels).toMatchObject([{ slug: "launch", due: "2026-12-31" }]);
  expect((await h.owner("/api/channels", { body: { slug: "launch", due: "" } })).status).toBe(200);
  expect((await h.owner("/api/channels")).json.channels[0].due).toBeUndefined();
  await h.machine("/api/files/commit", { body: { msg: "m", changes: [{ path: "channels/launch.md", base_version: 0, content: btoa("---\nname: Launch\ngoal: Ship\nstatus: active\ndue: 2026-12-31\n---\n") }] } });
  expect((await h.owner("/api/channels")).json.channels).toMatchObject([{ slug: "launch", due: "2026-12-31" }]);

  const srv = startServer({ server: { host: "127.0.0.1", port: 0, token: "test" } } as any, async () => {})!;
  const call = (method: string, body?: unknown) => fetch(`http://127.0.0.1:${srv.port}/api/channels`, {
    method, headers: { Authorization: "Bearer test", ...(body ? { "Content-Type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}),
  });
  try {
    expect((await call("POST", { name: "Site", due: "2026-02-30" })).status).toBe(400);
    expect((await call("POST", { name: "Site", goal: "Go live", due: "2026-12-31" })).status).toBe(200);
    expect(((await (await call("GET")).json()) as any).channels).toMatchObject([{ slug: "site", due: "2026-12-31" }]);
    expect((await call("POST", { slug: "site", due: "" })).status).toBe(200);
    expect(((await (await call("GET")).json()) as any).channels[0].due).toBeUndefined();
  } finally { srv.stop(true); }
});
