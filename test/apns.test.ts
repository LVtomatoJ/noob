// Pushes to the iPhone app (cloud/src/apns.ts): who gets one, what Apple is sent, and answering a card from it.
import { afterAll, beforeEach, expect, test } from "bun:test";
import { cardToken, letters, providerToken } from "../cloud/src/apns";
import { localHub } from "./hub-local";

const PHONE = "ab".repeat(32), PHONE2 = "cd".repeat(32);
const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
const pem = `-----BEGIN PRIVATE KEY-----\n${Buffer.from(await crypto.subtle.exportKey("pkcs8", pair.privateKey)).toString("base64").replace(/.{64}/g, "$&\n")}\n-----END PRIVATE KEY-----\n`;
const KEYS = { APNS_KEY: pem, APNS_KEY_ID: "KEY1234567", APNS_TEAM_ID: "TEAM123456" };

type Sent = { url: string; headers: Record<string, string>; body: any };
let sent: Sent[] = [], reply = () => new Response(null, { status: 200 });
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: string, init: any) => { sent.push({ url, headers: init.headers, body: JSON.parse(init.body) }); return reply(); }) as any;
afterAll(() => { globalThis.fetch = realFetch; });
beforeEach(() => { sent = []; reply = () => new Response(null, { status: 200 }); });

const settle = () => Bun.sleep(20); // the push runs after the request that caused it
const rows = (h: any) => h.hub.sql.exec("SELECT endpoint, session FROM push_subs ORDER BY endpoint").toArray();
const card = (h: any, over: Record<string, unknown> = {}) => h.machine("/api/events", { body: { id: `e${Math.random()}`, from: "studio", kind: "decision", ref: "D-0001", text: "Merge the change into **main**?", options: ["A: Merge it now", "B: Wait for the review"], ...over } });
async function hubWithPhone(env: Record<string, string> = KEYS) {
  const h = await localHub(":memory:", env);
  expect((await h.owner("/api/push/phone", { body: { token: PHONE, device_label: "iPhone" } })).json).toEqual({ ok: true, ready: "APNS_KEY" in env });
  return h;
}

test("the provider token is an ES256 JWT with the key and the team, also from a key pasted in one line", async () => {
  for (const key of [pem, pem.replace(/\n/g, "\\n")]) {
    const [head, claims, sig] = (await providerToken({ key, keyId: "KEY1234567", team: "TEAM123456" }, 1_800_000_000_500)).split(".");
    const open = (s: string) => JSON.parse(Buffer.from(s, "base64url").toString());
    expect(open(head)).toEqual({ alg: "ES256", kid: "KEY1234567" });
    expect(open(claims)).toEqual({ iss: "TEAM123456", iat: 1_800_000_000 });
    expect(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, pair.publicKey, Buffer.from(sig, "base64url"), new TextEncoder().encode(`${head}.${claims}`))).toBe(true);
  }
});

test("a phone has one row per login, moves with its login and goes with it", async () => {
  const h = await hubWithPhone();
  await h.owner("/api/push/phone", { body: { token: PHONE2.toUpperCase() } });
  expect(rows(h).map((r: any) => r.endpoint)).toEqual([`apns:${PHONE2}`]); // Apple gave the phone a new token
  const next = await h.hub.newSession("owner@example.com", "test");
  await h.call(next, "/api/push/phone", { body: { token: PHONE2 } });
  expect(rows(h)).toHaveLength(1);
  await h.owner("/api/push/unsubscribe", { body: { endpoint: `apns:${PHONE2}` } }); // no longer this login's
  expect(rows(h)).toHaveLength(1);
  await h.call(next, "/api/auth/logout", { body: {} });
  expect(rows(h)).toEqual([]);
  expect((await h.owner("/api/push/phone", { body: { token: "../../x" } })).status).toBe(400);
  expect((await h.machine("/api/push/phone", { body: { token: PHONE } })).status).toBe(403);
});

test("a card reaches the phone once, with its options, a badge and buttons", async () => {
  const h = await hubWithPhone();
  await card(h); await settle();
  expect(sent).toHaveLength(1);
  const [{ url, headers, body }] = sent;
  expect(url).toBe(`https://api.push.apple.com/3/device/${PHONE}`);
  expect(headers).toMatchObject({ "apns-topic": "com.lvtomatoj.noop", "apns-push-type": "alert", "apns-priority": "10", "apns-collapse-id": "D-0001" });
  expect(headers.authorization).toMatch(/^bearer [\w-]+\.[\w-]+\.[\w-]+$/);
  expect(body.aps).toEqual({ alert: { title: "Needs your call", body: "Merge the change into main?\nA: Merge it now\nB: Wait for the review" }, badge: 0, "thread-id": "D-0001", category: "noob.AB" });
  expect(body).toMatchObject({ ref: "D-0001", tag: "D-0001", answer: { url: "http://hub/api/push/answer" } });
  expect(JSON.stringify(body)).not.toContain(h.session);
  await card(h, { ref: "D-0002" }); await settle();
  expect(sent[1].headers.authorization).toBe(headers.authorization); // Apple refuses a new token for every push
  expect(JSON.stringify(h.hub.get("apns_token"))).not.toContain(headers.authorization.slice(7)); // sealed: a machine can export the storage
});

test("the longest card stays under Apple's 4096 bytes", async () => {
  const h = await hubWithPhone(), long = (c: string) => `${c}: ${"长".repeat(157)}`;
  await card(h, { text: "长".repeat(5000), options: [long("A"), long("B"), long("C")] }); await settle();
  expect(sent[0].body.aps.category).toBe("noob.ABC");
  expect(Buffer.byteLength(JSON.stringify(sent[0].body))).toBeLessThan(4096);
  await card(h, { ref: "D-0002", text: "Which one?", options: [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"].map(long) }); await settle();
  expect(sent[1].body.aps).toEqual({ alert: { title: "Needs your call", body: "Which one?" }, badge: 0, "thread-id": "D-0002" }); // too many for buttons: the app shows them
});

test("a notification offers each option whole, else by its short name, else not at all", async () => {
  const h = await hubWithPhone(), short = ["A: Merge it", "B: Wait"], exact = ["A: Merge now — merge at abc1234", "B: Wait"], long = [`A: Merge now — ${"and then the next thing ".repeat(8)}`, "B: Wait"], nameless = [`A: ${"and then the next thing ".repeat(8)}`, "B: Wait"];
  const web = (options: string[]) => (h.hub.notification({ kind: "decision", ref: "D-0003", text: "Merge?", options } as any)!.payload as any).options;
  expect([short, exact, long, nameless].map(web)).toEqual([short, ["A: Merge now", "B: Wait"], ["A: Merge now", "B: Wait"], []]);
  expect(web([`A: Merge — ${"and then the next thing ".repeat(8)}`, `B: merge — ${"and wait for the night ".repeat(8)}`])).toEqual([]); // alike: a press would be a guess
  await card(h, { options: exact }); await settle(); await card(h, { ref: "D-0002", options: long }); await settle(); await card(h, { ref: "D-0003", options: nameless }); await settle();
  expect(sent.map((s) => s.body.aps.category)).toEqual(["noob.AB", "noob.AB", undefined]);
  expect(sent.map((s) => s.body.aps.alert.body.split("\n")[1])).toEqual([exact[0], "A: Merge now", undefined]);
});

test("only two or three lettered options get buttons", () => {
  expect(letters(["A: yes", "B: no"])).toBe("AB");
  expect(letters(["A：好", "B. 不", " C : later"])).toBe("ABC");
  for (const o of [[], ["A: yes"], ["A: a", "B: b", "C: c", "D: d"], ["B: no", "A: yes"], ["1 yes", "2 no"]]) expect(letters(o)).toBe("");
});

test("the owner's rules hold: a kind switched off and quiet hours send nothing, an urgent card gets through", async () => {
  const h = await hubWithPhone();
  const prefs = (notify_prefs: unknown) => h.hub.set("settings", { current: { notify_prefs } });
  prefs({ kinds: { decision: false } }); await card(h); await settle();
  prefs({ quiet_hours: { start: "00:00", end: "23:59" }, tz: "UTC" });
  if (new Date().toISOString().slice(11, 16) !== "23:59") await card(h);
  await settle();
  expect(sent).toEqual([]);
  await card(h, { priority: "urgent" }); await settle();
  expect(sent).toHaveLength(1);
});

test("without the keys nothing is sent and the app hears it", async () => {
  const h = await hubWithPhone({});
  await card(h); await settle();
  expect((await h.owner("/api/push/test", { body: {} })).json).toEqual({ ok: true, sent: 0, removed: 0, total: 1, error: "push not configured" });
  expect(sent).toEqual([]);
});

test("a phone Apple says is gone is dropped, any other refusal keeps it and the test tells why", async () => {
  const h = await hubWithPhone(), said = console.error;
  console.error = () => {};
  try {
    reply = () => Response.json({ reason: "InvalidProviderToken" }, { status: 403 });
    expect((await h.owner("/api/push/test", { body: {} })).json).toMatchObject({ sent: 0, removed: 0, error: "Apple: HTTP 403 InvalidProviderToken" });
    expect(rows(h)).toHaveLength(1);
    for (const [status, reason] of [[410, "Unregistered"], [400, "BadDeviceToken"]] as const) {
      await h.owner("/api/push/phone", { body: { token: PHONE } });
      reply = () => Response.json({ reason }, { status });
      expect((await h.owner("/api/push/test", { body: {} })).json).toMatchObject({ sent: 0, removed: 1 });
      expect(rows(h)).toEqual([]);
    }
  } finally { console.error = said; }
});

test("a button answers its own card once, without a session", async () => {
  const h = await hubWithPhone();
  await card(h); await settle();
  const { token } = sent[0].body.answer, answer = (over: Record<string, unknown> = {}) => h.call("", "/api/push/answer", { body: { ref: "D-0001", answer: "A", token, ...over } });
  const said = () => h.hub.sql.exec("SELECT json FROM events").toArray().map((r: any) => JSON.parse(r.json)).filter((e: any) => e.kind === "owner").map((e: any) => [e.ref, e.text]);
  for (const over of [{ ref: "D-0002" }, { answer: "C" }, { answer: "AB" }, { answer: "" }, { token: `${token}x` }, { token: "" }, { token: token.replace(".AB.", ".ABC.") }]) expect((await answer(over)).status).toBe(401);
  expect(said()).toEqual([]);
  expect((await answer()).json).toEqual({ ok: true });
  expect((await answer()).status).toBe(200); // the phone tried again
  expect((await answer({ answer: "B" })).status).toBe(409);
  expect(said()).toEqual([["D-0001", "D-0001 A"]]);
});

test("a card's token ends with its time, its phone and its login, and the machine key cannot make one", async () => {
  const h = await hubWithPhone(), id = rows(h)[0].session as string;
  const answer = (token: string) => h.call("", "/api/push/answer", { body: { ref: "D-0001", answer: "A", token } }).then((r) => r.status);
  expect(await answer(await cardToken(pem, id, "D-0001", "AB", Date.now() - 1))).toBe(401);
  expect(await answer(await cardToken("machine-key", id, "D-0001", "AB"))).toBe(401);
  const good = await cardToken(pem, id, "D-0001", "AB");
  await h.owner("/api/push/unsubscribe", { body: { endpoint: `apns:${PHONE}` } });
  expect(await answer(good)).toBe(401);
  await h.owner("/api/push/phone", { body: { token: PHONE } });
  h.hub.sql.exec("UPDATE sessions SET last_seen = 0");
  expect(await answer(good)).toBe(401);
  h.hub.sql.exec("UPDATE sessions SET last_seen = ?", Date.now());
  expect(await answer(good)).toBe(200);
  expect((await h.machine("/api/push/answer", { body: { ref: "D-0001", answer: "B" } })).status).toBe(403);
});
