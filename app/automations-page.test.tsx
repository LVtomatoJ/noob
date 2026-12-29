import { describe, expect, open, test } from "nsh/test";
import { needsLabel, settingsShown, timeOf, type Automation, type SettingsView } from "./hub";
import { automationName } from "./pages/automations";
import { zoneNote } from "./pages/automation-schedule";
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
  const s = { puts: [] as any[], asked: [] as string[], limits: [] as number[], tasks: o.tasks ?? [], said: [] as unknown[], fail: false, runFails: 0, loadFails: false, historyFails: 0, cancelled: [] as string[], queued: false, reads: 0, elsewhere: (_: Record<string, unknown>) => {} };
  let view = { current: o.current ?? {}, effective: { autonomy: "assisted", clis: ["claude"], max_parallel: 2, routines: o.routines ?? [], ...o.effective }, options: { clis: [["claude"], ["codex"]], autonomy: ["onboarding", "assisted", "autonomous"] } };
  const deep = (a: any, b: any): any => { const n = { ...a }; for (const [k, v] of Object.entries(b)) n[k] = v && typeof v === "object" && !Array.isArray(v) ? deep(n[k] ?? {}, v) : v; return n; };
  s.elsewhere = (patch) => { view = { ...view, current: deep(view.current, patch) }; }; // saved on another device
  const network = {
    ...hub([]),
    [`GET ${URL}/api/feed`]: { body: { events: [{ id: "e0", ts: iso(60), from: "hub", kind: "notice", text: "hello" }] } },
    [`GET ${URL}/api/feed?*`]: () => ({ body: { events: s.said } }),
    [`GET ${URL}/api/status`]: () => ({ body: { tasks: {}, active: o.active ?? [], recent: o.recent ?? [], decisions: [], hosts: [], hub: { online: true } } }),
    [`GET ${URL}/api/channels`]: { body: { channels: [{ slug: "website", name: "Website", goal: "Launch", status: "active", created: iso(9), last_activity: iso(9), stale: false, count: 0, items: [] }] } },
    [`GET ${URL}/api/settings`]: () => ++s.reads && s.loadFails ? { status: 503, body: { error: "temporarily unavailable" } } : { body: view },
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
    [`GET ${URL}/api/tasks/get?*`]: (r: Req) => ({ body: { ...[...s.tasks, ...(o.active ?? []), ...(o.recent ?? [])].find((t) => r.url.includes(t.id)), runs: [] } }),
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
    for (const day of ["friday", "FRI,"]) expect(everyOf(planOf(`weekly ${day} 17:00`))).toBe("weekly FRI 17:00");
    for (const e of ["1hr", "daily", "daily 25:00", "weekly XYZ 09:00", "0h", "0 9 * * *"]) expect([planOf(e).kind, everyOf(planOf(e))]).toEqual(["other", e]);
  });
  test("the first run and the next eight days use the fleet clock, even across a weekend or a clock change", () => {
    const c = fleetClock("Asia/Shanghai"), fri = Date.parse("2026-12-25T01:00:00Z");
    expect(c.at(fri, fri).label).toBe("Today 09:00");
    const weekly = c.following("weekly FRI 09:00", fri);
    expect(weekly).toBe(fri + 7 * 86400000);
    expect(c.ahead("weekly FRI 09:00", weekly, fri).map((x) => x.time)).toEqual(["", "", "", "", "", "", "", "09:00"]);
    const weekdays = c.following("weekdays 09:00", fri);
    expect(c.ahead("weekdays 09:00", weekdays, fri).map((x) => x.time)).toEqual(["", "", "", "09:00", "09:00", "09:00", "09:00", "09:00"]);
    expect(c.ahead("3d", c.following("3d", fri), fri).map((x) => x.time)).toEqual(["", "", "", "09:00", "", "", "09:00", ""]);
    expect(fleetClock("America/New_York").following("daily 09:00", Date.parse("2026-03-07T14:00:00Z"))).toBe(Date.parse("2026-03-08T13:00:00Z"));
  });
  test("a start that has gone by is worked out again, and claimed only where somebody can know it", () => {
    const c = fleetClock("Asia/Shanghai"), at = (hm: string) => Date.parse(`2026-12-26T${hm}:00+08:00`), now = at("21:33");
    const starts = (every: string, a: Partial<Automation>, online?: boolean) => { const ms = c.starts({ every, ...a }, now, online); return ms === undefined ? "" : c.at(ms, now).label; };
    const report = new Date(now - 40_000).toISOString(), ago = (min: number) => new Date(now - min * 60_000).toISOString();
    // the primary answers "now" for one that every machine starts by itself: its time is the schedule's
    expect([starts("daily 04:00", { next: report, last: ago(30_000), each: true }), starts("weekly MON 09:00", { next: report, each: true })]).toEqual(["Tomorrow 04:00", "Next Mon 09:00"]);
    // it has started, and the primary has not said so yet
    expect([starts("daily 21:32", { next: new Date(at("21:32")).toISOString() }), starts("daily 21:00", { next: new Date(at("21:00")).toISOString() })]).toEqual(["Today 21:32", "Tomorrow 21:00"]);
    expect([starts("30m", { last: ago(31), next: ago(1) }), starts("30m", { last: ago(70), next: ago(40) }), starts("12h", { last: ago(60), next: ago(-660) })]).toEqual(["Today 21:32", "Today 21:53", "Tomorrow 08:33"]);
    // another machine starts it, or nobody does
    expect([starts("2h", { next: report }), starts("1h", { each: true, last: ago(90), next: report }), starts("daily 04:00", { next: ago(-60) }, false), starts("1hr", { next: report })]).toEqual(["", "", "", ""]);
  });
  test("one the primary is about to start is due now, also for a time it slept through or was switched off over", () => {
    const c = fleetClock("Asia/Shanghai"), now = Date.parse("2026-12-26T14:00:00+08:00"), ago = (min: number) => new Date(now - min * 60_000).toISOString(), long = 16 * 1440 + 20;
    const starts = (every: string, a: Partial<Automation>, seen?: string) => { const ms = c.starts({ every, ...a }, now, true, seen); return ms === undefined ? "" : ms <= now ? "due" : c.at(ms, now).label; };
    const every = ["daily 09:00", "weekly THU 09:00", "1d", "12h", "1h"];
    expect(every.map((e) => starts(e, { last: ago(long), next: ago(0.5) }))).toEqual(every.map(() => "due"));
    expect(every.map((e) => starts(e, { last: ago(long) }))).toEqual(every.map(() => "due")); // switched on, and the primary has not answered yet
    expect(["daily 09:00", "1h"].map((e) => starts(e, { last: ago(20) }))).toEqual(["Tomorrow 09:00", "Today 14:40"]);
    // never started: the primary's own if it was made in the app or came with Noob
    expect([starts("2h", { custom: true, next: ago(0.5) }), starts("daily 10:00", { builtin: true, next: ago(0.5) }), starts("daily 10:00", { next: ago(0.5) })]).toEqual(["due", "due", "Tomorrow 10:00"]);
    // it said so a while ago: that start is over
    expect(["daily 09:00", "1h"].map((e) => starts(e, { last: ago(long), next: ago(10) }))).toEqual(["Tomorrow 09:00", "Today 14:40"]);
    // another machine starts it: the primary has no last start of it, only its runs are seen
    expect(["daily 09:00", "1h"].map((e) => starts(e, { next: ago(0.5) }, ago(20)))).toEqual(["Tomorrow 09:00", "Today 14:40"]);
  });
  test("whose clock it is stands there only where the two differ, not where a zone has another name", () => {
    const minutes = -new Date().getTimezoneOffset(), offset = (min: number) => `${min < 0 ? "-" : "+"}${String(Math.floor(Math.abs(min) / 60)).padStart(2, "0")}:${String(Math.abs(min) % 60).padStart(2, "0")}`;
    const other = minutes > 0 ? -180 : 180, far = fleetClock(offset(minutes + other));
    const steady = new Date(Date.now() + 8 * 86400000).getTimezoneOffset() === -minutes; // no clock change in the days shown
    expect([zoneNote(fleetClock(offset(minutes))), zoneNote(fleetClock())]).toEqual([steady ? "" : "By the primary machine’s clock", ""]);
    expect(zoneNote(far)).toBe(`By the primary machine’s clock, 3 h ${other > 0 ? "ahead of" : "behind"} here`);
    expect(fleetClock("Nowhere/Land").known).toBe(false);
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
  test("long instructions scroll with the page in both directions and open intact for editing", async () => {
    const prompt = Array.from({ length: 50 }, (_, i) => `Step ${i + 1}. Check the report and record the result.`).join("\n");
    const { s, network } = server({ routines: [routine({ name: "links", prompt })],
      tasks: Array.from({ length: 6 }, (_, i) => run(`T-${1000 + i}`, "links", i + 1)) });
    const app = await visit(wide, network, "id:automation-links");
    await app.waitFor("id:more-runs");
    const y = () => app.layout("id:content")!.y;
    await app.scroll("id:automation-scroll", y() - 250);
    const top = y();
    expect(app.shows("id:automation-prompt")).toBe(false);
    expect(app.texts("id:instructions")).toEqual([prompt]);
    await app.scroll("id:automation-scroll", 450);
    expect(y()).toBeLessThan(top - 300);
    expect(app.texts("id:instructions")).toEqual([prompt]);
    await app.scroll("id:automation-scroll", -450);
    expect(y()).toBeGreaterThan(top - 30);
    await app.press("id:edit-content");
    expect(app.value("id:automation-prompt")).toBe(prompt);
    expect(app.layout("id:automation-prompt")!.height).toBeLessThanOrEqual(wide.height / 2);
    await app.keyboard.press("x");
    expect(app.value("id:automation-prompt")).toBe(prompt + "x");
    await app.press("id:save-content");
    await app.waitFor("id:instructions");
    expect(app.texts("id:instructions")).toEqual([prompt + "x"]);
    expect(s.puts).toEqual([{ routines: { links: { prompt: prompt + "x" } } }]);
  });

  test("a longer update from another device cannot hide an unfinished edit", async () => {
    const { s, network } = server({ routines: [routine({ name: "links" })] });
    const app = await visit(wide, network, "id:automation-links");
    await app.waitFor("id:automation-prompt");
    await app.type("id:automation-prompt", " and images.");
    const changed = "Check all links and keep a record of every broken page. ".repeat(6).trim();
    s.elsewhere({ routines: { links: { prompt: changed } } });
    await app.press("id:save-content");
    await app.waitFor("id:content-changed");
    expect(app.value("id:automation-prompt")).toBe("Do links and images.");
    await app.press("id:discard-content");
    await app.waitFor("id:instructions");
    expect(app.texts("id:instructions")).toEqual([changed]);
    expect(s.puts).toEqual([]);
  });

  test("a new one is saved under a free name and opens", async () => {
    const { s, network } = server({ routines: [routine({ name: "links" })], current: { routines: { "links-2": { removed: true } } } });
    const app = await visit(wide, network, "id:new-automation");
    await app.waitFor("id:automation-create");
    expect(app.enabled("id:automation-create")).toBe(false);
    await app.type("id:automation-new >> id:automation-desc", "Links");
    await app.type("id:automation-new >> id:automation-prompt", "Check every page.");
    await app.press("id:kind-weekly");
    await app.press("id:day-FRI");
    await app.clear("id:automation-new >> id:schedule-time");
    expect(app.enabled("id:automation-create")).toBe(false);
    await app.type("id:automation-new >> id:schedule-time", "1730");
    await app.press("id:automation-new >> id:automation-project"); await app.press("id:project-website");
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

  test("a text changed on another device meanwhile is shown before the own one replaces it; another field is no reason to stop", async () => {
    const { s, network } = server({ routines: [routine({ name: "links", desc: "Links", custom: true })] });
    const app = await visit(wide, network, "id:automation-links");
    await app.waitFor("id:automation-prompt");
    await app.type("id:automation-prompt", " And images.");
    s.elsewhere({ routines: { links: { prompt: "Do links twice." } } });
    await app.press("id:save-content");
    await app.waitFor("id:content-changed");
    expect(app.shows("Do links twice.")).toBe(true);
    expect([s.puts, app.value("id:automation-prompt")]).toEqual([[], "Do links And images."]);
    await app.press("id:save-content");
    await app.waitUntil(() => s.puts.length === 1 && !app.shows("id:save-content"));
    expect([s.puts, app.shows("id:content-changed")]).toEqual([[{ routines: { links: { prompt: "Do links And images." } } }], false]);
    // the name alone: the instructions of the other device stay
    await app.type("id:automation-desc", " report");
    s.elsewhere({ routines: { links: { prompt: "Do links once." } } });
    await app.press("id:save-content");
    await app.waitUntil(() => s.puts.length === 2 && app.value("id:automation-prompt") === "Do links once.");
    expect(s.puts[1]).toEqual({ routines: { links: { desc: "Links report" } } });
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
    await app.type("id:automation-new >> id:automation-desc", "Prices");
    await app.type("id:automation-new >> id:automation-prompt", "Compare them.");
    await app.press("id:automation-new-close");
    await app.press("id:new-automation");
    expect([app.value("id:automation-new >> id:automation-desc"), app.value("id:automation-new >> id:automation-prompt")]).toEqual(["Prices", "Compare them."]);
    app.onDialog((d) => (d.title === "Discard what you typed?" ? "Discard" : null));
    await app.press("id:automation-discard");
    await app.waitFor("id:automations-on");
    await app.press("id:new-automation");
    expect(app.value("id:automation-new >> id:automation-desc")).toBe("");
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

  test("runs: those in a row with nothing to do are one row that opens, earlier ones load", async () => {
    const quiet = [2, 3, 4, 6, 7, 8, 9, 10, 11, 12, 13];
    const { s, network } = server({ routines: [routine({ name: "watch", every: "30m" })], tasks: [...Array(16)].map((_, i) => run(`T-10${i + 10}`, "watch", i * 30 + 9, quiet.includes(i) ? { quiet: true, summary: `No new alert, look ${i}.` } : {})) });
    const app = await visit(phone, network, "id:automation-watch");
    await app.waitFor("Nothing to do, 3 times");
    expect([app.count("id:task-row"), app.count("id:quiet-runs"), app.shows("text:/No new alert/")]).toEqual([2, 1, false]);
    await app.press("id:more-runs");
    await app.waitFor("Nothing to do, 8 times");
    expect([app.count("id:task-row"), app.count("id:quiet-runs"), app.shows("id:more-runs"), s.limits]).toEqual([5, 2, false, [5, 25]]);
    await app.press("id:quiet-runs >> text:Nothing to do, 8 times");
    await app.waitFor("No new alert, look 13.");
    expect([app.count("text:/No new alert/"), app.count("id:quiet-runs")]).toEqual([8, 1]);
  });

  test("a run in the list says its result in words and its time once; a phone names no machine", async () => {
    const link = "https://github.com/acme/docs-site/issues/4821", text = `The guide: ${link} (nine pages were missing) is **filled in**, see https://status.example.com/runs/8871?tab=all for \`check-links.sh\``;
    const tasks = [run("T-2001", "watch", 30, { summary: text, host: "studio", cli: "codex" }), run("T-2002", "watch", 95, { state: "failed", summary: undefined, title: "Watch" })];
    const { network } = server({ routines: [routine({ name: "watch", every: "30m" })], tasks });
    for (const size of [phone, wide]) {
      const app = await visit(size, network, "id:automation-watch");
      await app.waitFor("The guide: #4821 (nine pages were missing) is filled in, see status.example.com for check-links.sh");
      expect([app.shows("id:runs >> text:/studio.*Codex/"), app.shows("id:runs >> text:/ago/"), app.shows("id:task-row >> Failed")]).toEqual([size === wide, false, true]);
    }
  });

  test("the days are shown for a schedule that skips some, not for one that says the same about each", async () => {
    const { network } = server({ routines: ["30m", "12h", "1d", "daily 09:00", "3d", "weekdays 09:00", "weekly MON 09:00"].map((every, i) => routine({ name: `r${i}`, every, last: iso(20), next: iso(-10) })) });
    const app = await visit(wide, network), shown: boolean[] = [];
    for (let i = 0; i < 7; i++) { await app.press(`id:automation-r${i}`); await app.waitFor("id:automation-next"); shown.push(app.shows("id:next-days")); }
    expect(shown).toEqual([false, false, false, false, true, true, true]);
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

  test("run now: a run that came and went unseen does not hold the button for good", async () => {
    const o = { routines: [routine({ name: "links" })], tasks: [run("T-0001", "links", 60, { quiet: true, summary: "Old quiet one" })] };
    const { s, network } = server(o);
    const app = await open("./App.tsx", { ...wide, storage: STORAGE, network, clock: {} });
    await go(app, "automations");
    await app.waitFor("Old quiet one");
    await app.press("id:run-now");
    await app.waitFor("text:/Asked the primary/");
    await app.clock!.runFor(30_000);
    expect(app.enabled("id:run-now")).toBe(false); // the quiet one of before is not its answer
    s.tasks.unshift(run("T-0002", "links", 0, { quiet: true, summary: "New quiet one" }));
    await app.clock!.runFor(100_000);
    await app.waitFor("Nothing to do, 2 times"); // the new one stands with the old one
    expect([app.enabled("id:run-now"), app.shows("id:requested")]).toEqual([true, false]);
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
    expect([app.count("id:remove"), app.count("id:automation-desc")]).toEqual([0, 0]);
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

describe("a switch that was not saved", () => {
  test("going back to the original does not leave a stopped one able to run in silence", async () => {
    const { s, network } = server({ routines: [routine({ name: "triage", builtin: true, enabled: false, prompt: "My words" })], current: { routines: { triage: { prompt: "My words", enabled: false } } } });
    const save = network[`PUT ${URL}/api/settings`] as (r: Req) => any;
    let refused = 0;
    const app = await visit(wide, { ...network, [`PUT ${URL}/api/settings`]: (r: Req) => (r.body!.includes('"enabled":false') && refused++ < 1 ? { status: 503, body: {} } : save(r)) }, "id:automation-triage");
    const asked: string[] = [];
    app.onDialog((d) => { asked.push(d.title!); return d.title === "Go back to the original?" ? "Go back" : "Try again"; });
    await app.waitFor("id:reset");
    await app.press("id:reset");
    await app.waitUntil(() => s.puts.length === 2);
    expect(asked).toEqual(["Go back to the original?", "The switch was not saved"]);
    expect(s.puts).toEqual([{ routines: { triage: null } }, { routines: { triage: { enabled: false } } }]);
  });
});

describe("what starts next", () => {
  test("the ruler groups one minute, keeps adjacent minutes apart and never runs or saves while browsing", async () => {
    const time = new Date(2026, 11, 26, 10, 27).getTime();
    const at = (min: number, sec = 0) => new Date(time + min * 60_000 + sec * 1000).toISOString();
    const first = Math.floor(time / 60_000) + 6;
    const { s, network } = server({
      routines: [
        routine({ name: "off", next: at(6), enabled: false }), routine({ name: "own", next: at(6), task: false }),
        routine({ name: "backup", next: at(7) }), routine({ name: "links", next: at(6) }),
        routine({ name: "build", next: at(6, 39) }), routine({ name: "audit", next: at(6, 2) }),
        ...[12, 25, 30, 50].map((min) => routine({ name: `m${min}`, next: at(min) })),
      ],
      active: [run("T-0042", "audit", 3, { state: "active" })],
    });
    const app = await open("./App.tsx", { ...phone, width: 402, storage: STORAGE, network, clock: { time } });
    await go(app, "automations");
    await app.waitFor("id:running-T-0042");
    const reads = s.reads;
    expect(app.accessibility(`id:time-${first}`)!.label).toBe("Today 10:33, 3 scheduled");
    const a = app.layout(`id:time-${first}`)!, b = app.layout(`id:time-${first + 1}`)!;
    expect(a.width).toBeGreaterThanOrEqual(44);
    expect(b.x).toBeGreaterThanOrEqual(a.x + a.width - 1);
    await app.drag("id:time-ruler", { x: -76, y: 0 });
    await app.waitFor("id:scheduled-links");
    expect(["audit", "build", "off", "own", "backup"].map((name) => app.shows(`id:scheduled-${name}`))).toEqual([true, true, false, false, false]);
    await app.press(`id:time-${first + 1}`);
    await app.waitFor("id:scheduled-backup");
    expect(app.shows("id:scheduled-links")).toBe(false);
    await app.drag("id:time-ruler", { x: -150, y: 0 });
    await app.waitFor("id:scheduled-m25");
    await app.drag("id:time-ruler", { x: 76, y: 0 });
    await app.waitFor("id:scheduled-m12");
    await app.press("id:time-now");
    await app.waitFor("id:running-T-0042");
    await app.press("id:time-later");
    await app.waitFor("id:scheduled-m30");
    await app.press("id:time-earlier");
    await app.waitFor("id:scheduled-backup");
    expect([s.reads, s.asked, s.puts, s.limits]).toEqual([reads, [], [], []]);
    await app.press(`id:time-${first}`);
    await app.press("id:scheduled-build");
    await app.waitFor("id:page-automation");
    expect(s.asked).toEqual([]);
  });

  test("the ruler uses the primary's day, expands a busy minute and returns to an idle present", async () => {
    const time = Date.parse("2026-12-26T15:58:00Z");
    const next = (min: number) => new Date(time + min * 60_000).toISOString();
    const { s, network } = server({ effective: { tz: "Asia/Shanghai" }, routines: [
      ...[1, 2, 3, 4].map((i) => routine({ name: `job${i}`, next: next(1) })),
      routine({ name: "midnight", next: next(2) }), routine({ name: "another", next: next(1441) }),
    ] });
    const app = await open("./App.tsx", { ...phone, width: 320, fontScale: 1.45, storage: STORAGE, network, clock: { time } });
    await go(app, "automations");
    await app.waitFor("id:scheduled-all");
    expect(app.shows("id:scheduled-job4")).toBe(false);
    await app.press("id:scheduled-all");
    await app.waitFor("id:scheduled-job4");
    await app.drag("id:time-ruler", { x: -76, y: 0 });
    await app.waitFor("id:scheduled-midnight");
    expect(app.shows("text:/Tomorrow 00:00 · 1 scheduled/")).toBe(true);
    await app.drag("id:time-ruler", { x: -76, y: 0 });
    await app.waitFor("id:scheduled-another");
    expect(app.shows("Tomorrow 23:59")).toBe(true);
    await app.press("id:time-now");
    await app.waitFor("Idle now");
    expect(s.asked).toEqual([]);
  });

  test("the ruler follows time, keeps a picked start through new reports and lets the keyboard switch it", async () => {
    const time = new Date(2026, 11, 26, 10, 27).getTime();
    const at = (min: number) => new Date(time + min * 60_000).toISOString();
    const jobs = [routine({ name: "links", next: at(10) }), routine({ name: "build", next: at(12) })];
    const o: Parameters<typeof server>[0] = { routines: jobs };
    const { s, network } = server(o);
    const app = await open("./App.tsx", { ...wide, platform: "linux", storage: STORAGE, network, clock: { time } });
    await go(app, "automations");
    await app.waitFor("id:scheduled-links");
    await app.press(`id:time-${Math.floor(time / 60_000) + 10}`);
    await app.keyboard.press("right");
    await app.waitFor("id:scheduled-build");
    jobs.push(routine({ name: "daily", next: at(8) }));
    o.active = [run("T-0042", "daily", 1, { state: "active" })];
    const before = s.reads;
    await app.clock!.runFor(125_000);
    await app.waitUntil(() => s.reads > before);
    await app.waitFor("id:time-now >> text:10:29");
    expect(app.shows("id:scheduled-build")).toBe(true);
    await app.keyboard.press("home");
    await app.waitFor("id:running-T-0042");
    expect(s.asked).toEqual([]);
  });

  test("the ruler still shows the clock when the next start is unknown", async () => {
    const { network } = server({ routines: [routine({ name: "elsewhere", every: "1h" })] });
    const app = await visit(phone, network);
    await app.waitFor("No next run yet");
    expect(app.shows("id:time-now")).toBe(true);
    expect(app.count("id:time-ruler >> role:button")).toBe(0);
  });

  test("the next start moves on after a run, and is asked for again while it is overdue", async () => {
    const links = routine({ name: "links", next: iso(-1) }), o: Parameters<typeof server>[0] = { routines: [links] };
    const { s, network } = server(o);
    const app = await open("./App.tsx", { ...phone, storage: STORAGE, network, clock: {} });
    await go(app, "automations");
    await app.waitFor("text:/^In 1 min$/");
    const before = s.reads;
    links.next = iso(-32);
    o.active = [run("T-0100", "links", 0, { state: "active" })];
    await app.clock!.runFor(125_000); // no socket here: the status is read every two minutes
    await app.waitFor("text:/^Up next .*1 scheduled · In 3[01] min/");
    expect(s.reads).toBe(before + 1);
    // one that leaves no run (nothing changed, no machine): every five minutes, not with every tick
    await app.clock!.fastForward(34 * 60_000);
    await app.waitUntil(() => s.reads === before + 2);
    await app.clock!.runFor(100_000);
    expect(s.reads).toBe(before + 2);
    await app.clock!.fastForward(4 * 60_000);
    await app.waitUntil(() => s.reads === before + 3);
  });

  test("the phone shows the nearest start and all live steps, with independent row actions", async () => {
    const audit = run("T-0004", "audit", 7, { state: "active", activity: { step: "box · exec", command: "npm outdated" } });
    const { s, network } = server({
      routines: [routine({ name: "audit", next: iso(-90) }), routine({ name: "links", next: iso(-25) }), routine({ name: "old", enabled: false, next: iso(-1) })],
      active: [audit, run("T-0005", "old", 1, { state: "active", activity: { step: "Reading README.md" } })],
    });
    const app = await visit(phone, network);
    await app.waitFor("text:/^Up next .*1 scheduled · In 25 min/");
    expect([app.shows("Running a command"), app.shows("npm outdated"), app.shows("Reading README.md")]).toEqual([true, false, true]);
    await app.press("id:run-links");
    await app.waitUntil(() => s.asked.length === 1);
    expect(app.enabled("id:run-links")).toBe(false);
    expect([s.asked, s.puts, s.limits]).toEqual([["links"], [], []]);
    await app.press("id:running-T-0004");
    await app.waitFor("id:page-task");
  });

  test("a window picks the live run, and the list can queue a copy without changing the selection", async () => {
    const { s, network } = server({ routines: [routine({ name: "a" }), routine({ name: "b" })], active: [run("T-0100", "b", 1, { state: "active" })] });
    const app = await visit(wide, network);
    await app.waitFor("Queue another run");
    await app.press("id:automation-a");
    await app.waitFor("Run now");
    s.queued = true;
    await app.press("id:run-b");
    await app.waitFor("text:/Queued to run/");
    expect(app.enabled("id:run-b")).toBe(false);
    expect(app.enabled("id:run-now")).toBe(true);
    expect(s.asked).toEqual(["b"]);
    expect(s.limits).toEqual([5, 5]);
  });

  test("the primary can decline a second waiting copy or lack manual runs altogether", async () => {
    const { s, network } = server({ routines: [routine({ name: "links" })], active: [run("T-0120", "links", 1, { state: "active" })] });
    s.runFails = 409;
    const app = await visit(wide, network, "id:run-now");
    await app.waitFor("text:/already queued/");
    s.runFails = 404;
    await app.press("id:run-now");
    await app.waitUntil(() => !app.shows("id:run-now"));
    expect([app.shows("id:run-links"), app.shows("id:problem")]).toEqual([false, false]);
  });

  test("a missing history hides the group and old settings still allow switching off", async () => {
    const { s, network } = server({ routines: [{ name: "before", every: "hourly", enabled: true }] });
    s.historyFails = 404;
    const app = await visit(wide, network);
    await app.waitFor("text:/Update Noob on the primary/");
    await app.waitUntil(() => !app.shows("id:runs"));
    expect([app.shows("id:problem"), app.shows("id:run-now"), app.shows("id:remove")]).toEqual([false, false, false]);
    await app.press("id:switch-before");
    await app.waitUntil(() => s.puts.length === 1);
    expect(s.puts).toEqual([{ routines: { before: { enabled: false } } }]);
  });

  test("a follow-up opens its task even when its parent is older than the first page", async () => {
    const child = run("T-0112", "audit", 10, { title: "Update image library", state: "failed", summary: "Build failed", source: "followup:T-0101", parent: "T-0101" });
    const { network } = server({ routines: [routine({ name: "audit" })], tasks: [child, run("T-0113", "other", 5)] });
    const app = await visit(wide, network);
    await app.waitFor("text:/^Follow-up · Failed · /");
    expect(app.shows("Result of T-0113")).toBe(false);
    await app.press("Update image library");
    await app.waitFor("id:page-task");
  });

  test("an automation's run waiting on something slow stays in the list, and can be cancelled", async () => {
    const parked = run("T-0236", "macos-check", 120, { state: "parked", title: "macos-check · 2026-11-04 10:00" });
    const newer = Array.from({ length: 50 }, (_, i) => run(`T-${1000 + i}`, "macos-check", i));
    const { network, s } = server({ routines: [routine({ name: "macos-check" })], recent: [parked], tasks: [...newer, parked] });
    const app = await visit(wide, network);
    await app.waitFor("id:runs >> text:Waiting on external result");
    await app.waitUntil(() => app.count("id:task-row") === 6);
    app.onDialog(() => "Keep");
    await app.press("id:cancel-T-0236");
    expect(s.cancelled).toEqual([]);
    app.onDialog(() => "Cancel task");
    await app.press("id:cancel-T-0236");
    await app.waitUntil(() => s.cancelled.length === 1);
    expect(s.cancelled).toEqual(["T-0236"]);
    expect(s.limits).toEqual([5]);
    await app.press("id:task-row >> text:Waiting on external result");
    await app.waitFor("id:page-task");
  });
});

describe("a fleet with many automations", () => {
  const long = (i: number) => `检查第 ${i} 个仓库里新开的 issue，能修的直接修好，其余的问我`;
  test("nothing past is called next; what runs says so; one no other machine reports on makes no claim", async () => {
    const later = timeOf(iso(-300)); // far enough from now not to be the nearest
    const last = iso(75), next = iso(45);
    const quiet = { state: "active", started: iso(37), activity: { at: iso(31), step: "Reading the monitoring dashboards of every service" } };
    const { s, network } = server({
      routines: [...Array(9)].map((_, i) => routine({ name: `w${i}`, desc: long(i), every: "30m", last, next, on_change: true, project: "website" })).concat([
        routine({ name: "learn", desc: "Learn from your chats", every: `daily ${later}`, each: true, prompt: undefined, last: iso(30_000), next: iso(28) }),
        routine({ name: "pinned", desc: "Restock the shop", every: "2h", next: iso(28) }),
        routine({ name: "backups", desc: "Check every backup", every: "12h", last: iso(38), next: iso(-682) })]),
      active: [run("T-3001", "backups", 38, quiet)],
      effective: { slack: { state: "connected", received: 6, replied: 2, waiting: 0, rules: { enabled: true, channels: [], daily_limit: 10, signature: "" } }, discord: { state: "off", received: 0, replied: 0, waiting: 0, guilds: [], permissions: "", rules: { enabled: false, guilds: [], daily_limit: 10, signature: "" } } },
    });
    const app = await visit(phone, network);
    await app.waitFor("text:/^Up next .*9 scheduled · In 1[45] min/");
    expect(app.count("id:automations-on >> text:/^Every 30 min · Website$/")).toBe(9);
    expect([app.shows("id:automations-on >> text:/^Running/"), app.shows("Quiet for 31 min"), app.shows("text:/monitoring dashboards/")]).toEqual([true, true, false]);
    expect([app.shows(`id:automation-learn >> ${later}`), app.shows("id:automation-pinned >> —")]).toEqual([true, true]);
    expect([app.shows("id:automations-on >> id:event-slack"), app.shows("id:automations-on >> id:event-discord"), app.shows("id:automations-off >> id:event-discord")]).toEqual([true, false, true]);
    await app.press("id:automation-pinned");
    await app.waitFor("Within 2 hours");
    expect(s.reads).toBe(1);
  });
  test("switched on after a missed start it is due now, at once and once the primary says so; one another machine starts is not", async () => {
    const time = Date.parse("2026-12-26T06:00:00Z"), at = (min: number) => new Date(time - min * 60_000).toISOString();
    const weekly = routine({ name: "stock", desc: "Count the stock", every: "weekly THU 09:00", enabled: false, last: at(16 * 1440) }), pinned = routine({ name: "pinned", desc: "Restock the shop", next: at(0) });
    const { network } = server({ effective: { tz: "Asia/Shanghai", routines: [weekly, pinned] }, recent: [run("T-0009", "pinned", 0, { created: at(300), started: at(300) })] });
    let said = {};
    const app = await open("./App.tsx", { ...wide, storage: STORAGE, clock: { time }, network: { ...network, [`GET ${URL}/api/settings`]: () => {
      const v = (network[`GET ${URL}/api/settings`] as () => { body: SettingsView })().body;
      return { body: { ...v, effective: { ...v.effective, routines: [{ ...weekly, ...said }, pinned] } } };
    } } });
    await go(app, "automations");
    await app.waitFor("id:automation-stock");
    expect(app.shows("id:automation-stock >> text:/^Off/")).toBe(true);
    await app.press("id:switch-stock");
    await app.waitFor("id:automation-stock >> text:/^Soon/");
    said = { enabled: true, next: at(-0.5) };
    await app.clock!.runFor(45_000);
    await app.press("id:nav-today");
    await app.press("id:nav-automations"); // read again
    await app.waitFor("id:automation-stock >> text:/^Soon/");
    expect(app.shows("id:automation-pinned >> text:/^Tomorrow 09:00/")).toBe(true);
  });
  test("one that every machine starts does not keep an open page asking the primary", async () => {
    const { s, network } = server({ routines: [routine({ name: "learn", every: "daily 04:00", each: true, prompt: undefined, next: iso(28) }), routine({ name: "pinned", every: "2h", next: iso(28) })] });
    const app = await open("./App.tsx", { ...phone, storage: STORAGE, network, clock: {} });
    await go(app, "automations");
    await app.waitFor("id:automations-on");
    const before = s.reads;
    for (let i = 0; i < 3; i++) await app.clock!.fastForward(6 * 60_000);
    expect(s.reads).toBe(before);
  });
});

describe("changes and undo", () => {
  test("on a phone a name can come from the instructions, creation waits for the next slot and Undo restores the draft", async () => {
    const { s, network } = server({ effective: { tz: "Asia/Shanghai" } });
    const app = await open("./App.tsx", { ...phone, storage: STORAGE, network, clock: { time: Date.parse("2026-12-25T01:00:00Z") } });
    await go(app, "automations");
    await app.press("id:new-automation");
    await app.waitFor("text:/First run Tomorrow 09:00/");
    await app.type("id:automation-prompt", "Check links. Tell me what broke.");
    await app.press("id:kind-weekly");
    await app.press("id:day-FRI");
    await app.waitFor("text:/First run Next Fri 09:00/");
    await app.press("label:Hour 10");
    await app.waitFor("text:/First run Today 10:00/");
    await app.press("label:Type time, Hour 10");
    await app.clear("id:schedule-time");
    await app.type("id:schedule-time", "1017");
    await app.press("id:automation-create");
    await app.waitFor("id:automation-undo");
    expect(s.puts).toEqual([{ routines: { "check-links": { desc: "Check links.", prompt: "Check links. Tell me what broke.", every: "weekly FRI 10:17", enabled: true } } }]);
    expect(s.asked).toEqual([]);
    await app.waitFor("Today 10:17");
    await app.press("id:note-action");
    await app.waitFor("id:automation-create");
    expect(app.value("id:automation-prompt")).toBe("Check links. Tell me what broke.");
    expect(s.puts[1]).toEqual({ routines: { "check-links": { removed: true } } });
  });

  test("a time that was picked and not saved is not shown as the schedule", async () => {
    const { s, network } = server({ routines: [routine({ name: "mine" })] });
    const app = await visit(phone, network, "id:automation-mine", "id:schedule");
    await app.press("id:kind-weekdays");
    await app.press("id:time-sheet-close");
    await app.waitUntil(() => !app.shows("id:time-sheet"));
    expect([app.shows("id:schedule >> Daily 09:00"), app.shows("id:schedule >> text:/Not saved yet.*weekdays 09:00/i"), s.puts]).toEqual([true, true, []]);
  });

  test("a phone saves the new time without the unchanged text and can undo a deletion", async () => {
    const { s, network } = server({ routines: [routine({ name: "mine", custom: true, desc: "Links" })] });
    const app = await visit(phone, network, "id:automation-mine", "id:schedule");
    await app.press("id:kind-weekdays");
    await app.press("id:save-schedule");
    await app.waitUntil(() => !app.shows("id:time-sheet"));
    await app.press("id:edit-content");
    await app.type("id:automation-prompt", " ");
    await app.type("id:automation-desc", " report");
    await app.press("id:save-content");
    await app.waitUntil(() => s.puts.length === 2);
    expect(s.puts).toEqual([{ routines: { mine: { every: "weekdays 09:00" } } }, { routines: { mine: { desc: "Links report" } } }]);
    app.onDialog(() => "Delete");
    await app.waitUntil(() => !app.shows("Saved"));
    await app.press("id:automation-more");
    await app.press("id:remove");
    await app.waitFor("id:automation-undo");
    await app.press("id:note-action");
    await app.waitFor("id:automation");
    await app.waitFor("Links report");
    expect(s.puts.slice(2)).toEqual([{ routines: { mine: { removed: true } } }, { routines: { mine: { removed: false } } }]);
  });

  test("creation and deletion can fail, and Undo expires after a successful save", async () => {
    const { s, network } = server();
    const app = await open("./App.tsx", { ...wide, storage: STORAGE, network, clock: {} });
    await go(app, "automations");
    await app.press("id:new-automation");
    await app.type("id:automation-prompt", "Check links");
    s.fail = true;
    await app.press("id:automation-create");
    await app.waitFor("id:problem");
    expect(app.value("id:automation-prompt")).toBe("Check links");
    expect(app.shows("id:automation-undo")).toBe(false);
    s.fail = false;
    await app.press("id:automation-create");
    await app.waitFor("id:automation-undo");
    await app.clock!.runFor(5500);
    expect(app.shows("id:automation-undo")).toBe(false);
    s.fail = true;
    app.onDialog(() => "Delete");
    await app.press("id:remove");
    await app.waitFor("id:problem");
    await app.waitFor("id:remove");
    expect([app.shows("id:automation-undo"), s.puts.length]).toEqual([false, 1]);
  });

  test("settings and history can each be retried, with a bad schedule left untouched", async () => {
    const { s, network } = server({ routines: [routine({ name: "before", every: "0 9 * * *" })], tasks: [run("T-1000", "before", 3)] });
    s.loadFails = true;
    s.historyFails = 503;
    const app = await visit(phone, network);
    await app.waitFor("id:problem");
    s.loadFails = false;
    await app.press("Try again");
    await app.waitFor("text:/Never runs/");
    await app.press("id:automation-before");
    await app.waitFor("id:runs >> id:problem");
    s.historyFails = 0;
    await app.press("Try again");
    await app.waitFor("Result of T-1000");
    await app.press("id:schedule");
    await app.press("id:kind-daily");
    await app.press("id:discard-schedule");
    await app.waitFor("text:/Never runs/");
    expect(s.puts).toEqual([]);
  });

  test("a queued run keeps both controls disabled, while quiet upkeep cannot be run by hand", async () => {
    const { s, network } = server({ routines: [routine({ name: "audit" }), routine({ name: "learn", each: true, prompt: undefined }), routine({ name: "usage", task: false })],
      recent: [run("T-0003", "audit", 1, { state: "inbox", source: "approved:routine:audit" })] });
    const app = await visit(wide, network);
    await app.waitFor("id:cancel-T-0003");
    expect([app.enabled("id:run-now"), app.enabled("id:run-audit")]).toEqual([false, false]);
    expect([app.shows("id:run-usage"), app.shows("id:run-learn")]).toEqual([false, false]);
    await app.press("id:automation-learn");
    await app.waitFor("text:/Every machine, on schedule only/");
    expect(["host:studio", "cli:docker", "os:windows"].map(needsLabel)).toEqual(["studio", "A machine with docker", "Windows machine"]);
    await app.press("id:automation-usage");
    await app.waitFor("id:content");
    expect([app.shows("id:run-now"), app.shows("id:runs"), s.asked.length]).toEqual([false, false, 0]);
  });

  test("the project, runner and level each send only their own change", async () => {
    const { s, network } = server({ routines: [routine({ name: "mine", custom: true })] });
    const app = await visit(wide, network);
    for (const [pick, option] of [["automation-project", "project-website"], ["runners-mine", "runners-mine-codex"], ["level-mine", "level-mine-onboarding"]]) {
      await app.waitFor(`id:${pick}`);
      await app.press(`id:${pick}`);
      await app.press(`id:${option}`);
    }
    await app.waitUntil(() => s.puts.length === 3);
    expect(s.puts).toEqual([{ routines: { mine: { project: "website" } } }, { clis: { areas: { mine: ["codex"] } } }, { autonomy: { areas: { mine: "onboarding" } } }]);
  });
});
