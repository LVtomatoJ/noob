import { describe, expect, open, test } from "nsh/test";

const demo = (width = 1280, height = 820) => open("./App.tsx", { storage: { "hub.url": "http://demo", "hub.token": "demo", "hub.notifyAsked": "1", "hub.lang": "zh" }, width, height, colorScheme: "light" });

const URL = "http://hub.test:8787";
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const machine = (host: string, extra: object = {}) => ({
  host, caps: ["os:linux", `host:${host}`, "cli:gh", "docker"], seen: ago(0), busy: 0, stats: { loadRatio: 0.2, memFreePct: 60, diskFreeGB: 200 }, clis: ["claude"],
  accounts: [{ cli: "claude", name: "default", state: "ok", identity: "Subscription token" }], running: [], recent: [], rev: "aaaaaaa1111", ...extra,
});
const hosts = [
  machine("mini", { primary: true, worker_disabled: true }),
  machine("box", { accounts: [
    { cli: "claude", name: "default", state: "ok", identity: "Subscription token" },
    { cli: "claude", name: "work", label: "Work", state: "cooldown", until: ago(5) },
    { cli: "codex", name: "default", state: "login", identity: "me@example.com" },
  ], stats: { loadRatio: 0.2, memFreePct: 60, diskFreeGB: 4 }, running: [{ id: "T-0007", title: "Check the gallery", agent: "noob", started: ago(12) }] }),
  machine("tower", { rev: "bbbbbbb2222", clis: ["codex"], accounts: [{ cli: "codex", name: "default", state: "cooldown", until: ago(-90), identity: "other@example.com" }, { cli: "codex", name: "spare", state: "off" }] }),
];
const known = (host: string, extra: object = {}) => ({ host, priority: 0, tags: [], caps: ["os:linux", "docker"], ...extra });
const view = { current: {}, effective: { agents: [], autonomy: "assisted", clis: ["claude", "codex"], routines: [], max_parallel: null, hosts: [known("mini", { primary: true }), known("box"), known("tower"), known("attic", { caps: ["os:windows", "gpu"], tags: ["gpu"] })] },
  options: { clis: [["claude", "codex"], ["agy", "claude"]], autonomy: ["assisted"] } };

/** The page on a made-up server; `net` answers in place of the usual replies. */
async function page(net: object = {}, status: object = {}, size: { width: number; height: number; platform?: "ios" } = { width: 1200, height: 1500 }, storage: object = {}) {
  const app = await open("./App.tsx", {
    storage: { "hub.url": URL, "hub.token": "tok", "hub.notifyAsked": "1", ...storage }, ...size, colorScheme: "light",
    network: {
      [`GET ${URL}/api/feed`]: { body: { events: [] } }, [`GET ${URL}/api/feed?*`]: { body: { events: [] } },
      [`GET ${URL}/api/status`]: { body: { tasks: {}, active: [], recent: [], decisions: [], hosts, ...status } },
      [`GET ${URL}/api/settings`]: { body: view }, ...net,
    },
  });
  await app.waitFor("id:workbench");
  if (size.width < 700) await app.press("label:Menu");
  await app.press("id:nav-machines");
  await app.waitFor("id:machine-box");
  return app;
}

describe("machines", () => {
  test("the demo's machines open their page and their task, the offline one stays quiet", async () => {
    const app = await demo();
    await app.waitFor("id:workbench");
    await app.press("id:nav-machines");
    await app.waitFor("id:machine-offline-win-pc");
    expect(app.count("id:primary-studio")).toBe(1);
    await app.waitFor("text:/备用 额度用完，.* 恢复/");
    expect(app.shows("text:/1 个账号可用 · 1 个额度用完/")).toBe(true);
    await app.press("id:machine-task-T-0117");
    await app.waitFor("id:task-page");
    await app.press("id:nav-machines");
    await app.press("id:machine-open-linux-box");
    await app.waitFor("id:auth-codex");
  });

  test("says what is not as it should be, and counts each account once", async () => {
    const app = await page();
    // a cooldown that is over by the clock is usable again, though the heartbeat still says otherwise
    expect(app.shows("text:/Work usable/")).toBe(true);
    expect(app.shows("4 GB disk free")).toBe(true);
    expect(app.shows("Schedules and judges only, takes no tasks")).toBe(true);
    expect(app.shows("id:machine-version-tower")).toBe(true);
    expect(app.shows("id:machine-version-box")).toBe(false);
    // Claude's shared login is one account on two machines; paused ones are left out
    expect(app.shows("2 accounts usable")).toBe(true);
    expect(app.shows("text:/^1 out of quota, back at .* · 1 needs signing in$/")).toBe(true);
    expect(app.shows("Not on any machine that is online")).toBe(true);
    await app.waitFor("id:machine-offline-attic");
    await app.press("id:manage-accounts");
    await app.waitFor("id:account-codex.default");
    const spent = (name: string, min: number) => ({ cli: "claude", name, state: "cooldown", until: ago(-min) });
    const out = await page({}, { hosts: [machine("box", { accounts: [spent("default", 90), spent("work", 45)] })] });
    expect(out.shows("text:/^2 out of quota, the first back at /")).toBe(true);
  });

  test("updates every machine after a confirm and follows each one", async () => {
    let updates = 0;
    const at = ago(1);
    const app = await page({ [`POST ${URL}/api/fleet/update`]: () => { updates++; return { body: { ok: true } }; } });
    app.onDialog((d) => (d.title === "Update all machines?" ? "Update" : null));
    await app.press("id:machines-update");
    await app.waitFor("Asking every machine to update…");
    expect(updates).toBe(1);
    expect(await app.press("id:machines-update").then(() => "pressed", (e: Error) => e.message)).toContain("is disabled");
    const going = await page({}, { update: { at }, hosts: [machine("mini", { primary: true, update: { at, ts: at, state: "done", detail: "ccccccc" } }), machine("box", { update: { at, ts: at, state: "updating" } })] });
    expect(going.shows("Updating · 1/2 done")).toBe(true);
    expect(going.shows("Updated to ccccccc")).toBe(true);
    expect(going.shows("Pulling and testing the new code…")).toBe(true);
  });

  test("saves the runner order, the parallel limit, priority and tags", async () => {
    const puts: any[] = [];
    let current: any = {};
    const app = await page({ [`PUT ${URL}/api/settings`]: (r: { body?: string | null }) => { const p = JSON.parse(r.body!); puts.push(p); current = { ...current, ...p, fleet: { ...current.fleet, ...p.fleet } }; return { body: { ...view, current } }; } });
    await app.waitFor("text:/^Not set: /");
    await app.press("id:runners-general");
    await app.press("id:runners-general-agy,claude");
    await app.waitUntil(() => !app.shows("id:runners-general-agy,claude") && app.shows("Antigravity → Claude"));
    await app.press("id:parallel-inc");
    await app.waitUntil(() => puts.length === 2);
    await app.press("id:priority-box-inc");
    await app.press("id:priority-box-inc");
    await app.type("id:tags-mini", "Android, windows-vm");
    expect(puts.length).toBe(2); // drafts until Save
    await app.press("id:priority-save");
    await app.press("id:tags-save");
    await app.waitUntil(() => puts.length === 4);
    expect(puts).toEqual([
      { clis: { areas: { general: ["agy", "claude"] } } }, { host: { max_parallel: 3 } },
      { fleet: { host_priority: { box: 2 } } }, { fleet: { host_tags: { mini: ["android", "windows-vm"] } } },
    ]);
    await app.waitUntil(() => !app.shows("id:tags-save") && !app.shows("id:priority-save"));
  });

  test("a tag the primary would drop is named and not sent; what was typed outlasts leaving the page", async () => {
    const puts: unknown[] = [];
    const app = await page({ [`PUT ${URL}/api/settings`]: (r: { body?: string | null }) => { puts.push(JSON.parse(r.body!)); return { body: view }; } });
    await app.waitFor("id:tags-mini");
    for (const [typed, said] of [["bench, 安卓", "安卓"], ["os:linux", "os:linux"], ["-cli:gh", "-cli:gh"], ["a".repeat(33), "aaa"]]) {
      await app.clear("id:tags-mini");
      await app.type("id:tags-mini", typed!);
      await app.waitFor(`text:/^mini: “${said}.*” cannot be a tag/`);
      expect(app.enabled("id:tags-save")).toBe(false);
    }
    await app.clear("id:tags-mini");
    await app.type("id:tags-mini", Array.from({ length: 21 }, (_, i) => `t${i}`).join(" "));
    await app.waitFor("text:/at most 20 tags, there are 21/");
    await app.clear("id:tags-mini");
    await app.type("id:tags-mini", "bench, -docker");
    await app.press("id:nav-skills");
    await app.press("id:nav-machines");
    await app.waitFor("id:tags-save");
    expect(app.value("id:tags-mini")).toBe("bench, -docker");
    await app.press("id:tags-save");
    await app.waitUntil(() => puts.length === 1);
    expect(puts).toEqual([{ fleet: { host_tags: { mini: ["bench", "-docker"] } } }]);
  });

  test("a server no primary has reported to yet opens on every page, and takes settings", async () => {
    // what the Worker answers then: no hosts, tasks or decisions, and empty settings that a save only adds to
    const puts: unknown[] = [];
    const app = await open("./App.tsx", { storage: { "hub.url": URL, "hub.token": "tok", "hub.notifyAsked": "1" }, width: 1200, height: 1500, network: {
      [`GET ${URL}/api/feed*`]: { body: { events: [] } }, [`GET ${URL}/api/channels`]: { body: { channels: [] } }, [`GET ${URL}/api/files/list?*`]: { body: { files: [] } },
      [`GET ${URL}/api/status`]: { body: { hub: { online: false }, skills: { rev: 0, mode: "review", pending: 0 } } }, [`GET ${URL}/api/skills`]: { body: { rev: 0, mode: "review", pending: 0, skills: [] } },
      [`GET ${URL}/api/settings`]: { body: { current: {}, effective: {}, options: {} } },
      [`PUT ${URL}/api/settings`]: (r: { body?: string | null }) => { puts.push(JSON.parse(r.body!)); return { body: { current: puts.at(-1) } }; },
    } });
    await app.waitFor("text:/The primary machine is offline/");
    for (const [nav, there] of [["projects", "text:/No projects yet/"], ["automations", "text:/Nothing runs by itself yet/"], ["skills", "text:/No skills yet/"], ["knowledge", "id:group-owner"], ["machines", "text:/No machine has reported yet/"]]) {
      await app.press(`id:nav-${nav}`);
      await app.waitFor(there!);
    }
    await app.press("id:parallel-inc");
    await app.waitUntil(() => puts.length === 1 && !app.shows("text:/^Not set/"));
    expect([puts, app.shows("id:spread-error")]).toEqual([[{ host: { max_parallel: 3 } }], false]);
  });

  test("a failed save says so and keeps what was typed", async () => {
    const app = await page({ [`PUT ${URL}/api/settings`]: { status: 503, body: { error: "the primary is away" } } });
    await app.waitFor("id:tags-mini");
    await app.type("id:tags-mini", "bench");
    await app.press("id:tags-save");
    await app.waitFor("id:spread-error");
    expect(app.value("id:tags-mini")).toBe("bench");
    expect(app.shows("Not saved, try again")).toBe(true);
    expect(app.shows("id:tags-save")).toBe(true);
  });

  test("the machines show without the settings, and with the primary gone the list says how old it is", async () => {
    let fail = true;
    const app = await page({ [`GET ${URL}/api/settings`]: () => (fail ? { status: 500, body: {} } : { body: view }) }, { hub: { online: false, seen: Date.now() - 3 * 3600_000 } }, { width: 390, height: 844, platform: "ios" });
    await app.waitFor("text:/^The primary is offline \\(last seen 3 h ago\\)/");
    expect(app.shows("id:machine-offline-mini")).toBe(true);
    expect(app.shows("id:machine-mini")).toBe(false);
    await app.waitFor("id:spread-error");
    fail = false;
    await app.press("Try again");
    await app.waitFor("id:parallel");
  });
});
