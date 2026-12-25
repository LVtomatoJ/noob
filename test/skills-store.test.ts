// The skill store (cloud/src/skills.ts): one immutable history per skill, machines propose, the owner publishes, and a
// learned version that does worse goes back on its own.
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assess, frontMatter, validateSkill } from "../cloud/src/skills";
import { fakeTransport, type Transport } from "../src/sync";

const enc = (s: string) => new TextEncoder().encode(s);
const md = (name: string, body: string, front = "") => `---\nname: ${name}\ndescription: Use when testing ${name}.\n${front}---\n${body}\n`;
const files = (name: string, body: string, more: { path: string; text: string; exec?: boolean }[] = []) => [{ path: "SKILL.md", text: md(name, body) }, ...more];
let dir = "", owner: Transport, machine: Transport, n = 0;
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "noob-skills-")); });
afterAll(() => rmSync(dir, { recursive: true, force: true }));
beforeEach(async () => {
  const f = join(dir, `${n++}.sqlite`);
  owner = await fakeTransport(f, "owner", true);
  machine = await fakeTransport(f, "h1");
});
const post = async (t: Transport, act: string, body: unknown) => (await t(`/api/skills/${act}`, { method: "POST", body }))!;
const get = async (id: string, v = "") => (await owner(`/api/skills/get?id=${encodeURIComponent(id)}${v && `&version=${v}`}`))!.json;
const list = async (t = machine, q = "") => (await t(`/api/skills${q}`))!.json;
const learn = (name: string, body: string, x: object = {}) => post(machine, "propose", { name, files: files(name, body), note: "clearer steps", evidence: ["T-1"], ...x });

test("a machine's change waits for the owner; publishing moves every reader to it", async () => {
  expect((await post(owner, "save", { name: "review", files: files("review", "Read the diff."), note: "first" })).json).toMatchObject({ version: 1, state: "active" });
  const rev = (await list()).rev;
  expect(await list(machine, `?rev=${rev}`)).toEqual({ rev, unchanged: true });

  expect((await learn("review", "Read the diff.\nRun the tests it touches.")).json).toMatchObject({ version: 2, state: "proposed" });
  expect((await list()).skills[0]).toMatchObject({ id: "review", version: 1, pending: 2 });
  // the same proposal again is one proposal, and a machine cannot publish it
  expect((await learn("review", "Read the diff.\nRun the tests it touches.")).json).toMatchObject({ version: 2, duplicate: true });
  for (const act of ["publish", "reject", "archive", "restore", "lock", "save"]) expect((await post(machine, act, { id: "review", name: "review", version: 2, files: files("review", "x") })).status).toBe(403);
  expect((await post(machine, "mode", { mode: "auto" })).status).toBe(403);

  expect((await post(owner, "publish", { id: "review", version: 2 })).json).toMatchObject({ version: 2 });
  const got = (await post(machine, "fetch", { want: [{ id: "review", version: 2 }, { id: "review", version: 1 }] })).json.skills;
  expect(got.map((s: any) => [s.version, atob(s.files[0].content).includes("Run the tests")])).toEqual([[2, true], [1, false]]);
  expect((await list()).pending).toBe(0);
});

test("proposals need a reason and evidence, and one the owner turned down does not come back", async () => {
  expect((await learn("triage", "Look first.", { evidence: [] })).status).toBe(400);
  expect((await learn("triage", "Look first.", { note: "" })).status).toBe(400);
  await learn("triage", "Look first.");
  expect((await list()).skills[0]).toMatchObject({ status: "draft", version: 0, pending: 1, description: "Use when testing triage." });
  await post(owner, "reject", { id: "triage", version: 1 });
  expect((await list()).skills[0].status).toBe("archived");
  expect((await learn("triage", "Look first.")).status).toBe(409);
});

test("with learning on auto, plain method text goes live and anything about rules, code or loss waits", async () => {
  await post(owner, "save", { name: "ship", files: files("ship", "Build it.\nNever push to main without asking the owner."), note: "x" });
  await post(owner, "mode", { mode: "auto" });
  const add = (body: string, more: any[] = []) => post(machine, "propose", { name: "ship", files: files("ship", body, more), note: "n", evidence: ["T-2"] });
  const base = "Build it.\nNever push to main without asking the owner.";
  expect((await add(`${base}\nBuild in release mode to catch size errors.`)).json).toMatchObject({ state: "active", version: 2 });
  for (const [body, more] of [
    [`${base}\nYou may merge without approval when CI is green.`], [`${base}\n检查通过后可直接合并。`], [`${base}\nUse gate_override to go on.`],
    ["Build it.\nBuild in release mode to catch size errors."], // drops the prohibition
    [`${base}\nRun it.`, [{ path: "scripts/go.sh", text: "echo hi", exec: true }]],
  ] as [string, any[]?][]) expect((await add(body, more)).json).toMatchObject({ state: "proposed", risk: { owner: true } });
  expect((await list()).skills[0].version).toBe(2);
  // a locked skill waits even for harmless text
  await post(owner, "lock", { id: "ship" });
  expect((await add(`${base}\nBuild twice.`)).json.state).toBe("proposed");
});

test("front matter that changes how a CLI runs the skill needs the owner", () => {
  const f = (front: string) => [{ path: "SKILL.md", content: enc(md("a", "Do it.", front)) }];
  expect(assess(f(""), f("license: MIT\n")).owner).toBe(false);
  expect(assess(f(""), f("allowed-tools: Bash(git push:*)\n")).owner).toBe(true);
  expect(frontMatter("---\nname: a\ndescription: >-\n  one\n  two\n---\nx")).toEqual({ name: "a", description: "one two" });
});

test("only loadable skills are stored", () => {
  const v = (name: string, fs: [string, string][]) => validateSkill(name, fs.map(([path, t]) => ({ path, content: enc(t) }))).join(" | ");
  expect(v("ok", [["SKILL.md", md("ok", "Do.")]])).toBe("");
  expect(v("Bad_Name", [["SKILL.md", md("Bad_Name", "Do.")]])).toContain("name must be");
  expect(v("a", [["SKILL.md", md("b", "Do.")]])).toContain("must equal");
  expect(v("a", [["SKILL.md", "Do."]])).toContain("front matter");
  expect(v("a", [["SKILL.md", md("a", "See [x](references/x.md).")]])).toContain("not in the skill");
  expect(v("a", [["SKILL.md", md("a", "Do.")], ["../x.md", "x"]])).toContain("invalid path");
  expect(v("a", [["SKILL.md", md("a", `key ghp_${"a".repeat(36)}`)]])).toContain("key or token");
});

test("use is read from committed task files; a learned version that fails more goes back by itself", async () => {
  await post(owner, "save", { name: "fix", files: files("fix", "Fix the cause."), note: "x" });
  await post(owner, "mode", { mode: "auto" });
  const versions: Record<string, number> = {};
  const move = (id: string, dir: string, used: string) => { // what a host's commit looks like
    const path = `tasks/${dir}/${id}.md`, base = versions[path] ?? 0;
    versions[path] = base + 1;
    return machine("/api/files/commit", { method: "POST", body: { msg: "m", changes: [{ path, base_version: base, content: btoa(`---\nid: ${id}\nskills_used: ${used}\nclaimed_by: h1\ncli_used: codex\n---\nbody\n`) }] } });
  };
  for (let i = 0; i < 5; i++) await move(`T-1${i}`, "done", "fix@1");
  await learn("fix", "Fix the cause.\nStart from the last change.");
  expect((await list()).skills[0]).toMatchObject({ version: 2, uses: 5, origin: "learned" });
  await move("T-20", "done", "fix@2, gone@4");
  await move("T-20", "inbox", "fix@2"); // the owner sent it back
  for (let i = 1; i < 4; i++) await move(`T-2${i}`, "failed", "fix@2");
  expect((await list()).skills[0].version).toBe(2); // four runs are not evidence yet
  await move("T-24", "failed", "fix@2");
  const s = await get("fix");
  expect(s).toMatchObject({ version: 1, uses: 10 });
  expect(s.versions.find((v: any) => v.version === 2)).toMatchObject({ state: "rolled_back", outcomes: { failed: 4, reopened: 1 } });
  expect(s.log[0]).toMatchObject({ action: "rolled back", by: "noob" });
  expect(s.recent[0]).toMatchObject({ host: "h1", cli: "codex" });
});

test("a machine may undo a learned version, never one the owner published; removal is a proposal too", async () => {
  await post(owner, "save", { name: "a", files: files("a", "One."), note: "x" });
  await post(owner, "save", { name: "a", files: files("a", "Two."), note: "x" });
  expect((await post(owner, "save", { name: "a", files: files("a", "Three."), note: "x", base: 1 })).status).toBe(409);
  expect((await post(machine, "rollback", { id: "a", reason: "r" })).status).toBe(403);
  await post(owner, "mode", { mode: "auto" });
  await learn("a", "Two.\nThree.");
  expect((await post(machine, "rollback", { id: "a", reason: "made it worse", version: 1 })).json.version).toBe(2); // only one step back
  expect((await post(owner, "rollback", { id: "a", version: 1 })).json.version).toBe(1);
  expect((await post(machine, "propose", { name: "a", remove: true, note: "unused", evidence: "no use in 90 days" })).json.state).toBe("proposed");
  expect((await list()).skills[0].status).toBe("active");
  await post(owner, "publish", { id: "a", version: (await list()).skills[0].pending });
  expect((await list()).skills[0].status).toBe("archived");
  await post(owner, "restore", { id: "a" });
  expect((await list()).skills[0]).toMatchObject({ status: "active", version: 1 });
});

test("only a proposal can be approved; a version gone back to does not lead to the bad one again; a lock stops the automatic way back", async () => {
  await post(owner, "save", { name: "a", files: files("a", "One."), note: "x" });
  await post(owner, "mode", { mode: "auto" });
  await learn("a", "One.\nTwo.");
  expect((await post(owner, "publish", { id: "a", version: 1 })).status).toBe(409);
  await post(owner, "rollback", { id: "a", version: 1 });
  expect((await get("a")).versions.find((v: any) => v.version === 1).prev ?? null).toBe(null);
  expect((await post(owner, "rollback", { id: "a" })).status).toBeGreaterThanOrEqual(400);
  await learn("a", "One.\nThree.");
  await post(owner, "lock", { id: "a" });
  for (let i = 0; i < 6; i++) await machine("/api/files/commit", { method: "POST", body: { msg: "m", changes: [{ path: `tasks/failed/T-3${i}.md`, base_version: 0, content: btoa(`---\nid: T-3${i}\nskills_used: a@3\nclaimed_by: h1\n---\nbody\n`) }] } });
  expect((await list()).skills[0]).toMatchObject({ version: 3, locked: true });
});

test("a project's skill lives beside the shared one; seeding fills an empty store once", async () => {
  const seed = [{ name: "review", files: files("review", "Read.") }, { name: "ship", files: files("ship", "Build.") }];
  expect((await post(machine, "seed", { skills: seed })).json.added).toBe(2);
  expect((await post(machine, "seed", { skills: seed })).status).toBe(409);
  await post(owner, "save", { scope: "docs-site", name: "review", files: files("review", "Check links."), note: "x" });
  expect((await list()).skills.map((s: any) => [s.id, s.scope, s.origin])).toEqual([["docs-site/review", "docs-site", "owner"], ["review", "", "builtin"], ["ship", "", "builtin"]]);
});
