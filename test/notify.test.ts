import { expect, test } from "bun:test";
import { inQuiet, notificationFor } from "../app/notify";

test("Slack and Discord bot and webhook notifications suppress previews of single-use links", () => {
  // Other suites replace notify with a mock. Exercise the real sender in its own throwaway home.
  const proc = Bun.spawnSync([process.execPath, "--preload", "./test/preload.ts", "--eval", `
    import { notify } from "./src/notify";
    const posts = [];
    globalThis.fetch = async (url, { body }) => {
      posts.push(JSON.parse(body instanceof FormData ? body.get("payload_json") : body));
      return Response.json({ ok: true, ts: "1", id: "2" });
    };
    const link = "https://example.org/export/once";
    await notify(link, { notify: { slack_bot_token: "s", slack_channel: "C", discord_bot_token: "d", discord_channel: "1" } });
    await notify(link, { notify: { slack_webhook: "https://example.org/slack", discord_webhook: "https://example.org/discord" } });
    console.log(JSON.stringify(posts));
  `], { stdout: "pipe", stderr: "pipe" });
  expect(proc.stderr.toString()).toBe("");
  expect(proc.exitCode).toBe(0);
  const link = "https://example.org/export/once";
  const slack = { text: link, unfurl_links: false, unfurl_media: false }, discord = { content: link, flags: 4 };
  expect(JSON.parse(proc.stdout.toString())).toEqual([{ ...slack, channel: "C" }, discord, slack, discord]);
});

const at = (hm: string) => new Date(`2026-11-05T${hm}:00Z`);
const quiet = { start: "22:00", end: "08:00" };

test("quiet hours are read in both the app's shape and a hand-written range", () => {
  for (const range of [quiet, "22:00-08:00"]) {
    expect(inQuiet(range, "UTC", at("23:30"))).toBe(true);
    expect(inQuiet(range, "UTC", at("07:59"))).toBe(true);
    expect(inQuiet(range, "UTC", at("08:00"))).toBe(false);
  }
  expect(inQuiet(null, "UTC", at("23:30"))).toBe(false);
  expect(inQuiet(quiet, "Asia/Shanghai", at("23:30"))).toBe(true); // 07:30 there
  expect(inQuiet(quiet, "Asia/Shanghai", at("01:00"))).toBe(false); // 09:00 there
});

test("quiet hours hold back all but logins and urgent decisions", () => {
  const prefs = { quiet_hours: quiet, tz: "UTC" };
  const now = at("23:30");
  expect(notificationFor({ kind: "decision", text: "merge?" }, prefs, now)).toBe(null);
  expect(notificationFor({ kind: "decision", text: "merge?", priority: "urgent" }, prefs, now)?.title).toBe("Needs your call");
  expect(notificationFor({ kind: "login", text: "code" }, prefs, now)?.title).toBe("Login reminder");
});

test("the settings' switches reach their kinds, notices being the results", () => {
  const off = (kind: string) => ({ kinds: { [kind]: false } });
  expect(notificationFor({ kind: "notice", from: "lead@mac", text: "done" }, off("result"))).toBe(null);
  expect(notificationFor({ kind: "decision", text: "merge?" }, off("decision"))).toBe(null);
  expect(notificationFor({ kind: "notice", from: "lead@mac", text: "done" }, off("decision"))?.body).toBe("done");
});

test("the owner's own words and the hub's housekeeping never notify", () => {
  expect(notificationFor({ kind: "owner", text: "hi" }, {})).toBe(null);
  expect(notificationFor({ kind: "system", text: "x" }, {})).toBe(null);
  expect(notificationFor({ kind: "notice", from: "hub@mac", text: "x" }, {})).toBe(null);
});

test("the body is plain and short", () => {
  const body = notificationFor({ kind: "decision", text: `*merge* \`#1\` [pr](https://x.test/1) ${"y".repeat(200)}` }, {})!.body;
  expect(body.startsWith("merge 1 pr y")).toBe(true);
  expect(body.length).toBe(140);
});

test("notify() preserves login ref, urgent priority and similar; Worker lets login and urgent decisions through quiet hours", async () => {
  const { existsSync, readFileSync, rmSync, writeFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { DATA } = await import("../src/core");
  const { notify } = await import("../src/notify");
  const { feed } = await import("../src/server");
  const { localHub } = await import("./hub-local");
  const feedFile = join(DATA, "..", "feed", `${new Date().toLocaleDateString("sv-SE")}.jsonl`);
  const prevFeed = existsSync(feedFile) ? readFileSync(feedFile) : undefined;
  const cfg = { fleet: { primary: "studio" }, host: { name: "studio" } } as any;
  let loginEv: any, decEv: any;
  try {
    await notify("sign in link", cfg, { kind: "login", ref: "L-0042" });
    const sim = [{ id: "D-0010", question: "Roll back?", answer: "A: Yes", at: "2026-12-20T10:00:00Z" }];
    await notify("roll back now?", cfg, { kind: "decision", ref: "D-0042", priority: "urgent", from: "Noob@studio", similar: sim });
    const evs = feed("", 50);
    loginEv = evs.find((e) => e.ref === "L-0042")!;
    decEv = evs.find((e) => e.ref === "D-0042")!;
    expect(loginEv).toMatchObject({ kind: "login", ref: "L-0042" });
    expect(decEv).toMatchObject({ kind: "decision", ref: "D-0042", priority: "urgent", similar: sim });
  } finally {
    if (prevFeed) writeFileSync(feedFile, prevFeed);
    else rmSync(feedFile, { force: true });
  }

  // Worker push rules under quiet hours covering the current UTC clock
  const h = await localHub();
  const hh = (d: Date) => d.toISOString().slice(11, 16);
  const nowMs = Date.now();
  const quietNow = { start: hh(new Date(nowMs - 3600_000)), end: hh(new Date(nowMs + 3600_000)) };
  await h.owner("/api/settings", { method: "PUT", body: { notify_prefs: { kinds: { decision: true, login: true, result: true }, quiet_hours: quietNow, tz: "UTC" } } });
  expect(h.hub.notification({ id: "1", ts: "", from: "Noob@studio", kind: "decision", ref: "D-0041", text: "normal?" })).toBeNull();
  expect(h.hub.notification(decEv as any)).toMatchObject({ urgency: "high", payload: { kind: "decision", ref: "D-0042", url: "/?ref=D-0042", tag: "D-0042" } });
  expect(h.hub.notification(loginEv as any)).toMatchObject({ urgency: "high", payload: { kind: "login", ref: "L-0042", url: "/?ref=L-0042", tag: "L-0042" } });
  // turning off login in settings still silences login pushes
  await h.owner("/api/settings", { method: "PUT", body: { notify_prefs: { kinds: { login: false } } } });
  expect(h.hub.notification(loginEv as any)).toBeNull();
});
