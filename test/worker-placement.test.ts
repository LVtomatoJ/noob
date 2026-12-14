import { expect, test } from "bun:test";
import { resolve } from "node:path";

test("planning and soft-pin recovery use eligible workers even while the coordinator is online", () => {
  const proc = Bun.spawnSync([process.execPath, "--preload", "./test/preload.ts", "--eval", `
    import { mock } from "bun:test";
    import assert from "node:assert/strict";
    import { delimiter, resolve } from "node:path";
    import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
    import { heartbeat, P, now, pickTask, readDoc, writeDoc } from "./src/core";
    const runner = { ...await import("./src/runner") };
    const accounts = { ...await import("./src/accounts") };
    const resources = { ...await import("./src/resources") };
    let plannerPrompt = "";
    mock.module("./src/runner", () => ({
      ...runner,
      quickAsk: async (prompt) => {
        plannerPrompt = prompt;
        return {
          "T-0001": { requires: "host:coordinator" },
          "T-0002": { requires: "host:general-worker" },
          "T-0003": { requires: "host:cloud-worker" },
          "T-0004": { requires: "host:standby" },
          "T-0005": { requires: "host:general-worker" },
        };
      },
    }));
    mock.module("./src/accounts", () => ({
      ...accounts, pendingLoginIds: () => new Set(), retryLogins: async () => {},
    }));
    mock.module("./src/resources", () => ({ ...resources, ensureDisk: async () => {} }));
    const { tick } = await import("./src/cli");
    const bin = P("..", "bin");
    mkdirSync(bin, { recursive: true });
    symlinkSync(process.execPath, resolve(bin, "claude"));
    process.env.PATH = bin + delimiter + process.env.PATH;
    const cloudWorker = { host: { name: "cloud-worker", caps: ["cli:cloud"] } };
    heartbeat(cloudWorker, 0);
    heartbeat({ host: { name: "general-worker" } }, 0);
    heartbeat({ host: { name: "standby", max_parallel: 0, caps: ["cli:cloud"] } }, 0);
    // Older worker versions did not report whether execution was disabled.
    const generalBeatPath = P("fleet", "hosts", "general-worker.json");
    const generalBeat = JSON.parse(readFileSync(generalBeatPath, "utf8"));
    delete generalBeat.worker_disabled;
    writeFileSync(generalBeatPath, JSON.stringify(generalBeat));

    const path = (id) => P("tasks", "inbox", id + ".md");
    const old = new Date(Date.now() - 2 * 60 * 60_000).toISOString();
    const task = (id, meta) => writeDoc(path(id), { id, title: "Read service status", agent: "lead", created: now(), ...meta }, "Read the service status.");
    task("T-0001", { prefer: "host:cloud-worker" });
    task("T-0002", { requires: "cli:cloud" });
    task("T-0003", { requires: "cli:cloud" });
    task("T-0004", { requires: "cli:cloud" });
    task("T-0005", { host: "cloud-worker" });
    task("T-0006", { created: old, planned: old, requires: "host:coordinator", soft_pins: "host:coordinator", prefer: "host:cloud-worker", priority: "high" });
    task("T-0007", { created: old, planned: old, requires: "host:coordinator" });
    task("T-0008", { created: old, planned: old, requires: "host:standby,cli:cloud", soft_pins: "host:standby" });
    task("T-0009", { created: old, planned: old, host: "standby", requires: "host:standby", soft_pins: "host:standby" });
    task("T-0010", { planned: now(), requires: "host:coordinator", soft_pins: "host:coordinator" });
    const cfg = { host: { name: "coordinator", max_parallel: 0 }, fleet: { primary: "coordinator" }, idle: { enabled: false }, supervisor: { enabled: false } };
    mkdirSync(P("logs"), { recursive: true });
    mkdirSync(P("journal"), { recursive: true });
    await tick(cfg, false);
    const placement = (id) => {
      const { requires, soft_pins, prefer } = readDoc(path(id)).meta;
      return [requires || "", soft_pins || "", prefer || ""];
    };
    assert.deepEqual(
      Array.from({ length: 10 }, (_, i) => placement("T-" + String(i + 1).padStart(4, "0"))),
      [
        ["", "", "host:cloud-worker"],
        ["cli:cloud", "", ""],
        ["cli:cloud,host:cloud-worker", "host:cloud-worker", ""],
        ["cli:cloud", "", ""],
        ["", "", ""],
        ["", "", "host:cloud-worker"],
        ["host:coordinator", "", ""],
        ["cli:cloud", "", "host:standby"],
        ["host:standby", "host:standby", ""],
        ["host:coordinator", "host:coordinator", ""],
      ],
    );
    assert.match(plannerPrompt, /- cloud-worker:/);
    assert.doesNotMatch(plannerPrompt, /- (coordinator|standby):/);
    assert.equal(pickTask(cloudWorker), path("T-0006"));
  `], {
    cwd: resolve(import.meta.dir, ".."),
    env: { ...process.env, HUB_HOST: "" },
    stdout: "pipe",
    stderr: "pipe",
    timeout: 20_000,
  });
  if (proc.exitCode !== 0) throw new Error(proc.stderr.toString() || proc.stdout.toString());
  expect(proc.exitCode).toBe(0);
}, 30_000);
