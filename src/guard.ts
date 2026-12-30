// The owner's rules, out of reach of the runs they bind. policies/, config.toml and settings.json sync like any other
// file, so a run (or a skill it follows) could widen its own permissions by editing one. Before anything is synced, a
// change made while an agent worked here is undone and kept aside, unless the owner approved it: through an answered
// card that names the file, or by asking for the work when it only touches automations. Either way they are told what
// changed, except for work they asked for. Outside a run the file is the owner's to edit.
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { type Cfg, L, P, _commitPush, hostName, journal, list, loadConfig, locked, now, readDoc } from "./core";
import { notify } from "./notify";
import { redact } from "./sessions";
import { syncBaseDir } from "./sync";

/** The rules as the owner last left them on this machine. Beside the sync state: a command tried on another HUB_DATA must
 *  not take that folder's rules for the ones this machine goes by. */
const SEEN = () => join(dirname(syncBaseDir()), "rules-seen"), HELD = () => join(dirname(syncBaseDir()), "held");
const read = (p: string) => { try { return readFileSync(p, "utf8"); } catch { return null; } };
const policies = (dir: string) => (existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".md")).map((f) => `policies/${f}`) : []);
const files = () => [...new Set(["config.toml", "config.local.toml", "settings.json", ...policies(P("policies")), ...policies(join(SEEN(), "policies"))])];

function put(path: string, text: string | null) {
  if (text === null) return rmSync(path, { force: true });
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text, { mode: 0o600 }); // config.local.toml may hold tokens
}

const parse = (rel: string, text: string | null) => (rel.endsWith(".toml") ? Bun.TOML.parse(text ?? "") : rel.endsWith(".json") ? JSON.parse(text || "{}") : {}) as Cfg;
const parses = (rel: string, text: string | null) => { try { parse(rel, text); return true; } catch { return false; } };
/** This machine's name by the rules as last accepted, for when the current ones cannot be read. */
const lastHost = () => { try { return hostName(parse("config.local.toml", read(join(SEEN(), "config.local.toml")))); } catch { return hostName({}); } };

/** config.local.toml is this machine's own and mostly paths and limits, which a run (or the medic) may repair. The rules
 *  in it win over the shared ones, so those are held like the others: also `[clis]`, where a command of its own runs an
 *  agent without the hard gates, automations, which can start unasked, who Slack and Discord may be used with, whether the
 *  owner's own conversations may be read, and the machine's name, which says whose runs these are. */
function same(rel: string, a: string | null, b: string | null): boolean {
  if (a === b || rel !== "config.local.toml") return a === b;
  try {
    const rules = (t: string | null) => { const c = parse(rel, t); return JSON.stringify([c.autonomy, c.gates, c.judge, c.clis, c.routine, c.slack, c.discord, c.learn?.history, c.learn?.antigravity, c.host?.name]); };
    return rules(a) === rules(b);
  } catch { return false; }
}

type Meta = Record<string, string | undefined>;
/** Apart from its automations, both versions of the file say the same. */
function onlyRoutines(rel: string, before: string | null, after: string | null): boolean {
  if (rel.startsWith("policies/") || after === null) return false;
  try {
    const rest = (t: string | null) => { const { routine, routines, ...x } = parse(rel, t); return JSON.stringify(x); };
    return rest(before) === rest(after);
  } catch { return false; }
}
/** The answered card that lets this run act names the file, by itself or by its full path: a yes to a merge is no yes to
 *  other rules, and `.cargo/config.toml` on that card is another file. */
function named(m: Meta, rel: string): boolean {
  const name = new RegExp(`(?<![\\w./-])(?:policies/)?${basename(rel).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?!\\.?[\\w-])`);
  // what is only drawn on the card (its `blocks:` line) names nothing: the owner's yes is to the words
  return !!m.gate_override && ["closed", "open"].some((d) => {
    const card = read(P("decisions", d, `${m.gate_override}.md`)) ?? "";
    // The machine applies proposal picks itself. Even a file mentioned in the offer grants its author nothing.
    return !/^proposals: /m.test(card) && name.test(card.replace(/^blocks: .*$/gm, "").replaceAll(P(rel), rel).replaceAll(P(rel).replace(homedir(), "~"), rel));
  });
}
/** By its source, not `origin`: the Slack watch and what follows from it carry the owner's origin, but others wrote the text. */
const asked = (m: Meta, rel: string, before: string | null, after: string | null) => /^owner/.test(m.source ?? "") && onlyRoutines(rel, before, after);

/** The lines of `a` that `b` has fewer of: `readonly = true` may well stand under another automation already. */
const beyond = (a: string[], b: string[]) => { const left = [...b]; return a.filter((l) => { const i = left.indexOf(l); if (i >= 0) left.splice(i, 1); return i < 0 && l.trim(); }); };
/** The changed lines, few enough for a message. */
function changes(before: string | null, after: string | null): string {
  const a = (before ?? "").split("\n"), b = (after ?? "").split("\n");
  const lines = [...beyond(a, b).map((l) => `- ${l}`), ...beyond(b, a).map((l) => `+ ${l}`)];
  return redact(lines.slice(0, 12).map((l) => l.slice(0, 200)).join("\n") + (lines.length > 12 ? `\n… ${lines.length - 12} more` : ""));
}

export type Held = { file: string; kept: string; tasks: string[]; diff: string };
/** A change that stands because of an answered card. */
export type Opened = { file: string; card: string; task: string; diff: string };
/** Undo unapproved changes to the rules. `task`: set in a process an agent started, which may run beside the daemon.
 *  `opened` collects what a card let stand: the run wrote that card, so the owner should hear what came of it. */
export function holdUnapproved(host: string, task = process.env.NOOB_TASK, opened: Opened[] = []): Held[] {
  const held: Held[] = [], first = !existsSync(SEEN()), here = [host, lastHost()]; // a run may have renamed the machine as well
  let runs: Meta[] | undefined;
  for (const rel of files()) {
    const seen = read(join(SEEN(), rel)), local = read(P(rel));
    if (local === seen) continue;
    // a run's own shell may not be allowed to write here (Codex): its command goes on, and the daemon judges the change again
    const accept = () => { try { put(join(SEEN(), rel), local); return true; } catch (e) { if (task) return false; throw e; } };
    if (first || same(rel, seen, local) || (existsSync(syncBaseDir()) && local === read(join(syncBaseDir(), rel)))) { accept(); continue; } // it came from the Hub
    runs ??= list(P("tasks", "active"), /^T-.*\.md$/).map((p) => readDoc(p).meta).filter((m) => here.includes(m.claimed_by!) || m.id === task);
    const ok = parses(rel, local);
    if (!runs.length && !task) { if (ok) accept(); continue; } // the owner's own typo is theirs to fix, but never what a file goes back to
    const by = ok ? runs.find((m) => named(m, rel)) : undefined, diff = changes(seen, local);
    if (by || (ok && runs.some((m) => asked(m, rel, seen, local)))) {
      if (accept() && by) opened.push({ file: rel, card: by.gate_override!, task: by.id!, diff });
      continue;
    }
    const kept = join(HELD(), `${now().replace(/[:T]/g, "-").replace("Z", "")}-${basename(rel)}`);
    put(kept, local ?? "");
    put(P(rel), seen);
    held.push({ file: rel, kept, tasks: runs.length ? runs.map((m) => m.id!) : [task!], diff });
  }
  return held;
}

/** Undo what an agent changed in the owner's rules without approval, and tell the owner; also what a card let stand. One
 *  message per changed file, none while nothing changes. */
export function guardRules() {
  let host: string;
  try { host = hostName(loadConfig()); } catch { host = lastHost(); } // a run may have left a file that cannot be read: undo first
  const opened: Opened[] = [], held = holdUnapproved(host, undefined, opened);
  if (!held.length && !opened.length) return;
  const cfg = loadConfig(), what = (diff: string) => diff || L("(only blank lines, or the same lines in another place)", "（只有空行，或同样的行换了位置）");
  for (const h of held) {
    journal(host, `🛡️ ${h.tasks.join(", ")}: unapproved change to ${h.file} undone, kept in ${h.kept}`);
    void notify(L(`${h.file} was changed while ${h.tasks.join(", ")} ran, without your approval. It is back as it was; the change is kept in ${h.kept} on ${host}:\n${what(h.diff)}`,
      `${h.tasks.join("、")} 运行期间改动了 ${h.file}，没有经过你批准。文件已恢复原样，改动保存在 ${host} 的 ${h.kept}：\n${what(h.diff)}`), cfg, { kind: "notice", ref: h.tasks[0] });
  }
  for (const o of opened) {
    journal(host, `🛡️ ${o.task}: change to ${o.file} stands under ${o.card}`);
    void notify(L(`${o.file} was changed while ${o.task} ran, under your answer to ${o.card}. If that is not what you answered, change it back:\n${what(o.diff)}`,
      `${o.task} 运行期间改动了 ${o.file}，依据是你对 ${o.card} 的回答。如果这不是你的意思，请改回去：\n${what(o.diff)}`), cfg, { kind: "notice", ref: o.task });
  }
}

/** The daemon just wrote this file for the owner (settings, an address): that is the new rule. */
export const acceptRule = (rel: string) => {
  // with no record yet, the next look accepts everything; one file alone would make the others look like a run's additions
  if (existsSync(SEEN())) put(join(SEEN(), rel), read(P(rel)));
};

/** The same for a file an update just put here. One with a record is no new file: a run deleted the owner's, which stays the rule. */
export const acceptNew = (rel: string) => { if (!existsSync(join(SEEN(), rel))) acceptRule(rel); };

/** `noob edit`: the owner changes a rule by hand, also while runs go on. `edit` works on a copy, so the change lands whole and
 *  accepted, and a file nothing could read never goes live. Says what came of it; a copy that was not taken over is kept. */
export async function editRule(rel: string, edit: (copy: string) => Promise<unknown>): Promise<{ ok: boolean; said: string }> {
  if (!/^(?:config(?:\.local)?\.toml|settings\.json|policies\/[\w-][\w.-]*\.md)$/.test(rel)) return { ok: false, said: L("only config.toml, config.local.toml, settings.json and policies/<name>.md", "只能改 config.toml、config.local.toml、settings.json 和 policies/<名字>.md") };
  const before = read(P(rel)), copy = join(tmpdir(), `noob-${crypto.randomUUID()}-${basename(rel)}`);
  put(copy, before ?? "");
  await edit(copy);
  const text = read(copy) ?? "", kept = L(`Not saved; your text is in ${copy}`, `没有保存，你改的内容在 ${copy}`);
  if (text === (before ?? "")) { rmSync(copy, { force: true }); return { ok: true, said: L("Nothing changed", "没有改动") }; }
  try { parse(rel, text); } catch (e) { return { ok: false, said: `${(e as Error).message}\n${kept}` }; }
  const saved = await locked(async () => {
    if (read(P(rel)) !== before) return false; // from the app or another machine, meanwhile
    put(P(rel), text); acceptRule(rel);
    await _commitPush(`owner edited ${rel}`);
    return true;
  });
  if (!saved) return { ok: false, said: L(`${rel} changed meanwhile. `, `${rel} 这期间被改过。`) + kept };
  rmSync(copy, { force: true });
  return { ok: true, said: L(`Saved: ${rel}`, `已保存：${rel}`) };
}
