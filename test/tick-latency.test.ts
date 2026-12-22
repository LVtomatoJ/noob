import { expect, test } from "bun:test";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { P, readDoc, writeDoc } from "../src/core";
import { isLocalCheck } from "../src/waits";

test("isLocalCheck: only checks made of local file, process and clock commands", () => {
  for (const c of [
    `test -s "$HOME/work/build.done"`,
    `[ "$(uname -n)" = pc ] && test -s "$HOME/work/gate.exit"`,
    `[ "$(uname -n)" = pc ] && { test -s /tmp/ci.done || ! systemctl --user is-active -q ci.service; }`,
    `grep -qE '^(DONE|FAILED) (curl|gh)' "$HOME/notes.md" 2>/dev/null || [ $(date -u +%s) -ge $(date -u -d 2030-01-01T00:00Z +%s) ]`,
    `D=$HOME/x; if grep -qs '^ok' $D/a >/dev/null 2>&1; then exit 0; else exit 1; fi`,
    `test ! -f ~/run.exit && pgrep -f '[d]eploy.sh' >/dev/null`,
  ]) expect([c, isLocalCheck(c)]).toEqual([c, true]);
  for (const c of [
    "gh pr checks 1 -R acme/core-api",
    "env -u GH_TOKEN gh pr view 1 -R acme/core-api --json state -q .state | grep -qx MERGED || test -f /tmp/done",
    `[ $(date -u +%s) -ge 1 ] || curl -fsS https://example.com/health | grep -q ok`,
    `test "$(gh run view 1 --json status -q .status)" = completed`,
    "test -n \"`curl -s https://example.com`\"",
    `[ "$(uname -n)" = pc ] && /srv/wait-deploy.sh`,
    "bash wait.sh", "python3 -c 'print(1)'", "test -f /tmp/a; aws s3 ls s3://bucket", "FOO=1 ssh host true", "test -f a\ncurl x",
    "systemctl -H server is-active app", "systemctl -Huser@server is-active app", "true </dev/tcp/example.com/443",
  ]) expect([c, isLocalCheck(c)]).toEqual([c, false]);
});

test("checkWaits: a local check runs every time, an external one backs off", async () => {
  const { checkWaits } = await import("../src/cli");
  const flag = `${tmpdir()}/noop-local-${process.pid}`.replace(/\\/g, "/");
  rmSync(flag, { force: true });
  const files = ["T-9111", "T-9112"].map((id) => P("tasks", "waiting", `${id}.md`));
  const wake = new Date(Date.now() + 3600_000).toISOString();
  writeDoc(files[0], { id: "T-9111", title: "local", wake_at: wake, wait_check: `test -f ${flag}` }, "x");
  writeDoc(files[1], { id: "T-9112", title: "external", wake_at: wake, wait_check: `bash -c 'test -f ${flag}'` }, "x");
  try {
    const t0 = Date.now();
    await checkWaits(t0); // baselines
    writeFileSync(flag, "1");
    const between = await checkWaits(t0 + 6 * 60_000, undefined, undefined, true, true); // between ticks: local ones only
    expect([between.has("T-9111"), between.has("T-9112")]).toEqual([true, false]);
    const soon = await checkWaits(t0 + 20_000);
    expect([soon.has("T-9111"), soon.has("T-9112")]).toEqual([true, false]);
    expect((await checkWaits(t0 + 5 * 60_000)).has("T-9112")).toBe(true);
  } finally { for (const f of [flag, ...files]) rmSync(f, { force: true }); }
});

test("wakeParents: a wait flagged ready by another host wakes in the tick that pulled the flag", async () => {
  const { checkWaits, wakeParents } = await import("../src/cli");
  mkdirSync(P("journal"), { recursive: true });
  const at = (d: string) => P("tasks", d, "T-9113.md");
  writeDoc(at("waiting"), { id: "T-9113", title: "x", wait_kind: "ci", wait_check: "test -f /x", wait_ready: "yes", wake_at: new Date(Date.now() + 3600_000).toISOString() }, "x");
  try {
    expect((await checkWaits(Date.now(), undefined, "worker", false)).has("T-9113")).toBe(false); // the primary's job now
    wakeParents("pc", new Set());
    expect(existsSync(at("inbox"))).toBe(true);
    expect(readDoc(at("inbox")).meta.wait_ready).toBeUndefined();
  } finally { for (const d of ["waiting", "inbox"]) rmSync(at(d), { force: true }); }
});

test("status: a finished task is parsed again once its file changes, and keeps its own timeline", async () => {
  const { status } = await import("../src/server");
  const f = P("tasks", "done", "T-9114.md");
  const day = P("journal", "2999-02-01.md");
  mkdirSync(P("journal"), { recursive: true });
  const view = () => status().recent.find((t) => t.id === "T-9114");
  try {
    writeDoc(f, { id: "T-9114", title: "one", finished: "2999-01-02T00:00:00Z" }, "x");
    writeFileSync(day, "- 10:00 `pc` ▶ T-9114 started\n- 10:01 `pc` ▶ T-91140 other\n- 10:02 `pc` ✅ T-9114\n");
    expect([view()?.title, view()?.steps.length]).toEqual(["one", 2]);
    writeDoc(f, { id: "T-9114", title: "second", finished: "2999-01-02T00:00:00Z" }, "x");
    expect(view()?.title).toBe("second");
  } finally { rmSync(f, { force: true }); rmSync(day, { force: true }); }
});

test("a judge still thinking does not hold up the daemon's ticks, and its verdict on a changed card is dropped", () => {
  // A child process isolates the module mocks; the tick and the routing are the real ones.
  const proc = Bun.spawnSync([process.execPath, "--preload", "./test/preload.ts", "--eval", `
    import { mock } from "bun:test";
    import assert from "node:assert/strict";
    import { mkdirSync } from "node:fs";
    const core = { ...await import("./src/core") };
    const runner = { ...await import("./src/runner") };
    const resources = { ...await import("./src/resources") };
    const accounts = { ...await import("./src/accounts") };
    const { P, readDoc, writeDoc } = core;
    for (const d of ["agents", "journal", "decisions/open", "tasks/inbox", "fleet/hosts"]) mkdirSync(P(d), { recursive: true });
    const answers = [];
    mock.module("./src/core", () => ({ ...core, hostName: () => "pc" }));
    mock.module("./src/runner", () => ({ ...runner, ask: () => new Promise((r) => answers.push(r)) }));
    mock.module("./src/resources", () => ({ ...resources, sample: () => ({ loadRatio: 0 }), ensureDisk: async () => {} }));
    mock.module("./src/accounts", () => ({ ...accounts, retryLogins: async () => {}, accountsInfo: () => [] }));
    const { tick } = await import("./src/cli");
    const cfg = { fleet: { primary: "pc" }, routine: [], idle: { enabled: false }, supervisor: { enabled: false }, judge: { enabled: true }, host: { max_parallel: 0 } };
    const f = P("decisions", "open", "D-0001.md");
    const card = (question) => writeDoc(f, { id: "D-0001", task: "T-0001", agent: "lead", question, options: "A: x | B: y" }, "## Context\\nc\\n");
    const until = async (ok) => { for (let i = 0; i < 250 && !ok(); i++) await Bun.sleep(20); assert.ok(ok(), String(ok)); };
    card("first?");
    await tick(cfg, true); // returns although the judge has not answered
    await until(() => answers.length === 1);
    await tick(cfg, true);
    await Bun.sleep(100);
    assert.equal(answers.length, 1, "asked twice at once");
    card("second?");
    answers[0]({ verdict: "hold", reason: "r" });
    await Bun.sleep(300);
    assert.equal(readDoc(f).meta.held, undefined, "old verdict applied to a changed card");
    await tick(cfg, true);
    await until(() => answers.length === 2);
    answers[1]({ verdict: "hold", reason: "r" });
    await until(() => readDoc(f).meta.held);
    assert.equal(readDoc(f).meta.shadow_verdict, "hold");
    process.exit(0);
  `], { cwd: `${import.meta.dir}/..`, stdout: "pipe", stderr: "pipe" });
  expect(proc.stderr.toString()).not.toContain("AssertionError");
  expect(proc.exitCode).toBe(0);
}, 20_000);
