import { describe, expect, open, test } from "nsh/test";

const demo = (more: object = {}) => open("./App.tsx", { storage: { "hub.url": "http://demo", "hub.token": "demo", "hub.notifyAsked": "1", "hub.lang": "zh" }, width: 1280, height: 820, platform: "macos", ...more });

// a server of our own, for what the demo never does: fail, wait for the owner, hold more than a page of tasks
const URL = "http://hub.test:8787";
const ago = (min: number) => new Date(Date.now() - min * 60000).toISOString();
type Req = { url: string; body?: string | null };
const project = (slug: string, over: object = {}) => ({ slug, name: slug, goal: `Goal of ${slug}`, status: "active", created: ago(900), last_activity: ago(60), stale: false, count: 0, refs: [] as string[], items: [], repos: [], notes: "", ...over });
const task = (id: string, state: string, over: object = {}) => ({ id, title: `Task ${id}`, agent: "noob", state, updated: ago(30), channels: ["shop"], ...over });
const status = {
  tasks: { proposed: 0, inbox: 0, active: 1, blocked: 1, failed: 0, done: 40 }, hosts: [],
  active: [task("T-0301", "active"), task("T-0302", "active", { channels: ["other"] })],
  recent: [task("T-0303", "inbox"), task("T-0304", "blocked", { decision: "D-0009" }), task("T-0240", "done")],
  decisions: [{ id: "D-0009", kind: "decision", question: "Refund now?", held: true, task: "T-0304" }],
};
const view = { current: {}, effective: { autonomy: "assisted", clis: ["claude"], routines: [], max_parallel: 3 }, options: { clis: [["claude"], ["codex"]], autonomy: ["assisted", "autonomous"] } };
const hub = (projects: object[], more: Record<string, unknown> = {}) => open("./App.tsx", {
  storage: { "hub.url": URL, "hub.token": "tok", "hub.notifyAsked": "1" }, width: 1280, height: 820, platform: "macos",
  network: {
    [`GET ${URL}/api/feed`]: { body: { events: [] } }, [`GET ${URL}/api/feed?*`]: { body: { events: [] } }, [`GET ${URL}/api/status`]: { body: status }, [`GET ${URL}/api/settings`]: { body: view },
    [`GET ${URL}/api/channels`]: { body: { channels: projects } }, [`GET ${URL}/api/channels/feed?*`]: { body: { events: [] } }, [`GET ${URL}/api/files/list?*`]: { body: { files: [] } },
    [`GET ${URL}/api/tasks?*`]: { body: { tasks: [], total: 0 } }, ...more,
  } as never,
});
const shop = project("shop", { name: "Shop", refs: ["T-0301", "T-0303", "T-0304", "D-0009"], notes: "Old notes" });

describe("projects", () => {
  test("a new project opens on its own page with what was typed; a name that would write over another is refused", async () => {
    const app = await demo();
    await app.waitFor("id:side-project-website");
    await app.press("id:nav-projects");
    await app.press("id:new-project");
    await app.type("id:project-name", "Website");
    await app.type("id:project-goal", "上架两个商店");
    await app.type("id:project-repos", "https://github.com/acme/mobile\ngit@example.com:acme/x");
    await app.press("id:project-save");
    await app.waitFor("text:/不是仓库/");
    await app.clear("id:project-repos");
    await app.type("id:project-repos", "https://github.com/acme/mobile.git");
    await app.press("id:project-save");
    await app.waitFor("text:/和已有的项目「网站改版」分不开/");
    await app.clear("id:project-name");
    await app.type("id:project-name", "Mobile app");
    await app.press("id:project-save");
    await app.waitFor("id:project-head");
    expect(app.shows("id:project-head >> text:Mobile app")).toBe(true);
    expect(app.shows("id:project-head >> text:上架两个商店")).toBe(true);
    await app.press("id:side-project-website"); // untouched, and a page of its own
    await app.press("资料");
    expect(app.shows("id:project-head >> text:周五前上线新网站")).toBe(true);
  });

  test("the list says what waits for the owner first, searches a long one and folds the archived", async () => {
    const app = await hub([shop, ...Array.from({ length: 8 }, (_, i) => project(`p${i}`, { last_activity: ago(60 + i) })), project("old", { name: "Old shop", status: "archived" })]);
    await app.waitFor("id:side-project-p0");
    await app.press("id:nav-projects");
    await app.waitFor("text:/1 waiting for you · 1 running/");
    expect(app.shows("id:project-old")).toBe(false);
    await app.type("id:project-search", "SHOP");
    expect(app.shows("id:project-p1")).toBe(false);
    expect(app.shows("id:project-shop")).toBe(true);
    await app.press("id:project-old"); // a match is not hidden in the fold
    await app.waitFor("id:restore-project");
  });

  test("a project that cannot be created says so and keeps what was typed", async () => {
    const app = await hub([shop], { [`POST ${URL}/api/channels`]: { status: 500, body: { error: "down" } } });
    await app.waitFor("id:side-project-shop");
    await app.press("id:nav-projects");
    await app.press("id:new-project");
    await app.type("id:project-name", "Mobile");
    await app.press("id:project-save");
    await app.waitFor("text:/Not saved/");
    expect(app.value("id:project-name")).toBe("Mobile");
  });
});

describe("what the server would change or drop without a word", () => {
  test("a name whose file exists, a goal or a list that is too long are refused before anything is sent", async () => {
    const posts: unknown[] = [];
    // the project once called 网站 keeps that name's file (slugify in cloud/src/tools.ts)
    const app = await hub([project("ch-mbvs", { name: "Renamed" })], { [`POST ${URL}/api/channels`]: (r: Req) => { posts.push(JSON.parse(r.body!)); return { body: { ok: true, slug: "shop" } }; },
      [`GET ${URL}/api/settings`]: { body: { ...view, effective: { ...view.effective, routines: [{ name: "health", every: "daily 09:00", enabled: true }] } } } });
    await app.waitFor("id:side-project-ch-mbvs");
    await app.press("id:nav-projects");
    await app.press("id:new-project");
    await app.type("id:project-name", "网站");
    await app.press("id:project-save");
    await app.waitFor("text:/Too close to the project “Renamed”/");
    await app.clear("id:project-name");
    await app.type("id:project-name", "Health");
    await app.press("id:project-save");
    await app.waitFor("text:/An automation already has this name/");
    await app.clear("id:project-name");
    await app.type("id:project-name", "Shop");
    await app.type("id:project-goal", "x".repeat(501));
    await app.press("id:project-save");
    await app.waitFor("text:/The goal has 501 characters/");
    await app.clear("id:project-goal");
    await app.type("id:project-goal", "Sell\n  things");
    await app.type("id:project-repos", Array.from({ length: 21 }, (_, i) => `acme/r${i}`).join("\n"));
    await app.press("id:project-save");
    await app.waitFor("text:/At most 20 repositories/");
    expect(posts).toEqual([]);
    await app.clear("id:project-repos");
    await app.press("id:project-save");
    await app.waitUntil(() => posts.length === 1);
    expect(posts).toEqual([{ name: "Shop", goal: "Sell things", repos: [] }]);
  });

  test("a server from before projects had notes: its answers are not taken for a save, or for this project's tasks", async () => {
    const old = ({ channels: _, ...t }: ReturnType<typeof task>) => t;
    const app = await hub([{ ...shop, notes: undefined, repos: undefined }], {
      [`GET ${URL}/api/tasks?*`]: { body: { tasks: [old(task("T-0900", "done"))], total: 1 } }, [`POST ${URL}/api/channels`]: { body: { ok: true } },
      [`GET ${URL}/api/files/list?*`]: { status: 403, body: { error: "prefix not readable" } },
    });
    await app.waitFor("id:side-project-shop");
    await app.press("id:side-project-shop");
    await app.press("Tasks");
    await app.waitFor("text:/Couldn’t load the tasks: The server doesn’t have this yet/");
    expect(app.shows("Task T-0900")).toBe(false);
    await app.press("About");
    await app.waitFor("id:project-knowledge >> text:/The server doesn’t have this yet/");
    await app.type("id:notes", "Mind the till");
    await app.press("id:notes-save");
    await app.waitFor("id:notes-error");
    expect(app.value("id:notes")).toBe("Mind the till");
  });

  test("projects that could not be read are not shown as none", async () => {
    let down = true;
    const app = await hub([], { [`GET ${URL}/api/channels`]: () => (down ? { status: 503, body: { error: "busy" } } : { body: { channels: [shop] } }) });
    await app.waitFor("id:nav-projects");
    await app.press("id:nav-projects");
    await app.waitFor("text:busy");
    expect(app.shows("text:/No projects yet/")).toBe(false);
    down = false;
    await app.press("Try again");
    await app.waitFor("id:project-shop");
  });

  test("notes saved while the primary is away say when they take effect", async () => {
    const app = await hub([shop], { [`GET ${URL}/api/status`]: { body: { ...status, hub: { online: false, seen: Date.now() - 60_000 } } }, [`POST ${URL}/api/channels`]: { body: { ok: true, slug: "shop" } } });
    await app.waitFor("id:side-project-shop");
    await app.press("id:side-project-shop");
    await app.press("About");
    await app.waitFor("id:notes");
    await app.type("id:notes", " more");
    await app.press("id:notes-save");
    await app.waitFor("text:/Saved. The primary is offline/");
  });
});

test("a saved edit stays on screen while the server still lists the old value, and gives way once that moves", async () => {
  const lists = [shop, shop, { ...shop, goal: "Goal from the server" }];
  let reads = 0, polls = 0;
  const app = await open("./App.tsx", {
    storage: { "hub.url": URL, "hub.token": "tok", "hub.notifyAsked": "1" }, width: 1280, height: 820, platform: "macos", clock: {},
    network: {
      [`GET ${URL}/api/feed*`]: { body: { events: [] } }, [`GET ${URL}/api/settings`]: { body: view }, [`GET ${URL}/api/channels/feed?*`]: { body: { events: [] } }, [`GET ${URL}/api/files/list?*`]: { body: { files: [] } }, [`GET ${URL}/api/tasks?*`]: { body: { tasks: [], total: 0 } },
      [`GET ${URL}/api/status`]: () => ({ body: { ...status, channels_revision: String(++polls) } }),
      [`GET ${URL}/api/channels`]: () => ({ body: { channels: [lists[Math.min(reads++, 2)]] } }), [`POST ${URL}/api/channels`]: { body: { ok: true, slug: "shop" } },
    } as never,
  });
  await app.clock!.runFor(500);
  await app.press("id:side-project-shop");
  await app.press("About");
  await app.press("id:edit-project");
  await app.clear("id:project-goal");
  await app.type("id:project-goal", "Sell more");
  await app.press("id:project-save");
  await app.waitFor("text:Sell more");
  while (reads < 2) await app.clock!.runFor(120_500);
  await app.clock!.runFor(500);
  expect(app.shows("text:Sell more")).toBe(true);
  while (reads < 3) await app.clock!.runFor(120_500);
  await app.clock!.runFor(500);
  await app.waitFor("text:Goal from the server");
});

describe("a project's tasks", () => {
  test("open work on top, the blocked first; finished work a page at a time", async () => {
    const all = [task("T-0304", "blocked"), ...Array.from({ length: 39 }, (_, i) => task(`T-02${String(40 - i).padStart(2, "0")}`, "done"))];
    const asked: string[] = [];
    const app = await hub([shop], { [`GET ${URL}/api/tasks?*`]: (r: Req) => {
      asked.push(r.url.split("?")[1]);
      const n = (k: string) => Number(r.url.match(new RegExp(`${k}=(\\d+)`))![1]);
      return { body: { tasks: all.slice(n("offset"), n("offset") + n("limit")), total: all.length } };
    } });
    await app.waitFor("id:side-project-shop");
    await app.press("id:side-project-shop");
    await app.press("Tasks");
    await app.waitFor("id:project-past");
    expect(app.texts().filter((t) => /^T-/.test(t)).slice(0, 4)).toEqual(["T-0304", "T-0301", "T-0303", "T-0240"]);
    expect(app.count("id:project-past >> id:task-row")).toBe(29); // the blocked one is on top already
    await app.press("text:/Load more \\(10 left\\)/");
    await app.waitUntil(() => app.count("id:project-tasks-more") === 0);
    expect(app.count("id:project-past >> id:task-row")).toBe(39);
    expect(asked).toEqual(["channel=shop&limit=30&offset=0", "channel=shop&limit=30&offset=30"]);
  });

  test("a failed read is said, beside the open work, and can be tried again", async () => {
    let down = true;
    const app = await hub([shop], { [`GET ${URL}/api/tasks?*`]: () => (down ? { status: 500, body: { error: "busy" } } : { body: { tasks: [task("T-0240", "done")], total: 1 } }) });
    await app.waitFor("id:side-project-shop");
    await app.press("id:side-project-shop");
    await app.press("Tasks");
    await app.waitFor("text:/Couldn’t load the tasks: busy/");
    expect(app.shows("id:project-open")).toBe(true);
    down = false;
    await app.press("Try again");
    await app.waitFor("id:project-past");
    expect(app.shows("id:project-tasks-error")).toBe(false);
  });

  test("a task given in the project shows by itself, first as running and then in the history", async () => {
    const app = await demo({ clock: {} });
    await app.waitFor("id:side-project-website");
    await app.press("id:side-project-website");
    await app.type("id:composer", "检查死链");
    await app.press("id:send");
    await app.press("任务");
    await app.waitFor("id:project-open >> text:检查死链", { timeout: 9000 });
    await app.waitFor("id:project-past >> text:检查死链", { timeout: 15000 });
    await app.press("id:project-past >> text:检查死链");
    await app.waitFor("id:page-task");
  });
});

describe("a project's page", () => {
  for (const [platform, width] of [["ios", 1180], ["android", 1180], ["ios", 390], ["macos", 1280]] as const) test(`its tasks and settings can be reached: ${platform}, ${width} wide`, async () => {
    const app = await demo({ platform, width });
    await app.waitFor("id:workbench");
    if (width < 700) await app.press("菜单");
    await app.waitFor("id:side-project-website");
    await app.press("id:side-project-website");
    await app.waitUntil(() => !app.shows("id:drawer")); // a phone's drawer slides away over the page
    expect(app.count("资料")).toBe(1);
    await app.press("资料");
    await app.waitFor("id:project-notes");
  });

  test("shows only its own files, skills and automations, and keeps the runners picked for it", async () => {
    const app = await demo();
    await app.waitFor("id:side-project-website");
    await app.press("id:side-project-website");
    await app.press("资料");
    await app.waitFor("image-budget");
    expect(app.shows("id:project-knowledge >> text:website")).toBe(true);
    expect(app.shows("id:write-knowledge")).toBe(false); // its main file is there
    expect(app.shows("id:project-automations >> text:检查网站死链")).toBe(true);
    expect(app.shows("id:project-automations >> text:依赖检查")).toBe(false);
    await app.press("id:runners-website");
    await app.press("id:runners-website-codex,claude");
    await app.press("动态");
    await app.press("资料");
    await app.waitFor("Codex → Claude");
    await app.press("image-budget");
    await app.waitFor("id:page-skill");
  });

  test("an edit goes on while pushed changes come in, and shows once saved", async () => {
    const app = await demo({ clock: {} });
    await app.waitFor("id:side-project-website");
    await app.press("id:side-project-website");
    await app.type("id:composer", "检查死链");
    await app.press("id:send");
    await app.press("资料");
    await app.press("id:edit-project");
    await app.type("id:project-name", "二期");
    await app.clock!.runFor(20000); // the task starts, runs and ends meanwhile
    expect(app.value("id:project-name")).toBe("网站改版二期");
    expect(app.value("id:project-repos")).toBe("acme/website");
    await app.press("id:project-save");
    await app.waitFor("id:project-head >> text:网站改版二期");
    expect(app.shows("id:project-form")).toBe(false);
  });

  test("notes being written outlast a change of tab, and a failed save keeps them", async () => {
    const posts: unknown[] = [];
    const app = await hub([shop], { [`POST ${URL}/api/channels`]: (r: Req) => { posts.push(JSON.parse(r.body!)); return posts.length === 1 ? { status: 503, body: {} } : { body: { ok: true, slug: "shop" } }; } });
    await app.waitFor("id:side-project-shop");
    await app.press("id:side-project-shop");
    await app.press("About");
    await app.waitFor("id:notes");
    await app.type("id:notes", " and new");
    await app.press("Activity");
    await app.press("About");
    expect(app.value("id:notes")).toBe("Old notes and new");
    await app.press("id:notes-save");
    await app.waitFor("id:notes-error");
    expect(app.value("id:notes")).toBe("Old notes and new");
    await app.press("id:notes-save");
    await app.waitFor("text:/Saved/");
    expect(app.shows("id:notes-save")).toBe(false);
    expect(posts).toEqual([{ slug: "shop", notes: "Old notes and new" }, { slug: "shop", notes: "Old notes and new" }]);
  });

  test("archiving asks first; restoring does not", async () => {
    const posts: unknown[] = [];
    const app = await hub([shop], { [`POST ${URL}/api/channels`]: (r: Req) => { posts.push(JSON.parse(r.body!)); return { body: { ok: true, slug: "shop" } }; } });
    await app.waitFor("id:side-project-shop");
    await app.press("id:side-project-shop");
    await app.press("About");
    app.onDialog(() => "Cancel");
    await app.press("id:archive-project");
    expect(posts).toEqual([]);
    app.onDialog(() => "Archive");
    await app.press("id:archive-project");
    await app.waitFor("id:restore-project");
    await app.press("id:restore-project");
    await app.waitFor("id:archive-project");
    expect(posts).toEqual([{ slug: "shop", archived: true }, { slug: "shop", archived: false }]);
  });

  test("a file written on the page it opens is listed on the way back", async () => {
    let reads = 0;
    const app = await hub([shop], { [`GET ${URL}/api/files/list?*`]: () => ({ body: { files: [{ path: "knowledge/shopping.md", updated: ago(5) }, ...(reads++ ? [{ path: "knowledge/shop.md", updated: ago(0) }] : [])] } }) });
    await app.waitFor("id:side-project-shop");
    await app.press("id:side-project-shop");
    await app.press("About");
    await app.waitFor("id:write-knowledge");
    expect(app.shows("shopping")).toBe(false); // another project's
    await app.press("id:write-knowledge");
    await app.waitFor("id:page-doc");
    await app.press("id:page-doc >> id:back");
    await app.waitFor("id:project-knowledge >> text:shop");
    expect(app.shows("id:write-knowledge")).toBe(false);
  });
});
