// Ideas ("想法"): a place to think aloud with Noob, by typing or on a call, apart from the chat and its tasks. A talk is its
// words and its cards, each card one block (app/blocks.ts). This file is the whole of what a talk is and how it changes: the
// Worker (cloud/src/ideas.ts), the local server (src/idea-store.ts), the demo, the app and the primary's engine
// (src/ideas.ts) all keep it by these rules. No UI and no runtime imports beyond the blocks and models. docs/ideas.md has the routes.
import { type Block, readBlock } from "./blocks";
import { chatFields, type Effort } from "./models";

/** The model the owner picked for a line, "cli:model", and how hard it thinks. Absent: the usual one. */
export type Picked = { model?: string; effort?: Effort };
/** What of it is in order. One that is not costs the pick, never the words. */
const picked = (l: { model?: unknown; effort?: unknown }): Picked => chatFields(undefined, l.model, undefined, l.effort);

export type Line = { id: string; at: string; who: "me" | "noob"; text: string; /** Said on a call. */ spoken?: true; /** Noob's: the last of the owner's lines that it answers. */ re?: string } & Picked;
/** `turn`: the owner's line it was last drawn for. */
export type Card = Block & { turn?: string };
/** What the owner hands over. `repo`: the project it changes, "owner/name". */
export type Plan = { title: string; detail: string; steps: string[]; repo?: string };
/** `turn`: the owner's line it was laid out for. `task`: what it became. */
export type Laid = Plan & { turn?: string; task?: string };
export type Idea = {
  id: string; /** Moves with every change that is kept. */ rev: number; title: string; made: string; at: string;
  lines: Line[]; cards: Card[]; /** The card to look at now. */ now: number;
  /** Only the last one can still be handed over. */ plans: Laid[];
  /** The last question got no answer, and why. */ failed?: string;
};
/** A talk in the list. `kinds`: what its cards are. */
export type IdeaHead = Pick<Idea, "id" | "rev" | "title" | "made" | "at"> & { /** The last one it became. */ task?: string; kinds: Block["type"][]; /** Something they typed has no answer yet. */ waits?: true };

/** What the owner does. `stop`, `call` and `hang` pass through to the primary and are never kept. */
export type OwnerOp =
  | { op: "say"; line: { id: string; text: string } & Picked }
  /** Leave the question that is being answered, and take back a plan that is about to be handed over. */
  | { op: "stop" }
  /** Hand the last plan over. The primary waits some seconds before it does (`busy: "give"`). */
  | { op: "give" }
  | { op: "drop" }
  /** Takes `drop` back. */
  | { op: "back" }
  | { op: "call"; call: string; sdp: string }
  | { op: "hang"; call: string };
/** What the primary does. */
export type HostOp =
  | { op: "said"; line: Line }
  /** The whole board as it is now. */
  | { op: "cards"; cards: Card[]; now: number; title?: string }
  | { op: "planned"; plan: Plan }
  | { op: "given"; task: string }
  | { op: "failed"; text: string }
  /** Passing, never kept: what it is doing, the other end of a call, the end of one. `why`: only when it did not end by itself. */
  | { op: "busy"; busy: Busy }
  | { op: "answer"; call: string; sdp: string }
  | { op: "over"; call: string; why?: string };
export type Busy = "" | "think" | "look" | "plan" | "give";
export type IdeaOp = OwnerOp | HostOp;
/** On an owner's socket that asked for them (`&ideas=1`). `rev`: the talk's after `ops`; absent when nothing in them is kept. */
export type IdeaFrame = { id: string; rev?: number; at: string; ops: IdeaOp[] };

export const IDEA_ID = /^[\w-]{8,64}$/;
export const LINE_MAX = 4000, SDP_MAX = 20_000, CARDS_MAX = 24;
/** A talk of some hours. The oldest words go first; the cards stay. */
const LINES_MAX = 1500, OPS_MAX = 40, PLANS_MAX = 20;
const KEPT = new Set<IdeaOp["op"]>(["say", "drop", "back", "said", "cards", "planned", "given", "failed"]);
/** Whether it changes the talk. */
export const isKept = (o: IdeaOp) => KEPT.has(o.op);
/** What the primary has to hear of. */
export const isForHost = (o: IdeaOp) => o.op === "say" || o.op === "stop" || o.op === "give" || o.op === "drop" || o.op === "back" || o.op === "call" || o.op === "hang";

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});
const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const id = (v: unknown) => (typeof v === "string" && IDEA_ID.test(v) ? v : "");
const readPlan = (v: unknown): Plan | null => {
  const p = obj(v), title = str(p.title, 80), detail = str(p.detail, 8000), repo = str(p.repo, 120);
  const steps = (Array.isArray(p.steps) ? p.steps : []).map((s) => str(s, 200)).filter(Boolean).slice(0, 12);
  return title && steps.length ? { title, detail, steps, ...(repo ? { repo } : {}) } : null;
};
/** Those that can be drawn, at most CARDS_MAX: the first ones make room for later ones, except the ideas. */
export function readCards(v: unknown): Card[] {
  const all = (Array.isArray(v) ? v : []).flatMap((c): Card[] => {
    const b = readBlock(c), turn = id(obj(c).turn);
    return b && b.type !== "sources" && b.type !== "next" ? [turn ? { ...b, turn } : b] : [];
  });
  while (all.length > CARDS_MAX) all.splice(Math.max(0, all.findIndex((c) => c.type !== "ideas")), 1);
  return all;
}

function readOwner(o: Record<string, unknown>): OwnerOp | null {
  const call = id(o.call);
  switch (o.op) {
    case "say": { const l = obj(o.line), key = id(l.id), text = str(l.text, LINE_MAX); return key && text ? { op: "say", line: { id: key, text, ...picked(l) } } : null; }
    case "stop": case "give": case "drop": case "back": return { op: o.op };
    case "call": return call && typeof o.sdp === "string" && o.sdp.startsWith("v=0") && o.sdp.length <= SDP_MAX ? { op: "call", call, sdp: o.sdp } : null;
    case "hang": return call ? { op: "hang", call } : null;
    default: return null;
  }
}
function readHost(o: Record<string, unknown>): HostOp | null {
  const call = id(o.call);
  switch (o.op) {
    case "said": {
      const l = obj(o.line), key = id(l.id), re = id(l.re), text = str(l.text, LINE_MAX), at = str(l.at, 40);
      return key && text && !Number.isNaN(Date.parse(at)) ? { op: "said", line: { id: key, at, who: l.who === "me" ? "me" : "noob", text, ...(l.spoken === true ? { spoken: true as const } : {}), ...(re ? { re } : {}), ...picked(l) } } : null;
    }
    case "cards": {
      const cards = readCards(o.cards), title = str(o.title, 60);
      return { op: "cards", cards, now: Math.max(0, Math.min(cards.length - 1, Math.trunc(Number(o.now)) || 0)), ...(title ? { title } : {}) };
    }
    case "planned": { const plan = readPlan(o.plan); return plan ? { op: "planned", plan } : null; }
    case "given": return typeof o.task === "string" && /^T-[A-Z]?\d{4,}$/.test(o.task) ? { op: "given", task: o.task } : null;
    case "failed": { const text = str(o.text, 300); return text ? { op: "failed", text } : null; }
    case "busy": return { op: "busy", busy: o.busy === "think" || o.busy === "look" || o.busy === "plan" || o.busy === "give" ? o.busy : "" };
    case "answer": return call && typeof o.sdp === "string" && o.sdp.length <= SDP_MAX ? { op: "answer", call, sdp: o.sdp } : null;
    case "over": { const why = str(o.why, 300); return call ? { op: "over", call, ...(why ? { why } : {}) } : null; }
    default: return null;
  }
}
/** A request's changes, or null when one of them is not in order: then none is taken. */
export function readOps(v: unknown, who: "owner" | "host"): IdeaOp[] | null {
  if (!Array.isArray(v) || !v.length || v.length > OPS_MAX) return null;
  const out = v.map((x) => (who === "owner" ? readOwner(obj(x)) : readHost(obj(x))));
  return out.every((x) => x !== null) ? (out as IdeaOp[]) : null;
}

const clip = (s: string, max: number) => { const all = [...s.replace(/\s+/g, " ").trim()]; return all.length > max ? `${all.slice(0, max - 1).join("")}…` : all.join(""); };
export const newIdea = (id: string, at: string): Idea => ({ id, rev: 0, title: "", made: at, at, lines: [], cards: [], now: 0, plans: [] });

/** What the owner typed and no answer has covered. One names the last line it is for: the next question may have come before it. */
export function unanswered(lines: Line[]): Line[] {
  const last = lines.findLastIndex((l) => l.who === "noob"), re = lines.findIndex((l) => l.id === lines[last]?.re);
  return lines.slice((re < 0 ? last : re) + 1).filter((l) => l.who === "me" && !l.spoken);
}

/** The talk after `ops`; the same one when they change nothing (a repeated line, only passing ones). */
export function applyIdea(was: Idea, ops: IdeaOp[], at: string): Idea {
  let x = was;
  const say = (line: Line) => {
    if (x.lines.some((l) => l.id === line.id)) return;
    let to = x.lines.length;
    // Words from a call arrive some seconds late: what was typed meanwhile came after them.
    if (line.spoken) for (let l; (l = x.lines[to - 1]) && l.who === "me" && !l.spoken && l.at > line.at; ) to--;
    x = { ...x, lines: x.lines.toSpliced(to, 0, line).slice(-LINES_MAX), title: x.title || clip(line.text, 24), failed: undefined };
  };
  for (const o of ops) switch (o.op) {
    case "say": say({ id: o.line.id, at, who: "me", text: o.line.text, ...picked(o.line) }); break;
    case "said": say(o.line); break;
    case "cards": x = { ...x, cards: o.cards, now: o.now, title: o.title || x.title }; break;
    // one that became a task stays, one that did not makes room for the next
    case "planned": x = { ...x, plans: [...x.plans.filter((p) => p.task), { ...o.plan, turn: x.lines.findLast((l) => l.who === "me")?.id }].slice(-PLANS_MAX), failed: undefined }; break;
    case "given": x = { ...x, plans: x.plans.map((p, i, all) => (i === all.length - 1 ? { ...p, task: o.task } : p)), failed: undefined }; break;
    case "failed": x = { ...x, failed: o.text }; break;
    case "drop": case "back": x = { ...x }; break; // the store hides it and brings it back
  }
  return x === was ? was : { ...x, rev: was.rev + 1, at: ops.some((o) => o.op === "say" || o.op === "said") ? at : was.at };
}

export const headOf = (x: Idea): IdeaHead => { const task = x.plans.findLast((p) => p.task)?.task; return { id: x.id, rev: x.rev, title: x.title, made: x.made, at: x.at, ...(task ? { task } : {}),
  kinds: [...new Set(x.cards.map((c) => c.type))], ...(unanswered(x.lines).length ? { waits: true as const } : {}) }; };
