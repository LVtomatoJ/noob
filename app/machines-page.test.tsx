import { describe, expect, open, test } from "nsh/test";
import type { HostInfo } from "./hub";
import { quota } from "./pages/machines";
import { go, hub, status, STORAGE, ts, URL } from "./testing";

const phone = { width: 390, height: 844, platform: "ios" as const, storage: STORAGE };
const wide = { width: 1280, height: 860, platform: "macos" as const, storage: STORAGE };

const demo = (width = 1280, height = 820) => open("./App.tsx", { storage: { "hub.url": "http://demo", "hub.token": "demo", "hub.notifyAsked": "1", "hub.lang": "zh" }, width, height, platform: width < 700 ? "ios" : "macos", colorScheme: "light" });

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
    storage: { "hub.url": URL, "hub.token": "tok", "hub.notifyAsked": "1", ...storage }, platform: "macos", ...size, colorScheme: "light",
    network: {
      [`GET ${URL}/api/feed`]: { body: { events: [] } }, [`GET ${URL}/api/feed?*`]: { body: { events: [] } },
      [`GET ${URL}/api/status`]: { body: { tasks: {}, active: [], recent: [], decisions: [], hosts, ...status } },
      [`GET ${URL}/api/settings`]: { body: view }, ...net,
    },
  });
  await go(app, "machines");
  await app.waitFor("id:machine-box");
  return app;
}

describe("machines", () => {
  test("the demo's machines open their page and their task, the offline one stays quiet", async () => {
    const app = await demo();
    await go(app, "machines");
    await app.waitFor("id:machine-offline-win-pc");
    expect(app.count("id:primary-studio")).toBe(1);
    await app.waitFor("text:/额度用完，.* 恢复/");
    expect(app.shows("备用")).toBe(true);
    expect(app.shows("text:/还能再接 4 件，新任务先给 linux-box/")).toBe(true);
    expect(app.layout("id:slots-studio")!.y).toBe(app.layout("id:slots-linux-box")!.y);
    expect(app.shows("id:machine-claude-studio >> text:可用")).toBe(true);
    await app.press("id:machine-task-T-0117");
    await app.waitFor("id:page-task");
    await app.press("id:nav-machines");
    await app.press("id:machine-open-linux-box");
    await app.waitFor("id:auth-codex");
  });

  test("says what is not as it should be, and counts each account once", async () => {
    const app = await page();
    // a cooldown that is over by the clock is usable again, though the heartbeat still says otherwise
    expect(app.shows("Work")).toBe(true);
    expect(app.shows("me@example.com")).toBe(false);
    expect(app.shows("id:machine-claude-box >> text:Usable")).toBe(true);
    expect(app.shows("id:machine-box >> text:4 GB free")).toBe(true);
    expect(app.shows("id:machine-version-tower")).toBe(true);
    expect(app.shows("id:machine-version-box")).toBe(false);
    // an account per row; the runner no machine has is said once
    expect(app.shows("id:quota >> text:box, mini")).toBe(true);
    expect(app.shows("id:quota-agy >> text:Not on any machine that is online")).toBe(true);
    expect(app.shows("id:quota-claude")).toBe(false);
    await app.waitFor("id:machine-offline-attic");
    await app.press("id:manage-accounts");
    await app.waitFor("id:page-setting");
    await app.waitFor("id:account-codex.default");
    const shown = await page({}, {}, undefined, { "hub.showPrivate": "1" });
    await shown.waitFor("id:quota >> text:Work");
    expect(shown.shows("id:quota >> text:Usable")).toBe(true);
  });

  test("a phone counts each account once: a login two machines share, but not a paused one", () => {
    const spent = (name: string, min: number) => ({ cli: "claude", name, state: "cooldown", until: ago(-min) });
    const note = (list: unknown[], cli: string) => quota(list as HostInfo[], cli, Date.now()).note;
    expect(note(hosts, "claude")).toBe("2 accounts usable");
    expect(note(hosts, "codex")).toMatch(/^1 out of quota, back at .* · 1 needs signing in$/);
    expect(note([machine("box", { accounts: [spent("default", 90), spent("work", 45)] })], "claude")).toMatch(/^2 out of quota, the first back at /);
  });

  test("a machine that takes no tasks comes last and says so in one row: no room, tags or priority to set", async () => {
    const low = { loadRatio: 0.4, memFreePct: 60, diskFreeGB: 7 };
    const small = await page({}, { hosts: [machine("mini", { primary: true, worker_disabled: true, slots: 2, free: 2, stats: low }), machine("box", { slots: 4, free: 4, stats: { loadRatio: 0.5, memFreePct: 6, diskFreeGB: 5, cores: 8 } })] }, phone);
    expect(small.layout("id:machine-mini")!.y).toBeGreaterThan(small.layout("id:machine-box")!.y);
    expect(small.layout("id:machine-mini")!.height).toBeLessThan(small.layout("id:machine-box")!.height);
    expect(small.shows("id:machine-mini >> text:Schedules and judges only, takes no tasks")).toBe(true);
    expect(small.shows("id:machine-mini >> text:Only 7 GB free")).toBe(true); // its card has no figure for it
    // the other card shows load and disk, so only memory is said again
    expect(small.shows("id:machine-box >> text:Only 5 GB free")).toBe(true);
    expect(small.shows("id:machine-box >> text:Only 6% memory free")).toBe(true);
    await small.press("id:assign");
    await small.waitFor("id:priority-box");
    expect([small.shows("id:priority-mini"), small.shows("id:tags-mini")]).toEqual([false, false]);
    await small.press("id:assign-panel-close");
    await small.press("id:machine-open-mini");
    await small.waitFor("id:page-host");
    expect([small.shows("id:slots-mini"), small.shows("id:priority-mini"), small.shows("text:Recent")]).toEqual([false, false, false]);

    const large = await page();
    expect([large.shows("id:slots-mini"), large.shows("id:tags-mini"), large.shows("id:tags-box")]).toEqual([false, false, true]);
  });

  test("a task says how long it has been quiet, or its step in words; never the model", async () => {
    const title = "Compare the nightly import with last week's export and list every row that is missing from https://example.com/reports/2026/12/import-4821";
    const activity = (min: number, step?: string) => ({ at: ago(min), step, model: "claude-opus-5-6" });
    const running = [
      { id: "T-1482", title, agent: "noob", started: ago(47), activity: activity(13, "Bash · bun test") },
      { id: "T-1483", title: "Read the release notes", agent: "noob", started: ago(5), activity: activity(0) },
    ];
    const app = await page({}, { hosts: [machine("box", { running })] }, phone);
    expect(app.shows("id:machine-task-T-1482 >> text:Quiet for 13 min")).toBe(true);
    expect(app.shows("id:machine-task-T-1483")).toBe(true);
    expect(app.shows("text:/opus/")).toBe(false);
    await app.press("id:machine-open-box");
    await app.waitFor("id:page-host");
    expect(app.shows("id:machine-step-T-1482 >> text:/bun test/")).toBe(true); // its own page says the whole of it
    expect(app.shows("text:/opus|T-1482/")).toBe(false);
  });

  test("several accounts of one program are told apart, and what a machine has besides is one row", async () => {
    const accounts = [
      { cli: "claude", name: "default", label: "Main", auth: "oauth", mode: "auto", state: "cooldown", until: ago(-600), identity: "Subscription token" },
      { cli: "claude", name: "team", label: "Claude of the company", auth: "oauth", mode: "auto", state: "ok", active: true, identity: "Subscription token" },
      { cli: "codex", name: "default", label: "Main", auth: "oauth", mode: "auto", state: "login", identity: "me@example.com" },
    ];
    const app = await page({}, { hosts: [machine("box", { clis: ["claude", "codex", "gh", "bun"], accounts, slots: 4, free: 3 })] }, phone);
    await app.press("id:machine-open-box");
    await app.waitFor("id:auth-row-claude-default");
    expect(app.shows("id:auth-row-claude-default >> text:Claude · Main")).toBe(true);
    expect(app.shows("id:auth-row-claude-team >> text:Claude of the company")).toBe(true);
    expect(app.shows("id:auth-row-codex-default >> text:Codex · Main")).toBe(true);
    expect(app.shows("id:auth-codex >> text:Sign-in needed")).toBe(true);
    expect([app.shows("id:auth-auto-claude"), app.shows("text:me@example.com")]).toEqual([false, false]);
    expect(app.shows("docker, gh, bun")).toBe(true);
    expect(app.count("text:Online")).toBe(0); // in the line under the name, not a card of its own
  });

  test("an account beside the pinned one is not usable there, unless the pinned one is switched off", async () => {
    const pinned = (state: string) => ({ hosts: [machine("box", { accounts: [{ cli: "claude", name: "default", auth: "oauth", mode: "default", state }, { cli: "claude", name: "spare", auth: "oauth", mode: "default", state: "ok" }] })] });
    const app = await page({}, pinned("login"));
    expect([app.shows("id:machine-claude-box >> text:Sign-in needed"), app.shows("id:machine-claude-box >> text:Usable")]).toEqual([true, false]);
    expect(app.count("id:quota >> text:Sign-in needed")).toBe(1);
    const off = await page({}, pinned("off"));
    expect(off.shows("id:machine-claude-box >> text:Usable")).toBe(true);
    // one that is usable is all a card says; the table has the other
    const spent = await page({}, { hosts: [machine("box", { accounts: [{ cli: "claude", name: "default", state: "cooldown", until: ago(-90) }, { cli: "claude", name: "spare", state: "ok" }] })] });
    expect([spent.shows("id:machine-claude-box >> text:Usable"), spent.shows("id:machine-claude-box >> text:/Back at/"), spent.shows("id:quota >> text:/Out of quota, back at/")]).toEqual([true, false, true]);
  });

  test("updates every machine after a confirm and follows each one", async () => {
    let updates = 0;
    const at = ago(1);
    const app = await page({ [`POST ${URL}/api/fleet/update`]: () => { updates++; return { body: { ok: true } }; } });
    app.onDialog((d) => (d.title === "Update all machines?" ? "Cancel" : null));
    await app.press("id:machines-update");
    await app.waitUntil(() => app.dialogs().length === 1);
    expect(updates).toBe(0);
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
    await app.type("id:tags-tower", "Android, windows-vm");
    expect(puts.length).toBe(2); // drafts until Save
    await app.press("id:priority-save");
    await app.press("id:tags-save");
    await app.waitUntil(() => puts.length === 4);
    expect(puts).toEqual([
      { clis: { areas: { general: ["agy", "claude"] } } }, { host: { max_parallel: 3 } },
      { fleet: { host_priority: { box: 2 } } }, { fleet: { host_tags: { tower: ["android", "windows-vm"] } } },
    ]);
    await app.waitUntil(() => !app.shows("id:tags-save") && !app.shows("id:priority-save"));
  });

  test("a tag the primary would drop is named and not sent; what was typed outlasts leaving the page", async () => {
    const puts: unknown[] = [];
    const app = await page({ [`PUT ${URL}/api/settings`]: (r: { body?: string | null }) => { puts.push(JSON.parse(r.body!)); return { body: view }; } });
    await app.waitFor("id:tags-tower");
    for (const [typed, said] of [["bench, 安卓", "安卓"], ["os:linux", "os:linux"], ["-cli:gh", "-cli:gh"], ["a".repeat(33), "aaa"]]) {
      await app.clear("id:tags-tower");
      await app.type("id:tags-tower", typed!);
      await app.waitFor(`text:/^tower: “${said}.*” cannot be a tag/`);
      expect(app.enabled("id:tags-save")).toBe(false);
    }
    await app.clear("id:tags-tower");
    await app.type("id:tags-tower", Array.from({ length: 21 }, (_, i) => `t${i}`).join(" "));
    await app.waitFor("text:/at most 20 tags, there are 21/");
    await app.clear("id:tags-tower");
    await app.type("id:tags-tower", "bench, -docker");
    await app.press("id:nav-skills");
    await app.press("id:nav-machines");
    await app.waitFor("id:tags-save");
    expect(app.value("id:tags-tower")).toBe("bench, -docker");
    await app.press("id:tags-save");
    await app.waitUntil(() => puts.length === 1);
    expect(puts).toEqual([{ fleet: { host_tags: { tower: ["bench", "-docker"] } } }]);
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
    await app.waitFor("id:tags-tower");
    await app.type("id:tags-tower", "bench");
    await app.press("id:tags-save");
    await app.waitFor("id:spread-error");
    expect(app.value("id:tags-tower")).toBe("bench");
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
    await app.press("id:assign");
    await app.waitFor("id:parallel");
  });

  async function toMachine(app: Awaited<ReturnType<typeof open>>) {
    await go(app, "machines");
    await app.waitFor("id:machine-open-linux-box");
    await app.press("id:machine-open-linux-box");
    await app.waitFor("id:page-host");
  }

  test("a machine opens its page, and its tasks open theirs", async () => {
    const app = await open("./App.tsx", { storage: STORAGE, network: hub([]), width: 1200, height: 800, platform: "macos" });
    await toMachine(app);
    expect(app.shows("id:page-host >> text:linux-box")).toBe(true);
    await app.waitFor("id:machine-running >> text:截图检查 gallery");
    await app.waitFor("id:resources >> text:/60/");
    await app.press("id:recent-T-0005");
    await app.waitFor("id:page-task");
  });

  test("a machine page on a phone keeps a long latest step inside the screen", async () => {
    const step = "Bash · Capture phone screenshots and compare every page with the desktop layout";
    const host = { ...status.hosts[0], running: [{ ...status.hosts[0].running[0], activity: { at: new Date().toISOString(), step, model: "claude-opus-5-6" } }] };
    const app = await open("./App.tsx", {
      storage: STORAGE, width: 390, height: 844, platform: "ios",
      network: { ...hub([]), [`GET ${URL}/api/status`]: { body: { ...status, hosts: [host] } } },
    });
    await toMachine(app);
    await app.waitFor("id:machine-step-T-0007");
    const box = app.layout("id:machine-step-T-0007")!;
    expect(box.width).toBeGreaterThan(0);
    expect(box.x + box.width).toBeLessThan(390);
    expect(app.shows("id:page-host >> text:截图检查 gallery")).toBe(true);
  });

  test("machines show the code they run, and only reveal their LAN IP on request", async () => {
    const app = await open("./App.tsx", {
      storage: STORAGE, width: 1200, height: 800, platform: "macos",
      network: { ...hub([]), [`GET ${URL}/api/settings`]: { status: 500 } },
    });
    await toMachine(app);
    await app.waitFor("id:rev-linux-box");
    expect(app.shows("c1cc085")).toBe(true);
    await app.waitFor("id:lan-linux-box");
    expect(app.shows("text:****")).toBe(true);
    expect(app.shows("192.168.1.20")).toBe(false);
    expect(app.count("id:page-host >> id:primary-linux-box")).toBe(1);
    expect(app.shows("id:copy-lan")).toBe(false);
    const shown = await open("./App.tsx", { ...phone, storage: { ...STORAGE, "hub.showPrivate": "1" }, network: hub([]) });
    await toMachine(shown);
    await shown.waitFor("192.168.1.20");
    await shown.press("id:copy-lan");
    await shown.waitUntil(() => shown.clipboard() === "192.168.1.20");
  });

  test("pinning an account shows the pin at once and holds the other Use until the machine takes it", async () => {
    const pins: unknown[] = [];
    const withAccounts = (mode: string) => ({ ...status, hosts: [{ ...status.hosts[0], accounts: [
      { cli: "claude", name: "default", auth: "oauth", mode, identity: "setup-token (shared)", state: "login" },
      { cli: "claude", name: "api", auth: "api", mode, identity: "gateway · shared key", state: "cooldown", until: ts(90) },
    ] }] });
    const app = await open("./App.tsx", {
      storage: STORAGE, width: 1200, height: 800, platform: "macos",
      network: { ...hub([]), [`GET ${URL}/api/status`]: { body: withAccounts("auto") },
        [`POST ${URL}/api/fleet/auth`]: (r: { body?: string | null }) => { pins.push(JSON.parse(r.body!)); return { body: { ok: true } }; } },
    });
    await toMachine(app);
    await app.waitFor("id:auth-use-claude-default");
    expect(app.shows("id:auth-stuck-claude")).toBe(false);
    await app.press("id:auth-use-claude-default");
    await app.waitUntil(() => pins.length === 1);
    expect(pins[0]).toEqual({ host: "linux-box", cli: "claude", mode: "oauth" });
    // the click shows at once: the subscription reads Pinned, the other Use waits for the machine
    await app.waitFor("id:auth-badge-claude-default");
    expect(app.shows("Pinned")).toBe(true);
    expect(app.shows("Switching… the machine picks it up with its next sync.")).toBe(true);
    const again = await app.press("id:auth-use-claude-api").then(() => "pressed", (e: Error) => e.message);
    expect(again).toContain("is disabled");
    // Until the machine takes the pin it is too early to say it is stuck.
    expect(app.shows("id:auth-stuck-claude")).toBe(false);
  });

  test("a machine pinned to an account that cannot run says it is stuck", async () => {
    const withAccounts = (mode: string) => ({ ...status, hosts: [{ ...status.hosts[0], accounts: [
      { cli: "claude", name: "default", auth: "oauth", mode, identity: "setup-token (shared)", state: "login" },
      { cli: "claude", name: "api", auth: "api", mode, identity: "gateway · shared key", state: "cooldown", until: ts(90) },
    ] }] });
    const taken = await open("./App.tsx", {
      storage: STORAGE, width: 1200, height: 800, platform: "macos",
      network: { ...hub([]), [`GET ${URL}/api/status`]: { body: withAccounts("oauth") } },
    });
    await toMachine(taken);
    await taken.waitFor("id:auth-stuck-claude");
    expect(taken.shows("id:auth-badge-claude-default")).toBe(true);
    expect(taken.shows("id:auth-use-claude-api")).toBe(true);
    expect(taken.shows("Switching… the machine picks it up with its next sync.")).toBe(false);
  });

  test("while an update runs, each machine shows its progress and the button waits", async () => {
    const at = new Date(Date.now() - 60_000).toISOString();
    const mk = (state: string, detail?: string) => ({ at, ts: new Date().toISOString(), state, detail });
    const hosts = [
      { ...status.hosts[0], update: mk("waiting", "等 1 个任务跑完后重启") },
      { ...status.hosts[0], host: "studio", update: mk("done", "abc1234") },
      { ...status.hosts[0], host: "old-box", update: undefined },
      { ...status.hosts[0], host: "win-pc", update: mk("failed", "有本地改动或测试没通过，仍在运行旧代码") },
    ];
    const app = await open("./App.tsx", {
      storage: STORAGE, width: 1200, height: 800, platform: "macos",
      network: { ...hub([]), [`GET ${URL}/api/settings`]: { status: 500 }, [`GET ${URL}/api/status`]: { body: { ...status, hosts, update: { at } } } },
    });
    await go(app, "machines");
    await app.waitFor("等 1 个任务跑完后重启…");
    expect(app.shows("Updated to abc1234")).toBe(true);
    expect(app.shows("Waiting for a reply…")).toBe(true);
    expect(app.shows("Update failed: 有本地改动或测试没通过，仍在运行旧代码")).toBe(true);
    expect(app.shows("Updating · 1/4 done · 1 with problems")).toBe(true);
    expect(app.shows("Updating…")).toBe(true);
  });

  test("AI accounts show what the machines report, and a machine lists its accounts by the same names, their emails hidden until asked for", async () => {
    const st = { ...status, hosts: [{ ...status.hosts[0], accounts: [
      { cli: "claude", name: "gw", label: "Gateway", auth: "api", mode: "auto", identity: "gw.example.com", state: "cooldown", until: ts(90) },
      { cli: "codex", name: "default", auth: "oauth", mode: "auto", state: "ok", active: true },
    ] }] };
    for (const show of ["0", "1"]) {
      const app = await open("./App.tsx", { ...wide, storage: { ...STORAGE, "hub.showPrivate": show }, network: { ...hub([]), [`GET ${URL}/api/status`]: { body: st } } });
      await toMachine(app);
      await app.waitFor("id:auth-row-claude-gw");
      expect(app.shows("text:Claude · Gateway")).toBe(true);
      expect(app.shows("text:API Key · gw.example.com")).toBe(show === "1");
      expect(app.shows("text:Available")).toBe(false);
    }
  });

  test("only workers with room take new tasks, and no one wins a tie", async () => {
    const workers = (free: number) => [
      machine("mini", { worker_disabled: true, slots: 10, free: 10 }),
      machine("box", { slots: 2, free: 1 }), machine("tower", { slots: 2, free }),
    ];
    const one = await page({}, { hosts: workers(0) });
    await one.waitFor("room for 1 more, box takes new tasks first");
    const tie = await page({}, { hosts: workers(1) });
    await tie.waitFor("room for 2 more");
    expect(tie.shows("text:/takes new tasks first/")).toBe(false);
    const alone = await page({}, { hosts: workers(0).slice(0, 2) });
    await alone.waitFor("room for 1 more"); // the only one that takes tasks is not first in line
    expect(alone.shows("text:/takes new tasks first|First in line/")).toBe(false);
    const old = await page({}, { hosts: [...workers(0), machine("older")] });
    expect(old.shows("text:/room for/")).toBe(false);
  });

  test("the demo reports new capacity after changing the parallel limit", async () => {
    const app = await demo();
    await go(app, "machines");
    await app.waitFor("id:parallel-inc");
    await app.press("id:parallel-inc");
    await app.waitFor("text:/还能再接 6 件/");
    expect(app.shows("id:slots-studio >> text:1 / 4")).toBe(true);
  });

  test("an update confirmed from a machine reaches the whole demo fleet", async () => {
    const app = await demo(390, 844);
    await go(app, "machines");
    await app.press("id:machine-open-studio");
    await app.waitFor("id:page-host");
    await app.waitFor("noob update");
    app.onDialog((d) => d.title === "更新所有机器？" ? "更新" : null);
    await app.press("id:page-host >> id:machines-update");
    await app.waitFor("更新结束 · 2/2 完成", { timeout: 9000 }); // the busy ones finish their task first
    await app.press("id:back");
    await app.waitFor("id:machine-linux-box >> text:已是最新");
  });

  test("the same runners line up even when one machine does not report capacity", async () => {
    const app = await page({}, { hosts: [machine("box", { slots: 2, free: 2 }), machine("tower")] });
    await app.waitFor("id:machine-claude-tower");
    expect(app.shows("id:slots-tower")).toBe(false);
    expect(app.layout("id:machine-claude-tower")!.y).toBe(app.layout("id:machine-claude-box")!.y);
  });

  test("saving tags on one machine leaves drafts for other machines alone", async () => {
    const puts: unknown[] = [];
    const app = await page({ [`PUT ${URL}/api/settings`]: (r: { body?: string | null }) => {
      const current = JSON.parse(r.body!);
      puts.push(current);
      return { body: { ...view, current } };
    } });
    await app.type("id:tags-tower", "bench");
    await app.press("id:machine-open-box");
    await app.waitFor("id:page-host");
    await app.type("id:page-host >> id:tags-box", "docker");
    await app.press("id:page-host >> id:tags-save");
    await app.waitUntil(() => puts.length > 0);
    expect(puts).toEqual([{ fleet: { host_tags: { box: ["docker"] } } }]);
    await app.press("id:back");
    await app.waitFor("id:tags-save");
    expect(app.value("id:tags-tower")).toBe("bench");
  });

  test("joining shows both installers and the command for an existing install", async () => {
    const app = await page({}, {}, phone);
    await app.press("id:join-machine");
    await app.waitFor("id:join-close");
    expect(app.shows("noob init")).toBe(true);
    expect(app.shows("text:/install.sh/")).toBe(true);
    expect(app.shows("text:/install.ps1/")).toBe(true);
  });

  test("a rejected pin can be tried again and a missing endpoint hides the buttons", async () => {
    let n = 0;
    const box = machine("box", { accounts: [
      { cli: "claude", name: "default", state: "ok", active: true },
      { cli: "claude", name: "work", state: "ok" },
    ] });
    const app = await page({ [`POST ${URL}/api/fleet/auth`]: () => ({ status: ++n === 1 ? 503 : 404, body: {} }) }, { hosts: [box] });
    await app.press("id:machine-open-box");
    await app.press("id:auth-use-claude-work");
    await app.waitFor("id:auth-error-claude");
    expect(app.shows("id:auth-badge-claude-default")).toBe(true);
    await app.press("id:auth-use-claude-work");
    await app.waitUntil(() => n === 2 && !app.shows("id:auth-use-claude-work") && !app.shows("id:auth-badge-claude-work"));
    expect(app.shows("id:auth-error-claude")).toBe(false);
  });
});

describe("Noob tab", () => {
  test("the demo links the pending change, skills, latest lesson, machines, chat and settings", async () => {
    const app = await demo(390, 844);
    await app.waitFor("id:tab-noob");
    await app.press("id:tab-noob");
    await app.waitFor("4 个 Skill · 5 篇知识");
    await app.waitFor("id:nav-knowledge >> text:/^学到的 · /");
    expect(app.shows("2 台机器在干活")).toBe(true);
    expect(app.shows("id:nav-knowledge >> text:/session cookie/")).toBe(true);
    expect(app.shows("id:nav-skills >> text:31")).toBe(true);
    expect(app.shows("id:nav-chat >> text:/未读/")).toBe(true);
    expect(app.shows("id:nav-machines >> text:/Claude 有账号额度用完/")).toBe(true);
    await app.waitFor("id:noob-change >> text:/先确认主分支/");
    await app.press("id:noob-change");
    await app.waitFor("id:page-change");
    for (const place of ["skills", "knowledge", "machines", "settings", "chat"] as const) await go(app, place);
  });

  test("open a machine directly, pin a named account, then return to automatic switching", async () => {
    const app = await demo(390, 844);
    await app.waitFor("id:tab-noob");
    await app.press("id:tab-noob");
    await app.press("id:noob-machine-studio");
    await app.waitFor("id:auth-use-claude-backup");
    await app.press("id:auth-use-claude-backup");
    await app.waitFor("id:auth-stuck-claude");
    expect(app.shows("id:auth-badge-claude-backup")).toBe(true);
    await app.press("id:auth-auto-claude");
    await app.waitFor("id:auth-badge-claude-default");
    expect(app.shows("id:auth-stuck-claude")).toBe(false);
  });

  test("a lesson says when it was learned, not by which task, skips old lines and never polls", async () => {
    let lists = 0, histories = 0;
    const app = await open("./App.tsx", { ...phone, clock: {}, network: { ...hub([]),
      [`GET ${URL}/api/skills`]: { status: 404 },
      [`GET ${URL}/api/files/list?*`]: (r: { url: string }) => {
        lists++;
        return { body: { files: r.url.includes("memory") ? [{ path: "memory/lessons.md", updated: new Date(Date.now() - 2 * 3600_000).toISOString(), used: ["T-0010"] }] : [] } };
      },
      [`GET ${URL}/api/files/history?*`]: () => {
        histories++;
        return { body: { history: [{ content: btoa("# Lessons\n- Wait for login _(T-0123, 2026-11-18)_\n- Old line") }, { content: btoa("- Old line") }] } };
      },
    } });
    await app.waitFor("id:tab-noob");
    expect(lists).toBe(0);
    await app.press("id:tab-noob");
    await app.waitFor("Learned · 2 h ago");
    expect(app.shows("Wait for login")).toBe(true);
    expect(app.shows("id:nav-knowledge >> text:/T-/")).toBe(false);
    await app.clock!.runFor(30_000);
    expect([lists, histories]).toEqual([3, 1]);
  });

  test("nothing on the tab moves when its numbers come, and coming back shows the last ones at once", async () => {
    let asked = 0;
    const slow = () => (++asked > 3 ? 60_000 : 400);
    const app = await open("./App.tsx", { ...phone, clock: {}, network: { ...hub([]),
      [`GET ${URL}/api/skills`]: { status: 404 },
      [`GET ${URL}/api/files/list?*`]: (r: { url: string }) => ({ delay: slow(), body: { files: r.url.includes("memory") ? [{ path: "memory/lessons.md", updated: new Date().toISOString() }] : [] } }),
      [`GET ${URL}/api/files/history?*`]: { body: { history: [{ content: btoa("- Wait for the session cookie") }] } },
    } });
    const places = () => ["noob-counts", "nav-machines", "nav-knowledge", "nav-chat"].map((id) => { const at = app.layout(`id:${id}`)!; return [id, at.y, at.height]; });
    await app.waitFor("id:tab-noob");
    await app.press("id:tab-noob");
    await app.waitFor("id:nav-knowledge >> text:Loading…");
    const before = places();
    await app.clock!.runFor(1000);
    await app.waitFor("id:nav-knowledge >> text:Wait for the session cookie");
    expect(places()).toEqual(before);
    await app.press("id:tab-projects");
    await app.waitUntil(() => !app.shows("id:nav-knowledge"));
    await app.press("id:tab-noob");
    await app.waitFor("id:nav-knowledge");
    expect(app.shows("id:nav-knowledge >> text:Wait for the session cookie")).toBe(true);
    expect(places()).toEqual(before);
    expect(asked).toBe(6); // asked again behind it
  });

  test("at scale: the pages in force are counted and named, the machine at work stands first, one that only schedules stays away", async () => {
    const updated = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
    const files = [
      { path: "knowledge/shop.md", title: "Shop, its release and stock (checked 03-08 07:30 UTC, T-0123)", updated: updated(1) },
      { path: "memory/focus.md", title: "Current focus (perishable; kept by the weekly check)", updated: updated(2) },
      ...Array.from({ length: 80 }, (_, i) => ({ path: `knowledge/shop/archive-${i}.md`, title: `Shop archive ${i}`, updated: updated(0) })),
    ];
    const host = (name: string, more = {}) => ({ ...status.hosts[0], host: name, primary: false, busy: 0, running: [], ...more });
    const asked: string[] = [];
    const app = await open("./App.tsx", { ...phone, network: { ...hub([]),
      [`GET ${URL}/api/status`]: { body: { ...status, hosts: [host("scheduler", { primary: true, worker_disabled: true }), host("resting"), host("builder", { running: status.hosts[0]!.running })] } },
      [`GET ${URL}/api/files/list?*`]: (r: { url: string }) => { const pre = decodeURIComponent(r.url.split("prefix=")[1]!); asked.push(pre); return { body: { files: files.filter((f) => f.path.startsWith(pre)) } }; },
    } });
    await app.waitFor("id:tab-noob");
    await app.press("id:tab-noob");
    await app.waitFor("text:/2 pages of knowledge/");
    expect(app.shows("id:nav-knowledge >> text:Shop, its release and stock")).toBe(true);
    expect(app.shows("id:nav-knowledge >> text:Current focus")).toBe(true);
    expect(app.shows("id:nav-knowledge >> text:/archive/")).toBe(false);
    expect(asked).toEqual(["memory/", "knowledge/", "policies/"]);
    expect(app.layout("id:noob-machine-builder")!.y).toBeLessThan(app.layout("id:noob-machine-resting")!.y);
    expect(app.shows("id:noob-machine-scheduler")).toBe(false);
  });

  test("an older server still opens machines without invented counts or errors", async () => {
    const app = await open("./App.tsx", { ...phone, network: { ...hub([]),
      [`GET ${URL}/api/skills`]: { status: 404 }, [`GET ${URL}/api/files/list?*`]: { status: 404 },
      [`GET ${URL}/api/settings`]: { status: 404 },
    } });
    await app.waitFor("id:tab-noob");
    await app.press("id:tab-noob");
    await app.waitFor("1 machine at work");
    expect(app.shows("text:/0 skills|0 pages|404/")).toBe(false);
    await app.press("id:nav-machines");
    await app.waitFor("id:machine-linux-box");
    expect(app.shows("id:spread-error")).toBe(false);
  });
});
