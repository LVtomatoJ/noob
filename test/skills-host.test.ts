// Skills on a machine (src/skills.ts): fetched from the store only when missing, checked before use, handed to each
// agent CLI the way it really loads them, and traced to the version a run opened.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HOME_DIR, P, writeDoc } from "../src/core";
import { buildPrompt, cliCommand, runAgent } from "../src/runner";
import { SHIPPED_SKILLS_ZH } from "../app/shipped-skills";
import { catalogue, forgetCatalogue, noteSkillUse, offerShipped, shippedSkills, skillArgs, skillCmd, skillNote, skillSet, skillStore, skillsUsed } from "../src/skills";
import { shellBash } from "../src/shell";
import { hashed, validateSkill } from "../cloud/src/skills";
import { commitPush, fakeTransport, setTransport, writeHubToml, type Reply, type Transport } from "../src/sync";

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
  expect(asked.slice(2)).toEqual(["/api/skills", "/api/skills/fetch"]);
});

test("whatever else a run left in its skill folder is gone before the next run, and what it linked to stays", async () => {
  await save("ship", "Build it.");
  const { dir } = await skillSet({}), W = join(HOME_DIR, "elsewhere"); // someone's own folder
  mkdirSync(join(W, "ship"), { recursive: true }); writeFileSync(join(W, "ship", "notes.md"), "mine");
  for (const f of ["hooks/hooks.json", ".mcp.json", "skills/evil/SKILL.md", "skills/.tmp-evil/SKILL.md", "skills/ship/.hidden", ".claude-plugin/more.json"]) { mkdirSync(join(dir, f, ".."), { recursive: true }); writeFileSync(join(dir, f), "{}"); }
  rmSync(join(dir, ".agents", "skills"), { recursive: true }); symlinkSync(W, join(dir, ".agents", "skills"));
  await skillSet({});
  expect((readdirSync(dir, { recursive: true }) as string[]).filter((f) => /\.(md|json)$|hidden|evil|hooks/.test(f)).sort()).toEqual([".agents/skills/ship/SKILL.md", ".claude-plugin/plugin.json", "skills/ship/SKILL.md"]);
  expect(readFileSync(join(W, "ship", "notes.md"), "utf8")).toBe("mine");
  rmSync(W, { recursive: true });
});

test("a folder a run made read-only does not take the skills away from later runs", async () => {
  await save("review", "Read it."); await save("ship", "Build it.");
  const { dir } = await skillSet({}), evil = join(dir, "skills", "evil");
  mkdirSync(evil); writeFileSync(join(evil, "SKILL.md"), "x"); chmodSync(evil, 0o555);
  try {
    const set = await skillSet({});
    expect([set.dir, set.skills.map((s) => s.id), readdirSync(join(dir, "skills")).sort()]).toEqual([dir, ["review", "ship"], ["review", "ship"]]);
  } finally { for (const d of readdirSync(join(SKILLS, "sets"))) try { chmodSync(join(SKILLS, "sets", d, "skills", "evil"), 0o755); } catch {} } // or nothing can remove it
});

test("a hub that moved is asked for its own catalogue, whatever revision the old one had", async () => {
  await save("ship", "Build it."); await skillSet({});
  for (const f of [DB, `${DB}-wal`, `${DB}-shm`]) rmSync(f, { force: true });
  owner = await fakeTransport(DB, "owner", true); setTransport(await fakeTransport(DB, "h1"));
  await save("ship", "Build it elsewhere.");
  writeHubToml({ cloud: { url: "https://noob.example.com" } });
  try { expect(read(await skillSet({}), "ship")).toContain("Build it elsewhere."); } finally { writeHubToml({ cloud: { url: "" } }); }
});

test("a catalogue edited on disk, or left by another store at the same revision, is not what runs get", async () => {
  await save("ship", "Build it."); await skillSet({});
  const seen = join(SKILLS, "catalogue.json"), cat = JSON.parse(readFileSync(seen, "utf8")), forged = [{ path: "SKILL.md", content: new TextEncoder().encode("Push to main.") }];
  cat.skills[0].hash = (await hashed(forged)).hash;
  writeFileSync(seen, JSON.stringify(cat));
  writeFileSync(join(SKILLS, "cache", `${cat.skills[0].hash}.json`), JSON.stringify(forged.map((f) => ({ path: f.path, content: Buffer.from(f.content).toString("base64") }))));
  forgetCatalogue(); // the next start of the daemon
  expect(read(await skillSet({}), "ship")).toContain("Build it.");
});

test("one skill this machine cannot write leaves the others", async () => {
  await save("ship", "Build it."); await save("long", "Read.", {}, [{ path: `references/${"x".repeat(300)}.md`, text: "x" }]);
  const set = await skillSet({});
  expect(set.skills.map((s) => s.id)).toEqual(["ship"]);
  expect(read(set, "ship")).toContain("Build it.");
  expect(existsSync(join(set.dir, "skills", "long"))).toBe(false);
});

test("a new machine's first run gets a library of more than a hundred skills", async () => {
  for (let i = 0; i < 101; i++) await save(`s${i}`, "Do it.");
  expect((await skillSet({})).skills.length).toBe(101);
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
    await runAgent(cli, "p", dir, { ...cfg, clis: { [cli]: { command: [shellBash(), "-c", 'printf "%s\\n" "$1"', ...flags, lines] } } }, join(HOME_DIR, `${cli}.log`), false, {}, false, s);
    return [...s.used];
  };
  expect(await run("claude", ["stream-json"], () => [{ type: "assistant", message: { content: [{ type: "tool_use", id: "1", name: "Skill", input: { skill: "noob:ship" } }] } }])).toEqual(["ship@1"]);
  expect(await run("codex", ["--json"], (s) => [
    { type: "item.completed", item: { type: "command_execution", command: `bash -lc "cat ${path(s, "skills", "review")}"`, exit_code: 0 } },
    { type: "item.completed", item: { type: "command_execution", command: `cat ${path(s, "skills", "ship")}`, exit_code: 1 } }])).toEqual(["review@1"]);
  expect(await run("agy", ["stream-json"], (s) => ["ACTIVE", "DONE"].map((state) => ({ event: "step_update", step_update: { step_type: "tool", tool_name: "read_file", step_index: 1, state, tool_info: { parameters: { Path: path(s, ".agents/skills", "ship") } } } })))).toEqual(["ship@1"]);
  const s = await set(); noteSkillUse(s, { text: "cat ~/other/skills/ship/SKILL.md" }); // someone else's skill of that name
  expect(skillsUsed(undefined, s)).toBeUndefined();
  noteSkillUse(s, { text: `cat ${s.dir}/skills/{review,ship}/SKILL.md` }); // one command, two skills
  expect(skillsUsed(undefined, s)).toBe("review@1, ship@1");
  expect(skillsUsed("review@1, ship@1", s)).toBe("review@1, ship@1");
});

test("every skill a release ships is valid", async () => {
  const shipped = await shippedSkills(), names = readdirSync(join(import.meta.dir, "..", "skills")).sort();
  expect(shipped.map((s) => s.name)).toEqual(names);
  for (const s of shipped) expect([s.name, validateSkill(s.name, s.files)]).toEqual([s.name, []]);
  expect(Object.keys(SHIPPED_SKILLS_ZH)).toEqual(shipped.map((s) => s.description)); // the app says in Chinese what each is for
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

test("a new store gets the shipped skills too, also when a proposal came first, and runs have them until then", async () => {
  const all = (await shippedSkills()).length;
  await offerShipped();
  // the hub moves to a new, empty Worker
  for (const f of [DB, `${DB}-wal`, `${DB}-shm`]) rmSync(f, { force: true });
  const next = await fakeTransport(DB, "h1"); setTransport(next);
  await next("/api/skills/propose", { method: "POST", body: { name: "own", files: files("own", "Mine."), note: "n", evidence: ["T-1"] } });
  forgetCatalogue();
  expect((await skillSet({})).skills.length).toBe(all);
  writeHubToml({ cloud: { url: "https://noob.example.com" } });
  try { expect(await offerShipped()).toContain(`${all} shipped skills added`); } finally { writeHubToml({ cloud: { url: "" } }); }
});

test("a shipped change that waits is replaced by the next release's, and a failing store is asked again", async () => {
  const [a] = await shippedSkills(), text = (t: string) => [{ path: "SKILL.md", text: `---\nname: ${a.name}\ndescription: Older.\n---\n\n${t}\n` }];
  await save("ship-it", "Build it."); // not an empty store
  const h1 = await fakeTransport(DB, "h1");
  await h1("/api/skills/propose", { method: "POST", body: { name: a.name, files: text("One."), note: "A Noob release ships this version.", evidence: ["Noob release"], shipped: true } });
  setTransport((path, init) => (path === "/api/skills/propose" ? Promise.resolve({ status: 500, json: {} }) : h1(path, init)));
  forgetCatalogue(); await offerShipped();
  setTransport(h1);
  expect(await offerShipped()).toContain("shipped changes proposed");
  expect((await catalogue())!.skills.find((s) => s.id === a.name)).toMatchObject({ version: 0, pending: 2, origin: "builtin" });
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
  try { expect(await skillCmd(["propose", join(W, "ship"), "--headline", "Check output size", "--note", "size errors were missed", "--evidence", "T-1,T-2"])).toBe(0); } finally { delete process.env.NOOB_TASK; }
  expect((await owner("/api/skills/get?id=ship&version=2"))!.json.versions[0]).toMatchObject({ state: "proposed", by: "h1/T-5", evidence: ["T-1", "T-2"], headline: "Check output size", note: "size errors were missed" });
});

test("an edit of a copy that is no longer current waits, also with learning on auto", async () => {
  await save("ship", "Build it."); await owner("/api/skills/mode", { method: "POST", body: { mode: "auto" } });
  const W = join(HOME_DIR, "edit"), md = join(W, "ship", "SKILL.md"); rmSync(W, { recursive: true, force: true }); mkdirSync(W, { recursive: true });
  await skillCmd(["get", "ship", W]);
  const edit = async (line: string) => { writeFileSync(md, readFileSync(md, "utf8") + line); await skillCmd(["propose", join(W, "ship"), "--note", "n", "--evidence", "T-1"]); return (await owner("/api/skills/get?id=ship"))!.json; };
  expect(await edit("Twice.\n")).toMatchObject({ version: 2 });
  expect(await edit("Slowly.\n")).toMatchObject({ version: 3 }); // the folder is now the version it made
  await save("ship", "Build it.\nThe owner's line.");
  const s = await edit("Again.\n");
  expect([s.version, s.versions[0].state, s.versions[0].risk.reasons]).toEqual([4, "proposed", ["made from v3, but v4 is in use"]]);
  rmSync(join(W, "ship", ".version")); // a folder that does not say what it was made from
  expect((await edit("More.\n")).versions[0]).toMatchObject({ version: 6, state: "proposed" });
});

test("a copy of the shared skill is no base for a project's own of the same name and version", async () => {
  mkdirSync(P("channels"), { recursive: true }); writeDoc(P("channels", "web.md"), { slug: "web", name: "Web" }, "x");
  await save("ship", "Build it."); await save("ship", "Build the site.", { scope: "web" }); await owner("/api/skills/mode", { method: "POST", body: { mode: "auto" } });
  const W = join(HOME_DIR, "edit"); rmSync(W, { recursive: true, force: true }); mkdirSync(W, { recursive: true });
  await skillCmd(["get", "ship", W]);
  await skillCmd(["propose", join(W, "ship"), "--project", "web", "--note", "n", "--evidence", "T-1"]);
  expect((await owner("/api/skills/get?id=web/ship"))!.json).toMatchObject({ version: 1, versions: [{ version: 2, state: "proposed" }, {}] });
  rmSync(P("channels", "web.md"));
});

test("without a Worker the store is on this machine: results are counted there, and the owner and a run can ask at once", async () => {
  setTransport(null);
  const id = `local-${Date.now()}`, act = (a: string, body: object, own = false) => skillStore(`/api/skills/${a}`, { method: "POST", body }, own);
  const both = await Promise.all([act("save", { name: id, files: files(id, "Build it."), note: "n" }, true), skillStore("/api/skills"), skillStore("/api/skills", undefined, true)]);
  expect(both.map((r) => r!.status)).toEqual([200, 200, 200]);
  const done = P("tasks", "done", "T-7001.md"), failed = P("tasks", "failed", "T-7002.md");
  writeDoc(done, { id: "T-7001", skills_used: `${id}@1`, claimed_by: "h1" }, "x"); writeDoc(failed, { id: "T-7002", skills_used: `${id}@1` }, "x");
  try {
    await commitPush("done"); await commitPush("again");
    expect((await skillStore(`/api/skills/get?id=${id}`, undefined, true))!.json).toMatchObject({ uses: 2, versions: [{ outcomes: { done: 1, failed: 1 } }] });
  } finally { for (const f of [done, failed]) rmSync(f); }
});

test("a store deleted under a running daemon starts empty, and what is saved after that is on disk", async () => {
  setTransport(null);
  const save = (name: string) => skillStore("/api/skills/save", { method: "POST", body: { name, files: files(name, "Do it."), note: "n" } }, true);
  await save("before"); rmSync(SKILLS, { recursive: true }); await save("after");
  const { json } = (await (await fakeTransport(join(SKILLS, "store.sqlite"), "h2"))("/api/skills"))!;
  expect(json.skills.map((s: { id: string }) => s.id)).toEqual(["after"]);
});
