// What a project shows and takes: which tasks are filed in it, what its page is given, and what the chat assistant knows of it.
import { afterAll, beforeEach, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { channels, createChannel, plannedChannels, resolveChannels, taskChannels } from "../src/channels";
import { P, writeDoc } from "../src/core";
import { appendEvent, recentChat } from "../src/server";
import { needsApproval } from "../src/autonomy";
import { level } from "../src/work";
import { channelFeed, channelsView, taskHistory } from "../cloud/src/tools";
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
});

test("what an automation reports shows in its project, with a word on how much more there is", () => {
  const evs = Array.from({ length: 5 }, (_, i) => ({ id: String(i), from: "Noob@pc", kind: "system", text: `run ${i}`, ref: "T-0001" }));
  expect(channelFeed(evs, { slug: "a", refs: ["T-0001"] }, "2")).toEqual({ events: evs.slice(3), more: true });
  expect(channelFeed(evs, { slug: "a", refs: ["T-0001"] }, null)).toEqual({ events: evs, more: false });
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

test("the chat assistant reads a project's results, those of other machines too", () => {
  open("Shop");
  const at = (min: number) => new Date(Date.now() - min * 60_000).toISOString().replace(/\.\d+Z$/, "Z");
  const done = (id: string, title: string, summary: string, min: number, more: object = {}) =>
    writeDoc(P("tasks", "done", `${id}.md`), { id, title, claimed_by: "omarchy", finished: at(min), ...more }, `x\n\n## Run ${at(min)} · omarchy · claude\n**done** — ${summary}\n`);
  done("T-0001", "Button", "made it blue", 30, { channels: "shop", source: "owner@chat" });
  appendEvent({ from: "Noob@pc", kind: "notice", text: "made it blue", ref: "T-0001" });
  done("T-O0002", "Header", "made it green", 20, { channels: "shop", source: "owner@chat" }); // its result went straight to the Worker
  done("T-O0003", "Links", "found 3 dead links", 10, { channels: "shop", source: "routine:links" });
  done("T-O0004", "Elsewhere", "other work", 5, { source: "owner@chat" });
  appendEvent({ from: "owner", kind: "owner", text: "not this colour", channel: "shop" });
  const here = recentChat("not this colour", { channel: "shop" }).map((l) => l.slice(8));
  expect(here).toEqual(["Noob@omarchy (T-O0002): Header ⏎ made it green", "Noob@omarchy (T-O0003): Links ⏎ found 3 dead links", "Noob@pc (T-0001): made it blue"]);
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
  try { h.hub.ctx.storage.sql.exec("INSERT INTO events (seq, ts, json) VALUES (9000, '2026-10-02T00:00:00Z', '{\"from\":\"hub\",\"text\":\"old\"}'), (20000, '2026-10-02T00:00:00Z', '{\"from\":\"hub\",\"text\":\"new\"}')"); h.hub.append({ from: "hub", kind: "system", text: "x" }); } finally { Math.random = random; }
  expect(h.hub.ctx.storage.sql.exec("SELECT 1 FROM events WHERE seq = 9000").toArray()).toEqual([]);
  expect((await h.owner("/api/channels/feed?slug=shop&limit=400")).json.events.length).toBe(150);
});
