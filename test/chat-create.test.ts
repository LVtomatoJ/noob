// The owner opens a project or starts an automation by saying so in the chat. Nobody else gets there.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { DATA, P, writeDoc } from "../src/core";
import { type Model, dataActs, localStore, think } from "../src/brain";
import { channels, createChannel, resolveChannels, updateChannel } from "../src/channels";
import { acceptRule, holdUnapproved } from "../src/guard";
import { runTool, toolsFor } from "../cloud/src/tools";

const reset = () => { for (const p of ["channels", "tasks", "journal", "settings.json", "config.toml"]) rmSync(P(p), { recursive: true, force: true }); acceptRule("settings.json"); acceptRule("config.toml"); };
beforeEach(() => mkdirSync(P("journal"), { recursive: true }));
afterEach(reset);

const store = () => localStore({ status: () => ({}), feed: () => [], root: DATA, acts: {
  ...dataActs("pc", { pull: async () => true, push: async () => true }),
  create_task: async (op) => ({ ok: true, id: "T-0001", channels: resolveChannels(op.channels, true) }), // as src/cli.ts does for the chat
} });
/** What the chat does with a message, given the turns its model takes. */
async function say(turns: object[], mode?: "do") {
  const seen: string[] = [], posted: string[] = [];
  const model: Model = { open: async () => ({ close() {}, send: async (t) => { seen.push(t); return JSON.stringify(turns.shift() ?? {}); } }) };
  const out = await think({ text: "…", mode }, store(), model, (r) => { posted.push(r); });
  return { seen, posted, calls: out.calls.map((c) => [c.tool, c.ok]) };
}
const call = (tool: string, args: object) => ({ tool, args });
const routines = () => JSON.parse(readFileSync(P("settings.json"), "utf8")).routines;

test("both tools are the chat's alone", () => {
  for (const tool of ["create_project", "create_automation"]) {
    expect(toolsFor("brain").find((t) => t.name === tool)?.write).toBe(true);
    expect(toolsFor("mcp").some((t) => t.name === tool)).toBe(false);
  }
});

test("a project: opened once, with its goal and repositories, alone or with the first work in it", async () => {
  const weekly = { name: "周刊", goal: "周刊按时出刊", repos: ["https://github.com/acme/weekly"] };
  expect((await say([{ calls: [call("create_project", weekly)], reply: "已开项目「周刊」。" }])).posted).toEqual(["已开项目「周刊」。"]);
  expect(channels()).toMatchObject([{ name: "周刊", goal: "周刊按时出刊", repos: ["acme/weekly"], status: "active" }]);

  // there already, also when archived: said, not opened again and not written over
  updateChannel(channels()[0]!.slug, { archived: true });
  for (const [tool, args] of [["create_project", { ...weekly, goal: "other" }], ["create_task", { title: "x", channels: [{ ...weekly, goal: "other" }] }]] as const) {
    const again = await say([{ calls: [call(tool, args)], reply: "已开。" }, { reply: "已经有了。" }]);
    expect(again.seen[1]).toContain("exists already, archived");
    expect(again.posted).toEqual(["已经有了。"]);
  }
  expect(channels()).toMatchObject([{ goal: "周刊按时出刊", status: "archived" }]);

  // a new one and the work for it in one line: two tasks land in the same project
  const site = { name: "Site", goal: "The site works", repos: "acme/site" };
  const both = await say([{ calls: [call("create_task", { title: "Translate", channels: [site] }), call("create_task", { title: "New font", channels: [site] })], reply: "OK." }]);
  expect(both.calls).toEqual([["create_task", true], ["create_task", true]]);
  expect(channels().find((c) => c.slug === "site")?.repos).toEqual(["acme/site"]);
  expect(channels()).toHaveLength(2);

  // both ways at once: still one project
  const news = { name: "News", goal: "Know what happened" };
  expect((await say([{ calls: [call("create_task", { title: "a", channels: ["News"] }), call("create_task", { title: "b", channels: [news] }), call("create_project", news)], reply: "OK." }])).calls)
    .toEqual([["create_project", true], ["create_task", true], ["create_task", true]]);
  expect(channels().filter((c) => c.name === "News")).toHaveLength(1);

  const bad = async (args: object) => { const r = await runTool(store(), "create_project", args); return r.ok ? "" : r.error; };
  expect(await bad({ name: "No goal" })).toContain("its goal");
  expect(await bad({ name: "Bad", goal: "x", repos: ["a b; rm"] })).toContain("owner/name");
  expect(await bad({ name: "Site!", goal: "x" })).toContain("too close");
  // the planner and the runs name projects the same way and still open none
  expect(resolveChannels([{ name: "Docs", goal: "The docs are right" }])).toEqual([]);
  expect(channels()).toHaveLength(3);
});

test("an automation: what the app's form saves and nothing more, with its next run under the reply", async () => {
  createChannel("Website", "The site works");
  writeFileSync(P("config.toml"), '[autonomy.areas]\ncheck-links = "autonomous"\n');
  acceptRule("config.toml");
  writeDoc(P("tasks", "active", "T-0009.md"), { id: "T-0009", claimed_by: "pc", source: "idle" }, "x"); // a run is going on here
  const ask = { name: "Check links", prompt: "Look for broken links.", every: "daily 08:00", project: "Website" };
  const made = await say([{ calls: [call("create_automation", { ...ask, cli: "codex", readonly: true, autonomy: "autonomous" })], reply: "已设好。" }]);
  // not the name some area has its own autonomy under
  expect(routines()).toEqual({ "check-links-2": { desc: "Check links", prompt: "Look for broken links.", every: "daily 08:00", enabled: true, project: "website", created: expect.any(String) } });
  expect(made.posted).toHaveLength(1);
  expect(made.posted[0]).toMatch(/^已设好。\n\n下次运行：.*08:00$/);
  expect(holdUnapproved("pc", undefined)).toEqual([]); // the owner's rule, not a change of the run's

  const refused = async (args: object, why: string) => {
    const r = await say([{ calls: [call("create_automation", { ...ask, name: "Other", ...args })], reply: "已设好。" }, { reply: "几点？" }]);
    expect(r.seen[1]).toContain(why);
    expect(r.posted).toEqual(["几点？"]);
  };
  await refused({ name: "check links" }, "exists already");
  await refused({ every: "" }, "ask them");
  await refused({ every: "monthly 1 08:00" }, "no schedule");
  await refused({ project: "Nowhere" }, 'no project "Nowhere"');
  expect(Object.keys(routines())).toHaveLength(1);

  // for a project opened in the same breath, by its name or as itself
  const issue = call("create_automation", { ...ask, name: "出刊", every: "weekly FRI 17:00", project: "周刊" });
  const both = await say([{ calls: [issue, call("create_project", { name: "周刊", goal: "按时出刊" })], reply: "" }]);
  expect(both.calls).toEqual([["create_project", true], ["create_automation", true]]);
  expect(both.posted[0]).toMatch(/^建好了：「周刊」、「出刊」。\n\n「出刊」下次运行：.*17:00$/); // told even when the model says nothing
  expect(routines()["出刊"]).toMatchObject({ project: resolveChannels(["周刊"])[0], every: "weekly FRI 17:00" });
  await say([{ calls: [call("create_automation", { ...ask, name: "Digest", project: { name: "News", goal: "Know what happened" } })], reply: "" }]);
  expect(routines().digest).toMatchObject({ project: "news" });
  // one of two that fails: what the model wrote is not true then
  const twice = call("create_project", { name: "Shop", goal: "It sells" });
  expect((await say([{ calls: [twice, twice], reply: "都开好了。" }])).posted[0]).toMatch(/^建好了：「Shop」。\n\n没有办成：\n\nShop /);
});

test("a line the chat wrote itself opens nothing, though the owner pressed it", async () => {
  const project = { name: "Weekly", goal: "It comes out" };
  const calls = [call("create_project", project), call("create_automation", { name: "a", prompt: "b", every: "1h" }), call("create_task", { title: "x", channels: [project] })];
  const r = await say([{ calls, reply: "" }, { calls: [call("create_task", { title: "x" })], reply: "" }], "do");
  expect(r.calls).toEqual([["create_project", false], ["create_automation", false], ["create_task", false], ["create_task", true]]);
  expect(channels()).toEqual([]);
});
