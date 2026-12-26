// What differs on phones, tablets, foldables and in a phone's browser.
import { describe, expect, open, test } from "nsh/test";
import { STORAGE, hub, go } from "./testing";

describe("a foldable", () => {
  test("iPhone Duo: the inner display has columns, the outer one stays a phone, and what is written survives", async () => {
    // iPhone Duo's outer display is 466x678 points, its inner one 669x951 (Xcode 27.2 simulator); opening it resizes the app.
    const app = await open("./App.tsx", { storage: STORAGE, width: 466, height: 678, platform: "ios", network: hub([]) });
    await go(app, "chat");
    expect(app.shows("id:sidebar")).toBe(false);
    await app.type("id:composer", "草稿");
    await app.setViewport(669, 951);
    await app.waitFor("id:sidebar");
    expect(app.shows("id:back")).toBe(false); // the way back was to the tabs
    expect(app.value("id:composer")).toBe("草稿");
    // turned on the inner display, and back to the outer one
    await app.setViewport(951, 669);
    expect(app.shows("id:sidebar")).toBe(true);
    await app.setViewport(466, 678);
    await app.waitUntil(() => !app.shows("id:sidebar"));
    expect(app.value("id:composer")).toBe("草稿");
    // an iPhone on its side is still a phone, however long it is
    await app.setViewport(678, 466);
    expect(app.shows("id:sidebar")).toBe(false);
    await app.back();
    await app.waitFor("id:noob");
  });

  test("what is open goes along: beside its list when unfolded, over the tab when folded again", async () => {
    const app = await open("./App.tsx", { storage: STORAGE, width: 466, height: 678, platform: "android", network: hub([]) });
    await app.press("id:running-T-0007");
    await app.waitFor("id:page-task");
    await app.setViewport(840, 900);
    await app.waitFor("id:today-list");
    expect(app.shows("id:page-task")).toBe(true);
    expect(app.shows("id:page-card")).toBe(false); // not the first thing that waits in its place
    await app.setViewport(466, 678);
    await app.waitUntil(() => !app.shows("id:today-list"));
    expect(app.shows("id:page-task")).toBe(true);
    await app.back();
    await app.waitFor("id:today");
    // what a window opened by itself is not a page the owner went to
    await app.setViewport(840, 900);
    await app.waitFor("id:page-card");
    await app.setViewport(466, 678);
    await app.waitUntil(() => !app.shows("id:page-card"));
    expect(app.shows("id:today")).toBe(true);
  });
});

for (const platform of ["ios", "android"] as const) test(`${platform}: a tablet upright keeps the sidebar to its icons, each a finger wide, and unfolds it over the page`, async () => {
  const app = await open("./App.tsx", { storage: STORAGE, width: 820, height: 1180, platform, idiom: "tablet", network: hub([]) } as Parameters<typeof open>[1]);
  await app.waitFor("id:page-card");
  for (const id of ["nav-unfold", "nav-today", "nav-projects", "nav-compose", "nav-settings"]) {
    const b = app.layout(`id:${id}`)!;
    expect(Math.min(b.width, b.height)).toBeGreaterThan(43);
  }
  await app.press("id:nav-unfold");
  await app.press("id:sidebar-over >> id:nav-chat");
  await app.waitUntil(() => !app.shows("id:sidebar-over"));
  await app.waitFor("id:composer");
  await app.press("id:nav-compose");
  await app.waitFor("id:ask");
});

describe("a phone's browser", () => {
  const web = { storage: STORAGE, width: 390, height: 844, platform: "web" as const, idiom: "phone" };

  test("the tabs stand on the bottom edge, over the safe area of an installed page, and nothing is wider than the screen", async () => {
    for (const [width, bottom] of [[320, 0], [390, 34]]) {
      const app = await open("./App.tsx", { ...web, width, safeArea: { top: bottom ? 47 : 0, bottom }, network: hub([]) } as Parameters<typeof open>[1]);
      await app.waitFor("id:today");
      const tab = app.layout("id:tab-today")!, action = app.layout("id:tab-action")!;
      expect(844 - (tab.y + tab.height)).toBe(bottom + 4);
      expect(action.x + action.width).toBeLessThan(width + 1);
      expect(app.layout("id:settings")!.y).toBeGreaterThan(bottom ? 46 : 0);
      for (const id of ["needs-you", "under-way", "results"]) { const b = app.layout(`id:${id}`)!; expect(b.x + b.width).toBeLessThan(width + 1); }
      app.dispose();
    }
  });

  test("the browser's back leaves one page at a time, and so does the button in the bar", async () => {
    const app = await open("./App.tsx", { ...web, network: hub([]) } as Parameters<typeof open>[1]);
    await app.press("id:tab-noob");
    await app.press("id:nav-chat");
    await app.press("id:task-chip-T-0005 >> nth=0");
    await app.waitFor("id:page-task");
    await app.back();
    await app.waitUntil(() => !app.shows("id:page-task"));
    expect(app.shows("id:composer")).toBe(true);
    await app.press("id:page-chat >> id:back");
    await app.waitUntil(() => !app.shows("id:page-chat"));
    expect(app.shows("id:noob")).toBe(true);
  });
});
