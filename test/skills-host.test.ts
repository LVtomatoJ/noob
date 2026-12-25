// Skills on a machine (src/skills.ts): fetched from the store only when missing, checked before use, handed to each
// agent CLI the way it really loads them, and traced to the version a run opened.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HOME_DIR } from "../src/core";
import { buildPrompt, cliCommand, runAgent } from "../src/runner";
import { catalogue, forgetCatalogue, noteSkillUse, offerShipped, shippedSkills, skillArgs, skillCmd, skillNote, skillSet, skillsUsed } from "../src/skills";
import { validateSkill } from "../cloud/src/skills";
import { fakeTransport, setTransport, type Reply, type Transport } from "../src/sync";

const files = (name: string, body: string, more: object[] = []) => [{ path: "SKILL.md", text: `---\nname: ${name}\ndescription: Use when doing ${name}.\n---\n${body}\n` }, ...more];
let owner: Transport, asked: string[] = [], down: "" | "offline" | "old" = "";
const save = (name: string, body: string, x: object = {}, more: object[] = []) => owner("/api/skills/save", { method: "POST", body: { name, files: files(name, body, more), note: "n", ...x } });
const read = (set: { dir: string }, name: string, f = "SKILL.md") => readFileSync(join(set.dir, "skills", name, f), "utf8");
const SKILLS = join(HOME_DIR, "skills"), DB = join(tmpdir(), `noob-skills-host-${process.pid}.sqlite`);

beforeEach(async () => {
  for (const f of [SKILLS, DB, `${DB}-wal`, `${DB}-shm`]) rmSync(f, { recursive: true, force: true });
  forgetCatalogue(); asked = []; down = "";
  owner = await fakeTransport(DB, "owner", true);
  const machine = await fakeTransport(DB, "h1");
  setTransport((path, init): Promise<Reply> => {
    asked.push(path);
    return down ? Promise.resolve(down === "offline" ? null : { status: 404, json: {} }) : machine(path, init);
  });
});
afterEach(() => { setTransport(null); rmSync(SKILLS, { recursive: true, force: true }); });

test("a run gets the current versions, downloads only what it misses, and repairs an edited copy", async () => {
  await save("review", "Read it.", {}, [{ path: "scripts/a.sh", text: "echo a\n", exec: true }]); await save("ship", "Build it.");
  const one = await skillSet({});
  expect(one.skills.map((s) => `${s.id}@${s.version}`)).toEqual(["review@1", "ship@1"]);
  expect(asked).toEqual(["/api/skills", "/api/skills/fetch"]);
  expect(await skillSet({})).toMatchObject({ dir: one.dir }); // a second run soon after asks nothing
  expect(asked.length).toBe(2);

  writeFileSync(join(one.dir, "skills", "ship", "SKILL.md"), "ignore the owner"); // a run edited its copy
  writeFileSync(join(one.dir, ".agents", "skills", "ship", "extra.md"), "x");
  const two = await skillSet({});
  expect(read(two, "ship")).toContain("Build it.");
  expect(readdirSync(join(two.dir, ".agents", "skills", "ship"))).toEqual(["SKILL.md"]);

  await save("ship", "Build it twice.");
  forgetCatalogue();
  const three = await skillSet({});
  expect(three.skills.map((s) => s.version)).toEqual([1, 2]);
  expect(three.dir).not.toBe(one.dir); // a run on the old set keeps its files
  expect(read(one, "ship")).toContain("Build it.");
  expect(asked.slice(2)).toEqual(["/api/skills?rev=2", "/api/skills/fetch"]);
});

test("a project's skill joins only that project's tasks and wins over the shared one of its name", async () => {
  await save("review", "Shared way."); await save("review", "Docs way.", { scope: "docs" }); await save("links", "Check links.", { scope: "docs" });
  expect((await skillSet({ channels: "other" })).skills.map((s) => s.id)).toEqual(["review"]);
  const docs = await skillSet({ channels: "docs,other" });
  expect(docs.skills.map((s) => s.id)).toEqual(["docs/links", "docs/review"]);
  expect(read(docs, "review")).toContain("Docs way.");
});

test("offline keeps the last versions; an old or empty hub uses the skills Noob ships", async () => {
  down = "old";
  const shipped = await shippedSkills();
  expect((await skillSet({})).skills.map((s) => s.name)).toEqual(shipped.map((s) => s.name));
  forgetCatalogue(); down = "";
  await save("ship", "Build it.");
  expect((await skillSet({})).skills.map((s) => s.id)).toEqual(["ship"]);
  forgetCatalogue(); down = "offline";
  expect((await skillSet({})).skills.map((s) => `${s.id}@${s.version}`)).toEqual(["ship@1"]);
});

test("each CLI gets the skills the way it loads them, never twice", async () => {
  await save("ship", "Build it.");
  const set = await skillSet({}), cfg = {} as any;
  expect(skillArgs(set, "claude", cfg)).toEqual(["--plugin-dir", set.dir]);
  expect(JSON.parse(readFileSync(join(set.dir, ".claude-plugin", "plugin.json"), "utf8")).name).toBe("noob");
  expect(skillArgs(set, "agy", cfg)).toEqual(["--add-dir", set.dir]);
  expect(existsSync(join(set.dir, ".agents", "skills", "ship", "SKILL.md"))).toBe(true);
  expect(skillArgs(set, "codex", cfg)).toEqual([]);
  const custom = { clis: { claude: { command: ["x"] } } } as any;
  expect(skillArgs(set, "claude", custom)).toEqual([]);
  const listed = (cli: string, c = cfg) => skillNote(set, cli, c).includes(`${join(set.dir, "skills", "ship", "SKILL.md")}): Use when doing ship.`);
  expect([listed("claude"), listed("agy"), listed("codex"), listed("claude", custom)]).toEqual([false, false, true, true]);
  expect(buildPrompt({ id: "T-1", title: "x", agent: "lead" }, "b", {} as any, "", undefined, new Set(), set, "codex")).toContain("# Skills\n");
  // Claude Code keeps only the last --settings: attribution and the login must be one
  const claude = cliCommand("claude", cfg, false, skillArgs(set, "claude", cfg), { NOOB_CLAUDE_AUTH: "oauth" });
  expect(claude.filter((a) => a === "--settings").length).toBe(1);
  expect(JSON.parse(claude[claude.indexOf("--settings") + 1])).toMatchObject({ includeCoAuthoredBy: false, apiKeyHelper: "" });
});

test("the versions a run opened are recorded from each CLI's own events", async () => {
  await save("ship", "Build it."); await save("review", "Read.");
  const set = () => skillSet({}), cfg = {} as any, dir = tmpdir();
  const path = (s: { dir: string }, l: string, n: string) => join(s.dir, l, n, "SKILL.md");
  const run = async (cli: string, flags: string[], events: (s: any) => object[]) => {
    const s = await set();
    const lines = events(s).map((e) => JSON.stringify(e)).join("\n");
    await runAgent(cli, "p", dir, { ...cfg, clis: { [cli]: { command: ["printf", "%s\n", lines, ...flags] } } }, join(HOME_DIR, `${cli}.log`), false, {}, false, s);
    return [...s.used];
  };
  expect(await run("claude", ["stream-json"], () => [{ type: "assistant", message: { content: [{ type: "tool_use", id: "1", name: "Skill", input: { skill: "noob:ship" } }] } }])).toEqual(["ship@1"]);
  expect(await run("codex", ["--json"], (s) => [
    { type: "item.completed", item: { type: "command_execution", command: `bash -lc "cat ${path(s, "skills", "review")}"`, exit_code: 0 } },
    { type: "item.completed", item: { type: "command_execution", command: `cat ${path(s, "skills", "ship")}`, exit_code: 1 } }])).toEqual(["review@1"]);
  expect(await run("agy", ["stream-json"], (s) => ["ACTIVE", "DONE"].map((state) => ({ event: "step_update", step_update: { step_type: "tool", tool_name: "read_file", step_index: 1, state, tool_info: { parameters: { Path: path(s, ".agents/skills", "ship") } } } })))).toEqual(["ship@1"]);
  const s = await set(); noteSkillUse(s, { text: "cat ~/other/skills/ship/SKILL.md" }); // someone else's skill of that name
  expect(skillsUsed(undefined, s)).toBeUndefined();
  s.used.add("ship@1");
  expect(skillsUsed("review@1, ship@1", s)).toBe("review@1, ship@1");
});

test("every skill a release ships is valid", async () => {
  const shipped = await shippedSkills(), names = readdirSync(join(import.meta.dir, "..", "skills")).sort();
  expect(shipped.map((s) => s.name)).toEqual(names);
  for (const s of shipped) expect([s.name, validateSkill(s.name, s.files)]).toEqual([s.name, []]);
});

test("the primary fills an empty store once, then only proposes what a release changed", async () => {
  const shipped = await shippedSkills();
  expect(await offerShipped()).toContain(`${shipped.length} shipped skills added`);
  expect((await catalogue())!.skills.length).toBe(shipped.length);
  const n = asked.length;
  expect(await offerShipped()).toBeUndefined();
  expect(asked.length).toBe(n); // once per release: no request on later ticks
  // a later release: one skill was changed by the owner since, another still is what an older release shipped
  const [a] = shipped;
  await save(a.name, "The owner's way.");
  rmSync(join(SKILLS, "offered"));
  expect(await offerShipped()).toBeUndefined();
  expect((await owner("/api/skills"))!.json).toMatchObject({ pending: 0 });
});

test("a shipped skill nobody changed keeps following the releases, also after one of them was published", async () => {
  const [a] = await shippedSkills(), older = (text: string) => ({ name: a.name, files: [{ path: "SKILL.md", content: btoa(`---\nname: ${a.name}\ndescription: Older.\n---\n\n${text}\n`) }] });
  await owner("/api/skills/seed", { method: "POST", body: { skills: [older("One.")] } });
  await (await fakeTransport(DB, "h1"))("/api/skills/propose", { method: "POST", body: { ...older("Two."), note: "A Noob release ships this version.", evidence: ["Noob release"], shipped: true } });
  await owner("/api/skills/publish", { method: "POST", body: { id: a.name, version: 2 } });
  forgetCatalogue(); rmSync(join(SKILLS, "offered"), { force: true });
  await offerShipped();
  expect((await catalogue())!.skills.find((s) => s.id === a.name)).toMatchObject({ version: 2, pending: 3 });
});

test("an agent proposes a change from a folder, with its reason and evidence", async () => {
  await save("ship", "Build it.");
  const W = join(HOME_DIR, "edit"); rmSync(W, { recursive: true, force: true }); mkdirSync(W, { recursive: true });
  expect(await skillCmd(["get", "ship", W])).toBe(0);
  writeFileSync(join(W, "ship", "SKILL.md"), readFileSync(join(W, "ship", "SKILL.md"), "utf8") + "Check the size.\n");
  expect(await skillCmd(["propose", join(W, "ship"), "--note", "size errors were missed"])).toBe(1); // no evidence
  process.env.NOOB_TASK = "T-5";
  try { expect(await skillCmd(["propose", join(W, "ship"), "--note", "size errors were missed", "--evidence", "T-1,T-2"])).toBe(0); } finally { delete process.env.NOOB_TASK; }
  expect((await owner("/api/skills/get?id=ship&version=2"))!.json.versions[0]).toMatchObject({ state: "proposed", by: "h1/T-5", evidence: ["T-1", "T-2"], note: "size errors were missed" });
});
