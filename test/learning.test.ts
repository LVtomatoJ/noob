// The cases a review run starts from (src/learning.ts), and the whole loop: a lesson becomes a skill change another
// machine works with.
import { afterAll, beforeEach, expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DATA, HOME_DIR, P, writeDoc } from "../src/core";
import { learningDigest } from "../src/learning";
import { forgetCatalogue } from "../src/skills";
import { fakeTransport, setTransport, type Transport } from "../src/sync";

if (!DATA.startsWith(tmpdir())) throw new Error("refusing to touch real data");
const DB = join(tmpdir(), `noob-learning-${process.pid}.sqlite`);
let owner: Transport;
const wipe = () => { for (const d of [P("tasks"), P("decisions"), P("memory", "experience"), join(HOME_DIR, "skills"), DB, `${DB}-wal`, `${DB}-shm`]) rmSync(d, { recursive: true, force: true }); };
beforeEach(async () => { wipe(); forgetCatalogue(); owner = await fakeTransport(DB, "owner", true); setTransport(await fakeTransport(DB, "h1")); });
afterAll(() => { setTransport(null); wipe(); });
const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();

test("the digest lists failures once per cause, the owner's corrections, and lessons several runs share", async () => {
  for (const [i, at] of [3, 2, 1].entries())
    writeDoc(P("tasks", "failed", `T-000${i}.md`), { id: `T-000${i}`, title: `sweep ${i}`, source: "routine:sweep", finished: ago(at) }, `x\n\n## Run ${ago(at)} · h1 · claude\n**failed** — login expired https://a.example/${"x".repeat(150 + i)}\n`);
  writeDoc(P("tasks", "failed", "T-0009.md"), { id: "T-0009", title: "old", finished: ago(40) }, "x");
  writeDoc(P("tasks", "done", "T-0010.md"), { id: "T-0010", title: "Ship the page", channels: "site", finished: ago(1), skills_used: "ship@1" }, `x\n\n## Owner follow-up ${ago(0.5)}\n> The button is still cut off on the phone\n`);
  writeDoc(P("decisions", "closed", "D-0001.md"), { id: "D-0001", task: "T-0010", channels: "site", question: "Which colour?", options: "A: blue | B: green", recommendation: "A", answer: "B", answered: ago(1), answered_by: "owner(chat)" }, "");
  writeDoc(P("decisions", "closed", "D-0002.md"), { id: "D-0002", question: "Agreed?", recommendation: "A", answer: "a", answered: ago(1), answered_by: "owner(chat)" }, "");
  mkdirSync(P("memory", "experience"), { recursive: true });
  const day = ago(1).slice(0, 10);
  writeFileSync(P("memory", "experience", "site.md"), `- Take the phone screenshot at 390 px before reporting _(T-0010, ${day})_\n- Unrelated trap in the build cache _(T-0011, ${day})_\n- Before reporting take the phone screenshot at 390 px width _(T-0012, ${day})_\n`);
  await owner("/api/skills/save", { method: "POST", body: { name: "ship", files: [{ path: "SKILL.md", text: "---\nname: ship\ndescription: Use when shipping.\n---\nShip it.\n" }], note: "n" } });
  const d = await learningDigest(7);
  expect(d).toMatch(/3×, newest T-0002 \[failed\] sweep 2 \(sweep\): .*login expired <long link>/);
  expect(d).not.toContain("T-0009");
  expect(d).toContain('T-0010 [done] Ship the page (site; skills ship@1)\n  owner: "The button is still cut off on the phone"');
  expect(d).toContain('D-0001 (T-0010, site) Which colour?: recommended "A: blue", the owner answered "B: green"');
  expect(d).not.toContain("D-0002");
  expect(d).toMatch(/- 2× .*390 px.* \[site: T-0010, T-0012\]/);
  expect(await learningDigest(7)).toBe(d); // reading changes nothing
});
