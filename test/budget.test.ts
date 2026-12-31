// Hard rule: Noob runs on Cloudflare's free plan (cloud/src/budget.ts, AGENTS.md). One simulated fleet day — three
// machines ticking every minute, three idle guest workers, each writing a heartbeat and journal lines and working through tasks — must stay
// under TARGET (a fifth of the free plan) in requests and rows written. Raising a pace or adding a sync round trip
// that breaks this needs a design change, not a bigger number here.
import { afterAll, beforeAll, expect, setSystemTime, test } from "bun:test";
import { appendFileSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GUEST_IDLE_MS, LAZY_PUSH_MS, PULL_MIN_MS, TARGET } from "../cloud/src/budget";
import { BACKFILL_BATCH, BACKFILL_DAILY_STEPS } from "../cloud/src/search";
import * as sync from "../src/sync";
import { runLogPath } from "../cloud/src/tools";
import { localHub } from "./hub-local";

const HOSTS = ["h1", "h2", "h3"], TASKS_PER_HOST = 40, DAY_MIN = 24 * 60;
/** Cloudflare bills index rows too: files (pk + rev index) and history (pk + path index) roughly triple SQLite's count. */
const INDEX_FACTOR = 3;
/** Traffic outside the files API on the same day (src/cloud.ts, app/App.tsx): dashboard pushes on every shape change
 *  plus one every ~15 min, two inbox reads per owner message, owner sends, socket pings at 1/20 of a request, and the
 *  owner app's status fetch on each reconnect. Each costs about two rows written where it writes at all. */
const CHANNEL_REQUESTS = (HOSTS.length * TASKS_PER_HOST * 2 + 1) * 3; // three owner clients, pushed membership changes only
/** Skills: before a run a machine asks for the catalogue (at most once a minute), and downloads a version once. */
const SKILL_REQUESTS = HOSTS.length * TASKS_PER_HOST * 2 + HOSTS.length * 10;
/** MCP: allow continuous use (one shared secrets lookup per machine per minute), a fresh launch and a 401
 *  recheck per task. Idle proxies make no requests. Reads write nothing unless a grant rotates: each of two
 *  10-minute grants is updated at most once per 400 seconds across the whole fleet, one row per grant. */
const MCP_REQUESTS = HOSTS.length * (DAY_MIN + TASKS_PER_HOST * 2);
const MCP_ROTATIONS = 2 * Math.ceil(DAY_MIN * 60 / 400);
// The primary relays up to 32 tiny stage frames per turn over its existing socket only while watched.
// Nothing while idle, no extra status fetches, history, or event rows regardless of the number of viewers.
const CHAT_REQUESTS = Math.ceil(50 * 32 / 20);
/** An Apple Watch: the count on its face is read once each half hour, and looking at the app 100 times a day costs two reads
 *  each (docs/watch.md). Neither writes a row. */
const WATCH_REQUESTS = 48 + 100 * 2;
/** The primary reads the Worker's feed only for somebody who looks (`cloudFeedSync` in src/cloud.ts): before each of 50 chat turns and
 *  in each lookup round of the longest kind of turn, for 60 typed questions in Ideas, and each half minute of two hours on calls. No row
 *  written, and nothing while nobody asks (test/cloud-feed.test.ts). */
const FEED_REQUESTS = 50 * 12 + 60 + 2 * 60 * 2;
const OTHER_REQUESTS = FEED_REQUESTS + WATCH_REQUESTS + SKILL_REQUESTS + CHANNEL_REQUESTS + CHAT_REQUESTS + (HOSTS.length * TASKS_PER_HOST * 2 + 96) + 50 * 3 + Math.ceil(DAY_MIN / 20) + 50;
/** Three guest workers running as services all day (src/guest.ts): one request per idle ask, and the Worker rewrites
 *  each guest's last_seen (no index on it) at most once a minute, so at most one row per ask. */
const GUESTS = 3, GUEST_ASKS = GUESTS * Math.ceil(DAY_MIN * 60_000 / GUEST_IDLE_MS);
// The receipt index only includes owner sends with client_id; fleet events add no index rows.
const RECEIPT_ROWS = 50;
// A new step log also enters files_live. At steady state one older log expires per new one (file and three indexes).
const LOG_ROWS = HOSTS.length * TASKS_PER_HOST * (1 + 4);
// Search: one row per event and two per uploaded report, and in the first days after an update an older hub's messages, at
// most BACKFILL_DAILY_STEPS steps a day (a row per message and the cursor).
const SEARCH_ROWS = 400 + 20 * 2 + BACKFILL_DAILY_STEPS * (BACKFILL_BATCH + 1);
const OTHER_ROWS = SEARCH_ROWS + RECEIPT_ROWS + (HOSTS.length * TASKS_PER_HOST * 2 + 96) * 2 + 50 * 6 + 2_000; // + events the fleet reports

/** Ideas (docs/ideas.md): 60 typed questions and two hours on calls, asked of the whole Worker as the apps and the primary do. */
async function ideasDay() {
  const { hub, owner, machine } = await localHub(), rows = () => Number(hub.sql.exec("SELECT total_changes() AS n").toArray()[0].n), before = rows();
  let clock = Date.parse("2026-11-07T08:00:00Z"), requests = 0, n = 0, seq = 0;
  const ok = async (r: Promise<{ status: number }>) => { requests++; expect((await r).status).toBe(200); };
  const post = (as: typeof owner, id: string, ...ops: unknown[]) => ok(as("/api/ideas", { body: { id, ops } }));
  /** The primary reads its inbox twice for what the owner did: the item, then that there is no more. */
  const heard = async () => { await ok(machine(`/api/host/inbox?after=${seq}`)); await ok(machine(`/api/host/inbox?after=${++seq}`)); };
  const frames = (k: number) => { requests += k / 20; }; // on the primary's socket: kept nowhere
  const said = (who: "me" | "noob") => ({ op: "said", line: { id: `line-${String(n++).padStart(5, "0")}`, at: new Date(clock).toISOString(), who, text: "Some words.", spoken: true } });
  const cards = () => ({ op: "cards", cards: [{ type: "stats", items: [{ label: "Parts", value: n }] }], now: 0 });
  try {
    for (let q = 0; q < 60; q++) {
      setSystemTime(clock += 3 * 60_000);
      const id = `typed-${String(q >> 2).padStart(4, "0")}`; // four questions in a talk
      await ok(owner("/api/ideas"));
      await post(owner, id, { op: "say", line: { id: `asked-${String(q).padStart(4, "0")}`, text: "How is it built?" } });
      await ok(owner(`/api/ideas/get?id=${id}`));
      await heard();
      frames(4);
      await post(machine, id, said("noob"));
      await post(machine, id, cards()); await post(machine, id, cards());
    }
    for (let c = 0; c < 12; c++) {
      const id = `call-${String(c).padStart(4, "0")}`;
      await post(owner, id, { op: "call", call: "call-0001", sdp: "v=0" });
      await heard();
      frames(2);
      for (let s = 0; s < 10 * 60; s += 15) {
        setSystemTime(clock += 15_000);
        await post(machine, id, said("me"), said("noob"), cards());
        if (s % 30 === 0) await post(machine, id, cards()); // what it looked up in between
      }
      await post(owner, id, { op: "hang", call: "call-0001" });
      await heard();
    }
  } finally { setSystemTime(); }
  // Measured in workerd: a talk that is spoken in is billed as 2 rows (it moves in the list), its cards alone as 1, a new one as 3,
  // an item in the inbox as 2 and taking it out as 1, the Worker's own counters as 2. So twice the rows changed is not too low.
  return { requests: Math.ceil(requests), rowsWritten: (rows() - before) * 2 };
}

let W = "", t: sync.Transport;
const saved = { ...sync.syncTiming };
beforeAll(async () => {
  W = mkdtempSync(join(tmpdir(), "noob-budget-"));
  // All hosts share this transport in one process; durability is irrelevant to billing.
  // Avoid thousands of disk fsyncs on macOS while exercising the same Worker SQL.
  t = await sync.fakeTransport(":memory:", "budget");
});
afterAll(() => { Object.assign(sync.syncTiming, saved); try { rmSync(W, { recursive: true, force: true }); } catch {} });

test("a fleet day stays under the free-plan target", async () => {
  let clock = Date.parse("2026-11-07T00:00:00Z");
  Object.assign(sync.syncTiming, { now: () => clock, pullMinMs: PULL_MIN_MS, lazyPushMs: LAZY_PUSH_MS });
  const dirs = Object.fromEntries(HOSTS.map((h) => { const d = join(W, h, "data"); mkdirSync(d, { recursive: true }); return [h, d]; }));
  const skill = (name: string) => ({ name, files: [{ path: "SKILL.md", text: `---\nname: ${name}\ndescription: Use when testing.\n---\nDo it.\n` }] });
  expect((await t("/api/skills/seed", { method: "POST", body: { skills: ["one", "two", "three"].map(skill) } }))?.status).toBe(200);
  const as = (h: string) => { sync.setSyncData(dirs[h]); sync.setTransport(t); return dirs[h]; };
  for (const [h, d] of Object.entries(dirs)) {
    mkdirSync(join(d, "channels"), { recursive: true });
    writeFileSync(join(d, "channels", `${h}-quality.md`), `---\nname: ${h} quality\ngoal: Reliability\nstatus: active\n---\n`);
  }
  const workAt = new Set(Array.from({ length: TASKS_PER_HOST }, (_, i) => Math.floor((i + 0.5) * DAY_MIN / TASKS_PER_HOST)));

  for (let minute = 0; minute < DAY_MIN; minute++) {
    for (const [i, h] of HOSTS.entries()) {
      const d = as(h);
      await sync.pull(); // the tick
      mkdirSync(join(d, "fleet", "hosts"), { recursive: true });
      writeFileSync(join(d, "fleet", "hosts", `${h}.json`), JSON.stringify({ host: h, seen: new Date(clock).toISOString(), busy: 0 }));
      mkdirSync(join(d, "journal"), { recursive: true });
      appendFileSync(join(d, "journal", "2026-11-07.md"), `- ${minute} [${h}] tick\n`);
      if (workAt.has(minute)) { // one task: claimed, then finished a little later in the same minute, as a quick task would
        const id = `T-${i}${String(minute).padStart(4, "0")}`;
        mkdirSync(join(d, "tasks", "active"), { recursive: true }); mkdirSync(join(d, "tasks", "done"), { recursive: true });
        writeFileSync(join(d, "tasks", "active", `${id}.md`), `---\nid: ${id}\nchannels: ${h}-quality\n---\nwork\n`);
        await sync.pull(); expect(await sync.commitPush(`claim ${id}`)).toBe(true);
        appendFileSync(join(d, "journal", "2026-11-07.md"), `- ${minute} [${h}] ✅ ${id}\n`);
        writeFileSync(join(d, "tasks", "active", `${id}.md`), `---\nid: ${id}\nchannels: ${h}-quality\nstatus: done\nskills_used: one@1, two@1, three@1\n---\nwork\n`);
        renameSync(join(d, "tasks", "active", `${id}.md`), join(d, "tasks", "done", `${id}.md`));
        mkdirSync(join(d, "fleet", "runlogs"), { recursive: true });
        writeFileSync(join(d, runLogPath(id)), JSON.stringify({ log: [{ at: new Date(clock).toISOString(), text: "Check", run: 0 }] }));
        await sync.pull(); expect(await sync.commitPush(`done ${id}`)).toBe(true);
      }
      await sync.commitPush("tick");
    }
    clock += 60_000;
  }

  expect((await t("/api/skills"))!.json.skills[0].uses).toBe(HOSTS.length * TASKS_PER_HOST); // the day did record its skill use
  const ideas = await ideasDay();
  console.log(`ideas: ${ideas.requests} requests, ~${ideas.rowsWritten} rows written`);
  const requests = t.meter!.requests + ideas.requests + OTHER_REQUESTS + GUEST_ASKS + MCP_REQUESTS;
  const rowsWritten = t.meter!.rowsWritten * INDEX_FACTOR + ideas.rowsWritten + LOG_ROWS + OTHER_ROWS + GUEST_ASKS + MCP_ROTATIONS;
  console.log(`fleet day: ${requests} requests (target ${TARGET.requests}), ~${rowsWritten} rows written (target ${TARGET.rowsWritten})`);
  expect(requests).toBeLessThanOrEqual(TARGET.requests);
  expect(rowsWritten).toBeLessThanOrEqual(TARGET.rowsWritten);
}, 1_200_000); // filesystem-bound (a lock + state write per simulated minute): ~2 min on an idle Mac, but 601-651 s
// measured on this host at load 100-370 with a 99%-full disk and 15-23 GB of swap in use, where the local lock/state
// writes stall. The 600 s guard rolled three valid releases back in one day; 1200 s keeps the same assertions and
// simulated day and only moves the wall-clock guard.
