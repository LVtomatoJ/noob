// A task picks a runner and its model together. Old tasks' model field is history, including after a quota switch.
import { expect, test } from "bun:test";
import { resolve } from "node:path";
import { localHub } from "./hub-local";
import { HOST_INBOX } from "../src/cloud";
import { taskAccount } from "../src/accounts";
import { finishRun } from "../src/cli";
import { serverLaunch } from "../src/codex-server";
import { AGENT_CLIS, allowedClis, cliHintPatch, failoverAllowed, P } from "../src/core";
import { cliCommand, liveRuns, RunProgress, runAgent, startModel, taskRunConfig } from "../src/runner";
import { clisFor, scopedModels, taskModels } from "../src/work";

const cfg = {
  accounts: AGENT_CLIS.map((cli) => ({ cli, name: "task-model-" + cli })),
  clis: {
    preference: ["claude", "codex", "agy"],
    areas: { site: ["agy", "codex"], sweep: ["claude", "agy", "codex"] },
    models: {
      general: { claude: "general-claude" },
      site: { claude: "site-claude", codex: "site-codex" },
      sweep: { claude: null, codex: "sweep-codex" },
    },
    claude: { model: "base-claude", effort: "medium" },
    codex: { model: "base-codex" },
    agy: { model: "base-agy", sandbox: true },
  },
};
const task = { source: "approved:routine:sweep", channels: "site", model: "previous-run", cli_used: "claude" };
const installed = () => true;

test("each runner inherits the nearest configured model, including after approval and when clearing one override", () => {
  expect(taskModels({}, cfg)).toEqual({ claude: "general-claude", codex: "base-codex", agy: "base-agy" });
  expect(scopedModels({ channels: "site" }, cfg)).toEqual({ claude: "site-claude", codex: "site-codex" });
  expect(scopedModels(task, cfg)).toEqual({ claude: "site-claude", codex: "sweep-codex" });
  expect(taskModels({ ...task, model_codex: "task-codex" }, cfg)).toEqual({ claude: "site-claude", codex: "task-codex", agy: "base-agy" });
  expect(taskModels({ ...task, model_claude: "--flag", model_codex: "bad\nname" }, cfg)).toEqual(taskModels(task, cfg));
  expect(taskModels(task, {})).toEqual({});
});

test("the task's order can narrow the current project's policy and outranks a planner hint", () => {
  const meta = { channels: "site", cli_order: "codex, claude, codex,unknown", cli_hint: "agy" };
  expect(allowedClis(meta, cfg)).toEqual(["codex"]);
  expect(cliHintPatch(meta, clisFor(meta, cfg), "agy", ["agy"])).toEqual({});
  expect(failoverAllowed(meta, cfg)("claude")).toBe(false);
  expect(failoverAllowed(meta, cfg)("agy")).toBe(false);
  expect(taskAccount(cfg, meta, (cli) => cli !== "codex")).toBeNull();
  expect(allowedClis({ ...meta, cli_order: "claude" }, cfg)).toEqual(["agy", "codex"]); // retired selection
  expect(allowedClis({ ...meta, cli_order: "codex,agy" }, cfg)).toEqual(["codex", "agy"]);
  expect(allowedClis({ ...meta, cli: "agy" }, cfg)).toEqual(["agy"]); // an existing explicit pin
});

test("a model preferred on a follow-up preserves fallbacks and cannot add a disallowed runner", () => {
  const follow = { source: "followup:T-2701", channels: "site", cli_hint: "claude", cli_preferred: "codex" };
  expect(allowedClis(follow, cfg)).toEqual(["codex", "agy"]);
  expect(allowedClis({ ...follow, cli_preferred: "claude" }, cfg)).toEqual(["agy", "codex"]);
  expect(allowedClis({ ...follow, cli_order: "agy" }, cfg)).toEqual(["agy"]);
  expect(allowedClis({ cli_preferred: "agy" }, cfg)).toEqual(["agy", "claude", "codex"]);
  expect(taskAccount(cfg, follow, (cli) => cli !== "codex")?.cli).toBe("agy");
});

test("quota switches subscription first, then follows work order even when the fleet order differs", () => {
  const first = taskAccount(cfg, task, installed)!;
  expect(first.cli).toBe("claude");
  const two = { ...cfg, accounts: [...cfg.accounts, { cli: "claude", name: "task-model-spare" }] };
  expect(taskAccount(two, task, installed, first)?.name).toBe("task-model-spare");
  expect(taskAccount(cfg, task, installed, first)?.cli).toBe("agy");
  expect(taskAccount(cfg, { ...task, cli: "claude" }, installed, first)?.cli).toBe("agy");
  const ordered = { ...task, cli_order: "claude,codex,agy" };
  expect(taskAccount(cfg, ordered, installed, first)?.cli).toBe("codex");
  expect(taskAccount(cfg, { ...task, cli_order: "claude" }, installed, first)).toBeNull();
});

test("a one-run retry selects only its pinned CLI's model and preserves the task's choices on restore", () => {
  const meta = { ...task, cli: "codex", cli_restore: "auto", model_codex: "normal", retry_model: "retry" };
  const first = taskAccount(cfg, meta, installed)!;
  expect(first.cli).toBe("codex");
  expect(taskAccount(cfg, meta, installed, first)).toBeNull();
  expect(taskModels(meta, cfg)).toEqual({ claude: "site-claude", codex: "retry", agy: "base-agy" });
  expect(taskModels({ ...meta, cli_restore: undefined }, cfg).codex).toBe("normal");
});

test("launch and Codex steering use each attempt's model without mutating global settings or hard gates", () => {
  const meta = { ...task, model_agy: "task-agy" };
  const before = structuredClone(cfg);
  for (const cli of AGENT_CLIS) {
    const model = taskModels(meta, cfg)[cli]!;
    const cmd = cliCommand(cli, taskRunConfig(cfg, meta, cli));
    expect(startModel(cli, cmd)).toBe(model);
    if (cli === "codex") expect(serverLaunch(cmd)?.model).toBe(model);
    // Only the model argument may change, including when CLI settings carry sandbox or effort flags.
    expect(cmd.map((v) => v === model ? cfg.clis[cli].model : v)).toEqual(cliCommand(cli, cfg));
  }
  expect(cfg).toEqual(before);
  const custom = { clis: { claude: { command: ["custom", "--model", "owner"] } } };
  expect(taskRunConfig(custom, { model_claude: "task" }, "claude")).toBe(custom);
});

test("task history records the provider's resolved model, separate from the requested alias", async () => {
  const meta = { id: "T-9108", model: "alias", model_claude: "alias" };
  const output = [
    { type: "system", subtype: "init", model: "resolved-version" },
    { type: "result", result: "done" },
  ].map((e) => JSON.stringify(e)).join("\n");
  const command = [process.execPath, "-e", "console.log(" + JSON.stringify(output) + ")", "--", "stream-json", "--model", "alias"];
  liveRuns.set(meta.id, new RunProgress());
  try {
    await runAgent("claude", "work", P(), { clis: { claude: { command } } }, P("logs", "runs", meta.id + "-1234567890-claude.log"));
    finishRun(meta, "work", true);
    expect(meta.model).toBe("resolved-version");
    expect(meta.model_claude).toBe("alias");
  } finally { liveRuns.delete(meta.id); }
});

test("saved model scopes reach owner tasks, follow-ups and a one-run retry through the local server", () => {
  // The real settings guard, shared settings file and retry hook need their own home and daemon state.
  const child = Bun.spawnSync([process.execPath, "--preload", "./test/preload.ts", "--eval", `
    import assert from "node:assert/strict";
    import { mkdirSync, renameSync } from "node:fs";
    import { allowedClis, loadConfig, newTask, P, readDoc, writeDoc } from "./src/core";
    import { appendFollowUp, retryTask, taskPick } from "./src/cli";
    import { setRetryTask, startServer } from "./src/server";
    import { scopedModel, taskModels } from "./src/work";
    import { reopenTask } from "./src/brain";
    for (const dir of ["journal", "tasks/failed", "tasks/waiting"]) mkdirSync(P(dir), { recursive: true });
    setRetryTask((id, cli, model, effort) => retryTask("worker", id, cli, model, effort));
    const server = startServer({ server: { host: "127.0.0.1", port: 0, token: "test" } }, async () => {});
    const send = async (path, body, expected = 200) => {
      const res = await fetch("http://127.0.0.1:" + server.port + "/api/" + path, {
        method: path === "settings" ? "PUT" : "POST", body: JSON.stringify(body),
        headers: { Authorization: "Bearer test", "Content-Type": "application/json" },
      });
      const data = await res.json();
      assert.equal(res.status, expected, JSON.stringify(data));
      return data;
    };
    try {
      const areas = { site: ["agy", "codex"], sweep: ["codex", "agy"] };
      const models = { general: { codex: "default-x", agy: "default-a" }, site: { codex: "site-x" }, sweep: { codex: "sweep-x" } };
      const efforts = { general: { codex: "low" }, site: { codex: "medium" }, sweep: { codex: "high" } };
      const saved = await send("settings", { clis: { areas, models, efforts } });
      assert.deepEqual(saved.effective.models.efforts, efforts);
      assert.deepEqual(saved.effective.models.areas, models);
      assert.deepEqual(saved.effective.models.orders, areas);
      const automation = { source: "approved:routine:sweep", channels: "site" };
      assert.equal(taskModels(automation, loadConfig()).codex, "sweep-x");
      assert.equal(scopedModel(automation, loadConfig(), "codex").effort, "high");
      await send("settings", { clis: { models: { sweep: { codex: null } } } });
      assert.equal(taskModels(automation, loadConfig()).codex, "site-x");
      assert.equal(scopedModel(automation, loadConfig(), "codex").effort, "medium");
      await send("settings", { clis: { models: { site: { codex: null } } } });
      await send("settings", { clis: { models: { site: { codex: "--oops" } } } }, 400);
      const cfg = loadConfig();
      assert.equal(taskModels(automation, cfg).codex, "default-x");
      assert.equal(scopedModel(automation, cfg, "codex").effort, "low");

      const id = newTask("Work", "Details", { source: "owner@chat", extra: { origin: "owner", channels: "site", ...taskPick("codex:selected-x", "persistent") } });
      const file = (state) => P("tasks", state, id + ".md");
      const current = () => readDoc(file("inbox")).meta;
      assert.deepEqual(allowedClis(current(), cfg), ["codex", "agy"]);
      assert.equal(taskModels(current(), cfg).codex, "selected-x");
      assert.equal(current().effort_codex, "persistent");
      assert.deepEqual(taskPick("codex:--oops"), {});
      writeDoc(file("inbox"), { ...current(), gate_override: "D-0010", model: "previous-run" }, "Details");
      renameSync(file("inbox"), file("failed"));
      await send("tasks/retry", { id, model: "retry-a" }, 400);
      await send("tasks/retry", { id, cli: "agy", model: "--bad" }, 400);
      await send("tasks/retry", { id, cli: "agy", model: "retry-a", effort: "bad" }, 400);
      await send("tasks/retry", { id, cli: "agy", model: "retry-a", effort: "low" });
      assert.equal(current().retry_effort, "low");
      assert.equal(current().gate_override, undefined);
      assert.equal(current().cli_restore, "auto");
      assert.deepEqual(allowedClis(current(), cfg), ["agy"]);
      assert.equal(taskModels(current(), cfg).agy, "retry-a");

      renameSync(file("inbox"), file("failed"));
      reopenTask(file("failed"), "Continue");
      assert.equal(current().retry_model, undefined);
      assert.equal(current().retry_effort, undefined);
      assert.equal(current().effort_codex, "persistent");
      assert.deepEqual(allowedClis(current(), cfg), ["codex", "agy"]);
      assert.equal(taskModels(current(), cfg).agy, "default-a");
      assert.equal(taskModels(current(), cfg).codex, "selected-x");
      await appendFollowUp(cfg, id, "Add the docs", { run_model: "agy:next-a", run_effort: "medium" });
      assert.equal(current().effort_agy, "medium");
      assert.deepEqual(allowedClis(current(), cfg), ["agy", "codex"]);
      assert.equal(taskModels(current(), cfg).agy, "next-a");
      renameSync(file("inbox"), file("waiting"));
      await appendFollowUp(cfg, id, "Do the last step", { run_model: "codex:next-x" });
      assert.deepEqual(allowedClis(current(), cfg), ["codex", "agy"]);
      assert.equal(taskModels(current(), cfg).codex, "next-x");
      assert.equal(current().effort_codex, undefined); // fresh pick clears a previous explicit effort
    } finally { server.stop(true); }
  `], { cwd: resolve(import.meta.dir, ".."), stdout: "pipe", stderr: "pipe", timeout: 30_000 });
  expect(child.exitCode, child.stderr.toString()).toBe(0);
});

test("Worker queues the requested retry model only for a primary that can honor it", async () => {
  const { owner, machine } = await localHub();
  const id = "T-9109", body = { id, cli: "codex", model: "retry-x" };
  const content = Buffer.from("---\nid: T-9109\ntitle: Failed job\n---\nDetails").toString("base64");
  const changes = [{ path: "tasks/failed/T-9109.md", base_version: 0, content }];
  expect((await machine("/api/files/commit", { body: { msg: "seed", changes } })).status).toBe(200);
  const advertise = (inbox: readonly string[]) => machine("/api/host/state", { method: "PUT", body: { status: { active: [], recent: [] }, inbox } });
  await advertise(["retry"]);
  expect((await owner("/api/tasks/retry", { body })).status).toBe(404);
  const withEffort = { ...body, effort: "high" };
  await advertise(["retry", "task_models"]);
  expect((await owner("/api/tasks/retry", { body: withEffort })).status).toBe(404);
  await advertise(HOST_INBOX);
  expect((await machine("/api/tasks/retry", { body })).status).toBe(403);
  expect((await owner("/api/tasks/retry", { body: { ...body, model: "--bad" } })).status).toBe(400);
  expect((await owner("/api/tasks/retry", { body: { ...body, effort: "fast" } })).status).toBe(400);
  expect((await owner("/api/tasks/retry", { body: { id, cli: "agy", effort: "low" } })).status).toBe(400);
  expect((await owner("/api/tasks/retry", { body })).status).toBe(200);
  expect((await owner("/api/tasks/retry", { body: withEffort })).status).toBe(200);
  const items = (await machine("/api/host/inbox?after=0")).json.items;
  expect(items).toHaveLength(2);
  expect(items[0]).toMatchObject({ type: "retry", ...body });
  expect(items[0]).not.toHaveProperty("effort");
  expect(items[1]).toMatchObject({ type: "retry", ...withEffort });
});
