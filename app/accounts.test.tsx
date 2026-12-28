// Settings › AI accounts.
import { describe, expect, open, test } from "nsh/test";
import { STORAGE, URL, go, hub, status, ts } from "./testing";

const wide = { storage: { ...STORAGE, "hub.showPrivate": "1" }, width: 1200, height: 800, platform: "macos" as const };
describe("AI accounts", () => {
  function server(puts: unknown[]) {
    let v = {
      current: { claude_accounts: {} },
      effective: { autonomy: "onboarding", routines: [], max_parallel: 2, clis: ["claude", "codex"] },
      options: { clis: [["claude", "codex"], ["codex", "claude"], ["agy"]], autonomy: [] },
    };
    return {
      ...hub([]),
      [`GET ${URL}/api/secrets`]: { body: { secrets: [] } },
      [`GET ${URL}/api/settings`]: () => ({ body: v }),
      [`PUT ${URL}/api/settings`]: (r: { body?: string | null }) => {
        const patch = JSON.parse(r.body!);
        puts.push(patch);
        v = { ...v, current: { ...v.current, ...patch, claude_accounts: { ...v.current.claude_accounts, ...patch.claude_accounts } } };
        return { body: v };
      },
    };
  }

  test("settings edits a Claude API account's one key and one host in place", async () => {
    const puts: any[] = [];
    const sent: any[] = [], asked: any[] = [];
    let keys: { name: string; updated: string }[] = [
      { name: "CLAUDE_ACCOUNT_GW_API_KEY", updated: "2026-12-01T00:00:00Z" },
      { name: "CLAUDE_ACCOUNT_GW_BASE_URL", updated: "2026-12-01T00:00:00Z" },
    ];
    const vals: Record<string, string> = { CLAUDE_ACCOUNT_GW_API_KEY: "sk-ant-api03-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-wxyz", CLAUDE_ACCOUNT_GW_BASE_URL: "https://a.example.com" };
    const app = await open("./App.tsx", { ...wide, network: {
      ...server(puts),
      [`GET ${URL}/api/secrets`]: () => ({ body: { secrets: keys } }),
      [`POST ${URL}/api/secrets/reveal`]: (r: { body?: string | null }) => {
        const b = JSON.parse(r.body!); asked.push(b.names);
        return { body: { values: Object.fromEntries((b.names as string[]).filter((n) => vals[n]).map((n) => [n, vals[n]])) } };
      },
      [`PUT ${URL}/api/secrets`]: (r: { body?: string | null }) => {
        const b = JSON.parse(r.body!); sent.push(b);
        keys = keys.filter((k) => k.name !== b.name);
        if (b.value) { keys.push({ name: b.name, updated: "2026-12-07T00:00:00Z" }); vals[b.name] = b.value; }
        return { body: { secrets: keys } };
      },
    } });
    await go(app, "settings");
    await app.press("id:settings-tab-claude");
    await app.waitFor("text:API Key · Host");
    // the list row shows the key's first and last characters, only the middle hidden, so accounts can be told apart
    await app.waitFor("id:account-peek-gw");
    expect(app.shows("text:sk-ant-api03-AbCd••••wxyz")).toBe(true);
    expect(asked[0]).toEqual(["CLAUDE_ACCOUNT_GW_API_KEY"]);
    await app.press("id:account-gw");
    await app.waitFor("id:account-keys");
    // stored values come back as labels: the host in full, the key masked until shown
    await app.waitFor("text:https://a.example.com");
    expect(asked.at(-1).sort()).toEqual(["CLAUDE_ACCOUNT_GW_API_KEY", "CLAUDE_ACCOUNT_GW_BASE_URL"]);
    expect(app.count("text:sk-ant-api03-AbCd••••wxyz")).toBe(2); // the list row and the editor
    expect(app.shows("text:sk-ant-api03-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-wxyz")).toBe(false);
    await app.press("id:account-cred-claude_account_gw_api_key-show");
    await app.waitFor("text:sk-ant-api03-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-wxyz");
    // the only key cannot be deleted on its own (Delete removes the account)
    expect(app.count("id:account-cred-claude_account_gw_api_key-delete")).toBe(0);
    // one key and one host per account: nothing to add beside them
    expect(app.count("id:account-add-key")).toBe(0);
    expect(app.count("id:account-add-base")).toBe(0);
    // Edit turns the key into a field showing the full stored value, not dots
    await app.press("id:account-cred-claude_account_gw_api_key-edit");
    expect(app.value("id:account-cred-claude_account_gw_api_key-input")).toBe("sk-ant-api03-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-wxyz");
    // Edit turns the host into a field holding its old value
    await app.press("id:account-cred-claude_account_gw_base_url-edit");
    expect(app.value("id:account-cred-claude_account_gw_base_url-input")).toBe("https://a.example.com");
    await app.clear("id:account-cred-claude_account_gw_base_url-input");
    await app.type("id:account-cred-claude_account_gw_base_url-input", "https://a2.example.com");
    await app.press("id:account-save");
    await app.waitUntil(() => sent.length === 1);
    expect(sent).toEqual([{ name: "CLAUDE_ACCOUNT_GW_BASE_URL", value: "https://a2.example.com" }]);
    await app.waitUntil(() => app.count("id:account-editor") === 0);
    // an untouched editor writes no credential
    await app.press("id:account-gw");
    await app.waitFor("text:https://a2.example.com");
    await app.press("id:account-save");
    await app.waitUntil(() => app.count("id:account-editor") === 0);
    expect(sent.length).toBe(1);
  });

  test("saving an account left with numbered keys from 1.2.11 keeps one key under the plain name", async () => {
    const puts: any[] = [];
    const sent: any[] = [];
    let keys: { name: string; updated: string }[] = [
      { name: "CLAUDE_ACCOUNT_SE_API_KEY_2", updated: "2026-12-07T00:00:00Z" },
      { name: "CLAUDE_ACCOUNT_SE_API_KEY_3", updated: "2026-12-07T00:00:00Z" },
      { name: "CLAUDE_ACCOUNT_SE_BASE_URL", updated: "2026-12-07T00:00:00Z" },
    ];
    const vals: Record<string, string> = { CLAUDE_ACCOUNT_SE_API_KEY_2: "sk-two", CLAUDE_ACCOUNT_SE_API_KEY_3: "sk-three", CLAUDE_ACCOUNT_SE_BASE_URL: "https://gw.example.com" };
    const app = await open("./App.tsx", { ...wide, network: {
      ...server(puts),
      [`GET ${URL}/api/secrets`]: () => ({ body: { secrets: keys } }),
      [`POST ${URL}/api/secrets/reveal`]: (r: { body?: string | null }) => {
        const b = JSON.parse(r.body!);
        return { body: { values: Object.fromEntries((b.names as string[]).filter((n) => vals[n]).map((n) => [n, vals[n]])) } };
      },
      [`PUT ${URL}/api/secrets`]: (r: { body?: string | null }) => {
        const b = JSON.parse(r.body!); sent.push(b);
        keys = keys.filter((k) => k.name !== b.name);
        if (b.value) { keys.push({ name: b.name, updated: "2026-12-07T00:00:00Z" }); vals[b.name] = b.value; }
        return { body: { secrets: keys } };
      },
    } });
    await go(app, "settings");
    await app.press("id:settings-tab-claude");
    await app.waitFor("text:API Key · Host");
    await app.press("id:account-se");
    // the key in use (the lowest number) is the one shown
    await app.waitFor("id:account-cred-claude_account_se_api_key_2-show");
    expect(app.count("id:account-cred-claude_account_se_api_key_3-show")).toBe(0);
    await app.waitFor("text:https://gw.example.com");
    await app.press("id:account-save");
    await app.waitUntil(() => sent.length === 3);
    expect(sent).toEqual([
      { name: "CLAUDE_ACCOUNT_SE_API_KEY", value: "sk-two" },
      { name: "CLAUDE_ACCOUNT_SE_API_KEY_2", value: null },
      { name: "CLAUDE_ACCOUNT_SE_API_KEY_3", value: null },
    ]);
    expect(keys.map((k) => k.name).sort()).toEqual(["CLAUDE_ACCOUNT_SE_API_KEY", "CLAUDE_ACCOUNT_SE_BASE_URL"]);
  });

  test("AI accounts show what the machines report", async () => {
    const puts: any[] = [];
    const keys = [{ name: "CLAUDE_ACCOUNT_GW_API_KEY", updated: "2026-12-01T00:00:00Z" }];
    const st = { ...status, hosts: [{ ...status.hosts[0], accounts: [
      { cli: "claude", name: "gw", label: "Gateway", auth: "api", mode: "auto", identity: "gw.example.com", state: "cooldown", until: ts(90) },
      { cli: "codex", name: "default", label: "Gateway", auth: "oauth", mode: "auto", state: "ok", active: true },
    ] }] };
    const app = await open("./App.tsx", { ...wide, network: {
      ...server(puts),
      [`GET ${URL}/api/status`]: { body: st },
      [`GET ${URL}/api/secrets`]: () => ({ body: { secrets: keys } }),
    } });
    await go(app, "settings");
    await app.press("id:settings-tab-claude");
    await app.waitFor("id:account-status-gw-cooldown");
    await app.waitFor("id:account-status-codex.default-active");
    // two accounts of one name are told apart by their program
    expect([app.shows("text:Claude · Gateway"), app.shows("text:Codex · Gateway")]).toEqual([true, true]);
    expect(app.shows("text:In use · linux-box")).toBe(true);
    // no switch on the rows: pausing lives in the editor
    expect(app.count("id:account-enabled-gw")).toBe(0);
  });

  test("an account's cooldown names the machines cooling and drops one already over", async () => {
    const puts: any[] = [];
    const keys = [{ name: "CLAUDE_ACCOUNT_GW_API_KEY", updated: "2026-12-01T00:00:00Z" }, { name: "CLAUDE_ACCOUNT_OLD_API_KEY", updated: "2026-12-01T00:00:00Z" }];
    const h = status.hosts[0];
    const st = { ...status, hosts: [
      { ...h, accounts: [
        { cli: "claude", name: "gw", auth: "api", mode: "auto", state: "cooldown", until: ts(90) },
        { cli: "claude", name: "old", auth: "api", mode: "auto", state: "cooldown", until: ts(30) },
      ] },
      { ...h, host: "studio", accounts: [
        { cli: "claude", name: "gw", auth: "api", mode: "auto", state: "ok", active: true },
        { cli: "claude", name: "old", auth: "api", mode: "auto", state: "ok" },
      ] },
    ] };
    const app = await open("./App.tsx", { ...wide, network: {
      ...server(puts),
      [`GET ${URL}/api/status`]: { body: st },
      [`GET ${URL}/api/secrets`]: () => ({ body: { secrets: keys } }),
    } });
    await go(app, "settings");
    await app.press("id:settings-tab-claude");
    await app.waitFor("id:account-status-gw-cooldown");
    expect(app.shows("text:In use · studio")).toBe(true);
    expect(app.shows("text:/^Out of quota · linux-box, back at /")).toBe(true);
    // the heartbeat still says "cooldown" but its time is over: no badge claiming a past time
    expect(app.count("id:account-status-old-cooldown")).toBe(0);
  });

  test("settings renames a Claude account and sets its priority", async () => {
    const puts: any[] = [];
    const keys = [{ name: "CLAUDE_ACCOUNT_STUDIO_WORK_TOKEN", updated: "2026-12-05T00:00:00Z" }];
    const app = await open("./App.tsx", { ...wide, network: {
      ...server(puts),
      [`GET ${URL}/api/secrets`]: () => ({ body: { secrets: keys } }),
    } });
    await go(app, "settings");
    await app.press("id:settings-tab-claude");
    await app.press("id:account-studio_work");
    await app.waitFor("id:account-label");
    // the token shows as a label (masked when its value can be read, else when it was saved), not as an empty field
    expect(app.count("id:account-token")).toBe(0);
    await app.waitFor("id:account-cred-claude_account_studio_work_token");
    // the on/off switch lives in the editor, not on the list row
    expect(app.count("id:account-enabled")).toBe(1);
    // the current name and priority are filled in, not only shown as placeholders
    expect(app.value("id:account-label")).toBe("studio_work");
    expect(app.value("id:account-priority")).toBe("0");
    // Escape closes the dialog and stays on the settings page
    await app.keyboard.press("escape");
    await app.waitUntil(() => app.count("id:account-label") === 0);
    expect(app.count("id:account-studio_work")).toBe(1);
    await app.press("id:account-studio_work");
    await app.waitFor("id:account-label");
    await app.clear("id:account-label");
    await app.type("id:account-label", "Studio");
    await app.clear("id:account-priority");
    await app.type("id:account-priority", "5");
    await app.press("id:account-save");
    await app.waitUntil(() => puts.some((p) => p.claude_accounts));
    expect(puts.find((p) => p.claude_accounts).claude_accounts).toEqual({ studio_work: { label: "Studio", priority: 5 } });
    // Codex is configured the same way
    await app.press("id:account-codex.default");
    await app.clear("id:account-priority");
    await app.type("id:account-priority", "-1");
    await app.press("id:account-save");
    await app.waitUntil(() => puts.some((p) => p.claude_accounts?.["codex.default"]));
    expect(puts.find((p) => p.claude_accounts?.["codex.default"]).claude_accounts).toEqual({ "codex.default": { label: "", priority: -1 } });
    // pausing an account is done in its editor and saved with it; the list row only says "Paused"
    await app.waitUntil(() => app.count("id:account-editor") === 0);
    expect(app.count("id:account-enabled-studio_work")).toBe(0);
    await app.press("id:account-studio_work");
    await app.waitFor("id:account-enabled");
    await app.press("id:account-enabled");
    await app.press("id:account-save");
    await app.waitUntil(() => puts.some((p) => p.claude_accounts?.studio_work?.enabled === false));
    expect(puts.find((p) => p.claude_accounts?.studio_work?.enabled === false).claude_accounts.studio_work.enabled).toBe(false);
    await app.waitFor("id:account-status-studio_work-paused");
    // Antigravity sits beside them, signed in on each machine
    await app.press("id:account-agy.default");
    await app.waitFor("text:/^Run `agy` on each machine/");
    await app.clear("id:account-priority");
    await app.type("id:account-priority", "2");
    await app.press("id:account-save");
    await app.waitUntil(() => puts.some((p) => p.claude_accounts?.["agy.default"]));
    expect(puts.find((p) => p.claude_accounts?.["agy.default"]).claude_accounts).toEqual({ "agy.default": { label: "", priority: 2 } });
  });

  test("phone orders machine logins, hides identities and pins only the chosen machine", async () => {
    const puts: unknown[] = [], pins: unknown[] = [];
    const accounts = [
      { cli: "claude", name: "default", auth: "oauth", mode: "auto", state: "ok", identity: "demo@example.com" },
      { cli: "claude", name: "work", auth: "api", mode: "auto", state: "ok" },
      { cli: "codex", name: "default", auth: "oauth", mode: "auto", state: "ok" },
      { cli: "agy", name: "default", auth: "oauth", mode: "auto", state: "ok" },
    ];
    const app = await open("./App.tsx", { storage: STORAGE, width: 390, height: 844, platform: "ios", network: {
      ...server(puts),
      [`GET ${URL}/api/status`]: { body: { ...status, hosts: [{ ...status.hosts[0], accounts }] } },
      [`POST ${URL}/api/fleet/auth`]: (r: { body?: string | null }) => { pins.push(JSON.parse(r.body!)); return { body: { ok: true } }; },
    } });
    await go(app, "settings");
    await app.press("id:settings-section-claude");
    await app.waitFor("id:account-rank-work");
    expect(app.shows("id:account-rank-agy.default")).toBe(false);
    await app.press("id:account-order-codex,claude");
    await app.waitFor("text:Codex first");
    await app.waitUntil(() => puts.length === 1);
    expect(puts[0]).toEqual({ clis: { areas: { general: ["codex", "claude"] } } });
    await app.press("id:account-default");
    await app.waitFor("id:account-quota");
    expect(app.shows("text:/In use.*demo@example|Available.*demo@example/")).toBe(false);
    await app.press("id:account-pin-linux-box");
    await app.waitFor("text:Unpin");
    await app.press("id:account-pin-linux-box");
    await app.waitUntil(() => pins.length === 2);
    expect(pins).toEqual([{ host: "linux-box", cli: "claude", mode: "oauth" }, { host: "linux-box", cli: "claude", mode: "auto" }]);
  });

  test("adding an API account retries a failed preference save without resending credentials", async () => {
    const puts: unknown[] = [], sent: unknown[] = [], names: { name: string; updated: string }[] = [];
    const net = server(puts);
    let fail = true;
    const app = await open("./App.tsx", { ...wide, network: {
      ...net,
      [`PUT ${URL}/api/secrets`]: (r: { body?: string | null }) => {
        const b = JSON.parse(r.body!);
        sent.push(b);
        names.push({ name: b.name, updated: ts(59) });
        return { body: { secrets: names } };
      },
      [`PUT ${URL}/api/settings`]: (r: { body?: string | null }) => {
        if (fail) { fail = false; return { status: 500 }; }
        return net[`PUT ${URL}/api/settings`](r);
      },
    } });
    await go(app, "settings");
    await app.press("id:settings-tab-claude");
    await app.press("id:account-new");
    await app.type("id:account-name", "studio");
    await app.type("id:account-token", "unused");
    await app.press("id:account-api");
    await app.type("id:account-key", "test-key");
    await app.type("id:account-base", "https://api.example.com");
    await app.press("id:account-save");
    await app.waitFor("id:account-note");
    expect(app.value("id:account-name")).toBe("studio");
    expect(app.value("id:account-key")).toBe("test-key");
    await app.press("id:account-save");
    await app.waitUntil(() => !app.shows("id:account-editor"));
    expect(sent).toEqual([{ name: "CLAUDE_ACCOUNT_STUDIO_API_KEY", value: "test-key" }, { name: "CLAUDE_ACCOUNT_STUDIO_BASE_URL", value: "https://api.example.com" }]);
    expect(puts).toEqual([{ claude_accounts: { studio: { enabled: true } } }]);
  });

  test("a cooldown ends locally while the account is open, without another machine report", async () => {
    const until = new Date(Date.now() + 20_000).toISOString();
    const accounts = [{ name: "default", cli: "claude", auth: "oauth", state: "cooldown", until }];
    const app = await open("./App.tsx", { ...wide, clock: {}, network: {
      ...server([]),
      [`GET ${URL}/api/status`]: { body: { ...status, hosts: [{ ...status.hosts[0], accounts }] } },
    } });
    await go(app, "settings");
    await app.press("id:settings-tab-claude");
    await app.waitFor("id:account-status-default-cooldown");
    await app.press("id:account-default");
    await app.waitFor("id:account-quota >> text:/^Quota available on 0/");
    await app.clock!.runFor(21_000);
    await app.waitFor("id:account-quota >> text:/^Quota available on 1/");
    expect(app.shows("id:account-status-default-cooldown")).toBe(false);
  });

  test("an account outside the order of use is not counted as available", async () => {
    const until = new Date(Date.now() + 3600_000).toISOString();
    const accounts = [...["claude", "codex"].map((cli) => ({ name: "default", cli, auth: "oauth", state: "cooldown", until })), { name: "default", cli: "agy", state: "ok" }];
    const app = await open("./App.tsx", { ...wide, network: { ...server([]), [`GET ${URL}/api/status`]: { body: { ...status, hosts: [{ ...status.hosts[0], accounts }] } } } });
    await go(app, "settings");
    await app.waitFor("id:settings-tab-claude >> text:0 usable");
    await app.press("id:settings-tab-claude");
    await app.waitFor("id:accounts-other >> id:account-agy.default");
    const texts = app.texts();
    expect(texts[texts.indexOf("Available now") + 1]).toBe("0");
  });

  test("a private Host stays hidden and removing it leaves the account until a separate confirmation", async () => {
    const prefix = "CLAUDE_ACCOUNT_STUDIO_";
    const values: Record<string, string> = { [prefix + "API_KEY"]: "test-key", [prefix + "BASE_URL"]: "https://api.example.com" };
    const sent: unknown[] = [], keys = () => Object.keys(values).map((name) => ({ name, updated: ts(30) }));
    const app = await open("./App.tsx", { ...wide, storage: STORAGE, network: {
      ...server([]),
      [`GET ${URL}/api/secrets`]: () => ({ body: { secrets: keys() } }),
      [`POST ${URL}/api/secrets/reveal`]: (r: { body?: string | null }) => {
        const { names } = JSON.parse(r.body!);
        return { body: { values: Object.fromEntries(names.map((n: string) => [n, values[n]])) } };
      },
      [`PUT ${URL}/api/secrets`]: (r: { body?: string | null }) => {
        const body = JSON.parse(r.body!);
        sent.push(body);
        delete values[body.name];
        return { body: { secrets: keys() } };
      },
    } });
    await go(app, "settings");
    await app.press("id:settings-tab-claude");
    await app.press("id:account-studio");
    await app.waitFor("text:****");
    expect(app.shows("text:https://api.example.com")).toBe(false);
    app.onDialog(() => "Cancel");
    await app.press("id:account-cred-claude_account_studio_base_url-delete");
    await app.waitUntil(() => app.dialogs().length === 1);
    expect(sent.length).toBe(0);
    app.onDialog(() => "Delete");
    await app.press("id:account-cred-claude_account_studio_base_url-delete");
    await app.waitFor("id:account-add-base");
    expect(sent).toEqual([{ name: prefix + "BASE_URL", value: null }]);
    await app.press("id:account-delete");
    await app.waitUntil(() => !app.shows("id:account-studio"));
    expect(app.dialogs().length).toBe(3);
    expect(sent[1]).toEqual({ name: prefix + "API_KEY", value: null });
  });

  test("subscription quota bars and reset times render on account rows and in the detail editor", async () => {
    const reset5h = new Date(Date.now() + 135 * 60_000).toISOString();
    const reset7d = new Date(Date.now() + 72 * 3600_000).toISOString();
    const accounts = [{
      cli: "claude", name: "default", auth: "oauth", mode: "auto", state: "ok", active: true,
      quota: {
        checkedAt: new Date(Date.now() - 120_000).toISOString(),
        plan: "Max",
        windows: [
          { id: "five_hour", kind: "session" as const, usedPct: 38, resetsAt: reset5h, windowMins: 300 },
          { id: "seven_day", kind: "weekly" as const, usedPct: 56, resetsAt: reset7d, windowMins: 10080 },
        ],
      },
    }];
    const app = await open("./App.tsx", { ...wide, network: {
      ...server([]),
      [`GET ${URL}/api/status`]: { body: { ...status, hosts: [{ ...status.hosts[0], accounts }] } },
    } });
    await go(app, "settings");
    await app.press("id:settings-tab-claude");
    await app.waitFor("id:account-quota-bars-default");
    expect(app.shows("text:/62% · /")).toBe(true);
    await app.press("id:account-default");
    await app.waitFor("id:account-quota-detail");
    expect(app.shows("id:account-quota-detail-five_hour")).toBe(true);
    expect(app.shows("id:account-quota-detail-seven_day")).toBe(true);
  });
});
