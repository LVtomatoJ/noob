// All tasks: status count filters, waiting-for-you with open questions, debounced search, pagination on scroll, and task rows.
import { describe, expect, open, test } from "nsh/test";
import { URL as ParsedURL } from "url";
import { countTasksByFilter, taskMatchesQuery } from "./pages/history";
import { go, hub, status, STORAGE, ts, URL } from "./testing";

type App = Awaited<ReturnType<typeof open>>;
const wide = { storage: STORAGE, width: 1280, height: 860, platform: "macos" as const };
const phone = { storage: STORAGE, width: 390, height: 844, platform: "ios" as const };

const toAllTasks = async (app: App) => {
  await app.waitFor("id:open-tasks");
  await app.press("id:open-tasks");
  await app.waitFor("id:task-history");
};

describe("tasks helpers", () => {
  test("countTasksByFilter counts every bucket and includes finished tasks with open questions in blocked", () => {
    const tasks = [
      { id: "T-1", title: "Run audit", agent: "noob", state: "active" },
      { id: "T-2", title: "Queued work", agent: "noob", state: "inbox" },
      { id: "T-3", title: "Parked check", agent: "noob", state: "parked" },
      { id: "T-4", title: "Fix login", agent: "noob", state: "done" },
      { id: "T-5", title: "Old failure", agent: "noob", state: "failed" },
      { id: "T-6", title: "Cancelled one", agent: "noob", state: "cancelled" },
    ];
    expect(countTasksByFilter(tasks, new Set(["T-4"]))).toEqual({
      "": 6, active: 1, waiting: 2, blocked: 1, done: 1, failed: 2,
    });
  });

  test("taskMatchesQuery matches all words in any order across id, title, summary and open question", () => {
    const t = { id: "T-0116", title: "Fix flaky login test", agent: "noob", state: "done", summary: "Waits for session cookie in PR #42" };
    expect(taskMatchesQuery(t, "cookie T-0116")).toBe(true);
    expect(taskMatchesQuery(t, "merge PR", "Merge PR #42?")).toBe(true);
    expect(taskMatchesQuery(t, "cookie missing")).toBe(false);
  });
});

describe("tasks page", () => {
  // Inherited from chat.test.tsx: "all tasks: older ones load page by page, and any of them opens"
  test("all tasks: older ones load page by page on scroll and button, and any of them opens", async () => {
    const row = (i: number) => ({ id: `T-${1000 + i}`, title: `旧任务 ${i}`, agent: "noob", state: "done", updated: ts(1) });
    const app = await open("./App.tsx", {
      ...wide,
      network: {
        ...hub([]),
        [`GET ${URL}/api/tasks?*`]: (r: { url: string }) => {
          const u = new ParsedURL(r.url), offset = Number(u.searchParams.get("offset"));
          if (u.searchParams.get("q")) return { body: { tasks: [row(70)], total: 1 } };
          return { body: { tasks: Array.from({ length: offset ? 20 : 50 }, (_, i) => row(i + offset)), total: 70 } };
        },
        [`GET ${URL}/api/tasks/get?*`]: { body: { ...row(1), request: "很久以前的请求", runs: [{ ts: ts(1), host: "linux-box", cli: "claude", status: "done", summary: "早就做完了" }] } },
      },
    });
    await toAllTasks(app);
    await app.waitFor("旧任务 0");
    await app.waitFor("Load more (20 left)");
    // scrolling to the bottom loads the next page automatically
    await app.scroll("id:task-history", 5000);
    await app.waitFor("旧任务 69");
    await app.scroll("id:task-history", -5000);
    await app.waitFor("旧任务 1");
    await app.press("旧任务 1");
    await app.waitFor("很久以前的请求");
    await app.waitFor("早就做完了");
  });

  // Inherited from chat.test.tsx: "all tasks: Return searches, the result line names the query, and clearing brings every task back"
  test("all tasks: typing searches debounced, one request at a time drops late answers, and clearing restores all", async () => {
    const row = (i: number, summary?: string) => ({ id: `T-${1000 + i}`, title: `旧任务 ${i}`, agent: "noob", state: "done", updated: ts(1), ...(summary ? { summary } : {}) });
    const asked: string[] = [];
    let inflight = 0, maxInflight = 0;
    const app = await open("./App.tsx", {
      ...wide,
      clock: {},
      network: {
        ...hub([]),
        [`GET ${URL}/api/tasks?*`]: (r: { url: string }) => {
          const q = new ParsedURL(r.url).searchParams.get("q") ?? "";
          asked.push(q);
          inflight++;
          maxInflight = Math.max(maxInflight, inflight);
          const done = (body: unknown, delay = 0) => ({ body, delay });
          inflight--;
          if (q === "slow") return done({ tasks: [row(99, "stale result")], total: 1 }, 600);
          if (q === "cookie") return done({ tasks: [row(70, "waits for session cookie")], total: 1 }, 10);
          return done({ tasks: Array.from({ length: 3 }, (_, i) => row(i)), total: 3 }, 10);
        },
      },
    });
    await toAllTasks(app);
    await app.waitFor("旧任务 0");
    expect(app.shows("id:task-history >> text:Search")).toBe(false);

    // debounced typing: fast edits collapse to one query
    await app.type("id:task-search", "s");
    await app.clock!.runFor(80);
    await app.type("id:task-search", "low");
    await app.clock!.runFor(260);
    // "slow" is now in flight (600ms delay); switch to "cookie" immediately via submit
    await app.clear("id:task-search");
    await app.type("id:task-search", "cookie");
    await app.submit("id:task-search");
    await app.clock!.runFor(900);

    // the late "slow" response was dropped; only "cookie" shows
    await app.waitFor("1 task matches “cookie”");
    expect(app.shows("旧任务 70")).toBe(true);
    expect(app.shows("旧任务 99")).toBe(false);
    expect(app.shows("旧任务 0")).toBe(false);
    expect(asked).toContain("slow");
    expect(asked).toContain("cookie");
    expect(asked).not.toContain("s"); // debounced away
    expect(maxInflight).toBe(1);

    await app.press("id:task-search-clear");
    await app.clock!.runFor(100);
    await app.waitFor("旧任务 0");
    expect(app.shows("task matches")).toBe(false);
  });

  // Inherited from chat.test.tsx: "all tasks: each row reads the state and the latest result under its title"
  test("all tasks: each row reads the state and the latest result under its title", async () => {
    const tasks = [
      { id: "T-2001", title: "Release Editor v0.2.7", agent: "noob", state: "active", updated: ts(1) },
      { id: "T-2002", title: "Review #5767 input method prefix", agent: "noob", state: "blocked", updated: ts(8), summary: "Asked the author to keep start internal; the fix stays, the public API does not change." },
      { id: "T-2003", title: "Fix ScrollView blank space after a taller window", agent: "noob", state: "done", updated: ts(30), summary: "Opened PR #5771: the offset is clamped again whenever the viewport grows." },
      { id: "T-2004", title: "Windows Input shows boxes for Chinese typed via WM_CHAR", agent: "noob", state: "failed", updated: ts(90), summary: "RichEdit kept the Latin font for WM_CHAR input; needs the paste path instead." },
      { id: "T-2005", title: "Triage new issues", agent: "noob", state: "inbox", updated: ts(120) },
      { id: "T-2006", title: "Retry the gui-bench run", agent: "noob", state: "cancelled", updated: ts(200) },
    ];
    for (const scheme of ["light", "dark"] as const) {
      const app = await open("./App.tsx", {
        ...wide,
        network: { ...hub([]), [`GET ${URL}/api/tasks?*`]: { body: { tasks, total: tasks.length } } },
      });
      await app.setColorScheme(scheme);
      await toAllTasks(app);
      await app.waitFor("Fix ScrollView blank space after a taller window");
      await app.waitFor("text:/Opened PR #5771/");
      await app.waitFor("id:task-history >> text:Needs your decision");
      expect(app.shows("id:task-history >> text:Failed")).toBe(true);
      expect(app.shows("id:task-history >> text:Cancelled")).toBe(true);
    }
  });

  // Inherited from chat.test.tsx: "all tasks: the filter menu narrows the list to one status and Show all clears it"
  test("all tasks: status counts filter the list, waiting for you includes done tasks with open questions, and sort reorders", async () => {
    const tasks = [
      { id: "T-2101", title: "Release Editor v0.2.7", agent: "noob", state: "active", updated: ts(1) },
      { id: "T-2102", title: "Fix login test", agent: "noob", state: "done", updated: ts(30), summary: "Opened PR #42." },
      { id: "T-2103", title: "Measure sidebar frames", agent: "noob", state: "done", updated: ts(60), summary: "Worst frame 7.9 ms." },
    ];
    const asked: string[] = [];
    const withDecision = {
      ...status,
      decisions: [{ id: "D-0041", kind: "decision", question: "Merge PR #42?", held: true, task: "T-2102" }],
      recent: [tasks[1], tasks[2]],
    };
    const app = await open("./App.tsx", {
      ...wide,
      network: {
        ...hub([]),
        [`GET ${URL}/api/status`]: { body: withDecision },
        [`GET ${URL}/api/tasks?*`]: (req: { url: string }) => {
          asked.push(req.url);
          const u = new ParsedURL(req.url), st = u.searchParams.get("state") ?? "";
          const shown = !st ? tasks : st === "done" ? tasks.filter((t) => t.state === "done") : st === "active" ? tasks.filter((t) => t.state === "active") : [];
          return { body: { tasks: shown, total: shown.length } };
        },
      },
    });
    await toAllTasks(app);
    await app.waitFor("Release Editor v0.2.7");

    // Counts show directly on the filter keys: 3 all, 1 active, 0 queued, 1 waiting for you (done task T-2102!), 2 done, 0 failed
    expect(app.shows("id:task-filter-all >> text:3")).toBe(true);
    expect(app.shows("id:task-filter-active >> text:1")).toBe(true);
    expect(app.shows("id:task-filter-blocked >> text:1")).toBe(true);
    expect(app.shows("id:task-filter-done >> text:2")).toBe(true);
    expect(app.shows("id:task-filter-failed >> text:0")).toBe(true);

    // "Waiting for you" includes the finished task T-2102 that still has an open decision
    await app.press("id:task-filter-blocked");
    await app.waitFor("text:/Merge PR #42\\?/");
    expect(app.shows("Fix login test")).toBe(true);
    expect(app.shows("Release Editor v0.2.7")).toBe(false);

    // "Done" narrows to done tasks
    await app.press("id:task-filter-done");
    await app.waitFor("Measure sidebar frames");
    expect(app.shows("Release Editor v0.2.7")).toBe(false);

    // "Failed" has none and offers Show all to bring everything back
    await app.press("id:task-filter-failed");
    await app.waitFor("id:task-filter-clear");
    await app.press("id:task-filter-clear");
    await app.waitFor("Release Editor v0.2.7");

    await app.type("id:task-search", "zzz");
    await app.press("id:task-filter-blocked");
    await app.waitFor("No tasks waiting for you match “zzz”.");
    await app.press("id:task-filter-clear");
    await app.waitFor("Release Editor v0.2.7");

    // Sort menu reorders by recently created
    await app.press("id:task-sort");
    await app.waitFor("id:task-sort-created");
    await app.press("id:task-sort-created");
    await app.waitFor("Release Editor v0.2.7");

    expect(asked.some((u) => u.includes("state=done"))).toBe(true);
    expect(asked.some((u) => u.includes("sort=created"))).toBe(true);
  });

  test("all tasks: opens filtered when entered with an initial state from Today", async () => {
    const nohostA = { id: "T-0097", title: "Test on Windows", agent: "noob", state: "nohost", needs: "os:windows", updated: ts(40) };
    const nohostB = { id: "T-0098", title: "Sign Windows installer", agent: "noob", state: "nohost", needs: "os:windows", updated: ts(35) };
    const app = await open("./App.tsx", {
      ...phone,
      network: {
        ...hub([]),
        [`GET ${URL}/api/status`]: { body: { ...status, recent: [nohostA, nohostB, ...status.recent] } },
        [`GET ${URL}/api/tasks?*`]: (r: { url: string }) => {
          const st = new ParsedURL(r.url).searchParams.get("state");
          return { body: st === "waiting" ? { tasks: [nohostA, nohostB], total: 2 } : { tasks: [nohostA, nohostB], total: 2 } };
        },
      },
    });
    await app.waitFor("id:problem-nohost:os:windows");
    await app.press("id:problem-nohost:os:windows");
    await app.waitFor("id:task-history");
    await app.waitFor("text:2 in line");
    expect(app.shows("Test on Windows")).toBe(true);
    expect(app.shows("Sign Windows installer")).toBe(true);
  });

  test("all tasks: failed load shows error and Try again reloads", async () => {
    let calls = 0;
    const app = await open("./App.tsx", {
      ...phone,
      network: {
        ...hub([]),
        [`GET ${URL}/api/tasks?*`]: () => (++calls === 1 ? { status: 503, body: {} } : { body: { tasks: [{ id: "T-3001", title: "Recovered task", agent: "noob", state: "done", updated: ts(5) }], total: 1 } }),
      },
    });
    await go(app, "today");
    await toAllTasks(app);
    await app.waitFor("id:task-retry");
    expect(app.shows("Couldn’t load (503)")).toBe(true);
    await app.press("id:task-retry");
    await app.waitFor("Recovered task");
    expect(calls).toBe(2);
  });

  /** The server's list of `all()`, newest first, a page at a time. */
  const pages = (all: () => { state: string }[], asked: string[] = []) => (r: { url: string }) => {
    const p = new ParsedURL(r.url).searchParams, st = p.get("state") ?? "", offset = Number(p.get("offset"));
    asked.push(`${st}:${offset}+${p.get("limit")}`);
    const found = all().filter((t) => !st || (st === "waiting" ? t.state === "inbox" : t.state === st));
    return { body: { tasks: found.slice(offset, offset + Number(p.get("limit"))), total: found.length } };
  };
  const row = (i: number, state = "done") => ({ id: `T-${4000 + i}`, title: `Job ${i}`, agent: "noob", state, updated: ts(50) });

  test("all tasks: a filter that cannot be read shows neither the last filter's tasks nor its number", async () => {
    const all = Array.from({ length: 60 }, (_, i) => row(i));
    let down = true;
    const list = pages(() => all);
    const app = await open("./App.tsx", { ...phone, network: { ...hub([]), [`GET ${URL}/api/tasks?*`]: (r: { url: string }) => (down && r.url.includes("state=failed") ? { status: 503, body: {} } : list(r)) } });
    await toAllTasks(app);
    await app.waitFor("60 tasks");
    await app.press("id:task-filter-failed");
    await app.waitFor("Couldn’t load (503)");
    expect(app.shows("text:/60/")).toBe(false);
    expect(app.shows("text:Job 0")).toBe(false);
    down = false;
    await app.press("id:task-retry");
    await app.waitFor("id:task-empty");
    expect(app.shows("0 failed")).toBe(true);
  });

  test("all tasks: a task cancelled from the list is cancelled in it on the way back, with all that was loaded", async () => {
    const all = Array.from({ length: 70 }, (_, i) => row(i)), asked: string[] = [];
    all[60] = row(60, "inbox");
    const app = await open("./App.tsx", {
      ...phone, clock: {},
      network: {
        ...hub([]), [`GET ${URL}/api/tasks?*`]: pages(() => all, asked), [`GET ${URL}/api/tasks/get?*`]: () => ({ body: all[60] }),
        [`POST ${URL}/api/tasks/cancel`]: () => { all[60] = row(60, "cancelled"); return { body: { ok: true } }; },
      },
    });
    await toAllTasks(app);
    await app.press("id:task-more");
    await app.waitFor("label:T-4060 Job 60");
    await app.press("label:T-4060 Job 60");
    await app.waitFor("id:task-page");
    app.onDialog(() => "Cancel task");
    await app.press("id:task-page >> id:task-more");
    await app.press("id:cancel-task");
    await app.clock!.runFor(3000);
    await app.waitFor("id:restore-task");
    await app.press("id:back");
    await app.waitFor("id:task-history >> text:Cancelled");
    expect(app.shows("id:task-history >> text:Queued")).toBe(true); // the filter's name alone
    expect(app.shows("label:T-4069 Job 69")).toBe(true);
    expect(asked).toEqual([":0+50", ":50+50", ":0+70"]);
  });

  test("all tasks: a task that moves up while the list is read is still found, and nothing is left to load", async () => {
    let all = Array.from({ length: 70 }, (_, i) => row(i));
    const app = await open("./App.tsx", { ...wide, network: { ...hub([]), [`GET ${URL}/api/tasks?*`]: pages(() => all) } });
    await toAllTasks(app);
    await app.waitFor("Load more (20 left)");
    all = [all[69], ...all.slice(0, 69)];
    await app.press("id:task-more");
    await app.waitFor("label:T-4069 Job 69");
    expect(app.count("id:task-row")).toBe(70);
    expect(app.shows("text:/Load more/")).toBe(false);
  });
});
