// Ideas on the primary: answers what the owner says in a talk, keeps its cards, lays out a plan and hands it over (docs/ideas.md).
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Block, readBlock } from "../app/blocks";
import { type Busy, type Card, CARDS_MAX, type HostOp, type Idea, type IdeaHead, LINE_MAX, type Line, type OwnerOp, type Picked, type Plan, readOps, unanswered } from "../app/ideas";
import { fastModels, findModel, isAgentCli, modelId, parseModelId, resolveSelection } from "../app/models";
import { type Account, accountEnv, accounts, claudeAuthArgs, claudeSettingsPath, classify, credStamp, onAccounts, reportFailure, usable, userSettingsEnv } from "./accounts";
import { agyError, agyResult, agySettingsJson, agyUserMessage } from "./agy-output";
import { chatChoices, type chatRecords } from "./brain";
import { type Codex, type LiveCall, TOO_OLD, canCall, openCodex } from "./codex-live";
import { type AgentCli, type Cfg, HOME_DIR, L, allowedClis, isEnglish, loadConfig, promptStdin, unshim, which } from "./core";
import { type Copy, type Project, ideaCode, isCopy, stopGroup } from "./idea-code";
import { BLIND, BRIEF, CALL_READ, NOTES, NOTES_SHAPE, PICTURE, PLAN, PLAN_SHAPE, READ, aside, before, brought, kept, onScreen, planAsk, voice, where } from "./idea-prompts";
import { writeFileDurable } from "./integrity";
import { type RouterTarget, accountModel, executionTarget, nativeEffort, resolveRouterChain } from "./model-routing";
import { sharedSecrets } from "./secrets";
import { lineWriter } from "./steer";

/** Where the talks are kept: the Worker (src/cloud.ts) or, without one, this machine (src/idea-store.ts). */
export type IdeaHub = {
  list(): Promise<IdeaHead[]>;
  get(id: string): Promise<Idea | null>;
  /** Tried again until it arrives or the talk is gone; false when it is given up. */
  put(id: string, ops: HostOp[]): Promise<boolean>;
  /** Passing ones, once and without an answer. */
  pass(id: string, ops: HostOp[]): void;
};
export type IdeaEngine = {
  /** What the owner did. Never waits for the work it starts. */
  take(id: string, ops: OwnerOp[]): void;
  /** After a start: a question that was left without an answer is answered now, if it is not old. */
  resume(): Promise<void>;
  /** For `status.ideas`; null when no CLI here can answer. `model`: who does when the owner picks nobody. Cheap: called with every status. */
  state(): { call: boolean; model?: string } | null;
  close(): void;
};
/** `busy`: an answer or a call is going on, for which a restart waits. */
type Engine = IdeaEngine & { busy(): boolean; /** Before this machine ends: a call that still goes on is ended, and its last words are sent. */ leave(): Promise<void> };

// ---------------------------------------------------------------- the cards

type Item = { label?: string; value?: string; before?: string; icon?: string; state?: string; sub?: string[] };
/** A card as the note-taker writes it: one flat shape for every kind, because Codex wants each field of a shape filled in. */
export type Flat = { type: string; title?: string; unit?: string; from?: string; to?: string; pick?: string; items?: Item[]; nodes?: { label: string; note?: string; place: string }[]; links?: { from: string; to: string; label?: string }[] };
type Board = { cards: Card[]; now: number; title: string };
export type Lines = (label: string, range: string) => Block | null;

const list = <T>(v: T[] | undefined): T[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === "object") : []);
const text = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");
/** "1,200" and "1200" are figures, "70%" and "15 min" stay as they are. */
const figure = (v: unknown): number | string => { const s = text(v).trim(), n = s.replace(/(?<=\d),(?=\d{3})/g, ""); return /^-?\d+(\.\d+)?$/.test(n) ? Number(n) : s; };

/** One of the note-taker's cards as a block, or null. What it may not draw or got wrong is left out where the rest still stands. */
export function toBlock(c: Flat, lines: Lines): Block | null {
  const items = list(c.items), { type, title, unit } = c;
  switch (type) {
    case "ideas": return readBlock({ type, title, items: items.slice(0, 6).map((i) => ({ label: i.label, points: (Array.isArray(i.sub) ? i.sub : []).filter((s) => typeof s === "string" && s.trim()).slice(0, 6) })) });
    case "arch": {
      const places = items.slice(0, 5).map((i) => ({ label: i.label, icon: i.icon })), known = new Set(places.map((p) => p.label?.trim()));
      const parts = list(c.nodes).filter((n, k, all) => known.has(n.place?.trim()) && all.findIndex((x) => x.label === n.label) === k).slice(0, 16), names = new Set(parts.map((p) => p.label.trim()));
      return readBlock({ type, title, places, parts, links: list(c.links).filter((l) => names.has(l.from?.trim()) && names.has(l.to?.trim()) && l.from.trim() !== l.to.trim()).slice(0, 20) });
    }
    case "flow": return readBlock({ type, title, items: items.slice(0, 6).map((i) => ({ label: i.label, icon: i.icon, value: text(i.value) })) });
    case "code": { const b = lines(text(items[0]?.label), text(items[0]?.value)); return b && readBlock({ ...b, title }); }
    case "compare": return readBlock({ type, title, from: c.from, to: c.to, pick: c.pick, rows: items.map((i) => {
      const from = figure(i.before), to = figure(i.value);
      return typeof from === "number" && typeof to === "number" ? { label: i.label, from, to, unit } : { label: i.label, from: text(i.before), to: text(i.value) };
    }) });
    case "stats": return readBlock({ type, title, items: items.slice(0, 4).map((i) => { const value = figure(i.value); return { label: i.label, value, ...(typeof value === "number" ? { unit } : {}) }; }) });
    case "bars": return readBlock({ type, title, unit, items: items.map((i) => ({ label: i.label, value: figure(i.value) })) });
    case "trend": return readBlock({ type, title, unit, points: items.map((i) => ({ label: i.label, value: figure(i.value) })) });
    case "checks": return readBlock({ type, title, items: items.filter((i) => i.state).map((i) => ({ label: i.label, state: i.state })) });
    case "timeline": return readBlock({ type, title, items: items.map((i) => ({ time: text(i.value), text: i.label })) });
    default: return null;
  }
}
/** The same card as the note-taker reads it back. */
export function toFlat(b: Block): Flat {
  const c: Flat = { type: b.type, ...("title" in b && b.title ? { title: b.title } : {}) }, say = (v: unknown, unit = "") => `${v}${unit && /^\w/.test(unit) ? ` ${unit}` : unit}`;
  switch (b.type) {
    case "ideas": return { ...c, items: b.items.map((i) => ({ label: i.label, sub: i.points })) };
    case "arch": return { ...c, items: b.places, nodes: b.parts, links: b.links };
    case "flow": return { ...c, items: b.items };
    case "code": return { ...c, items: [{ label: b.file, value: `${b.at}-${b.at + b.lines.length - 1}` }] };
    case "compare": return { ...c, from: b.from, to: b.to, ...(b.pick ? { pick: b.pick } : {}), items: b.rows.map((r) => ({ label: r.label, before: say(r.from, r.unit), value: say(r.to, r.unit) })) };
    case "stats": return { ...c, items: b.items.map((i) => ({ label: i.label, value: say(i.value, i.unit) })) };
    case "bars": return { ...c, unit: b.unit, items: b.items.map((i) => ({ label: i.label, value: String(i.value) })) };
    case "trend": return { ...c, unit: b.unit, items: b.points.map((i) => ({ label: i.label, value: String(i.value) })) };
    case "checks": return { ...c, items: b.items };
    case "timeline": return { ...c, items: b.items.map((i) => ({ label: i.text, value: i.time })) };
    default: return c;
  }
}
export type Note = { name?: string; now?: number; cards?: (Flat & { at?: number })[] };
/** The note-taker writes only what changed: a whole map again takes it ten seconds more. What did is there for `turn`, the
 *  owner's line it was drawn for. The ideas stay in front, and the oldest of the others go when there are too many. */
export function merge(was: Board, b: Note, lines: Lines, turn?: string): Board {
  const cards = [...was.cards];
  let now: Card | undefined = cards[was.now], last: Card | undefined;
  for (const c of list(b.cards)) {
    const drawn = toBlock(c, lines), at = c.at ?? -1, card: Card | null = drawn && { ...drawn, ...(turn ? { turn } : {}) };
    if (!card) { console.error(`ideas: a card of kind ${text(c.type).slice(0, 20)} could not be drawn`); continue; }
    if (cards[at] && JSON.stringify({ ...cards[at], turn }) === JSON.stringify({ ...card, turn })) continue;
    if (cards[at]?.type === card.type) { if (now === cards[at]) now = card; cards[at] = card; } else { cards.push(card); last = card; }
  }
  now = cards[b.now ?? -1] ?? last ?? now;
  cards.sort((x, y) => Number(y.type === "ideas") - Number(x.type === "ideas"));
  while (cards.length > CARDS_MAX) cards.splice(Math.max(0, cards.findIndex((c) => c.type !== "ideas")), 1);
  return { now: Math.max(0, cards.indexOf(now!)), title: text(b.name).trim().slice(0, 60) || was.title, cards };
}

const str = { type: "string" }, obj = (properties: Record<string, unknown>) => ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });
const one = (...of: string[]) => ({ type: "string", enum: of }), many = (items: object) => ({ type: "array", items });
const BOARD = obj({ name: str, now: { type: "integer" }, cards: many(obj({ at: { type: "integer" }, type: one("ideas", "arch", "flow", "code", "compare", "stats", "bars", "trend", "checks", "timeline"), title: str, unit: str, from: str, to: str, pick: one("", "from", "to"),
  items: many(obj({ label: str, value: str, before: str, icon: str, state: one("", "passed", "failed", "skipped"), sub: many(str) })), nodes: many(obj({ label: str, note: str, place: str })), links: many(obj({ from: str, to: str, label: str })) })) });
const PLANNED = obj({ title: str, detail: str, steps: many(str), repo: str, go: { type: "boolean" } });

/** The part for the owner and the part for the cards. */
export function split(answer: string): { words: string; picture: string } {
  const m = PICTURE.exec(answer), words = m ? answer.slice(0, m.index) : answer;
  return { words: words.replace(/^\s*说[：:]\s*/, "").replace(/```[\s\S]*?(```|$)/g, "").trim(), picture: m ? answer.slice(m.index + m[0].length).trim() : "" };
}
const NEED = /^[ \t`*-]*NEED[ \t:：]+(.*)$/gm;
/** The projects an answer asks for, two at most. */
export const needs = (answer: string): string[] => [...new Set([...answer.matchAll(NEED)].flatMap((m) => m[1]!.match(/[\w.-]+(?:\/[\w.-]+)?/g) ?? []))].slice(0, 2);
/** Whether the owner's own words name this project: "owner/name", also in an address, or its name as a word of its own. What a
 *  file or a page says must not decide what is fetched next. A name of one or two letters is in any text, so it takes both parts.
 *  shortcut: the bare name fits a project of that name of any owner; ask for both parts if that is ever abused. */
export function named(words: string, project: string): boolean {
  const name = project.split("/")[1] ?? "", has = (before: string, s: string) => new RegExp(`(?<![\\w.${before}-])${s}(?:\\.git)?(?![\\w-]|\\.\\w)`, "i").test(words);
  return !!name && (has("", project.replaceAll(".", "\\.")) || (name.replace(/[-_.]/g, "").length > 2 && has("/", name.split(/[-_.]+/).filter(Boolean).join("[-_. ]?"))));
}
const LOOKED = /^[ \t`*-]*LOOK[ \t:：`*]*(?=[[{])[\s\S]*/m;
/** What an answer asks the records for, eight at most. */
export function looks(answer: string): { tool: string; args: any }[] {
  const asked = LOOKED.exec(answer)?.[0];
  if (!asked) return [];
  const json = asked.slice(asked.search(/[[{]/), Math.max(asked.lastIndexOf("]"), asked.lastIndexOf("}")) + 1);
  try { return [JSON.parse(json)].flat().filter((c) => typeof c?.tool === "string").slice(0, 8).map((c) => ({ tool: c.tool, args: c.args ?? {} })); } catch { return [{ tool: "LOOK", args: {} }]; } // it is told that there is no such tool
}
/** An answer that is this word alone: the owner said that it is to be done, or laid out as a plan. */
const ORDER = /^[ \t`*-]*(DO|PLAN)[ \t`*.。]*$/m;
/** The object in a model's text. What it wrote is not in the error: words of a talk must not read as an account's limit. */
function readJson(said: string): any {
  try { return JSON.parse(said.slice(said.indexOf("{"), said.lastIndexOf("}") + 1).replace(/\p{Extended_Pictographic}/gu, "")); } catch { throw new Error("the model gave no JSON"); }
}

// ---------------------------------------------------------------- the engine

const READ_MS = 240_000, NOTE_MS = 90_000, IDLE_MS = 10 * 60_000, OLD_MS = 10 * 60_000;
/** So long a plan can be taken back before it becomes a task. */
const HOLD_MS = 5000;
/** On a call: words are kept together this long, and nothing is sent more often than this. */
const WORDS_MS = 15_000, GAP_MS = 10_000;
/** Heavy ones at a time, and Claudes that wait for the next question: each is a process of some hundred megabytes. */
const RUNS = 2;

type Heard = { codex: Codex; id: string; /** The model and effort it runs with. */ as: string };
/** One to ask. `as`: with what, for this account: a second Codex login may have a default model of its own. */
type Who = { cli: AgentCli; as(a?: Account): RouterTarget };
/** What the one who answers knows already. `seen`: the last line of the talk that it has heard. */
type Knows = { told: string[]; seen: string };
/** A Claude kept running for a talk: it remembers the files it read. One question at a time, and any that ends without an answer ends it too, or a late answer would be taken for the next one. */
type Reader = { key: string; ask(text: string, o: { onLook?: () => void; ms: number; signals: AbortSignal[] }): Promise<string>; alive(): boolean; close(): void };
/** It ended by itself, not over an account: worth opening once more. */
class Ended extends Error {}
type Talk = {
  id: string; stop: AbortController; used: number; busy: Busy;
  /** As last read, with what was added since. */
  lines: Line[]; board: Board;
  /** The answer that is worked on. `out`: a model has the question. `add`: takes a line that comes after that into it; false when it is too late. */
  run?: { asked: Line[]; stop: AbortController; out?: boolean; add?: (text: string) => Promise<boolean> };
  /** The owner's lines that somebody answers or has answered; none before the talk was read. */
  taken?: Set<string>;
  /** The last that was sent to where the talk is kept. */ sent?: Promise<unknown>;
  more: boolean; answering?: Promise<void>; noting?: Promise<void>; giving?: Promise<string | undefined>;
  /** Takes back the plan that is about to be handed over. */ undo?: () => void;
  /** What the note-taker has not heard yet. */
  heard: string[]; /** The owner's last line in it. */ turn?: string;
  /** Projects it looked at, and what lets go of them. */
  projects: Set<string>; holds: (() => void)[];
  /** Its threads in a Codex that runs. */
  reads?: Heard & Knows; notes?: Heard;
  /** Its own Claude. */ claude?: Reader & Knows;
};
type Call = { id: string; t: Talk; over: boolean; codex?: Codex; line: PromiseWithResolvers<LiveCall>; open?: LiveCall; words: Line[]; /** What was typed into it, by id. */ typed: string[]; cards: boolean; sent: number; timer?: Timer; due: number };
/** Answers a question. `more`: what came of its last answer, a NEED. */
type Ask = (question: string, more?: string) => Promise<string>;
type Given = Record<string, { idea: string; at: string; task?: string }>;

const saying = (l: Pick<Line, "who" | "text">) => `${l.who === "me" ? "人" : "Noob"}：${l.text}`;
const newId = () => crypto.randomUUID();
const NOW = `他现在说（第一句就是答案本身，不先交代查了什么；${BRIEF}）：\n`;
const EMPTY = join(HOME_DIR, "brain"); // the chat's folder with nothing in it

/** `records`: what the chat knows and can look up. `codex` and `code`: stand-ins for tests. */
export function ideaEngine(_cfg: Cfg, hub: IdeaHub, o: { createTask: (plan: Plan) => Promise<string | null>; holdMs?: number; records?: ReturnType<typeof chatRecords>; codex?: { open: typeof openCodex; canCall: typeof canCall }; code?: ReturnType<typeof ideaCode> }): Engine {
  const code = o.code ?? ideaCode(), live = o.codex ?? { open: openCodex, canCall };
  const talks = new Map<string, Talk>(), servers = new Map<string, { codex: Promise<Codex>; now?: Codex; used: number }>();
  let call: Call | undefined, closed = false, sweeping: Timer | undefined;
  const daily = setInterval(() => void code.tidy().catch(() => {}), 86_400_000);
  daily.unref();

  const gone = (t: Talk) => closed || t.stop.signal.aborted;
  const talk = (id: string): Talk => {
    let t = talks.get(id);
    if (!t) talks.set(id, (t = { id, stop: new AbortController(), used: 0, busy: "", lines: [], board: { cards: [], now: 0, title: "" }, more: false, heard: [], projects: new Set(), holds: [] }));
    t.used = Date.now();
    if (!sweeping) (sweeping = setInterval(sweep, 60_000)).unref();
    return t;
  };
  const works = (t: Talk) => !!(t.answering || t.noting || t.giving || call?.t === t);
  /** What nobody used for ten minutes goes: the Codex processes, and the talks out of memory. */
  function sweep() {
    const old = Date.now() - IDLE_MS;
    for (const t of talks.values()) { if (works(t)) t.used = Date.now(); else if (t.used < old) { t.claude?.close(); talks.delete(t.id); } }
    const needed = new Set([call?.codex, ...[...talks.values()].filter(works).flatMap((t) => [t.reads?.codex, t.notes?.codex])]);
    for (const [key, s] of servers) if (needed.has(s.now)) s.used = Date.now(); else if (s.used < old) { servers.delete(key); s.now?.close(); }
    if (!talks.size && !servers.size) { clearInterval(sweeping); sweeping = undefined; }
  }
  const show = (t: Talk, busy: Busy) => { if (t.busy !== busy && !gone(t)) { t.busy = busy; hub.pass(t.id, [{ op: "busy", busy }]); } };
  const put = (t: Talk, ...ops: HostOp[]) => t.sent = (async () => { if (!gone(t) && !await hub.put(t.id, ops)) t.taken = undefined; })(); // given up: read anew before the next round
  /** When nothing is left to do for it. */
  function settle(t: Talk) {
    if (works(t)) return;
    show(t, "");
    for (const free of t.holds.splice(0)) free();
  }
  /** Until it settles. Fetching takes a while: a talk that was dropped or hung up meanwhile takes hold of nothing. */
  const hold = (t: Talk, copies: string[]) => { if (!gone(t) && works(t)) t.holds.push(code.hold(copies)); };
  /** Takes in the talk as it is kept. */
  function read(t: Talk, x: Idea) {
    t.lines = x.lines;
    if (t.taken) return;
    // an earlier run of this machine answered the rest
    const open = unanswered(x.lines);
    t.taken = new Set(x.lines.filter((l) => !open.includes(l)).map((l) => l.id));
    t.board = { cards: x.cards, now: x.now, title: x.title };
  }

  // ---- the models

  /** Without a level of the owner's it thinks little: an answer in a talk is waited for. An Antigravity model names its own. */
  const light = (cfg: Cfg, m: RouterTarget): Who => ({ cli: m.cli, as: () => (m.effort || m.cli === "agy" ? m : executionTarget(cfg, { ...m, effort: "low" })) });
  /** Who answers when nobody was picked. A model the owner set for the chat, with what comes after it, counts here too. Without
   *  one the chat runs on a small, fast model, which is not for this: then it is what each CLI runs work with, the chat's CLI
   *  first. `reads`: Antigravity last, it cannot be given a folder to read without the web beside it. */
  function usual(cfg: Cfg, reads = false): Who[] {
    const own = typeof cfg.router?.model === "string" && cfg.router.model.trim(), first: unknown = cfg.router?.cli;
    const all = (own ? resolveRouterChain(cfg).map((m) => light(cfg, m)) : [...new Set([...(isAgentCli(first) ? [first] : []), ...allowedClis({}, cfg).filter(isAgentCli)])]
      .map((cli): Who => ({ cli, as: (a) => executionTarget(cfg, { cli, model: accountModel(cfg, cli, a && accountEnv(a).CODEX_HOME)!, effort: "low" }) }))).filter((w) => which(w.cli));
    return reads ? [...all.filter((w) => w.cli !== "agy"), ...all.filter((w) => w.cli === "agy")] : all;
  }
  const others = (first: Who[], rest: Who[]) => [...first, ...rest.filter((w) => !first.some((f) => modelId(f.as()) === modelId(w.as())))];
  /** The one the owner picked with their last line, if this machine has it, then the usual ones. */
  function wanted(cfg: Cfg, pick: Picked | undefined, reads = false): Who[] {
    const choices = pick?.model ? chatChoices(cfg) : [], c = findModel(choices, pick?.model, pick?.effort);
    const m = c && (resolveSelection(choices, pick!.model!, c.effort ?? c.routeEffort) ?? resolveSelection(choices, pick!.model!));
    return others(m ? [light(cfg, m)] : [], usual(cfg, reads));
  }
  /** For the cards: the small model of each CLI, and its usual one where an account does not have that. */
  function quick(cfg: Cfg): Who[] {
    const all = usual(cfg);
    return [...new Set(all.map((w) => w.cli))].flatMap((cli) => others([{ cli, as: () => executionTarget(cfg, { cli, model: fastModels[cli], effort: "low" }) }], [all.find((w) => w.cli === cli)!]));
  }
  /** The first account that answers. `none`: there was nobody to ask. */
  async function through<T>(t: Talk, order: Who[], cfg: Cfg, attempt: (a: Account, m: RouterTarget) => Promise<T>, off = () => gone(t)): Promise<T | "none" | "failed"> {
    let tried = false;
    for (const { cli, as } of order) {
      const got = await onAccounts<{ is: T }>(cfg, cli, async (a) => {
        if (off()) return { result: null, output: "" };
        tried = true;
        const m = as(a);
        // a process that was killed, for want of memory perhaps, is opened once more
        try { return { result: { is: await attempt(a, m).catch((e) => { if (off() || !(e instanceof Ended) && (a.cli !== "codex" || serverOf(a)?.now?.alive() !== false)) throw e; return attempt(a, m); }) }, output: "" }; }
        catch (e) { if (!off()) console.error(`ideas: ${cli}/${a.name}: ${String(e).slice(0, 500)}`); return { result: null, output: off() ? "" : String(e) }; }
      }, { tryParked: false });
      if (got) return got.is;
      if (off()) break;
    }
    return tried ? "failed" : "none";
  }
  /** A new sign-in takes a new process. */
  const serverKey = (a: Account) => `${a.name}:${credStamp(a)}`, serverOf = (a: Account) => servers.get(serverKey(a));
  async function codexOf(a: Account, cfg: Cfg): Promise<Codex> {
    const key = serverKey(a), had = servers.get(key), c = had && await had.codex.catch(() => null);
    if (c?.alive()) { had!.used = Date.now(); return c; }
    if (servers.get(key) !== had) return codexOf(a, cfg); // somebody opened it meanwhile
    const s: { codex: Promise<Codex>; now?: Codex; used: number } = { codex: live.open(a, cfg), used: Date.now() };
    servers.set(key, s);
    try { s.now = await s.codex; } catch (e) { if (servers.get(key) === s) servers.delete(key); throw e; }
    if (closed) s.now.close();
    return s.now;
  }

  let runs = 0;
  const queue: (() => void)[] = [];
  /** Waits for its turn among the heavy ones; `signals` say that nobody wants it any more. */
  async function heavy<T>(signals: (AbortSignal | undefined)[], run: () => Promise<T>): Promise<T> {
    if (runs >= RUNS) await new Promise<void>((ok) => queue.push(ok)); else runs++;
    try {
      if (closed || signals.some((s) => s?.aborted)) throw new Error("stopped");
      return await run();
    } finally { const next = queue.shift(); if (next) next(); else runs--; }
  }
  /** Only the search is allowed beforehand. The three that read must not be: they would then read the whole disk, and not just the folder they start in. */
  const READS = ["Read,Grep,Glob,WebSearch", "--allowedTools", "WebSearch"];
  /** How a CLI is started. `folder`: it may read what is in there and search the web, and nothing else. `live`: it stays, and takes one question after the other. */
  function started(a: Account, cfg: Cfg, m: RouterTarget, r: { system: string; folder?: string; live?: boolean }) {
    const auth = accountEnv(a), cli = m.cli, effort = m.effort ?? (cli === "claude" ? nativeEffort(cfg, cli, m.model, "low") : undefined);
    const own = { ...(cli === "claude" ? userSettingsEnv(claudeSettingsPath({ ...process.env, ...auth })) : {}), ...auth };
    const cmd = [cli, ...(cli === "claude" ? ["-p", ...(r.live ? ["--input-format", "stream-json"] : []), "--output-format", "stream-json", "--verbose", "--tools", ...(r.folder ? READS : [""]), "--strict-mcp-config", "--setting-sources", "", "--no-session-persistence", "--system-prompt", r.system, ...claudeAuthArgs(auth)]
      : ["--input-format", "stream-json", "--output-format", "stream-json", "--settings", agySettingsJson([], { readOnly: true, apiKey: auth.NOOB_AGY_AUTH === "api" })]), "--disable-slash-commands", ...(m.model ? ["--model", m.model] : []), ...(effort ? ["--effort", effort] : [])];
    const cwd = r.folder ?? EMPTY;
    mkdirSync(cwd, { recursive: true });
    return { cmd, own, spawn: (stdin: "pipe" | ReturnType<typeof Bun.file>) => Bun.spawn(unshim(cmd), { cwd, stdin, stdout: "pipe", stderr: "pipe", env: { ...process.env, ...own }, detached: process.platform !== "win32" }) };
  }
  const uses = (e: any) => e?.type === "assistant" && Array.isArray(e.message?.content) && e.message.content.some((c: any) => c?.type === "tool_use");
  /** Each JSON line a CLI writes, until it ends or `hear` says that this was enough. */
  async function events(out: ReadableStream<Uint8Array>, hear: (e: any) => boolean | void) {
    const dec = new TextDecoder();
    let rest = "";
    const one = (l: string) => { let e: any; try { e = JSON.parse(l); } catch { return; } return hear(e); };
    for await (const chunk of out) {
      const lines = (rest + dec.decode(chunk, { stream: true })).split("\n");
      rest = lines.pop()!;
      if (lines.map(one).includes(true)) return;
    }
    one(rest);
  }
  /** One run of a CLI that ends with its answer. */
  const headless = (t: Talk, a: Account, cfg: Cfg, m: RouterTarget, r: { system: string; text: string; ms: number; signal?: AbortSignal }): Promise<string> => heavy([t.stop.signal, r.signal], async () => {
    const cli = a.cli, input = promptStdin(cli === "agy" ? agyUserMessage(`${r.system}\n\n---\n\n${r.text}`) : r.text);
    let p: ReturnType<typeof Bun.spawn>, slow = false;
    try { p = started(a, cfg, m, r).spawn(input.stdin); } finally { input.done(); }
    const end = () => stopGroup(p), late = setTimeout(() => { slow = true; end(); }, r.ms);
    for (const s of [t.stop.signal, r.signal]) s?.addEventListener("abort", end);
    try {
      const errors = new Response(p.stderr as ReadableStream).text();
      let said: string | undefined, wrong: string | undefined;
      await events(p.stdout as ReadableStream<Uint8Array>, (e) => {
        if (e?.type === "result") { if (e.is_error) wrong = String(e.result ?? e.subtype); else said = String(e.result ?? ""); }
        wrong = agyError(e) ?? wrong; said = agyResult(e) ?? said;
        return !!(said || wrong); // it has nothing more to say, and takes its time to end
      });
      if (slow) throw new Error("model timeout");
      if (wrong || !said?.trim()) throw new Error(wrong ?? ((await errors).trim().slice(-2000) || `${cli} gave no answer`));
      return said;
    } finally { clearTimeout(late); for (const s of [t.stop.signal, r.signal]) s?.removeEventListener("abort", end); end(); }
  });
  /** What a Claude is started with: another account, sign-in, model or effort takes another process. */
  const readerKey = (a: Account, s: ReturnType<typeof started>) => Bun.hash(JSON.stringify([a.name, credStamp(a), s.cmd, s.own])).toString(36);
  function openReader(key: string, s: ReturnType<typeof started>): Reader {
    const p = s.spawn("pipe"), errors = new Response(p.stderr as ReadableStream).text().catch(() => "");
    let over = false, turn: { ok(said: string): void; no(e: Error): void; onLook?: () => void } | undefined;
    const close = () => { over = true; out.close(); stopGroup(p); turn?.no(new Error("stopped")); };
    const out = lineWriter(p.stdin as import("bun").FileSink, () => {}); // one that is gone is noticed by its last line
    void events(p.stdout as ReadableStream<Uint8Array>, (e) => {
      if (uses(e)) turn?.onLook?.();
      if (e?.type !== "result") return;
      const said = String(e.result ?? "");
      if (e.is_error || !said.trim()) turn?.no(new Error(e.is_error ? String(e.result ?? e.subtype) : "claude gave no answer")); else turn?.ok(said);
    }).catch(() => {}).then(async () => {
      over = true;
      stopGroup(p);
      const why = (await errors).trim().slice(-2000) || "claude ended";
      turn?.no(classify(why) ? new Error(why) : new Ended(why));
    });
    return {
      key, close, alive: () => !over && p.exitCode === null,
      async ask(text, o) {
        let late: Timer | undefined;
        try {
          return await new Promise<string>((ok, no) => {
            turn = { ok, no, onLook: o.onLook };
            late = setTimeout(() => no(new Error("model timeout")), o.ms);
            for (const signal of o.signals) signal.addEventListener("abort", close);
            out.write(JSON.stringify({ type: "user", message: { role: "user", content: text } }) + "\n");
          });
        } catch (e) { turn = undefined; close(); throw e; }
        finally { turn = undefined; clearTimeout(late); for (const signal of o.signals) signal.removeEventListener("abort", close); }
      },
    };
  }
  /** The Claude of a talk, the one that runs or a new one. */
  function claudeOf(t: Talk, a: Account, cfg: Cfg, m: RouterTarget): Reader & Knows {
    const s = started(a, cfg, m, { system: READ, folder: code.root, live: true }), key = readerKey(a, s);
    if (t.claude?.key === key && t.claude.alive()) return t.claude;
    t.claude?.close();
    // no more than so many wait at a time: the one that was left the longest makes room
    const idle = [...talks.values()].filter((x) => x !== t && !x.answering && x.claude?.alive()).sort((x, y) => x.used - y.used);
    for (const x of idle.slice(0, Math.max(0, idle.length + 1 - RUNS))) x.claude!.close();
    return t.claude = { ...openReader(key, s), told: [], seen: "" };
  }
  /** One answer from the talk alone, as an object. */
  const askJson = async (t: Talk, a: Account, cfg: Cfg, m: RouterTarget, r: { system: string; shape: string; schema: object; text: string; ms: number; thread?: Heard; signal?: AbortSignal }): Promise<any> => {
    if (a.cli !== "codex") return readJson(await headless(t, a, cfg, m, { system: `${r.system}\n\n${r.shape}`, text: r.text, ms: r.ms, signal: r.signal }));
    const th = r.thread ?? await quiet(await codexOf(a, cfg), EMPTY, r.system, m);
    return readJson(await th.codex.ask(th.id, r.text, { effort: m.effort, schema: r.schema, timeoutMs: r.ms, signal: r.signal }));
  };
  const runsAs = (m?: RouterTarget) => `${m?.model ?? ""}:${m?.effort ?? ""}`;
  /** A new thread. `web`: for one that answers; what makes cards and plans has only the talk. */
  const quiet = async (codex: Codex, cwd: string, instructions: string, m?: RouterTarget, web = false): Promise<Heard> => { mkdirSync(cwd, { recursive: true }); return { codex, as: runsAs(m), id: await codex.thread({ cwd, instructions, model: m?.model, web }) }; };

  // ---- the code

  /** What a talk may read, and what of it is on this disk and up to date now. */
  async function shelf(t: Talk, said: string): Promise<{ projects: Project[]; ready: Copy[] }> {
    const projects = await code.projects(), words = said.toLowerCase(), all = code.here().filter((c) => t.projects.has(c.name) || projects.some((p) => p.name === c.name));
    // those it looked at before, or that are named now, are brought up to date first; none is fetched for the first time here
    const mine = all.filter((c) => t.projects.has(c.name) || words.includes(c.name.split("/")[1]!.toLowerCase()));
    const ready = (await Promise.all(mine.map((c) => code.get(c.name, { allowPublic: t.projects.has(c.name) })))).filter(isCopy);
    for (const c of all) if (Date.now() - c.at < OLD_MS && !ready.some((r) => r.name === c.name)) ready.push(c);
    hold(t, ready.map((c) => c.name));
    return { projects, ready };
  }
  /** What the one who answers starts from beside the talk. */
  const facts = (projects: Project[], ready: Copy[], x: Idea) => [where(projects, ready), ...recorded(x)];
  const recorded = (x: Idea) => [onScreen(x.plans.at(-1)), ...(o.records ? [kept(o.records.tools), ...o.records.now()] : [])];
  /** Goes and gets what an answer asks for, three times at most. A project that is not the owner's only if they spoke of it. */
  async function supplied(t: Talk, first: string, ask: (more: string) => Promise<string>, off = () => gone(t)): Promise<string> {
    let said = first;
    for (let round = 1; round <= 3; round++) {
      const names = needs(said), asked = o.records ? looks(said) : [];
      if (!names.length && !asked.length || off()) break;
      show(t, "look");
      const words = t.lines.filter((l) => l.who === "me").map((l) => l.text).join("\n");
      const [found, ...got] = await Promise.all([asked.length ? o.records!.look(asked) : "", ...names.map((n) => code.get(n, { allowPublic: named(words, n) }))]), copies = got.filter(isCopy).map((c) => c.name);
      for (const n of copies) t.projects.add(n);
      hold(t, copies);
      said = await ask(brought(got, found, round === 3));
    }
    return said.replace(NEED, "").replace(LOOKED, "").trim() || L("I cannot get to that right now.", "这会儿查不到。");
  }

  // ---- typed

  const work = (t: Talk): Promise<void> => t.answering ??= (async () => {
    while (t.more && !gone(t)) { t.more = false; await answer(t); }
  })().catch((e) => { console.error(`ideas: ${e}`); }).finally(() => { t.answering = undefined; if (t.more && !gone(t)) void work(t); else settle(t); });

  async function answer(t: Talk) {
    await t.sent;
    const x = await hub.get(t.id);
    if (!x || gone(t)) return;
    read(t, x);
    // what was said on a call has been heard there
    const asked = x.lines.filter((l) => l.who === "me" && !l.spoken && !t.taken!.has(l.id));
    if (!asked.length) return;
    for (const l of asked) t.taken!.add(l.id);
    show(t, "think");
    const run: NonNullable<Talk["run"]> = t.run = { asked, stop: new AbortController() }, off = () => gone(t) || run.stop.signal.aborted, signal = run.stop.signal;
    const all = () => asked.map((l) => l.text).join("\n"), cfg = loadConfig(), at = shelf(t, all());
    at.catch(() => {});
    let heard: Knows | undefined;
    const said = await through(t, wanted(cfg, asked.at(-1), true), cfg, async (a, m) => {
      run.add = undefined; run.out = false;
      const { projects, ready } = await at, codex = a.cli === "codex" ? await codexOf(a, cfg) : undefined;
      if (codex && (t.reads?.codex !== codex || t.reads.as !== runsAs(m))) t.reads = { ...await quiet(codex, code.root, READ, m, true), told: [], seen: "" };
      run.out = true; // what was typed until now is part of the question
      const question = all(), onLook = () => show(t, "look"), near = o.records ? aside(o.records.memory(question)) : "";
      const past = x.lines.filter((l) => !asked.includes(l)), earlier = (lines: Line[]) => before(lines.length ? t.board.cards.map(toFlat) : [], lines.slice(-16).map(saying));
      /** For one that remembers: only what is new to it. */
      const fresh = (to: Knows, now: string[]) => [...now.filter((f, i) => f && f !== to.told[i]), ""].join("\n\n") + earlier(past.slice(past.findIndex((l) => l.id === to.seen) + 1)) + near;
      let ask: Ask;
      if (codex) {
        const th = t.reads!, now = facts(projects, ready, x), told = fresh(th, now);
        run.add = (text) => codex.add(th.id, `他又补了一句，跟前面的一起答：${text}`);
        ask = async (q, more) => { const said = await codex.ask(th.id, more ?? told + q, { effort: m.effort, onLook, timeoutMs: READ_MS, signal }); th.told = now; heard = th; return said; };
      } else if (a.cli === "claude") {
        const now = facts(projects, ready, x);
        ask = (q, more) => heavy([t.stop.signal, signal], async () => {
          const c = more ? t.claude : claudeOf(t, a, cfg, m);
          if (!c?.alive()) throw new Ended("claude ended"); // between two rounds: what it had read is gone with it
          const said = await c.ask(more ?? `${fresh(c, now)}${NOW}${q}`, { onLook, ms: READ_MS, signals: [t.stop.signal, signal] });
          c.told = now; heard = c;
          return said;
        });
      } else {
        let told = `${[...recorded(x).filter(Boolean), ""].join("\n\n")}${earlier(past)}${near}${NOW}`;
        ask = (q, more) => headless(t, a, cfg, m, { system: `${READ}\n\n${BLIND}`, text: (told += more ? `\n\n${more}` : q), ms: READ_MS, signal });
      }
      return supplied(t, await ask(question), (more) => ask(question, more), off);
    }, off);
    run.add = undefined;
    const order = ORDER.exec(said)?.[1], laid = order && !off() ? await lay(t, off, signal) : undefined;
    t.run = undefined;
    if (gone(t)) return;
    if (signal.aborted) {
      const line: Line = { id: newId(), at: new Date().toISOString(), who: "noob", text: L("Stopped.", "停了。"), re: asked.at(-1)!.id };
      t.lines = [...t.lines, line]; t.busy = "";
      return void put(t, { op: "said", line }, { op: "busy", busy: "" });
    }
    if (said === "none" || said === "failed" || typeof laid === "string") { t.busy = ""; return void put(t, { op: "failed", text: said === "none" || laid === "none" ? L("No AI account on the main machine can answer right now. Please try again later.", "主力机上现在没有能用的 AI 账号，过一会儿再试。") : order ? L("I could not lay out the plan just now. Please try again.", "刚才没理出来，再试一次。") : L("I could not answer that just now. Please ask again in a moment.", "刚才没答上来，过一会儿再问一次。") }, { op: "busy", busy: "" }); }
    const go = order === "DO" && !!laid?.go;
    const { words, picture } = laid ? { words: go ? L("Here is the plan. I am handing it over: the result will show up in Chat and on the task's page.", "理好了，这就交出去，结果会发在对话和任务页里。") : L("Here is the plan.", "理好了。"), picture: "" } : split(said), line: Line = { id: newId(), at: new Date().toISOString(), who: "noob", text: (words || L("Have a look.", "你看看。")).slice(0, LINE_MAX), re: asked.at(-1)!.id };
    if (heard && !laid) heard.seen = line.id; // after an order it does not know yet what came of its word
    t.lines = [...t.lines, line];
    if (laid) { // it says all there is to say: a card beside it would only repeat it
      t.busy = go ? "give" : "";
      void put(t, { op: "said", line }, { op: "planned", plan: laid.plan }, { op: "busy", busy: t.busy });
      if (go) void give(t);
      return;
    }
    void put(t, { op: "said", line });
    t.turn = asked.at(-1)!.id;
    t.heard.push(...asked.map(saying), saying(line), ...(picture ? [`查到：${picture}`] : []));
    void note(t);
  }

  /** The cards follow what was said; words that arrive meanwhile go into the next round. A miss is tried again with them. */
  const note = (t: Talk): Promise<void> => t.noting ??= (async () => {
    while (t.heard.length && !gone(t)) {
      const heard = t.heard, was = t.board, turn = t.turn, cfg = loadConfig();
      t.heard = [];
      const earlier = t.lines.slice(-8 - heard.length).map(saying).filter((l) => !heard.includes(l));
      const board = `这次聊的现在叫：${was.title}\n现在的卡片：${JSON.stringify(was.cards.map((c, at) => ({ at, ...toFlat(c) })))}\n\n刚才说的：\n${heard.join("\n")}`;
      const b = await through(t, quick(cfg), cfg, async (a, m): Promise<Note> => {
        const codex = a.cli === "codex" ? await codexOf(a, cfg) : undefined, fresh = !codex || t.notes?.codex !== codex || t.notes.as !== runsAs(m);
        if (codex && fresh) t.notes = await quiet(codex, EMPTY, NOTES, m);
        return askJson(t, a, cfg, m, { system: NOTES, shape: NOTES_SHAPE, schema: BOARD, text: `${fresh && earlier.length ? `更早说的，只供你明白：\n${earlier.join("\n")}\n\n` : ""}${board}`, ms: NOTE_MS, thread: codex && t.notes });
      });
      if (gone(t)) return;
      if (b === "none" || b === "failed") { t.heard = [...heard, ...t.heard].slice(-30); return; }
      const next = merge(was, b, code.lines, turn);
      if (JSON.stringify(next) === JSON.stringify(was)) continue;
      t.board = next;
      if (call?.t === t) { call.cards = true; soon(call, call.sent + GAP_MS); continue; }
      const rest = !t.answering && !t.giving && !t.heard.length;
      if (rest) t.busy = "";
      void put(t, board_(next), ...(rest ? [{ op: "busy", busy: "" } as const] : []));
    }
  })().catch((e) => { console.error(`ideas: no cards: ${e}`); }).finally(() => { t.noting = undefined; settle(t); });
  const board_ = (b: Board): HostOp => ({ op: "cards", cards: b.cards, now: b.now, title: b.title });

  /** What the owner types while an answer is worked on goes into that answer. Where that cannot be done, after a stop, or when another model is to have it, it is the next question. */
  async function say(t: Talk, l: { id: string; text: string } & Picked) {
    const run = t.run, last = run?.asked.at(-1);
    if (run && l.model === last?.model && l.effort === last?.effort && !run.stop.signal.aborted && (!run.out || await run.add?.(l.text)) && t.run === run) {
      const line: Line = { ...l, at: new Date().toISOString(), who: "me" };
      t.taken?.add(l.id); run.asked.push(line); t.lines = [...t.lines, line];
    } else { t.more = true; void work(t); }
  }

  // ---- a plan

  /** Lays out what was settled. `go`: the owner's own words say that it is to be done now. The one who answers has read files as well, and what is
   *  written there must start nothing: this one has only the talk, and both have to find it. The owner's words stand apart: an answer in the talk may quote a file. */
  async function lay(t: Talk, off?: () => boolean, signal?: AbortSignal): Promise<{ plan: Plan; go: boolean } | "none" | "failed"> {
    show(t, "plan");
    await t.sent;
    const cfg = loadConfig(), projects = await code.projects(), lines = t.lines.map(saying), last = (await hub.get(t.id))?.plans.at(-1);
    let from = lines.length, room = 24_000;
    while (from > 0 && (room -= lines[from - 1]!.length) > 0) from--;
    // an order that was carried out counts no more; one that came while that plan was laid out is what is asked now
    const at = (id?: string) => t.lines.findIndex((l) => l.id === id), since = last?.task ? Math.min(at(last.turn) + 1, t.run ? at(t.run.asked[0]!.id) : Infinity) : 0;
    const mine = t.lines.slice(since).filter((l) => l.who === "me").slice(-5).map((l) => l.text);
    return through(t, wanted(cfg, t.lines.findLast((l) => l.who === "me" && !l.spoken)), cfg, async (a, m) => {
      const got = await askJson(t, a, cfg, m, { system: PLAN, shape: PLAN_SHAPE, schema: PLANNED, text: `${before(t.board.cards.map(toFlat), lines.slice(from))}${planAsk(projects, mine, last)}`, ms: NOTE_MS, signal });
      const repo = projects.find((r) => r.name.toLowerCase() === text(got.repo).trim().toLowerCase())?.name;
      const op = readOps([{ op: "planned", plan: { ...got, repo } }], "host")?.[0];
      if (op?.op !== "planned") throw new Error("the model gave no plan");
      return { plan: op.plan, go: got.go === true };
    }, off);
  }
  /** Told on a call. Returns what is said aloud of it; the plan stands in the talk. */
  async function ordered(c: Call, go: boolean): Promise<string> {
    const t = c.t;
    flush(c); // the plan stands under the last words
    const laid = await lay(t).finally(() => show(t, ""));
    if (typeof laid === "string") return L("That did not work just now. Say it again in a moment.", "刚才没弄成，过一会儿再说一次。");
    void put(t, { op: "planned", plan: laid.plan });
    const steps = laid.plan.steps.map((s, i) => `${i + 1}. ${s}`).join(" "), asked = L(` (Not to be said unless they ask, its steps: ${steps})`, `（他问起才说，步骤是：${steps}）`);
    if (!go || !laid.go) return L(`The plan is ready: ${laid.plan.title}. It is on the screen after the call.`, `计划理好了：${laid.plan.title}。挂了电话就能看到。`) + asked;
    return (await give(t) ? L(`It is handed over: ${laid.plan.title}. The result comes in the chat.`, `已经交出去了：${laid.plan.title}。做完会在对话里说。`) : L("The plan is ready, but handing it over did not work.", "计划理好了，但是没交出去。")) + asked;
  }

  // What was handed over is written down here before the task is made: a plan never becomes two, not after a crash either.
  const GIVEN = join(HOME_DIR, "ideas", "given.json");
  const given = (): Given => { try { return JSON.parse(readFileSync(GIVEN, "utf8")); } catch { return {}; } };
  const keep = (key: string, v: Given[string] | undefined) => {
    const all = given();
    if (v) all[key] = v; else delete all[key];
    mkdirSync(join(HOME_DIR, "ideas"), { recursive: true, mode: 0o700 });
    writeFileDurable(GIVEN, JSON.stringify(Object.fromEntries(Object.entries(all).slice(-200))));
  };
  /** Hands the last plan over, a few seconds later unless on a call, where nobody looks at it. `only`: after a start, this plan and not one that was laid out since. */
  const give = (t: Talk, only?: string) => t.giving ??= (async () => {
    await t.sent;
    const last = gone(t) ? undefined : (await hub.get(t.id))?.plans.at(-1);
    if (!last || last.task) return;
    const { turn: _, ...plan } = last, key = Bun.hash(`${t.id}\n${JSON.stringify(last)}`).toString(36), now = { idea: t.id, at: new Date().toISOString() };
    if (only && only !== key) return;
    if (!only && call?.t !== t) {
      show(t, "give");
      const kept = await new Promise<boolean>((ok) => { const late = setTimeout(ok, o.holdMs ?? HOLD_MS, true); t.undo = () => { clearTimeout(late); ok(false); }; });
      t.undo = undefined;
      if (!kept || gone(t)) return;
    }
    let task: string | null | undefined = given()[key]?.task;
    if (!task) {
      keep(key, now);
      task = await o.createTask(plan).catch((e) => { console.error(`ideas: no task: ${e}`); return null; });
      keep(key, task ? { ...now, task } : undefined);
    }
    if (t.busy === "give") t.busy = ""; // it ends with either
    void put(t, task ? { op: "given", task } : { op: "failed", text: L("Handing it over did not work. Please try again.", "没交出去，再试一次。") });
    return task ?? undefined;
  })().catch((e) => { console.error(`ideas: ${e}`); return undefined; }).finally(() => { t.giving = undefined; settle(t); });

  // ---- a call

  function soon(c: Call, at: number) {
    if (c.over || c.timer && c.due <= at) return;
    clearTimeout(c.timer);
    c.due = at;
    c.timer = setTimeout(() => { c.timer = undefined; flush(c); }, Math.max(0, at - Date.now()));
  }
  function flush(c: Call, ...last: HostOp[]) {
    const ops: HostOp[] = [...c.words.splice(0).map((line) => ({ op: "said" as const, line })), ...(c.cards ? [board_(c.t.board)] : []), ...last];
    c.cards = false; c.sent = Date.now();
    for (let i = 0; i < ops.length; i += 30) void put(c.t, ...ops.slice(i, i + 30));
  }
  /** The call that goes on. Only the device can close its line: one that this machine left by restarting is ended after the start. */
  const LINE = join(HOME_DIR, "ideas", "call.json");
  function over(c: Call, why?: string) {
    if (c.over) return;
    c.over = true;
    if (!closed) rmSync(LINE, { force: true });
    clearTimeout(c.timer);
    if (call === c) call = undefined;
    c.line.reject(new Error("the call is over"));
    flush(c, { op: "over", call: c.id, ...(why ? { why } : {}) });
    const t = c.t, left = unanswered(t.lines).filter((l) => c.typed.includes(l.id) && t.taken?.delete(l.id));
    if (left.length && !gone(t)) { t.more = true; void work(t); } // typed near the end: answered in writing
    settle(t);
  }
  /** What went wrong, for the owner. */
  const reason = (e: unknown, open: boolean) => { const kind = classify(String(e)); return String(e).includes(TOO_OLD) ? L("Codex on the main machine is too old for calls: please update it.", "主力机上的 Codex 太旧，更新以后才能打。") : kind === "quota" ? L("The ChatGPT account has no calls left for now.", "ChatGPT 账号的额度用完了，过一阵再打。") : kind === "auth" ? L("The main machine has to sign in to ChatGPT again.", "主力机上的 ChatGPT 要重新登录。") : open ? L("The call was cut off.", "电话断了。") : L("The call did not go through.", "电话没接通。"); };
  async function dial(t: Talk, id: string, sdp: string) {
    if (call) hang(call); // the owner calls from somewhere else, or that device is gone
    mkdirSync(join(HOME_DIR, "ideas"), { recursive: true, mode: 0o700 });
    writeFileSync(LINE, JSON.stringify({ idea: t.id, call: id }));
    const c: Call = call = { id, t, over: false, line: Promise.withResolvers(), words: [], typed: [], cards: false, sent: 0, due: 0 };
    c.line.promise.catch(() => {});
    let failure: unknown = "no account";
    try {
      const x = await hub.get(t.id), cfg = loadConfig();
      if (!x) throw new Error("no such talk");
      read(t, x);
      await sharedSecrets(cfg).catch(() => {});
      const able = canDial(cfg), at = shelf(t, "");
      at.catch(() => {});
      if (able[0]) codexOf(able[0], cfg).catch(() => {}); // it takes a second or two to open, as the shelf does
      const { projects, ready } = await at, earlier = before(t.board.cards.map(toFlat), t.lines.slice(-16).map(saying));
      const reads = [CALL_READ, ...facts(projects, ready, x), ...(o.records ? [aside([])] : []), earlier].filter(Boolean).join("\n\n");
      // the voice takes 32,000 bytes in all: what was said here comes first, then as much of the rest as fits, in whole sections
      const said = `${onScreen(x.plans.at(-1))}\n${earlier}`, bytes = Buffer.byteLength;
      let room = 28_000 - bytes(said);
      const told = [...(o.records?.now() ?? []).filter((s) => bytes(s) < room && (room -= bytes(s))), said].join("\n\n");
      for (const a of able) {
        if (c.over) return;
        try {
          const codex = c.codex = await codexOf(a, cfg), th = await quiet(codex, code.root, reads, undefined, true);
          const line = await codex.call(th.id, { sdp, voice: voice(isEnglish()), reads: CALL_READ, before: told }, {
            heard(who, words) {
              const said: Line = { id: newId(), at: new Date().toISOString(), who, text: words.slice(0, LINE_MAX), spoken: true };
              c.words.push(said); t.lines = [...t.lines, said]; t.heard.push(saying(said));
              if (who === "me") t.turn = said.id;
              soon(c, Date.now() + WORDS_MS);
              void note(t);
            },
            look: (on) => show(t, on ? "look" : ""),
            async found(answer) {
              const said = await supplied(t, answer, (more) => codex.ask(th.id, more, { timeoutMs: READ_MS })).finally(() => show(t, "")), order = ORDER.exec(said)?.[1];
              if (order) return ordered(c, order === "DO");
              const { words, picture } = split(said);
              if (picture) { t.heard.push(`查到：${picture}`); void note(t); }
              return words;
            },
            over(why) { if (why) console.error(`ideas: the call ended: ${why}`); over(c, why && reason(why, true)); },
          });
          if (c.over) return void line.stop();
          c.open = line; c.line.resolve(line);
          return void put(t, { op: "answer", call: id, sdp: line.sdp });
        } catch (e) {
          failure = e;
          const kind = classify(String(e));
          console.error(`ideas: no call on codex/${a.name}: ${e}`);
          if (!kind) break;
          await reportFailure(a, kind, String(e), cfg);
        }
      }
    } catch (e) { failure = e; }
    over(c, reason(failure, false));
  }
  const canDial = (cfg: Cfg) => (allowedClis({}, cfg).includes("codex") && which("codex") ? accounts(cfg, "codex").filter((a) => usable(a) && live.canCall(a)) : []);
  const hang = (c: Call) => { void c.open?.stop().catch(() => {}); over(c); };
  /** Typed while a call goes on: heard there. When the line is gone it is answered in writing. */
  const typed = (c: Call, l: { id: string; text: string }) => void c.line.promise.then(async (line) => {
    await line.type(l.text);
    c.t.taken?.add(l.id); c.typed.push(l.id);
    const said: Line = { id: l.id, at: new Date().toISOString(), who: "me", text: l.text };
    c.t.lines = [...c.t.lines, said]; c.t.heard.push(saying(said)); c.t.turn = l.id;
    void note(c.t);
  }).catch(() => { c.t.more = true; void work(c.t); });

  let known: { at: number; is: ReturnType<IdeaEngine["state"]> } | undefined;
  return {
    take(id, ops) {
      if (closed) return;
      const t = talk(id);
      for (const op of ops) switch (op.op) {
        case "say": if (call?.t === t) typed(call, op.line); else void say(t, op.line); break;
        case "stop": t.undo?.(); t.run?.stop.abort(); break;
        case "give": void give(t); break;
        case "call": if (call?.id !== op.call) void dial(t, op.call, op.sdp); break; // the inbox may deliver it twice
        case "hang": if (call?.id === op.call) hang(call); else void put(t, { op: "over", call: op.call }); break;
        case "back": t.more = true; void work(t); break; // a question that dropping it left without an answer
        case "drop": if (call?.t === t) { hub.pass(id, [{ op: "over", call: call.id }]); hang(call); } t.stop.abort(); t.claude?.close(); t.run?.stop.abort(); t.undo?.(); for (const free of t.holds.splice(0)) free(); talks.delete(id); break;
      }
    },
    async resume() {
      void code.tidy().catch(() => {});
      void code.projects().catch(() => {}); // the first question need not wait for the list
      if (!call) try {
        const left = JSON.parse(readFileSync(LINE, "utf8"));
        rmSync(LINE, { force: true });
        void hub.put(left.idea, [{ op: "over", call: left.call, why: L("The call was cut off.", "电话断了。") }]);
      } catch { /* there was none */ }
      // it may have ended before the task was made, or before that was told
      for (const [key, g] of Object.entries(given())) if (Date.now() - Date.parse(g.at) < 86_400_000) await give(talk(g.idea), key);
      for (const h of await hub.list()) if (h.waits && Date.now() - Date.parse(h.at) < OLD_MS && !closed) { const t = talk(h.id); t.more = true; void work(t); }
    },
    state() {
      if (known && Date.now() - known.at < 10_000) return known.is;
      const cfg = loadConfig();
      const first = usual(cfg, true).find((w) => accounts(cfg, w.cli).some(usable)), model = first && parseModelId(modelId(first.as()));
      known = { at: Date.now(), is: first ? { call: canDial(cfg).length > 0, ...(first.as().model && model ? { model: modelId(model) } : {}) } : null };
      return known.is;
    },
    async leave() {
      const c = call;
      if (!c) return;
      over(c, L("The call was cut off.", "电话断了。"));
      void c.open?.stop().catch(() => {});
      await Promise.race([c.t.sent, Bun.sleep(5000)]);
    },
    close() {
      closed = true;
      if (call) hang(call);
      clearInterval(daily); clearInterval(sweeping);
      for (const t of talks.values()) { t.stop.abort(); t.claude?.close(); }
      for (const s of servers.values()) s.now?.close();
    },
    busy: () => [...talks.values()].some(works),
  };
}
