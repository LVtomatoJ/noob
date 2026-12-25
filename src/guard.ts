// The owner's rules, out of reach of the runs they bind. policies/, config.toml and settings.json sync like any other
// file, so a run (or a skill it follows) could widen its own permissions by editing one. Before anything is synced, a
// change made while an agent worked here is undone and kept aside, unless the owner approved it: through an answered
// card, or by asking for the work when it only touches automations. Outside a run the file is the owner's to edit.
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { HOME_DIR, P, list, now, readDoc } from "./core";
import { redact } from "./sessions";
import { syncBaseDir } from "./sync";

/** The rules as the owner last left them on this machine. */
const SEEN = () => join(HOME_DIR, "rules-seen"), HELD = () => join(HOME_DIR, "held");
const read = (p: string) => { try { return readFileSync(p, "utf8"); } catch { return null; } };
const policies = (dir: string) => (existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".md")).map((f) => `policies/${f}`) : []);
const files = () => [...new Set(["config.toml", "config.local.toml", "settings.json", ...policies(P("policies")), ...policies(join(SEEN(), "policies"))])];

function put(path: string, text: string | null) {
  if (text === null) return rmSync(path, { force: true });
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text, { mode: 0o600 }); // config.local.toml may hold tokens
}

/** config.local.toml is this machine's own and mostly paths and limits, which a run (or the medic) may repair. The rules
 *  in it win over the shared ones, so those are held like the others. */
function same(rel: string, a: string | null, b: string | null): boolean {
  if (a === b || rel !== "config.local.toml") return a === b;
  try {
    const rules = (t: string | null) => { const c = Bun.TOML.parse(t ?? "") as Record<string, unknown>; return JSON.stringify([c.autonomy, c.gates, c.judge]); };
    return rules(a) === rules(b);
  } catch { return false; }
}

type Meta = Record<string, string | undefined>;
/** Apart from its automations, both versions of the file say the same. */
function onlyRoutines(rel: string, before: string | null, after: string | null): boolean {
  if (rel.startsWith("policies/") || after === null) return false;
  try {
    const rest = (t: string | null) => {
      const { routine, routines, ...x } = (rel.endsWith(".toml") ? Bun.TOML.parse(t ?? "") : JSON.parse(t || "{}")) as Record<string, unknown>;
      return JSON.stringify(x);
    };
    return rest(before) === rest(after);
  } catch { return false; }
}
/** The answered card that lets this run act names the file: a yes to a merge is no yes to other rules. */
const named = (m: Meta, rel: string) => !!m.gate_override && ["closed", "open"].some((d) => read(P("decisions", d, `${m.gate_override}.md`))?.includes(basename(rel)));
const approved = (m: Meta, rel: string, before: string | null, after: string | null) =>
  named(m, rel) || ((m.origin === "owner" || /^owner/.test(m.source ?? "")) && onlyRoutines(rel, before, after));

export type Held = { file: string; kept: string; tasks: string[]; diff: string };
/** Undo unapproved changes to the rules. `task`: set in a process an agent started, which may run beside the daemon. */
export function holdUnapproved(host: string, task = process.env.NOOB_TASK): Held[] {
  const held: Held[] = [], first = !existsSync(SEEN());
  let runs: Meta[] | undefined;
  for (const rel of files()) {
    const seen = read(join(SEEN(), rel)), local = read(P(rel));
    if (local === seen) continue;
    const accept = () => put(join(SEEN(), rel), local);
    if (first || same(rel, seen, local) || (existsSync(syncBaseDir()) && local === read(join(syncBaseDir(), rel)))) { accept(); continue; } // it came from the Hub
    runs ??= list(P("tasks", "active"), /^T-.*\.md$/).map((p) => readDoc(p).meta).filter((m) => m.claimed_by === host || m.id === task);
    if ((!runs.length && !task) || runs.some((m) => approved(m, rel, seen, local))) { accept(); continue; }
    const kept = join(HELD(), `${now().replace(/[:T]/g, "-").replace("Z", "")}-${basename(rel)}`);
    put(kept, local ?? "");
    put(P(rel), seen);
    const a = (seen ?? "").split("\n"), b = (local ?? "").split("\n");
    const lines = [...a.filter((l) => l.trim() && !b.includes(l)).map((l) => `- ${l}`), ...b.filter((l) => l.trim() && !a.includes(l)).map((l) => `+ ${l}`)];
    held.push({ file: rel, kept, tasks: runs.length ? runs.map((m) => m.id!) : [task!], diff: redact(lines.slice(0, 12).map((l) => l.slice(0, 200)).join("\n") + (lines.length > 12 ? `\n… ${lines.length - 12} more` : "")) });
  }
  return held;
}

/** The daemon just wrote this file for the owner (settings, an address): that is the new rule. */
export const acceptRule = (rel: string) => put(join(SEEN(), rel), read(P(rel)));
