// scripts/release-kind.sh, latest-nightly.sh and promote-release.sh on local repositories and a `gh` that keeps its
// releases in a folder; and who may open a pull request into main.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..");
const scripts = describe.skipIf(process.platform === "win32" || !Bun.which("jq"));
const linux = test.skipIf(process.platform !== "linux"); // latest-nightly.sh runs only in its workflow

const GH = `#!${process.execPath}
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
const [group, verb, ...rest] = process.argv.slice(2), state = process.env.GH_STATE;
const flag = (n) => { const i = rest.findIndex((a) => a === n || a.startsWith(n + "=")); return i < 0 ? undefined : rest[i].includes("=") ? rest[i].split("=")[1] : rest[i + 1]; };
const has = (n) => rest.includes(n);
const show = (data) => process.stdout.write(Bun.spawnSync(["jq", "-r", flag("--jq")], { stdin: Buffer.from(JSON.stringify(data)) }).stdout);
const dir = (tag) => join(state, tag), meta = (tag) => JSON.parse(readFileSync(join(dir(tag), "meta.json"), "utf8"));
const save = (tag, m) => writeFileSync(join(dir(tag), "meta.json"), JSON.stringify(m));
const files = (tag) => readdirSync(join(dir(tag), "files"));
if (group === "run") { show(JSON.parse(readFileSync(join(state, "runs.json"), "utf8"))); process.exit(0); }
if (verb === "list") { show(readdirSync(state, { withFileTypes: true }).filter((d) => d.isDirectory() && !meta(d.name).isDraft).map((d) => ({ tagName: d.name }))); process.exit(0); }
const tag = rest[0];
if (verb !== "view" && verb !== "download") appendFileSync(join(state, "log"), [verb, ...rest.map((a) => (existsSync(a) ? basename(a) : a))].join(" ") + "\\n");
if (verb === "create") { mkdirSync(join(dir(tag), "files"), { recursive: true }); save(tag, { isDraft: false, isPrerelease: has("--prerelease"), name: flag("--title") }); process.exit(0); }
if (!existsSync(dir(tag))) { console.error("release not found"); process.exit(1); }
if (verb === "view") show({ ...meta(tag), assets: files(tag).map((name) => ({ name })) });
if (verb === "download") {
  const picked = files(tag).filter((f) => !flag("--pattern") || f === flag("--pattern"));
  if (!picked.length) { console.error("no assets match the file pattern"); process.exit(1); }
  for (const f of picked) has("--output") ? process.stdout.write(readFileSync(join(dir(tag), "files", f))) : copyFileSync(join(dir(tag), "files", f), join(flag("--dir"), f));
}
if (verb === "upload") for (const f of rest.slice(1).filter((a) => !a.startsWith("--"))) copyFileSync(f, join(dir(tag), "files", basename(f)));
if (verb === "delete-asset") rmSync(join(dir(tag), "files", rest[1]));
if (verb === "edit") save(tag, { ...meta(tag), ...(flag("--title") ? { name: flag("--title") } : {}), ...(flag("--prerelease") === "false" ? { isPrerelease: false } : {}), ...(has("--latest") ? { latest: true } : {}) });
`;

scripts("release scripts", () => {
  let root: string, repo: string, state: string;
  const git = (...a: string[]) => {
    const r = Bun.spawnSync(["git", "-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgSign=false", "-c", "tag.gpgSign=false", ...a], { stdout: "pipe", stderr: "pipe" });
    if (r.exitCode) throw new Error(`git ${a.join(" ")}: ${r.stderr}`);
    return r.stdout.toString().trim();
  };
  const commit = (name: string) => { git("commit", "-q", "--allow-empty", "-m", name); return git("rev-parse", "HEAD"); };
  const run = (script: string, ...args: string[]) => {
    const r = Bun.spawnSync(["bash", join(ROOT, "scripts", script), ...args], { cwd: repo, stdout: "pipe", stderr: "pipe", env: { ...process.env, PATH: `${join(root, "bin")}:${process.env.PATH}`, GH_STATE: state, GH_REPO: "o/r" } });
    return { code: r.exitCode, out: r.stdout.toString().trim(), err: r.stderr.toString().trim() };
  };
  const log = () => { try { return readFileSync(join(state, "log"), "utf8").trim().split("\n"); } catch { return []; } };
  const meta = (tag: string) => JSON.parse(readFileSync(join(state, tag, "meta.json"), "utf8"));
  const files = (tag: string) => readdirSync(join(state, tag, "files")).sort();
  const NAMES = (v: string) => [`noop-${v}.nshpkg`, "noop-web.tar.gz", "direct-latest.json", "direct-latest.json.sig"];
  function release(tag: string, over: Record<string, unknown> = {}) {
    const dir = join(state, tag, "files");
    mkdirSync(dir, { recursive: true });
    const sums = NAMES(tag.slice(1)).map((name) => {
      writeFileSync(join(dir, name), `${name} of ${tag}`);
      return `${createHash("sha256").update(`${name} of ${tag}`).digest("hex")}  ${name}\n`;
    });
    writeFileSync(join(dir, "sha256sums"), sums.join(""));
    writeFileSync(join(state, tag, "meta.json"), JSON.stringify({ isDraft: false, isPrerelease: true, name: `Noob ${tag}`, ...over }));
  }
  const runs = (...list: string[]) => writeFileSync(join(state, "runs.json"), JSON.stringify(list.map((c) => (c === "in_progress" ? { status: c, conclusion: "" } : { status: "completed", conclusion: c }))));

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "noob-release-"));
    repo = join(root, "repo"); state = join(root, "state");
    for (const d of [repo, state, join(root, "bin")]) mkdirSync(d);
    writeFileSync(join(root, "bin", "gh"), GH, { mode: 0o755 });
    Bun.spawnSync(["git", "init", "-q", "--bare", "-b", "main", join(root, "origin.git")]);
    git("init", "-q", "-b", "main");
    git("remote", "add", "origin", join(root, "origin.git"));
    commit("a");
    git("push", "-q", "origin", "main");
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));
  const originMain = () => { git("fetch", "-q", "origin"); return git("rev-parse", "origin/main"); };

  test("a tag is stable when main has its commit, else a pre-release", () => {
    const stable = commit("b");
    git("push", "-q", "origin", "main");
    expect(run("release-kind.sh", stable).out).toBe("stable");
    const next = commit("c");
    expect(run("release-kind.sh", next).out).toBe("nightly");
    expect(run("release-kind.sh").out).toBe("nightly");
    const none = run("release-kind.sh", "0".repeat(40)); // git cannot tell
    expect([none.code === 0, none.out]).toEqual([false, ""]);
  });

  linux("latest-nightly holds the newest release of either kind, its manifest uploaded last", () => {
    release("v1.2.999");
    expect(run("latest-nightly.sh").code).toBe(0);
    expect(meta("latest-nightly")).toMatchObject({ isPrerelease: true, name: "Nightly v1.2.999" });
    release("v1.2.1000", { isPrerelease: false });
    release("v1.2.1001", { isDraft: true });
    release("v1.2.998");
    rmSync(join(state, "log"));
    expect(run("latest-nightly.sh").code).toBe(0);
    expect(files("latest-nightly")).toEqual([...NAMES("1.2.1000"), "sha256sums"].sort());
    expect(readFileSync(join(state, "latest-nightly/files/direct-latest.json"), "utf8")).toBe("direct-latest.json of v1.2.1000");
    expect(log().map((l) => l.split(" ")[0])).toEqual(["upload", "upload", "delete-asset", "edit"]); // never made again, its tag never moved
    expect(log()[0]).not.toContain("direct-latest");
    expect(log()[1]).toBe("upload latest-nightly direct-latest.json.sig direct-latest.json --clobber");
  });

  linux("latest-nightly takes no older release, nothing twice, and nothing that fails its checksums", () => {
    release("v1.2.3");
    run("latest-nightly.sh");
    rmSync(join(state, "log"));
    expect(run("latest-nightly.sh").out).toContain("nothing to do");
    rmSync(join(state, "v1.2.3"), { recursive: true });
    release("v1.2.2");
    expect(run("latest-nightly.sh").out).toContain("nothing to do");
    release("v1.2.4");
    writeFileSync(join(state, "v1.2.4/files/noop-web.tar.gz"), "broken");
    expect(run("latest-nightly.sh").code).not.toBe(0);
    expect(log()).toEqual([]);
    expect(meta("latest-nightly").name).toBe("Nightly v1.2.3");
  });

  describe("promote-release.sh", () => {
    let before: string, sha: string;
    beforeEach(() => {
      before = git("rev-parse", "main");
      git("checkout", "-qb", "nightly");
      sha = commit("b");
      git("tag", "v1.2.4");
      git("push", "-q", "origin", "nightly", "v1.2.4");
      release("v1.2.4");
      runs("success", "cancelled");
    });
    const refused = (why: string, tag = "v1.2.4") => {
      const main = originMain(), r = run("promote-release.sh", tag, "--yes");
      expect([r.code, r.err]).toEqual([1, expect.stringContaining(why)]);
      expect([originMain(), log()]).toEqual([main, []]);
    };

    test("shows what it would do, does it with --yes, and can be run again half way", () => {
      const dry = run("promote-release.sh", "v1.2.4");
      expect([dry.code, dry.err]).toEqual([0, ""]);
      expect(dry.out).toContain("Nothing was changed");
      expect([originMain(), log()]).toEqual([before, []]);
      git("push", "-q", "origin", `${sha}:refs/heads/main`); // a first run that ended here
      const done = run("promote-release.sh", "v1.2.4", "--yes");
      expect([done.code, done.err]).toEqual([0, ""]);
      expect(done.out).toContain("App Store Connect");
      expect(log()).toEqual(["edit v1.2.4 --prerelease=false --latest"]);
      expect(meta("v1.2.4")).toMatchObject({ isPrerelease: false, latest: true });
    });

    test("moves main forward to the tag, not to what came after it", () => {
      commit("later");
      git("push", "-q", "origin", "nightly");
      expect(run("promote-release.sh", "v1.2.4", "--yes").code).toBe(0);
      expect(originMain()).toBe(sha);
    });

    test("refuses a tag that lacks something of main", () => {
      git("checkout", "-q", "main");
      commit("hotfix");
      git("push", "-q", "origin", "main");
      refused("main has commits that v1.2.4 lacks");
    });

    test("refuses a missing tag, a release that is missing, a draft, or stable already", () => {
      refused("origin has no v1.2.5", "v1.2.5");
      release("v1.2.4", { isDraft: true });
      refused("still a draft");
      release("v1.2.4", { isPrerelease: false });
      refused("no pre-release");
      rmSync(join(state, "v1.2.4"), { recursive: true });
      refused("there is no release v1.2.4");
      for (const args of [[], ["1.2.4"], ["v1.2.4", "yes"]]) expect(run("promote-release.sh", ...args).code).toBe(2);
    });

    test("refuses a release without all its files", () => {
      rmSync(join(state, "v1.2.4/files/noop-web.tar.gz"));
      refused("lacks noop-web.tar.gz");
      writeFileSync(join(state, "v1.2.4/files/sha256sums"), "00  noop-web.tar.gz\n");
      refused("do not name noop-1.2.4.nshpkg");
      rmSync(join(state, "v1.2.4/files/sha256sums"));
      refused("has no sha256sums");
    });

    test("refuses a commit whose CI is missing, running or red", () => {
      for (const [list, why] of [[[], "CI has not passed"], [["cancelled"], "CI has not passed"], [["success", "in_progress"], "in_progress"], [["success", "failure"], "failure"]] as [string[], string][]) {
        runs(...list);
        refused(why);
      }
    });
  });
});

describe("workflows", () => {
  const workflow = (name: string) => Bun.YAML.parse(readFileSync(join(ROOT, ".github/workflows", name), "utf8")) as any;
  /** A job's `if`, which is also JavaScript as long as it only compares and calls startsWith. */
  const holds = (expr: string, github: unknown) => new Function("github", "startsWith", `return ${expr}`)(github, (s: string, p: string) => s.startsWith(p));

  test("only nightly and hotfixes of this repository go into main", () => {
    const refuses = (base_ref: string, head_ref: string, full_name = "o/r") => holds(workflow("target.yml").jobs.target.if, { base_ref, head_ref, repository: "o/r", event: { pull_request: { head: { repo: { full_name } } } } });
    expect(["nightly", "hotfix/x", "agent/x", "nightly-2", "main"].map((head) => refuses("main", head))).toEqual([false, false, true, true, true]);
    expect([refuses("main", "nightly", "fork/r"), refuses("nightly", "agent/x"), refuses("nightly", "x", "fork/r")]).toEqual([true, false, false]);
  });

  test("a release brings latest-nightly up to date, and latest-nightly starts nothing", () => {
    expect(workflow("release.yml").on.push.tags).toEqual(["v*"]);
    expect(workflow("release.yml").jobs.nightly).toMatchObject({ needs: "publish", uses: "./.github/workflows/nightly.yml" });
    const job = workflow("nightly.yml").jobs["latest-nightly"].if;
    const runsFor = (tag_name: string) => holds(job, { event_name: "release", event: { release: { tag_name } } });
    expect([runsFor("v1.2.3"), runsFor("latest-nightly"), holds(job, { event_name: "push" })]).toEqual([true, false, true]);
    expect(existsSync(join(ROOT, "scripts/latest-nightly.sh"))).toBe(true);
  });
});
