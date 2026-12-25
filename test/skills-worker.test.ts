// Skills through the whole Worker: who may do what, the status revision owner clients follow, and use counted from
// ordinary task commits.
import { expect, test } from "bun:test";
import { localHub } from "./hub-local";

const files = (body: string) => [{ path: "SKILL.md", text: `---\nname: ship\ndescription: Use when shipping.\n---\n${body}\n` }];

test("the Worker serves skills to machines and owners, and only a signed-in owner publishes", async () => {
  const h = await localHub();
  expect((await h.call("wrong", "/api/skills")).status).toBe(401);
  expect((await h.machine("/api/skills/seed", { body: { skills: [{ name: "ship", files: files("Build.") }] } })).json.added).toBe(1);
  const before = (await h.owner("/api/status")).json.skills;
  expect(before).toMatchObject({ mode: "review", pending: 0 });

  const p = (await h.machine("/api/skills/propose", { body: { name: "ship", files: files("Build.\nTest."), note: "tests were missed", evidence: ["T-7"], task: "T-7" } }, "h2")).json;
  expect(p).toMatchObject({ version: 2, state: "proposed" });
  expect((await h.machine("/api/skills/publish", { body: { id: "ship", version: 2 } })).status).toBe(403);
  expect((await h.owner("/api/status")).json.skills).toMatchObject({ pending: 1, rev: before.rev + 1 });
  expect((await h.owner("/api/skills/publish", { body: { id: "ship", version: 2 } })).status).toBe(200);
  const s = (await h.owner("/api/skills/get?id=ship")).json;
  expect(s).toMatchObject({ version: 2, files: [{ path: "SKILL.md" }] });
  expect(s.versions[0]).toMatchObject({ by: "h2/T-7", evidence: ["T-7"] });

  const task = btoa("---\nid: T-9\nskills_used: ship@2\nclaimed_by: h2\ncli_used: agy\n---\nbody\n");
  expect((await h.machine("/api/files/commit", { body: { msg: "done", changes: [{ path: "tasks/done/T-9.md", base_version: 0, content: task }] } }, "h2")).status).toBe(200);
  expect((await h.owner("/api/skills/get?id=ship")).json.recent).toMatchObject([{ task: "T-9", version: 2, host: "h2", cli: "agy", outcome: "done" }]);
});
