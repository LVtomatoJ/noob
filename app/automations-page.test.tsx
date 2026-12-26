import { describe, expect, open, test } from "nsh/test";
import { settingsShown, type Automation, type SettingsView } from "./hub";
import { automationName } from "./pages/automations";
import { clockOf, everyOf, fleetClock, planOf } from "./pages/automation-time";

import { go, hub, STORAGE, URL } from "./testing";

const wide = { width: 1280, height: 860, platform: "macos" } as const;
const phone = { width: 390, height: 844, platform: "ios" } as const;
type Req = { url: string; body?: string | null };
type Row = Record<string, unknown> & { id: string };
const iso = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const run = (id: string, name: string, min: number, extra: Record<string, unknown> = {}): Row => ({ id, title: `${name} · run`, agent: "noob", state: "done", source: `routine:${name}`, updated: iso(min), summary: `Result of ${id}`, ...extra });
const routine = (a: Partial<Automation> & { name: string }): Automation => ({ every: "daily 09:00", enabled: true, task: true, prompt: `Do ${a.name}`, clis: ["claude"], clis_own: null, autonomy: "assisted", autonomy_own: null, ...a });

/** The Worker and a primary that has not reported back: a save changes `current` only, a run waits for `runs` or `said`. */
function server(o: { routines?: Automation[]; current?: Record<string, unknown>; tasks?: Row[]; active?: Row[]; recent?: Row[]; effective?: Record<string, unknown> } = {}) {
  const s = { puts: [] as any[], asked: [] as string[], limits: [] as number[], tasks: o.tasks ?? [], said: [] as unknown[], fail: false, runFails: 0, historyFails: 0, cancelled: [] as string[], queued: false };
  let view = { current: o.current ?? {}, effective: { autonomy: "assisted", clis: ["claude"], max_parallel: 2, routines: o.routines ?? [], ...o.effective }, options: { clis: [["claude"], ["codex"]], autonomy: ["onboarding", "assisted", "autonomous"] } };
  const deep = (a: any, b: any): any => { const n = { ...a }; for (const [k, v] of Object.entries(b)) n[k] = v && typeof v === "object" && !Array.isArray(v) ? deep(n[k] ?? {}, v) : v; return n; };
  const network = {
    ...hub([]),
    [`GET ${URL}/api/feed`]: { body: { events: [{ id: "e0", ts: iso(60), from: "hub", kind: "notice", text: "hello" }] } },
    [`GET ${URL}/api/feed?*`]: () => ({ body: { events: s.said } }),
    [`GET ${URL}/api/status`]: { body: { tasks: {}, active: o.active ?? [], recent: o.recent ?? [], decisions: [], hosts: [], hub: { online: true } } },
    [`GET ${URL}/api/channels`]: { body: { channels: [{ slug: "website", name: "Website", goal: "Launch", status: "active", created: iso(9), last_activity: iso(9), stale: false, count: 0, items: [] }] } },
    [`GET ${URL}/api/settings`]: () => ({ body: view }),
    [`PUT ${URL}/api/settings`]: (r: Req) => {
      if (s.fail) return { status: 503, body: { error: "try again" } };
      const patch = JSON.parse(r.body!);
      s.puts.push(patch);
      view = { ...view, current: deep(view.current, patch) };
      return { body: view };
    },
    [`GET ${URL}/api/tasks?*`]: (r: Req) => {
      const name = decodeURIComponent(r.url.match(/routine=([^&]*)/)?.[1] ?? ""), limit = Number(r.url.match(/limit=(\d+)/)?.[1]);
      if (s.historyFails) return { status: s.historyFails, body: {} };
      const all = s.tasks.filter((t) => String(t.source).endsWith(`routine:${name}`) || (!!t.parent && r.url.includes("followups=1")));
      s.limits.push(limit);
      return { body: { tasks: all.slice(0, limit), total: all.length } };
    },
    [`POST ${URL}/api/tasks/cancel`]: (r: Req) => { s.cancelled.push(JSON.parse(r.body!).id); return { body: { ok: true } }; },
    [`GET ${URL}/api/tasks/get?*`]: (r: Req) => ({ body: { ...[...s.tasks, ...o.active ?? [], ...o.recent ?? []].find((t) => r.url.includes(t.id)), runs: [] } }),
    [`POST ${URL}/api/routines/run`]: (r: Req) => { if (s.runFails) return { status: s.runFails, body: {} }; s.asked.push(JSON.parse(r.body!).name); return { body: { ok: true, queued: s.queued } }; },
  };
  return { s, network };
}
const visit = async (size: typeof wide | typeof phone, network: ReturnType<typeof server>["network"], ...presses: string[]) => {
  const app = await open("./App.tsx", { storage: STORAGE, network, ...size });
  await go(app, "automations");
  for (const p of presses) { await app.waitFor(p); await app.press(p); }
  return app;
};

describe("schedules and names", () => {
  test("every schedule the primary runs is read and written back; any other stays as it is", () => {
    for (const e of ["15m", "2h", "1d", "daily 09:00", "weekdays 18:30", "weekly FRI 17:00"]) expect(everyOf(planOf(e))).toBe(e);
    expect(everyOf(planOf("hourly"))).toBe("1h");
    expect(everyOf(planOf("daily 9:05"))).toBe("daily 09:05");
    expect(everyOf(planOf("weekly friday 17:00"))).toBe("weekly FRI 17:00");
    for (const e of ["1hr", "daily", "daily 25:00", "weekly XYZ 09:00", "weekly FRIDAYX 09:00", "0h", "0 9 * * *"]) expect([planOf(e).kind, everyOf(planOf(e))]).toEqual(["other", e]);
  });
  test("the first run and the next eight days use the fleet clock, even across a weekend or a clock change", () => {
    const c = fleetClock("Asia/Shanghai"), fri = Date.parse("2026-12-25T01:00:00Z");
    expect(c.at(fri, fri).label).toBe("Today 09:00");
    const weekly = c.following("weekly FRI 09:00", fri);
    expect(weekly).toBe(fri + 7 * 86400000);
    expect(c.ahead("weekly FRI 09:00", weekly, fri).map((x) => x.time)).toEqual(["", "", "", "", "", "", "", "09:00"]);
    const weekdays = c.following("weekdays 09:00", fri);
    expect(c.ahead("weekdays 09:00", weekdays, fri).map((x) => x.time)).toEqual(["", "", "", "09:00", "09:00", "09:00", "09:00", "09:00"]);
    expect(c.ahead("1m", c.following("1m", fri), fri).map((x) => x.time)).toEqual(["09:01", ...Array(7).fill("00:00")]);
    expect(fleetClock("America/New_York").following("daily 09:00", Date.parse("2026-03-07T14:00:00Z"))).toBe(Date.parse("2026-03-08T13:00:00Z"));
  });
  test("a time is taken the way people type it", () => {
    expect(["9", "930", "9：30", " 09:30 ", "0930", "23:59"].map(clockOf)).toEqual(["09:00", "09:30", "09:30", "09:30", "09:30", "23:59"]);
    expect(["", "9:3", "24:00", "12:60", "noon"].map(clockOf)).toEqual(["", "", "", "", ""]);
    expect(everyOf({ ...planOf("weekly MON 09:00"), time: "9:" + "x" })).toBe("");
  });
  test("a name comes from the description, in any script, and is never one in use or one the primary gives a meaning to", () => {
    expect(automationName("Check: broken links!", () => false)).toBe("check-broken-links");
    expect(automationName("检查网站死链", () => false)).toBe("检查网站死链");
    expect(automationName("Links", (n) => ["links", "links-2"].includes(n))).toBe("links-3");
    expect(["Learn", "Daily report", "Evolve", "General"].map((d) => automationName(d, () => false))).toEqual(["my-learn", "my-daily-report", "my-evolve", "my-general"]);
    expect(automationName("!!!", () => false)).toBe("automation");
  });
  test("saved settings: a reset automation shows, and a new schedule hides the old next run", () => {
    const view = (current: Record<string, unknown>) => settingsShown({ current, effective: { autonomy: "assisted", max_parallel: 1, routines: [routine({ name: "a", next: iso(-60) })] }, options: { clis: [], autonomy: [] } } as SettingsView).effective.routines;
    expect(view({ routines: { a: null, gone: null } }).map((r) => [r.name, r.every, !!r.next])).toEqual([["a", "daily 09:00", true]]);
    expect(view({ routines: { a: { every: "2h" } } }).map((r) => [r.every, r.next])).toEqual([["2h", undefined]]);
  });
});

describe("the list", () => {
  test("what is on comes first, what is off below; the switch saves and moves it, and says when it could not", async () => {
    const { s, network } = server({ routines: [routine({ name: "links", desc: "Broken links" }), routine({ name: "old", desc: "Old one", enabled: false }), routine({ name: "usage", desc: "Usage numbers", task: false, prompt: undefined })],
      effective: { slack: { state: "off", received: 0, replied: 0, waiting: 0, rules: { enabled: false, channels: [], daily_limit: 10, signature: "" } } } });
    const app = await visit(wide, network);
    await app.waitFor("id:automations-off");
    expect(app.count("id:automations-own")).toBe(1);
    await app.press("id:switch-links");
    await app.waitUntil(() => s.puts.length === 1);
    expect(s.puts[0]).toEqual({ routines: { links: { enabled: false } } });
    await app.waitFor("text:/Nothing runs by itself yet/");
    s.fail = true;
    await app.press("id:switch-old");
    await app.waitFor("id:problem");
    await app.waitFor("text:/Nothing runs by itself yet/"); // it is still off
    await app.press("id:event-slack");
    await app.waitFor("id:slack-enabled");
  });
});

describe("one automation", () => {
  test("a new one is saved under a free name and opens", async () => {
    const { s, network } = server({ routines: [routine({ name: "links" })], current: { routines: { "links-2": { removed: true } } } });
    const app = await visit(wide, network, "id:new-automation");
    await app.waitFor("id:automation-create");
    expect(app.enabled("id:automation-create")).toBe(false);
    await app.type("id:automation-desc", "Links");
    await app.type("id:automation-prompt", "Check every page.");
    await app.press("id:kind-weekly");
    await app.press("id:day-FRI");
    await app.clear("id:schedule-time");
    expect(app.enabled("id:automation-create")).toBe(false);
    await app.type("id:schedule-time", "1730");
    await app.press("id:automation-project"); await app.press("id:project-website");
    await app.press("id:automation-create");
    await app.waitUntil(() => s.puts.length === 1);
    expect(s.puts[0]).toEqual({ routines: { "links-3": { desc: "Links", prompt: "Check every page.", every: "weekly FRI 17:30", enabled: true, project: "website" } } });
    await app.waitFor("id:runs");
    expect(app.shows("text:/Every Fri 17:30/")).toBe(true);
    await app.waitFor("id:automation-links-3");
  });

  test("a new schedule and text wait for Save; what could not be saved is not lost", async () => {
    const { s, network } = server({ routines: [routine({ name: "links" })] });
    const app = await visit(wide, network, "id:automation-links");
    await app.waitFor("id:schedule-kind");
    await app.press("id:schedule-kind"); await app.press("id:kind-every");
    await app.press("id:schedule-n-inc");
    expect(s.puts).toEqual([]);
    await app.press("id:save-schedule");
    await app.waitUntil(() => s.puts.length === 1);
    expect(s.puts[0]).toEqual({ routines: { links: { every: "2h" } } });
    await app.waitUntil(() => !app.shows("id:save-schedule"));
    s.fail = true;
    await app.type("id:automation-prompt", " And images.");
    await app.press("id:save-content");
    await app.waitFor("id:problem");
    expect(app.value("id:automation-prompt")).toBe("Do links And images.");
    s.fail = false;
    await app.press("id:save-content");
    await app.waitUntil(() => s.puts.length === 2);
    expect(s.puts[1]).toEqual({ routines: { links: { prompt: "Do links And images." } } });
    await app.waitUntil(() => !app.shows("id:save-content"));
    // it must keep a text: without one the primary drops it
    await app.clear("id:automation-prompt");
    await app.waitFor("id:save-content");
    expect(app.enabled("id:save-content")).toBe(false);
  });

  test("what is being written outlasts leaving the page, in a new one too", async () => {
    const { s, network } = server({ routines: [routine({ name: "links" })] });
    const app = await visit(wide, network, "id:automation-links");
    await app.waitFor("id:automation-prompt");
    await app.type("id:automation-prompt", " And images.");
    await go(app, "projects");
    await go(app, "automations");
    await app.waitFor("id:save-content");
    expect(app.value("id:automation-prompt")).toBe("Do links And images.");
    await app.press("id:discard-content");
    await app.waitUntil(() => app.value("id:automation-prompt") === "Do links");
    await app.press("id:new-automation");
    await app.type("id:automation-desc", "Prices");
    await app.type("id:automation-prompt", "Compare them.");
    await app.press("id:automation-new-close");
    await app.press("id:new-automation");
    expect([app.value("id:automation-desc"), app.value("id:automation-prompt")]).toEqual(["Prices", "Compare them."]);
    app.onDialog((d) => (d.title === "Discard what you typed?" ? "Discard" : null));
    await app.press("id:automation-discard");
    await app.waitFor("id:automations-on");
    await app.press("id:new-automation");
    expect(app.value("id:automation-desc")).toBe("");
    expect(s.puts).toEqual([]);
  });

  test("one Noob ships is called what the app's language calls it, until the owner names it", async () => {
    const { s, network } = server({ routines: [routine({ name: "evolve", desc: "从近 7 天的工作里学习改进", titles: { en: "Learn from the last 7 days", zh: "从近 7 天的工作里学习改进" } }), routine({ name: "focus-check", desc: "我的重点" })] });
    const app = await visit(wide, network, "id:automation-evolve");
    await app.waitFor("id:automation-desc");
    expect(app.value("id:automation-desc")).toBe("Learn from the last 7 days");
    expect(app.shows("id:save-content")).toBe(false);
    // touched and left as it was, it is still Noob's own, in any language
    await app.type("id:automation-desc", " ");
    await app.type("id:automation-prompt", " Really.");
    await app.press("id:save-content");
    await app.waitUntil(() => s.puts.length === 1);
    expect(s.puts[0]).toEqual({ routines: { evolve: { prompt: "Do evolve Really." } } });
    await app.waitUntil(() => app.value("id:automation-desc") === "Learn from the last 7 days");
    await app.type("id:automation-desc", " of work");
    await app.press("id:save-content");
    await app.waitUntil(() => s.puts.length === 2);
    expect(s.puts[1]).toEqual({ routines: { evolve: { desc: "Learn from the last 7 days of work" } } });
    // named: also while the primary has not reported it yet
    await app.waitUntil(() => !app.shows("id:save-content"));
    expect(app.value("id:automation-desc")).toBe("Learn from the last 7 days of work");
    await app.press("id:automation-focus-check");
    await app.waitUntil(() => app.value("id:automation-desc") === "我的重点");
  });

  test("says that a run waits for approval only where the primary would make it wait", async () => {
    // needsApproval in src/autonomy.ts: its own level, else its project's, else that of all work; housekeeping never waits
    const { network } = server({ effective: { autonomy: "onboarding" }, current: { autonomy: { areas: { website: "assisted" } } },
      routines: [routine({ name: "links", project: "" }), routine({ name: "site", project: "website" }), routine({ name: "own", autonomy_own: "assisted" }), routine({ name: "looks", readonly: true }), routine({ name: "evolve" }), routine({ name: "workflow-coach" }), routine({ name: "learn-me", each: true, prompt: undefined })] });
    const app = await visit(wide, network);
    const waits: Record<string, boolean> = {};
    for (const name of ["links", "site", "own", "looks", "evolve", "workflow-coach", "learn-me"]) {
      await app.press(`id:automation-${name}`);
      await app.waitFor("id:limits");
      waits[name] = app.shows("text:/waits for your approval/");

    }
    expect(waits).toEqual({ links: true, site: false, own: false, looks: false, evolve: false, "workflow-coach": false, "learn-me": false });
  });

  test("runs: those with nothing to do can be hidden, earlier ones load", async () => {
    const { s, network } = server({ routines: [routine({ name: "links" })], tasks: [...Array(8)].map((_, i) => run(`T-000${i}`, "links", i * 60, i % 2 ? { quiet: true, summary: "Nothing new." } : {})) });
    const app = await visit(wide, network, "id:automation-links");
    await app.waitFor("id:more-runs");
    expect([app.count("id:task-row"), app.count("Nothing new.")]).toEqual([3, 2]);
    await app.press("id:toggle-quiet");
    expect([app.count("id:task-row"), app.count("Nothing new.")]).toEqual([3, 0]);
    await app.press("id:more-runs");
    await app.waitUntil(() => app.count("id:task-row") === 4);
    expect(s.limits).toEqual([5, 25]);
    expect(app.shows("id:more-runs")).toBe(false);
  });

  test("run now: the primary’s reason shows, and so does a call that failed", async () => {
    const { s, network } = server({ routines: [routine({ name: "links" })] });
    const app = await visit(wide, network, "id:automation-links", "id:run-now");
    await app.waitUntil(() => s.asked.length === 1);
    expect(s.asked).toEqual(["links"]);
    await app.waitFor("text:/Asked the primary/");
    s.said.push({ id: "e9", ts: iso(0), from: "hub", kind: "system", text: "自动化 links 没有启动：T-0120 还在排队或运行" });
    await app.waitFor("Not started: T-0120 还在排队或运行", { timeout: 9000 });
    s.runFails = 500;
    await app.press("id:run-now");
    await app.waitFor("text:/Not started: The server answered 500/");
  });

  test("run now in the demo: the run appears by itself", async () => {
    const app = await open("./App.tsx", { storage: { "hub.url": "http://demo", "hub.token": "demo", "hub.notifyAsked": "1" }, ...wide });
    for (const p of ["id:nav-automations", "id:automation-links"]) { await app.waitFor(p); await app.press(p); }
    await app.waitFor("text:/It has not run yet/");
    await app.press("id:run-now");
    await app.waitFor("id:task-row");
    await app.waitFor("Queue another run");
    await app.press("id:run-now");
    await app.waitFor("Queued");
    expect(app.enabled("id:run-now")).toBe(false);
    await app.waitUntil(() => app.count("id:task-row") === 2);
  });

  test("a shipped one goes back to its original and stays off; only an own one can be deleted, after asking", async () => {
    const { s, network } = server({ routines: [routine({ name: "triage", builtin: true, enabled: false, prompt: "My words" }), routine({ name: "mine", custom: true })], current: { routines: { triage: { prompt: "My words", enabled: false } } } });
    const app = await visit(wide, network, "id:automation-triage");
    await app.waitFor("id:reset");
    expect(app.count("id:remove")).toBe(0);
    app.onDialog((d) => (d.title === "Go back to the original?" ? "Go back" : null));
    await app.press("id:reset");
    await app.waitUntil(() => s.puts.length === 2);
    expect(s.puts).toEqual([{ routines: { triage: null } }, { routines: { triage: { enabled: false } } }]);
    await app.waitUntil(() => !app.shows("id:reset"));
    await app.waitFor("text:/The original shows here once/"); // the primary has not reported it yet
    await app.press("id:automation-mine");
    await app.waitFor("id:remove");
    app.onDialog(() => "Cancel");
    await app.press("id:remove");
    expect(s.puts.length).toBe(2);
    app.onDialog(() => "Delete");
    await app.press("id:remove");
    await app.waitUntil(() => s.puts.length === 3);
    expect(s.puts[2]).toEqual({ routines: { mine: { removed: true } } });
    await app.waitFor("id:automations-off");
    expect(app.count("id:automation-mine")).toBe(0);
  });
});
