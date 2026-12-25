// The app around its pages: where it starts, the way to every place and back, the overview's cards and problems, a
// project's tabs, and an older server.
import { describe, expect, open, test } from "nsh/test";
import { URL, ts, status, hub } from "./testing";

// a new device: nothing picked yet, so the app starts where it starts for everybody
const FRESH = { "hub.url": URL, "hub.token": "tok", "hub.notifyAsked": "1" };
const desk = { width: 1280, height: 900, platform: "macos" as const };
const PLACES = ["projects", "automations", "skills", "machines", "knowledge"];
const project = (slug: string, name: string) => ({ slug, name, goal: `Goal of ${name}`, status: "active", created: ts(-900), last_activity: ts(5), stale: false, count: 0, refs: slug === "shop" ? ["T-0007"] : [], items: [], repos: [], notes: "" });
const view = { current: {}, effective: { autonomy: "assisted", clis: ["claude"], routines: [], max_parallel: 3 }, options: { clis: [["claude"], ["codex"]], autonomy: ["assisted"] } };
/** Everything the pages ask a current server for. */
const server = (posts: { text: string }[] = []) => ({
  ...hub(posts),
  [`GET ${URL}/api/settings`]: { body: view },
  [`GET ${URL}/api/channels`]: { body: { channels: [project("shop", "Shop"), project("site", "Site")] } },
  [`GET ${URL}/api/channels/feed?*`]: { body: { events: [] } },
  [`GET ${URL}/api/files/list?*`]: { body: { files: [] } },
  [`GET ${URL}/api/skills`]: { body: { skills: [], rev: 1, mode: "review" } },
  [`GET ${URL}/api/tasks?*`]: { body: { tasks: [], total: 0 } },
});

describe("where the app starts", () => {
  test("on the overview; Overview or Chat, as picked last, comes back after a restart", async () => {
    const app = await open("./App.tsx", { ...desk, storage: FRESH, network: server() });
    await app.waitFor("id:workbench");
    expect(app.shows("id:timeline")).toBe(false);
    await app.press("id:root-tabs >> text:Chat");
    await app.waitFor("id:timeline");
    expect(app.shows("id:workbench")).toBe(false);
    const again = await open("./App.tsx", { ...desk, storage: app.storage(), network: server() });
    await again.waitFor("id:timeline");
    expect(again.shows("id:workbench")).toBe(false);
    await again.press("id:root-tabs >> text:Overview");
    await again.waitFor("id:workbench");
    const third = await open("./App.tsx", { ...desk, storage: again.storage(), network: server() });
    await third.waitFor("id:workbench");
    expect(third.shows("id:timeline")).toBe(false);
  });
});

test("an app signed in at the server's former address goes on at the new one, with what was read", async () => {
  const to = "https://noob.lvtomatoj.stream", from = "https://noop.lvtomatoj.stream", read = JSON.stringify({ through: ts(1), ids: [], marked: [] });
  const network = Object.fromEntries(Object.entries(server()).map(([k, v]) => [k.replace(URL, to), v]));
  const app = await open("./App.tsx", { ...desk, storage: { ...FRESH, "hub.url": from, [`hub.read:${from}`]: read }, network });
  await app.waitFor("id:workbench");
  expect(app.storage()["hub.url"]).toBe(to);
  expect(app.storage()["hub.token"]).toBe("tok");
  expect(app.storage()[`hub.read:${to}`]).toBeTruthy();
});

describe("the way to every place", () => {
  test("wide: from the sidebar; a page opened in a place goes back to it", async () => {
    const app = await open("./App.tsx", { ...desk, storage: FRESH, network: server() });
    await app.waitFor("id:workbench");
    for (const place of PLACES) {
      await app.press(`id:nav-${place}`);
      await app.waitFor(`id:page-${place}`);
      expect(app.shows("id:back")).toBe(false); // it was picked beside it: no way back needed
    }
    await app.press("id:nav-machines");
    await app.press("id:machine-open-linux-box");
    await app.waitFor("id:page-host");
    await app.press("id:page-host >> id:back");
    await app.waitUntil(() => !app.shows("id:page-host"));
    expect(app.shows("id:machines")).toBe(true);
    await app.press("id:nav-workbench");
    await app.waitFor("id:workbench");
    expect(app.shows("id:page-machines")).toBe(false);
  });

  for (const platform of ["ios", "android"] as const) test(`${platform}: through the drawer, and back to the overview`, async () => {
    const app = await open("./App.tsx", { width: 390, height: 844, platform, storage: FRESH, network: server() });
    await app.waitFor("id:workbench");
    for (const place of PLACES) {
      await app.press("label:Menu");
      await app.press(`id:nav-${place}`);
      await app.waitFor(`id:page-${place}`);
      await app.waitUntil(() => !app.shows("id:nav-workbench")); // the drawer is out of the way
      await app.back();
      await app.waitUntil(() => !app.shows(`id:page-${place}`));
      expect(app.shows("id:workbench")).toBe(true);
    }
    await app.press("label:Menu");
    await app.press("id:side-project-shop");
    await app.waitFor("id:project-tabs");
    await app.press("label:Back to Projects");
    await app.waitFor("id:page-projects");
    await app.back();
    await app.waitUntil(() => !app.shows("id:page-projects"));
    expect(app.shows("id:workbench")).toBe(true);
  });
});

describe("the overview", () => {
  test("a waiting card is answered in place, and the answer can be taken back while it is held", async () => {
    const posts: { text: string }[] = [];
    const app = await open("./App.tsx", { ...desk, storage: FRESH, network: server(posts), clock: {} });
    await app.waitFor("1 thing needs you");
    await app.press("id:needs-you >> id:opt-D-0001-B");
    await app.waitFor("id:answer-sent >> text:Answered: D-0001 B");
    expect(app.shows("id:needs-you")).toBe(false);
    expect(app.shows("id:nav-workbench-count")).toBe(false);
    await app.press("id:answer-sent >> text:Undo");
    await app.waitFor("id:needs-you >> id:opt-D-0001-B");
    expect(app.shows("id:answer-sent")).toBe(false);
    expect(app.value("id:composer")).toBe(""); // a pressed option is not a draft
    await app.clock!.runFor(8000);
    expect(posts).toEqual([]);
    await app.press("id:needs-you >> id:opt-D-0001-A");
    await app.clock!.runFor(8000);
    await app.waitUntil(() => posts.length === 1 && !app.shows("id:answer-sent"));
    expect(posts[0]).toMatchObject({ text: "D-0001 A" });
    expect(app.shows("id:needs-you")).toBe(false);
    expect(app.shows("id:workbench")).toBe(true); // answering leaves the owner on the overview
  });

  test("an answer that did not go out says so and is sent again by one press", async () => {
    let down = true;
    const posts: { text: string }[] = [], tries: string[] = [], ok = server(posts) as any;
    const app = await open("./App.tsx", { ...desk, storage: FRESH, clock: {}, network: { ...ok, [`POST ${URL}/api/messages`]: (r: { body?: string | null }) => {
      tries.push(JSON.parse(r.body!).client_id);
      return down ? { status: 500, body: {} } : ok[`POST ${URL}/api/messages`](r);
    } } });
    await app.press("id:needs-you >> id:opt-D-0001-B");
    await app.clock!.runFor(8000);
    await app.waitFor("id:answer-sent >> text:Not sent: D-0001 B");
    down = false;
    await app.press("id:answer-sent >> text:Try again");
    await app.waitUntil(() => posts.length === 1 && !app.shows("id:answer-sent"));
    expect(posts[0]).toMatchObject({ text: "D-0001 B" });
    expect(new Set(tries).size).toBe(1); // the server can tell a second try from a second answer
  });

  for (const look of [{ name: "wide", ...desk }, { name: "phone", width: 390, height: 844, platform: "ios" as const }]) test(`${look.name}: a problem leads to where it is dealt with, and back to the overview`, async () => {
    const wide = look.name === "wide", { name: _, ...size } = look;
    const wrong = {
      ...status, active: [], decisions: [], hub: { online: false, seen: Date.now() - 3_600_000 },
      recent: [
        { id: "T-0011", title: "Publish the site", agent: "noob", state: "failed", updated: ts(50), summary: "The build broke" },
        ...["T-0012", "T-0013"].map((id) => ({ id, title: `Task ${id}`, agent: "noob", state: "nohost", needs: "os:windows", updated: ts(50) })),
      ],
      hosts: [{ ...status.hosts[0], running: [], accounts: [{ cli: "claude", name: "default", state: "cooldown", until: ts(120) }, { cli: "codex", name: "default", state: "login" }] }],
    };
    const app = await open("./App.tsx", { ...size, storage: FRESH, network: { ...server(), [`GET ${URL}/api/status`]: { body: wrong } } });
    await app.waitFor("5 problems to look at");
    for (const [id, page] of [["primary", "id:machines"], ["T-0011", "id:task-page"], ["login:linux-box:codex:default", "id:page-host"], ["nohost:os:windows", "id:page-tasks"]]) {
      await app.press(`id:problem-${id}`);
      await app.waitFor(page);
      await (wide ? app.keyboard.press("escape") : app.back());
      await app.waitUntil(() => !app.shows(page));
      expect(app.shows("id:problems")).toBe(true);
    }
    await app.press("id:problem-quota:claude"); // the accounts, not the first section of the settings
    if (wide) {
      await app.waitFor("id:page-team");
      expect(app.accessibility("id:settings-tab-claude")?.selected).toBe(true);
    } else await app.waitFor("id:phone-settings-claude");
  });
});

describe("a project", () => {
  for (const look of [{ name: "wide", ...desk }, { name: "phone", width: 390, height: 844, platform: "ios" as const }]) test(`${look.name}: its tabs switch, the tab stays while a page is open over it, and another project starts at its activity`, async () => {
    const wide = look.name === "wide", { name: _, ...size } = look, tabs = wide ? "id:root-tabs" : "id:project-tabs";
    const working = { ...status, active: [{ ...status.active[0], state: "active", channels: ["shop"] }] };
    const app = await open("./App.tsx", { ...size, storage: FRESH, network: { ...server(), [`GET ${URL}/api/status`]: { body: working } } });
    const visit = async (slug: string) => {
      if (!wide) await app.press("label:Menu");
      await app.waitFor(`id:side-project-${slug}`);
      await app.press(`id:side-project-${slug}`);
    };
    await app.waitFor("id:workbench");
    await visit("shop");
    await app.waitFor("id:timeline");
    expect(app.shows("id:composer")).toBe(true);
    await app.press(`${tabs} >> text:About`);
    await app.waitFor("id:project-about");
    expect(app.shows("id:timeline")).toBe(false);
    expect(app.shows("id:composer")).toBe(false); // what is said goes to the activity, so the box is only there
    await app.press(`${tabs} >> text:Tasks`);
    await app.press("id:project-tasks >> text:截图检查 gallery");
    await app.waitFor("id:task-page");
    await (wide ? app.press("id:page-task >> id:back") : app.back());
    await app.waitUntil(() => !app.shows("id:task-page"));
    expect(app.shows("id:project-tasks")).toBe(true);
    if (!wide) { await app.press("label:Back to Projects"); await app.back(); }
    await visit("site");
    await app.waitFor("id:timeline");
    expect(app.shows("id:project-tasks")).toBe(false);
  });
});

describe("an older server", () => {
  // the owner updates the Worker and the primary, the apps update themselves: an app may be ahead of both
  const none = { status: 404, body: { error: "not found" } }, MISSING = "text:/The server doesn’t have this yet/";
  const { repos: _repos, notes: _notes, ...shop } = project("shop", "Shop");
  const old = (posts: { text: string }[] = []) => ({
    ...server(posts),
    [`GET ${URL}/api/settings`]: { body: {
      current: {}, options: { clis: [["claude"]], autonomy: ["assisted"] },
      effective: { agents: [{ id: "dev", clis: ["claude"], autonomy: "assisted" }], autonomy: "assisted", routines: [{ name: "triage-inbound", desc: "Sort the inbox", every: "30m", agent: "dev", enabled: true }], max_parallel: 2 },
    } },
    [`GET ${URL}/api/channels`]: { body: { channels: [shop] } },
    [`GET ${URL}/api/files/list?*`]: (r: { url: string }) => (r.url.includes("knowledge") ? { status: 403, body: { error: "forbidden" } }
      : { body: { files: r.url.includes("memory") ? [{ path: "memory/owner.md", size: 1, updated: ts(1) }] : [] } }),
    // it does not know `channel` and `routine`, and answers with every task there is
    [`GET ${URL}/api/tasks?*`]: { body: { tasks: [{ id: "T-0005", title: "Fix the login page", agent: "dev", state: "done", updated: ts(30) }], total: 1 } },
    [`GET ${URL}/api/files/search?*`]: none, [`GET ${URL}/api/skills`]: none, [`GET ${URL}/api/skills/get?*`]: none,
  });

  test("every place shows what there is and says what is missing; work can still be given", async () => {
    const posts: { text: string }[] = [];
    const app = await open("./App.tsx", { ...desk, storage: FRESH, network: old(posts), clock: {} });
    await app.waitFor("id:needs-you >> id:opt-D-0001-B");
    await app.press("id:nav-projects");
    await app.waitFor("id:project-shop");
    await app.press("id:nav-automations");
    await app.press("id:automation-triage-inbound");
    await app.waitFor("text:/The primary does not say what this one does/");
    await app.waitFor(MISSING); // its runs
    expect(app.shows("id:run-now")).toBe(false);
    await app.press("id:nav-skills");
    await app.waitFor("id:skills-problem");
    await app.press("id:nav-machines");
    await app.waitFor("id:machine-linux-box");
    await app.waitFor("id:parallel");
    await app.press("id:nav-knowledge");
    await app.waitFor("id:knowledge-error");
    expect(app.shows("id:file-memory/owner.md")).toBe(true);
    await app.press("id:side-project-shop");
    await app.press("id:root-tabs >> text:About");
    await app.waitFor("id:project-head");
    await app.waitFor(MISSING);
    expect(app.shows("Loading…")).toBe(false);
    await app.press("id:nav-workbench");
    await app.type("id:composer", "Check the links");
    await app.submit("id:composer");
    await app.waitFor("id:timeline >> text:Check the links"); // said from the overview, the conversation opens on it
    await app.waitUntil(() => posts.length === 1, { timeout: 8000 });
    expect(posts[0]).toMatchObject({ text: "Check the links" });
  });

  test("a project's history does not pass off every task as its own", async () => {
    const app = await open("./App.tsx", { ...desk, storage: FRESH, network: old(), clock: {} });
    await app.waitFor("id:side-project-shop");
    await app.press("id:side-project-shop");
    await app.press("id:root-tabs >> text:Tasks");
    await app.waitFor(MISSING);
    expect(app.shows("id:project-tasks >> text:Fix the login page")).toBe(false);
  });
});
