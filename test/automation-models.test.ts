// The settings snapshot, a pending cloud save and the next real task must all agree, including on old installations.
import { expect, test } from "bun:test";
import { resolve } from "node:path";

test("automation runner pins, ordered overrides and inherited lists agree before and after the primary refresh", () => {
  const child = Bun.spawnSync([process.execPath, "--preload", "./test/preload.ts", "--eval", `
    import assert from "node:assert/strict";
    import { mkdirSync, renameSync, writeFileSync } from "node:fs";
    import { mock } from "bun:test";
    import { allowedClis, loadConfig, P, readDoc } from "./src/core";
    import { routineNow } from "./src/cli";
    import { saveSettings, settingsView } from "./src/server";
    import { taskModels } from "./src/work";
    mock.module("nsh", () => ({ signal: (v) => () => v }));
    const { settingsShown } = await import("./app/hub");
    for (const dir of ["journal", "tasks/done"]) mkdirSync(P(dir), { recursive: true });
    writeFileSync(P("config.toml"), \`
      [[routine]]
      name = "legacy"
      every = "daily 12:00"
      prompt = "test"
      project = "web"
      agent = "maintainer"
      cli = "claude"
      [[routine]]
      name = "ordinary"
      every = "daily 12:00"
      prompt = "test"
      cli = "auto"
      [[routine]]
      name = "unmapped"
      every = "daily 12:00"
      prompt = "test"
      agent = "reviewer"
      [clis.areas]
      web = ["agy", "codex"]
      legacy = ["codex"]
      [clis.agents]
      lead = ["claude", "agy"]
      maintainer = ["codex", "agy"]
      [clis.models.web]
      agy = "web-model"
    \`);
    const before = settingsView();
    async function verify(name, order, model) {
      const actual = settingsView();
      const pending = settingsShown({ ...before, current: actual.current });
      const item = (view) => view.effective.routines.find(r => r.name === name);
      assert.deepEqual(item(actual).clis, order);
      assert.deepEqual(item(pending).clis, order);
      const run = await routineNow(name, "test");
      assert.ok(run.id, JSON.stringify(run));
      const file = P("tasks/inbox", run.id + ".md");
      const meta = readDoc(file).meta, cfg = loadConfig();
      assert.deepEqual(allowedClis(meta, cfg), order);
      assert.equal(taskModels(meta, cfg)[order[0]], model);
      renameSync(file, P("tasks/done", run.id + ".md"));
      return meta.cli;
    }
    assert.equal(await verify("ordinary", ["claude", "agy"]), "auto");
    await verify("unmapped", ["claude", "codex", "agy"]);
    await saveSettings({ clis: { models: { legacy: { claude: "my-model" } } } });
    assert.equal(await verify("legacy", ["claude"], "my-model"), "claude");
    await saveSettings({ routines: { legacy: { cli: "auto" } }, clis: { areas: { legacy: ["codex", "claude"] }, models: { legacy: { codex: "picked" } } } });
    assert.equal(await verify("legacy", ["codex", "claude"], "picked"), "auto");
    await saveSettings({ clis: { areas: { legacy: null }, models: { legacy: { codex: null, claude: null } } } });
    await verify("legacy", ["agy", "codex"], "web-model");
    await saveSettings({ routines: { legacy: { project: "other" } }, clis: { areas: { other: ["claude"], general: ["agy"] } } });
    await verify("legacy", ["claude"]);
    await verify("ordinary", ["agy"]);
    await verify("unmapped", ["agy"]);
    await saveSettings({ clis: { areas: { other: null } } });
    await verify("legacy", ["codex", "agy"]);
  `], { cwd: resolve(import.meta.dir, ".."), stdout: "pipe", stderr: "pipe", timeout: 30_000 });
  expect(child.exitCode, child.stderr.toString()).toBe(0);
});
