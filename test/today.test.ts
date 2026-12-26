// The overview's words and the knowledge page's groups: what the owner is told is wrong, waits, or is history.
import { expect, mock, test } from "bun:test";
import type { Status } from "../app/hub";

// app/hub.ts reaches "nsh" only through i18n's language signal; a plain stand-in is enough here
mock.module("nsh", () => ({ signal: <T>(v: T) => Object.assign(() => v, { set: (n: T) => { v = n; } }) }));
const { groupRules } = await import("../app/hub");
const { lang } = await import("../app/i18n");
const { headline, problems, results } = await import("../app/today");

const NOW = Date.parse("2026-12-25T12:00:00Z");
const at = (h: number) => new Date(NOW - h * 3_600_000).toISOString();
const status = (over: Partial<Status> = {}): Status => ({ tasks: { proposed: 0, inbox: 0, active: 0, blocked: 0, failed: 0, done: 0 }, active: [], recent: [], decisions: [], hosts: [], ...over });
const task = (id: string, state: string, over = {}) => ({ id, title: id, agent: "noob", state, updated: at(1), ...over });

test("problems: only what needs a look now, worst first", () => {
  lang.set("en");
  expect(problems(null, NOW)).toEqual([]);
  expect(problems(status(), NOW)).toEqual([]);
  const account = (state: string, over = {}) => ({ cli: "claude", name: "default", state, ...over }) as any;
  const found = problems(status({
    hub: { online: false },
    decisions: [{ id: "D-1", kind: "decision", held: true, task: "T-asks" }],
    recent: [task("T-new", "failed"), task("T-old", "failed", { updated: at(100) }), task("T-asks", "blocked"), task("T-stuck", "blocked"), task("T-ios", "nohost", { needs: "os:ios" }), task("T-ok", "done")],
    hosts: [
      { host: "a", caps: [], accounts: [account("cooldown", { until: at(-3) }), { cli: "codex", name: "default", state: "login" }], stats: { diskFreeGB: 5 } },
      { host: "b", caps: [], accounts: [account("cooldown"), account("off", { name: "spare" }), { cli: "codex", name: "default", state: "ok" }], stats: { diskFreeGB: 200 } },
    ],
  }), NOW);
  expect(found.map((p) => p.id)).toEqual(["primary", "T-new", "T-stuck", "login:a:codex:default", "quota:claude", "disk:a", "nohost:os:ios"]);
  // a small disk with a fifth of it free is fine, until the machine would stop taking work
  const disk = (diskFreeGB: number, diskFreePct: number) => problems(status({ hosts: [{ host: "a", caps: [], stats: { diskFreeGB, diskFreePct } }] }), NOW).length;
  expect([disk(7, 33), disk(7, 5), disk(4, 40), disk(12, 2)]).toEqual([0, 1, 1, 0]);
  // one account that still works is enough
  expect(problems(status({ hosts: [{ host: "a", caps: [], accounts: [account("cooldown"), account("ok", { name: "two" })] }] }), NOW)).toEqual([]);
});

test("the headline says what waits for the owner before what is wrong", () => {
  lang.set("en");
  expect(headline(2, 1)).toBe("2 waiting for you");
  expect(headline(0, 1)).toBe("1 went wrong");
  expect(headline(0, 0)).toBe("Nothing waits for you");
  expect(results(status({ recent: [task("T-1", "done", { quiet: true }), task("T-2", "done"), task("T-3", "failed")] })).map((t) => t.id)).toEqual(["T-2"]);
});
  expect(headline(busy, 2, 1)).toEqual({ title: "2 things need you", detail: "1 running · 1 waiting · 1 machine online" });
  // the primary sends the list, so it stays in it after it went away
  expect(headline({ ...busy, hub: { online: false }, hosts: [{ host: "a", caps: [], primary: true }, { host: "b", caps: [] }] }, 0, 1)!.detail).toContain("1 machine online");
  expect(headline(busy, 0, 1).title).toBe("1 problem to look at");
  expect(headline(busy, 0, 0).title).toBe("Work is under way, nothing needs you");
  expect(results(status({ recent: [task("T-1", "done", { quiet: true }), task("T-2", "done"), task("T-3", "failed")] })).map((t) => t.id)).toEqual(["T-2"]);
});

test("knowledge: archives and former roles are history, the owner's files come first", () => {
  lang.set("en");
  const f = (path: string) => ({ path, size: 1, updated: at(1) });
  const groups = groupRules({ "memory/": ["memory/owner.md", "memory/lessons.md", "memory/archive/2025.md", "memory/principles-archive-2026.md"].map(f), "knowledge/": [f("knowledge/site.md")], "policies/": [f("policies/autonomy.md")], "decisions/closed/": [f("decisions/closed/D-1.md")], "agents/": [f("agents/dev/memory.md")] });
  expect(groups.map((g) => [g.key, g.items.map((i) => i.title), g.older.map((i) => i.title)])).toEqual([
    ["owner", ["owner"], []], ["knowledge", ["site"], []], ["experience", ["lessons"], ["archive/2025", "principles-archive-2026"]],
    ["policies", ["autonomy"], []], ["decisions", ["D-1"], []], ["roles", [], ["dev/memory"]],
  ]);
  expect(groupRules({}).map((g) => g.key)).toEqual(["owner", "knowledge", "experience", "policies", "decisions"]);
});
