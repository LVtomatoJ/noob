// What a role used to decide, now per automation or project (src/work.ts), and what the prompt no longer carries.
import { beforeEach, expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { DATA, P, writeDoc } from "../src/core";
import { recall, remember, trimExperience } from "../src/recall";
import { buildPrompt } from "../src/runner";
import { areaOf, clisFor, level } from "../src/work";

if (!DATA.startsWith(tmpdir())) throw new Error("refusing to touch real data");
beforeEach(() => { for (const d of ["memory", "agents", "decisions", "channels"]) rmSync(P(d), { recursive: true, force: true }); });

const cfg = {
  routine: [{ name: "pr-review", agent: "reviewer" }, { name: "plain" }],
  clis: { agents: { lead: ["claude"], reviewer: ["codex", "claude"] }, areas: { site: ["agy"], "own-prs": ["claude", "codex"] } },
  autonomy: { level: "assisted", agents: { lead: "autonomous", reviewer: "onboarding" }, areas: { site: "autonomous" } },
} as any;

test("an area is the automation, else the first project, else the role an old task names", () => {
  expect(areaOf({ source: "approved:routine:pr-review", channels: "site" })).toBe("pr-review");
  expect(areaOf({ channels: "site, docs" })).toBe("site");
  expect(areaOf({ agent: "reviewer" })).toBe("reviewer");
  expect(areaOf({ agent: "noob" })).toBe("general");
});

test("CLIs come from the area, then from settings made for roles; no work loses its list", () => {
  expect(clisFor({ channels: "site" }, cfg)).toEqual(["agy"]);
  expect(clisFor({ source: "routine:own-prs", channels: "site" }, cfg)).toEqual(["claude", "codex"]); // the automation is the narrower word
  expect(clisFor({ source: "routine:pr-review" }, cfg)).toEqual(["codex", "claude"]);
  expect(clisFor({ agent: "reviewer" }, cfg)).toEqual(["codex", "claude"]);
  expect(clisFor({ agent: "noob" }, cfg)).toEqual(["claude"]);
  expect(clisFor({}, {} as any)).toBeUndefined();
});

test("autonomy given to a role never spreads to work that does not name it", () => {
  expect(level(cfg, { agent: "noob" })).toBe("assisted"); // lead was autonomous; that said nothing about everything else
  expect(level(cfg, { agent: "lead" })).toBe("autonomous");
  expect(level(cfg, { source: "routine:pr-review" })).toBe("onboarding");
  expect(level(cfg, { channels: "site" })).toBe("autonomous");
  expect(level({} as any, {})).toBe("onboarding");
});

test("a lesson from one run reaches the next run it fits, and only that one", () => {
  remember({ id: "T-1", channels: "site" }, ["The preview server needs PORT=4100, 3000 is taken by the proxy"]);
  remember({ id: "T-1", channels: "site" }, ["The preview server needs PORT=4100, 3000 is taken by the proxy"]); // a rerun says it again
  remember({ id: "T-2" }, "one lesson as a bare string"); // a model that ignored the array
  remember({ id: "T-3" }, { length: 2 });
  const p = buildPrompt({ id: "T-4", title: "Start the site preview server", channels: "site" }, "Show me the page.", {} as any);
  expect(p.split("PORT=4100").length).toBe(2);
  expect(p).toContain("memory/experience/site.md");
  expect(p).not.toContain("bare string");
  expect(buildPrompt({ id: "T-5", title: "Translate the changelog" }, "Into Chinese.", {} as any)).not.toContain("PORT=4100");
});

test("recall finds the owner's past answers and lessons of former roles, in either script", () => {
  mkdirSync(P("agents", "reviewer"), { recursive: true });
  writeFileSync(P("agents", "reviewer", "memory.md"), "# m\n- 审查登录页面时要检查深色模式\n");
  writeDoc(P("decisions", "closed", "D-0001.md"), { id: "D-0001", question: "Publish the weekly newsletter draft?", answer: "B: wait for review", answered_by: "owner(chat)", answered: "2026-11-01" }, "");
  writeDoc(P("decisions", "closed", "D-0002.md"), { id: "D-0002", question: "Publish the weekly newsletter again?", answer: "refreshed", answered_by: "system" }, "");
  expect(recall("登录页面 深色模式").map((h) => h.src)).toEqual(["agents/reviewer/memory.md"]);
  expect(recall("publish weekly newsletter").map((h) => h.src)).toEqual(["D-0001"]);
  expect(recall("nothing related here")).toEqual([]);
  // project facts count too; an answer by letter is told in words, and a merge that simply went ahead teaches nothing
  mkdirSync(P("knowledge"), { recursive: true });
  writeFileSync(P("knowledge", "site.md"), "# Site\n- The checkout page is served by the billing worker\n");
  writeDoc(P("decisions", "closed", "D-0003.md"), { id: "D-0003", question: "Merge the checkout page change?", options: "A: merge | B: wait", recommendation: "A", answer: "A", answered_by: "owner(chat)" }, "");
  writeDoc(P("decisions", "closed", "D-0004.md"), { id: "D-0004", question: "Which checkout page layout?", options: "A: one column | B: two columns", recommendation: "A", answer: "B", answered_by: "owner(chat)" }, "");
  const hits = recall("change the checkout page");
  expect(hits.map((h) => h.src).sort()).toEqual(["D-0004", "knowledge/site.md"]);
  expect(hits.find((h) => h.src === "D-0004")!.text).toContain("B: two columns");
});

test("an outgrown lessons file moves its oldest lines to the archive, and loses none", () => {
  const all = Array.from({ length: 50 }, (_, i) => `- 经验 ${i} ${"字".repeat(20)} _(T-${i}, 2026-11-01)_`);
  mkdirSync(P("memory", "experience"), { recursive: true });
  writeFileSync(P("memory", "experience", "site.md"), `# Lessons from runs: site\n\n${all.join("\n")}\n`);
  expect(trimExperience(1000)).toEqual([expect.stringContaining("site.md")]);
  const read = (d: string) => [...new Bun.Glob("*.md").scanSync(P("memory", d))].map((f) => require("node:fs").readFileSync(P("memory", d, f), "utf8")).join("\n");
  const kept = read("experience"), old = read("archive");
  expect(kept.length).toBeLessThanOrEqual(1000);
  expect(kept).toContain(all[49]);
  for (const l of all) expect(+kept.includes(l) + +old.includes(l)).toBe(1);
  expect(trimExperience(1000)).toEqual([]);
});

test("the prompt names no role to play, and says where an old task's role notes are", () => {
  mkdirSync(P("agents", "reviewer"), { recursive: true });
  writeFileSync(P("agents", "reviewer", "profile.md"), "# Reviewer — reads every PR twice\n");
  const p = buildPrompt({ id: "T-6", title: "x", agent: "reviewer" }, "body", {} as any);
  expect(p).toStartWith("You are Noob, ");
  expect(p).toContain(P("agents", "reviewer"));
  expect(p).not.toContain("reads every PR twice"); // pointed at, not poured in
  expect(buildPrompt({ id: "T-7", title: "x", agent: "noob" }, "body", {} as any)).not.toContain("former role");
});

test("what stands past the opening of owner.md is found by the task it fits, and the prompt says the file is cut", () => {
  mkdirSync(P("memory"), { recursive: true });
  const first = "- Payments gateway changes are announced in the shop channel first", late = "- Never deploy the payments gateway on Fridays";
  const text = `# Owner\n${first}\n${Array.from({ length: 80 }, (_, i) => `- Weekday note ${i}: ${"tea ".repeat(8)}`).join("\n")}\n${late}\n`;
  writeFileSync(P("memory", "owner.md"), text);
  expect(recall("deploy payments gateway Friday").map((h) => h.src)).toContain("memory/owner.md");
  const p = buildPrompt({ id: "T-8", title: "Deploy the payments gateway this Friday" }, "The build is ready.", {} as any);
  expect(p.split(late.slice(2)).length).toBe(2);
  expect(p.split(first.slice(2)).length).toBe(2); // already in the opening, so it takes no room among the recalled lines
  expect(p).toMatch(/\[… cut: \d+ more characters in \S+owner\.md/);
  const opening = p.slice(p.indexOf("# The owner\n") + 12, p.indexOf("[… cut"));
  expect(opening.length).toBeLessThanOrEqual(3001);
  // one endless line has no line end to cut at
  writeFileSync(P("memory", "owner.md"), "x".repeat(9000));
  expect(buildPrompt({ id: "T-9", title: "x" }, "y", {} as any)).not.toContain("x".repeat(3001));
});
