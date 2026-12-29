// Exercise the real shell: no second copy of the list, no cross-talk between drafts or hubs.
import { expect, open, test } from "nsh/test";
import { here, hub, status, STORAGE, ts, URL } from "./testing";

const desktop = { width: 1280, height: 800, platform: "macos" as const, storage: STORAGE };
const orderKey = `hub.projects.order:${URL}`;
const projects = ["site", "app", "blog", "mail", "shop", "desk", "docs", "old"].map((slug, i) => ({
  slug, name: slug.toUpperCase(), status: slug === "old" ? "archived" : "active", goal: `Work on ${slug}`, created: ts(-500), last_activity: ts(58 - i),
  count: 0, refs: [], items: [], stale: false,
}));
const active = [1, 2, 3].map((n) => ({
  id: `T-00${10 + n}`, title: `SITE: Release ${n}`, host: "studio", agent: "noob", channels: ["site"], state: "active", started: ts(51),
  activity: { at: ts(59), step: "HUB=/opt/noob/data; cat logs" },
}));
const queue = Array.from({ length: 28 }, (_, i) => ({ ...active[0], id: `T-02${10 + i}`, state: "inbox",
  title: i % 2 ? `Rebuild ${i}` : `核对第 ${i} 批数据的统计区间，确认切换时区前后的首条记录和汇总结果一致，保留核对结果以供回看`, updated: ts(35) }));
const tasks = [...active, ...queue, ...status.recent];
const network = () => ({
  ...hub([]),
  [`GET ${URL}/api/status`]: { body: { ...status, active, recent: [...queue, ...status.recent], decisions: [] } },
  [`GET ${URL}/api/feed`]: { body: { events: [
    { id: "note1", from: "noob", kind: "notice", ref: active[0].id, text: "Working on the site", ts: ts(55) },
    { id: "note2", from: "noob", kind: "notice", ref: active[1].id, text: "Second release", ts: ts(58) },
  ] } },
  [`GET ${URL}/api/channels`]: { body: { channels: projects } },
  [`GET ${URL}/api/channels/feed?*`]: { body: { events: [] } },
  [`GET ${URL}/api/tasks?*`]: { body: { tasks: [], total: 0 } },
  [`GET ${URL}/api/tasks/get?*`]: ({ url }: { url: string }) => ({ body: { ...tasks.find((t) => url.includes(t.id)), request: "Check the results", events: [], runs: [] } }),
  [`GET ${URL}/api/settings`]: { body: { current: {}, effective: { routines: [], clis: ["claude"], autonomy: "assisted" }, options: { clis: [["claude"]], autonomy: [] } } },
});

test("one task table narrows beside the detail, with the same status, drafts and selection", async () => {
  const app = await open("./App.tsx", { ...desktop, network: network() });
  await app.waitFor("id:running-T-0011");
  expect(app.count("text:Release 1")).toBe(1);
  expect(app.shows("text:/HUB=/")).toBe(false);
  expect(app.shows("id:today-list")).toBe(false);
  expect(app.shows("id:today-queued >> text:28")).toBe(true);
  await app.type("id:today-composer", "A new message");
  const before = app.layout("id:running-T-0011")!;
  await app.press("id:running-T-0011");
  await app.waitFor("id:task-page");
  expect(app.shows("id:today-summary")).toBe(false);
  expect(app.shows("id:today-list >> text:/HUB=/")).toBe(false);
  expect(app.count("id:running-T-0011")).toBe(1);
  expect(app.value("id:today-list >> id:today-composer")).toBe("A new message");
  expect(app.shows("id:today-list >> id:today-queued >> text:28")).toBe(true);
  const after = app.layout("id:running-T-0011")!;
  expect(after.width).toBeLessThan(before.width);
  expect(Math.abs(after.y - before.y)).toBeLessThan(2);
  expect(app.layout("id:task-page")!.x).toBeGreaterThan(after.x + after.width);
  expect(app.accessibility("id:running-T-0011")?.selected).toBe(true);
  await app.type("id:task-page >> id:composer", "Check this one");
  await app.press("id:next-task");
  await app.waitUntil(() => app.accessibility("id:running-T-0012")?.selected === true);
  expect(app.value("id:task-page >> id:composer")).toBe("");
  await app.press("id:previous-task");
  await app.waitUntil(() => app.value("id:task-page >> id:composer") === "Check this one");
  await app.keyboard.press("down");
  await app.waitUntil(() => app.accessibility("id:running-T-0012")?.selected === true);
  await app.keyboard.press("up");
  await app.waitUntil(() => app.accessibility("id:running-T-0011")?.selected === true);
  await app.type("id:task-page >> id:composer", " again");
  await app.keyboard.press("down");
  expect(app.accessibility("id:running-T-0011")?.selected).toBe(true);
  await app.press("id:today-queued");
  await app.waitUntil(() => app.accessibility("id:queued-T-0210")?.selected === true);
  await app.press("id:queued-T-0210");
  await app.press("id:side-project-site");
  await app.waitFor("id:channel-page");
  await app.type("id:composer", "For the website");
  await app.press("id:nav-today");
  await app.waitFor("id:task-page");
  expect(app.accessibility("id:queued-T-0210")?.selected).toBe(true);
  await app.press("id:back");
  await app.waitFor("id:today-summary");
  expect(app.value("id:today-composer")).toBe("A new message");
  expect(app.shows("id:queued-T-0210")).toBe(true);
  expect(app.shows("id:running-T-0011")).toBe(false);
  await app.press("id:today-done");
  await app.waitFor("id:done-T-0005");
  await app.press("id:open-tasks");
  await app.waitFor("id:page-tasks");
  expect(app.shows("id:today-list")).toBe(false);
  await app.press("id:side-project-site");
  await app.waitFor("id:channel-page");
  expect(app.value("id:composer")).toBe("For the website");
});

test("a long queue keeps its reading position across details and sidebar navigation", async () => {
  const app = await open("./App.tsx", { ...desktop, network: network() });
  await app.waitFor("id:today-queued");
  await app.press("id:today-queued");
  const y = () => app.layout("id:queued-T-0222")!.y;
  const top = y();
  await app.scroll("id:today-summary-scroll", 420);
  await app.wait(160);
  const before = y();
  expect(before).toBeLessThan(top - 300);
  await app.press("id:queued-T-0222");
  await app.waitFor("id:task-page");
  await app.waitUntil(() => !app.layout("id:queued-T-0222")!.clipped);
  expect(Math.abs(y() - before)).toBeLessThan(2);
  await app.press("id:next-task");
  await app.waitUntil(() => app.accessibility("id:queued-T-0223")?.selected === true);
  expect(Math.abs(y() - before)).toBeLessThan(2);
  await app.press("id:back");
  await app.waitFor("id:today-summary");
  await app.waitUntil(() => Math.abs(y() - before) < 2);
  await app.press("id:nav-chat");
  await app.press("id:nav-today");
  await app.waitFor("id:today-summary");
  await app.waitUntil(() => Math.abs(y() - before) < 2);
});

test("a selected task stays open as it leaves the queue, runs and finishes", async () => {
  const job = queue[0];
  let state = "inbox";
  const current = () => ({ ...job, state, updated: ts(59) });
  const app = await open("./App.tsx", { ...desktop, clock: {}, network: {
    ...network(),
    [`GET ${URL}/api/status`]: () => ({ body: { ...status, decisions: [],
      active: state === "active" ? [...active, current()] : active,
      recent: [...(state === "active" ? [] : [current()]), ...queue.slice(1), ...status.recent],
    } }),
    [`GET ${URL}/api/tasks/get?*`]: () => ({ body: { ...current(), events: [], runs: [] } }),
  } });
  await app.waitFor("id:today-queued");
  await app.press("id:today-queued");
  await app.press(`id:queued-${job.id}`);
  await app.waitFor("id:task-page");
  await app.type("id:today-composer", "Still writing");
  for (const [phase, tab] of [["active", "running"], ["done", "done"]]) {
    state = phase;
    const selected = () => app.accessibility(`id:${tab}-${job.id}`)?.selected;
    for (let n = 0; n < 5 && !selected(); n++) await app.clock!.runFor(31_000);
    expect(selected()).toBe(true);
    expect(app.count("id:task-page")).toBe(1);
    expect(app.value("id:today-composer")).toBe("Still writing");
  }
});

test("the directory, project and sidebar share one saved arrangement scoped to the current hub", async () => {
  const app = await open("./App.tsx", { ...desktop, network: network() });
  await app.waitFor("id:side-project-site");
  expect(app.shows("id:side-project-docs")).toBe(false);
  await app.press("id:nav-projects");
  await app.waitFor("id:project-docs");
  expect(app.shows("id:side-project-site")).toBe(false);
  await app.press("id:project-order-docs");
  await app.press("id:project-pin");
  await app.waitUntil(() => app.layout("id:project-docs")!.y < app.layout("id:project-site")!.y);
  await app.press("id:project-order-app");
  await app.press("id:project-up");
  await app.waitUntil(() => app.layout("id:project-app")!.y < app.layout("id:project-site")!.y);
  await app.press("id:project-docs");
  await app.waitFor("id:side-project-docs");
  expect(app.shows("id:projects-list")).toBe(false);
  expect(app.shows("id:side-project-old")).toBe(false);
  expect(app.layout("id:side-project-docs")!.y).toBeLessThan(app.layout("id:side-project-app")!.y);
  await app.waitUntil(() => JSON.parse(app.storage()[orderKey] ?? "{}").manual?.[0] === "app");
  const again = await open("./App.tsx", { ...desktop, storage: app.storage(), network: network() });
  await again.waitFor("id:side-project-docs");
  expect(again.layout("id:side-project-app")!.y).toBeLessThan(again.layout("id:side-project-site")!.y);
  await again.rightClick("id:side-project-docs");
  await again.press("id:project-pin");
  await again.waitUntil(() => !again.shows("id:side-project-docs"));
  await again.rightClick("id:side-project-app");
  await again.press("id:project-recent");
  await again.waitUntil(() => again.layout("id:side-project-site")!.y < again.layout("id:side-project-app")!.y);
  await again.press("id:toggle-projects");
  expect(again.shows("id:side-project-site")).toBe(false);
  expect(again.shows("id:nav-projects")).toBe(true);
  const other = await open("./App.tsx", { ...desktop, storage: { ...STORAGE, "hub.projects.order:elsewhere": app.storage()[orderKey] }, network: network() });
  await other.waitFor("id:side-project-site");
  expect(other.shows("id:side-project-docs")).toBe(false);
});

test("chat and project tasks open beside related work and Back returns to their source", async () => {
  const app = await open("./App.tsx", { ...desktop, network: network() });
  await app.waitFor("id:side-project-site");
  await app.press("id:side-project-site");
  await app.press("Tasks");
  await app.waitFor("id:project-open");
  expect(app.shows("id:project-open >> text:/HUB=/")).toBe(false);
  await app.press("id:project-open >> id:task-row >> nth=0");
  await app.waitFor("id:related-tasks >> id:related-T-0012");
  expect(app.shows("id:today-list")).toBe(false);
  expect(app.shows("id:projects-list")).toBe(false);
  await app.press("id:related-T-0012");
  await app.waitUntil(() => app.accessibility("id:related-T-0012")?.selected === true);
  await app.press("id:task-page >> id:back");
  await app.waitFor("id:project-open");
  await app.press("id:nav-chat");
  await app.waitFor("id:task-ref-T-0011");
  expect(app.shows("id:related-tasks")).toBe(false);
  await app.press("id:task-ref-T-0011");
  await app.waitFor("id:related-tasks");
  expect(app.shows("id:related-T-0013")).toBe(false);
  await app.press("id:related-T-0012");
  await app.waitUntil(() => app.accessibility("id:related-T-0012")?.selected === true);
  await app.press("id:task-page >> id:back");
  await app.waitFor("id:chat");
  expect(app.shows("id:related-tasks")).toBe(false);
  await app.press("id:side-project-site");
  await app.waitFor("id:project-open");
});

test("create from the sidebar without losing the current page or draft on cancel", async () => {
  const app = await open("./App.tsx", { ...desktop, network: network() });
  await app.waitFor("id:today-summary");
  await app.type("id:today-composer", "Unsent");
  await app.press("id:side-new-project");
  await app.waitFor("id:project-name");
  await app.press("Cancel");
  await app.waitUntil(() => !app.shows("id:project-form"));
  expect(app.value("id:today-composer")).toBe("Unsent");
  await app.press("id:nav-projects");
  await app.type("id:project-search", "desk");
  await app.press("id:project-desk");
  await app.waitFor("id:side-project-desk");
  await app.press("id:back");
  await app.waitFor("id:projects-list");
  expect(app.value("id:project-search")).toBe("desk");
  expect(app.shows("id:project-site")).toBe(false);
});

test("a phone keeps the single-page list and never prints a runner's environment in it", async () => {
  const app = await open("./App.tsx", { ...desktop, platform: "ios", width: 402, height: 874, network: network() });
  await app.waitFor("id:under-way");
  expect(app.shows("id:running-T-0011 >> text:Running a command")).toBe(true);
  expect(app.shows("text:/HUB=/")).toBe(false);
  expect(app.shows("id:queue >> text:28 in line")).toBe(true);
  expect(app.shows("id:sidebar")).toBe(false);
  expect(app.shows("id:today-running")).toBe(false);
  await app.press("id:running-T-0011");
  await app.waitFor("id:page-task");
  expect(app.shows("id:today-list")).toBe(false);
});

test("Today itself closes the detail without discarding the waiting decision", async () => {
  const posts: { text: string }[] = [];
  const app = await open("./App.tsx", { ...desktop, network: hub(posts) });
  await app.waitFor("id:page-card");
  await app.press("id:nav-today");
  await app.waitFor("id:today-summary >> id:needs-you");
  expect(app.shows("id:today-list")).toBe(false);
  expect(app.shows("id:nav-today-count")).toBe(true);
  await app.type("id:today-composer", "Carry on later");
  await app.press("id:nav-chat");
  await app.press("id:nav-today");
  await app.waitFor("id:today-summary");
  expect(app.value("id:today-composer")).toBe("Carry on later");
  expect(posts).toEqual([]);
  await app.press("id:first-open");
  await app.waitFor("id:page-card");
});

test("Today fits decisions beside the work across desktop widths without losing a draft or duplicating rows", async () => {
  const posts: { text: string }[] = [];
  const app = await open("./App.tsx", { ...desktop, clock: {}, network: {
    ...network(), ...hub(posts),
    [`GET ${URL}/api/settings`]: { body: { current: {}, effective: { routines: [{ name: "links", desc: "Check links", every: "2h", enabled: true, next: ts(85) }], clis: ["claude"] }, options: {} } },
  } });
  await app.waitFor("id:page-card");
  await app.press("id:nav-today");
  await app.waitFor("id:up-next");
  await app.setColorScheme("light");
  const ink = () => app.spanStyle("id:first-open >> text:要不要升级依赖？ >> nth=0").color;
  const light = ink();
  await app.setColorScheme("dark");
  expect(ink()).not.toEqual(light);
  await app.type("id:today-composer", "Keep this here");
  for (const width of [1200, 860, 1440]) {
    await app.setViewport(width, 800);
    const main = () => app.layout("id:today-work")!, side = () => app.layout("id:needs-you")!;
    await app.waitUntil(() => side().x > main().x + main().width);
    expect(side().width).toBeLessThan(350);
    expect(app.layout("id:up-next")!.x).toBe(side().x);
    const y = () => app.layout("id:running-T-0007")!.y, before = y();
    await app.press("id:running-T-0007");
    await app.waitFor("id:task-page");
    await app.waitUntil(() => Math.abs(y() - before) < 2);
    expect(app.shows("id:up-next")).toBe(false);
    expect(app.shows("id:first-yes")).toBe(false);
    expect(app.layout("id:today-attention")!.y).toBeGreaterThan(y());
    await app.press("id:today-attention >> id:waits-D-0001");
    await app.waitFor("id:page-card");
    expect(app.accessibility("id:waits-D-0001")?.selected).toBe(true);
    expect(Math.abs(y() - before)).toBeLessThan(2);
    expect(app.value("id:today-composer")).toBe("Keep this here");
    await app.press("id:page-card >> id:back");
    await app.waitFor("id:up-next");
    await app.waitUntil(() => Math.abs(y() - before) < 2);
    for (const id of ["today-composer", "needs-you", "up-next", "running-T-0007"]) expect(app.count("id:" + id)).toBe(1);
    expect(app.value("id:today-composer")).toBe("Keep this here");
  }
  await app.press("id:first-yes");
  await app.waitFor("id:sent-note >> text:Undo");
  await app.press("id:sent-note >> text:Undo");
  await app.waitFor("id:first-yes");
  await app.clock!.runFor(8000);
  expect(posts).toEqual([]);
  expect(app.value("id:today-composer")).toBe("Keep this here");
});

test("a compact tablet stacks the decision above the work and automations below it", async () => {
  const app = await open("./App.tsx", { ...desktop, platform: "ios", width: 744, height: 1024, network: {
    ...hub([]), [`GET ${URL}/api/settings`]: { body: { current: {}, effective: {
      routines: [{ name: "links", desc: "Check links", every: "2h", enabled: true, next: ts(85) }],
    }, options: {} } },
  } });
  await app.waitFor("id:page-card");
  await app.press("id:nav-today");
  await app.waitFor("id:up-next");
  const side = app.layout("id:needs-you")!;
  expect(side.y + side.height).toBeLessThan(app.layout("id:today-work")!.y);
  expect(app.layout("id:up-next")!.y).toBeGreaterThan(app.layout("id:running-T-0007")!.y);
});

test("Today and Chat share the text, attachment and reply target, including Undo", async () => {
  const posts: { text: string }[] = [];
  const app = await open("./App.tsx", { ...desktop, clock: {}, network: {
    ...hub(posts), [`GET ${URL}/api/status`]: { body: { ...status, chat: [{ id: "claude:haiku", name: "Haiku" }] } },
  } });
  await app.press("id:nav-chat");
  await app.press("id:other-D-0001");
  await app.type("id:composer", "Check first");
  await app.paste("id:composer", { files: [here("icon.png")] });
  await app.waitFor("id:attachment");
  await app.press("id:nav-today");
  await app.waitFor("id:today-reply-chip");
  expect(app.count("id:today-work >> id:attachment")).toBe(1);
  expect(app.value("id:today-composer")).toBe("Check first");
  await app.press("id:today-send");
  await app.waitFor("id:chat >> id:recall-send");
  await app.press("id:recall-send");
  expect(app.shows("id:reply-chip")).toBe(true);
  expect(app.value("id:composer")).toBe("Check first");
  expect(app.count("id:attachment")).toBe(1);
  await app.clock!.runFor(8000);
  expect(posts).toEqual([]);
});

test("updating preserves older Today drafts without appending them to a pending reply", async () => {
  for (const reply of [false, true]) {
    const drafts = [["today", "Check the launch"], ...(reply ? [["", "Answer here", "D-0001"]] : [])];
    const app = await open("./App.tsx", { ...desktop, network: network(), storage: { ...STORAGE, "hub.drafts": JSON.stringify(drafts) } });
    await app.waitFor("id:today-composer");
    expect(app.value("id:today-composer")).toBe(reply ? "Answer here" : "Check the launch");
    if (reply) {
      expect(app.shows("id:today-reply-chip")).toBe(true);
      await app.keyboard.press("mod+n");
      await app.waitFor("id:ask >> id:composer");
      expect(app.value("id:ask >> id:composer")).toBe("Check the launch");
    }
    app.dispose();
  }
});

test("a decision that arrives on Today stays beside the task list without opening a detail", async () => {
  let decisions: typeof status.decisions = [];
  const app = await open("./App.tsx", { ...desktop, clock: {}, network: {
    ...network(), [`GET ${URL}/api/status`]: () => ({ body: { ...status, decisions, active } }),
  } });
  await app.waitFor("id:running-T-0011");
  expect(app.shows("id:today-context")).toBe(false);
  decisions = status.decisions;
  for (let n = 0; n < 5 && !app.shows("id:needs-you"); n++) await app.clock!.runFor(31_000);
  expect(app.shows("id:needs-you")).toBe(true);
  expect(app.shows("id:page-card")).toBe(false);
  expect(app.shows("id:today-summary >> id:running-T-0011")).toBe(true);
  await app.press("id:waits-D-0001");
  await app.waitFor("id:page-card");
});
