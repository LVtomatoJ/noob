// ------------------------------------------------------------------ per-task workspaces
// A task with a repo used to run inside the owner's own checkout (e.g. ~/work/nsh). Agents then switched its branch,
// left package.json/node_modules in it, and made worktrees next to it (~/work/nsh-T-11040) or inside it
// (.claude/worktrees). Now every task gets its own git worktree under one Noob folder, ~/.noob/work, so the owner's
// checkouts stay untouched and all of Noob's working copies can be deleted in one go.

import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve, sep } from "node:path";
import { $ } from "bun";
import { type Cfg, WORK_DIR } from "./core";

const expand = (p: string, home = homedir()) => resolve(p.replace(/^~(?=$|\/)/, home));
// path.sep, not "/": on Windows resolved paths use backslashes
const within = (p: string, root: string) => p === root || p.startsWith(root + sep);

/** The one folder that holds every Noob working copy: `[resources].workspace_dir`, default ~/.noob/work. */
export const workspaceRoot = (cfg: Cfg, home = homedir()): string =>
  expand(cfg.resources?.workspace_dir ?? WORK_DIR, home);

/** Folder name of a task's worktree: "<repo>-<task id>", e.g. nsh-T-11390. */
export const workspaceName = (repo: string, id: string): string => `${basename(expand(repo))}-${id}`;

/** The main checkout a task's `repo` means on this machine. Agents and routines often name it "owner/name" rather than
 *  by path; that is looked up by origin URL in `[resources].work_dirs`, directly inside or one folder down. A bare
 *  "name" (the planner writes `repo: datum`) is the one main checkout in a folder of that name there; two are ambiguous. */
export function localCheckout(repo: string, cfg: Cfg): string {
  const path = expand(repo);
  const bare = /^[\w.-]+$/.test(repo);
  if (!bare && (existsSync(path) || !/^[\w.-]+\/[\w.-]+$/.test(repo))) return path; // a bare name never means the daemon's cwd
  const isMain = (d: string) => { try { return lstatSync(join(d, ".git")).isDirectory(); } catch { return false; } }; // a linked worktree has a .git file
  const children = (d: string) => { try { return readdirSync(d).map((n) => join(d, n)); } catch { return []; } };
  const top = (cfg.resources?.work_dirs ?? ["~/work"]).flatMap((d: string) => children(expand(d)));
  const name = basename(repo).toLowerCase();
  const nested = top.filter((d: string) => !isMain(d)).flatMap(children);
  if (bare) { // only an unambiguous folder: directly inside first, then one folder down
    const named = (ds: string[]) => ds.filter((d) => isMain(d) && basename(d).toLowerCase() === name);
    const direct = named(top), down = named(nested);
    return direct.length === 1 ? direct[0] : !direct.length && down.length === 1 ? down[0] : path;
  }
  return [...top, ...nested].filter(isMain)
    // a side clone (nsh-0.6) may share the origin: the folder named after the repo goes first
    .sort((a, b) => Number(basename(b).toLowerCase() === name) - Number(basename(a).toLowerCase() === name))
    .find((d) => Bun.spawnSync(["git", "-C", d, "remote", "get-url", "origin"], { stdout: "pipe", stderr: "ignore" }).stdout.toString().trim()
      .match(/github\.com[:/]([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/)?.[1]?.toLowerCase() === repo.toLowerCase()) ?? path;
}

/** The directory a task runs in. A repo task gets a git worktree of that repo under the workspace root, detached at the
 *  remote's default branch (or the checkout's HEAD when there is no remote), so the agent starts clean and makes its
 *  own branch. A task that resumes finds the worktree it already had. When no worktree can be made, the task still runs
 *  under the workspace root, never in the owner's checkout. Tasks without a repo keep `fallback` (the hub). */
export async function taskWorkspace(meta: { id: string; repo?: string } | Record<string, string>, cfg: Cfg, fallback: string,
  log: (line: string) => void = () => {}): Promise<string> {
  if (!meta.repo) return fallback;
  const repo = localCheckout(meta.repo, cfg);
  const root = workspaceRoot(cfg);
  if (within(repo, root)) return repo; // already a Noob workspace
  const dir = join(root, workspaceName(meta.repo, meta.id));
  if (existsSync(dir) && readdirSync(dir).length) return dir; // an empty one is a worktree that could not be made: try again
  mkdirSync(root, { recursive: true });
  if (existsSync(join(repo, ".git"))) {
    await $`git -C ${repo} fetch --quiet origin`.quiet().nothrow();
    const head = await $`git -C ${repo} rev-parse --verify --quiet origin/HEAD`.quiet().nothrow();
    const base = head.exitCode === 0 ? "origin/HEAD" : "HEAD";
    const add = await $`git -C ${repo} worktree add --detach ${dir} ${base}`.quiet().nothrow();
    if (add.exitCode === 0) {
      try {
        const gd = worktreeGitDir(dir);
        if (gd) {
          const sha = (await $`git -C ${dir} rev-parse HEAD`.quiet().nothrow()).stdout.toString().trim();
          const ref = head.exitCode === 0
            ? "origin/HEAD"
            : (await $`git -C ${repo} symbolic-ref --quiet HEAD`.quiet().nothrow()).stdout.toString().trim() || undefined;
          if (/^[0-9a-f]{40}$/i.test(sha)) writeFileSync(join(gd, "noob-base"), JSON.stringify({ ...(ref ? { ref } : {}), sha }));
        }
      } catch {}
      return dir;
    }
    log(`worktree add failed for ${repo}: ${add.stderr.toString().trim().split("\n").pop()}`);
  } else log(`no local checkout of ${meta.repo}; running in an empty folder`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

export type Stray = { path: string; kind: "worktree" | "claude-worktree" | "task-dir"; repo?: string };

/** Working copies Noob left outside the workspace root: linked worktrees of the owner's repos that live elsewhere,
 *  Claude Code's `.claude/worktrees` inside a repo, and task-named folders next to the repos (e.g. ~/work/nsh-T-11040).
 *  Read-only: it lists them for the owner to confirm; nothing is removed. */
export async function strayWorkspaces(cfg: Cfg, home = homedir()): Promise<Stray[]> {
  const keep = [workspaceRoot(cfg, home), ...(cfg.resources?.scratch_dirs ?? ["~/.agent-hub/work"]).map((d: string) => expand(d, home))];
  const managed = (p: string) => keep.some((k) => within(p, k));
  const roots: string[] = (cfg.resources?.work_dirs ?? ["~/work"]).map((d: string) => expand(d, home)).filter(existsSync);
  const out = new Map<string, Stray>();
  const dirs = roots.flatMap((root) => readdirSync(root).map((name) => ({ name, dir: join(root, name) })))
    .filter(({ dir }) => existsSync(join(dir, ".git")));
  // task-named linked worktrees next to the repos first, so the repo pass below does not relabel them
  for (const { name, dir } of dirs)
    if (!lstatSync(join(dir, ".git")).isDirectory() && /(^|[-_])t-?[a-z]?\d{3,}|agent/i.test(name)) out.set(dir, { path: dir, kind: "task-dir" });
  for (const { dir } of dirs) {
    if (!lstatSync(join(dir, ".git")).isDirectory()) continue;
    const list = await $`git -C ${dir} worktree list --porcelain`.quiet().nothrow();
    const paths = list.stdout.toString().split("\n").filter((l) => l.startsWith("worktree ")).map((l) => resolve(l.slice(9).trim())); // git prints C:/... on Windows
    for (const p of paths.slice(1)) if (!managed(p) && !out.has(p) && existsSync(p))
      out.set(p, { path: p, kind: p.includes(join(sep, ".claude", "worktrees", sep)) ? "claude-worktree" : "worktree", repo: dir });
    const cw = join(dir, ".claude", "worktrees");
    if (existsSync(cw)) for (const w of readdirSync(cw)) {
      const p = join(cw, w);
      if (!out.has(p)) out.set(p, { path: p, kind: "claude-worktree", repo: dir });
    }
  }
  return [...out.values()].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

export type WorktreeChanges = { files: number; added?: number; removed?: number };

/** The private git-dir of a linked worktree (`<repo>/.git/worktrees/<name>`), or null when `dir` is not one. */
export function worktreeGitDir(dir: string): string | null {
  const dotGit = join(dir, ".git");
  try {
    if (!lstatSync(dotGit).isFile()) return null;
    const m = readFileSync(dotGit, "utf8").match(/^gitdir:\s*(.+)$/m);
    if (!m) return null;
    const gd = resolve(dir, m[1].trim());
    return existsSync(gd) ? gd : null;
  } catch { return null; }
}

async function runGitTimed(dir: string, args: string[], deadline: number): Promise<string | null> {
  const left = deadline - Date.now();
  if (left <= 0) return null;
  try {
    const p = Bun.spawn(["git", "-C", dir, ...args], { stdout: "pipe", stderr: "ignore" });
    const timer = setTimeout(() => { try { p.kill(); } catch {} }, left);
    const out = await new Response(p.stdout).text();
    const code = await p.exited;
    clearTimeout(timer);
    return !p.signalCode && code === 0 ? out : null;
  } catch { return null; }
}

const MAX_UNTRACKED_READ = 200;
const MAX_UNTRACKED_BYTES = 1_000_000;

/** Count what a task's own linked worktree changed against the branch it started from (committed + uncommitted + untracked).
 *  Returns undefined when `dir` is not a linked worktree, or on any error/timeout. */
export async function worktreeChanges(dir: string, timeoutMs = 5000): Promise<WorktreeChanges | undefined> {
  const gd = worktreeGitDir(dir);
  if (!gd) return undefined;
  const deadline = Date.now() + timeoutMs;
  let saved: { ref?: string; sha?: string } | null = null;
  try { saved = JSON.parse(readFileSync(join(gd, "noob-base"), "utf8")); } catch {}
  const fallbacks = ["origin/HEAD", "refs/remotes/origin/main", "refs/remotes/origin/master", "refs/heads/main", "refs/heads/master"];
  const refs = saved
    ? [...new Set([saved.ref, saved.sha, ...fallbacks].filter((x): x is string => !!x))]
    : fallbacks;
  let base: string | null = null;
  for (const ref of refs) {
    const mb = await runGitTimed(dir, ["merge-base", "HEAD", ref], deadline);
    if (mb && /^[0-9a-f]{40}$/i.test(mb.trim())) { base = mb.trim(); break; }
    if (Date.now() >= deadline) return undefined;
  }
  if (!base) return undefined;
  const [numstat, untracked] = await Promise.all([
    runGitTimed(dir, ["diff", "--numstat", "-z", base], deadline),
    runGitTimed(dir, ["ls-files", "--others", "--exclude-standard", "-z"], deadline),
  ]);
  if (numstat === null || untracked === null) return undefined;
  let files = 0, added = 0, removed = 0, hasText = false;
  const parts = numstat.split("\0");
  for (let i = 0; i < parts.length; i++) {
    const tok = parts[i];
    if (!tok) continue;
    const m = tok.match(/^(\d+|-)\t(\d+|-)\t(.*)$/);
    if (!m) continue;
    if (m[3] === "") i += 2; // rename/copy entry: "<add>\t<del>\t\0<old>\0<new>\0"
    files++;
    if (m[1] !== "-" && m[2] !== "-") {
      added += Number(m[1]);
      removed += Number(m[2]);
      hasText = true;
    }
  }
  const extra = untracked.split("\0").filter(Boolean);
  let readCount = 0;
  for (const rel of extra) {
    const full = join(dir, rel);
    try {
      const st = lstatSync(full);
      files++;
      if (!st.isFile() || st.size > MAX_UNTRACKED_BYTES || readCount >= MAX_UNTRACKED_READ || Date.now() >= deadline) continue;
      readCount++;
      const bytes = readFileSync(full);
      if (bytes.length === 0) { hasText = true; continue; }
      if (bytes.subarray(0, Math.min(bytes.length, 8192)).includes(0)) continue; // binary
      let lines = 0;
      for (let j = 0; j < bytes.length; j++) if (bytes[j] === 10) lines++;
      if (bytes[bytes.length - 1] !== 10) lines++;
      added += lines;
      hasText = true;
    } catch {}
  }
  return hasText ? { files, added, removed } : { files };
}
