// Worker GET /api/search?q=: FTS5 over messages (English + 1/2/3+ char Chinese) and uploaded reports,
// bounded newest-first backfill for existing messages, pruning cleanup, and owner-only auth.
import { expect, test } from "bun:test";
import { BACKFILL_BATCH } from "../cloud/src/search";
import { localHub, MACHINE } from "./hub-local";

async function uploadMedia(hub: any, token: string, name: string, content: string | Uint8Array, type = "text/markdown") {
  const fd = new FormData();
  const body = typeof content === "string" ? content : content.slice().buffer;
  fd.append("file", new File([body], name, { type }));
  const r: Response = await hub.fetch(new Request("http://hub/api/media", { method: "POST", body: fd, headers: { authorization: `Bearer ${token}` } }));
  return { status: r.status, json: await r.json() as any };
}

test("GET /api/search: owner-only, finds English and 1/2/3+ char Chinese messages newest-first, skips login", async () => {
  const h = await localHub();
  expect((await h.call("bad", "/api/search?q=cookie")).status).toBe(401);
  expect((await h.machine("/api/search?q=cookie")).status).toBe(403);
  expect((await h.owner("/api/search?q=")).json).toEqual({ messages: [], reports: [] });
  expect((await h.owner("/api/search?q=???")).json).toEqual({ messages: [], reports: [] });

  await h.machine("/api/events", { body: { from: "noob@linux-box", kind: "notice", ref: "T-0116", text: "First line\nFixed: the test raced the session cookie. PR #42 waits for it." } });
  await h.machine("/api/events", { body: { from: "noob@studio", kind: "notice", ref: "T-0117", channel: "website", text: "修复不稳定的登录测试，session cookie 已同步，iOS登录正常" } });
  await h.machine("/api/events", { body: { from: "hub", kind: "system", text: "AND OR NOT NEAR 已处理完成" } });
  await h.machine("/api/events", { body: { from: "hub", kind: "login", text: "secret login cookie https://auth.example/xyz" } });

  // English word + prefix, newest first, excludes login event
  const eng = (await h.owner("/api/search?q=cook")).json;
  expect(eng.messages.map((m: any) => m.ref)).toEqual(["T-0117", "T-0116"]);
  expect(eng.messages[0]).toMatchObject({ from: "noob@studio", ref: "T-0117", channel: "website" });
  expect(eng.messages[1].text).toContain("session cookie");

  // 1-char, 2-char, 4-char Chinese and mixed ASCII+CJK
  for (const q of ["登", "登录", "登录测试", "不稳定的登录", "iOS登录"]) {
    const r = (await h.owner(`/api/search?q=${encodeURIComponent(q)}`)).json;
    expect(r.messages.map((m: any) => m.ref)).toEqual(["T-0117"]);
  }
  // FTS5 reserved words never throw syntax errors
  expect((await h.owner("/api/search?q=AND+NOT")).json.messages.length).toBe(1);
  // No false positive when bigrams exist only in separate places
  await h.machine("/api/events", { body: { from: "noob@studio", kind: "notice", ref: "T-0118", text: "登录完成，然后录测一次，最后测试通过" } });
  expect((await h.owner(`/api/search?q=${encodeURIComponent("登录测试")}`)).json.messages.map((m: any) => m.ref)).toEqual(["T-0117"]);

  // Capped at 20 newest messages
  for (let i = 1; i <= 25; i++) await h.machine("/api/events", { body: { from: "noob@h1", kind: "notice", ref: `T-${1000 + i}`, text: `batchcheck item ${i}` } });
  const capped = (await h.owner("/api/search?q=batchcheck")).json;
  expect(capped.messages.length).toBe(20);
  expect(capped.messages[0].ref).toBe("T-1025");
  expect(capped.messages[19].ref).toBe("T-1006");
});

test("GET /api/search: indexes uploaded text reports (title + first 8 KB) and drops pruned events/media from FTS", async () => {
  const h = await localHub();
  const tail = "x".repeat(9000) + "\nUNINDEXED_TAIL_TOKEN";
  const r1 = await uploadMedia(h.hub, MACHINE, "login-audit.md", `# 登录测试排查\n\n原因：session cookie 竞争导致偶发失败。\n${tail}`);
  expect(r1.status).toBe(200);
  // binary image is ignored by report indexing
  const img = await uploadMedia(h.hub, MACHINE, "shot.png", new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 1]), "image/png");
  expect(img.status).toBe(200);

  const hit = (await h.owner(`/api/search?q=${encodeURIComponent("登录 cookie")}`)).json;
  expect(hit.reports).toEqual([expect.objectContaining({ path: r1.json.url, title: "登录测试排查" })]);
  expect(hit.reports[0].line).toContain("session cookie");
  expect(hit.reports[0].ts).toBeTruthy();
  expect((await h.owner("/api/search?q=UNINDEXED_TAIL_TOKEN")).json.reports).toEqual([]);

  // Pruning old events removes them from FTS while keeping channel events searchable
  await h.machine("/api/events", { body: { from: "noob@h1", kind: "notice", ref: "T-0001", text: "ephemeral-prune-token" } });
  await h.machine("/api/events", { body: { from: "noob@h1", kind: "notice", channel: "website", text: "channel-keep-token" } });
  for (let i = 0; i < 6; i++) await h.machine("/api/events", { body: { from: "noob@h1", kind: "notice", text: `filler ${i}` } });
  expect((await h.owner("/api/search?q=ephemeral-prune-token")).json.messages.length).toBe(1);
  expect(h.hub.pruneEvents(4, 100)).toBeGreaterThan(0);
  expect((await h.owner("/api/search?q=ephemeral-prune-token")).json.messages).toEqual([]);
  expect((await h.owner("/api/search?q=channel-keep-token")).json.messages.length).toBe(1);

  // Pruning expired media removes it from media_docs_fts
  h.hub.sql.exec("UPDATE media_docs SET ts = '2020-01-01T00:00:00.000Z'");
  h.hub.pruneMedia(true);
  expect((await h.owner(`/api/search?q=${encodeURIComponent("登录 cookie")}`)).json.reports).toEqual([]);

  // /api/host/export never exports FTS virtual or shadow tables
  const exp = (await h.machine("/api/host/export")).json;
  expect(Object.keys(exp.tables).some((t) => t.includes("_fts"))).toBe(false);
});

test("GET /api/search: backfills pre-existing events in bounded newest-first steps and never runs again once done", async () => {
  const h = await localHub();
  // Insert pre-FTS rows directly into `events`, bypassing append()
  const total = BACKFILL_BATCH * 2 + 12;
  for (let i = 1; i <= total; i++) {
    const ev = { id: `old-${i}`, ts: new Date(Date.parse("2026-12-01T00:00:00Z") + i * 1000).toISOString(), from: "noob@h1", kind: "notice", ref: `T-${String(i).padStart(4, "0")}`, text: `legacy-${i} 旧消息${i}` };
    h.hub.sql.exec("INSERT INTO events (ts, json, ref) VALUES (?, ?, ?)", ev.ts, JSON.stringify(ev), ev.ref);
  }
  // Step 1: only newest BACKFILL_BATCH are indexed; oldest row is not indexed yet
  expect((await h.owner(`/api/search?q=legacy-${total}`)).json.messages.length).toBe(1);
  expect(h.hub.get("events_fts_cursor")).toMatchObject({ before: total - BACKFILL_BATCH + 1 });
  expect(h.hub.get("events_fts_cursor").done).toBeUndefined();
  // Step 2: next BACKFILL_BATCH
  expect((await h.owner(`/api/search?q=legacy-${total - BACKFILL_BATCH}`)).json.messages.length).toBe(1);
  expect(h.hub.get("events_fts_cursor").done).toBeUndefined();
  // Step 3: remaining 12 rows -> done
  expect((await h.owner("/api/search?q=legacy-1")).json.messages.length).toBe(1);
  expect(h.hub.get("events_fts_cursor")).toEqual({ before: 0, done: true });

  // Once done, searching never scans events for backfill again
  const readBefore = h.hub.usage.rowsRead;
  expect((await h.owner("/api/search?q=no-such-term-xyz")).json.messages).toEqual([]);
  // At most a tiny handful of FTS lookup reads (never scanning all 112 events)
  expect(h.hub.usage.rowsRead - readBefore).toBeLessThan(10);

  // Query plan uses the FTS5 virtual table index (no table scan of events, no temp sort for ORDER BY rowid DESC)
  const plan = JSON.stringify(h.hub.sql.exec("EXPLAIN QUERY PLAN SELECT rowid FROM events_fts WHERE events_fts MATCH ? ORDER BY rowid DESC LIMIT 60", '"旧消"').toArray());
  expect(plan).toContain("VIRTUAL TABLE INDEX");
  expect(plan).not.toContain("TEMP B-TREE");
});

test("a copy of another Worker indexes the messages it brought, though its search was finished there", async () => {
  const from = await localHub(), to = await localHub();
  await from.machine("/api/events", { body: { from: "noob@h1", kind: "notice", text: "copied-message-token" } });
  expect((await from.owner("/api/search?q=copied-message-token")).json.messages).toHaveLength(1);
  for (const table of ["events", "kv"]) { // the order of scripts/cloud-copy.sh
    const { rows } = (await from.machine(`/api/host/export?table=${table}`)).json;
    expect((await to.machine("/api/host/import", { body: { table, rows, reset: true } })).status).toBe(200);
  }
  expect((await to.owner("/api/search?q=copied-message-token")).json.messages).toHaveLength(1);
});
