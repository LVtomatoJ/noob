import { describe, expect, open, test } from "nsh/test";
import { executionSettings } from "./execution";
import { go, hub, status, STORAGE, URL } from "./testing";

const demo = (phone = false) => open("./App.tsx", { storage: { "hub.url": "http://demo", "hub.token": "demo", "hub.notifyAsked": "1", "hub.lang": "zh" },
  width: phone ? 402 : 1440, height: phone ? 874 : 1000, platform: phone ? "ios" : "macos", colorScheme: "light" });

describe("task assignment", () => {
  test("larger type keeps the gauges aligned and the controls announce their scope", async () => {
    const app = await open("./App.tsx", { width: 1350, height: 960, platform: "linux", colorScheme: "dark", fontScale: 1.28, reducedMotion: true,
      storage: { "hub.url": "http://demo", "hub.token": "demo", "hub.notifyAsked": "1", "hub.lang": "en" } });
    await go(app, "machines");
    await app.waitFor("id:capacity-studio");
    const height = (title: string) => app.layout(`id:machine-studio >> text:${title}`)!.height;
    expect(Math.abs(height("Memory") - height("Disk"))).toBeLessThan(2);
    expect(app.accessibility("id:capacity-studio")?.name).toContain("Concurrency for studio");
    await app.press("id:capacity-studio");
    await app.keyboard.press("escape");
    await app.waitUntil(() => !app.shows("id:capacity-studio-pause"));
    await app.press("id:advanced-from-machines");
    await app.waitFor("id:resources-cores_per_agent");
    expect(app.accessibility("id:resources-cores_per_agent")?.children.find((n) => n.role === "spinbutton")?.name).toBe("CPU per task cores");
    expect(app.shows("text:Minimum slots")).toBe(false);
    await app.press("id:advanced-idle");
    expect(app.accessibility("id:idle-enabled")?.checked).toBe("true");
  });

  test("restore automatic, fix a single limit, pause a busy primary and resume by following the fleet", async () => {
    const app = await demo();
    await go(app, "machines");
    await app.press("id:parallel-auto");
    await app.waitFor("id:slots-studio >> text:1 / 4");
    expect(app.shows("id:parallel-inc")).toBe(false);
    await app.press("id:capacity-studio");
    await app.press("id:capacity-studio-fixed");
    await app.press("id:capacity-studio-number-dec");
    await app.waitFor("id:slots-studio >> text:1 / 3");
    expect(app.shows("id:slots-linux-box >> text:1 / 5")).toBe(true);
    await app.press("id:capacity-studio");
    await app.press("id:capacity-studio-pause");
    await app.waitFor("id:capacity-studio >> text:暂停接单");
    expect(app.shows("id:machine-studio >> text:起草发布博客")).toBe(true);
    await app.press("id:capacity-studio");
    await app.press("id:capacity-studio-follow");
    await app.waitFor("id:slots-studio >> text:1 / 4");
    await app.press("id:parallel-fixed");
    await app.press("id:parallel-inc");
    expect(app.shows("id:slots-linux-box >> text:1 / 5")).toBe(true);
    await app.press("id:parallel-apply");
    await app.waitFor("id:slots-linux-box >> text:1 / 4");
  });

  test("a local cap is read-only, and a pending server edit leaves the last heartbeat visible", async () => {
    const view = { current: {}, effective: { max_parallel: 3, execution: executionSettings(), routines: [], hosts: [{ host: "main", priority: 10 }, { host: "mini", priority: 0 }] }, options: {} };
    const hosts = [
      { host: "main", caps: [], primary: true, busy: 0, slots: 1, free: 0, stats: { cpuBusyPct: 16, loadRatio: 1.25 }, capacity: { source: "local", limit: 1, reason: "account" } },
      { host: "mini", caps: [], busy: 0, slots: 3, free: 3, capacity: { source: "global", limit: 3 } },
    ];
    const app = await open("./App.tsx", { storage: STORAGE, width: 1280, height: 900, platform: "macos", network: {
      ...hub([]), [`GET ${URL}/api/status`]: { body: { ...status, hosts } }, [`GET ${URL}/api/settings`]: { body: view },
      [`PUT ${URL}/api/settings`]: (r: { body?: string | null }) => ({ body: { ...view, current: JSON.parse(r.body!) } }),
    } });
    await go(app, "machines");
    await app.waitFor("id:machine-main >> text:/config.local/");
    expect(app.shows("id:capacity-main")).toBe(false);
    expect(app.shows("id:machine-main >> text:No available account")).toBe(true);
    expect(app.shows("id:machine-main >> text:/^16/")).toBe(true);
    await app.press("id:capacity-mini");
    await app.press("id:capacity-mini-pause");
    await app.waitFor("id:machine-mini >> text:/Awaiting sync/");
    expect(app.shows("id:slots-mini >> text:0 / 3")).toBe(true);
  });

  test("phone keeps paused and offline machines in assignment and can resume from the detail page", async () => {
    const app = await demo(true);
    await go(app, "machines");
    await app.press("id:assign");
    await app.press("id:capacity-linux-box");
    await app.press("id:capacity-linux-box-pause");
    await app.waitFor("id:capacity-linux-box >> text:暂停接单");
    expect(app.shows("id:capacity-win-pc")).toBe(true);
    await app.press("id:assign-panel-close");
    await app.press("id:machine-open-linux-box");
    await app.press("id:capacity-linux-box");
    await app.press("id:capacity-linux-box-auto");
    await app.waitFor("id:slots-linux-box >> text:1 / 5");
  });
});

describe("advanced settings", () => {
  test("desktop saves a single draft across all three tabs, then reads it back", async () => {
    const app = await demo();
    await go(app, "machines");
    await app.press("id:advanced-from-machines");
    await app.waitFor("id:settings-advanced");
    await app.press("id:resources-cores_per_agent-inc");
    await app.press("id:advanced-timing");
    await app.press("id:fleet-prefer_wait_minutes-dec");
    await app.press("id:advanced-idle");
    await app.press("id:idle-enabled");
    expect(app.shows("id:idle-after_minutes")).toBe(false);
    await app.press("id:advanced-save");
    await app.waitUntil(() => !app.shows("id:advanced-save"));
    await go(app, "machines");
    await app.waitFor("text:/最多等 9 分钟/");
    await app.press("id:parallel-auto");
    await app.waitFor("id:slots-studio >> text:1 / 3");
    await app.waitFor("id:slots-linux-box >> text:1 / 4");
    await go(app, "settings");
    await app.press("id:settings-tab-advanced");
    await app.press("id:advanced-idle");
    await app.waitFor("id:idle-enabled");
    expect(app.shows("id:idle-after_minutes")).toBe(false);
  });

  test("the live estimate follows a draft without changing the fleet and a failed save stays editable", async () => {
    const changes: unknown[] = [];
    const app = await open("./App.tsx", { storage: STORAGE, width: 1280, height: 900, platform: "macos", network: {
      ...hub([]), [`GET ${URL}/api/status`]: { body: { ...status, hosts: [
        { host: "workstation", caps: [], stats: { cores: 24, memTotalGB: 33 } },
        { host: "tiny", caps: [], stats: { cores: 2, memTotalGB: 4 } },
      ] } },
      [`GET ${URL}/api/settings`]: { body: { current: {}, effective: { execution: executionSettings(), routines: [] }, options: {} } },
      [`PUT ${URL}/api/settings`]: (r: { body?: string | null }) => { changes.push(JSON.parse(r.body!)); return { status: 503, body: { error: "temporarily unavailable" } }; },
    } });
    await go(app, "settings");
    await app.press("id:settings-tab-advanced");
    await app.waitFor("id:slot-preview >> text:/workstation 5/");
    expect(app.shows("id:slot-preview >> text:/tiny 1/")).toBe(true);
    await app.press("id:resources-mem_per_agent_gb-inc");
    await app.waitFor("id:slot-preview >> text:/workstation 4/");
    expect(changes).toEqual([]);
    await app.press("id:advanced-save");
    await app.waitFor("text:/save settings .503/");
    expect(changes).toEqual([{ resources: { mem_per_agent_gb: 7 } }]);
    expect(app.shows("id:slot-preview >> text:/workstation 4/")).toBe(true);
    await app.press("id:advanced-discard");
    await app.waitFor("id:slot-preview >> text:/workstation 5/");
  });

  test("on a phone, invalid thresholds and quiet hours cannot save, and discard restores the stored fields", async () => {
    const app = await demo(true);
    await go(app, "settings");
    await app.press("id:settings-section-advanced");
    await app.waitFor("id:phone-settings-advanced");
    for (let i = 0; i < 4; i++) await app.press("id:resources-load_mid-inc");
    await app.waitFor("text:/减半阈值要低于/");
    expect(await app.press("id:advanced-save").then(() => "pressed", (e: Error) => e.message)).toContain("disabled");
    await app.press("id:advanced-discard");
    await app.press("id:advanced-idle");
    await app.press("id:idle-quiet");
    await app.type("id:idle-start", "25:12");
    await app.waitFor("text:/请输入两个不同/");
    await app.press("id:advanced-discard");
    expect(app.shows("id:idle-start")).toBe(false);
    await app.press("id:idle-quiet");
    await app.press("id:advanced-save");
    await app.waitUntil(() => !app.shows("id:advanced-save"));
    expect(app.shows("id:idle-start")).toBe(true);
  });
});
