import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeDoc } from "../src/core";

test("metrics attribute retained rejected tasks to their recorded disposition", () => {
  const root = mkdtempSync(join(tmpdir(), "noob-rejected-metrics-"));
  const data = join(root, "data");
  const rejected = (id: string, meta: Record<string, string>) =>
    writeDoc(join(data, "tasks", "rejected", id + ".md"), { id, created: "2000-01-01T00:00:00Z", ...meta }, "");
  const batch = (id: string, items: string, answer: string, answered_by: string) =>
    writeDoc(join(data, "decisions", "closed", id + ".md"), { id, kind: "proposals", items, answer, answered_by }, "");

  try {
    batch("P-1", "T-3", "NONE: later", "owner(cli@mac)");
    batch("P-2", "T-4,,T-5", "3: do the last one", "owner(chat)");
    batch("P-3", "T-6", "superseded (rebuilt)", "system");
    batch("P-4", "T-10", "could we wait?", "owner(chat)");
    batch("P-5", "T-11", "all", "owner(chat)");
    batch("P-6", "T-12", "9", "owner(chat)");
    rejected("T-1", { approval: "superseded:T-20" });
    rejected("T-2", { cancelled: "2000-01-02", approval: "P-2" });
    rejected("T-3", { approval: "rejected:P-1" });
    rejected("T-4", { approval: "rejected:P-2" });
    rejected("T-5", { approval: "rejected:P-2" }); // the card actually picked this item
    rejected("T-6", { approval: "rejected:P-3" });
    rejected("T-7", { approval: "rejected:P-1" }); // absent from the linked card
    rejected("T-8", { approval: "rejected:P-missing" });
    rejected("T-9", {});
    rejected("T-10", { approval: "rejected:P-4" });
    rejected("T-11", { approval: "rejected:P-5" });
    rejected("T-12", { approval: "rejected:P-6" });

    rejected("T-13", { approval: "superseded:D-M0020" });
    rejected("T-14", { approval: "superseded:unrunnable" });
    rejected("T-15", { approval: "superseded:unknown" });
    rejected("T-16", { approval: "superseded:resolved" }); // what rules.ts writes when it retires an open card

    const run = Bun.spawnSync([process.execPath, "src/cli.ts", "metrics", "1"], {
      env: { ...process.env, NOOB_HOME: root, HUB_DATA: data, HUB_SYNC: "local" },
    });
    expect(run.exitCode).toBe(0);
    const metrics = JSON.parse(run.stdout.toString()); // one day only: the shared weekly numbers stay as they are
    expect(existsSync(join(data, "fleet", "metrics.json"))).toBe(false);
    expect(metrics.proposals_rejected_total).toBe(16);
    expect(metrics.rejected_task_reasons).toEqual({
      scope: "all_retained_records", system_superseded: 3, system_unrunnable: 1, cancelled: 1,
      owner_batch_none: 1, owner_batch_unselected: 1, unclassified: 9,
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("restoring a cancelled task removes it from rejected metrics while unapproved proposals stay refused", () => {
  const proc = Bun.spawnSync([process.execPath, "--preload", "./test/preload.ts", "--eval", `
    import assert from "node:assert/strict";
    import { existsSync, mkdirSync } from "node:fs";
    const { P, writeDoc, now } = await import("./src/core");
    const { closeTask, restoreTask } = await import("./src/cli");
    const { computeMetrics } = await import("./src/metrics");
    for (const d of ["tasks/inbox", "tasks/rejected", "decisions/open", "decisions/closed", "journal"]) mkdirSync(P(d), { recursive: true });
    writeDoc(P("tasks", "inbox", "T-9801.md"), { id: "T-9801", title: "To cancel", created: now() }, "work");
    writeDoc(P("tasks", "rejected", "T-9802.md"), { id: "T-9802", title: "Unapproved", approval: "rejected:P-1", created: now() }, "proposal");
    assert.equal(await closeTask("studio", "T-9801"), "cancelled");
    assert.equal(computeMetrics(1).rejected_task_reasons.cancelled, 1);
    assert.deepEqual(await restoreTask("studio", "T-9802"), { error: "not cancelled" });
    assert.deepEqual(await restoreTask("studio", "T-9801"), { ok: true, state: "inbox" });
    assert.equal(computeMetrics(1).rejected_task_reasons.cancelled, 0);
    assert.ok(existsSync(P("tasks", "rejected", "T-9802.md")));
    process.exit(0);
  `], { cwd: join(import.meta.dir, ".."), stdout: "pipe", stderr: "pipe", timeout: 30_000 });
  expect(proc.stderr.toString()).toBe("");
  expect(proc.exitCode).toBe(0);
});
