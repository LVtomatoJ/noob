// Settings, notifications and voice input.
import { describe, expect, open, test } from "nsh/test";
import { URL, STORAGE, events, status, prDecision, hub, auth, newLog } from "./testing";

describe("team settings", () => {
  test("changes an agent's models, a routine and max parallel", async () => {
    const puts: unknown[] = [];
    let view = {
      current: {},
      effective: {
        agents: [{ id: "reporter", clis: ["codex", "claude"], autonomy: "onboarding" }],
        autonomy: "onboarding",
        routines: [{ name: "triage-inbound", desc: "扫描收件箱", every: "30m", agent: "lead", enabled: true }],
        max_parallel: 4,
      },
      options: { clis: [["claude"], ["codex", "claude"], ["claude", "codex"], ["codex"]], autonomy: ["onboarding", "assisted", "autonomous"] },
    };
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
          if (p.clis) view = { ...view, effective: { ...view.effective, agents: [{ ...view.effective.agents[0], clis: p.clis.agents.reporter }] } };
          if (p.host) view = { ...view, effective: { ...view.effective, max_parallel: p.host.max_parallel } };
          return { body: view };
        },
      },
    });
    await app.press("id:user-menu");
    await app.press("id:settings");
    await app.press("id:settings-tab-members");
    await app.waitFor("id:cli-reporter");
    await app.press("id:cli-reporter");
    await app.press("id:cli-reporter-claude");
    await app.waitUntil(() => puts.length === 1);
    await app.press("id:autonomy-reporter");
    await app.press("id:autonomy-reporter-assisted");
    await app.press("id:settings-tab-routines");
    await app.waitFor("text:扫描收件箱");
    await app.waitFor("text:Every 30 min");
    await app.press("id:routine-triage-inbound");
    await app.press("id:every-triage-inbound");
    await app.press("id:every-triage-inbound-1h");
    await app.press("id:settings-tab-parallel");
    await app.press("id:parallel-inc");
    await app.waitUntil(() => puts.length === 5);
    expect(puts).toEqual([
      { clis: { agents: { reporter: ["claude"] } } },
      { autonomy: { agents: { reporter: "assisted" } } },
      { routines: { "triage-inbound": { enabled: false } } },
      { routines: { "triage-inbound": { every: "1h" } } },
      { host: { max_parallel: 5 } },
    ]);
    await app.waitFor("text:5");
    await app.press("label:Back to Channel");
    await app.waitFor("id:composer");
  });

  test("sets a machine's task priority", async () => {
    const puts: unknown[] = [];
    let view = { current: {} as Record<string, unknown>, effective: { agents: [], autonomy: "onboarding", routines: [], max_parallel: 2, hosts: [{ host: "mini", priority: 0, primary: true }, { host: "box", priority: 0 }] }, options: { clis: [], autonomy: [] } };
    const app = await open("./App.tsx", {
      storage: STORAGE, width: 1200, height: 800, platform: "macos",
      network: {
        ...hub([]),
        [`GET ${URL}/api/settings`]: () => ({ body: view }),
        [`PUT ${URL}/api/settings`]: (r: { body?: string | null }) => {
          const p = JSON.parse(r.body!);
          puts.push(p);
          view = { ...view, effective: { ...view.effective, hosts: [{ host: "mini", priority: p.fleet.host_priority.mini, primary: true }, { host: "box", priority: 0 }] } };
          return { body: view };
        },
      },
    });
    await app.press("id:user-menu");
    await app.press("id:settings");
    await app.press("id:settings-tab-parallel");
    await app.waitFor("text:Machine priority");
    await app.waitFor("id:primary-mini"); // the primary is marked, the other machine is not
    expect(app.count("id:primary-box")).toBe(0);
    await app.press("id:priority-mini-inc");
    await app.press("id:priority-mini-inc");
    expect(puts).toEqual([]); // clicks stay a draft
    await app.press("id:priority-save");
    await app.waitUntil(() => puts.length === 1);
    expect(puts).toEqual([{ fleet: { host_priority: { mini: 2 } } }]);
  });

  test("edits a machine's tags", async () => {
    const puts: unknown[] = [];
    let view = { current: {} as Record<string, unknown>, effective: { agents: [], autonomy: "onboarding", routines: [], max_parallel: 2, hosts: [{ host: "mini", priority: 0, primary: true, tags: [], caps: ["os:macos", "host:mini", "cli:gh", "ios", "android"] }, { host: "box", priority: 0, tags: ["bench"], caps: ["os:linux", "bench"] }] }, options: { clis: [], autonomy: [] } };
    const app = await open("./App.tsx", {
      storage: STORAGE, width: 1200, height: 800, platform: "macos",
      network: {
        ...hub([]),
        [`GET ${URL}/api/settings`]: () => ({ body: view }),
        [`PUT ${URL}/api/settings`]: (r: { body?: string | null }) => { puts.push(JSON.parse(r.body!)); return { body: view }; },
      },
    });
    await app.press("id:user-menu");
    await app.press("id:settings");
    await app.press("id:settings-tab-parallel");
    await app.waitFor("text:Machine tags");
    await app.waitFor("id:tags-row-mini");
    await app.type("id:tags-mini", "Android, windows-vm");
    expect(puts).toEqual([]); // typing stays a draft
    await app.press("id:tags-save");
    await app.waitUntil(() => puts.length === 1);
    expect(puts).toEqual([{ fleet: { host_tags: { mini: ["android", "windows-vm"] } } }]);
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

  test("mark a message unread, the channel's unread count, and mark all as read", async () => {
    const app = await open("./App.tsx", {
      storage: { ...STORAGE, "hub.lastSeen": events[0].ts, "hub.notifyAsked": "1" },
      network: hub([]),
      width: 1200, height: 800, platform: "macos",
    });
    await app.waitFor("New messages");
    await app.waitFor("id:toggle-read-e6");
    await app.waitUntil(() => app.count("id:unread-dot-e6") === 0);
    await app.press("id:toggle-read-e6");
    await app.waitUntil(() => app.count("id:unread-dot-e6") > 0 && app.count("id:channel-unread") > 0);
    await app.press("id:toggle-read-e6");
    await app.waitUntil(() => app.count("id:unread-dot-e6") === 0);
    await app.press("id:toggle-read-e6");
    await app.waitUntil(() => app.count("id:channel-unread") > 0);
    await app.rightClick("id:channel-unread");
    await app.press("id:read-all");
    await app.waitUntil(() => app.count("id:channel-unread") === 0 && app.count("id:unread-dot-e6") === 0);
    expect(app.storage()["hub.markedUnread"]).toBe("[]");
  });

  test("the unread divider skips an event the channel hides", async () => {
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
        text: "https://github.com/longbridge/gpui-kit/pull/3848 需要你点合并：按需给窗口加圆角，所有检查已通过" }];
      await app.waitFor("id:decision-notification", { timeout: 10000 });
      expect(app.shows("text:gpui-kit#3848 需要你点合并：按需给窗口加圆角，所有检查已通过")).toBe(true);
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
