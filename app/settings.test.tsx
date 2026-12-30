// Settings, their notifications, the account and the version.
import { describe, expect, open, test } from "nsh/test";
import { quietParts } from "./push";
import { accountsLine } from "./settings";
import { auth, go, hub, newLog as signIns, status, STORAGE, ts, URL } from "./testing";

const desk = { storage: STORAGE, width: 1200, height: 800, platform: "macos" as const };
const phone = { storage: STORAGE, width: 390, height: 844, platform: "ios" as const };
type App = Awaited<ReturnType<typeof open>>;
/** Settings at one section: from the list beside it in a window, from the index on a phone. */
async function section(app: App, id: string) {
  await go(app, "settings");
  await press(app, id);
}
async function press(app: App, id: string) {
  const wide = app.shows("id:sidebar");
  await app.press(`id:settings-${wide ? "tab" : "section"}-${id}`);
  await app.waitFor(`id:${wide ? "" : "phone-"}settings-${id}`);
}
const settingsView = (level = "onboarding", current: Record<string, unknown> = {}) => ({
  current: current as Record<string, any>,
  effective: { autonomy: level, clis: ["claude"], max_parallel: 4, routines: [] as unknown[] },
  options: { clis: [["claude"], ["codex", "claude"]], autonomy: ["onboarding", "assisted", "autonomous"] },
});
/** A server that keeps every save in `puts` and answers as the Worker does: a new `current`, the old `effective`. */
function settingsServer(puts: unknown[], view = settingsView()) {
  return {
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
  };
}
const noSettings = () => ({ ...hub([]), [`GET ${URL}/api/settings`]: { status: 500 } });

describe("settings", () => {
  for (const platform of ["ios", "android"] as const) test(`${platform}: an index that says what is set, whose rows open their pages; back returns to it`, async () => {
    const puts: unknown[] = [];
    const app = await open("./App.tsx", { ...phone, platform, network: settingsServer(puts) });
    await go(app, "settings");
    await app.waitFor("id:phone-settings");
    for (const t of ["Notifications", "Permissions", "Commands", "MCP & keys", "Models & accounts", "Slack", "Discord", "Appearance & language", "Storage", "Version"]) expect(app.shows(`id:phone-settings >> text:${t}`)).toBe(true);
    // the connection opens the index as a card: its state, and the server only while private values show
    expect(app.shows("id:settings-section-account >> text:Account & connection")).toBe(true);
    expect(app.shows("text:****")).toBe(false);
    await app.waitFor("id:settings-conn"); // this server has no stream, so it says it is connecting
    expect(app.shows("id:phone-settings >> text:Sign out")).toBe(false);
    expect(app.shows("id:autonomy-assisted")).toBe(false);
    await press(app, "permissions");
    await app.press("id:autonomy-assisted");
    await app.waitUntil(() => puts.length === 1);
    expect(puts).toEqual([{ autonomy: { level: "assisted" } }]);
    // one more page down, and back up one at a time
    await app.press("id:open-policy");
    await app.waitFor("Ask before a release.");
    await app.back();
    await app.waitUntil(() => !app.shows("Ask before a release."));
    expect(app.shows("id:phone-settings-permissions")).toBe(true);
    await app.back();
    await app.waitUntil(() => !app.shows("id:phone-settings-permissions"));
    expect(app.shows("id:settings-section-permissions >> text:Assisted")).toBe(true);
    await press(app, "account");
    expect(app.shows("id:logout")).toBe(true);
    await app.back();
    await app.back();
    await app.waitUntil(() => !app.shows("id:phone-settings"));
    expect(app.shows("id:tab-noob")).toBe(true);
  });

  test("in a window a list beside its section, opened by mod+,; a section shows what another device changed, asked for once", async () => {
    let reads = 0, level = "assisted";
    const app = await open("./App.tsx", { ...desk, network: { ...settingsServer([]), [`GET ${URL}/api/settings`]: () => (reads++, { body: settingsView(level) }) } });
    await app.waitFor("id:sidebar");
    await app.keyboard.press("mod+,");
    await app.waitFor("id:settings-notify"); // the first section is there at once
    await app.waitFor("id:settings-tab-permissions >> text:Assisted");
    expect(reads).toBe(1);
    level = "autonomous";
    for (const id of ["permissions", "commands", "mcp", "storage", "version", "account"]) {
      await press(app, id);
      expect(app.accessibility(`id:settings-tab-${id}`)?.selected).toBe(true);
      expect(app.shows("id:back")).toBe(false); // picked beside it: no way back needed
    }
    expect(reads).toBe(7);
    expect(app.shows("id:settings-tab-permissions >> text:Autonomous")).toBe(true);
    // the same when the app comes back to the front
    level = "onboarding";
    await app.setLifecycle("background");
    await app.setLifecycle("active");
    await app.waitFor("id:settings-tab-permissions >> text:Onboarding");
    expect(reads).toBe(8);
  });

  test("the list searches sections by name and by what is on them", async () => {
    const app = await open("./App.tsx", { ...desk, network: noSettings() });
    await go(app, "settings");
    await app.waitFor("id:settings-tab-commands");
    await app.type("id:settings-search", "language");
    await app.waitUntil(() => !app.shows("id:settings-tab-commands"));
    expect(app.shows("id:settings-tab-account")).toBe(true);
    await app.clear("id:settings-search");
    await app.type("id:settings-search", "commands");
    await app.waitFor("id:settings-tab-commands");
    expect(app.shows("id:settings-tab-account")).toBe(false);
    await app.press("id:settings-tab-commands");
    expect(app.accessibility("id:settings-tab-commands")?.selected).toBe(true);
    await app.clear("id:settings-search");
    await app.type("id:settings-search", "nothing-like-this");
    await app.waitFor("id:settings-search-empty");
  });

  for (const [name, look] of [["a window", desk], ["a phone", phone]] as const) test(`${name}: settings that cannot be read say so, and what needs none of them still works`, async () => {
    let up = false;
    const app = await open("./App.tsx", { ...look, network: { ...noSettings(), [`GET ${URL}/api/settings`]: () => (up ? { body: settingsView() } : { status: 500 }), [`GET ${URL}/api/allow-ips`]: { status: 404 } } });
    await section(app, "permissions");
    await app.waitFor("id:settings-note");
    expect(app.shows("text:/Couldn’t load settings/")).toBe(true);
    expect(app.shows("id:autonomy-assisted")).toBe(false);
    if (look === phone) await app.back();
    await press(app, "version");
    await app.waitFor("id:version-linux-box");
    if (look === phone) await app.back();
    await press(app, "account");
    await app.waitFor("id:logout");
    await app.wait(100);
    expect(app.shows("text:IP allow-list")).toBe(false); // a server without the list
    if (look === phone) await app.back();
    await press(app, "permissions");
    up = true;
    await app.press("Try again");
    await app.waitFor("id:autonomy-assisted");
    expect(app.shows("id:settings-note")).toBe(false);
  });

  test("the AI accounts in a few words: each once, wherever it works best, and when the next is back", () => {
    const now = new Date(2026, 11, 26, 9, 0).getTime(), at = (h: number) => new Date(2026, 11, 26, h, 37).toISOString();
    const a = (name: string, state: string, until?: string) => ({ cli: "claude", name, state, until });
    expect(accountsLine([], now)).toBe(null);
    expect(accountsLine([a("one", "ok"), a("one", "login"), a("two", "cooldown", at(11)), a("three", "off")], now)).toEqual({ ok: 1, note: "1 back at 11:37" });
    expect(accountsLine([a("one", "cooldown", at(8)), a("two", "login")], now)).toEqual({ ok: 1, note: "1 to sign in" }); // its wait is over
    expect(accountsLine([a("one", "cooldown", at(14)), a("two", "cooldown", at(12))], now)).toEqual({ ok: 0, note: "2 out of quota, back from 12:37" });
  });
});

describe("permissions", () => {
  const auto = { every: "30m", enabled: true, task: true, prompt: "Look.", clis: ["claude"], clis_own: null, autonomy: "onboarding", autonomy_own: null };
  const withOwn = () => {
    const v = settingsView();
    return { ...v, effective: { ...v.effective, routines: [
      { ...auto, name: "links", desc: "Check links", autonomy: "autonomous", autonomy_own: "autonomous" },
      { ...auto, name: "triage", desc: "Sort the inbox" },
      { ...auto, name: "stock", desc: "Count the stock", project: "shop", autonomy: "assisted" }, // the level is its project's
    ] } };
  };
  test("sets how far Noob goes by itself; an automation with its own level and the full policy open from there", async () => {
    const puts: unknown[] = [];
    const app = await open("./App.tsx", { ...desk, network: settingsServer(puts, withOwn()) });
    await section(app, "permissions");
    await app.waitFor("id:choice-check-autonomy-onboarding");
    await app.press("id:autonomy-assisted");
    await app.waitUntil(() => puts.length === 1);
    expect(puts).toEqual([{ autonomy: { level: "assisted" } }]);
    await app.waitFor("id:choice-check-autonomy-assisted");
    expect(app.shows("id:choice-check-autonomy-onboarding")).toBe(false);
    await app.press("id:own-level-links");
    await app.waitFor("id:page-automation");
    await app.press("id:back");
    await app.press("id:open-policy");
    await app.waitFor("Ask before a release.");
    await app.press("id:back");
    await app.waitFor("id:settings-permissions");
  });

  test("lists the automations whose level is their own, not those that follow their project", async () => {
    const app = await open("./App.tsx", { ...desk, network: settingsServer([], withOwn()) });
    await section(app, "permissions");
    await app.waitFor("id:own-level-links");
    expect(app.shows("id:own-level-triage")).toBe(false); // it follows the level of all work
    expect(app.shows("id:own-level-stock")).toBe(false);
    // all work at the same level now: the automation still keeps its own
    await app.press("id:autonomy-autonomous");
    await app.waitFor("id:choice-check-autonomy-autonomous");
    expect(app.shows("id:own-level-links")).toBe(true);
  });

  for (const [name, look] of [["a window", desk], ["a phone", phone]] as const) test(`${name}: a changed level is said once and taken back by one press`, async () => {
    const puts: unknown[] = [];
    const app = await open("./App.tsx", { ...look, network: settingsServer(puts) });
    await section(app, "permissions");
    await app.press("id:autonomy-autonomous");
    await app.waitFor("id:level-note");
    expect(app.shows("id:settings-toast")).toBe(false);
    await app.press("id:note-action");
    await app.waitUntil(() => puts.length === 2);
    expect(puts).toEqual([{ autonomy: { level: "autonomous" } }, { autonomy: { level: "onboarding" } }]);
    await app.waitFor("id:choice-check-autonomy-onboarding");
    await app.waitUntil(() => !app.shows("id:level-note"));
  });

  /** Permissions on a phone, whose saves are answered with `put`, with another level picked. */
  async function answered(put: object) {
    const app = await open("./App.tsx", { ...phone, network: { ...settingsServer([]), [`PUT ${URL}/api/settings`]: put } });
    await section(app, "permissions");
    await app.waitFor("id:choice-check-autonomy-onboarding");
    await app.press("id:autonomy-assisted");
    return app;
  }
  test("a choice is checked at once while it is being saved", async () => {
    const app = await answered({ body: settingsView("assisted"), delay: 5000 });
    expect(app.shows("id:choice-check-autonomy-assisted")).toBe(true);
    expect(app.shows("id:settings-note")).toBe(false);
  });
  test("a choice stays as accepted when the effective settings are stale", async () => {
    const app = await answered({ body: settingsView("onboarding", { autonomy: { level: "assisted" } }) });
    await app.wait(200);
    expect(app.shows("id:choice-check-autonomy-assisted")).toBe(true);
    expect(app.shows("id:choice-check-autonomy-onboarding")).toBe(false);
  });
  test("a choice that could not be saved goes back, with the reason and no undo", async () => {
    const app = await answered({ status: 500, body: "error" });
    await app.waitFor("id:settings-note");
    expect(app.shows("id:choice-check-autonomy-assisted")).toBe(false);
    expect(app.shows("id:choice-check-autonomy-onboarding")).toBe(true);
    expect(app.shows("id:level-note")).toBe(false);
  });
});

describe("saving", () => {
  test("a disk about to fill is told apart from the others", async () => {
    const hosts = [["linux-box", 412, 61], ["studio-mac-mini-m4-pro", 7, 32]].map(([host, diskFreeGB, diskFreePct]) => ({ ...status.hosts[0], host, stats: { ...status.hosts[0].stats, diskFreeGB, diskFreePct } }));
    const app = await open("./App.tsx", { ...desk, network: { ...settingsServer([]), [`GET ${URL}/api/status`]: { body: { ...status, hosts } } } });
    await section(app, "storage");
    const ink = (host: string, text: string) => app.spanStyle(`id:disk-${host} >> text:${text}`).color;
    await app.waitFor("id:disk-studio-mac-mini-m4-pro");
    expect(ink("studio-mac-mini-m4-pro", "7 GB free")).not.toBe(ink("linux-box", "412 GB free"));
  });

  test("picks how long images are kept", async () => {
    const puts: unknown[] = [];
    const app = await open("./App.tsx", { ...desk, network: settingsServer(puts) });
    await section(app, "storage");
    await app.waitFor("id:media-days-90");
    await app.press("id:media-days-30");
    await app.waitUntil(() => puts.length === 1);
    expect(puts).toEqual([{ media_days: 30 }]);
    expect(app.shows("text:14 days")).toBe(true);
    // how full each machine's disk is, from its last report
    expect(app.shows("id:disk-linux-box >> text:120 GB free")).toBe(true);
  });

  test("a save that failed is said where it was made, not on every other section", async () => {
    const app = await open("./App.tsx", { ...desk, network: { ...settingsServer([]), [`PUT ${URL}/api/settings`]: { status: 500 } } });
    await section(app, "storage");
    await app.press("id:media-days-30");
    await app.waitFor("id:settings-note");
    await press(app, "version");
    expect(app.shows("id:settings-note")).toBe(false);
  });

  for (const platform of ["ios", "android", "macos"] as const) test(`${platform}: a save is said by a toast that goes away, without an inline note`, async () => {
    const app = await open("./App.tsx", { ...(platform === "macos" ? desk : phone), platform, network: settingsServer([]) });
    await section(app, "notify");
    await app.press("id:notify-result");
    await app.waitFor("id:settings-toast >> text:Saved");
    expect(app.shows("id:settings-note")).toBe(false);
    await app.waitUntil(() => !app.shows("id:settings-toast"));
    await app.press("id:notify-menu");
    await app.waitFor("id:settings-toast");
    if (platform === "macos") await app.keyboard.press("Escape");
    await app.waitUntil(() => !app.shows("id:settings-toast"));
  });

  test("a saved switch stays on when the cloud answers with the old effective settings", async () => {
    // through the cloud a save updates only `current`; `effective` stays as the primary last reported it
    const puts: any[] = [];
    const slack = { state: "off", received: 0, replied: 0, waiting: 0, rules: { enabled: false, channels: [] as string[], daily_limit: 10, signature: "" }, manifest: {} };
    let view: any = { ...settingsView(), effective: { ...settingsView().effective, slack } };
    const app = await open("./App.tsx", { ...desk, network: {
      ...hub([]),
      [`GET ${URL}/api/settings`]: () => ({ body: view }),
      [`PUT ${URL}/api/settings`]: (r: { body?: string | null }) => {
        const p = JSON.parse(r.body!); puts.push(p);
        view = { ...view, current: { ...view.current, slack: { ...view.current.slack, ...p.slack } } };
        return { body: view };
      },
    } });
    await section(app, "slack");
    await app.press("id:slack-enabled");
    await app.waitUntil(() => puts.length === 1);
    await app.waitFor("text:Saved");
    await app.waitUntil(() => app.accessibility("id:slack-enabled")?.checked === "true");
    expect(puts[0]).toEqual({ slack: { enabled: true } });
  });
});

describe("account and connection", () => {
  const allow = (sent: any[], live = ["203.0.113.7", "198.51.100.0/24"]) => {
    const view = () => ({ entries: live.map((value) => ({ value, mine: value === "203.0.113.7" })), on: true, ip: "203.0.113.7", machines: [], pending: null });
    return {
      ...settingsServer([]),
      [`GET ${URL}/api/allow-ips`]: () => ({ body: view() }),
      [`PUT ${URL}/api/allow-ips`]: (r: { body?: string | null }) => {
        const b = JSON.parse(r.body!); sent.push(b);
        if (!b.entries.includes("203.0.113.7")) return { status: 400, body: { error: "203.0.113.7 would lock you out", code: "self", ips: ["203.0.113.7"] } };
        if (!b.force && !b.entries.includes("198.51.100.0/24")) return { status: 409, body: { error: "Machines connected from 198.51.100.9, 2001:db8::9/64 recently", code: "machines", ips: ["198.51.100.9"] } };
        live = b.entries;
        return { body: view() };
      },
    };
  };
  for (const [name, look] of [["a window", desk], ["a phone", phone]] as const) test(`${name}: the IP allow-list is a draft, saved once`, async () => {
    const sent: any[] = [];
    const app = await open("./App.tsx", { ...look, network: allow(sent) });
    const add = async (v: string) => { if (look === phone) { await app.press("id:allow-add"); await app.waitFor("id:allow-entry"); } await app.type("id:allow-entry", v); await app.press("id:allow-confirm"); };
    await section(app, "account");
    await app.waitFor("id:allow-row-198.51.100.0/24");
    await app.waitFor("text:This device");
    expect(app.shows("id:allow-save")).toBe(false);
    // nothing goes out until Save
    await app.press("id:allow-remove-198.51.100.0/24");
    await add("not-an-ip");
    await app.waitFor("id:allow-entry-note");
    await app.clear("id:allow-entry");
    await app.type("id:allow-entry", "192.220.47.149");
    await app.press("id:allow-confirm");
    await app.waitFor("id:allow-row-192.220.47.149");
    expect(sent.length).toBe(0);
    // a machine would be shut out: asked first, then sent again as asked for
    app.onDialog((d) => (d.title === "Shut out a machine?" ? "Save anyway" : null));
    await app.press("id:allow-save");
    await app.waitUntil(() => sent.length === 2);
    expect(app.dialogs()[0].message).toBe("Machines connected from ****, **** recently"); // hidden, as in the rows
    expect(sent).toEqual([false, true].map((force) => ({ entries: ["203.0.113.7", "192.220.47.149"], force })));
    await app.waitUntil(() => !app.shows("id:allow-save"));
    expect(app.count("id:allow-row-198.51.100.0/24")).toBe(0);
    // removing this device's own entry is refused by the server, and the reason stays on screen
    await app.press("id:allow-remove-203.0.113.7");
    await app.press("id:allow-save");
    await app.waitFor("id:allow-note");
    expect(app.shows("text:**** would lock you out")).toBe(true);
    await app.press("id:allow-discard");
    await app.waitFor("id:allow-row-203.0.113.7");
    expect(app.shows("id:allow-note")).toBe(false);
  });

  test("an allow-list that cannot be read is no empty one: it says so and is read again", async () => {
    let up = false;
    const live = allow([]);
    const app = await open("./App.tsx", { ...desk, network: { ...live, [`GET ${URL}/api/allow-ips`]: () => (up ? live[`GET ${URL}/api/allow-ips`]() : { status: 500 }) } });
    await section(app, "account");
    await app.waitFor("id:allow-failed");
    expect(app.shows("id:allow-entry")).toBe(false);
    up = true;
    await app.press("Try again");
    await app.waitFor("id:allow-row-203.0.113.7");
  });

  test("the server address, email and IPs show as **** until the one privacy switch shows them", async () => {
    const at = "https://noob.example.io";
    const app = await open("./App.tsx", {
      ...desk, storage: { ...STORAGE, "hub.url": at, "hub.email": "ceo@example.com" },
      network: {
        ...Object.fromEntries(Object.entries(noSettings()).map(([k, v]) => [k.replace(URL, at), v])),
        [`GET ${at}/api/allow-ips`]: { body: { entries: [{ value: "203.0.113.7", mine: true }], on: true, ip: "203.0.113.7", machines: [], pending: null } },
      },
    });
    await section(app, "account");
    await app.waitFor("id:account-url");
    await app.waitFor("id:allow-row-203.0.113.7");
    expect(app.shows("example")).toBe(false);
    expect(app.shows("203.0")).toBe(false);
    expect(app.count("text:****")).toBe(1); // the allow-list's row: the list and the page's top say what they are instead
    expect(app.shows("Signed in")).toBe(true);
    await app.press("id:show-private");
    await app.waitFor("text:ceo@example.com");
    expect(app.shows("id:settings-tab-account >> text:noob.example.io")).toBe(true);
    expect(app.shows("text:Reconnecting… noob.example.io")).toBe(true);
    expect(app.shows("text:203.0.113.7")).toBe(true);
    expect(app.storage()["hub.showPrivate"]).toBe("1");
    await app.press("id:show-private");
    await app.waitUntil(() => !app.shows("text:203.0.113.7"));
    expect(app.shows("example")).toBe(false);
    expect(app.storage()["hub.showPrivate"]).toBe("0");
  });
  test("showing private info is remembered on this device", async () => {
    const app = await open("./App.tsx", { ...desk, storage: { ...STORAGE, "hub.email": "ceo@example.com", "hub.showPrivate": "1" }, network: noSettings() });
    await section(app, "account");
    await app.waitFor("text:ceo@example.com");
  });

  for (const [name, look] of [["a window", desk], ["a phone", phone]] as const) test(`${name}: signing out asks first, calls logout and forgets the session`, async () => {
    const log = signIns();
    const app = await open("./App.tsx", { ...look, network: { ...noSettings(), ...auth(log) } });
    await section(app, "account");
    app.onDialog((d) => (d.title === "Sign out?" ? "Cancel" : null));
    await app.press("id:logout");
    await app.waitUntil(() => app.dialogs().length === 1);
    expect(log.logouts).toBe(0);
    app.onDialog((d) => (d.title === "Sign out?" ? "Sign out" : null));
    await app.press("id:logout");
    await app.waitFor("id:send-code");
    expect(log.logouts).toBe(1);
    expect(app.storage()["hub.token"]).toBe(undefined);
  });

  /** On the account page, with a message that has just been handed over. */
  async function said(posts: { text: string }[], more: object = {}, storage: Record<string, string> = STORAGE) {
    const app = await open("./App.tsx", { ...desk, storage, clock: {}, network: { ...noSettings(), ...hub(posts), ...more } });
    await go(app, "chat");
    await app.type("id:composer", "please do X");
    await app.press("id:send");
    await section(app, "account");
    app.onDialog((d) => (d.title === "Sign out?" ? "Sign out" : null));
    expect(posts.length).toBe(0); // held: it can still be taken back
    return app;
  }
  for (const [name, button] of [["signing out", "logout"], ["switching to the demo", "switch-demo"]] as const) test(`${name} first sends what already reads as sent; when that fails it asks`, async () => {
    const order: string[] = [], posts: { text: string }[] = [], end = { [`POST ${URL}/api/auth/logout`]: () => (order.push(`logout after ${posts.length}`), { body: { ok: true } }) };
    const app = await said(posts, end);
    await app.press(`id:${button}`);
    await app.waitUntil(() => posts.length === 1);
    expect(posts[0]!.text).toBe("please do X");
    await app.waitUntil(() => (button === "logout" ? app.shows("id:sign-in") : app.storage()["hub.url"] === "http://demo"));
    expect(order).toEqual(button === "logout" ? ["logout after 1"] : []);
    const off = await said([], { ...end, [`POST ${URL}/api/messages`]: { status: 500 } });
    let say = "Stay";
    off.onDialog((d) => (d.title === "1 not sent yet" ? say : "Sign out"));
    await off.press(`id:${button}`);
    await off.waitFor("text:Not sent: please do X");
    expect(off.shows("id:settings-account")).toBe(true);
    say = "Go on anyway";
    await off.press(`id:${button}`);
    await off.waitUntil(() => !off.shows("id:settings-account"));
  });

  test("signing out of the demo ends the session that waits behind it, and leaves its address to sign in to", async () => {
    const ended: string[] = [];
    const app = await open("./App.tsx", { ...desk, storage: { ...STORAGE, "hub.url": "http://demo", "hub.token": "demo", "hub.real.url": URL, "hub.real.token": "tok" },
      network: { [`POST ${URL}/api/auth/logout`]: (r: { headers: Record<string, string> }) => (ended.push(Object.entries(r.headers).find(([k]) => k.toLowerCase() === "authorization")![1]), { body: { ok: true } }) } });
    await section(app, "account");
    await app.waitFor("id:switch-demo >> text:Back to my server");
    app.onDialog(() => "Sign out");
    await app.press("id:logout");
    await app.waitFor("id:sign-in");
    expect(ended).toEqual(["Bearer tok"]);
    expect(app.value("id:url")).toBe(URL);
    expect(app.storage()["hub.url"]).toBe(URL);
    expect(app.storage()["hub.token"]).toBe(undefined);
    expect(app.storage()["hub.real.token"]).toBe(undefined);
  });

  test("a demo opened from the sign-in page is left for that page", async () => {
    const app = await open("./App.tsx", { ...desk, storage: {}, network: {} });
    await app.press("id:try-demo");
    await section(app, "account");
    await app.press("Leave the demo");
    await app.waitFor("id:sign-in");
    expect(app.dialogs().length).toBe(0); // nobody is signed out
    expect(app.value("id:url")).toBe("");
    expect(app.value("id:email")).toBe("");
  });

  for (const [name, look, id] of [["a window", desk, "account"], ["an Android phone", { ...phone, platform: "android" as const }, "general"]] as const) test(`${name}: appearance and language change at once and are kept`, async () => {
    const app = await open("./App.tsx", { ...look, network: noSettings() });
    await section(app, id);
    await app.press("id:settings-appearance-dark");
    expect(app.storage()["hub.theme"]).toBe("dark");
    // Auto follows the system again: no appearance of its own is kept.
    await app.press("id:settings-appearance-system");
    expect(app.storage()["hub.theme"]).toBeUndefined();
    await app.press("id:lang-zh");
    expect(app.storage()["hub.lang"]).toBe("zh");
    await app.waitFor(id === "account" ? "id:settings-tab-permissions >> text:权限" : "text:外观与语言");
  });
});

describe("version", () => {
  test("a downloaded OTA keeps its restart while settings offers the newer shell in NSH's update window", async () => {
    const calls: string[] = [], prompts: unknown[] = [];
    let downloads = 0;
    const app = await open("./App.tsx", {
      ...desk, network: noSettings(),
      modules: { "nsh/updater": {
        shellInfo: { version: "0.3.18", build: 18, nshVersion: "0.5.0", packages: true },
        runningPackage: null,
        checkForPackage: () => { calls.push("package-check"); return { version: "0.3.19", build: 19 }; },
        downloadPackage: () => { calls.push("package-download"); },
        checkForUpdate: () => { calls.push("shell-check"); return { version: "0.3.19", url: "https://example.com/noob.zip", canInstall: true, shell: false }; },
        downloadUpdate: () => { downloads++; },
        installAndRestart: () => { calls.push("install"); },
        promptForUpdate: (options: unknown) => { prompts.push(options); },
      } },
    });
    await section(app, "version");
    await app.waitFor("Update shell to 0.3.19", { timeout: 15000 });
    expect(calls).toEqual(["package-check", "package-download", "shell-check"]);
    expect(downloads).toBe(0);
    // The OTA is not hidden behind the shell: the sidebar and the page still restart into it.
    expect(app.shows("id:app-update")).toBe(true);
    expect(app.shows("id:restart-update")).toBe(true);
    expect(app.shows("id:shell-update-dot")).toBe(true);
    await app.press("label:Update shell to 0.3.19");
    // NSH's window shows the notes, then downloads and installs; the button itself downloads nothing.
    await app.waitUntil(() => prompts.some((o) => (o as { quiet?: boolean }).quiet === false));
    expect(prompts.at(-1)).toEqual({ quiet: false, locale: "en" });
    expect(downloads).toBe(0);
    expect(calls).not.toContain("install");
  });

  const onChannel = (channel?: string) => ({ [`GET ${URL}/api/status`]: { body: { ...status, channel, hosts: [{ ...status.hosts[0], release: "1.2.1627+3" }] } } });

  test("one switch moves the fleet to Nightly, and a machine shows its version instead of a commit", async () => {
    const puts: unknown[] = [];
    const app = await open("./App.tsx", { ...desk, network: { ...settingsServer(puts), ...onChannel("stable") } });
    await section(app, "version");
    await app.waitFor("id:version-linux-box >> text:1.2.1627+3");
    expect(app.shows("text:/c1cc085/")).toBe(false);
    await app.press("id:channel-nightly");
    await app.waitUntil(() => puts.length === 1);
    expect(puts).toEqual([{ update: { channel: "nightly" } }]);
    expect(app.shows("id:testflight")).toBe(false); // only an iPhone has two apps to choose from
  });

  test("a primary that knows no channels gets no switch", async () => {
    const app = await open("./App.tsx", { ...desk, network: { ...settingsServer([]), ...onChannel() } });
    await section(app, "version");
    await app.waitFor("id:version-linux-box");
    expect(app.shows("id:channel-nightly")).toBe(false);
  });

  test("on Nightly the iPhone app leads to the public TestFlight", async () => {
    const app = await open("./App.tsx", { ...phone, network: { ...settingsServer([]), ...onChannel("nightly") } });
    await section(app, "version");
    await app.waitFor("id:testflight");
    await app.press("id:testflight");
    expect(app.openedUrls()).toEqual(["https://testflight.apple.com/join/Mkv2UKZP"]);
  });

  for (const known of [true, false])
    test(known ? "on Nightly the app looks for its updates there" : "an app installed before there was a Nightly goes on updating from stable, without a word", async () => {
      const calls: unknown[] = [], prompts: unknown[] = [];
      const source = (what: string, result: unknown) => (options?: { channel?: string; url?: string }) => {
        const nightly = options?.channel ?? options?.url;
        calls.push(nightly ? `${what} ${nightly}` : what);
        if (nightly && !known) throw new Error("the package declares no such channel");
        return result;
      };
      const app = await open("./App.tsx", { ...desk, network: { ...settingsServer([]), ...onChannel("nightly") }, modules: { "nsh/updater": {
        shellInfo: { version: "0.3.18", build: 18, nshVersion: "0.11.1", packages: true }, runningPackage: null,
        checkForPackage: source("package", null), checkForUpdate: source("shell", { version: "0.3.19", url: "https://example.com/noob.zip", canInstall: true, shell: true }),
        promptForUpdate: (options: unknown) => { prompts.push(options); },
      } } });
      await section(app, "version");
      await app.waitFor("Update shell to 0.3.19", { timeout: 15000 });
      const url = "https://noop.lvtomatoj.stream/api/updates/nightly/latest.json";
      expect(calls).toEqual(known ? [`package ${url}`, "shell nightly"] : [`package ${url}`, "package", "shell nightly", "shell"]);
      await app.press("label:Update shell to 0.3.19");
      await app.waitUntil(() => prompts.some((o) => (o as { quiet?: boolean }).quiet === false));
      expect(prompts.at(-1)).toEqual({ quiet: false, locale: "en", ...(known ? { channel: "nightly" } : {}) });
      expect(app.shows("text:/no such channel/")).toBe(false);
    });

  test("the iPhone app says who updates it, with no check and no warning", async () => {
    const app = await open("./App.tsx", {
      ...phone, network: noSettings(),
      modules: { "nsh/updater": {
        shellInfo: { version: null, build: null, nshVersion: "0.10.0", packages: false },
        runningPackage: null, checkForPackage: () => null, checkForUpdate: () => null,
      } },
    });
    await section(app, "version");
    await app.waitFor("Updated by the App Store or TestFlight");
    await app.press("id:privacy");
    expect(app.openedUrls()).toEqual(["https://lvtomatoj.github.io/noob/privacy/"]);
    expect(app.shows("id:check-update")).toBe(false);
    expect(app.shows("id:version-shell")).toBe(false);
  });

  test("with a machine offline, only the ones online are said to run the same code", async () => {
    const view = settingsView(), hosts = [{ host: "linux-box", priority: 0 }, { host: "win-pc", priority: 0 }];
    const app = await open("./App.tsx", { ...desk, network: settingsServer([], { ...view, effective: { ...view.effective, hosts } as typeof view.effective }) });
    await section(app, "version");
    await app.waitFor("id:version-win-pc");
    expect(app.shows("Every machine online runs the same code")).toBe(true);
  });

  test("says what every machine runs, and updates them all after a confirm", async () => {
    let updates = 0;
    const app = await open("./App.tsx", { ...desk, network: { ...noSettings(), [`POST ${URL}/api/fleet/update`]: () => { updates++; return { body: { ok: true } }; } } });
    await section(app, "version");
    await app.waitFor("id:version-linux-box >> text:c1cc085");
    expect(app.shows("id:version-linux-box >> text:/Primary/")).toBe(true);
    app.onDialog((d) => (d.title === "Update all machines?" ? "Cancel" : null));
    await app.press("id:update-fleet");
    await app.waitUntil(() => app.dialogs().length === 1);
    expect(updates).toBe(0);
    app.onDialog((d) => (d.title === "Update all machines?" ? "Update" : null));
    await app.press("id:update-fleet");
    await app.waitUntil(() => updates === 1);
    // busy at once, before any machine reports: a second click sends nothing
    await app.waitFor("Asking every machine to update…");
    expect(app.shows("Updating…")).toBe(true);
    const pressed = await app.press("id:update-fleet").then(() => "pressed", (e: Error) => e.message);
    expect(pressed).toContain("is disabled");
    expect(updates).toBe(1);
  });

  test("the index counts the versions only when the machines differ, and never shows a commit", async () => {
    for (const revs of [["c1cc085f0", "c1cc085f0"], ["c1cc085f0", "0a1b2c3d4"]]) {
      const hosts = revs.map((rev, i) => ({ ...status.hosts[0], host: ["linux-box", "studio-mac-mini-m4-pro"][i], rev }));
      const app = await open("./App.tsx", { ...phone, network: { ...noSettings(), [`GET ${URL}/api/status`]: { body: { ...status, hosts } } } });
      await go(app, "settings");
      await app.waitFor("id:settings-section-version");
      const differ = revs[0] !== revs[1];
      expect([app.shows("id:settings-section-version >> text:2 versions"), app.shows("text:/c1cc085/")]).toEqual([differ, false]);
      await press(app, "version");
      await app.waitFor(differ ? "The machines run different code" : "Every machine runs the same code");
      expect([app.shows("id:version-studio-mac-mini-m4-pro >> text:/^[0-9a-f]{7}$/"), app.shows("id:version-shell")]).toEqual([true, false]); // no shell row while it is fine
    }
  });

  test("a machine that reported no version is not one that runs different code", async () => {
    const hosts = [status.hosts[0], { ...status.hosts[0], host: "old-box", rev: undefined }, { ...status.hosts[0], host: "mac-mini" }];
    const app = await open("./App.tsx", { ...desk, network: { ...noSettings(), [`GET ${URL}/api/status`]: { body: { ...status, hosts } } } });
    await section(app, "version");
    await app.waitFor("1 of 3 machines has not reported a version");
    expect(app.shows("text:/different code/")).toBe(false);
    expect(app.shows("id:version-old-box >> text:Unknown")).toBe(true);
  });

  test("a failed update request says so and lets the owner try again", async () => {
    let updates = 0;
    const app = await open("./App.tsx", { ...desk, network: { ...noSettings(), [`POST ${URL}/api/fleet/update`]: () => { updates++; return { status: 503, body: {} }; } } });
    await section(app, "version");
    app.onDialog((d) => (d.title === "Update all machines?" ? "Update" : null));
    await app.press("id:update-fleet");
    await app.waitFor("id:update-fleet-error");
    expect(app.shows("Couldn't start the update: the server answered 503. Try again.")).toBe(true);
    await app.press("id:update-fleet");
    await app.waitUntil(() => updates === 2);
  });

  test("while an update runs, each machine shows its progress and the button waits", async () => {
    const at = new Date(Date.now() - 60_000).toISOString();
    const mk = (state: string, detail?: string) => ({ at, ts: new Date().toISOString(), state, detail });
    const hosts = [
      { ...status.hosts[0], update: mk("waiting", "等 1 个任务跑完后重启") },
      { ...status.hosts[0], host: "mac-mini", update: mk("done", "abc1234") },
      { ...status.hosts[0], host: "old-box", update: undefined },
      { ...status.hosts[0], host: "win-box", update: mk("failed", "有本地改动或测试没通过，仍在运行旧代码") },
    ];
    const app = await open("./App.tsx", { ...desk, network: { ...noSettings(), [`GET ${URL}/api/status`]: { body: { ...status, hosts, update: { at } } } } });
    await section(app, "version");
    await app.waitFor("等 1 个任务跑完后重启…");
    expect(app.shows("Updated to abc1234")).toBe(true);
    expect(app.shows("Waiting for a reply…")).toBe(true);
    expect(app.shows("Update failed: 有本地改动或测试没通过，仍在运行旧代码")).toBe(true);
    expect(app.shows("Updating · 1/4 done · 1 with problems")).toBe(true);
    expect(app.shows("Updating…")).toBe(true);
  });
});

describe("notifications", () => {
  type Info = { supported: boolean; ios: boolean; standalone: boolean; permission: string; subscribed: boolean; endpoint: string | null; device: string; answers?: boolean };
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
    let prefs: any = {}; // merged, as the Worker does
    const view = () => ({ current: { notify_prefs: prefs }, effective: { agents: [], autonomy: "assisted", routines: [], max_parallel: 2 }, options: { clis: [], autonomy: [] } });
    return {
      ...hub([]),
      [`GET ${URL}/api/push/vapid`]: { body: { publicKey: "BPublicKey" } },
      [`POST ${URL}/api/push/subscribe`]: (r: { body?: string | null }) => (log.subs.push(JSON.parse(r.body!)), { body: { ok: true } }),
      [`POST ${URL}/api/push/unsubscribe`]: (r: { body?: string | null }) => (log.unsubs.push(JSON.parse(r.body!)), { body: { ok: true } }),
      [`POST ${URL}/api/push/test`]: () => (log.tests++, { body: { ok: true } }),
      [`GET ${URL}/api/settings`]: () => ({ body: view() }),
      [`PUT ${URL}/api/settings`]: (r: { body?: string | null }) => {
        const p = JSON.parse(r.body!);
        log.puts.push(p);
        prefs = { ...prefs, ...p.notify_prefs, kinds: { ...prefs.kinds, ...p.notify_prefs.kinds } };
        return { body: view() };
      },
    };
  }
  const newLog = () => ({ subs: [] as unknown[], unsubs: [] as unknown[], tests: 0, puts: [] as unknown[] });

  test("enable on this device, send a test, turn a kind off, set quiet hours", async () => {
    const log = newLog();
    const app = await open("./App.tsx", { ...phone, host: { handlers: browser(device()) }, network: server(log) });
    await section(app, "notify");
    await app.waitFor("id:push-enable");
    expect(app.shows("text:Android · Chrome gets no notifications.")).toBe(true);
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
    expect(log.puts[0]).toEqual({ notify_prefs: { kinds: { result: false } } }); // the rest may have been changed on another device
    await app.press("id:quiet-menu");
    await app.press("id:quiet-22:00-08:00");
    await app.waitUntil(() => log.puts.length === 2);
    const tz = new Intl.DateTimeFormat().resolvedOptions().timeZone; // the hours are this device's
    expect(log.puts[1]).toEqual({ notify_prefs: { quiet_hours: { start: "22:00", end: "08:00" }, tz } });
    await app.waitFor("text:/^Sign-ins and urgent decisions/");
    expect(app.shows("text:/Time zone/")).toBe(false); // named only when it is another device's
    expect(app.accessibility("id:notify-result")?.checked).toBe("false");
    await app.waitUntil(() => !app.shows("id:settings-toast") && !app.shows("id:quiet-22:00-08:00")); // both lie over the buttons
    await app.press("id:push-disable");
    await app.waitUntil(() => log.unsubs.length === 1);
    expect(log.unsubs[0]).toEqual({ endpoint: "https://push.test/e1" });
  });

  test("quiet hours set on a device elsewhere name its time zone, and each kind says what it is", async () => {
    const view = { ...settingsView(), current: { notify_prefs: { quiet_hours: { start: "22:00", end: "08:00" }, tz: "Pacific/Kiritimati" } } };
    const app = await open("./App.tsx", { ...phone, host: { handlers: browser(device()) }, network: { ...server(newLog()), [`GET ${URL}/api/settings`]: { body: view } } });
    await section(app, "notify");
    await app.waitFor("text:/Time zone: Pacific\\/Kiritimati\\./");
    expect(app.shows("What needs your call")).toBe(true);
  });

  test("a window says in one line what this device gets, and shows the day's quiet part", async () => {
    const log = newLog();
    const app = await open("./App.tsx", { ...desk, host: { handlers: browser(device({ subscribed: true, permission: "granted", endpoint: "https://push.test/e1" })) }, network: server(log) });
    await section(app, "notify");
    await app.waitFor("All five kinds are sent");
    expect(app.shows("id:notify-preview >> text:Needs your call")).toBe(true);
    expect(app.shows("id:push-enable")).toBe(false);
    await app.press("id:notify-result");
    await app.waitFor("4 of 5 kinds are sent");
    await app.press("id:quiet-23:00-07:00");
    await app.waitUntil(() => log.puts.length === 2);
    expect((log.puts[1] as { notify_prefs: object }).notify_prefs).toMatchObject({ quiet_hours: { start: "23:00", end: "07:00" } });
    expect(quietParts(null)).toEqual([]);
    expect(quietParts({ start: "22:00", end: "08:00" })).toEqual([[0, 8 / 24], [22 / 24, 1]]);
    expect(quietParts({ start: "00:00", end: "09:00" })).toEqual([[0, 9 / 24]]);
  });

  for (const answers of [true, false]) test(`answering on the notification is ${answers ? "" : "not "}promised where the browser shows ${answers ? "" : "no "}buttons`, async () => {
    const app = await open("./App.tsx", { ...desk, host: { handlers: browser(device({ subscribed: true, permission: "granted", answers })) }, network: server(newLog()) });
    await section(app, "notify");
    await app.waitFor("text:/^A press opens the card it is about/");
    expect([app.shows("text:/answer right on the notification/"), app.shows("id:notify-preview >> text:Merge")]).toEqual([answers, answers]);
  });

  test("the phone's large clock keeps going", async () => {
    const at = new Date(2026, 11, 26, 9, 27);
    const app = await open("./App.tsx", { ...phone, clock: { time: at }, host: { handlers: browser(device()) }, network: server(newLog()) });
    await section(app, "notify");
    expect(app.shows("id:phone-notify >> text:/^09:2/")).toBe(true);
    await app.clock!.runFor(10 * 60_000);
    expect(app.shows("id:phone-notify >> text:/^09:3/")).toBe(true);
  });

  test("a refused permission is explained", async () => {
    const app = await open("./App.tsx", { ...phone, host: { handlers: browser(device(), "denied") }, network: server(newLog()) });
    await section(app, "notify");
    await app.press("id:push-enable");
    await app.waitFor("text:/Notifications are blocked/");
  });

  test("iPhone in Safari: notification setup is in settings", async () => {
    const app = await open("./App.tsx", {
      ...phone,
      host: { handlers: browser(device({ supported: false, ios: true, permission: "unsupported", device: "iPhone · Safari" })) },
      network: server(newLog()),
    });
    await section(app, "notify");
    await app.waitFor("text:/Add to Home Screen/");
    expect(app.enabled("id:push-enable")).toBe(false);
  });

  test("logging out turns this device's notifications off", async () => {
    const log = newLog();
    const app = await open("./App.tsx", {
      ...phone,
      host: { handlers: browser(device({ subscribed: true, permission: "granted", endpoint: "https://push.test/e1" })) },
      network: { ...server(log), [`POST ${URL}/api/auth/logout`]: { body: { ok: true } } },
    });
    await section(app, "account");
    app.onDialog((d) => (d.title === "Sign out?" ? "Sign out" : null));
    await app.press("id:logout");
    await app.waitFor("id:send-code");
    expect(app.dialogs()[0].title).toBe("Sign out?");
    expect(log.unsubs).toEqual([{ endpoint: "https://push.test/e1" }]);
  });
});
