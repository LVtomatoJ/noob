import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { tmpdir } from "node:os";
import { P, pickTask, writeDoc, type HostBeat } from "../src/core";

test("dispatch yields to a ready peer, never to a full, paused or blocked one even on an idle CPU", async () => {
  const original = process.env.PATH;
  const bin = mkdtempSync(join(tmpdir(), "noob-slot-"));
  const task = P("tasks", "inbox", "T-88310.md"), file = P("fleet", "hosts", "priority-slot.json");
  mkdirSync(P("tasks", "inbox"), { recursive: true });
  mkdirSync(P("fleet", "hosts"), { recursive: true });
  try {
    writeFileSync(join(bin, "claude"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    process.env.PATH = bin + delimiter + original;
    const cfg = { host: { name: "idle-slot" }, fleet: { host_priority: { "priority-slot": 10 }, prefer_wait_minutes: 10, plan_wait_minutes: 3 } };
    const seen = new Date().toISOString();
    const pick = (beat: Partial<HostBeat>, meta: Record<string, string> = {}, minutes = 0) => {
      const at = new Date(Date.now() - minutes * 60_000).toISOString();
      writeDoc(task, { id: "T-88310", title: "new", created: at, planned: at, cli: "claude", priority: "urgent", ...meta }, "x");
      writeFileSync(file, JSON.stringify({ host: "priority-slot", seen, busy: 0, version: "1", caps: ["host:priority-slot", "cli:claude"],
        stats: { cpuBusyPct: 10, memFreePct: 60, diskFreeGB: 80 }, ...beat }));
      return pickTask(cfg, 0.4, true, 0, (m) => m.id === "T-88310");
    };
    expect(pick({ slots: 1, busy: 1, free: 0 })).toBe(task);
    expect(pick({ slots: 1, busy: 1 })).toBe(task);
    expect(pick({ worker_disabled: true })).toBe(task);
    expect(pick({ slots: 3, free: 0, accounts: [{ state: "cooldown" }] })).toBe(task);
    expect(pick({ free: 0 }, { prefer: "host:priority-slot" })).toBe(task);
    expect(pick({ free: 0 }, { weight: "heavy" })).toBe(task);
    expect(pick({ free: 0 }, { host: "priority-slot" })).toBeNull();
    expect(pick({ free: 1, slots: 2, busy: 1 })).toBeNull();
    expect(pick({})).toBeNull(); // old peer with just resource readings
    expect(pick({ stats: { cpuBusyPct: 95 } })).toBe(task);
    expect(pick({ free: 1 }, {}, 11)).toBe(task);
    expect(pick({ free: 1 }, { prefer: "host:priority-slot" }, 0)).toBeNull();
    // A claim syncs at once. The next lazy heartbeat can be minutes away.
    const running = P("tasks", "active", "T-88311.md");
    mkdirSync(P("tasks", "active"), { recursive: true });
    try {
      writeDoc(running, { id: "T-88311", title: "just claimed", claimed_by: "priority-slot", started: seen }, "working");
      expect(pick({ slots: 1, free: 1 })).toBe(task);
      expect(pick({ slots: 2, free: 2 })).toBeNull();
      const { status } = await import("../src/server");
      expect(status().hosts.find((h: HostBeat) => h.host === "priority-slot")).toMatchObject({ busy: 1, free: 1 });
    } finally { rmSync(running, { force: true }); }
    // A zero wait means immediately, even with clock skew between the planner and a worker.
    cfg.fleet.prefer_wait_minutes = 0;
    expect(pick({ free: 1 }, { prefer: "host:priority-slot" }, -1)).toBe(task);
    expect(pick({ free: 1 }, { planned: "" }, -1)).toBeNull();
    cfg.fleet.plan_wait_minutes = 0;
    expect(pick({ free: 1 }, { planned: "" }, -1)).toBe(task);
  } finally {
    process.env.PATH = original;
    rmSync(file, { force: true });
    rmSync(task, { force: true });
    rmSync(bin, { recursive: true, force: true });
  }
});

test("global, machine and local limits stay distinct through save, sync and heartbeat", async () => {
  const { loadConfig, heartbeat, workerDisabled } = await import("../src/core");
  const { saveSettings, settingsView } = await import("../src/server");
  const { hostSlots } = await import("../src/resources");
  const s = { cores: 24, load1: 2, loadRatio: 0.08, memFreePct: 60, memTotalGB: 33, diskFreeGB: 200, diskFreePct: 70 };
  const oldHost = process.env.HUB_HOST;
  const files = ["settings.json", "config.toml", "config.local.toml", "fleet/hosts/slot-a.json"];
  const old = files.map((f) => { try { return readFileSync(P(f)); } catch { return null; } });
  mkdirSync(P("journal"), { recursive: true });
  try {
    files.forEach((f) => rmSync(P(f), { force: true }));
    process.env.HUB_HOST = "slot-a";
    writeFileSync(P("config.toml"), "[host]\nmax_parallel = 4\n[resources]\nmem_per_agent_gb = 8\nwork_dirs = ['private-folder']\n");
    writeFileSync(P("config.local.toml"), "[host]\nmax_parallel = 1\n[resources]\nmem_per_agent_gb = 14\n");
    const before = settingsView().effective;
    expect(before.max_parallel).toBe(4);
    expect(before.execution.resources.mem_per_agent_gb).toBe(8);
    expect(JSON.stringify(before.execution)).not.toContain("private-folder");
    await saveSettings({ fleet: { host_parallel: { "slot-a": 0, "slot-b": 2 }, primary: "not-from-app" } });
    const cfg = loadConfig();
    expect(hostSlots(s, cfg, 0).slots).toBe(1);
    heartbeat(cfg, 1, s, hostSlots(s, cfg, 1));
    const beat = JSON.parse(readFileSync(P("fleet/hosts/slot-a.json"), "utf8"));
    expect(beat.capacity).toMatchObject({ source: "local", limit: 1 });
    rmSync(P("config.local.toml"));
    expect(workerDisabled(loadConfig())).toBe(true);
    expect(hostSlots(s, loadConfig(), 1)).toEqual({ slots: 0, free: 0, reason: "paused" });
    expect(loadConfig().fleet.primary).toBeUndefined();
    await saveSettings({ fleet: { host_parallel: { "slot-a": "auto" } }, host: { max_parallel: 7 } });
    expect(hostSlots(s, loadConfig(), 0).slots).toBe(4);
    process.env.HUB_HOST = "slot-b";
    expect(hostSlots(s, loadConfig(), 0).slots).toBe(2);
    await saveSettings({ fleet: { host_parallel: { "slot-b": null } } });
    expect(hostSlots(s, loadConfig(), 0).slots).toBe(7);
    const view = await saveSettings({ host: { max_parallel: null }, resources: { mem_per_agent_gb: 6, min_parallel: 1 } });
    expect(view.effective.max_parallel).toBeNull();
    expect(hostSlots(s, loadConfig(), 0).slots).toBe(5);
    expect(hostSlots({ ...s, cores: 2 }, loadConfig(), 0).slots).toBe(1);
  } finally {
    if (oldHost == null) delete process.env.HUB_HOST; else process.env.HUB_HOST = oldHost;
    files.forEach((f, i) => old[i] ? writeFileSync(P(f), old[i]!) : rmSync(P(f), { force: true }));
  }
});

test("cloud validates pending capacity and advanced edits before enqueueing, including cross-field limits", async () => {
  const { localHub } = await import("./hub-local");
  const { machine, owner } = await localHub();
  const put = (body: unknown) => owner("/api/settings", { method: "PUT", body });
  const patch = { host: { max_parallel: null }, fleet: { host_parallel: { studio: "auto", small: 1, server: 0 }, max_attempts: 3, prefer_wait_minutes: 0 },
    resources: { load_mid: 0.6, load_high: 0.75, min_parallel: 1 }, clis: { timeout_minutes: 40, checkpoint_minutes: 10 },
    idle: { enabled: true, quiet_hours: "22:30-08:00", after_minutes: 25, max_open_cards: 3 } };
  expect((await machine("/api/settings", { method: "PUT", body: patch })).status).toBe(403);
  expect((await put(patch)).json.current).toEqual(patch);
  for (const invalid of [
    { host: { max_parallel: 0 } }, { host: { max_parallel: "2" } }, { host: { max_parallel: 2.1 } },
    ...[[], null, { a: 33 }, { a: false }, { a: -1 }, { a: "inherit" }, { "a/b": 2 }, { constructor: 2 }].map((host_parallel) => ({ fleet: { host_parallel } })),
    { resources: { mem_per_agent_gb: 0 } }, { resources: { load_mid: 0.8 } }, { resources: { min_parallel: 5 } },
    { fleet: { max_attempts: 0 } }, { clis: { timeout_minutes: 11 } }, { judge: { timeout_minutes: 0 } }, { router: { timeout_seconds: -1 } },
    { idle: { enabled: 0 } }, { idle: { quiet_hours: "24:00-08:00" } }, { idle: { quiet_hours: "00:00-00:00" } },
  ]) expect((await put(invalid)).status).toBe(400);
  const reset = { fleet: { host_parallel: { small: null } }, clis: { checkpoint_minutes: null }, idle: { quiet_hours: "" } };
  const updated = (await put(reset)).json.current;
  expect(updated.fleet.host_parallel).toEqual({ ...patch.fleet.host_parallel, small: null });
  expect((await machine("/api/host/inbox")).json.items.map((i: any) => i.patch)).toEqual([patch, reset]);
});
