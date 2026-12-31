// The code Ideas may read: shallow copies of the owner's projects, and of public ones they name, in <home>/ideas/code, fetched
// when a question needs one (docs/ideas.md). A copy is text to read and nothing else: nothing in it is ever run.
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { readdir, rm, stat, statfs } from "node:fs/promises";
import { dirname, join, relative, sep } from "node:path";
import { type Block, readBlock } from "../app/blocks";
import { channels } from "./channels";
import { CODE, HOME_DIR, readIf, which } from "./core";
import { releaseChannel } from "./release-channel";

export type Project = { /** "owner/name" */ name: string; /** What the owner calls it, or what it says about itself. */ about?: string };
/** `at`: when it was last like the project itself. */
export type Copy = { name: string; dir: string; at: number };
export type Missing = { name: string; /** Not one of the owner's, nor a public one they named; no room for it; it could not be fetched. */ why: "unknown" | "full" | "failed" };
export const isCopy = (x: Copy | Missing): x is Copy => "dir" in x;

const NAME = /^[A-Za-z0-9][\w-]{0,38}\/(?!\.{1,2}$)[\w.-]{1,100}$/;
const FRESH_MS = 10 * 60_000, AGAIN_MS = 2 * 60_000, UNUSED_MS = 14 * 86_400_000, HOUR = 3600_000;
const TOTAL = 2e9, ROOM = 1e9, FILE_MAX = 2e6;
/** What may never become a card, wherever it lies in a project. */
const SECRET = /^(\.git|\.env.*|\.netrc|\.npmrc|\.pypirc|\.ssh|\.aws|\.gnupg|id_(rsa|dsa|ecdsa|ed25519).*|(credentials|secrets?)(\.(json|ya?ml|toml|ini|txt|enc))?|.*\.(pem|key|p8|p12|pfx|jks|keystore|kdbx|mobileprovision))$/i;

/** The whole group: a launcher can leave its child running after it. */
export function stopGroup(p: { pid: number; exitCode: number | null; kill(s?: any): void }) {
  if (p.exitCode !== null) return;
  if (process.platform !== "win32") try { process.kill(-p.pid, "SIGKILL"); return; } catch {}
  p.kill("SIGKILL");
}

/** `remote`: where a project is fetched from, `install`: where this Noob runs from. Both for tests. */
export function ideaCode(o: { root?: string; remote?: (name: string) => string; install?: string } = {}) {
  const root = o.root ?? join(HOME_DIR, "ideas", "code"), remote = o.remote ?? ((name: string) => `https://github.com/${name}.git`);
  const mark = (dir: string, what: "fresh" | "used" | "size" | "branch") => join(dir, ".git", `noob-${what}`);
  const when = (f: string) => { try { return statSync(f).mtimeMs; } catch { return 0; } };

  // No hook, filter, watcher, link or submodule of a copy does anything, and nobody is ever asked for a password.
  // The owner's own git may turn an address on GitHub into one over SSH.
  const safe = (...more: string[]) => ["protocol.allow=never", "core.hooksPath=/dev/null", "core.fsmonitor=false", "core.symlinks=false", "submodule.recurse=false",
    "filter.lfs.smudge=", "filter.lfs.process=", "filter.lfs.required=false", ...more].flatMap((c) => ["-c", c]);
  const over = (...protocols: string[]) => (o.remote ? ["file"] : protocols).map((p) => `protocol.${p}.allow=always`);
  const SAFE = safe(...over("https", "ssh"), ...(which("gh") ? ["credential.https://github.com.helper=!gh auth git-credential"] : []));
  /** What a command prints; "" when it fails. */
  const run = async (...cmd: string[]) => { try { const p = Bun.spawn(cmd, { stdin: "ignore", stdout: "pipe", stderr: "ignore", timeout: 15_000, env: { ...process.env, GH_PROMPT_DISABLED: "1" } }); return (await new Response(p.stdout).text()).trim(); } catch { return ""; } };
  /** For a project that is not the owner's, git knows nobody: no helper, no SSH key, and no home, where a `.netrc`, a header or a
   *  rewritten address would sign in as them. Of their settings only the way out is kept. */
  async function nobody(): Promise<{ safe: string[]; env: Record<string, string | undefined> }> {
    const proxy = await run("git", "config", "--get-urlmatch", "http.proxy", "https://github.com/");
    return { safe: safe(...over("https"), "credential.helper=", ...(proxy ? [`http.proxy=${proxy}`] : [])),
      env: { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_(CONFIG|SSH)/i.test(k))), HOME: root, USERPROFILE: root, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" } };
  }
  /** "" when it worked, else what git said. `as`: how it goes there. `tight`: ended as soon as the disk runs low. */
  async function git(as: { safe: string[]; env: Record<string, string | undefined> }, args: string[], cwd: string, ms: number, tight = false): Promise<string> {
    const p = Bun.spawn(["git", ...as.safe, ...args], { cwd, stdin: "ignore", stdout: "ignore", stderr: "pipe", detached: process.platform !== "win32",
      env: { ...as.env, GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "", SSH_ASKPASS: "", LC_ALL: "C", SSH_ASKPASS_REQUIRE: "never", GCM_INTERACTIVE: "never", GIT_LFS_SKIP_SMUDGE: "1" } });
    const late = setTimeout(() => stopGroup(p), ms);
    const low = tight ? setInterval(() => void room().then((free) => { if (free < ROOM / 2) stopGroup(p); }), 2000) : undefined;
    const said = await new Response(p.stderr).text();
    const code = await p.exited;
    clearTimeout(late); clearInterval(low);
    return code ? said.trim().slice(-300) || `git ended with ${code}` : "";
  }
  const room = async () => { const s = await statfs(root).catch(() => null); return s ? s.bavail * s.bsize : Infinity; };

  let listed: { at: number; projects: Promise<Project[]> } | undefined, last: Project[] | undefined;
  /** The projects of this machine's GitHub login, the last changed first. Without one there are only the owner's own. */
  function mine(): Promise<Project[]> {
    if (listed && Date.now() - listed.at < HOUR) return listed.projects;
    const now = listed = { at: Date.now(), projects: Promise.resolve<Project[]>([]) };
    now.projects = (async () => {
      if (!which("gh")) return [];
      const p = Bun.spawn(["gh", "repo", "list", "--limit", "100", "--no-archived", "--json", "nameWithOwner,description"], { stdin: "ignore", stdout: "pipe", stderr: "ignore", env: { ...process.env, GH_PROMPT_DISABLED: "1" } });
      const late = setTimeout(() => p.kill("SIGKILL"), 15_000);
      try { return last = (JSON.parse(await new Response(p.stdout).text()) as any[]).map((r) => ({ name: String(r.nameWithOwner), about: String(r.description ?? "").replace(/\s+/g, " ").trim().slice(0, 60) || undefined })); }
      catch { now.at = Date.now() - HOUR + 5 * 60_000; return []; } // no network, not signed in: asked again soon
      finally { clearTimeout(late); }
    })();
    return now.projects;
  }
  /** Every project that may be read. The GitHub list takes some seconds and is waited for once: without it a project would be said to be out of reach. */
  async function projects(): Promise<Project[]> {
    const all = new Map<string, Project>();
    const own = channels().filter((c) => c.status === "active").flatMap((c) => c.repos.map((name) => ({ name, about: c.name })));
    const theirs = mine();
    for (const p of [...own, ...last ?? await theirs]) if (NAME.test(p.name) && !all.has(p.name.toLowerCase())) all.set(p.name.toLowerCase(), p);
    return [...all.values()];
  }

  const folders = (dir: string) => { try { return readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name); } catch { return []; } };
  /** The copies on this disk. */
  const here = (): Copy[] => folders(root).flatMap((owner) => folders(join(root, owner)).flatMap((n) => {
    const name = `${owner}/${n}`, dir = join(root, owner, n);
    return NAME.test(name) && existsSync(mark(dir, "fresh")) ? [{ name, dir, at: when(mark(dir, "fresh")) }] : [];
  }));

  const held = new Map<string, number>(), working = new Map<string, Promise<Copy | Missing>>();
  /** While somebody reads them, copies are neither changed nor removed. */
  function hold(names: string[]): () => void {
    for (const n of names) { held.set(n, (held.get(n) ?? 0) + 1); try { writeFileSync(mark(join(root, n), "used"), ""); } catch {} }
    let open = true;
    return () => { if (open) for (const n of names) held.set(n, held.get(n)! - 1); open = false; };
  }

  async function size(dir: string): Promise<number> {
    let n = 0;
    for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) n += e.isDirectory() ? await size(join(dir, e.name)) : (await stat(join(dir, e.name)).catch(() => null))?.size ?? 0;
    return n;
  }
  let own: Promise<string> | undefined;
  /** Noob's own repository, by where this installation came from. GitHub may know it under a newer name than the one in its address. */
  const itself = () => own ??= (async () => {
    const name = /github\.com[:/]([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(await run("git", "-C", o.install ?? CODE, "remote", "get-url", "origin"))?.[1] ?? "";
    return (name && which("gh") && await run("gh", "repo", "view", name, "--json", "nameWithOwner", "--jq", ".nameWithOwner") || name).toLowerCase();
  })();
  /** What a copy follows: the project's own first branch, except for Noob itself in a fleet on Nightly. */
  const branchOf = async (name: string) => (releaseChannel() === "nightly" && await itself() === name.toLowerCase() ? "nightly" : "HEAD");
  /** Tries that branch, and the first one where there is none of that name. */
  const onBranch = async (branch: string, run: (branch: string) => Promise<string>) => { const said = await run(branch); return branch !== "HEAD" && /remote branch \S+ not found|couldn't find remote ref/i.test(said) ? run("HEAD") : said; };
  /** When fetching a newer one failed last: without a network not every question waits for that again. */
  const failed = new Map<string, number>();
  async function fetchCopy(name: string, theirs: boolean): Promise<Copy | Missing> {
    const dir = join(root, name), fresh = mark(dir, "fresh"), copy = () => ({ name, dir, at: when(fresh) }), branch = await branchOf(name);
    const as = theirs ? { safe: SAFE, env: process.env } : await nobody();
    if (existsSync(fresh)) {
      if (Date.now() - when(fresh) < FRESH_MS && (readIf(mark(dir, "branch")) || "HEAD") === branch || held.get(name) || Date.now() - (failed.get(name) ?? 0) < AGAIN_MS) return copy();
      for (const lock of ["index.lock", "shallow.lock"]) rmSync(join(dir, ".git", lock), { force: true }); // of a git that was ended here
      if (await onBranch(branch, (b) => git(as, ["fetch", "--depth", "1", "--no-tags", "--no-recurse-submodules", "origin", b === "HEAD" ? b : `refs/heads/${b}`], dir, 12_000))) { failed.set(name, Date.now()); return copy(); } // the old one, with its date
      if (held.get(name)) return copy(); // somebody began to read it meanwhile
      if (!await git(as, ["reset", "--hard", "--quiet", "FETCH_HEAD"], dir, 30_000)) { writeFileSync(mark(dir, "branch"), branch); writeFileSync(fresh, ""); return copy(); }
      await rm(dir, { recursive: true, force: true }); // half of the old and half of the new is worse than none
    }
    mkdirSync(join(root, dirname(name)), { recursive: true, mode: 0o700 });
    await tidy();
    if (await room() < ROOM) return { name, why: "full" };
    const tmp = join(root, `.new-${crypto.randomUUID()}`);
    try {
      const said = await onBranch(branch, (b) => git(as, ["clone", "--quiet", "--depth", "1", ...(b === "HEAD" ? [] : ["--branch", b]), "--single-branch", "--no-tags", "--no-recurse-submodules", "--", remote(name), tmp], root, 120_000, true));
      if (said) { console.error(`ideas: no copy of ${name}: ${said}`); return { name, why: "failed" }; }
      writeFileSync(mark(tmp, "branch"), branch);
      for (const what of ["used", "fresh"] as const) writeFileSync(mark(tmp, what), "");
      await rm(dir, { recursive: true, force: true });
      renameSync(tmp, dir);
      void size(dir).then((n) => writeFileSync(mark(dir, "size"), String(n))).catch(() => {}); // nobody waits for the counting
      return copy();
    } finally { await rm(tmp, { recursive: true, force: true }).catch(() => {}); }
  }
  /** A copy of the project as it is now, or as it was when it could last be fetched. One git at a time for each.
   *  `allowPublic`: also one that is not the owner's, if everybody may read it. Whoever says so knows that the owner asked for it. */
  async function get(asked: string, { allowPublic = false } = {}): Promise<Copy | Missing> {
    const low = asked.toLowerCase(), own = (await projects()).find((p) => p.name.toLowerCase() === low || p.name.toLowerCase().endsWith(`/${low}`))?.name;
    const name = own ?? (allowPublic && NAME.test(asked) ? low : undefined); // in one spelling, or there would be a copy for each
    if (!name) return { name: asked, why: "unknown" };
    const now = working.get(name) ?? fetchCopy(name, !!own).catch((e): Missing => { console.error(`ideas: no copy of ${name}: ${e}`); return { name, why: "failed" }; }).finally(() => working.delete(name));
    working.set(name, now);
    return now;
  }

  /** Copies nobody asked for in two weeks go, then the longest unused ones until the rest fits. */
  async function tidy() {
    for (const f of folders(root)) if (f.startsWith(".new-") && Date.now() - when(join(root, f)) > HOUR) await rm(join(root, f), { recursive: true, force: true }).catch(() => {});
    let total = 0;
    for (const c of here().map((c) => ({ ...c, used: when(mark(c.dir, "used")) })).sort((a, b) => b.used - a.used)) {
      const bytes = Number(readIf(mark(c.dir, "size"))) || 0;
      if ((Date.now() - c.used > UNUSED_MS || total + bytes > TOTAL) && !held.get(c.name) && !working.has(c.name)) await rm(c.dir, { recursive: true, force: true }).catch(() => {});
      else total += bytes;
    }
  }

  /** Lines of a file as a card, from "owner/name/path" and "156-180": read here, because a model that copies code gets it wrong. */
  function lines(label: string, range: string): Extract<Block, { type: "code" }> | null {
    try {
      const [, at = "", own = ""] = /^(.*?)(?::L?(\d+(?:-L?\d+)?))?$/.exec(label.trim().replaceAll("\\", "/").replace(`${root.replaceAll("\\", "/")}/`, "").replace(/^\/+/, ""))!;
      const [a = 0, z = a + 19] = ((/\d/.test(range) ? range : own).match(/\d+/g) ?? []).map(Number);
      const under = (c: Copy) => at.startsWith(`${c.name}/`) ? at.slice(c.name.length + 1) : at.startsWith(`${c.name.split("/")[1]}/`) ? at.slice(c.name.split("/")[1]!.length + 1) : "";
      const all = here(), copy = all.find((c) => at.startsWith(`${c.name}/`)) ?? all.find((c) => under(c));
      if (!copy || a < 1) return null;
      const base = realpathSync(copy.dir), file = realpathSync(join(base, under(copy))), parts = relative(base, file).split(sep);
      if (!file.startsWith(base + sep) || parts.some((p) => SECRET.test(p)) || !statSync(file).isFile() || statSync(file).size > FILE_MAX) return null;
      const text = readFileSync(file, "utf8");
      if (text.includes("\0")) return null;
      const cut = text.split(/\r?\n/).slice(a - 1, Math.min(Math.max(z, a), a + 39)).map((l) => l.replaceAll("\t", "  "));
      while (cut.length && !cut.at(-1)!.trim()) cut.pop();
      const indent = Math.min(...cut.filter((l) => l.trim()).map((l) => l.search(/\S/)));
      const b = readBlock({ type: "code", file: [copy.name.split("/")[1], ...parts].join("/"), at: a, lines: cut.map((l) => l.slice(indent)) });
      return b?.type === "code" ? b : null;
    } catch { return null; }
  }
  return { root, projects, here, get, hold, lines, tidy };
}
export type IdeaCode = ReturnType<typeof ideaCode>;
