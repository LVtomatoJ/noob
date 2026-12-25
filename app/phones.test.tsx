// What differs on phones.
import { describe, expect, open, test } from "nsh/test";
import { URL, STORAGE, ts, status, hub, auth, newLog } from "./testing";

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
  await app.press("label:Channel");
  await app.waitUntil(() => !app.shows("id:send"));
  expect(app.count("id:attach")).toBe(1);
  await app.press("id:attach");
  expect(app.picks().length).toBe(2);
});

describe("phones", () => {
  const view = () => ({
    current: {},
    effective: {
      agents: [{ id: "reporter", clis: ["codex", "claude"], autonomy: "onboarding" }],
      autonomy: "onboarding",
      routines: [{ name: "triage-inbound", every: "30m", agent: "lead", enabled: true }],
      max_parallel: 4,
    },
    options: { clis: [["claude"], ["codex", "claude"], ["claude", "codex"], ["codex"]], autonomy: ["onboarding", "assisted", "autonomous"] },
  });
  function settingsServer(puts: unknown[]) {
    let v = view();
    return {
      ...hub([]),
      [`GET ${URL}/api/settings`]: () => ({ body: v }),
      [`PUT ${URL}/api/settings`]: (r: { body?: string | null }) => {
        const p = JSON.parse(r.body!);
        puts.push(p);
        if (p.clis) v = { ...v, effective: { ...v.effective, agents: [{ ...v.effective.agents[0], clis: p.clis.agents.reporter }] } };
        if (p.routines) v = { ...v, effective: { ...v.effective, routines: [{ ...v.effective.routines[0], ...p.routines["triage-inbound"] }] } };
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
      if (desktop) {
        await app.waitFor("id:settings-tab-members");
        await app.press("id:settings-tab-members");
        await app.waitFor("id:cli-reporter");
        await app.press("id:cli-reporter");
      } else {
        await app.press("id:settings-section-members");
        await app.press("id:member-reporter");
      }
      await app.press("id:cli-reporter-claude");
      await app.waitFor("id:settings-toast");
      expect(app.shows("id:settings-toast >> text:Saved")).toBe(true);
      expect(app.shows("id:settings-note")).toBe(false);
      await app.waitUntil(() => !app.shows("id:settings-toast"));
      if (desktop) await app.press("id:cli-reporter");
      await app.press("id:cli-reporter-codex");
      await app.waitFor("id:settings-toast");
      if (desktop) await app.keyboard.press("Escape");
      await app.waitUntil(() => !app.shows("id:settings-toast"));
    });
  }

  test("phone settings checks a model immediately while saving", async () => {
    const app = await open("./App.tsx", {
      storage: { ...STORAGE, "hub.notifyAsked": "1" }, width: 390, height: 844, platform: "ios",
      network: { ...settingsServer([]), [`PUT ${URL}/api/settings`]: { body: view(), delay: 5000 } },
    });
    await app.waitFor("id:composer");
    await app.press("id:settings-top");
    await app.press("id:settings-section-members");
    await app.waitFor("id:member-reporter");
    await app.press("id:member-reporter");
    await app.waitFor("id:phone-member");
    await app.press("id:cli-reporter-claude");
    expect(app.shows("id:choice-check-cli-reporter-claude")).toBe(true);
    expect(app.shows("id:settings-note")).toBe(false);
  });

  test("phone model keeps the accepted selection when effective settings are stale", async () => {
    const stale = { ...view(), current: { clis: { agents: { reporter: ["claude"] } } } };
    const app = await open("./App.tsx", {
      storage: { ...STORAGE, "hub.notifyAsked": "1" }, width: 390, height: 844, platform: "ios",
      network: { ...settingsServer([]), [`PUT ${URL}/api/settings`]: { body: stale } },
    });
    await app.waitFor("id:composer");
    await app.press("id:settings-top");
    await app.press("id:settings-section-members");
    await app.waitFor("id:member-reporter");
    await app.press("id:member-reporter");
    await app.waitFor("id:phone-member");
    await app.press("id:cli-reporter-claude");
    await app.wait(200);
    expect(app.shows("id:choice-check-cli-reporter-claude")).toBe(true);
  });

  test("phone settings shows an error when saving fails", async () => {
    const app = await open("./App.tsx", {
      storage: { ...STORAGE, "hub.notifyAsked": "1" }, width: 390, height: 844, platform: "ios",
      network: { ...settingsServer([]), [`PUT ${URL}/api/settings`]: { status: 500, body: "error" } },
    });
    await app.waitFor("id:composer");
    await app.press("id:settings-top");
    await app.press("id:settings-section-members");
    await app.waitFor("id:member-reporter");
    await app.press("id:member-reporter");
    await app.waitFor("id:phone-member");
    await app.press("id:cli-reporter-claude");
    await app.waitFor("id:settings-note");
    expect(app.shows("id:settings-note")).toBe(true);
    expect(app.shows("id:choice-check-cli-reporter-claude")).toBe(false);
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
    test(`${platform}: settings is an index whose rows push section pages; back returns to the channel`, async () => {
      const puts: unknown[] = [];
      const app = await open("./App.tsx", { storage: { ...STORAGE, "hub.notifyAsked": "1" }, width: 390, height: 844, platform, network: settingsServer(puts) });
      await app.waitFor("id:composer");
      await app.press("id:settings-top");
      await app.waitFor("id:phone-settings");
      for (const t of ["Notifications", "Members", "Routines", "Parallelism", "Commands", "MCP", "AI accounts", "Storage", "Version", "Rules & memory"]) expect(app.shows(`id:phone-settings >> text:${t}`)).toBe(true);
      // The connection opens the index as a card: the server and its status.
      expect(app.shows("id:phone-settings >> id:settings-section-account >> text:****")).toBe(true);
      // The index lists sections only; their rows live on the pages they push.
      expect(app.shows("id:phone-settings >> text:Sign out")).toBe(false);
      expect(app.shows("id:member-reporter")).toBe(false);
      // iOS has the system's segmented control for the appearance (NSH's SegmentedControl); Android has no such section.
      expect(app.shows(`id:phone-settings >> text:${platform === "ios" ? "Appearance & language" : "Language"}`)).toBe(true);
      // Members: a page of members, each pushing its own page with models and autonomy as radio rows.
      await app.press("id:settings-section-members");
      await app.waitFor("id:phone-settings-members");
      await app.press("id:member-reporter");
      await app.waitFor("id:phone-member");
      await app.press("id:cli-reporter-claude");
      await app.waitUntil(() => puts.length === 1);
      await app.press("id:autonomy-reporter-assisted");
      await app.waitUntil(() => puts.length === 2);
      await app.back();
      await app.waitUntil(() => !app.shows("id:phone-member"));
      await app.back();
      await app.waitUntil(() => !app.shows("id:phone-settings-members"));
      // A routine: a real switch and the interval.
      await app.press("id:settings-section-routines");
      await app.press("id:routine-row-triage-inbound");
      await app.waitFor("id:phone-routine");
      await app.press("id:routine-triage-inbound");
      await app.press("id:every-triage-inbound-1h");
      await app.waitUntil(() => puts.length === 4);
      expect(puts).toEqual([
        { clis: { agents: { reporter: ["claude"] } } },
        { autonomy: { agents: { reporter: "assisted" } } },
        { routines: { "triage-inbound": { enabled: false } } },
        { routines: { "triage-inbound": { every: "1h" } } },
      ]);
      await app.back();
      await app.back();
      await app.waitFor("id:phone-settings");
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

  test("the sidebar opens from the left; a machine opens its page and back returns to the channel", async () => {
    const app = await open("./App.tsx", { storage: { ...STORAGE, "hub.notifyAsked": "1" }, width: 390, height: 844, network: hub([]) });
    await app.waitFor("id:composer");
    expect(app.shows("Needs your decision")).toBe(false);
    await app.press("label:Menu");
    await app.waitFor("Needs your decision");
    await app.press("label:Load 42% · Disk 120 GB free · 1 running");
    await app.waitFor("60% used");
    await app.waitUntil(() => !app.shows("Needs your decision"));
    await app.back();
    await app.waitUntil(() => !app.shows("60% used"));
    expect(app.shows("id:composer")).toBe(true);
  });

  test("a phone browser draws its own header with a back button", async () => {
    const app = await open("./App.tsx", { storage: { ...STORAGE, "hub.notifyAsked": "1" }, width: 390, height: 844, platform: "web", network: settingsServer([]) });
    await app.waitFor("id:composer");
    await app.press("id:settings-top");
    await app.waitFor("id:phone-settings");
    await app.press("label:Back to Channel");
    await app.waitUntil(() => !app.shows("id:phone-settings"));
    expect(app.shows("id:composer")).toBe(true);
  });
});

describe("folding page heads", () => {
  const omamail = { slug: "omamail", name: "Omamail", goal: "Mail quality and releases", status: "active", created: ts(-900), last_activity: ts(5), stale: false, count: 0, refs: [], items: [] };
  const quiet = { ...omamail, slug: "quiet", name: "Quiet room", goal: "Nothing much" };
  const talk = Array.from({ length: 60 }, (_, i) => ({ id: `fold-${i}`, ts: ts(1 + i / 100), from: "agent", kind: "notice", text: `Channel line ${i}`, channel: "omamail" }));
  const channelHub = () => ({
    ...hub([], talk),
    [`GET ${URL}/api/channels`]: { body: { channels: [omamail, quiet] } },
    [`GET ${URL}/api/channels/feed?*`]: (r: { url: string }) => ({ body: { events: r.url.includes("quiet") ? [] : talk } }),
  });

  for (const platform of ["macos", "ios", "android"] as const) {
    test(`a channel's head folds into the bar away from the top and unfolds back there (${platform})`, async () => {
      const app = await open("./App.tsx", { storage: STORAGE, width: platform === "macos" ? 1200 : 390, height: 800, platform, network: channelHub() });
      await app.waitFor("id:composer");
      // the bar no longer carries a connection pill
      expect(app.shows("text:Live")).toBe(false);
      expect(app.shows("id:conn")).toBe(false);
      if (platform !== "macos") await app.press("label:Menu");
      await app.press("id:side-channel-omamail");
      await app.waitFor("Channel line 59");
      // opened at the newest message, the head is far above: the bar holds the name and goal
      await app.waitFor("id:page-title-folded");
      expect(app.shows("label:# Omamail, back to the top")).toBe(true);
      expect(app.shows("id:page-title-detail")).toBe(true);
      expect(app.shows("text:Mail quality and releases")).toBe(true);

      // back at the top, the head is the page's own again, with its actions
      await app.scroll("id:timeline", -20000);
      await app.waitFor("id:channel-edit-goal");
      await app.waitUntil(() => !app.shows("id:page-title-folded"));
      expect(app.shows("id:channel-archive")).toBe(true);
      if (platform === "macos") expect(app.shows("id:page-title")).toBe(true);

      // away from it again it folds; the folded title brings the head back
      await app.scroll("id:timeline", 20000);
      await app.waitFor("Channel line 59");
      await app.waitFor("id:page-title-folded");
      expect(app.shows("label:Back to bottom")).toBe(false); // still following the newest
      await app.press("id:page-title-folded");
      await app.waitFor("id:channel-edit-goal");
      await app.waitUntil(() => !app.shows("id:page-title-folded"));

      // another channel starts unfolded; the main chat has no head to fold
      await app.scroll("id:timeline", 20000);
      await app.waitFor("id:page-title-folded");
      if (platform !== "macos") await app.press("label:Menu");
      await app.press("id:side-channel-quiet");
      await app.waitFor("Nothing much");
      expect(app.shows("id:page-title-folded")).toBe(false);
      if (platform !== "macos") await app.press("label:Menu");
      await app.press("id:side-channel-omamail");
      await app.waitFor("Channel line 59");
      await app.waitFor("id:page-title-folded");
      if (platform !== "macos") await app.press("label:Menu");
      await app.press(platform === "macos" ? "text:Channel" : "text:Channel >> nth=0");
      await app.waitUntil(() => !app.shows("Channel line 59"));
      expect(app.shows("id:page-title-folded")).toBe(false);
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
      if (platform === "macos") await app.press("label:Back to Channel");
      else await app.back();
      await app.waitUntil(() => !app.shows("id:task-head"));
      expect(app.shows("id:page-title-folded")).toBe(false);
    });
  }
});
