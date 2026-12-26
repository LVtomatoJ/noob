// All tasks: what is going on now, status filters, waiting-for-you with open questions, debounced search, pagination on scroll, and task rows.
import { describe, expect, open, test } from "nsh/test";
import { URL as ParsedURL } from "url";
import { countTasksByFilter, foldRuns, resultLine, taskMatchesQuery } from "./pages/history";
import { go, hub, status, STORAGE, ts, URL } from "./testing";

type App = Awaited<ReturnType<typeof open>>;
const wide = { storage: STORAGE, width: 1280, height: 860, platform: "macos" as const };
const phone = { storage: STORAGE, width: 390, height: 844, platform: "ios" as const };
/** Nothing runs, so that the list is all there is. */
const calm = { [`GET ${URL}/api/status`]: { body: { ...status, active: [] } } };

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

  test("resultLine reads as a sentence: no addresses, and plain words for a run that broke off", () => {
    expect(resultLine("https://github.com/acme/shop/pull/1042 opened: the cart keeps its prices after a reload.")).toBe("shop#1042 opened: the cart keeps its prices after a reload.");
    expect(resultLine("Answered in https://github.com/acme/shop/issues/977#issuecomment-4820011733 and closed it.")).toBe("Answered in shop#977 and closed it.");
    expect(resultLine("The nightly build is green (https://ci.example.com/runs/88213/logs).")).toBe("The nightly build is green.");
    expect(resultLine("https://status.example.com/incidents/77 ：三台机器都恢复了")).toBe("三台机器都恢复了");
    expect(resultLine('agent returned no result block (exit 1): {"type":"result","is_error":true}')).toBe("It stopped without a result");
    expect(resultLine("agent returned no result block. tail: read ECONNRESET")).toBe("The AI service could not be reached");
    expect(resultLine("agent returned no result block. tail: Added logging to the importer, see https://github.com/acme/shop/pull/1042")).toBe("Added logging to the importer, see shop#1042");
    for (const status of ["done", "waiting", "needs_decision", "delegated"]) expect(resultLine(`(${status}, no summary)`)).toBe("");
    expect(resultLine()).toBe("");
  });

  test("foldRuns makes one row of an automation's runs that ended the same way, and leaves everything else alone", () => {
    const t = (id: string, title: string, state: string, source?: string) => ({ id, title, agent: "noob", state, source });
    const lines = foldRuns([
      t("T-9", "Watch the inbox", "done", "routine:inbox"), t("T-8", "Fix the cart", "done"), t("T-7", "Watch the inbox", "failed", "routine:inbox"),
      t("T-6", "Watch the inbox", "done", "approved:routine:inbox"), t("T-5", "Fix the cart", "done"), t("T-4", "Watch the inbox", "active", "routine:inbox"),
      t("T-3", "Watch the inbox", "done", "routine:inbox"),
    ], (x) => x.id === "T-3");
    expect(lines.map((l) => l.runs.map((x) => x.id))).toEqual([["T-9", "T-6"], ["T-8"], ["T-7"], ["T-5"], ["T-4"], ["T-3"]]);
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
    await app.waitFor("Show earlier ones");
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
    await app.waitFor("1 found");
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
    expect(app.shows("1 found")).toBe(false);
  });

  // Inherited from chat.test.tsx: "all tasks: each row reads the state and the latest result under its title"
  test("all tasks: each row reads the state and the latest result under its title", async () => {
    const tasks = [
      { id: "T-2001", title: "Release Editor v0.2.7", agent: "noob", state: "active", updated: ts(1) },
      { id: "T-2002", title: "Review #5767 input method prefix", agent: "noob", state: "blocked", updated: ts(8), summary: "Asked the author to keep start internal; the fix stays, the public API does not change." },
      { id: "T-2003", title: "Fix ScrollView blank space after a taller window", agent: "noob", state: "done", updated: ts(30), summary: "Opened PR #5771: the offset is clamped again whenever the viewport grows." },
      { id: "T-2004", title: "Windows Input shows boxes for Chinese typed via WM_CHAR", agent: "noob", state: "failed", updated: ts(90), summary: "agent returned no result block (exit 1): {\"type\":\"result\"}" },
      { id: "T-2005", title: "Triage new issues", agent: "noob", state: "inbox", updated: ts(120), summary: "Stopped halfway: 12 of 40 are sorted." },
      { id: "T-2007", title: "Sign the Windows installer", agent: "noob", state: "nohost", needs: "os:windows", updated: ts(130) },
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
      await app.waitFor("id:task-history >> text:/^Needs your decision · Asked the author/");
      expect(app.shows("id:task-history >> text:It stopped without a result")).toBe(true);
      expect(app.shows("text:/no result block/")).toBe(false);
      expect(app.shows("id:task-history >> text:Cancelled")).toBe(true);
      expect(app.shows("id:task-history >> text:Stopped halfway: 12 of 40 are sorted.")).toBe(true); // the clock says that it is queued
      expect(app.shows("id:task-history >> text:/^Waiting for .*Windows/")).toBe(true);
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
        [`GET ${URL}/api/status`]: { body: { ...withDecision, active: [tasks[0]] } },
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

    // A number only where it says something: 1 running and 1 waiting for you (the done task T-2102!), no zeros, no totals
    expect(["all", "active", "waiting", "blocked", "failed", "done"].map((id) => app.accessibility(`id:task-filter-${id}`)!.label))
      .toEqual(["All", "Running 1", "Queued", "For you 1", "Failed", "Done"]);
    expect(app.shows("id:task-filters >> text:0")).toBe(false);

    // "Waiting for you" includes the finished task T-2102 that still has an open decision
    await app.press("id:task-filter-blocked");
    await app.waitFor("id:task-history >> text:/Merge PR #42\\?/");
    expect(app.shows("id:task-history >> text:Fix login test")).toBe(true);
    expect(app.shows("id:task-history >> text:Release Editor v0.2.7")).toBe(false);

    // "Done" narrows to done tasks
    await app.press("id:task-filter-done");
    await app.waitFor("id:task-history >> text:Measure sidebar frames");
    expect(app.shows("id:task-history >> text:Release Editor v0.2.7")).toBe(false);

    // "Failed" has none and offers Show all to bring everything back
    await app.press("id:task-filter-failed");
    await app.waitFor("id:task-filter-clear");
    await app.press("id:task-filter-clear");
    await app.waitFor("id:task-history >> text:Release Editor v0.2.7");

    await app.type("id:task-search", "zzz");
    await app.press("id:task-filter-blocked");
    await app.waitFor("No tasks waiting for you match “zzz”");
    await app.press("id:task-filter-clear");
    await app.waitFor("id:task-history >> text:Release Editor v0.2.7");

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
    await app.waitFor("text:Job 0");
    await app.press("id:task-filter-failed");
    await app.waitFor("Couldn’t load (503)");
    expect(app.shows("text:/60|46/")).toBe(false);
    expect(app.shows("text:Job 0")).toBe(false);
    down = false;
    await app.press("id:task-retry");
    await app.waitFor("id:task-empty");
    expect(app.shows("No failed tasks")).toBe(true);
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
    await app.waitFor("text:Job 60");
    await app.press("text:Job 60");
    await app.waitFor("id:task-page");
    app.onDialog(() => "Cancel task");
    await app.press("id:task-page >> id:task-more");
    await app.press("id:cancel-task");
    await app.clock!.runFor(3000);
    await app.waitFor("id:restore-task");
    await app.press("id:back");
    await app.waitFor("id:task-history >> text:Cancelled");
    expect(app.count("id:task-history >> text:Queued")).toBe(1); // the filter's name alone
    expect(app.shows("text:Job 69")).toBe(true);
    expect(asked).toEqual([":0+50", ":50+50", ":0+70"]);
  });

  test("all tasks: a task that moves up while the list is read is still found, and nothing is left to load", async () => {
    let all = Array.from({ length: 70 }, (_, i) => row(i));
    const app = await open("./App.tsx", { ...wide, network: { ...hub([]), ...calm, [`GET ${URL}/api/tasks?*`]: pages(() => all) } });
    await toAllTasks(app);
    await app.waitFor("Show earlier ones");
    all = [all[69], ...all.slice(0, 69)];
    await app.press("id:task-more");
    await app.waitFor("text:Job 69");
    expect(app.count("id:task-row")).toBe(70);
    expect(app.shows("id:task-more")).toBe(false);
  });

  // ------------------------------------------------ at the size of a real hub: thousands of tasks, dozens a day
  const NOON = new Date(2026, 11, 26, 12).getTime();
  const at = (min: number) => new Date(NOON - min * 60_000).toISOString();
  type Item = { id: string; title: string; agent: string; state: string; updated: string; summary?: string; source?: string; quiet?: boolean; started?: string; host?: string };
  /** A server that counts every filter itself, a page at a time. */
  const big = (all: Item[], counts: Record<string, number>, now: object = {}) => ({
    ...hub([]), [`GET ${URL}/api/status`]: { body: { ...status, active: [], decisions: [], recent: [], ...now } },
    [`GET ${URL}/api/tasks?*`]: (r: { url: string }) => {
      const p = new ParsedURL(r.url).searchParams, st = p.get("state") ?? "", q = p.get("q") ?? "", from = Number(p.get("offset"));
      const found = all.filter((t) => (!st || t.state === st || (st === "waiting" && t.state === "inbox")) && taskMatchesQuery(t, q));
      return { body: { tasks: found.slice(from, from + Number(p.get("limit"))), total: found.length, counts } };
    },
  });
  const COUNTS = { all: 48211, active: 1, waiting: 19, blocked: 0, done: 47980, failed: 211 };
  const running: Item = { id: "T-9001", title: "Move the checkout to the new payment form", agent: "noob", state: "active", updated: at(300), started: at(12), host: "linux-box" };
  const ended = (i: number, min: number): Item => ({ id: `T-${8000 - i}`, title: `Job ${i}`, agent: "noob", state: "done", updated: at(min), summary: `Result ${i}` });

  test("all tasks: the headline is about now, what runs stands on top, and today's number grows as the day is read", async () => {
    // 60 done today, 5 the day before: the first page ends in the middle of today
    const all = [running, ...Array.from({ length: 60 }, (_, i) => ended(i, i + 1)), ...Array.from({ length: 5 }, (_, i) => ended(100 + i, 1440 + i))];
    const app = await open("./App.tsx", { ...phone, clock: { time: NOON }, network: big(all, COUNTS, { active: [{ ...running, activity: { step: "Running the tests of the cart", at: at(1) } }] }) });
    await toAllTasks(app);
    await app.waitFor("1 running");
    expect(app.shows("19 in line · 49+ finished today")).toBe(true);
    expect(app.shows("text:/48211|47980/")).toBe(false); // lifetime totals say nothing
    expect(app.shows("id:task-under-way >> text:Move the checkout to the new payment form")).toBe(true);
    expect(app.shows("id:task-under-way >> text:/Running the tests of the cart/")).toBe(true);
    expect(app.count("text:Move the checkout to the new payment form")).toBe(1); // not again in its day
    await app.press("id:task-more");
    await app.waitFor("19 in line · 60 finished today");
    expect(app.shows("id:task-more")).toBe(false);
    // a filter says its own number
    await app.press("id:task-filter-failed");
    await app.waitFor("id:task-empty");
    expect(app.shows("id:task-under-way")).toBe(false);
  });

  test("all tasks: with nothing running the headline is what waits in line", async () => {
    const app = await open("./App.tsx", { ...wide, clock: { time: NOON }, network: big([ended(1, 5)], { ...COUNTS, active: 0 }) });
    await toAllTasks(app);
    await app.waitFor("id:task-history >> text:19 in line");
    expect(app.shows("id:task-history >> text:1 finished today")).toBe(true);
    expect(app.shows("id:task-under-way")).toBe(false);
  });

  /** All tasks with a list that is read once, and a status that moves on: what a page left open in a window goes through. */
  const left = async (all: Item[], counts: Record<string, number>, first: object, size: object = wide) => {
    let now = first, reads = 0;
    const net = big(all, counts), list = net[`GET ${URL}/api/tasks?*`] as (r: { url: string }) => object;
    const app = await open("./App.tsx", { ...size, clock: { time: NOON }, network: { ...net, [`GET ${URL}/api/tasks?*`]: (r: { url: string }) => { reads++; return list(r); }, [`GET ${URL}/api/status`]: () => ({ body: { ...status, active: [], decisions: [], recent: [], ...now } }) } });
    await toAllTasks(app);
    return { app, reads: () => reads, goes: async (next: object) => { now = next; await app.clock!.runFor(125_000); } };
  };
  const later = (min: number) => at(-min);
  const chip = (app: App, id: string) => app.accessibility(`id:task-filter-${id}`)!.label;

  test("all tasks: a task that starts after the list was read goes into its day when it ends, without another request", async () => {
    const page = await left([ended(1, 5)], { ...COUNTS, active: 0 }, {}), { app } = page;
    await app.waitFor("Job 1");
    await page.goes({ active: [{ ...running, started: later(1), updated: later(1) }] });
    await app.waitFor("id:task-under-way >> text:Move the checkout to the new payment form");
    await page.goes({ recent: [{ ...running, state: "failed", updated: later(3), runs: [{ ts: later(3), host: "linux-box", cli: "claude", status: "failed", summary: "The form has no test account" }] }] });
    await app.waitUntil(() => !app.shows("id:task-under-way"));
    expect(app.count("id:task-row")).toBe(2);
    expect(app.shows("id:task-row >> text:The form has no test account")).toBe(true);
    expect(app.layout("id:task-history >> text:Move the checkout to the new payment form")!.y).toBeLessThan(app.layout("id:task-history >> text:Job 1")!.y);
    expect(app.count("id:task-history >> text:Today")).toBe(1);
    expect(chip(app, "failed")).toBe("Failed 212");
    expect(page.reads()).toBe(1);
    // the status leaves out a run that found nothing to do: how it ended is on its own page
    await page.goes({ active: [{ ...running, id: "T-9002", title: "Watch the inbox", source: "routine:inbox", started: later(5), updated: later(5) }] });
    await app.waitFor("id:task-under-way >> text:Watch the inbox");
    await page.goes({});
    await app.waitUntil(() => !app.shows("id:task-under-way"));
    expect(app.shows("id:task-row >> text:Watch the inbox")).toBe(true);
    // nor does it name what ended a while ago for ever
    expect(app.shows("id:task-row >> text:The form has no test account")).toBe(true);
    expect(chip(app, "failed")).toBe("Failed 212");
    // a filter and a search show what the server found
    await app.press("id:task-filter-done");
    await app.waitUntil(() => page.reads() === 2 && app.shows("Job 1"));
    expect(app.count("id:task-row")).toBe(1);
  });

  test("all tasks: a queued task that starts is no longer in line, and has its result when it ends", async () => {
    const queued: Item = { ...running, state: "inbox", updated: at(9), started: undefined, host: undefined };
    const ends = { ...running, state: "done", updated: later(5), runs: [{ ts: later(5), host: "linux-box", cli: "claude", status: "done", summary: "All good" }] };
    // read in the list, or further down than the list was read
    for (const all of [[queued, ended(1, 20)], [...Array.from({ length: 60 }, (_, i) => ended(i, 1)), queued]]) {
      const page = await left(all, { ...COUNTS, active: 0, waiting: 1 }, { recent: [queued] }), { app } = page;
      await app.waitFor("id:task-history >> text:1 in line");
      expect(chip(app, "waiting")).toBe("Queued 1");
      await page.goes({ active: [{ ...running, started: later(1), updated: later(1) }] });
      await app.waitFor("id:task-history >> text:1 running");
      expect(app.shows("id:task-history >> text:1 in line")).toBe(false);
      expect([chip(app, "active"), chip(app, "waiting")]).toEqual(["Running 1", "Queued"]);
      await page.goes({ recent: [ends] });
      await app.waitUntil(() => !app.shows("id:task-under-way"));
      expect([chip(app, "active"), chip(app, "waiting")]).toEqual(["Running", "Queued"]);
      expect(app.shows("id:task-row >> text:All good")).toBe(true);
      expect(app.count("id:task-history >> text:Move the checkout to the new payment form")).toBe(1);
      expect(page.reads()).toBe(1);
    }
  });

  test("all tasks: the days stay one each and in order when a task from an earlier day ends", async () => {
    const long: Item = { ...running, title: "Long night job", updated: at(1000), started: at(1000) }, activity = { step: "Copying", at: at(1) };
    const page = await left([ended(1, 5), ended(2, 9), ended(3, 900), long, ended(4, 1100), ended(5, 1200)], COUNTS, { active: [{ ...long, activity }] }), { app } = page;
    await app.waitFor("id:task-under-way >> text:Long night job");
    await page.goes({ recent: [{ ...long, state: "done", updated: later(1), summary: "Copied" }] });
    await app.waitUntil(() => !app.shows("id:task-under-way"));
    for (const day of ["Today", "Yesterday"]) expect([day, app.count(`id:task-history >> text:${day}`)]).toEqual([day, 1]);
    const y = ["Long night job", "Job 1", "Job 2", "Job 3", "Job 4", "Job 5"].map((t) => app.layout(`id:task-history >> text:${t}`)!.y);
    expect(y).toEqual([...y].sort((a, b) => a - b));
  });

  test("all tasks: five-digit counts and larger text leave every filter whole on a small phone, and the last one can be reached", async () => {
    const counts = { all: 98211, active: 12, waiting: 10482, blocked: 1204, done: 75321, failed: 11192 };
    for (const fontScale of [1, 1.6]) {
      const app = await open("./App.tsx", { ...phone, width: 375, height: 667, fontScale, clock: { time: NOON }, network: big([ended(1, 5)], counts) });
      await toAllTasks(app);
      await app.waitFor("id:task-filter-waiting >> text:10482");
      const chips = ["all", "active", "waiting", "blocked", "failed", "done"].map((id) => app.layout(`id:task-filter-${id}`)!);
      for (const [i, c] of chips.entries()) {
        expect(c.y).toBe(chips[0].y); // one row
        expect(c.height).toBe(chips[0].height); // and one line each
        if (i) expect(c.x).toBeGreaterThanOrEqual(chips[i - 1].x + chips[i - 1].width + 8);
      }
      const word = app.layout("id:task-filter-waiting >> text:Queued")!, n = app.layout("id:task-filter-waiting >> text:10482")!;
      expect(n.x).toBeGreaterThanOrEqual(word.x + word.width);
      expect(n.x + n.width).toBeLessThanOrEqual(chips[2].x + chips[2].width);
      expect(chips[5].x + chips[5].width).toBeGreaterThan(375); // the row scrolls sideways
      await app.press("id:task-filter-done");
      await app.waitUntil(() => app.accessibility("id:task-filter-done")!.selected === true);
      await app.waitUntil(() => { const l = app.layout("id:task-filter-done")!; return l.x >= 0 && l.x + l.width <= 375; });
    }
  });

  test("all tasks: an automation's runs of a day are one row that opens in place; each run opens its task", async () => {
    const runs = [30, 60, 90].map((min, i): Item => ({ id: `T-${7100 - i}`, title: "Watch the support inbox", agent: "noob", state: "done", updated: at(min), source: "routine:inbox", quiet: i > 0, summary: i ? `Nothing new at ${i}` : "Answered 2 letters: https://github.com/acme/shop/issues/977" }));
    const broke: Item = { ...runs[0], id: "T-7050", state: "failed", updated: at(100), summary: "agent returned no result block (exit 1)", quiet: false };
    const before: Item = { ...runs[0], id: "T-7001", updated: at(1500), summary: "The run of the day before" };
    const app = await open("./App.tsx", {
      ...phone, clock: { time: NOON },
      network: { ...big([...runs, ended(1, 95), broke, before], COUNTS), [`GET ${URL}/api/tasks/get?*`]: { body: { ...runs[1], request: "Read the support inbox and answer what is simple", runs: [] } } },
    });
    await toAllTasks(app);
    await app.waitFor("id:task-fold");
    expect(app.count("id:task-fold")).toBe(1); // a failed run and another day's stay rows of their own
    expect(app.count("id:task-row")).toBe(3);
    expect(app.shows("id:task-fold >> text:3 runs · Answered 2 letters: shop#977")).toBe(true);
    await app.press("id:task-fold");
    await app.waitFor("Nothing new at 2");
    expect(app.shows("id:task-fold >> text:3 runs")).toBe(true);
    await app.press("Nothing new at 1");
    await app.waitFor("Read the support inbox and answer what is simple");
    await app.press("id:back");
    await app.waitFor("id:task-fold");
    expect(app.shows("Nothing new at 1")).toBe(true); // still open on the way back
    await app.press("id:task-fold");
    await app.waitUntil(() => !app.shows("Nothing new at 1"));
    // a search shows every run it finds
    await app.type("id:task-search", "support");
    await app.submit("id:task-search");
    await app.waitFor("5 found");
    expect(app.shows("id:task-fold")).toBe(false);
    expect(app.count("id:task-row")).toBe(5);
  });

  test("all tasks: a run called by its automation's id gets the automation's name, and a long title has two lines", async () => {
    let reads = 0;
    const run = { ...ended(1, 5), title: "inbox-watch · Tuesday", source: "routine:inbox-watch" };
    const long = "Compare the three delivery services on price, speed and returns, and say which one the shop should use from January on";
    const app = await open("./App.tsx", {
      ...phone, clock: { time: NOON },
      network: {
        ...big([run, { ...ended(2, 9), title: long }, { ...ended(3, 12), title: "Merge https://github.com/acme/shop/pull/1042" }], COUNTS),
        [`GET ${URL}/api/settings`]: () => { reads++; return { body: { current: {}, effective: { routines: [{ name: "inbox-watch", desc: "Watch the support inbox" }] } } }; },
        [`GET ${URL}/api/tasks/get?*`]: { body: { ...run, runs: [] } },
      },
    });
    await toAllTasks(app);
    await app.waitFor("Watch the support inbox · Tuesday");
    expect(reads).toBe(1);
    expect(app.shows("Merge shop#1042")).toBe(true);
    const one = app.layout("text:Merge shop#1042")!.height;
    expect(app.layout(`text:${long}`)!.height).toBe(one * 2);
    // its own page is called the same
    await app.press("text:Watch the support inbox · Tuesday");
    await app.waitFor("id:task-page");
    expect(app.shows("Watch the support inbox · Tuesday")).toBe(true);
    expect(app.shows("inbox-watch · Tuesday")).toBe(false);
  });

  test("all tasks: settings that cannot be read are asked for once, not again with every status or page", async () => {
    let reads = 0;
    const app = await open("./App.tsx", {
      ...phone, clock: { time: NOON },
      network: { ...big(Array.from({ length: 70 }, (_, i) => ({ ...ended(i, i + 1), title: `inbox-watch · run ${i}`, source: "routine:inbox-watch" })), COUNTS), [`GET ${URL}/api/settings`]: () => { reads++; return { status: 503, body: {} }; } },
    });
    await toAllTasks(app);
    await app.waitFor("inbox-watch · run 0"); // its id is all there is to say
    await app.press("id:task-more");
    await app.waitFor("inbox-watch · run 69");
    await app.press("id:task-filter-done");
    await app.waitFor("inbox-watch · run 0");
    await app.clock!.runFor(120_000);
    expect(reads).toBe(1);
  });
});
