// The overview's words and the knowledge page's groups: what the owner is told is wrong, waits, or is history.
import { expect, mock, test } from "bun:test";
import type { Status } from "../app/hub";

// app/hub.ts reaches "nsh" only through i18n's language signal; a plain stand-in is enough here
mock.module("nsh", () => ({ signal: <T>(v: T) => Object.assign(() => v, { set: (n: T) => { v = n; } }) }));
const { groupRules, loginOpen, offers } = await import("../app/hub");
const { lang } = await import("../app/i18n");
const { headline, problems, results } = await import("../app/today");

const NOW = Date.parse("2026-12-25T12:00:00Z");
const at = (h: number) => new Date(NOW - h * 3_600_000).toISOString();
const status = (over: Partial<Status> = {}): Status => ({ tasks: { proposed: 0, inbox: 0, active: 0, blocked: 0, failed: 0, done: 0 }, active: [], recent: [], decisions: [], hosts: [], ...over });
const task = (id: string, state: string, over = {}) => ({ id, title: id, agent: "noob", state, updated: at(1), ...over });

test("problems: only what needs a look now, worst first", () => {
  lang.set("en");
  expect(problems(null, NOW)).toEqual([]);
  // what a CLI printed when it broke off is no sentence for the owner
  expect(problems(status({ recent: [task("T-net", "failed", { summary: "agent returned no result block. tail: read ECONNRESET 10.0.0.1:443" })] }), NOW)[0].detail).toBe("Failed · The AI service could not be reached");
  // what the agent said last is, and no word in it is a cause
  expect(problems(status({ recent: [task("T-said", "failed", { summary: "agent returned no result block. tail: Added logging to the importer and pushed the branch." })] }), NOW)[0].detail).toBe("Failed · Added logging to the importer and pushed the branch.");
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

test("a sign-in waits for 30 minutes, or until its machine says that no account needs one", () => {
  const card = { id: "1", ts: at(0.2), from: "hub@a", kind: "login", ref: "L-0003", text: "" } as const; // 12 minutes ago
  const host = (seen: string, state: string) => status({ hosts: [{ host: "a", caps: [], seen, accounts: [{ cli: "codex", name: "default", state }] as any }] });
  expect(loginOpen(card, null, [], NOW)).toBe(true);
  expect(loginOpen(card, host(at(0), "login"), [], NOW)).toBe(true);
  expect(loginOpen(card, host(at(0.3), "ok"), [], NOW)).toBe(true); // it said so before it asked
  expect(loginOpen(card, host(at(0), "ok"), [], NOW)).toBe(false);
  expect(loginOpen({ ...card, from: "hub@b" }, host(at(0), "ok"), [], NOW)).toBe(true);
  expect(loginOpen({ ...card, ts: at(0.51) }, null, [], NOW)).toBe(false);
});

test("bare words answer a card only where it offers them", () => {
  const card = (kind: string, ...options: string[]) => ({ id: "1", ts: at(0), from: "hub", kind, ref: "D-1", text: "", options }) as any;
  const ask = card("decision", "A: merge", "B: wait"), old = card("decision", "1. merge", "2. wait"), list = card("menu", "1. docs", "2. tests", "12. logs"), proposals = card("proposals", "all", "none", "1", "2"), login = { ...card("login"), options: undefined };
  const yes = (c: any, ...words: string[]) => words.filter((w) => !offers(c, w));
  const no = (c: any, ...words: string[]) => words.filter((w) => offers(c, w));
  expect([...yes(ask, "B", "b"), ...yes(old, "2"), ...yes(list, "1", "1,2", "1， 12", "全部", "都不要"), ...yes(proposals, "2", "1, 2", "all", "None")]).toEqual([]);
  expect([...no(ask, "C", "1", "A,B", "all", "merge", ""), ...no(list, "3", "1,3", "B", "1 2"), ...no(login, "B", "1", "all")]).toEqual([]);
});
