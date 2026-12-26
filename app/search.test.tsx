// Search: what the app has at once, what the server knows a moment later, by keys and by touch; and the list of shortcuts.
import { describe, expect, open, test } from "nsh/test";
import { near } from "./pages/search";
import { STORAGE, URL, hub, status, ts } from "./testing";

const phone = { width: 390, height: 844, platform: "ios" as const, storage: STORAGE };
const wide = { width: 1280, height: 860, platform: "macos" as const, storage: STORAGE };
const none = { status: 404, body: { error: "not found" } };
const project = { slug: "website", name: "Website relaunch", goal: "Launch by Friday", status: "active", created: ts(1), last_activity: ts(30), stale: false, count: 1, items: [] };
const skill = { id: "website/images", scope: "website", name: "image-budget", status: "active", version: 2, hash: "h", locked: false, origin: "learned", description: "Keep website images small", uses: 5 };
/** Which queries reached the server, and a server that knows a little of everything. */
function server(asked: string[], extra: Record<string, unknown> = {}) {
  const q = (r: { url: string }) => decodeURIComponent(r.url.match(/[?&]q=([^&]*)/)?.[1] ?? "");
  return {
    ...hub([]),
    [`GET ${URL}/api/channels`]: { body: { channels: [project] } },
    [`GET ${URL}/api/skills`]: { body: { rev: 1, mode: "review", skills: [skill] } },
    [`GET ${URL}/api/settings`]: { body: { current: { commands: [{ name: "weekly", text: "Sum up the website work of this week" }] }, options: { clis: [], autonomy: [] },
      effective: { autonomy: "assisted", max_parallel: 2, routines: [{ name: "links", desc: "Check the website links", every: "daily@08:00", enabled: false, prompt: "Open each page.\nA page over 3 s goes in the slowness list." }] } } },
    [`GET ${URL}/api/tasks?*`]: (r: { url: string }) => { asked.push(`tasks ${q(r)}`); return { body: { tasks: [{ id: "T-0001", title: `Old work on the ${q(r)}`, state: "done", updated: ts(2), summary: "All links work" }], total: 1 } }; },
    [`GET ${URL}/api/search?*`]: (r: { url: string }) => { asked.push(`said ${q(r)}`); return { body: {
      messages: [{ id: "e0", ts: ts(0), from: "owner", text: `Is the ${q(r)} up?`, channel: "website" }], reports: [{ path: "/media/1-report.md", title: "Speed report", line: `The ${q(r)} opens in 1.1 s`, ts: ts(20) }] } }; },
    [`GET ${URL}/api/files/search?*`]: (r: { url: string }) => { asked.push(`files ${q(r)}`); return { body: { files: [{ path: "knowledge/website.md", title: "Website", updated: ts(10), count: 1, lines: [`- The ${q(r)} deploys from main`] }] } }; },
    [`GET ${URL}/media/1-report.md*`]: { body: "# Speed report\n\nIt is fast." },
    ...extra,
  };
}

describe("search", () => {
  test("a long line is cut so that the word shows, without Markdown's marks", () => {
    expect(near("# Title\n- **Short** line", ["short"])).toBe("Short line");
    expect(near(`${"long ".repeat(20)}then the cookie is late`, ["cookie"])).toMatch(/^….{12}cookie is late$/);
    expect(near("nothing of it here", ["cookie"])).toBe("nothing of it here");
    // two letters are a word of their own, not a part of another
    expect(near("The principles stay\nThe CI is green", ["ci"])).toBe("The CI is green");
  });

  test("a task's number finds that task first; the runs of an automation are one row, a report sent twice is one; no address, no number nobody asked for", async () => {
    const run = (n: number, state: string, summary?: string) => ({ id: `T-O${n}`, title: "Nightly check of the shop", source: "routine:nightly-check", state, updated: ts(60 - n % 100), summary });
    const tasks = [run(8804, "queued"), run(8803, "done", "Nightly check: nothing new"), run(8802, "done", "Nightly check: nothing new"), run(8801, "failed", "agent returned no result block. tail: a b c"),
      { id: "T-O0731", title: "The nightly check misses a page", state: "done", updated: ts(1), summary: "Merged. The nightly check is in https://github.com/acme/web/pull/731 now" }];
    const reports = [1, 2].map((n) => ({ path: `/media/${n}-nightly.md`, title: "Nightly figures", line: "The nightly check in numbers", ts: ts(n) }));
    const app = await open("./App.tsx", { ...phone, clock: {}, network: server([], { [`GET ${URL}/api/tasks?*`]: { body: { tasks, total: 5 } }, [`GET ${URL}/api/search?*`]: { body: { messages: [], reports } } }) });
    await app.waitFor("id:needs-you");
    await app.press("id:search");
    await app.type("id:search-field", "nightly");
    await app.clock!.runFor(400);
    await app.waitFor("id:hit-T-O8803"); // the last one that came to something, not the one still in the queue
    expect(["T-O8804", "T-O8802", "T-O8801"].filter((id) => app.shows(`id:hit-${id}`))).toEqual([]);
    await app.waitFor("id:hit-T-O0731 >> text:Merged. The nightly check is in web#731 now");
    expect(app.shows("id:hit-report:/media/1-nightly.md")).toBe(true);
    expect(app.shows("id:hit-report:/media/2-nightly.md")).toBe(false);
    await app.press("id:hit-more:task");
    for (const id of ["T-O8804", "T-O8802", "T-O8801"]) await app.waitFor(`id:hit-${id}`);
    await app.press("id:hit-more:report"); // nothing found is kept back
    await app.waitFor("id:hit-report:/media/2-nightly.md");
    await app.clear("id:search-field");
    await app.type("id:search-field", "731");
    await app.clock!.runFor(400);
    await app.waitFor("id:hit-T-O0731 >> text:/^T-O0731 · .*web#731 now$/");
  });

  test("Mod+K finds what the app has at once and what the server knows a moment later; the keys move, what is picked shows beside, Return opens", async () => {
    const asked: string[] = [];
    const app = await open("./App.tsx", { ...wide, network: server(asked), clock: {} });
    await app.waitFor("id:page-card");
    await app.keyboard.press("mod+k");
    await app.waitFor("id:hit-page:skills"); // before anything is typed: the app's own pages and commands
    await app.type("id:search-field", "website");
    await app.waitFor("id:hit-project:website");
    for (const id of ["automation:links", "skill:website/images", "run:saved:0", "run:ask"]) expect(app.shows(`id:hit-${id}`)).toBe(true);
    expect(app.shows("id:hit-T-0001")).toBe(false);
    expect(asked).toEqual([]);
    await app.clock!.runFor(400);
    await app.waitFor("id:hit-T-0001");
    for (const id of ["report:/media/1-report.md", "doc:knowledge/website.md", "e0"]) await app.waitFor(`id:hit-${id}`);
    expect(asked.toSorted()).toEqual(["files website", "said website", "tasks website"]); // one round for a word typed at once
    await app.waitFor("8 results");
    // the first is picked; what is called so comes before what mentions it, and its own words stand beside
    await app.waitFor("id:search-beside >> text:Old work on the website");
    await app.keyboard.press("down");
    await app.waitFor("id:search-beside >> text:Launch by Friday");
    await app.keyboard.press("down");
    await app.waitUntil(() => !app.shows("id:search-beside >> text:Launch by Friday"));
    await app.keyboard.press("up");
    await app.submit("id:search-field");
    await app.waitFor("id:page-project");
    expect(app.shows("id:search-panel")).toBe(false);
  });

  test("an automation found by what it is told to do shows that line, one found by its name when it runs", async () => {
    const app = await open("./App.tsx", { ...phone, network: server([]), clock: {} });
    await app.waitFor("id:needs-you");
    await app.press("id:search");
    await app.type("id:search-field", "slowness");
    await app.waitFor("id:hit-automation:links >> text:/slowness list/");
    await app.clear("id:search-field");
    await app.type("id:search-field", "links");
    await app.waitFor("id:hit-automation:links >> text:/^Off · /");
    expect(app.shows("id:hit-automation:links >> text:/slowness/")).toBe(false);
  });

  test("reports of one name that say different things are all there", async () => {
    const reports = [["report.md", "All links work"], ["report.md", "Links: 3 are broken"], ["Link check · 2026-12-24", "All links work"], ["Link check · 2026-12-23", "All links work"]].map(([title, line], n) => ({ path: `/media/${n}-report.md`, title, line, ts: ts(20 - n) }));
    const app = await open("./App.tsx", { ...phone, clock: {}, network: server([], { [`GET ${URL}/api/search?*`]: { body: { messages: [], reports } } }) });
    await app.waitFor("id:needs-you");
    await app.press("id:search");
    await app.type("id:search-field", "links");
    await app.clock!.runFor(400);
    for (const r of reports) await app.waitFor(`id:hit-report:${r.path}`);
    await app.waitFor("id:hit-report:/media/3-report.md >> text:Link check · 2026-12-23");
  });

  test("a press picks, a second one opens; a report opens in the reader; Escape and the same key close", async () => {
    const app = await open("./App.tsx", { ...wide, network: server([]), clock: {} });
    await app.waitFor("id:page-card");
    await app.keyboard.press("mod+k");
    await app.type("id:search-field", "website");
    await app.clock!.runFor(400);
    await app.press("id:hit-report:/media/1-report.md");
    await app.waitFor("id:search-beside >> text:Speed report");
    expect(app.shows("id:doc-dialog")).toBe(false);
    await app.press("id:hit-report:/media/1-report.md");
    await app.waitFor("id:doc-side");
    await app.keyboard.press("escape");
    await app.waitUntil(() => !app.shows("id:doc-side"));
    for (const key of ["escape", "mod+k"]) {
      await app.keyboard.press("mod+k");
      await app.waitFor("id:search-field");
      expect(app.value("id:search-field")).toBe("");
      await app.keyboard.press(key);
      await app.waitUntil(() => !app.shows("id:search-panel"));
    }
  });


  test("an answer that comes after more was typed is dropped, and going back a letter asks nothing", async () => {
    const asked: string[] = [];
    const late = (r: { url: string }) => { const q = r.url.split("q=")[1]!; asked.push(q); return { delay: q === "we" ? 3000 : 0, body: { tasks: [{ id: q === "we" ? "T-0091" : "T-0092", title: "Any", state: "done", updated: ts(2) }], total: 1 } }; };
    const app = await open("./App.tsx", { ...wide, network: server([], { [`GET ${URL}/api/tasks?*`]: late }), clock: {} });
    await app.waitFor("id:page-card");
    await app.keyboard.press("mod+k");
    await app.type("id:search-field", "w"); // one letter finds half of everything: the server is not asked
    await app.clock!.runFor(400);
    expect(asked).toEqual([]);
    await app.type("id:search-field", "e");
    await app.clock!.runFor(400);
    await app.type("id:search-field", "b");
    await app.clock!.runFor(400);
    await app.waitFor("id:hit-T-0092");
    await app.clock!.runFor(4000);
    expect(app.shows("id:hit-T-0091")).toBe(false);
    await app.keyboard.press("backspace");
    await app.clock!.runFor(400);
    await app.waitFor("id:hit-T-0091");
    expect(asked).toEqual(["we", "web"]);
  });

  test("an older server's missing search hides only that group; one that fails is said, and asked again", async () => {
    let down = true;
    const app = await open("./App.tsx", { ...wide, clock: {}, network: server([], { [`GET ${URL}/api/files/search?*`]: none, [`GET ${URL}/api/skills`]: none, [`GET ${URL}/api/tasks?*`]: () => (down ? { status: 500, body: {} } : { body: { tasks: [{ id: "T-0001", title: "Old work", state: "done", updated: ts(2) }], total: 1 } }) }) });
    await app.waitFor("id:page-card");
    await app.keyboard.press("mod+k");
    await app.type("id:search-field", "website");
    await app.clock!.runFor(400);
    await app.waitFor("id:hit-e0");
    expect(app.shows("id:hit-project:website")).toBe(true);
    await app.waitFor("id:search-failed");
    down = false;
    await app.press("id:search-retry");
    await app.waitFor("id:hit-T-0001");
    expect(app.shows("id:search-failed")).toBe(false);
  });

  test("a phone lists the groups, what waits first; nothing found hands the words over", async () => {
    const app = await open("./App.tsx", { ...phone, network: { ...server([], { [`GET ${URL}/api/tasks?*`]: { body: { tasks: [], total: 0 } }, [`GET ${URL}/api/search?*`]: none, [`GET ${URL}/api/files/search?*`]: none }) }, clock: {} });
    await app.waitFor("id:needs-you");
    await app.press("id:search");
    await app.waitFor("What are you looking for?");
    await app.type("id:search-field", "依赖");
    await app.waitFor("id:found-wait >> id:hit-D-0001");
    expect(app.shows("id:hit-e2")).toBe(false); // its message says the same
    await app.press("id:hit-D-0001");
    await app.waitFor("id:page-card");
    await app.press("id:back");
    await app.press("id:search");
    await app.type("id:search-field", "a flying carpet");
    await app.waitFor("Searching…");
    await app.clock!.runFor(400);
    await app.waitFor("id:search-nothing");
    await app.press("id:search-ask");
    await app.waitFor("id:composer");
    expect(app.value("id:composer")).toBe("a flying carpet");
  });

  test("something said before what the chat still holds opens in its task, else it is shown where it was found", async () => {
    const messages = [{ id: "old1", ts: ts(-9000), from: "noob@mac", text: "The cookie of the login test was late", ref: "T-0900" }, { id: "old2", ts: ts(-9001), from: "owner", text: "Never store a cookie" }];
    const app = await open("./App.tsx", { ...phone, clock: {}, network: server([], { [`GET ${URL}/api/search?*`]: { body: { messages, reports: [] } }, [`GET ${URL}/api/tasks/get?*`]: { body: { id: "T-0900", title: "Login test", state: "done", updated: ts(-9000), runs: [] } } }) });
    const asked: string[] = [];
    app.onDialog((d) => { asked.push(`${d.title} ${d.message}`); return "OK"; });
    const find = async () => { await app.press("id:search"); await app.type("id:search-field", "cookie"); await app.clock!.runFor(400); };
    await app.waitFor("id:needs-you");
    await find();
    await app.press("id:hit-old2");
    await app.waitUntil(() => asked.length === 1);
    expect(asked[0]).toMatch(/^You, .*Never store a cookie/s);
    expect([app.shows("id:search-panel"), app.shows("id:chat")]).toEqual([true, false]);
    await app.press("id:hit-old1");
    await app.waitFor("id:page-task");
    expect(app.shows("id:search-panel")).toBe(false);
    await app.press("id:back");
    // what the chat holds opens there
    await app.press("id:search");
    await app.type("id:search-field", "很快");
    await app.press("id:hit-e1");
    await app.waitFor("id:chat");
    expect(asked.length).toBe(1);
  });

  test("what was searched and opened last is kept on the device for this server alone", async () => {
    const app = await open("./App.tsx", { ...phone, network: server([]), storage: { ...STORAGE, "hub.search:http://other.test": JSON.stringify({ words: ["secret"], opened: [] }) }, clock: {} });
    await app.waitFor("id:needs-you");
    await app.press("id:search");
    await app.type("id:search-field", "relaunch");
    await app.press("id:hit-project:website");
    await app.waitFor("id:page-project");
    await app.press("id:back");
    await app.press("id:tab-today");
    await app.press("id:search");
    await app.waitFor("id:opened >> id:hit-project:website");
    expect(app.shows("id:hit-word:secret")).toBe(false);
    await app.press("id:searched >> id:hit-word:relaunch");
    expect(app.value("id:search-field")).toBe("relaunch");
    await app.waitFor("id:found-project");
    expect(JSON.parse(app.storage()[`hub.search:${URL}`]!)).toMatchObject({ words: ["relaunch"], opened: [{ id: "project:website", title: "Website relaunch" }] });
  });

  test("what is kept can be taken off the lists, one by one and all at once", async () => {
    const kept = () => JSON.parse(app.storage()[`hub.search:${URL}`]!);
    const project = { id: "project:website", kind: "project", icon: "project", title: "Website relaunch", to: { name: "project", slug: "website" } };
    const app = await open("./App.tsx", { ...phone, network: server([]), storage: { ...STORAGE, [`hub.search:${URL}`]: JSON.stringify({ words: ["relaunch", "cookie", "gate"], opened: [project] }) }, clock: {} });
    await app.waitFor("id:needs-you");
    await app.press("id:search");
    await app.press("id:forget-word:cookie");
    await app.waitUntil(() => !app.shows("id:hit-word:cookie"));
    expect(kept()).toMatchObject({ words: ["relaunch", "gate"], opened: [{ id: "project:website" }] });
    expect(app.value("id:search-field")).toBe(""); // the row itself was not pressed
    await app.press("id:clear-words");
    await app.waitUntil(() => !app.shows("id:searched"));
    expect(kept()).toMatchObject({ words: [], opened: [{ id: "project:website" }] });
    await app.press("id:forget-project:website");
    await app.waitUntil(() => !app.shows("id:opened"));
    expect(kept()).toEqual({ words: [], opened: [] });
  });

  test("in a window it is taken off beside the list", async () => {
    const app = await open("./App.tsx", { ...wide, network: server([]), storage: { ...STORAGE, [`hub.search:${URL}`]: JSON.stringify({ words: ["cookie"], opened: [] }) }, clock: {} });
    await app.waitFor("id:page-card");
    await app.keyboard.press("mod+k");
    await app.waitFor("id:hit-word:cookie");
    await app.press("id:search-forget");
    await app.waitUntil(() => !app.shows("id:hit-word:cookie"));
    expect(JSON.parse(app.storage()[`hub.search:${URL}`]!).words).toEqual([]);
  });

  test("without a connection it searches what is on the device and says so", async () => {
    const app = await open("./App.tsx", { ...wide, clock: {}, network: {}, storage: { ...STORAGE, [`hub.last:${URL}`]: JSON.stringify({ at: ts(10), status, events: [] }) } });
    await app.waitFor("id:offline-bar");
    await app.keyboard.press("mod+k");
    await app.type("id:search-field", "gallery");
    await app.waitFor("id:hit-T-0007");
    await app.clock!.runFor(400);
    await app.waitFor("id:search-failed");
  });
});

describe("shortcuts", () => {
  test("? shows them, Escape closes; while something is written it is a character", async () => {
    const app = await open("./App.tsx", { ...wide, network: hub([]) });
    await app.waitFor("id:page-card");
    await app.keyboard.press("shift+/");
    await app.waitFor("id:help >> text:Keyboard shortcuts");
    for (const text of ["Search", "Hand over a job", "Switch light / dark", "Pick an option of the decision"]) expect(app.shows(`id:help >> text:${text}`)).toBe(true);
    await app.keyboard.press("escape");
    await app.waitUntil(() => !app.shows("id:help"));
    await app.keyboard.press("mod+n");
    await app.type("id:ask >> id:composer", "Is it done");
    await app.keyboard.press("shift+/");
    await app.wait(100);
    expect(app.shows("id:help")).toBe(false);
  });
});
