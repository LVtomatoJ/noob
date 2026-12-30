// The two update channels on a machine: the branch it follows, that it never goes back, and the version it reports.
import { beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { P, loadConfig, releaseOf } from "../src/core";
import { codeState } from "../src/metrics";
import { followedBranch, prBase, releaseChannel, updateTarget } from "../src/release-channel";
import { status, writeSettings } from "../src/server";
import { forceToUpstream } from "../src/setup";

let dir: string;
const git = (...a: string[]) => {
  const r = Bun.spawnSync(["git", "-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgSign=false", "-c", "tag.gpgSign=false", ...a], { stdout: "pipe", stderr: "pipe" });
  if (r.exitCode) throw new Error(`git ${a.join(" ")}: ${r.stderr}`);
  return r.stdout.toString().trim();
};
const commit = (name: string) => { git("commit", "-q", "--allow-empty", "-m", name); return git("rev-parse", "HEAD"); };
const at = (branch: "main" | "nightly", sha: string) => git("update-ref", `refs/remotes/origin/${branch}`, sha);
let a: string; // on `main`, where the machine is

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "noob-channel-"));
  git("init", "-q", "-b", "main");
  a = commit("a");
  at("main", a);
  return () => rmSync(dir, { recursive: true, force: true });
});

test("Nightly follows its branch while that has something main lacks, stable always follows main", () => {
  expect([followedBranch(dir, "stable"), followedBranch(dir, "nightly"), prBase(dir)]).toEqual(["origin/main", "origin/main", "main"]); // no branch nightly yet
  at("nightly", a);
  expect([followedBranch(dir, "nightly"), prBase(dir)]).toEqual(["origin/main", "nightly"]); // nothing new on it
  at("nightly", commit("b"));
  expect([followedBranch(dir, "stable"), followedBranch(dir, "nightly")]).toEqual(["origin/main", "origin/nightly"]);
  git("reset", "-q", "--hard", a);
  expect([codeState(dir, "stable")?.behind_origin, codeState(dir, "nightly")?.behind_origin]).toEqual([0, 1]);
  at("main", git("rev-parse", "origin/nightly")); // promoted
  expect(followedBranch(dir, "nightly")).toBe("origin/main");
});

test("back on stable a machine stays on its Nightly until main has it", () => {
  const b = commit("b"), c = commit("c");
  at("nightly", c);
  git("reset", "-q", "--hard", b);
  expect(updateTarget(dir, "origin/main")).toBe(b);
  expect(updateTarget(dir, "origin/nightly")).toBe("origin/nightly"); // still on Nightly: forward as ever
  // a hotfix moves main on without b: still no way back
  git("checkout", "-q", "--detach", a);
  at("main", commit("hotfix"));
  git("checkout", "-q", "main");
  expect(updateTarget(dir, "origin/main")).toBe(b);
  at("main", c);
  expect(updateTarget(dir, "origin/main")).toBe("origin/main");
});

test("a machine that has a hotfix waits until nightly took it in", () => {
  at("nightly", commit("b"));
  git("reset", "-q", "--hard", a);
  const fix = commit("hotfix");
  at("main", fix);
  expect(updateTarget(dir, "origin/nightly")).toBe(fix);
  git("checkout", "-q", "--detach", "origin/nightly");
  git("merge", "-q", "--no-ff", "-m", "merge main", fix);
  at("nightly", git("rev-parse", "HEAD"));
  git("checkout", "-q", "main");
  expect(updateTarget(dir, "origin/nightly")).toBe("origin/nightly");
});

test("commits nobody published hold no update back", () => {
  at("main", commit("b"));
  git("reset", "-q", "--hard", a);
  commit("local");
  expect(updateTarget(dir, "origin/main")).toBe("origin/main");
  // on top of a Nightly, back on stable: the published commit below them stays
  git("reset", "-q", "--hard", a);
  const nightly = commit("c");
  at("nightly", nightly);
  commit("local");
  expect(updateTarget(dir, "origin/main")).toBe(nightly);
});

test("from one Nightly to the next nothing counts as a local change", async () => {
  const b = commit("b"), c = commit("c");
  at("nightly", c);
  git("reset", "-q", "--hard", b);
  expect(await forceToUpstream(dir, null, updateTarget(dir, "origin/nightly"), join(dir, "backup"))).toEqual({ ok: true, note: "", from: b });
  expect([git("rev-parse", "HEAD"), git("branch", "--format=%(refname:short)")]).toEqual([c, "main"]);
});

test("the version of a commit is its nearest release, and how far it is ahead of it", () => {
  expect(releaseOf(dir, a)).toBeUndefined();
  git("tag", "latest-nightly", a);
  git("tag", "-a", "v1.2.3", "-m", "v1.2.3", a);
  const b = commit("b"), c = commit("c");
  expect([a, b, c].map((sha) => releaseOf(dir, sha))).toEqual(["1.2.3", "1.2.3+1", "1.2.3+2"]);
  git("tag", "v1.2.4", c);
  expect(releaseOf(dir, c)).toBe("1.2.4");
});

test("the channel is the fleet's: the app's setting or config.toml, never one machine's own file", () => {
  const files = ["config.toml", "config.local.toml", "settings.json"].map((f) => P(f));
  mkdirSync(P(), { recursive: true });
  const before = files.map((f) => { try { return readFileSync(f, "utf8"); } catch { return null; } });
  try {
    for (const f of files) rmSync(f, { force: true });
    writeFileSync(files[1], '[update]\nchannel = "nightly"\n');
    expect(loadConfig().update?.channel).toBe("nightly");
    expect([releaseChannel(), status().channel]).toEqual(["stable", "stable"]);
    writeFileSync(files[0], '[update]\nchannel = "nightly"\n');
    expect(releaseChannel()).toBe("nightly");
    writeSettings({ update: { channel: "stable", host: "other" } }); // the app's word comes after the file's, and only the channel is taken
    expect(JSON.parse(readFileSync(files[2], "utf8")).update).toEqual({ channel: "stable" });
    expect([releaseChannel(), status().channel]).toEqual(["stable", "stable"]);
    writeSettings({ update: { channel: "nightly" } });
    for (const bad of [{ channel: "beta" }, null, "nightly"]) writeSettings({ update: bad } as Record<string, unknown>);
    expect(releaseChannel()).toBe("nightly");
    expect(releaseChannel({ update: { channel: "beta" } } as never)).toBe("stable");
  } finally {
    files.forEach((f, i) => (before[i] === null ? rmSync(f, { force: true }) : writeFileSync(f, before[i]!)));
  }
});
