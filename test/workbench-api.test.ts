// What the app's pages ask for: a project's edits, the owner's file edits and search, one automation's runs, "run now".
import { afterAll, beforeEach, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { channelEdit, historyQuery, parseChannel, taskHistory } from "../cloud/src/tools";
import { localStore } from "../src/brain";
import { channels, projectPrompt, updateChannel } from "../src/channels";
import { DATA, P, writeDoc } from "../src/core";
import { level } from "../src/work";
import { localHub } from "./hub-local";

const reset = () => { for (const d of ["channels", "tasks"]) rmSync(P(d), { recursive: true, force: true }); };
beforeEach(reset);
afterAll(reset);

test("a project is opened, edited and archived from the app, and its runs are told its repositories and notes", () => {
  expect(channelEdit({})).toBe("slug or name required");
  expect(channelEdit({ slug: "../x" })).toBe("slug required");
  const made = channelEdit({ name: "Mail app", goal: "ship it", repos: ["https://github.com/acme/mail.git", "bad repo;rm", "~/work/mail"] }) as any;
  expect(made).toEqual({ slug: "mail-app", create: true, name: "Mail app", goal: "ship it", repos: ["acme/mail", "~/work/mail"] });
  updateChannel(made.slug, made);
  updateChannel(made.slug, channelEdit({ slug: "mail-app", notes: "Tests run with `make check`." }) as any);
  expect(channels()[0]).toMatchObject({ slug: "mail-app", goal: "ship it", repos: ["acme/mail", "~/work/mail"], notes: "Tests run with `make check`.", status: "active" });
  expect(projectPrompt("mail-app")).toContain("Repositories: acme/mail, ~/work/mail\nTests run with `make check`.");
  expect(projectPrompt("")).not.toContain("make check"); // another project's notes stay out
  updateChannel(made.slug, { repos: [], archived: true });
  expect(channels()[0]).toMatchObject({ repos: [], status: "archived", notes: "Tests run with `make check`." });
  // an old file whose goal is its body has no notes; a first note keeps that goal
  expect(parseChannel("channels/old.md", "---\nname: Old\n---\nkeep it running\n")).toMatchObject({ goal: "keep it running", notes: "" });
});

test("the history narrows to one automation or project, and says which runs found nothing to do", () => {
  const task = (id: string, meta: Record<string, string>, summary: string) => writeDoc(P("tasks", "done", `${id}.md`), { id, title: id, finished: `2026-12-0${id.slice(-1)}T00:00:00Z`, ...meta }, `ask\n\n## Run 2026-12-01 · h1 · claude\n**done** — ${summary}\n`);
  task("T-1", { source: "routine:watch", skills_used: "triage-inbound@3" }, "nothing new");
  task("T-2", { source: "approved:routine:watch", channels: "mail-app" }, "nothing new");
  task("T-3", { source: "owner", channels: "mail-app" }, "fixed the crash");
  const st = localStore({ acts: {}, status: () => ({}), feed: () => [], root: DATA });
  const runs = taskHistory(st, { routine: "watch" }).tasks;
  expect(runs.map((t) => [t.id, t.quiet, t.skills])).toEqual([["T-2", undefined, undefined], ["T-1", true, "triage-inbound@3"]]);
  expect(taskHistory(st, { channel: "mail-app" }).tasks.map((t) => t.id)).toEqual(["T-3", "T-2"]);
  // GET /api/tasks?q= also searches words of the latest run summary
  expect(taskHistory(st, { query: "crash" }).tasks.map((t) => t.id)).toEqual(["T-3"]);
  expect(taskHistory(st, { query: "T-3 fixed" }).tasks.map((t) => t.id)).toEqual(["T-3"]);
});

test("automation history includes only its direct follow-ups on request, even if a filter hides the run", () => {
  for (const [id, source, folder] of [["T-0001", "approved:routine:watch", "done"], ["T-0002", "approved:followup:T-0001", "active"],
    ["T-0003", "followup:T-0002", "active"], ["T-0004", "followup:T-0001", "inbox"]])
    writeDoc(P("tasks", folder, `${id}.md`), { id, title: id, source }, "");
  const st = localStore({ acts: {}, status: () => ({}), feed: () => [], root: DATA });
  const get = (params: string) => taskHistory(st, historyQuery(new URLSearchParams("routine=watch" + params)));
  expect(get("").total).toBe(1);
  expect(get("").tasks[0]).not.toHaveProperty("parent");
  expect(get("&followups=1").total).toBe(3);
  expect(get("&followups=1&state=active")).toMatchObject({ total: 1, tasks: [{ id: "T-0002", parent: "T-0001" }] });
});

test("an area set back to the default (null) uses the default again", () => {
  const at = (watch: unknown) => level({ autonomy: { level: "onboarding", areas: { watch } } } as any, { source: "routine:watch" });
  expect([at("autonomous"), at(null), at(undefined)]).toEqual(["autonomous", "onboarding", "onboarding"]);
});

test("the Worker: the owner edits and searches rules and knowledge; machines cannot, nor press the owner's buttons", async () => {
  const { owner, machine } = await localHub();
  const write = (body: unknown) => owner("/api/files/write", { body });
  expect((await write({ path: "config.toml", content: "x", version: 0 })).status).toBe(400);
  expect((await write({ path: "knowledge/../config.toml", content: "x", version: 0 })).status).toBe(400);
  const v1 = (await write({ path: "knowledge/mail-app.md", content: "Deploys go out on Tuesday.\n", version: 0 })).json.version;
  expect(v1).toBeGreaterThan(0);
  expect((await write({ path: "knowledge/mail-app.md", content: "stale", version: 0 })).status).toBe(409);
  expect((await write({ path: "knowledge/mail-app.md", content: "Deploys go out on Friday.\n", version: v1 })).status).toBe(200);
  expect((await owner("/api/files/search?q=deploys friday")).json.files).toMatchObject([{ path: "knowledge/mail-app.md", lines: ["Deploys go out on Friday."] }]);
  expect((await owner("/api/files/search?q=tuesday")).json.files).toEqual([]);
  for (const [path, body] of [["/api/files/write", { path: "policies/autonomy.md", content: "auto", version: 0 }], ["/api/routines/run", { name: "watch" }], ["/api/channels", { name: "X" }], ["/api/messages", { text: "A", reply_to: "D-0001" }], ["/api/push/answer", { ref: "D-0001", answer: "A" }]] as const) expect((await machine(path, { body })).status).toBe(403);
  expect((await machine("/api/settings", { method: "PUT", body: { autonomy: { level: "autonomous" } } })).status).toBe(403);
  expect((await owner("/api/channels", { body: { name: "Mail app" } })).json).toEqual({ ok: true, slug: "mail-app" });
  expect((await owner("/api/routines/run", { body: { name: "watch" } })).status).toBe(200);
  expect((await owner("/api/routines/run", { body: {} })).status).toBe(400);
});

test("the Worker reserves one run until the primary reports the queued task, including across two quick taps", async () => {
  const { owner, machine } = await localHub();
  const active = [{ source: "routine:links", id: "T-0001" }];
  const push = (recent: unknown[]) => machine("/api/host/state", { method: "PUT", body: { status: { active, recent } } });
  const run = () => owner("/api/routines/run", { body: { name: "links" } });
  await push([]);
  expect((await run()).json).toEqual({ ok: true, queued: true });
  expect((await run()).status).toBe(409);
  const { items } = (await machine("/api/host/inbox")).json;
  expect(items).toHaveLength(1);
  await push([{ source: "approved:routine:links", state: "inbox" }]);
  await machine(`/api/host/inbox?after=${items[0].seq}`);
  expect((await run()).status).toBe(409);
  await push([]);
  expect((await run()).status).toBe(200);
});
