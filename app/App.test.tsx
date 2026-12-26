// The app as a whole: signing in, starting, staying up.
import { describe, expect, open, test } from "nsh/test";
import { URL, STORAGE, ts, events, status, hub, go, auth, newLog } from "./testing";

describe("login", () => {
  test("email and authenticator codes log in and keep the session", async () => {
    const log = newLog();
    const app = await open("./App.tsx", { network: { ...hub([]), ...auth(log) } });
    await app.waitFor("id:send-code");
    await app.clear("id:url");
    await app.type("id:url", "hub.test:8787/");
    await app.type("id:email", "ceo@example.com");
    expect(app.shows("Agree and send code")).toBe(true); // the notice beside it names the AI services the words reach
    await app.press("id:privacy");
    expect(app.openedUrls()).toEqual(["https://lvtomatoj.github.io/noob/privacy/"]);
    await app.press("id:send-code");
    await app.waitFor("id:code");
    expect(log.starts).toEqual([{ email: "ceo@example.com" }]);
    expect(app.shows("text:/Resend \\(\\d+s\\)/")).toBe(true);
    await app.type("id:totp", "654321");
    await app.type("id:code", "AB12CD34"); // submits only with both factors
    await app.waitFor("id:today");
    expect(log.verifies).toEqual([{ email: "ceo@example.com", code: "AB12CD34", totp: "654321" }]);
    expect(app.storage()["hub.token"]).toBe("sess");
    expect(app.storage()["hub.url"]).toBe(URL);
    expect(app.storage()["hub.email"]).toBe("ceo@example.com");
  });

  test("it starts in the language of the device, until one is picked", async () => {
    const zh = await open("./App.tsx", { locale: "zh-Hans-CN" }), en = await open("./App.tsx", { locale: "zh-Hans-CN", storage: { "hub.lang": "en" } });
    await zh.waitFor("同意并发送验证码");
    await en.waitFor("Agree and send code");
  });

  test("served by the hub: no address field; a pasted code with spaces works", async () => {
    const log = newLog();
    const app = await open("./App.tsx", {
      host: { handlers: { page: { origin: URL } } },
      storage: { "hub.email": "ceo@example.com" },
      network: { ...hub([]), ...auth(log) },
    });
    await app.waitFor("id:send-code");
    expect([app.shows("id:url"), app.shows("id:privacy")]).toEqual([false, false]);
    expect(app.value("id:email")).toBe("ceo@example.com");
    await app.submit("id:email");
    await app.waitFor("id:code");
    await app.type("id:totp", "654321");
    await app.paste("id:code", { text: "AB12 CD34" });
    await app.waitFor("id:today");
  });

  test("a wrong code, rate limits and no email configured are explained", async () => {
    const log = newLog();
    const app = await open("./App.tsx", { host: { handlers: { page: { origin: URL } } }, network: { ...hub([]), ...auth(log) } });
    await app.type("id:email", "ceo@example.com");
    await app.press("id:send-code");
    await app.type("id:totp", "654321");
    await app.type("id:code", "00000000");
    await app.waitFor("bad code");
    expect(app.value("id:code")).toBe("00000000");
    // OtpInput keeps the caret at the end (Select All collapses to it), so a
    // user empties it one Backspace per cell, as here.
    for (let i = 0; i < 8; i++) await app.keyboard.press("backspace");
    expect(app.value("id:code")).toBe("");
    await app.type("id:code", "AB12CD34");
    expect(app.value("id:totp")).toBe("");
    await app.type("id:totp", "654321");
    await app.waitFor("id:today");

    const limited = await open("./App.tsx", { host: { handlers: { page: { origin: URL } } }, network: auth(newLog(), { start: 429 }) });
    await limited.type("id:email", "ceo@example.com");
    await limited.press("id:send-code");
    await limited.waitFor("text:/请求太频繁/");

    const noMail = await open("./App.tsx", { host: { handlers: { page: { origin: URL } } }, network: auth(newLog(), { start: 503 }) });
    await noMail.type("id:email", "ceo@example.com");
    await noMail.press("id:send-code");
    await noMail.waitFor("text:/can’t send email yet/");
  });

  test("the server's own reason is shown; only what is no Noob server is called that", async () => {
    let start: object = { status: 502, body: { error: "Sending the code email failed, try again later" } };
    const app = await open("./App.tsx", { host: { handlers: { page: { origin: URL } } }, network: {
      [`POST ${URL}/api/auth/start`]: () => start, [`POST ${URL}/api/auth/verify`]: { status: 403, body: { error: "ip_blocked", ip: "203.0.113.7", message: "" } },
    } });
    await app.type("id:email", "ceo@example.com");
    await app.press("id:send-code");
    await app.waitFor("Sending the code email failed, try again later");
    start = { status: 404, body: { error: "not found" } };
    await app.press("id:send-code");
    await app.waitFor("text:/may not be a Noob server/");
    start = { body: { ok: true } };
    await app.press("id:send-code");
    await app.type("id:totp", "654321");
    await app.type("id:code", "AB12CD34");
    await app.waitFor("text:/public IP 203.0.113.7 isn't on the allow-list/");
  });

  test("back from the code step, the same email returns to the code already sent; another gets its own", async () => {
    const log = newLog();
    const app = await open("./App.tsx", { host: { handlers: { page: { origin: URL } } }, clock: {}, network: auth(log) });
    const send = async (email?: string) => { if (email) { await app.clear("id:email"); await app.type("id:email", email); } await app.press("id:send-code"); await app.waitFor("id:code"); };
    await send("ceo@example.com");
    await app.press("label:Use another email");
    await send();
    expect(log.starts.length).toBe(1);
    await app.press("label:Use another email");
    await send("cto@example.com");
    expect(log.starts.length).toBe(2);
    await app.press("label:Use another email");
    await app.clock!.runFor(61_000); // it may be sent again
    await send();
    expect(log.starts.length).toBe(3);
  });

  test("an unreachable server is told apart", async () => {
    const app = await open("./App.tsx", { network: {} });
    await app.clear("id:url");
    await app.type("id:url", "nowhere.test:1");
    await app.type("id:email", "ceo@example.com");
    await app.press("id:send-code");
    await app.waitFor("text:/Can’t reach/");
  });

  test("a 401 sends you back to the login", async () => {
    const app = await open("./App.tsx", {
      storage: STORAGE,
      network: { [`GET ${URL}/api/feed`]: { status: 401 }, [`GET ${URL}/api/status`]: { status: 401 } },
    });
    await app.waitFor("Your session expired. Please sign in again.");
    expect(app.storage()["hub.token"]).toBe(undefined);
  });
});

describe("the end of a session", () => {
  const desk = { width: 1280, height: 860, platform: "macos" as const, storage: { ...STORAGE, "hub.email": "ceo@example.com" }, clock: {} };
  type App = Awaited<ReturnType<typeof open>>;
  const signIn = async (app: App, email: string) => {
    await app.waitFor("id:email");
    await app.clear("id:email");
    await app.type("id:email", email);
    await app.press("id:send-code");
    await app.waitFor("id:totp");
    await app.type("id:totp", "654321");
    await app.type("id:code", "AB12CD34");
    await app.waitFor("id:sidebar");
    await app.clock!.runFor(100);
  };

  test("a session that ran out keeps what was handed over and half written, for the same account alone", async () => {
    let over = false;
    const posts: { text: string }[] = [], ok = hub(posts), say = `POST ${URL}/api/messages`;
    const app = await open("./App.tsx", { ...desk, network: { ...ok, ...auth(newLog()), [say]: (r: { body?: string | null }) => (over ? { status: 401, body: {} } : (ok as any)[say](r)) } });
    await go(app, "chat");
    await app.type("id:composer", "half a thought");
    await app.keyboard.press("mod+n");
    await app.type("id:ask >> id:composer", "check the links");
    await app.keyboard.press("mod+enter");
    await app.waitFor("id:ask-sent");
    over = true;
    await app.clock!.runFor(5100);
    await app.waitFor("Your session expired. Please sign in again.");
    over = false;
    await signIn(app, "other@example.com");
    expect(app.shows("id:ask")).toBe(false);
    await go(app, "chat");
    expect(app.value("id:composer")).toBe("");
    over = true;
    await app.type("id:composer", "x");
    await app.keyboard.press("mod+enter");
    await app.clock!.runFor(5100);
    over = false;
    await signIn(app, "CEO@example.com");
    await app.waitFor("id:ask");
    expect(app.value("id:ask >> id:composer")).toBe("check the links");
    await app.press("id:ask >> id:send");
    await app.press("id:ask-close");
    await go(app, "chat");
    expect(app.value("id:composer")).toBe("half a thought");
    await app.clock!.runFor(8000);
    expect(posts.map((p) => p.text)).toEqual(["check the links"]);
  });

  test("signing out sends what was just said first, and asks when that cannot be", async () => {
    for (const fails of [false, true]) {
      const log = newLog(), posts: { text: string }[] = [];
      const app = await open("./App.tsx", { ...desk, network: { ...hub(posts), ...auth(log), ...(fails ? { [`POST ${URL}/api/messages`]: { status: 500, body: {} } } : {}) } });
      await go(app, "chat");
      await app.type("id:composer", "看一下日志");
      await app.submit("id:composer");
      await go(app, "settings");
      await app.press("id:settings-tab-account");
      app.onDialog((d) => (d.title === "Sign out?" ? "Sign out" : d.title === "1 not sent yet" ? "Stay" : null));
      await app.press("id:logout");
      await app.waitFor(fails ? "id:sent-note >> text:Not sent: 看一下日志" : "id:email");
      expect(log.logouts).toBe(fails ? 0 : 1);
      expect(posts.map((p) => p.text)).toEqual(fails ? [] : ["看一下日志"]);
    }
  });

  test("a restart into an update asks about what could not be sent, and gives its words back", async () => {
    let kept: string | undefined;
    const app: App = await open("./App.tsx", { ...desk, network: { ...hub([]), [`POST ${URL}/api/messages`]: { status: 500, body: {} } }, modules: { "nsh/updater": {
      shellInfo: { version: "0.3.18", build: 18, nshVersion: "0.5.0", packages: true }, runningPackage: null, checkForPackage: () => ({ version: "0.3.19", build: 19 }), downloadPackage: () => {}, checkForUpdate: () => null,
      restartToPackage: () => { kept = app.storage()["hub.drafts"]; },
    } } });
    await go(app, "chat");
    await app.press("id:other-D-0001");
    await app.type("id:composer", "先等一周");
    await app.submit("id:composer");
    await app.clock!.runFor(5100);
    app.onDialog((d) => (d.title === "1 not sent yet" ? "Go on anyway" : null));
    await app.press("id:app-update");
    await app.clock!.runFor(1000);
    await app.waitFor("id:reply-chip"); // this restart did not come: the words are in their field
    expect(app.value("id:composer")).toBe("先等一周");
    const again = await open("./App.tsx", { ...desk, storage: { ...desk.storage, "hub.drafts": kept! }, network: hub([]) });
    await go(again, "chat");
    await again.waitFor("id:reply-chip");
    expect(again.value("id:composer")).toBe("先等一周");
  });

  test("the notification that started the app is opened once, not again by the next session", async () => {
    let over = false;
    const network = { ...hub([]), ...auth(newLog()), [`GET ${URL}/api/status`]: () => (over ? { status: 401, body: {} } : { body: status }), [`GET ${URL}/api/feed?*`]: () => (over ? { status: 401, body: {} } : { body: { events: [] } }) };
    const app = await open("./App.tsx", { ...desk, host: { handlers: { page: { origin: URL, ref: "T-0007" }, pushState: () => null, setSession: {}, setBadge: {}, clearNotifications: {}, vibrate: {} } }, network });
    await app.clock!.runFor(100);
    await app.waitFor("id:page-task");
    over = true;
    await app.clock!.runFor(4000);
    await app.waitFor("Your session expired. Please sign in again.");
    over = false;
    await signIn(app, "ceo@example.com");
    expect(app.shows("id:page-task")).toBe(false);
  });
});

describe("the connection", () => {
  const phone = { width: 390, height: 844, platform: "ios" as const };
  test("a dropped connection stays quiet until reconnecting keeps failing", async () => {
    const app = await open("./App.tsx", { ...phone, storage: STORAGE, network: hub([]) }); // the feed answers, the live connection does not
    await app.waitFor("1 waiting for you");
    expect(app.shows("text:/Lost connection/")).toBe(false);
    await app.waitUntil(() => app.shows("text:/Lost connection/"), { timeout: 30_000 });
    expect(app.shows("id:offline-today")).toBe(true);
    expect(app.shows("No answers can leave now")).toBe(false); // requests still arrive
  });

  test("a server that cannot be reached is tried ever more slowly, and at once when the app comes to the front", async () => {
    const app = await open("./App.tsx", { ...phone, storage: STORAGE, network: hub([]), clock: {} });
    await app.waitFor("id:today");
    const tries = () => app.requests().filter((r) => r.url.includes("/api/feed")).length;
    await app.clock!.runFor(3_600_000);
    expect(tries()).toBeLessThan(50); // 1200 at the first pace
    const before = tries();
    await app.setLifecycle("background");
    await app.setLifecycle("active");
    await app.clock!.runFor(100);
    expect(tries()).toBeGreaterThan(before);
  });

  const kept = (url = URL) => ({ [`hub.last:${url}`]: JSON.stringify({ at: "2026-01-02T09:27:00", status, events }) });
  test("without a connection the app opens with what it last knew and says until when; connecting brings the present", async () => {
    let up = false;
    const get = (body: unknown) => () => (up ? { body } : { error: "offline" });
    const network = { [`GET ${URL}/api/feed`]: get({ events }), [`GET ${URL}/api/feed?*`]: get({ events: [] }), [`GET ${URL}/api/status`]: get(status) };
    const app = await open("./App.tsx", { ...phone, storage: { ...STORAGE, ...kept() }, network });
    await app.waitFor("text:/Jan 2.* 09:27/");
    expect(app.shows("要不要升级依赖？")).toBe(true);
    expect(app.shows("No answers can leave now")).toBe(true);
    expect(app.shows("id:first-yes")).toBe(false);
    // the card opens and can be read, its answers are off; in the chat one is refused with the reason, not lost later
    await app.press("id:waits-D-0001");
    await app.waitFor("id:opt-D-0001-B");
    expect(app.enabled("id:opt-D-0001-B")).toBe(false);
    await app.press("id:back");
    await go(app, "chat");
    await app.press("id:opt-D-0001-B");
    await app.waitFor("id:offline-note");
    expect(app.shows("id:sent-note")).toBe(false);
    await go(app, "today");
    up = true;
    await app.press("id:reconnect");
    await app.waitFor("id:first-yes");
    expect(app.shows("id:offline-today")).toBe(false);
  });

  test("what was kept of one server is never shown for another, and signing out forgets it", async () => {
    const app = await open("./App.tsx", { ...phone, storage: { ...STORAGE, ...kept("http://other.test") }, network: {} });
    await app.waitFor("id:offline-today");
    expect(app.shows("要不要升级依赖？")).toBe(false);
    const out = await open("./App.tsx", { ...phone, storage: { ...STORAGE, ...kept(), [`hub.search:${URL}`]: "{}" }, network: { [`GET ${URL}/api/feed`]: { status: 401 }, [`GET ${URL}/api/status`]: { status: 401 } } });
    await out.waitFor("id:sign-in");
    await out.waitUntil(() => [`hub.last:${URL}`, `hub.search:${URL}`].every((k) => out.storage()[k] === undefined));
  });

  test("an app signed in at the server's former address goes on at the new one, with what was read", async () => {
    const to = "https://noob.lvtomatoj.stream", from = "https://noop.lvtomatoj.stream", read = JSON.stringify({ through: ts(1), ids: [], marked: [] });
    const network = Object.fromEntries(Object.entries(hub([])).map(([k, v]) => [k.replace(URL, to), v]));
    const app = await open("./App.tsx", { ...phone, storage: { ...STORAGE, "hub.url": from, [`hub.read:${from}`]: read }, network });
    await app.waitFor("id:today");
    expect(app.storage()["hub.url"]).toBe(to);
    expect(app.storage()["hub.token"]).toBe("tok");
    expect(app.storage()[`hub.read:${to}`]).toBeTruthy();
  });

  test("cold startup issues one GET each for /api/feed, /api/status, and /api/channels even when /api/status is slow", async () => {
    let feeds = 0, statuses = 0, channels = 0;
    const app = await open("./App.tsx", {
      storage: STORAGE,
      width: 1200,
      height: 800,
      platform: "macos",
      clock: {},
      network: {
        ...hub([]),
        [`GET ${URL}/api/feed`]: () => { feeds++; return { body: { events: [] } }; },
        [`GET ${URL}/api/feed?*`]: () => { feeds++; return { body: { events: [] } }; },
        [`GET ${URL}/api/status`]: () => { statuses++; return { delay: 300, body: status }; },
        [`GET ${URL}/api/channels`]: () => { channels++; return { body: { channels: [] } }; },
      },
    });
    await app.clock!.runFor(600);
    await app.waitFor("id:sidebar");
    expect(feeds).toBe(1);
    expect(statuses).toBe(1);
    expect(channels).toBe(1);
  });
});
