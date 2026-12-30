import { describe, expect, open, test } from "nsh/test";
import { go as visit, here, hub as network, STORAGE, ts, URL } from "./testing";

const desk = { storage: STORAGE, width: 1280, height: 820, platform: "macos" as const };
const phone = { ...desk, width: 390, height: 844, platform: "ios" as const };

const demo = (more: object = {}) => open("./App.tsx", { storage: { "hub.url": "http://demo", "hub.token": "demo", "hub.notifyAsked": "1", "hub.lang": "zh" }, width: 1280, height: 820, platform: "macos", ...more });

// a server of our own, for what the demo never does: fail, wait for the owner, hold more than a page of tasks

const NOW = Date.now(); // one moment for all: two of the same age a millisecond apart would swap places
const ago = (min: number) => new Date(NOW - min * 60000).toISOString();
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
  ...desk,
  network: {
    [`GET ${URL}/api/feed`]: { body: { events: [] } }, [`GET ${URL}/api/feed?*`]: { body: { events: [] } }, [`GET ${URL}/api/status`]: { body: status }, [`GET ${URL}/api/settings`]: { body: view },
    [`GET ${URL}/api/channels`]: { body: { channels: projects } }, [`GET ${URL}/api/channels/feed?*`]: { body: { events: [] } }, [`GET ${URL}/api/files/list?*`]: { body: { files: [] } },
    [`GET ${URL}/api/tasks?*`]: { body: { tasks: [], total: 0 } }, ...more,
  } as never,
});
const shop = project("shop", { name: "Shop", refs: ["T-0301", "T-0303", "T-0304", "D-0009"], notes: "Old notes" });

describe("projects", () => {
  test("a phone shows the current step and only the last result's comparison, which opens that task", async () => {
    const app = await demo({ platform: "ios", width: 390, height: 844 });
    await visit(app, "projects");
    await app.waitFor("id:last-website >> text:14.2 MB");
    expect(app.shows("id:last-website >> text:3.1 MB")).toBe(true);
    expect(app.shows("id:projects-active >> text:/posts.launch.md/")).toBe(true);
    expect(app.count("id:counts-website >> text:1")).toBe(3);
    await app.press("id:last-website >> text:压缩网站图片");
    await app.waitFor("id:page-task");
  });

  test("an empty project on a phone keeps tasks, conversation and composer together", async () => {
    const posts: { text: string; channel?: string }[] = [];
    const app = await open("./App.tsx", { ...phone, clock: {}, network: {
      ...network(posts), [`GET ${URL}/api/channels`]: { body: { channels: [project("empty")] } },
      [`GET ${URL}/api/channels/feed?*`]: { body: { events: [] } },
    } });
    await visit(app, "projects");
    await app.waitFor("id:project-empty");
    await app.press("id:project-empty");
    await app.waitFor("id:conversation-empty");
    expect(app.shows("id:project-tasks >> text:/No tasks yet/")).toBe(true);
    await app.type("id:composer", "Check links");
    await app.press("id:send");
    await app.clock!.runFor(6500);
    expect(posts.length).toBe(1);
    expect(posts[0]).toMatchObject({ text: "Check links", channel: "empty" });
  });

  test("reading tasks on a phone leaves messages below the screen unread", async () => {
    const events = Array.from({ length: 30 }, (_, i) => ({ id: `shop-${i}`, ts: ts(i), from: "noob@studio", kind: "notice", channel: "shop", text: `Update ${i}` }));
    const app = await open("./App.tsx", { ...phone, clock: {}, network: {
      ...network([], events), [`GET ${URL}/api/channels`]: { body: { channels: [shop] } }, [`GET ${URL}/api/status`]: { body: status },
      [`GET ${URL}/api/channels/feed?*`]: { body: { events } },
    } });
    const lastRead = () => app.storage()[`hub.read:${URL}`]?.includes("shop-29") ?? false;
    await visit(app, "projects");
    await app.waitFor("id:project-shop");
    await app.press("id:project-shop");
    await app.waitFor("id:project-open");
    await app.clock!.runFor(1000);
    expect(lastRead()).toBe(false);
    expect(app.shows("id:to-end")).toBe(false);
    await app.scroll("id:timeline", 20000);
    await app.waitFor("text:Update 29");
    await app.waitUntil(() => app.count("text:Shop") === 2); // the bar now carries the scrolled title
    await app.clock!.runFor(1000);
    expect(lastRead()).toBe(true);
    // the end has the way back up
    await app.press("id:to-top");
    await app.clock!.runFor(1000);
    await app.waitFor("id:project-open");
    await app.waitUntil(() => app.count("text:Shop") === 1 && !app.shows("id:to-top"));
  });

  test("a phone shows every unread message of a project, however many, under the line where they start", async () => {
    const events = Array.from({ length: 60 }, (_, i) => ({ id: `shop-${i}-`, ts: ts(i - 5), from: "noob@studio", kind: "notice", channel: "shop", text: `Update ${i}.` }));
    const app = await open("./App.tsx", { ...phone, storage: { ...STORAGE, "hub.lastSeen": ts(9.5) }, clock: {}, network: {
      ...network([], events), [`GET ${URL}/api/channels`]: { body: { channels: [shop] } }, [`GET ${URL}/api/status`]: { body: status },
      [`GET ${URL}/api/channels/feed?*`]: (r: Req) => ({ body: { events: events.slice(-Number(r.url.match(/limit=(\d+)/)![1])), more: true } }),
    } });
    await visit(app, "projects");
    await app.waitFor("id:project-shop");
    await app.press("id:project-shop");
    await app.waitFor("id:project-open");
    await app.clock!.runFor(1000);
    for (let i = 0; i < 20 && !app.shows("text:Update 15."); i++) { await app.scroll("id:timeline", 200); await app.clock!.runFor(400); }
    expect([app.shows("id:unread"), app.shows("text:Update 14.")]).toEqual([true, false]); // the 45 unread, and none before them
    await app.scroll("id:timeline", 20000);
    await app.clock!.runFor(1000);
    await app.waitUntil(() => ["shop-15-", "shop-59-"].every((id) => app.storage()[`hub.read:${URL}`]?.includes(id)));
  });

  test("the directory lists active projects by activity, with calendar days, and counts nothing the server listed only in part", async () => {
    const app = await open("./App.tsx", { ...desk, clock: { time: new Date(2026, 11, 31, 12) }, network: {
      ...network([]), [`GET ${URL}/api/status`]: { body: status }, [`GET ${URL}/api/channels/feed?*`]: { body: { events: [] } },
      [`GET ${URL}/api/channels`]: { body: { channels: [
        project("old", { last_activity: ago(80), due: "2026-12-30" }), project("other", { last_activity: ago(65), due: "2026-12-31" }),
        { ...shop, due: "2027-01-01", count: 12, items: [task("T-0240", "done", { kind: "task" })] },
      ] } },
    } });
    await visit(app, "projects");
    await app.waitFor("id:project-shop");
    expect(app.layout("id:project-shop")!.y).toBeLessThan(app.layout("id:project-other")!.y);
    expect(app.shows("id:project-other >> text:/Due today/")).toBe(true);
    expect(app.shows("id:project-old >> text:/1 day overdue/")).toBe(true);
    await app.press("id:project-shop");
    await app.waitFor("id:channel-page >> text:1 waiting for you"); // what waits comes before the days left
    expect(app.shows("id:due-week")).toBe(true);
    expect(app.shows("id:channel-page >> text:1 day left, 1 running, 1 in line")).toBe(true); // one done of twelve that are not all here
    expect(app.shows("id:channel-page >> text:Task T-0301")).toBe(true);
    expect(app.shows("id:channel-page >> text:Task T-0302")).toBe(false);
  });

  test("a real due date can be set and cleared without writing back another field", async () => {
    const posts: unknown[] = [];
    const app = await hub([shop], { [`POST ${URL}/api/channels`]: (r: Req) => { posts.push(JSON.parse(r.body!)); return { body: { slug: "shop" } }; } });
    await app.waitFor("id:side-project-shop");
    await app.press("id:side-project-shop");
    await app.press("About");
    await app.press("id:edit-project");
    await app.type("id:project-due", "2026-02-29");
    await app.press("id:project-save");
    await app.waitFor("id:project-form-error");
    expect(posts).toEqual([]);
    await app.clear("id:project-due");
    await app.type("id:project-due", "2028-02-29");
    await app.press("id:project-save");
    await app.waitFor("id:project-running >> text:2028-02-29");
    await app.press("id:edit-project");
    expect(app.value("id:project-due")).toBe("2028-02-29");
    await app.clear("id:project-due");
    await app.press("id:project-save");
    await app.waitUntil(() => !app.shows("id:project-form"));
    expect(app.shows("id:project-running >> text:2028-02-29")).toBe(false);
    expect(posts).toEqual([{ slug: "shop", due: "2028-02-29" }, { slug: "shop", due: "" }]);
  });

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
    await app.waitFor("id:project-shop >> text:1 waiting for you");
    expect(app.shows("id:project-shop >> text:1 running")).toBe(true);
    expect(app.shows("id:project-old")).toBe(false);
    await app.type("id:project-search", "SHOP");
    expect(app.shows("id:project-p1")).toBe(false);
    expect(app.shows("id:project-shop")).toBe(true);
    await app.press("id:project-old"); // a match is not hidden in the fold
    await app.waitFor("id:restore-project");
  });

  const PR = "https://github.com/acme/gateway/pull/1230";
  const GOAL = "The gateway with its limits, alerts and logs, the two hosts it runs on, and every change that reaches customers during the busy season";
  const busy = {
    ...status, active: [task("T-9010", "active", { channels: ["gateway"], title: "Gateway: replay last night's requests", started: ago(12) }), task("T-9011", "active", { channels: ["gateway"], title: "Gateway: compare the two logs", started: ago(9) })],
    recent: [task("T-9001", "blocked", { channels: ["gateway"], title: "Gateway: fix the timeout of large uploads" }), ...Array.from({ length: 8 }, (_, i) => task(`T-902${i}`, "waiting", { channels: ["gateway"], title: `Gateway: watch the error rate of release ${i}`, summary: `**Fine** so far, ${PR}#issuecomment-1234567 has the numbers` })),
      task("T-9030", "done", { channels: ["ops"], title: "Morning round" })],
    decisions: [{ id: "D-9004", kind: "decision", question: `${PR} needs you to merge`, held: true, task: "T-9001" }],
  };
  const gateway = project("gateway", { name: "Gateway", goal: GOAL, count: 1744, refs: ["T-9001", "D-9004"], items: [task("T-0800", "done", { kind: "task", title: "Gateway: an old one" })] });
  const many = { [`GET ${URL}/api/status`]: { body: busy }, [`GET ${URL}/api/channels`]: { body: { channels: [gateway, project("ops", { name: "Rounds", count: 4402 }), ...Array.from({ length: 6 }, (_, i) => project(`p${i}`, { last_activity: ago(100 + i) }))] } } };

  test("many projects are rows on a phone: what waits in red words, what runs, what was done last, and no zeros", async () => {
    const app = await open("./App.tsx", { ...phone, network: { ...network([]), ...many, [`GET ${URL}/api/channels/feed?*`]: { body: { events: [] } } } });
    await visit(app, "projects");
    await app.waitFor("id:project-gateway >> text:1 waiting for you");
    expect(app.shows("id:project-gateway >> text:replay last night's requests, compare the two logs")).toBe(true);
    expect(app.shows("id:project-gateway >> text:8 in line")).toBe(true);
    expect(app.shows("id:project-ops >> text:Last done: Morning round")).toBe(true);
    expect(app.count("id:project-ops >> text:/\\b0\\b/")).toBe(0);
    expect(app.shows("id:counts-ops")).toBe(false);
    const last = app.layout("id:project-p5")!; // all eight at once
    expect(last.y + last.height).toBeLessThan(844);
  });

  test("a busy project on a phone starts with what waits, then five of its open tasks, without its own name or an address in each", async () => {
    const app = await open("./App.tsx", { ...phone, network: { ...network([]), ...many, [`GET ${URL}/api/channels/feed?*`]: { body: { events: [] } } } });
    await visit(app, "projects");
    await app.waitFor("id:project-gateway");
    await app.press("id:project-gateway");
    await app.waitFor("id:project-waits >> text:gateway#1230 needs you to merge");
    expect(app.count("id:project-open >> id:task-row")).toBe(5);
    expect(app.shows("id:project-open >> text:fix the timeout of large uploads")).toBe(true);
    await app.scroll("id:timeline", 300);
    await app.press("id:project-open-all >> text:Show all 11");
    await app.waitFor("id:project-open >> text:watch the error rate of release 7");
    expect(app.shows("id:project-open >> text:/Fine so far, gateway#1230 has the numbers/")).toBe(true);
    expect(app.shows("id:project-tasks >> text:/https:/")).toBe(false);
    await app.scroll("id:timeline", -2000);
    await app.press("id:waits-D-9004");
    await app.waitFor("id:page-card");
  });

  test("in a window the headline is the project's state, and a long goal stands under it in small words", async () => {
    const app = await hub([], { ...many, [`GET ${URL}/api/channels`]: { body: { channels: [gateway, project("ops", { name: "Rounds", goal: GOAL, count: 4402 })] } } });
    await app.waitFor("id:side-project-ops");
    await app.press("id:side-project-ops");
    await app.waitFor("id:channel-page >> text:Nothing under way");
    expect(app.layout(`id:channel-page >> text:${GOAL}`)!.height).toBeLessThan(50); // two lines of plain text
    await app.press("id:side-project-gateway");
    await app.press("id:channel-page >> id:project-waits"); // "1 waiting for you" leads to the card
    await app.waitFor("id:page-card");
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
    await app.waitFor("id:project-history-unavailable");
    expect(app.shows("id:project-tasks-error")).toBe(false);
    expect(app.shows("Task T-0900")).toBe(false);
    await app.press("About");
    await app.waitFor("id:notes");
    expect(app.shows("id:write-knowledge")).toBe(false);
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
    ...desk, clock: {},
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
  test("a project's history does not pass off every task as its own", async () => {
    const tasks = [task("T-0801", "done"), task("T-0802", "done", { channels: ["other"], title: "Fix the login page" })];
    const app = await hub([shop], { [`GET ${URL}/api/tasks?*`]: { body: { tasks, total: 2 } } });
    await app.waitFor("id:side-project-shop");
    await app.press("id:side-project-shop");
    await app.press("Tasks");
    await app.waitFor("id:project-history-unavailable");
    expect(app.shows("id:project-tasks >> text:Fix the login page")).toBe(false);
    expect(app.shows("id:project-past >> text:Task T-0240")).toBe(true);
  });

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
    expect(app.texts().slice(app.texts().lastIndexOf("Open")).filter((t) => /^Task T-/.test(t)).map((t) => t.slice(5)).slice(0, 4)).toEqual(["T-0304", "T-0301", "T-0303", "T-0240"]);
    expect(app.count("id:project-past >> id:task-row")).toBe(29); // the blocked one is on top already
    await app.press("text:/Load more \\(10 left\\)/");
    await app.waitUntil(() => app.count("id:project-tasks-more") === 0);
    expect(app.count("id:project-past >> id:task-row")).toBe(39);
    expect(asked).toEqual(["channel=shop&limit=30&offset=0", "channel=shop&limit=30&offset=30"]);
  });

  test("work that waits for approval is among the open, and the keys send nothing that is out of sight", async () => {
    const app = await hub([shop], { [`GET ${URL}/api/tasks?*`]: { body: { tasks: [task("T-0305", "proposed"), task("T-0240", "done")], total: 2 } } });
    await app.waitFor("id:side-project-shop");
    await app.press("id:side-project-shop");
    await app.type("id:composer", "half a thought");
    await app.press("Tasks");
    await app.waitFor("id:project-open >> text:Waiting for your approval");
    expect(app.texts().slice(app.texts().lastIndexOf("Open")).filter((t) => /^Task T-/.test(t)).map((t) => t.slice(5)).slice(0, 3)).toEqual(["T-0304", "T-0305", "T-0301"]);
    expect(app.count("id:project-past >> id:task-row")).toBe(1);
    await app.keyboard.press("mod+enter");
    await app.press("Activity");
    expect(app.value("id:composer")).toBe("half a thought");
  });

  test("a cancelled task in the history says so, on a phone too, where the project's own items name its folder", async () => {
    const app = await open("./App.tsx", { ...phone, network: { ...network([]), [`GET ${URL}/api/status`]: { body: { ...status, active: [], recent: [] } }, [`GET ${URL}/api/channels/feed?*`]: { body: { events: [] } },
      [`GET ${URL}/api/channels`]: { body: { channels: [{ ...shop, count: 1, items: [task("T-0401", "rejected", { kind: "task" })] }] } } } });
    await visit(app, "projects");
    await app.waitFor("id:project-shop");
    await app.press("id:project-shop");
    await app.waitFor("id:project-past >> text:/Cancelled/");
  });

  test("a failed read is said, beside the open work, and can be tried again", async () => {
    let down = true;
    const app = await hub([shop], { [`GET ${URL}/api/tasks?*`]: () => (down ? { status: 500, body: { error: "busy" } } : { body: { tasks: [task("T-0240", "done")], total: 1 } }) });
    await app.waitFor("id:side-project-shop");
    await app.press("id:side-project-shop");
    await app.press("Tasks");
    await app.waitFor("id:project-tasks-error >> text:/busy/");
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
    await app.waitFor("id:project-result >> text:3.1 MB");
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
    await visit(app, "projects");
    await app.waitFor("id:project-website");
    await app.press("id:project-website");
    if (width >= 700) await app.press("任务");
    await app.waitFor("id:project-open");
    expect(app.shows("id:project-open >> text:起草发布博客")).toBe(true);
    if (width < 700) expect(app.shows("id:composer")).toBe(true);
    await app.press("资料");
    await app.waitFor("id:project-notes");
  });

  test("shows only its own files, skills and automations, and keeps the runners picked for it", async () => {
    const app = await demo();
    await app.waitFor("id:side-project-website");
    await app.press("id:side-project-website");
    await app.press("资料");
    await app.waitFor("image-budget");
    expect(app.shows("id:project-knowledge >> text:网站")).toBe(true);
    expect(app.shows("id:write-knowledge")).toBe(false); // its main file is there
    expect(app.shows("id:project-automations >> text:检查网站死链")).toBe(true);
    expect(app.shows("id:project-automations >> text:依赖检查")).toBe(false);
    await app.press("id:runners-website");
    await app.press("id:runners-website-codex-up");
    await app.press("id:runners-website-codex-pick");
    await app.press("id:runners-website-codex-pick-codex:gpt-6.3-astra");
    await app.press("id:runners-website-save");
    await app.press("动态");
    await app.press("资料");
    await app.waitFor("id:runners-website >> text:GPT-6.3 Astra +1");
    await app.press("id:runners-website");
    await app.waitFor("id:runners-website-codex-pick >> text:GPT-6.3 Astra");
    expect(app.layout("id:runners-website-codex-pick")!.y).toBeLessThan(app.layout("id:runners-website-claude-pick")!.y);
    await app.press("id:runners-website-panel-close");
    await app.press("image-budget");
    await app.waitFor("id:page-skill");
  });

  test("on a phone its notes read as text, and of many knowledge files its own and the latest stand first", async () => {
    const files = Array.from({ length: 24 }, (_, i) => ({ path: `knowledge/shop/day-${i}.md`, title: `Archive of day ${i}`, updated: ago(1440 * (30 - i)) }));
    const app = await open("./App.tsx", { ...phone, network: { ...network([]), [`GET ${URL}/api/status`]: { body: status }, [`GET ${URL}/api/settings`]: { body: view }, [`GET ${URL}/api/channels/feed?*`]: { body: { events: [] } },
      [`GET ${URL}/api/channels`]: { body: { channels: [{ ...shop, notes: "- Run `npm test` first\n- Read `docs/release.md`" }] } }, [`GET ${URL}/api/files/list?*`]: { body: { files: [...files, { path: "knowledge/shop.md", title: "Shop", updated: ago(90000) }] } } } });
    await visit(app, "projects");
    await app.waitFor("id:project-shop");
    await app.press("id:project-shop");
    await app.press("id:project-details");
    await app.waitFor("id:project-knowledge >> text:Archive of day 23");
    expect(app.shows("id:project-notes >> text:/^- /")).toBe(false);
    expect(app.shows("id:project-head >> text:Goal of shop")).toBe(true);
    expect(app.shows("id:project-knowledge >> text:Shop")).toBe(true);
    expect(app.shows("id:project-knowledge >> text:Archive of day 21")).toBe(false);
    await app.press("id:all-knowledge >> text:All 25 knowledge files");
    await app.waitFor("id:project-knowledge >> text:Archive of day 0");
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

  test("a save keeps what was changed elsewhere while the form was open: repositories are joined, a new goal is shown first", async () => {
    const posts: unknown[] = [];
    let now = { ...shop, repos: ["acme/a", "acme/old"] }, revision = 0;
    const app = await open("./App.tsx", { ...desk, clock: {}, network: {
      ...network([]), [`GET ${URL}/api/settings`]: { body: view }, [`GET ${URL}/api/channels/feed?*`]: { body: { events: [] } }, [`GET ${URL}/api/files/list?*`]: { body: { files: [] } }, [`GET ${URL}/api/tasks?*`]: { body: { tasks: [], total: 0 } },
      [`GET ${URL}/api/status`]: () => ({ body: { ...status, channels_revision: String(revision) } }), [`GET ${URL}/api/channels`]: () => ({ body: { channels: [now] } }),
      [`POST ${URL}/api/channels`]: (r: Req) => { posts.push(JSON.parse(r.body!)); return { body: { ok: true, slug: "shop" } }; },
    } });
    await app.waitFor("id:side-project-shop");
    await app.press("id:side-project-shop");
    await app.press("About");
    await app.press("id:edit-project");
    now = { ...now, repos: ["acme/a", "acme/old", "acme/elsewhere"], goal: "Sell abroad" };
    revision++;
    await app.clock!.runFor(130_000);
    await app.waitFor("id:project-repositories >> text:acme/elsewhere");
    await app.clear("id:project-repos");
    await app.type("id:project-repos", "acme/a\nacme/mine");
    await app.clear("id:project-goal");
    await app.type("id:project-goal", "Sell more");
    await app.press("id:project-save");
    await app.waitFor("id:project-form-error >> text:/Sell abroad/");
    expect(posts).toEqual([]);
    await app.press("id:project-save");
    await app.waitUntil(() => !app.shows("id:project-form"));
    expect(posts).toEqual([{ slug: "shop", goal: "Sell more", repos: ["acme/a", "acme/elsewhere", "acme/mine"] }]);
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

  test("both archiving and restoring ask first and send only after confirmation", async () => {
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
    app.onDialog(() => "Cancel");
    await app.press("id:restore-project");
    expect(posts).toEqual([{ slug: "shop", archived: true }]);
    app.onDialog(() => "Restore");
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

describe("a project's conversation", () => {
  const blog = project("blog", { name: "Blog", refs: ["T-0400", "D-0010"], last_activity: ago(90) });
  const card = (ref: string, text: string, min: number) => ({ id: `card-${ref}`, ts: ago(min), from: "Noob@studio", kind: "decision", ref, text, options: ["A: yes", "B: no"] });
  const cards = [card("D-0009", "Refund now?", 20), card("D-0010", "Delete the old posts?", 10)];
  const result = { id: "r1", ts: ago(30), from: "Noob@studio", kind: "notice", ref: "T-O1234", text: "Shop result" };
  type Post = { text: string; reply_to?: string; channel?: string };
  const talk = async (more: Record<string, unknown> = {}, how: object = {}) => {
    const posts: Post[] = [], both = [{ ...shop, refs: [...shop.refs, "T-O1234"] }, blog], events = [result, ...cards];
    const app = await open("./App.tsx", { ...desk, clock: {}, network: {
      [`GET ${URL}/api/feed`]: { body: { events } }, [`GET ${URL}/api/feed?*`]: { body: { events: [] } }, [`GET ${URL}/api/status`]: { body: status }, [`GET ${URL}/api/settings`]: { body: view },
      [`GET ${URL}/api/channels`]: { body: { channels: both } }, [`GET ${URL}/api/channels/feed?*`]: { body: { events: [] } }, [`GET ${URL}/api/files/list?*`]: { body: { files: [] } }, [`GET ${URL}/api/tasks?*`]: { body: { tasks: [], total: 0 } },
      [`POST ${URL}/api/messages`]: (r: Req) => { const m = JSON.parse(r.body!); posts.push({ text: m.text, reply_to: m.reply_to, channel: m.channel }); return { body: { id: `o${posts.length}`, ts: new Date().toISOString(), from: "owner", kind: "owner", text: m.text, ref: m.reply_to, client_id: m.client_id, channel: m.channel } }; },
      ...more,
    } as never, ...how });
    await app.clock!.runFor(500);
    await app.waitFor("id:side-project-shop");
    return { app, posts, go: async (slug: string) => { await app.press(`id:side-project-${slug}`); await app.clock!.runFor(500); }, sent: () => app.clock!.runFor(6000) };
  };

  test("a bare choice answers the card shown there, never one of another project", async () => {
    const { app, posts, go, sent } = await talk();
    await go("shop");
    await app.waitFor("text:/Refund now/");
    await app.type("id:composer", "A");
    await app.press("id:send");
    await sent();
    expect(posts).toEqual([{ text: "A", reply_to: "D-0009", channel: "shop" }]);
    await app.type("id:composer", "B"); // the only card here is answered, the other project's is not meant
    await app.press("id:send");
    await sent();
    expect(posts[1]).toEqual({ text: "B", reply_to: undefined, channel: "shop" });
  });

  test("a list there takes several numbers, all or none", async () => {
    for (const text of ["1, 2", "全部", "都不要", "1,3"]) {
      const list = { ...card("D-0009", "What next?", 20), kind: "menu", options: ["1. Fix the docs", "2. Write tests"] };
      const { app, posts, go, sent } = await talk({ [`GET ${URL}/api/feed`]: { body: { events: [list] } } });
      await go("shop");
      await app.waitFor("id:card-D-0009");
      await app.type("id:composer", text);
      await app.press("id:send");
      await sent();
      expect(posts).toEqual([{ text, reply_to: text === "1,3" ? undefined : "D-0009", channel: "shop" }]);
    }
  });

  test("R replies to the card shown there, and Escape takes that back", async () => {
    const { app, posts, go, sent } = await talk();
    await go("shop");
    await app.waitFor("text:/Refund now/");
    await app.keyboard.press("r");
    await app.waitFor("id:reply-chip");
    await app.keyboard.press("escape");
    await app.waitFor("id:reply-chip", { state: "gone" });
    await app.keyboard.press("alt+r");
    await app.waitFor("id:reply-chip");
    await app.press("About"); // Escape there is not about the reply
    await app.waitFor("id:notes");
    await app.keyboard.press("escape");
    await app.press("Activity");
    await app.waitFor("id:reply-chip");
    await app.type("id:composer", "先等一周");
    await app.press("id:send");
    await sent();
    expect(posts).toEqual([{ text: "先等一周", reply_to: "D-0009", channel: "shop" }]);
  });

  test("a number key answers the card shown there", async () => {
    const { app, posts, go, sent } = await talk();
    await go("shop");
    await app.waitFor("text:/Refund now/");
    await app.keyboard.press("2");
    await sent();
    expect(posts.map((p) => p.text)).toEqual(["D-0009 B"]);
  });

  test("an old card this device holds no answer of takes one only while the hub lists it as open", async () => {
    const long = [card("D-0009", "Refund now?", 9000), card("D-0500", "Close the shop?", 8000)]; // the second was answered in the main chat
    const known = { [`GET ${URL}/api/feed`]: { body: { events: [] } }, [`GET ${URL}/api/channels`]: { body: { channels: [{ ...shop, refs: [...shop.refs, "D-0500"] }, blog] } } };
    const { app, posts, go, sent } = await talk({ ...known, [`GET ${URL}/api/channels/feed?*`]: { body: { events: long.slice(1) } } });
    await go("shop");
    await app.waitFor("text:/Close the shop/");
    await app.keyboard.press("1");
    await app.type("id:composer", "A");
    await app.press("id:send");
    await sent();
    expect(posts).toEqual([{ text: "A", reply_to: undefined, channel: "shop" }]);
    const still = await talk({ ...known, [`GET ${URL}/api/channels/feed?*`]: { body: { events: long } } });
    await still.go("shop");
    await still.app.waitFor("text:/Refund now/");
    await still.app.keyboard.press("2");
    await still.sent();
    expect(still.posts.map((p) => p.text)).toEqual(["D-0009 B"]);
  });

  test("each project keeps its own words and reply; a recalled message returns to where it was said", async () => {
    const { app, posts, go, sent } = await talk();
    await go("shop");
    await app.waitFor("text:Shop result");
    await app.hover("text:Shop result");
    await app.press("label:Reply");
    await app.type("id:composer", "for the shop");
    await go("blog");
    expect(app.value("id:composer")).toBe("");
    expect(app.shows("id:reply-chip")).toBe(false);
    await app.type("id:composer", "for the blog");
    await app.press("id:send");
    await sent();
    expect(posts).toEqual([{ text: "for the blog", reply_to: undefined, channel: "blog" }]);
    await go("shop");
    expect(app.value("id:composer")).toBe("for the shop");
    await app.press("id:send");
    await go("blog");
    await app.keyboard.press("mod+z");
    await app.clock!.runFor(500);
    expect(app.value("id:composer")).toBe("for the shop");
    await app.press("id:send");
    await sent();
    expect(posts[1]).toEqual({ text: "for the shop", reply_to: "T-O1234", channel: "shop" });
  });

  test("an unread history is no empty one: it says so, and is read again on request", async () => {
    let answer: unknown = { status: 500, body: { error: "busy" } };
    const { app, go } = await talk({ [`GET ${URL}/api/feed`]: { body: { events: [] } }, [`GET ${URL}/api/channels/feed?*`]: () => answer });
    await go("shop");
    await app.waitFor("id:channel-failed");
    expect(app.shows("id:conversation-empty")).toBe(false);
    answer = { body: { events: [result], more: false } };
    await app.press("Try again");
    await app.waitFor("text:Shop result");
    expect(app.shows("id:channel-failed")).toBe(false);
  });

  test("a project a newer server knows and an older one does not is simply new", async () => {
    const { app, go } = await talk({ [`GET ${URL}/api/feed`]: { body: { events: [] } }, [`GET ${URL}/api/channels/feed?*`]: { status: 404, body: { error: "not found" } } });
    await go("shop");
    await app.waitFor("id:conversation-empty");
  });

  test("messages further back than the server's first page load on request", async () => {
    const old = Array.from({ length: 450 }, (_, i) => ({ id: `m${i}`, ts: ago(2000 - i), from: "owner", kind: "owner", text: `Message ${i}`, channel: "shop" })), asked: number[] = [];
    const { app, go } = await talk({ [`GET ${URL}/api/feed`]: { body: { events: [] } }, [`GET ${URL}/api/channels/feed?*`]: (r: Req) => {
      const n = Number(r.url.match(/limit=(\d+)/)![1]);
      asked.push(n);
      return { body: { events: old.slice(-n), more: old.length > n } };
    } });
    await go("shop");
    await app.waitFor("text:Message 449");
    await app.scroll("id:timeline", -200000);
    for (const n of [400, 600]) {
      await app.press("id:timeline-more");
      await app.clock!.runFor(500);
      expect(asked.at(-1)).toBe(n);
    }
    expect(app.shows("id:timeline-more")).toBe(false);
    await app.scroll("id:timeline", -200000).catch(() => {});
    await app.waitFor("text:Message 0");
  });

  test("under its tasks a phone shows the latest thirty messages of those read, and the rest on request", async () => {
    const old = Array.from({ length: 45 }, (_, i) => ({ id: `m${i}`, ts: ago(2000 - i), from: "noob@studio", kind: "notice", text: `Message ${i}.`, channel: "shop" }));
    const app = await open("./App.tsx", { ...phone, storage: { ...STORAGE, "hub.lastSeen": ago(1900) }, network: { ...network([], old.slice(-40)), [`GET ${URL}/api/status`]: { body: status }, [`GET ${URL}/api/channels`]: { body: { channels: [shop] } },
      [`GET ${URL}/api/channels/feed?*`]: (r: Req) => { const n = Number(r.url.match(/limit=(\d+)/)![1]); return { body: { events: old.slice(-n), more: old.length > n } }; } } });
    await visit(app, "projects");
    await app.waitFor("id:project-shop");
    await app.press("id:project-shop");
    await app.waitFor("id:timeline-more >> text:Load earlier messages"); // no number: the server has more than are here
    await app.scroll("id:timeline", 400);
    await app.waitFor("text:Message 15.");
    expect(app.shows("text:Message 14.")).toBe(false);
    await app.press("id:timeline-more");
    await app.waitFor("text:Message 0.");
    expect(app.shows("id:timeline-more")).toBe(false);
  });

  test("earlier messages are not counted as new, and stay while new ones come in", async () => {
    const said = Array.from({ length: 300 }, (_, i) => ({ id: `m${i}`, ts: ago(2000 - i), from: "Noob@studio", kind: "system", text: `Message ${i}.`, channel: "shop" }));
    let last = ago(60);
    const { app, go } = await talk({
      [`GET ${URL}/api/feed`]: { body: { events: [] } }, [`GET ${URL}/api/status`]: () => ({ body: { ...status, tasks: { ...status.tasks, done: said.length } } }), [`GET ${URL}/api/channels`]: () => ({ body: { channels: [{ ...shop, last_activity: last }, blog] } }),
      [`GET ${URL}/api/channels/feed?*`]: (r: Req) => { const n = Number(r.url.match(/limit=(\d+)/)![1]); return { body: { events: said.slice(-n), more: said.length > n } }; },
    });
    await go("shop");
    await app.waitFor("text:Message 299.");
    await app.scroll("id:timeline", -200000);
    await app.press("id:timeline-more");
    await app.clock!.runFor(500);
    await app.waitFor("label:Back to bottom");
    expect(app.shows("id:to-end >> text:/new/")).toBe(false);
    await app.scroll("id:timeline", -200000).catch(() => {}); // the list may keep the place, or be at the top already
    await app.waitFor("text:Message 0.");
    // a hundred more: the server's newest 400 no longer reach the first one
    for (let i = 300; i < 420; i++) said.push({ id: `m${i}`, ts: ago(2000 - i), from: "Noob@studio", kind: "system", text: `Message ${i}.`, channel: "shop" });
    last = ago(1);
    await app.clock!.runFor(120000);
    await app.waitFor("label:120 new messages");
    await app.waitFor("text:Message 0.");
  });

  test("the bar has room for a project's whole name when the window has", async () => {
    const name = "Website relaunch for wholesale customers", widths: number[] = [];
    for (const goal of ["", "Ship"]) {
      const said = Array.from({ length: 60 }, (_, i) => ({ id: `m${i}`, ts: ago(100 - i), from: "Noob@studio", kind: "system", text: `Message ${i}.`, channel: "shop" }));
      const { app, go } = await talk({ [`GET ${URL}/api/channels`]: { body: { channels: [{ ...shop, name, goal }] } }, [`GET ${URL}/api/channels/feed?*`]: { body: { events: said } } });
      await go("shop");
      await app.waitFor("id:channel-page >> id:page-title");
      widths.push(app.layout(`id:channel-page >> id:page-title`)!.width);
    }
    expect(widths[1]).toBe(widths[0]);
  });

  test("a half-typed command leaves the keys to the project's other tabs, and waits in the conversation", async () => {
    const { app, go } = await talk();
    await go("shop");
    await app.type("id:composer", "/");
    await app.waitFor("id:commands");
    await app.press("About");
    await app.waitFor("id:notes");
    expect(app.shows("id:commands")).toBe(false);
    await app.type("id:notes", " and new");
    const typed = app.value("id:notes");
    await app.keyboard.press("Escape");
    expect(app.value("id:notes")).toBe(typed);
    await app.press("Activity");
    await app.waitFor("id:commands");
    expect(app.value("id:composer")).toBe("/");
  });

  test("an update brings back what stands in each composer, and nothing that was sent or deleted", async () => {
    let kept: string | undefined;
    const run = (storage: object) => talk({}, { storage: { "hub.url": URL, "hub.token": "tok", "hub.notifyAsked": "1", ...storage }, modules: { "nsh/updater": {
      shellInfo: { version: "0.3.18", build: 18, nshVersion: "0.5.0", packages: true }, runningPackage: null, checkForPackage: () => ({ version: "0.3.19", build: 19 }), downloadPackage: () => {}, checkForUpdate: () => null,
      restartToPackage: () => { kept = app.storage()["hub.drafts"]; },
    } } });
    let { app, go, sent } = await run({});
    await go("shop");
    await app.type("id:composer", "ship it today");
    await go("blog");
    await app.type("id:composer", '{"a": 1}');
    await go("shop");
    await app.press("id:send");
    await sent();
    await app.waitFor("id:app-update");
    await app.press("id:app-update");
    await app.clock!.runFor(1000);
    expect(JSON.parse(kept!)).toEqual([["project:blog", '{"a": 1}']]);
    ({ app, go } = await run({ "hub.drafts": kept!, "hub.draft": '{"b": 2}' })); // the second as the version before left it
    await visit(app, "chat");
    expect(app.value("id:composer")).toBe('{"b": 2}');
    await go("shop");
    expect(app.value("id:composer")).toBe("");
    await go("blog");
    expect(app.value("id:composer")).toBe('{"a": 1}');
  });
});

describe("a project's dialog asks before what was typed is thrown away", () => {
  for (const [platform, width] of [["ios", 390], ["android", 390], ["macos", 1280], ["windows", 1280], ["linux", 1280], ["web", 1280]] as const) test(`${platform}: a press beside it, Esc and Cancel`, async () => {
    const app = await demo({ platform, width, height: 820 });
    await visit(app, "projects");
    await app.waitFor("id:new-project");
    const asked: string[] = [];
    let say = "继续编辑";
    app.onDialog((d) => { asked.push(String(d.title)); return say; });
    // the dimmed page around the dialog has no id: a press that misses the close button names what is there
    const beside = async () => { let id = ""; try { await app.press("id:project-form-close", { position: { x: width < 700 ? 25 : -50, y: -100 } }); } catch (e) { id = /reaches `(view:\d+)`/.exec(String(e))![1]; } await app.press(id, { position: { x: 20, y: 12 } }); };
    const leave = [beside, ...(width < 700 ? [] : [() => app.keyboard.press("escape")]), () => app.press("取消")];
    await app.press("id:new-project");
    await app.waitFor("id:project-name");
    await app.type("id:project-name", "Mobile app");
    for (const go of leave) {
      await go();
      await app.wait(300);
      expect(app.value("id:project-name")).toBe("Mobile app");
    }
    expect(asked).toEqual(leave.map(() => "放弃你写的内容？"));
    say = "放弃";
    for (const go of leave) { // it closes, and opens again empty
      await go();
      await app.waitUntil(() => !app.shows("id:project-name"));
      await app.press("id:new-project");
      await app.waitFor("id:project-name");
      expect(app.value("id:project-name")).toBe("");
      await app.type("id:project-name", "Again");
    }
  });
});

test("a project's dialog closes while its save hangs, and an answer that comes later does not open the project", async () => {
  const app = await hub([shop], { [`POST ${URL}/api/channels`]: { body: { ok: true, slug: "mobile" }, delay: 3000 } });
  await app.waitFor("id:side-project-shop");
  await app.press("id:nav-projects");
  await app.press("id:new-project");
  await app.type("id:project-name", "Mobile");
  await app.press("id:project-save");
  app.onDialog(() => "Discard");
  await app.press("Cancel");
  await app.waitUntil(() => !app.shows("id:project-name"));
  await app.wait(3200);
  expect(app.shows("id:new-project")).toBe(true);
  expect(app.shows("id:project-head")).toBe(false);
});

test("a runner or autonomy choice that was not saved says so", async () => {
  const app = await hub([shop], { [`PUT ${URL}/api/settings`]: { status: 500, body: { error: "disk full" } } });
  await app.waitFor("id:side-project-shop");
  await app.press("id:side-project-shop");
  await app.press("About");
  await app.waitFor("id:runners-shop");
  await app.press("id:runners-shop");
  await app.press("id:runners-shop-codex");
  await app.waitFor("id:project-running-error");
});

test("notes typed and taken back do not stand over what another device writes later", async () => {
  let notes = "Old notes", polls = 0;
  const app = await open("./App.tsx", {
    ...desk, clock: {},
    network: {
      [`GET ${URL}/api/feed*`]: { body: { events: [] } }, [`GET ${URL}/api/settings`]: { body: view }, [`GET ${URL}/api/channels/feed?*`]: { body: { events: [] } }, [`GET ${URL}/api/files/list?*`]: { body: { files: [] } },
      [`GET ${URL}/api/status`]: () => ({ body: { ...status, channels_revision: String(++polls) } }), [`GET ${URL}/api/channels`]: () => ({ body: { channels: [{ ...shop, notes }] } }),
    } as never,
  });
  await app.clock!.runFor(500);
  await app.press("id:side-project-shop");
  await app.press("About");
  await app.type("id:notes", "x");
  expect(app.shows("id:notes-save")).toBe(true);
  await app.clear("id:notes");
  await app.type("id:notes", "Old notes ");
  expect(app.shows("id:notes-save")).toBe(false);
  notes = "New notes";
  for (let i = 0; i < 5 && app.value("id:notes") !== "New notes"; i++) await app.clock!.runFor(120_500);
  expect(app.value("id:notes")).toBe("New notes");
  expect(app.shows("id:notes-save")).toBe(false);
  await app.type("id:notes", " here");
  notes = "Changed elsewhere";
  for (let i = 0; i < 5 && !app.shows("id:notes-conflict"); i++) await app.clock!.runFor(120_500);
  expect(app.shows("id:notes-conflict")).toBe(true);
  expect(app.value("id:notes")).toBe("New notes here");
  expect(app.enabled("id:notes-save")).toBe(false);
  app.onDialog(() => "Discard");
  await app.press("id:notes-discard");
  await app.waitUntil(() => app.value("id:notes") === notes);
});

test("the sidebar lists the projects busy most recently and every one with something unread; the rest are on their page", async () => {
  const room = (i: number, over: object = {}) => ({ slug: `p${i}`, name: `P${i}`, goal: `goal ${i}`, status: "active", created: ts(-900), last_activity: ts(-i * 10), stale: false, count: 0, refs: [], items: [], ...over });
  const chans = [...Array.from({ length: 7 }, (_, i) => room(i)), room(7, { stale: true }), room(8, { status: "archived", last_activity: ts(10) })];
  const news = { id: "n6", ts: ts(5), from: "lead@mac", kind: "notice", text: "P6 上线了", channel: "p6" };
  const app = await open("./App.tsx", {
    storage: STORAGE, width: 1200, height: 800, platform: "macos",
    network: { ...network([], [news]), [`GET ${URL}/api/channels`]: { body: { channels: chans } }, [`GET ${URL}/api/channels/feed?*`]: { body: { events: [] } } },
  });
  await app.waitFor("id:side-project-unread-p6");
  const listed = () => chans.map((c) => c.slug).filter((slug) => app.shows(`id:side-project-${slug}`));
  expect(listed()).toEqual(["p0", "p1", "p2", "p3", "p4", "p6"]);
  await app.press("id:nav-projects");
  await app.press("id:project-p7");
  await app.waitFor("id:channel-stale");
  expect(app.shows("id:channel-page >> text:goal 7")).toBe(true);
  expect(listed()).toEqual(["p0", "p1", "p2", "p3", "p4", "p6", "p7"]); // the open one is there too
});

test("a channel is its own room: messages sent there carry the channel, and its talk stays out of the main chat", async () => {
  const posts: { text: string; channel?: string }[] = [];
  const chans = [{ slug: "docs-i18n", name: "Docs i18n", goal: "文档多语言", status: "active", created: ts(-900), last_activity: ts(5), stale: false, count: 0, refs: [], items: [] }];
  const talk = [
    { id: "c1", ts: ts(3), from: "owner", kind: "owner", text: "日文翻译进度如何？", channel: "docs-i18n" },
    { id: "c2", ts: ts(4), from: "lead@primary", kind: "notice", text: "日文已完成 80%，剩下 API 文档", channel: "docs-i18n" },
  ];
  const app = await open("./App.tsx", {
    storage: STORAGE, width: 1200, height: 800, platform: "macos",
    clock: {}, network: { ...network(posts, talk), [`GET ${URL}/api/channels`]: { body: { channels: chans } }, [`GET ${URL}/api/channels/feed?*`]: { body: { events: talk } } },
  });
  await visit(app, "chat");
  await app.waitFor("id:composer");
  expect(app.shows("日文已完成 80%，剩下 API 文档")).toBe(false);
  await app.waitFor("id:side-project-docs-i18n");
  await app.press("id:side-project-docs-i18n");
  await app.waitFor("日文已完成 80%，剩下 API 文档");
  await app.type("id:composer", "韩文也一起补上");
  await app.press("id:send");
  await app.clock!.runFor(6500);
  await app.waitUntil(() => posts.length === 1);
  expect(posts[0]).toMatchObject({ text: "韩文也一起补上", channel: "docs-i18n" });
  await app.waitFor("韩文也一起补上");
  await visit(app, "chat");
  await app.waitFor("id:composer");
  expect(app.shows("韩文也一起补上")).toBe(false);
  expect(app.shows("日文已完成 80%，剩下 API 文档")).toBe(false);
});

test("an answer given in a project counts everywhere at once, not only in that project", async () => {
  const card = { id: "c1", ts: ts(7), from: "dev@linux-box", kind: "decision", ref: "D-0001", text: "要不要升级依赖？", options: ["A: 不升级", "B: 升级"], channel: "shop" };
  const chans = [{ slug: "shop", name: "Shop", goal: "", status: "active", created: ts(-900), last_activity: ts(7), stale: false, count: 1, refs: ["D-0001"], items: [] }];
  const app = await open("./App.tsx", {
    storage: STORAGE, width: 1200, height: 800, platform: "macos",
    network: { ...network([]), [`GET ${URL}/api/channels`]: { body: { channels: chans } }, [`GET ${URL}/api/channels/feed?*`]: { body: { events: [card] } } },
  });
  await app.waitFor("id:side-project-shop");
  await app.press("id:side-project-shop");
  await app.waitFor("id:opt-D-0001-B");
  await app.press("id:opt-D-0001-B");
  await visit(app, "today");
  // the answer can still be on its way: the sidebar and the overview agree that nothing waits
  await app.waitFor("id:today-summary");
  expect(app.shows("id:needs-you")).toBe(false);
  expect(app.shows("id:nav-today-count")).toBe(false);
});

test("a #N after a repository the channel never linked stays text, not the one named before it", async () => {
  const thread = [
    { id: "e10", ts: ts(10), from: "lead@linux-box", kind: "notice", text: "见 https://github.com/acme/core-api/pull/41" },
    { id: "e11", ts: ts(11), from: "lead@linux-box", kind: "notice", text: "core-api #41 只等评审。video-tool #2、#3 和 docs #12 都能合并。\ncore-api：#42 待审；\ndocs：#13 无检查记录。" },
  ];
  const events = thread.map((e) => ({ ...e, channel: "shop" }));
  const app = await hub([shop], { [`GET ${URL}/api/feed`]: { body: { events } }, [`GET ${URL}/api/channels/feed?*`]: { body: { events } } });
  await app.waitFor("id:side-project-shop");
  await app.press("id:side-project-shop");
  await app.waitFor("text:#42");
  for (const n of ["#2", "#3", "#12", "#13"]) expect(app.shows(`text:${n}`)).toBe(false);
  await app.press("text:core-api #41");
  await app.press("text:#42");
  expect(app.openedUrls()).toEqual(["https://github.com/acme/core-api/issues/41", "https://github.com/acme/core-api/issues/42"]);
});

test("projects share per-message read state with main chat, and Menu can mark all as read", async () => {
  const older = { id: "shared-old", ts: ts(59), from: "agent", kind: "notice", text: "Shared channel result", ref: "T-0700" };
  const c = { slug: "mail", name: "Mail", goal: "Mail quality", status: "active", created: ts(-900), last_activity: older.ts, stale: false, count: 1,
    items: [{ id: "T-0700", kind: "task", title: "Review mail", state: "done", updated: older.ts }] };
  const later: unknown[] = [];
  const app = await open("./App.tsx", { ...desk, platform: "linux", clock: {}, network: {
    ...network([]),
    [`GET ${URL}/api/feed?*`]: () => ({ body: { events: later.splice(0) } }),
    [`GET ${URL}/api/channels`]: { body: { channels: [c, { ...c, slug: "mail-perf", name: "Mail performance" }] } },
    [`GET ${URL}/api/tasks/get?*`]: { body: { id: "T-0700", title: "Review mail", agent: "lead", state: "done", request: "Review mail", runs: [], steps: [], events: [older] } },
    [`GET ${URL}/api/channels/feed?*`]: { body: { events: [older, { id: "step", ts: ts(-299), from: "agent", kind: "notice", text: "Running cargo test", ref: "T-0700", thread: true }, { id: "ack", ts: ts(-298), from: "hub", kind: "notice", text: "收到 D-1", ref: "T-0700" }] } },
  } });
  // The main chat reads everything at or above its newest row on screen, so the result arrives while another page is open.
  await app.waitFor("id:today-list");
  later.push(older);
  await app.clock!.runFor(120_500);
  await app.waitFor("id:side-project-unread-mail", { timeout: 10000 });
  await app.waitFor("id:side-project-unread-mail-perf");
  await app.press("id:side-project-mail");
  await app.waitFor("text:Shared channel result");
  expect(app.shows("text:Running cargo test")).toBe(false); // task-thread steps stay on the task page
  expect(app.shows("text:收到 D-1")).toBe(false);
  await app.waitUntil(() => {
    const raw = app.storage()[`hub.read:${URL}`];
    return !!raw && JSON.parse(raw).ids.includes("shared-old");
  });
  expect(app.shows("id:side-project-unread-mail")).toBe(false);
  expect(app.shows("id:side-project-unread-mail-perf")).toBe(false);
  // a main-chat result arriving while the project is open stays unread, for Mark all as read to clear
  later.push({ id: "main-new", ts: ts(59.5), from: "agent", kind: "notice", text: "Main chat result" });
  await app.clock!.runFor(120_500);
  await app.waitFor("id:nav-unread", { timeout: 10000 });
  await app.rightClick("id:nav-chat");
  await app.waitFor("id:read-all");
  await app.press("id:read-all");
  await app.waitUntil(() => !app.shows("id:nav-unread"));
  await app.waitUntil(() => { const raw = app.storage()[`hub.read:${URL}`]; return !!raw && !!JSON.parse(raw).through; });
  await app.rightClick("id:nav-chat");
  await app.waitFor("id:read-all");
  expect(app.enabled("id:read-all")).toBe(false);
});

test("switching to a project with as many rows reads its newest message, not the last view's rows", async () => {
  // The list reports viewable rows by index; a project with the same rows as the one before reports nothing new.
  const room = (slug: string, name: string, at: string) => ({ slug, name, goal: name, status: "active", created: ts(-900), last_activity: at, stale: false, count: 1, refs: [], items: [] });
  const a = { id: "room-a", ts: ts(40), from: "agent", kind: "notice", text: "Room A update", channel: "room-a" };
  const b = { id: "room-b", ts: ts(50), from: "agent", kind: "notice", text: "Room B update", channel: "room-b" };
  const app = await open("./App.tsx", { storage: STORAGE, width: 1200, height: 800, platform: "macos", network: {
    ...network([], [a, b]),
    [`GET ${URL}/api/channels`]: { body: { channels: [room("room-a", "Room A", a.ts), room("room-b", "Room B", b.ts)] } },
    [`GET ${URL}/api/channels/feed?*`]: (r: { url: string }) => ({ body: { events: r.url.includes("room-a") ? [a] : [b] } }),
  } });
  const readIds = () => { const raw = app.storage()[`hub.read:${URL}`]; return raw ? (JSON.parse(raw).ids as string[]) : []; };
  await app.waitFor("id:side-project-unread-room-a");
  await app.waitFor("id:side-project-unread-room-b");
  await app.press("id:side-project-room-a");
  await app.waitFor("text:Room A update");
  await app.waitUntil(() => readIds().includes("room-a"), { timeout: 10000 });
  await app.press("id:side-project-room-b");
  await app.waitFor("text:Room B update");
  await app.waitUntil(() => readIds().includes("room-b"), { timeout: 10000 });
  await app.waitUntil(() => !app.shows("id:side-project-unread-room-b"));
  expect(app.shows("id:unread-dot-room-b")).toBe(false);
});

test("in a project a pasted image sends there without leaving the reading place", async () => {
  const chans = [{ slug: "docs", name: "Docs", goal: "文档多语言", status: "active", created: ts(-900), last_activity: ts(60), stale: false, count: 0, refs: [], items: [] }];
  const talk = Array.from({ length: 60 }, (_, i) => ({ id: `c${i}`, ts: ts(i), from: "noob@primary", kind: "notice", text: `Project line ${i}\n${"Some longer content. ".repeat(6)}`, channel: "docs" }));
  const posts: { text: string; attachments?: string[]; channel?: string }[] = [];
  let uploads = 0;
  const app = await open("./App.tsx", { ...desk, platform: "linux", clock: {}, network: { ...network(posts), [`POST ${URL}/api/uploads`]: () => ({ body: { url: `/media/shot-${++uploads}.png` } }), [`GET ${URL}/api/channels`]: { body: { channels: chans } }, [`GET ${URL}/api/channels/feed?*`]: { body: { events: talk } } } });
  await app.waitFor("id:side-project-docs");
  await app.press("id:side-project-docs");
  await app.waitFor("text:/Project line 59/");
  await app.scroll("id:timeline", -3000);
  await app.waitUntil(() => !app.shows("text:/Project line 59/"));
  await app.paste("id:composer", { files: [here("icon.png")] });
  await app.waitFor("id:attachment");
  await app.type("id:composer", "see this");
  await app.submit("id:composer");
  await app.waitFor("id:sent-note");
  await app.clock!.runFor(6500);
  expect(uploads).toBe(1);
  expect(app.shows("text:/Project line 59/")).toBe(false);
  await app.waitUntil(() => posts.length === 1, { timeout: 8000 });
  expect(posts[0]).toMatchObject({ text: "see this", channel: "docs", attachments: ["/media/shot-1.png"] });
});
