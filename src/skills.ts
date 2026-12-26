// Skills on this machine. The fleet's Worker owns them (cloud/src/skills.ts); this side only asks, before a run, which
// versions are current, downloads the ones it misses and hands them to whichever agent CLI runs the task:
//   claude  --plugin-dir <set>, chosen through its Skill tool as `noob:<name>`
//   agy     --add-dir <set>, found in <set>/.agents/skills
//   codex, and a custom [clis.x] command: a list in the prompt (codex exec has no flag for a skill folder, and leaves
//           descriptions out of its own list)
// A set is one folder per combination of versions, checked against its hashes before every run. Nothing here is synced:
// deleting ~/.noob/skills only costs a download. A fleet without a Worker keeps its store in ~/.noob/skills/store.sqlite.
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, sep } from "node:path";
import { type SkillFile, assess, frontMatter, hashed, skillId, validateSkill } from "../cloud/src/skills";
import { b64dec, sha256hex, validPath } from "../cloud/src/files";
import { type Cfg, CODE, HOME_DIR, P, hostName, list } from "./core";
import { channels } from "./channels";
import { type Reply, type Transport, fakeTransport, hasWorker, hubCall, readHubToml } from "./sync";

export type Skill = { id: string; scope: string; name: string; version: number | string; hash: string; description: string };
type Catalogue = { rev: number; skills: (Skill & { status: string; origin: string })[] };
/** The skills one run can use. `used` fills with `<id>@<version>` as the run opens them. */
export type SkillSet = { dir: string; skills: Skill[]; used: Set<string> };

const DIR = () => join(HOME_DIR, "skills");
const SEEN = () => join(DIR(), "catalogue.json");
/** A run started this soon after the last check trusts it: tasks often start together. */
const CHECK_MS = 60_000;
const KEEP_SETS_MS = 14 * 86_400_000;

// ---------------------------------------------------------------- the store
let local: { machine?: Promise<Transport>; owner?: Promise<Transport> } = {};
let turn: Promise<unknown> = Promise.resolve();
/** One call to the skill store. `owner`: the local dashboard, which only counts where there is no Worker to decide. */
export async function skillStore(path: string, init?: { method?: string; body?: unknown }, owner = false): Promise<Reply> {
  const r = await hubCall(path, init);
  if (r !== undefined) return r;
  // one at a time: each has its own connection, and the second one's BEGIN IMMEDIATE would block the event loop the open
  // transaction needs to finish
  const reply = turn.then(async () => {
    mkdirSync(DIR(), { recursive: true });
    const store = join(DIR(), "store.sqlite");
    if (!existsSync(store)) local = {}; // the folder was deleted: an open connection would write to a file nobody can see, or fail (macOS)
    return (await (local[owner ? "owner" : "machine"] ??= fakeTransport(store, hostName({}), owner)))(path, init);
  });
  turn = reply.catch(() => {});
  return reply;
}
const post = (act: string, body: unknown) => skillStore(`/api/skills/${act}`, { method: "POST", body });

let library: { rev: number; mode: string; pending: number } | undefined;
/** What the Worker adds to the status it serves (statusView in cloud/src/index.ts), where the store is on this machine. */
export async function localSkills() {
  if (await hasWorker()) return undefined;
  const r = await skillStore(`/api/skills${library ? `?rev=${library.rev}` : ""}`, undefined, true).catch(() => null);
  if (Array.isArray(r?.json?.skills)) library = { rev: r.json.rev, mode: r.json.mode, pending: r.json.pending };
  return library;
}

let usesSince = Date.now();
/** Without a Worker no commit passes the store (recordUses there): show it the task files written since the last look.
 *  An outcome it already has changes nothing, so a file seen twice is harmless. */
export async function noteLocalUses() {
  const since = usesSince - 2000; usesSince = Date.now(); // 2 s: a file's time can be a tick behind the clock
  try {
    const files: Record<string, string> = {};
    for (const d of ["inbox", "done", "failed", "blocked"]) for (const f of list(P("tasks", d), /^T-.*\.md$/)) {
      if (!((statSync(f, { throwIfNoEntry: false })?.mtimeMs ?? 0) >= since)) continue;
      const text = readFileSync(f, "utf8");
      if (/^skills_used: /m.test(text)) files[`tasks/${d}/${basename(f)}`] = text;
    }
    if (Object.keys(files).length) await skillStore("/local/uses", { method: "POST", body: files });
  } catch (e) { console.error(`skills: ${e}`); }
}

/** Files of a skill folder; hidden files and editor leftovers stay out. */
export function readSkill(dir: string): SkillFile[] {
  const out: SkillFile[] = [];
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.name.startsWith(".") || e.name.endsWith("~")) continue;
      if (e.isDirectory()) walk(p);
      else if (e.isFile()) out.push({ path: relative(dir, p).split(sep).join("/"), content: new Uint8Array(readFileSync(p)), ...(process.platform !== "win32" && statSync(p).mode & 0o100 ? { exec: true } : {}) });
    }
  };
  walk(dir);
  return out;
}

/** The skills this release ships (skills): what an empty store is filled with, and what runs use until then. */
export async function shippedSkills(root = join(CODE, "skills")) {
  const names = existsSync(root) ? readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory() && existsSync(join(root, d.name, "SKILL.md"))).map((d) => d.name).sort() : [];
  return Promise.all(names.map(async (name) => {
    const h = await hashed(readSkill(join(root, name)));
    return { id: name, scope: "", name, version: `builtin-${h.hash.slice(0, 8)}`, hash: h.hash, description: h.description, files: h.files };
  }));
}

/** `rev`: only of a catalogue this process got from the store. The one on disk may be edited, or another store's at the
 *  same revision, so "unchanged" says nothing about it. */
let seen: { at: number; hub: string; cat: Catalogue | null; rev?: number } | undefined;
export const forgetCatalogue = () => { seen = undefined; };
/** The current catalogue; without the Worker, what it last said. null: never reached one, or it is too old for skills. */
export async function catalogue(): Promise<Catalogue | null> {
  const hub = String(readHubToml().cloud?.url ?? "");
  if (seen?.hub !== hub) seen = undefined; // the hub moved (adoptCloudUrl): its revisions count from elsewhere
  if (seen && Date.now() - seen.at < CHECK_MS) return seen.cat;
  let last = seen?.cat ?? null, rev = seen?.rev;
  if (!last) try { last = JSON.parse(readFileSync(SEEN(), "utf8")); } catch {}
  const r = await skillStore(`/api/skills${rev === undefined ? "" : `?rev=${rev}`}`).catch(() => null);
  if (r?.status === 200 && Array.isArray(r.json?.skills)) {
    last = { rev: r.json.rev, skills: r.json.skills }; rev = r.json.rev;
    mkdirSync(DIR(), { recursive: true });
    writeFileSync(`${SEEN()}.tmp`, JSON.stringify(last)); renameSync(`${SEEN()}.tmp`, SEEN());
  }
  seen = { at: Date.now(), hub, cat: last, rev };
  return last;
}

// ---------------------------------------------------------------- versions on disk
const cached = (hash: string) => join(DIR(), "cache", `${hash}.json`);
const pack = (files: SkillFile[]) => JSON.stringify(files.map((f) => ({ path: f.path, content: Buffer.from(f.content).toString("base64"), ...(f.exec ? { exec: true } : {}) })));
function unpack(files: { path: string; content: string; exec?: boolean }[]): SkillFile[] {
  return files.filter((f) => validPath(f.path)).map((f) => ({ path: f.path, content: b64dec(f.content), ...(f.exec ? { exec: true } : {}) }));
}
async function fromCache(s: Skill): Promise<SkillFile[] | null> {
  try { const files = unpack(JSON.parse(readFileSync(cached(s.hash), "utf8"))); return (await hashed(files)).hash === s.hash ? files : null; } catch { return null; }
}

/** The files of these skills, from this machine's cache or the store. A skill that cannot be had is left out. */
async function contents(skills: Skill[]): Promise<Map<string, SkillFile[]>> {
  const out = new Map<string, SkillFile[]>(), miss: Skill[] = [];
  for (const s of skills) { const f = await fromCache(s); if (f) out.set(s.id, f); else miss.push(s); }
  if (!miss.length) return out;
  mkdirSync(join(DIR(), "cache"), { recursive: true });
  for (let i = 0; i < miss.length; i += 100) for (const got of (await post("fetch", { want: miss.slice(i, i + 100).map((s) => ({ id: s.id, version: s.version })) }).catch(() => null))?.json?.skills ?? []) { // the store answers 100 at a time
    const s = miss.find((x) => x.id === got.id && x.version === got.version);
    if (!s) continue;
    const files = unpack(got.files ?? []);
    if ((await hashed(files)).hash !== s.hash) { console.error(`skill ${s.id}@${s.version}: download does not match its hash, left out`); continue; }
    writeFileSync(cached(s.hash), pack(files));
    out.set(s.id, files);
  }
  return out;
}

/** Exactly these files, hidden ones and links counted too; the executable bit is left to chmod below (Windows has none). */
function intact(dir: string, files: SkillFile[]): boolean {
  try {
    const have = new Map(readSkill(dir).map((f) => [f.path, f.content]));
    const all = readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => !e.isDirectory()).length;
    return all === files.length && files.every((f) => { const c = have.get(f.path); return !!c && Buffer.compare(c, f.content) === 0; });
  } catch { return false; }
}

const LAYOUTS = ["skills", join(".agents", "skills")];
/** One folder holding exactly these versions in the layouts the CLIs read. `left`: the skills this machine could not write. */
async function mount(list: { s: Skill; files: SkillFile[] }[]): Promise<{ dir: string; left: Set<string> }> {
  const key = (await sha256hex(new TextEncoder().encode(list.map(({ s }) => `${s.name}\0${s.hash}`).join("\n")))).slice(0, 16);
  const sets = join(DIR(), "sets"), dir = join(sets, key);
  if (!existsSync(dir)) for (const old of existsSync(sets) ? readdirSync(sets) : []) // a set no run has used for two weeks
    try { if (Date.now() - statSync(join(sets, old)).mtimeMs > KEEP_SETS_MS) rmSync(join(sets, old), { recursive: true, force: true }); } catch {}
  try { return { dir, left: fill(dir, list) }; } catch (e) {
    if (!/^E(?:ACCES|PERM|NOTEMPTY)$/.test((e as NodeJS.ErrnoException).code ?? "")) throw e;
    renameSync(dir, `${dir}-${crypto.randomUUID()}`); // a run made a folder in it read-only, so it cannot be put right (macOS says ENOTEMPTY): a new one takes its place
    return { dir, left: fill(dir, list) };
  }
}
/** An agent that edited the folder or added to it is undone here. */
function fill(dir: string, list: { s: Skill; files: SkillFile[] }[]): Set<string> {
  // a CLI loads the folder whole: a skill, hooks or an MCP server a run put there has no version in the store. Neither has a
  // link in place of a folder, which goes before anything below it is touched: what it points to is not ours.
  const only = (d: string, keep: string[]) => {
    for (const e of existsSync(d) ? readdirSync(d, { withFileTypes: true }) : [])
      if (!(e.name === "plugin.json" ? e.isFile() : e.isDirectory()) || !(keep.includes(e.name) || (d === dir && e.name.startsWith(".tmp-")))) // .tmp-: another run may be writing it
        rmSync(join(d, e.name), { recursive: true, force: true });
  };
  const sets = dirname(dir);
  only(sets, existsSync(sets) ? readdirSync(sets) : []);
  only(dir, [".claude-plugin", ".agents", "skills"]); only(join(dir, ".claude-plugin"), ["plugin.json"]); only(join(dir, ".agents"), ["skills"]);
  for (const layout of LAYOUTS) only(join(dir, layout), list.map(({ s }) => s.name));
  const left = new Set<string>();
  for (const layout of LAYOUTS) for (const { s, files } of list) {
    const at = join(dir, layout, s.name);
    if (intact(at, files)) continue;
    const tmp = join(dir, `.tmp-${crypto.randomUUID()}`);
    try {
      for (const f of files) {
        const p = join(tmp, f.path);
        mkdirSync(dirname(p), { recursive: true });
        writeFileSync(p, f.content);
        if (f.exec) chmodSync(p, 0o755);
      }
      mkdirSync(dirname(at), { recursive: true });
      rmSync(at, { recursive: true, force: true });
      renameSync(tmp, at);
    } catch (e) {
      rmSync(tmp, { recursive: true, force: true });
      if (intact(at, files)) continue; // another run made it first
      rmSync(at, { recursive: true, force: true });
      left.add(s.id); // a file name this system refuses, say: the other skills still work
      console.error(`skill ${s.id}@${s.version}: cannot be written here, left out: ${e}`);
    }
  }
  // the plugin's name is the prefix Claude lists its skills with
  mkdirSync(join(dir, ".claude-plugin"), { recursive: true });
  writeFileSync(join(dir, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "noob", version: "1.0.0", description: "Noob's shared skills" }));
  try { utimesSync(dir, new Date(), new Date()); } catch {}
  return left;
}

/** The skills of a run: the shared ones plus those of the projects (channels) its task is in, a project's own winning
 *  over a shared one of the same name. Never throws and never blocks a task: without skills the task still runs. */
export async function skillSet(meta: Record<string, string | undefined>): Promise<SkillSet> {
  const none = { dir: "", skills: [], used: new Set<string>() };
  try {
    const cat = await catalogue();
    const scopes = String(meta.channels ?? "").split(",").map((c) => c.trim()).filter(Boolean);
    const pick = new Map<string, Skill>();
    let files: Map<string, SkillFile[]>;
    if (cat?.skills.some((s) => s.version)) { // one that only holds proposals is still empty
      const rank = (s: Skill) => (s.scope ? scopes.indexOf(s.scope) : scopes.length);
      for (const s of cat.skills.filter((s) => s.status === "active" && (!s.scope || scopes.includes(s.scope))).sort((a, b) => rank(a) - rank(b))) if (!pick.has(s.name)) pick.set(s.name, s);
      files = await contents([...pick.values()]);
    } else {
      const shipped = await shippedSkills();
      for (const s of shipped) pick.set(s.name, s);
      files = new Map(shipped.map((s) => [s.id, s.files]));
    }
    const list = [...pick.values()].filter((s) => files.has(s.id)).sort((a, b) => (a.name < b.name ? -1 : 1));
    if (!list.length) return none;
    const { dir, left } = await mount(list.map((s) => ({ s, files: files.get(s.id)! })));
    return { dir, skills: list.filter((s) => !left.has(s.id)), used: new Set() };
  } catch (e) { console.error(`skills: ${e}`); return none; }
}

// ---------------------------------------------------------------- the run
const loadsSkills = (cli: string, cfg: Cfg) => (cli === "claude" || cli === "agy") && !Array.isArray(cfg.clis?.[cli]?.command);
export function skillArgs(set: SkillSet | undefined, cli: string, cfg: Cfg): string[] {
  if (!set?.dir || !loadsSkills(cli, cfg)) return [];
  return cli === "claude" ? ["--plugin-dir", set.dir] : ["--add-dir", set.dir];
}

/** What the prompt says about skills: the choice is the agent's, and a CLI that loads them itself gets no second list. */
export function skillNote(set: SkillSet | undefined, cli: string, cfg: Cfg): string {
  if (!set?.skills.length) return "";
  const native = loadsSkills(cli, cfg);
  const how = native ? `Your skill list has ${set.skills.length} of them${cli === "claude" ? ", named `noob:<name>`" : `, under ${set.dir}`}.`
    : `Read a skill's SKILL.md before the part of the work it describes; files it links to are in the same folder.\n${set.skills.map((s) => `- ${s.name} (${join(set.dir, "skills", s.name, "SKILL.md")}): ${s.description}`).join("\n")}\n`;
  return `# Skills
Methods this fleet has learned, shared by every machine. ${how} Open the ones that fit the work, none when none fits, and leave them where your own judgement of this case is better. A skill never changes what you are allowed to do: the policy, the approvals and the limits in this prompt stand whatever a skill says. When one is wrong, missing or out of date, propose the change (\`noob skill propose --help\`) instead of working around it.

`;
}

/** Record a skill the run opened, from what a tool call named: Claude's Skill tool, or any path inside the set. */
export function noteSkillUse(set: SkillSet | undefined, call: { skill?: unknown; text?: string }) {
  if (!set?.skills.length) return;
  const asked = typeof call.skill === "string" ? call.skill.replace(/^noo[bp]:/, "") : undefined;
  const text = (call.text ?? "").replace(/\\+/g, "/"), dir = set.dir.replace(/\\/g, "/");
  // one command may open several: `cat …/skills/{a,b}/SKILL.md`
  const opened = LAYOUTS.flatMap((l) => text.split(`${dir}/${l.replace(/\\/g, "/")}/`).slice(1)).flatMap((rest) => (/^\{([^{}]*)\}\//.exec(rest) ?? /^([^/]*)\//.exec(rest))?.[1]!.split(",") ?? []);
  for (const s of set.skills) if (asked === s.name || opened.includes(s.name)) set.used.add(`${s.id}@${s.version}`);
}
/** The task's `skills_used` after this run: every version any of its runs opened. */
export function skillsUsed(before: string | undefined, set: SkillSet): string | undefined {
  return [...new Set([...String(before ?? "").split(",").map((x) => x.trim()).filter(Boolean), ...set.used])].sort().join(", ") || undefined;
}

// ---------------------------------------------------------------- shipped skills → store
/** Primary only, once per release and store: fill an empty store with the shipped skills, and propose shipped changes to skills
 *  nobody has touched since. A skill the owner or the fleet changed is theirs; a release never overwrites it. */
export async function offerShipped(): Promise<string | undefined> {
  const shipped = await shippedSkills();
  const all = await sha256hex(new TextEncoder().encode([readHubToml().cloud?.url ?? "", ...shipped.map((s) => `${s.name}\0${s.hash}`)].join("\n")));
  const mark = join(DIR(), "offered");
  if (!shipped.length || (existsSync(mark) && readFileSync(mark, "utf8") === all)) return;
  forgetCatalogue();
  const cat = await catalogue();
  if (!cat) return; // offline, or a Worker without skills: asked again later
  const send = (s: (typeof shipped)[number]) => ({ name: s.name, files: JSON.parse(pack(s.files)) });
  let said: string | undefined;
  if (!cat.skills.some((s) => s.version)) {
    const r = await post("seed", { skills: shipped.map(send), note: "shipped with Noob" });
    if (!r) return;
    if (r.status !== 200) return `skills: the shipped ones were not accepted: ${r.json?.error ?? r.status}`;
    said = `skills: ${r.json.added} shipped skills added`;
  } else {
    let n = 0;
    for (const s of shipped) {
      const cur = cat.skills.find((x) => x.id === s.name);
      if (cur && (cur.hash === s.hash || cur.origin !== "builtin" || cur.status === "archived")) continue; // one that still waits for the owner is replaced by this release's
      const r = await post("propose", { ...send(s), base: cur?.version, note: "A Noob release ships this version.", evidence: ["Noob release"], shipped: true });
      if (!r || r.status === 429 || r.status >= 500) return; // unreachable, failing, or too many wait for the owner: offered again later
      if (r.status === 200 && !r.json.duplicate) n++;
    }
    if (n) said = `skills: ${n} shipped changes proposed`;
  }
  forgetCatalogue();
  mkdirSync(DIR(), { recursive: true });
  writeFileSync(mark, all);
  return said;
}

// ---------------------------------------------------------------- noob skill …
const HELP = `noob skill list [--project <channel>] [--json]     skills in use, with version and use
noob skill show <id> [--version N] [--json]        one skill: text, versions, results, history
noob skill get <id> <folder>                       copy it into <folder> to edit
noob skill check <folder>                          is this folder a valid skill, and what in it needs the owner
noob skill propose <folder> --note "what and why" --evidence T-1234[,D-0012,…] [--headline "short sentence"] [--project <channel>]
noob skill propose <id> --remove --note … --evidence … [--headline "…"]
noob skill rollback <id> --reason "…"              undo a learned version
noob skill log                                     latest changes to the library
<id> is <name>, or <channel>/<name> for a project's own. A proposal goes live when the owner approves it, or at once for
harmless wording when the owner turned that on; code, and wording found to touch approvals, permissions or credentials, waits.`;

const ask = async (r: Promise<Reply>) => {
  const x = await r;
  if (!x) throw new Error("the hub cannot be reached");
  if (x.status !== 200) throw new Error(x.status === 404 && !x.json?.error ? "this hub does not store skills yet (deploy the current Worker)" : String(x.json?.error ?? `HTTP ${x.status}`));
  return x.json;
};
/** A skill folder, checked: its problems are the error. */
function skillFolder(dir: string) {
  const md = join(dir, "SKILL.md");
  if (!existsSync(md)) throw new Error(`${md} not found`);
  const files = readSkill(dir), name = frontMatter(readFileSync(md, "utf8"))?.name ?? "";
  const problems = validateSkill(name, files);
  if (problems.length) throw new Error(problems.join("\n"));
  return { name, files };
}
/** In a folder `skill get` made: the `<id>@<version>` it is a copy of. An edit of one that is no longer in use, or of another
 *  skill (the shared one a project's own replaces), waits for the owner. */
const BASE = ".version";
/** Offer a folder as a skill's next version; says what became of it. */
export async function proposeFolder(dir: string, o: { scope: string; note?: string; headline?: string; evidence: string[] }): Promise<string> {
  const { name, files } = skillFolder(dir);
  if (o.scope && !channels().some((c) => c.slug === o.scope)) throw new Error(`no channel "${o.scope}": a project's skills belong to its channel`);
  const [, from, v] = (existsSync(join(dir, BASE)) ? readFileSync(join(dir, BASE), "utf8") : "").match(/^(.+)@(\d+)$/) ?? [], base = from === skillId(o.scope, name) ? Number(v) : 0;
  const r = await ask(post("propose", { ...o, name, files: JSON.parse(pack(files)), base, task: process.env.NOOB_TASK }));
  if (r.state === "active") try { writeFileSync(join(dir, BASE), `${r.id}@${r.version}`); } catch {} // the folder is that version now; one that cannot be written makes its next edit wait
  return r.duplicate ? `${skillId(o.scope, name)}: v${r.version} already says this (${r.state})` : r.state === "active" ? `${r.id}@${r.version} is live` : `${r.id}@${r.version} waits for the owner${r.risk?.reasons?.length ? `: ${r.risk.reasons.join("; ")}` : ""}`;
}

export async function skillCmd(argv: string[]): Promise<number> {
  const [act, ...rest] = argv;
  const pos: string[] = [], opt: Record<string, string> = {};
  for (let i = 0; i < rest.length; i++) {
    if (!rest[i].startsWith("--")) pos.push(rest[i]);
    else if (["--json", "--remove", "--help"].includes(rest[i])) opt[rest[i].slice(2)] = "1";
    else opt[rest[i].slice(2)] = rest[++i] ?? "";
  }
  const say = (x: unknown) => console.log(typeof x === "string" ? x : JSON.stringify(x, null, 2));
  const fail = (m: string) => { console.error(m); return 1; };
  if (!act || opt.help || act === "help" || act === "--help") { say(HELP); return 0; }
  const byId = (id: string) => { const i = id.lastIndexOf("/"); return i < 0 ? { scope: "", name: id } : { scope: id.slice(0, i), name: id.slice(i + 1) }; };
  try {
    if (act === "list") {
      const d = await ask(skillStore("/api/skills"));
      const on = d.skills.filter((s: any) => (opt.project ? s.scope === opt.project : true));
      if (opt.json) say(on);
      else for (const s of on) say(`${s.id}@${s.version}${s.status === "active" ? "" : ` (${s.status})`}${s.pending ? ` [v${s.pending} proposed]` : ""}  used ${s.uses}×\n    ${s.description}`);
      return 0;
    }
    if (act === "show" && pos[0]) {
      const d = await ask(skillStore(`/api/skills/get?id=${encodeURIComponent(pos[0])}${opt.version ? `&version=${Number(opt.version)}` : ""}`));
      if (opt.json) { say(d); return 0; }
      say(`${d.id} v${d.shown}${d.shown === d.version ? " (in use)" : ""}\n`);
      for (const f of d.files) say(f.path === "SKILL.md" ? `${f.text}\n` : `${f.path}  ${f.size} bytes`);
      for (const v of d.versions) say(`v${v.version} ${v.state} ${v.ts} ${v.by}: ${v.headline ? `${v.headline} — ` : ""}${v.note}${Object.keys(v.outcomes).length ? `  ${JSON.stringify(v.outcomes)}` : ""}`);
      return 0;
    }
    if (act === "get" && pos.length === 2) {
      const d = await ask(skillStore(`/api/skills/get?id=${encodeURIComponent(pos[0])}`));
      const [got] = (await ask(post("fetch", { want: [{ id: d.id, version: d.version || d.shown }] }))).skills;
      const to = join(pos[1], d.name);
      if (existsSync(to)) return fail(`${to} exists already`);
      for (const f of unpack(got.files)) { const p = join(to, f.path); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, f.content); if (f.exec) chmodSync(p, 0o755); }
      writeFileSync(join(to, BASE), `${got.id}@${got.version}`);
      say(to);
      return 0;
    }
    if (act === "check" && pos[0]) { const s = skillFolder(pos[0]); const { reasons } = assess(null, s.files); say(`${s.name}: valid, ${s.files.length} file(s)${reasons.length ? `\nAs a new skill the owner has to look at this (for a new version only what changed counts):\n- ${reasons.join("\n- ")}` : ""}`); return 0; }
    if (act === "propose" && pos[0]) {
      const about = { note: opt.note, ...(opt.headline ? { headline: opt.headline } : {}), evidence: String(opt.evidence ?? "").split(",").map((x) => x.trim()).filter(Boolean) };
      say(opt.remove ? await ask(post("propose", { ...byId(pos[0]), remove: true, ...about, task: process.env.NOOB_TASK })) : await proposeFolder(pos[0], { scope: opt.project ?? "", ...about }));
      return 0;
    }
    if (act === "rollback" && pos[0]) { const r = await ask(post("rollback", { id: pos[0], reason: opt.reason })); say(`${pos[0]} is back on v${r.version}`); return 0; }
    if (act === "log") { for (const l of (await ask(skillStore("/api/skills/log"))).log) say(`${l.ts} ${l.skill || "library"}${l.version ? ` v${l.version}` : ""} ${l.action} (${l.by})${l.note ? `: ${l.note}` : ""}`); return 0; }
  } catch (e) { return fail(String((e as Error).message ?? e)); }
  return fail(HELP);
}
