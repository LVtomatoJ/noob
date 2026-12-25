// The Briefing: what enters it automatically, and how an agent's own flags are rationed.
import { beforeEach, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { P, DATA } from "../src/core";
import { briefFeedback, briefFor, flagsLeft } from "../src/briefing";
import { buildPrompt } from "../src/runner";

if (!DATA.startsWith(tmpdir())) throw new Error("refusing to touch real data");
beforeEach(() => { rmSync(P("fleet", "attention.json"), { force: true }); });
const T0 = Date.parse("2026-12-02T09:00:00Z");
const flag = (reason: string) => ({ status: "done", attention: { reason, why: "CI for every release is broken" } });

test("the owner's own requests enter as asked when done or failed, cards wait for their decision event", () => {
  expect(briefFor({ id: "T-1", source: "owner@chat" }, { status: "done" }, T0).brief).toEqual({ tag: "asked" });
  expect(briefFor({ id: "T-1", origin: "owner", source: "followup:T-0" }, { status: "failed" }, T0).brief).toEqual({ tag: "asked" });
  expect(briefFor({ id: "T-1", source: "owner@chat", parent: "T-0" }, { status: "done" }, T0).brief).toBeUndefined();
  expect(briefFor({ id: "T-1", source: "owner@chat" }, { status: "needs_decision" }, T0).brief).toBeUndefined();
  expect(briefFor({ id: "T-1", source: "owner@chat" }, { status: "waiting" }, T0).brief).toBeUndefined();
});

test("an area of work gets two flags a day; the third is a normal message with a journal note", () => {
  const m = { id: "T-2", source: "followup:T-1", channels: "网站,docs" };
  expect(briefFor(m, flag("risk"), T0).brief).toMatchObject({ tag: "flag", reason: "risk", agent: "网站" });
  expect(briefFor(m, flag("milestone"), T0 + 1000).brief?.tag).toBe("flag");
  const third = briefFor(m, flag("risk"), T0 + 2000);
  expect(third.brief).toBeUndefined();
  expect(third.note).toContain("allowance");
  expect(briefFor({ ...m, channels: "docs" }, flag("risk"), T0).brief?.tag).toBe("flag"); // per area
  expect(flagsLeft("网站", T0 + 25 * 3600_000)).toBe(2); // a day later
});

test("routines may only flag blockers, and malformed attention is ignored", () => {
  const r = { id: "T-3", source: "routine:pr-review" };
  expect(briefFor(r, flag("risk"), T0).note).toContain("routine");
  expect(briefFor(r, flag("blocker"), T0).brief).toMatchObject({ reason: "blocker", agent: "pr-review" });
  expect(briefFor({ id: "T-4" }, { status: "done", attention: { reason: "fyi", why: "x" } }, T0)).toEqual({});
  expect(briefFor({ id: "T-4" }, { status: "done", attention: { reason: "risk", why: " " } }, T0)).toEqual({});
});

test("not important takes a flag off the next day, useful gives it back", () => {
  briefFeedback("planner", false, T0);
  expect(flagsLeft("planner", T0 + 20 * 3600_000)).toBe(1);
  briefFeedback("planner", true, T0 + 1000);
  expect(flagsLeft("planner", T0 + 20 * 3600_000)).toBe(2);
  briefFeedback("planner", false, T0);
  expect(flagsLeft("planner", T0 + 4 * 24 * 3600_000)).toBe(2); // the cut expires
});

test("the prompt explains attention and its allowance", () => {
  const p = buildPrompt({ id: "T-5", title: "x" }, "body", {} as any);
  expect(p).toContain('"attention"');
  expect(p).toContain("2 flags per 24 hours");
  expect(p).toContain("trust");
});
