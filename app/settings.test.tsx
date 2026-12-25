// Settings, notifications and voice input.
import { describe, expect, open, test } from "nsh/test";
import { URL, STORAGE, ts, events, status, prDecision, hub } from "./testing";

describe("settings", () => {
  /** Settings at Permissions, where every save is kept in `puts` and answered as the Worker does: a new `current` only. */
  async function permissions(puts: unknown[]) {
    const auto = { every: "30m", enabled: true, task: true, prompt: "Look.", clis: ["claude"], clis_own: null, autonomy: "onboarding", autonomy_own: null };
    let view = {
      current: {},
      effective: { autonomy: "onboarding", clis: ["claude"], max_parallel: 4, routines: [
        { ...auto, name: "links", desc: "Check links", autonomy: "autonomous", autonomy_own: "autonomous" },
        { ...auto, name: "triage", desc: "Sort the inbox" },
        { ...auto, name: "stock", desc: "Count the stock", project: "shop", autonomy: "assisted" }, // the level is its project's
      ] },
      options: { clis: [["claude"], ["codex", "claude"]], autonomy: ["onboarding", "assisted", "autonomous"] },
    };
    const app = await open("./App.tsx", {
      storage: STORAGE, width: 1200, height: 800, platform: "macos",
      network: {
        ...hub([]),
        [`GET ${URL}/api/settings`]: () => ({ body: view }),
        [`PUT ${URL}/api/settings`]: (r: { body?: string | null }) => {
          const p = JSON.parse(r.body!);
          puts.push(p);
          view = { ...view, current: { ...view.current, ...p } };
          return { body: view };
        },
        [`GET ${URL}/api/tasks?*`]: { body: { tasks: [], total: 0 } },
        [`GET ${URL}/api/files/read?*`]: { body: { path: "policies/autonomy.md", content: "Ask before a release.", version: 1, updated: ts(1) } },
      },
    });
    await app.press("id:user-menu");
    await app.press("id:settings");
    await app.press("id:settings-tab-permissions");
    await app.waitFor("id:choice-check-autonomy-onboarding");
    return app;
  }

  test("sets how far Noob goes by itself; an automation with its own level and the full policy open from there", async () => {
    const puts: unknown[] = [];
    const app = await permissions(puts);
    await app.press("id:autonomy-assisted");
    await app.waitUntil(() => puts.length === 1);
    expect(puts).toEqual([{ autonomy: { level: "assisted" } }]);
    await app.waitFor("id:choice-check-autonomy-assisted");
    expect(app.shows("id:choice-check-autonomy-onboarding")).toBe(false);
    expect(app.shows("id:own-level-triage")).toBe(false); // it follows the level of all work
    await app.press("id:own-level-links");
    await app.waitFor("id:level-links");
    await app.press("label:Back to Settings");
    await app.press("id:open-policy");
    await app.waitFor("Ask before a release.");
    await app.press("label:Back to Settings");
    await app.press("label:Back to Workbench");
    await app.waitFor("id:composer");
  });

  test("lists the automations whose level is their own, not those that follow their project", async () => {
    const app = await permissions([]);
    expect(app.shows("id:own-level-links")).toBe(true);
    expect(app.shows("id:own-level-stock")).toBe(false);
    // all work at the same level now: the automation still keeps its own
    await app.press("id:autonomy-autonomous");
    await app.waitFor("id:choice-check-autonomy-autonomous");
    expect(app.shows("id:own-level-links")).toBe(true);
  });

  test("picks how long images are kept", async () => {
    const puts: unknown[] = [];
    let view = { current: {} as Record<string, unknown>, effective: { agents: [], autonomy: "onboarding", routines: [], max_parallel: 2 }, options: { clis: [], autonomy: [] } };
    const app = await open("./App.tsx", {
      storage: STORAGE,
      width: 1200,
      height: 800,
      platform: "macos",
      network: {
        ...hub([]),
        [`GET ${URL}/api/settings`]: () => ({ body: view }),
        [`PUT ${URL}/api/settings`]: (r: { body?: string | null }) => {
          const p = JSON.parse(r.body!);
          puts.push(p);
          view = { ...view, current: { ...view.current, ...p } };
          return { body: view };
        },
      },
    });
    await app.press("id:user-menu");
    await app.press("id:settings");
    await app.press("id:settings-tab-storage");
    await app.waitFor("id:media-days-90");
    await app.press("id:media-days-30");
    await app.waitUntil(() => puts.length === 1);
    expect(puts).toEqual([{ media_days: 30 }]);
    expect(app.shows("text:14 days")).toBe(true);
  });
});

describe("notifications", () => {
  type Info = { supported: boolean; ios: boolean; standalone: boolean; permission: string; subscribed: boolean; endpoint: string | null; device: string };
  const device = (over: Partial<Info> = {}): Info => ({
    supported: true, ios: false, standalone: false, permission: "default", subscribed: false, endpoint: null, device: "Android · Chrome", ...over,
  });
  /** The browser host.js wraps (Notification, PushManager, the service worker), played by the test. */
  function browser(info: Info, permission = "granted") {
    let state = { ...info };
    return {
      page: { origin: URL },
      pushState: () => state,
      pushEnable: () => {
        state = { ...state, permission, subscribed: permission === "granted", endpoint: "https://push.test/e1" };
        return { permission, subscription: permission === "granted" ? { endpoint: "https://push.test/e1", keys: { p256dh: "k", auth: "a" } } : null, device: state.device };
      },
      pushDisable: () => {
        state = { ...state, subscribed: false };
        return { endpoint: "https://push.test/e1" };
      },
      setSession: {},
      setBadge: {},
      clearNotifications: {},
      vibrate: {},
    };
  }
  function server(log: { subs: unknown[]; unsubs: unknown[]; tests: number; puts: unknown[] }) {
    return {
      ...hub([]),
      [`GET ${URL}/api/push/vapid`]: { body: { publicKey: "BPublicKey" } },
      [`POST ${URL}/api/push/subscribe`]: (r: { body?: string | null }) => (log.subs.push(JSON.parse(r.body!)), { body: { ok: true } }),
      [`POST ${URL}/api/push/unsubscribe`]: (r: { body?: string | null }) => (log.unsubs.push(JSON.parse(r.body!)), { body: { ok: true } }),
      [`POST ${URL}/api/push/test`]: () => (log.tests++, { body: { ok: true } }),
      [`GET ${URL}/api/settings`]: { body: { current: {}, effective: { agents: [], autonomy: "assisted", routines: [], max_parallel: 2 }, options: { clis: [], autonomy: [] } } },
      [`PUT ${URL}/api/settings`]: (r: { body?: string | null }) => {
        const p = JSON.parse(r.body!);
        log.puts.push(p);
        return { body: { current: p, effective: { agents: [], autonomy: "assisted", routines: [], max_parallel: 2 }, options: { clis: [], autonomy: [] } } };
      },
    };
  }
  const newLog = () => ({ subs: [] as unknown[], unsubs: [] as unknown[], tests: 0, puts: [] as unknown[] });

  test("enable on this device, send a test, turn a kind off, set quiet hours", async () => {
    const log = newLog();
    const app = await open("./App.tsx", { storage: STORAGE, host: { handlers: browser(device()) }, network: server(log) });
    await app.press("id:settings-top");
    await app.press("id:settings-notify");
    await app.waitFor("id:push-enable");
    expect(app.texts()).toContain("Off");
    await app.press("id:push-enable");
    await app.waitUntil(() => log.subs.length === 1);
    expect(log.subs[0]).toEqual({ subscription: { endpoint: "https://push.test/e1", keys: { p256dh: "k", auth: "a" } }, device_label: "Android · Chrome" });
    await app.waitFor("id:push-test");
    await app.press("id:push-test");
    await app.waitUntil(() => log.tests === 1);
    await app.waitFor("id:settings-toast >> text:/Test notification sent/");
    expect(app.shows("id:push-note")).toBe(false);
    await app.press("id:notify-result");
    await app.waitUntil(() => log.puts.length === 1);
    const p = log.puts[0] as { notify_prefs: { kinds: Record<string, boolean>; quiet_hours: unknown; tz: string } };
    expect(p.notify_prefs.kinds).toEqual({ decision: true, menu: true, proposals: true, login: true, result: false });
    expect(p.notify_prefs.quiet_hours).toBe(null);
    await app.press("id:quiet-22:00-08:00");
    await app.waitUntil(() => log.puts.length === 2);
    expect((log.puts[1] as typeof p).notify_prefs).toMatchObject({ quiet_hours: { start: "22:00", end: "08:00" }, kinds: { result: false } });
    await app.press("id:push-disable");
    await app.waitUntil(() => log.unsubs.length === 1);
    expect(log.unsubs[0]).toEqual({ endpoint: "https://push.test/e1" });
  });

  test("a refused permission is explained", async () => {
    const app = await open("./App.tsx", { storage: STORAGE, host: { handlers: browser(device(), "denied") }, network: server(newLog()) });
    await app.press("id:settings-top");
    await app.press("id:settings-notify");
    await app.press("id:push-enable");
    await app.waitFor("text:/Notifications are blocked/");
  });

  test("iPhone in Safari: notification setup is in settings", async () => {
    const app = await open("./App.tsx", {
      storage: STORAGE,
      host: { handlers: browser(device({ supported: false, ios: true, permission: "unsupported", device: "iPhone · Safari" })) },
      network: server(newLog()),
    });
    await app.waitFor("id:composer");
    expect(app.shows("id:notify-banner")).toBe(false);
    await app.press("id:settings-top");
    await app.press("id:settings-notify");
    await app.waitFor("text:/Add to Home Screen/");
    expect(app.enabled("id:push-enable")).toBe(false);
  });

  test("notification setup enables from settings", async () => {
    const log = newLog();
    const app = await open("./App.tsx", { storage: STORAGE, host: { handlers: browser(device()) }, network: server(log) });
    await app.waitFor("id:composer");
    expect(app.shows("id:notify-banner")).toBe(false);
    await app.press("id:settings-top");
    await app.press("id:settings-notify");
    await app.press("id:push-enable");
    await app.waitUntil(() => log.subs.length === 1);
  });

  test("badge, unread divider, and a notification opening an event", async () => {
    const app = await open("./App.tsx", {
      storage: { ...STORAGE, "hub.lastSeen": events[0].ts, "hub.notifyAsked": "1" },
      host: { handlers: browser(device()) },
      network: server(newLog()),
      width: 1200, height: 800, platform: "macos",
    });
    await app.waitFor("New messages");
    await app.waitUntil(() => app.host.calls().some((c) => c.name === "setBadge" && (c.data as { count: number }).count === 1));
    expect(app.host.calls().some((c) => c.name === "setSession" && (c.data as { session: string }).session === "tok")).toBe(true);
    await app.host.send("open", { ref: "D-0001" });
    await app.waitUntil(() => app.host.calls().some((c) => c.name === "clearNotifications" && (c.data as { ref: string }).ref === "D-0001"));
  });

  test("a card the hub has already closed leaves the badge, though its ask stays in the feed", async () => {
    // D-0001 answered from the chat: the brain's answer_decision posts a notice, not an owner message naming the id, so
    // the feed still reads it pending while the hub has no card open. Counting the feed kept the badge on "1" for days
    // (D-0004); what counts is the hub's open list, the one the sidebar shows.
    const app = await open("./App.tsx", {
      storage: { ...STORAGE, "hub.notifyAsked": "1" },
      host: { handlers: browser(device()) },
      network: { ...server(newLog()), [`GET ${URL}/api/status`]: { body: { ...status, decisions: [] } } },
      width: 1200, height: 800, platform: "macos",
    });
    await app.waitFor("text:/要不要升级依赖/"); // the ask is on screen: the feed did load
    await app.waitUntil(() => {
      const badge = app.host.calls().filter((c) => c.name === "setBadge");
      return badge.length > 0 && (badge[badge.length - 1].data as { count: number }).count === 0;
    });
  });

  test("mark a message unread, the chat's unread count, and mark all as read", async () => {
    const app = await open("./App.tsx", {
      storage: { ...STORAGE, "hub.lastSeen": events[0].ts, "hub.notifyAsked": "1" },
      network: hub([]),
      width: 1200, height: 800, platform: "macos",
    });
    await app.waitFor("New messages");
    await app.waitFor("id:toggle-read-e6");
    await app.waitUntil(() => app.count("id:unread-dot-e6") === 0);
    await app.press("id:toggle-read-e6");
    await app.waitUntil(() => app.count("id:unread-dot-e6") > 0);
    // the overview counts what is unread in the chat, on the tab that leads there
    await app.press("id:root-tabs >> text:Overview");
    await app.waitFor("id:root-tabs >> text:1");
    await app.press("id:root-tabs >> text:Chat");
    await app.waitFor("id:toggle-read-e6");
    expect(app.count("id:unread-dot-e6")).toBeGreaterThan(0); // seeing it again does not read it
    await app.press("id:toggle-read-e6");
    await app.waitUntil(() => app.count("id:unread-dot-e6") === 0);
    await app.press("id:toggle-read-e6");
    await app.press("id:root-tabs >> text:Overview");
    await app.waitFor("id:root-tabs >> text:1");
    await app.rightClick("id:nav-workbench");
    await app.press("id:read-all");
    await app.waitUntil(() => !app.shows("id:root-tabs >> text:1"));
    await app.press("id:root-tabs >> text:Chat");
    await app.waitFor("id:toggle-read-e6");
    expect(app.count("id:unread-dot-e6")).toBe(0);
    expect(app.storage()["hub.markedUnread"]).toBe("[]");
  });

  test("the unread divider skips an event the chat hides", async () => {
    const app = await open("./App.tsx", {
      storage: { ...STORAGE, "hub.lastSeen": events[3].ts, "hub.notifyAsked": "1" },
      network: hub([]),
      width: 1200, height: 800, platform: "macos",
    });
    await app.waitFor("New messages");
  });

  test("logging out turns this device's notifications off", async () => {
    const log = newLog();
    const app = await open("./App.tsx", {
      storage: { ...STORAGE, "hub.notifyAsked": "1" },
      host: { handlers: browser(device({ subscribed: true, permission: "granted", endpoint: "https://push.test/e1" })) },
      network: { ...server(log), [`POST ${URL}/api/auth/logout`]: { body: { ok: true } } },
    });
    await app.press("id:settings-top");
    await app.press("id:settings-section-account");
    app.onDialog((d) => (d.title === "Sign out?" ? "Sign out" : null));
    await app.press("id:logout");
    await app.waitFor("Sign in to Noob");
    expect(app.dialogs()[0].title).toBe("Sign out?");
    expect(log.unsubs).toEqual([{ endpoint: "https://push.test/e1" }]);
  });
});

describe("voice input", () => {
  test("the microphone dictates into the composer until pressed again; nothing is sent", async () => {
    const posts: { text: string; reply_to?: string }[] = [];
    const app = await open("./App.tsx", { storage: STORAGE, network: hub(posts), width: 1200, height: 800, platform: "macos" });
    await app.waitFor("label:Voice input");
    await app.type("id:composer", "提醒我：");
    expect(app.count("id:composer-sweep")).toBe(0);
    await app.press("label:Voice input");
    await app.waitFor("id:composer-sweep");
    const requests = (await app.fake("nsh-extra/speech", "requests", [])) as { lang: string }[];
    expect(requests.length).toBe(1);
    expect(requests[0].lang).toBe("zh-CN");
    await app.waitFor("label:Stop voice input");
    expect(app.shows("text:Listening…")).toBe(true);

    // interim results replace each other; the words land after what was typed
    await app.fake("nsh-extra/speech", "hear", ["明天"]);
    expect(app.value("id:composer")).toBe("提醒我：明天");
    await app.fake("nsh-extra/speech", "hear", ["明天上午开会"]);
    expect(app.value("id:composer")).toBe("提醒我：明天上午开会");
    await app.wait(2000);
    expect(app.count("id:composer-sweep")).toBe(1); // the light keeps circling while listening

    await app.press("label:Stop voice input");
    await app.waitFor("label:Voice input");
    await app.waitUntil(() => app.count("id:composer-sweep") === 0, { timeout: 3000 });
    expect(app.value("id:composer")).toBe("提醒我：明天上午开会");
    expect(app.shows("id:dictating")).toBe(false);
    expect(posts).toEqual([]);
  });

  test("sending while listening stops it; a refused microphone is explained", async () => {
    const app = await open("./App.tsx", { storage: STORAGE, network: hub([]), width: 1200, height: 800, platform: "macos" });
    await app.press("label:Voice input");
    await app.fake("nsh-extra/speech", "hear", ["看一下日志"]);
    expect(app.value("id:composer")).toBe("看一下日志");
    await app.press("id:send");
    await app.waitFor("label:Voice input");
    expect(app.value("id:composer")).toBe("");

    await app.press("label:Voice input");
    await app.fake("nsh-extra/speech", "end", ["not-allowed"]);
    await app.waitFor("id:attach-note");
    expect(app.shows("text:/No microphone or speech recognition permission/")).toBe(true);
    expect(app.shows("label:Stop voice input")).toBe(false);
  });

  test("in a browser, a refused microphone points to the browser settings", async () => {
    const app = await open("./App.tsx", { storage: { ...STORAGE, "hub.notifyAsked": "1" }, network: hub([]), width: 1200, height: 800, platform: "web" });
    await app.waitFor("label:Voice input");
    await app.press("label:Voice input");
    await app.waitFor("label:Stop voice input");
    await app.fake("nsh-extra/speech", "end", ["not-allowed"]);
    await app.waitFor("id:attach-note");
    expect(app.shows("text:/Allow the microphone in your browser settings/")).toBe(true);
    expect(app.shows("text:/System Settings/")).toBe(false);
    expect(app.shows("label:Stop voice input")).toBe(false);
  });

  test("on a phone, listening shows a red stop button where the mic was; stopping keeps the words", async () => {
    const posts: { text: string; reply_to?: string }[] = [];
    const app = await open("./App.tsx", { storage: STORAGE, network: hub(posts), width: 390, height: 844, platform: "ios" });
    await app.waitFor("label:Voice input");
    await app.press("label:Voice input");
    await app.waitFor("label:Stop voice input");
    expect(app.shows("id:dictate")).toBe(true);
    expect(app.shows("label:Voice input")).toBe(false);
    await app.fake("nsh-extra/speech", "hear", ["部署一下"]);
    await app.press("label:Stop voice input");
    await app.waitFor("label:Voice input");
    expect(app.value("id:composer")).toBe("部署一下");
    expect(posts).toEqual([]);
  });
});

describe("decision notification", () => {
  for (const platform of ["ios", "android", "macos", "web"] as const) {
    test(`${platform}: a long decision can be dismissed or opened on a narrow screen`, async () => {
      let next: unknown[] = [];
      const app = await open("./App.tsx", {
        storage: STORAGE, platform, width: 320, height: 740,
        safeArea: { top: 59, bottom: 34, left: 0, right: 0 },
        network: {
          ...hub([]),
          [`GET ${URL}/api/feed?*`]: () => ({ body: { events: next } }),
        },
      });
      await app.waitFor("id:composer");
      expect(app.shows("id:decision-notification")).toBe(false);
      next = [{ ...prDecision, id: "toast-1", ref: "D-0203", ts: new Date().toISOString(),
        text: "https://github.com/acme/widgets/pull/3848 需要你点合并：按需给窗口加圆角，所有检查已通过" }];
      await app.waitFor("id:decision-notification", { timeout: 10000 });
      expect(app.shows("text:widgets#3848 需要你点合并：按需给窗口加圆角，所有检查已通过")).toBe(true);
      await app.press("id:dismiss-decision-notification");
      expect(app.shows("id:decision-notification")).toBe(false);
      next = [{ ...prDecision, id: "toast-2", ref: "D-0204", ts: new Date().toISOString() }];
      await app.waitFor("id:decision-notification", { timeout: 10000 });
      await app.press("id:toast");
      expect(app.shows("id:decision-notification")).toBe(false);
      await app.waitFor("id:opt-D-0204-A");
    });
  }
});
