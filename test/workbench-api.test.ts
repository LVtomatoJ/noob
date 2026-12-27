// What the app's pages ask for: a project's edits, the owner's file edits and search, one automation's runs, "run now".
import { afterAll, beforeEach, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { channelEdit, historyQuery, parseChannel, taskHistory, taskInfo } from "../cloud/src/tools";
import { localStore } from "../src/brain";
import { channels, projectPrompt, updateChannel } from "../src/channels";
import { DATA, P, writeDoc } from "../src/core";
import { handleOwnerMessage, setOwnerTask, setRestoreTask, setRetryTask, startServer, status as hubStatus } from "../src/server";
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
  expect((await write({ path: "knowledge/mail-app.md", content: "# Mail app\n\nDeploys go out on Friday.\n", version: v1 })).status).toBe(200);
  expect((await owner("/api/files/search?q=deploys friday")).json.files).toMatchObject([{ path: "knowledge/mail-app.md", title: "Mail app", lines: ["Deploys go out on Friday."] }]);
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
  const push = (recent: unknown[]) => machine("/api/host/state", { method: "PUT", body: { status: { active, recent }, inbox: ["run_queued"] } });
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

test("task changes, pulls and source message appear in status, tasks list and tasks/get locally and on the Worker", async () => {
  const changes = { files: 2, added: 11, removed: 4 };
  const pulls = [{ url: "https://github.com/acme/website/pull/42", title: "Fix login", state: "open" as const }];
  const activeMeta = { id: "T-0201", title: "Active work", agent: "lead", claimed_by: "studio", started: "2026-12-20T10:00:00Z", created: "2026-12-20T09:59:00Z", message: "ev-msg-1", changes: JSON.stringify(changes), pulls: JSON.stringify(pulls) };
  const doneMeta = { id: "T-0202", title: "Done work", agent: "lead", claimed_by: "studio", finished: "2026-12-20T11:00:00Z", created: "2026-12-20T10:00:00Z", message: "ev-msg-2", changes: JSON.stringify({ files: 3 }), pulls: JSON.stringify([{ url: "https://github.com/acme/website/pull/39", title: "Compress images", state: "merged" }]) };
  writeDoc(P("tasks", "active", "T-0201.md"), activeMeta, "fix it");
  writeDoc(P("tasks", "done", "T-0202.md"), doneMeta, "compress\n\n## Run 2026-12-20T11:00:00Z · studio · claude\n**done** — Compressed 3 images\n");

  const s = hubStatus();
  expect(s.active.find((t) => t.id === "T-0201")).toMatchObject({ changes, pulls, message: "ev-msg-1" });
  expect(s.recent.find((t) => t.id === "T-0202")).toMatchObject({ changes: { files: 3 }, pulls: [{ url: "https://github.com/acme/website/pull/39", title: "Compress images", state: "merged" }], message: "ev-msg-2" });

  const st = localStore({ acts: {}, status: () => ({}), feed: () => [], root: DATA });
  expect(taskHistory(st).tasks.find((t) => t.id === "T-0201")).toMatchObject({ changes, pulls, message: "ev-msg-1" });
  expect(taskInfo(st, "T-0202")).toMatchObject({ changes: { files: 3 }, pulls: [{ url: "https://github.com/acme/website/pull/39", title: "Compress images", state: "merged" }], message: "ev-msg-2" });

  // handleOwnerMessage threads the owner's event id as `message`
  const seen: (string | undefined)[] = [];
  setOwnerTask(async (_text, o) => { seen.push(o.message); });
  await handleOwnerMessage("please fix the login bug", undefined, false, { key: "ev-owner-99" });
  expect(seen).toEqual(["ev-owner-99"]);

  // Worker mirror serves the exact same fields on GET /api/tasks and GET /api/tasks/get
  const { owner, machine } = await localHub();
  const doc = (m: Record<string, string>, b: string) => Buffer.from(`---\n${Object.entries(m).map(([k, v]) => `${k}: ${v}`).join("\n")}\n---\n${b}`).toString("base64");
  expect((await machine("/api/files/commit", { body: { msg: "seed", changes: [
    { path: "tasks/active/T-0201.md", base_version: 0, content: doc(activeMeta, "fix it") },
    { path: "tasks/done/T-0202.md", base_version: 0, content: doc(doneMeta, "compress\n\n## Run 2026-12-20T11:00:00Z · studio · claude\n**done** — Compressed 3 images\n") },
  ] } })).status).toBe(200);
  expect((await owner("/api/tasks")).json.tasks.find((t: any) => t.id === "T-0201")).toMatchObject({ changes, pulls, message: "ev-msg-1" });
  expect((await owner("/api/tasks/get?id=T-0202")).json).toMatchObject({ changes: { files: 3 }, pulls: [{ url: "https://github.com/acme/website/pull/39", title: "Compress images", state: "merged" }], message: "ev-msg-2" });
});

test("retry placement is distinct from the last worker in status and both task detail APIs", async () => {
  const { owner, machine } = await localHub();
  const st = localStore({ acts: {}, status: () => ({}), feed: () => [], root: DATA });
  for (const [id, host] of [["T-0501", "studio"], ["T-0502", "any"]]) {
    const path = `tasks/failed/${id}.md`;
    const requires = "os:macos,ios|xcode";
    writeDoc(P(path), { id, title: "Build", claimed_by: "previous", host, requires, finished: new Date().toISOString() }, "test");
    const content = Buffer.from(await Bun.file(P(path)).text()).toString("base64");
    expect((await machine("/api/files/commit", { body: { msg: "seed", changes: [{ path, base_version: 0, content }] } })).status).toBe(200);
    const detail = (await owner("/api/tasks/get?id=" + id)).json;
    for (const row of [hubStatus().recent.find((t) => t.id === id), taskInfo(st, id), detail]) {
      expect(row).toMatchObject({ id, state: "failed", host: "previous", requires });
      expect(row.required_host).toBe(host === "any" ? undefined : host);
    }
  }
});

test("Worker and local server enforce auth, state checks, and older-primary detection on retry and restore", async () => {
  const { owner, machine } = await localHub();
  const doc = (m: Record<string, string>, b = "body") => Buffer.from(`---\n${Object.entries(m).map(([k, v]) => `${k}: ${v}`).join("\n")}\n---\n${b}`).toString("base64");
  expect((await machine("/api/files/commit", { body: { msg: "seed", changes: [
    { path: "tasks/failed/T-0301.md", base_version: 0, content: doc({ id: "T-0301", title: "Failed job", created: "2026-12-20T10:00:00Z" }) },
    { path: "tasks/done/T-0302.md", base_version: 0, content: doc({ id: "T-0302", title: "Done job", created: "2026-12-20T10:00:00Z" }) },
    { path: "tasks/rejected/T-0303.md", base_version: 0, content: doc({ id: "T-0303", title: "Cancelled from failed", cancelled: "2026-12-20T11:00:00Z", cancelled_from: "failed" }) },
    { path: "tasks/rejected/T-0304.md", base_version: 0, content: doc({ id: "T-0304", title: "Unapproved proposal", approval: "rejected:P-0001" }) },
    { path: "tasks/rejected/T-0305.md", base_version: 0, content: doc({ id: "T-0305", title: "Cancelled from blocked", cancelled: "2026-12-20T11:00:00Z", cancelled_from: "blocked", decision: "D-0305" }) },
    { path: "decisions/closed/D-0305.md", base_version: 0, content: doc({ id: "D-0305", task: "T-0305", cancelled_with: "T-0305", question: "Merge?" }) },
    { path: "tasks/rejected/T-0306.md", base_version: 0, content: doc({ id: "T-0306", title: "Cancelled from waiting", cancelled: "2026-12-20T11:00:00Z", cancelled_from: "waiting", cancelled_wake_at: "2026-12-21T00:00:00Z" }) },
  ] } })).status).toBe(200);

  // machine key is forbidden
  expect((await machine("/api/tasks/retry", { body: { id: "T-0301" } })).status).toBe(403);
  expect((await machine("/api/tasks/restore", { body: { id: "T-0303" } })).status).toBe(403);
  // bad id → 400
  expect((await owner("/api/tasks/retry", { body: { id: "bad" } })).status).toBe(400);
  expect((await owner("/api/tasks/restore", { body: {} })).status).toBe(400);

  // older primary pushed status without announcing inbox capabilities → 404, nothing queued
  await machine("/api/host/state", { method: "PUT", body: { status: { active: [], recent: [] } } });
  expect((await owner("/api/tasks/retry", { body: { id: "T-0301", cli: "codex" } })).status).toBe(404);
  expect((await owner("/api/tasks/restore", { body: { id: "T-0303" } })).status).toBe(404);
  expect((await machine("/api/host/inbox?after=0")).json.items).toEqual([]);

  // upgraded primary announces retry + restore support
  await machine("/api/host/state", { method: "PUT", body: { status: { active: [], recent: [] }, inbox: ["retry", "restore"] } });
  // wrong state → 409
  expect((await owner("/api/tasks/retry", { body: { id: "T-0302" } })).status).toBe(409);
  expect((await owner("/api/tasks/retry", { body: { id: "T-0303" } })).status).toBe(409);
  expect((await owner("/api/tasks/restore", { body: { id: "T-0301" } })).status).toBe(409);
  expect((await owner("/api/tasks/restore", { body: { id: "T-0304" } })).status).toBe(409);

  // valid retries & restores enqueue primary inbox items
  expect(await owner("/api/tasks/retry", { body: { id: "T-0301", cli: "codex" } })).toEqual({ status: 200, json: { ok: true } });
  expect(await owner("/api/tasks/retry", { body: { id: "T-0301", cli: "not-a-cli" } })).toEqual({ status: 200, json: { ok: true } });
  expect(await owner("/api/tasks/restore", { body: { id: "T-0303" } })).toEqual({ status: 200, json: { ok: true, state: "failed" } });
  expect(await owner("/api/tasks/restore", { body: { id: "T-0305" } })).toEqual({ status: 200, json: { ok: true, state: "blocked" } });
  expect(await owner("/api/tasks/restore", { body: { id: "T-0306" } })).toEqual({ status: 200, json: { ok: true, state: "parked" } });

  const items = (await machine("/api/host/inbox?after=0")).json.items;
  expect(items.map(({ seq: _s, ...x }: any) => x)).toEqual([
    { type: "retry", id: "T-0301", cli: "codex" },
    { type: "retry", id: "T-0301" },
    { type: "restore", id: "T-0303" },
    { type: "restore", id: "T-0305" },
    { type: "restore", id: "T-0306" },
  ]);

  // local HTTP server mirrors the exact same contracts
  const retried: [string, string | undefined][] = [];
  setRetryTask(async (id, cli) => { retried.push([id, cli]); return id === "T-0301" ? "ok" : "not failed"; });
  setRestoreTask(async (id) => (id === "T-0303" ? { ok: true, state: "inbox" } : { error: "not cancelled" }));
  const srv = startServer({ server: { host: "127.0.0.1", port: 0, token: "tok" } }, async () => {})!;
  try {
    const post = async (path: string, body: unknown) => {
      const r = await fetch(`http://127.0.0.1:${srv.port}${path}`, { method: "POST", headers: { Authorization: "Bearer tok", "Content-Type": "application/json" }, body: JSON.stringify(body) });
      return { status: r.status, json: await r.json() };
    };
    expect(await post("/api/tasks/retry", { id: "T-0301", cli: "agy" })).toEqual({ status: 200, json: { ok: true } });
    expect(await post("/api/tasks/retry", { id: "T-0301", cli: "bogus" })).toEqual({ status: 200, json: { ok: true } });
    expect((await post("/api/tasks/retry", { id: "T-0302" })).status).toBe(409);
    expect(await post("/api/tasks/restore", { id: "T-0303" })).toEqual({ status: 200, json: { ok: true, state: "inbox" } });
    expect((await post("/api/tasks/restore", { id: "T-0304" })).status).toBe(409);
    expect(retried).toEqual([["T-0301", "agy"], ["T-0301", undefined], ["T-0302", undefined]]);
  } finally { srv.stop(true); }
});
