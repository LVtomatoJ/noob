// What differs on phones.
import { describe, expect, open, test } from "nsh/test";
import { URL, STORAGE, ts, status, hub, auth, newLog } from "./testing";

const shop = { slug: "shop", name: "Shop", goal: "Checkout quality and releases", status: "active", created: ts(-900), last_activity: ts(5), stale: false, count: 0, refs: [], items: [] };

test("clicking outside the macOS composer collapses an empty draft", async () => {
  const app = await open("./App.tsx", { storage: { ...STORAGE, "hub.notifyAsked": "1" }, width: 1100, height: 760, platform: "macos", network: hub([]) });
  await app.waitFor("id:composer");
  expect(app.count("id:attach")).toBe(1);
  expect(app.shows("id:send")).toBe(false);
  await app.keyboard.press("mod+k");
  await app.waitFor("id:send");
  expect(app.count("id:attach")).toBe(1);
  await app.press("id:attach");
  expect(app.picks().length).toBe(1);
  await app.press("label:Workbench");
  await app.waitUntil(() => !app.shows("id:send"));
  expect(app.count("id:attach")).toBe(1);
  await app.press("id:attach");
  expect(app.picks().length).toBe(2);
});

describe("phones", () => {
  const view = (level = "onboarding", current: Record<string, unknown> = {}) => ({
    current,
    effective: { autonomy: level, clis: ["claude"], routines: [], max_parallel: 4 },
    options: { clis: [["claude"], ["codex", "claude"]], autonomy: ["onboarding", "assisted", "autonomous"] },
  });
  function settingsServer(puts: unknown[]) {
    let v = view();
    return {
      ...hub([]),
      [`GET ${URL}/api/settings`]: () => ({ body: v }),
      [`PUT ${URL}/api/settings`]: (r: { body?: string | null }) => {
        const p = JSON.parse(r.body!);
        puts.push(p);
        if (p.autonomy) v = view(p.autonomy.level);
        return { body: v };
      },
    };
  }

  for (const platform of ["ios", "android", "macos"] as const) {
    test(`${platform}: settings success uses a dismissible toast without an inline note`, async () => {
      const desktop = platform === "macos";
      const app = await open("./App.tsx", {
        storage: { ...STORAGE, "hub.notifyAsked": "1" },
        width: desktop ? 1100 : 390, height: 844, platform, network: settingsServer([]),
      });
      await app.waitFor("id:composer");
      if (desktop) await app.keyboard.press("mod+,");
      else await app.press("id:settings-top");
      const section = desktop ? "id:settings-tab-permissions" : "id:settings-section-permissions";
      await app.waitFor(section);
      await app.press(section);
      await app.press("id:autonomy-assisted");
      await app.waitFor("id:settings-toast");
      expect(app.shows("id:settings-toast >> text:Saved")).toBe(true);
      expect(app.shows("id:settings-note")).toBe(false);
      await app.waitUntil(() => !app.shows("id:settings-toast"));
      await app.press("id:autonomy-autonomous");
      await app.waitFor("id:settings-toast");
      if (desktop) await app.keyboard.press("Escape");
      await app.waitUntil(() => !app.shows("id:settings-toast"));
    });
  }

  /** Settings › Permissions on a phone, whose saves are answered with `put`. */
  async function phonePermissions(put: object) {
    const app = await open("./App.tsx", {
      storage: { ...STORAGE, "hub.notifyAsked": "1" }, width: 390, height: 844, platform: "ios",
      network: { ...settingsServer([]), [`PUT ${URL}/api/settings`]: put },
    });
    await app.waitFor("id:composer");
    await app.press("id:settings-top");
    await app.press("id:settings-section-permissions");
    await app.waitFor("id:choice-check-autonomy-onboarding");
    await app.press("id:autonomy-assisted");
    return app;
  }

  test("phone settings checks a choice immediately while saving", async () => {
    const app = await phonePermissions({ body: view("assisted"), delay: 5000 });
    expect(app.shows("id:choice-check-autonomy-assisted")).toBe(true);
    expect(app.shows("id:settings-note")).toBe(false);
  });

  test("a phone's choice stays as accepted when the effective settings are stale", async () => {
    const app = await phonePermissions({ body: view("onboarding", { autonomy: { level: "assisted" } }) });
    await app.wait(200);
    expect(app.shows("id:choice-check-autonomy-assisted")).toBe(true);
    expect(app.shows("id:choice-check-autonomy-onboarding")).toBe(false);
  });

  test("phone settings shows an error when saving fails", async () => {
    const app = await phonePermissions({ status: 500, body: "error" });
    await app.waitFor("id:settings-note");
    expect(app.shows("id:choice-check-autonomy-assisted")).toBe(false);
    expect(app.shows("id:choice-check-autonomy-onboarding")).toBe(true);
  });

  test("iOS settings allows logout", async () => {
    const log = newLog();
    const app = await open("./App.tsx", { storage: { ...STORAGE, "hub.notifyAsked": "1" }, width: 390, height: 844, network: { ...settingsServer([]), ...auth(log) } });
    await app.waitFor("id:composer");
    await app.press("id:settings-top");
    await app.waitFor("id:phone-settings");
    await app.press("id:settings-section-account");
    app.onDialog((d) => d.title === "Sign out?" ? "Sign out" : null);
    await app.press("id:logout");
    await app.waitFor("Sign in to Noob");
    expect(log.logouts).toBe(1);
  });

  for (const platform of ["ios", "android"] as const) {
    test(`${platform}: settings is an index whose rows push section pages; back returns to the chat`, async () => {
      const puts: unknown[] = [];
      const app = await open("./App.tsx", { storage: { ...STORAGE, "hub.notifyAsked": "1" }, width: 390, height: 844, platform, network: {
        ...settingsServer(puts),
        [`GET ${URL}/api/files/read?*`]: { body: { path: "policies/autonomy.md", content: "Ask before a release.", version: 1, updated: ts(1) } },
      } });
      await app.waitFor("id:composer");
      await app.press("id:settings-top");
      await app.waitFor("id:phone-settings");
      for (const t of ["Notifications", "Permissions", "Commands", "MCP", "AI accounts", "Slack", "Discord", "Storage", "Version"]) expect(app.shows(`id:phone-settings >> text:${t}`)).toBe(true);
      // The connection opens the index as a card: the server and its status.
      expect(app.shows("id:phone-settings >> id:settings-section-account >> text:****")).toBe(true);
      // The index lists sections only; their rows live on the pages they push.
      expect(app.shows("id:phone-settings >> text:Sign out")).toBe(false);
      expect(app.shows("id:autonomy-assisted")).toBe(false);
      // iOS has the system's segmented control for the appearance (NSH's SegmentedControl); Android has no such section.
      expect(app.shows(`id:phone-settings >> text:${platform === "ios" ? "Appearance & language" : "Language"}`)).toBe(true);
      // A page of its own, saying what was picked in the index afterwards.
      await app.press("id:settings-section-permissions");
      await app.waitFor("id:phone-settings-permissions");
      await app.press("id:autonomy-assisted");
      await app.waitUntil(() => puts.length === 1);
      expect(puts).toEqual([{ autonomy: { level: "assisted" } }]);
      // One more page down, and back up one at a time.
      await app.press("id:open-policy");
      await app.waitFor("Ask before a release.");
      await app.back();
      await app.waitUntil(() => !app.shows("Ask before a release."));
      expect(app.shows("id:phone-settings-permissions")).toBe(true);
      await app.back();
      await app.waitUntil(() => !app.shows("id:phone-settings-permissions"));
      expect(app.shows("id:phone-settings >> id:settings-section-permissions >> text:Assisted")).toBe(true);
      // Account: the connection, then sign out on a group of its own.
      await app.press("id:settings-section-account");
      await app.waitFor("id:phone-settings-account");
      expect(app.shows("id:logout")).toBe(true);
      await app.back();
      await app.back();
      await app.waitUntil(() => !app.shows("id:phone-settings"));
      expect(app.shows("id:composer")).toBe(true);
    });
  }

  test("iPhone Duo: the inner display puts the sidebar beside the chat, the outer one stays a phone, the draft survives", async () => {
    // iPhone Duo's outer display is 466x678 points, its inner one 669x951 (Xcode 27.2 simulator); opening it resizes the app.
    const app = await open("./App.tsx", { storage: { ...STORAGE, "hub.notifyAsked": "1" }, width: 466, height: 678, platform: "ios", network: hub([]) });
    await app.waitFor("id:composer");
    expect(app.shows("id:sidebar-scroll")).toBe(false);
    expect(app.shows("label:Menu")).toBe(true);
    await app.type("id:composer", "草稿");
    await app.setViewport(669, 951);
    await app.waitFor("id:sidebar-scroll");
    expect(app.shows("label:Menu")).toBe(false);
    expect(app.value("id:composer")).toBe("草稿");
    // turned on the inner display, and back to the outer one
    await app.setViewport(951, 669);
    expect(app.shows("id:sidebar-scroll")).toBe(true);
    await app.setViewport(466, 678);
    await app.waitUntil(() => !app.shows("id:sidebar-scroll"));
    expect(app.shows("label:Menu")).toBe(true);
    expect(app.value("id:composer")).toBe("草稿");
    // an iPhone on its side is still a phone, however long it is
    await app.setViewport(678, 466);
    expect(app.shows("id:sidebar-scroll")).toBe(false);
  });

  for (const platform of ["ios", "android"] as const) {
    test(`${platform}: a tablet shows a project's tabs beside the sidebar, and each opens`, async () => {
      const app = await open("./App.tsx", { storage: { ...STORAGE, "hub.notifyAsked": "1" }, width: 1180, height: 820, platform, network: { ...hub([]), [`GET ${URL}/api/channels`]: { body: { channels: [shop] } } } });
      await app.press("id:side-project-shop");
      await app.waitFor("id:project-tabs");
      await app.press("id:project-tabs >> text:Tasks");
      await app.waitFor("id:project-tasks");
      await app.press("id:project-tabs >> text:About");
      await app.waitFor("id:project-about");
      await app.press("id:project-tabs >> text:Activity");
      await app.waitFor("id:channel-goal");
      // the workbench has its own switch, in the system's header
      await app.press("id:nav-workbench");
      await app.waitFor("id:root-tabs");
      expect(app.shows("id:project-tabs")).toBe(false);
    });
  }

  test("a horizontal swipe opens the phone sidebar", async () => {
    const app = await open("./App.tsx", { storage: { ...STORAGE, "hub.notifyAsked": "1" }, width: 390, height: 844, network: settingsServer([]) });
    await app.waitFor("id:composer");
    await app.drag("id:channel-swipe", { x: 0, y: -100 });
    expect(app.shows("id:drawer")).toBe(false);
    await app.drag("id:channel-swipe", { x: -100, y: 0 });
    expect(app.shows("id:drawer")).toBe(false);
    await app.drag("id:channel-swipe", { x: 100, y: 0 });
    await app.waitFor("id:drawer");
    await app.drag("id:drawer", { x: -100, y: 0 });
    await app.waitUntil(() => !app.shows("id:drawer"));
  });

  test("the sidebar opens from the left; it leads to the machines, and back returns to the chat", async () => {
    const app = await open("./App.tsx", { storage: { ...STORAGE, "hub.notifyAsked": "1" }, width: 390, height: 844, network: hub([]) });
    await app.waitFor("id:composer");
    expect(app.shows("id:drawer")).toBe(false);
    await app.press("label:Menu");
    await app.waitFor("id:drawer");
    // every place is in it, with what waits for the owner
    for (const p of ["workbench", "projects", "automations", "skills", "machines", "knowledge"]) expect(app.count(`id:drawer >> id:nav-${p}`)).toBe(1);
    expect(app.shows("label:1 waiting for you")).toBe(true);
    await app.press("id:nav-machines");
    await app.waitUntil(() => !app.shows("id:drawer"));
    await app.press("id:machine-open-linux-box");
    await app.waitFor("60% used");
    await app.back();
    await app.waitUntil(() => !app.shows("60% used"));
    expect(app.shows("id:machines")).toBe(true);
    await app.back();
    await app.waitUntil(() => !app.shows("id:machines"));
    expect(app.shows("id:composer")).toBe(true);
  });

  test("a phone browser draws its own header with a back button", async () => {
    const app = await open("./App.tsx", { storage: { ...STORAGE, "hub.notifyAsked": "1" }, width: 390, height: 844, platform: "web", network: settingsServer([]) });
    await app.waitFor("id:composer");
    await app.press("id:settings-top");
    await app.waitFor("id:phone-settings");
    await app.press("label:Back to Workbench");
    await app.waitUntil(() => !app.shows("id:phone-settings"));
    expect(app.shows("id:composer")).toBe(true);
  });
});

describe("folding page heads", () => {
  const quiet = { ...shop, slug: "quiet", name: "Quiet room", goal: "Nothing much" };
  const talk = Array.from({ length: 60 }, (_, i) => ({ id: `fold-${i}`, ts: ts(1 + i / 100), from: "agent", kind: "notice", text: `Project line ${i}`, channel: "shop" }));
  const projectHub = () => ({
    ...hub([], talk),
    [`GET ${URL}/api/channels`]: { body: { channels: [shop, quiet] } },
    [`GET ${URL}/api/channels/feed?*`]: (r: { url: string }) => ({ body: { events: r.url.includes("quiet") ? [] : talk } }),
  });

  for (const platform of ["macos", "ios", "android"] as const) {
    test(`a project's head folds into the bar away from the top and unfolds back there (${platform})`, async () => {
      const phone = platform !== "macos";
      const app = await open("./App.tsx", { storage: STORAGE, width: phone ? 390 : 1200, height: 800, platform, network: projectHub() });
      // beside the chat the sidebar is always there; on a phone a project leads back to the list of them
      const go = async (slug: string) => {
        if (phone) await app.press("label:Back to Projects");
        await app.press(phone ? `id:project-${slug}` : `id:side-project-${slug}`);
      };
      await app.waitFor("id:composer");
      // the bar no longer carries a connection pill
      expect(app.shows("text:Live")).toBe(false);
      expect(app.shows("id:conn")).toBe(false);
      if (phone) await app.press("label:Menu");
      await app.press("id:side-project-shop");
      await app.waitFor("Project line 59");
      // opened at the newest message, the head is far above: the bar holds the name and goal
      await app.waitFor("id:page-title-folded");
      expect(app.shows("label:Shop, back to the top")).toBe(true);
      expect(app.shows("id:page-title-detail")).toBe(true);
      expect(app.shows("text:Checkout quality and releases")).toBe(true);

      // back at the top, the head is the page's own again
      await app.scroll("id:timeline", -20000);
      await app.waitFor("id:channel-goal");
      await app.waitUntil(() => !app.shows("id:page-title-folded"));
      if (!phone) expect(app.shows("id:page-title")).toBe(true);

      // away from it again it folds; the folded title brings the head back
      await app.scroll("id:timeline", 20000);
      await app.waitFor("Project line 59");
      await app.waitFor("id:page-title-folded");
      expect(app.shows("label:Back to bottom")).toBe(false); // still following the newest
      await app.press("id:page-title-folded");
      await app.waitFor("id:channel-goal");
      await app.waitUntil(() => !app.shows("id:page-title-folded"));

      // another project starts unfolded; the main chat has no head to fold
      await app.scroll("id:timeline", 20000);
      await app.waitFor("id:page-title-folded");
      await go("quiet");
      await app.waitFor("id:channel-empty");
      expect(app.shows("Nothing much")).toBe(true);
      expect(app.shows("id:page-title-folded")).toBe(false);
      await go("shop");
      await app.waitFor("Project line 59");
      await app.waitFor("id:page-title-folded");
      if (phone) { await app.press("label:Back to Projects"); await app.back(); }
      else await app.press("id:nav-workbench");
      await app.waitFor("id:toggle-read-e6");
      expect(app.shows("Project line 59")).toBe(false);
      expect(app.shows("id:page-title-folded")).toBe(false);
    });
  }

  for (const platform of ["macos", "ios"] as const) {
    test(`a project's folded title is the conversation's: its other tabs have no head to go back to (${platform})`, async () => {
      const app = await open("./App.tsx", { storage: STORAGE, width: platform === "macos" ? 1200 : 390, height: 800, platform, network: projectHub() });
      await app.waitFor("id:composer");
      if (platform !== "macos") await app.press("label:Menu");
      await app.press("id:side-project-shop");
      await app.waitFor("id:page-title-folded");
      await app.press("text:About");
      await app.waitFor("id:project-about");
      expect(app.shows("id:page-title-folded")).toBe(false);
      await app.press("text:Activity");
      await app.waitFor("Project line 59");
      await app.waitFor("id:page-title-folded");
    });
  }

  for (const platform of ["macos", "ios"] as const) {
    test(`a task's Done and Cancel stay in the page's bar as its title folds (${platform})`, async () => {
      const said = Array.from({ length: 40 }, (_, i) => ({ id: `task-said-${i}`, ts: ts(10 + i / 100), from: "dev@linux-box", kind: "notice", ref: "T-0007", thread: true, text: `Task progress ${i}` }));
      const app = await open("./App.tsx", { storage: STORAGE, width: platform === "macos" ? 1200 : 390, height: 800, platform, network: {
        ...hub([], said),
        [`GET ${URL}/api/status`]: { body: { ...status, active: [{ ...status.active[0], state: "parked", started: ts(50) }] } },
        [`GET ${URL}/api/tasks/get?*`]: { body: { id: "T-0007", title: "截图检查 gallery", agent: "dev", host: "linux-box", state: "parked", started: ts(50), request: "截图检查 gallery", runs: [] } },
      } });
      await app.waitFor("id:composer");
      if (platform !== "macos") await app.press("label:Menu");
      await app.press("text:截图检查 gallery");
      await app.waitFor("id:cancel-task");
      // it opens on the latest message, as the main chat does: the title has already folded into the bar
      await app.waitFor("id:page-title-folded");
      expect(app.shows("id:finish-task")).toBe(true);
      expect(app.shows("label:截图检查 gallery, back to the top")).toBe(true);
      expect(app.shows("text:T-0007 · Waiting on external result")).toBe(true);
      expect(app.shows("text:Task progress 39")).toBe(true);

      await app.scroll("id:task-page", -20000);
      await app.waitUntil(() => !app.shows("id:page-title-folded"));
      // no band of its own: the state reads in the head, under the title
      expect(app.shows("id:task-head")).toBe(true);
      expect(app.shows("id:task-toolbar")).toBe(false);
      expect(app.shows("id:task-state")).toBe(true);
      expect(app.shows("text:Live")).toBe(false);
      expect(app.shows("id:cancel-task")).toBe(true);

      await app.scroll("id:task-page", 1200);
      await app.waitFor("id:page-title-folded");
      await app.press("id:page-title-folded");
      await app.waitUntil(() => !app.shows("id:page-title-folded"));
      await app.waitFor("id:cancel-task");
      await app.waitFor("id:finish-task");

      // leaving the task leaves its folded title behind
      await app.scroll("id:task-page", 1200);
      await app.waitFor("id:page-title-folded");
      if (platform === "macos") await app.press("label:Back to Workbench");
      else await app.back();
      await app.waitUntil(() => !app.shows("id:task-head"));
      expect(app.shows("id:page-title-folded")).toBe(false);
    });
  }
});
