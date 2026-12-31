// The talks of Ideas on this device: the list, the one that is open, and what the owner does in it. Read once, then kept
// current by the server's frames; read again only after a change was missed (docs/ideas.md).
import { cleanup, effect, lifecycle, signal, untracked } from "nsh";
import type { Block } from "./blocks";
import { L } from "./i18n";
import { applyIdea, type Busy, type Card, headOf, type HostOp, type Idea, type IdeaFrame, type IdeaHead, isKept, type Line, LINE_MAX, newIdea, type OwnerOp, type Picked, readCards, unanswered } from "./ideas";
import type { Hub } from "./look";
import { failure } from "./parts";

export type Talk = {
  id: string;
  /** What is known of it; null until it was read. A new one reads as an empty talk. */
  idea: () => Idea | null;
  /** Why it could not be read. */
  error: () => string | null;
  /** Reads it again where that failed. */
  load: () => void;
  /** What Noob is doing for it now: "think" from the moment the owner spoke until the answer. */
  busy: () => Busy;
  /** Shows at once and leaves at once. `pick`: who is to answer, if not the usual model. */
  say: (text: string, pick?: Picked) => void;
  /** Said, but not with the server yet. */
  unsent: () => { id: string; text: string; failed: boolean }[];
  again: (id: string) => void;
  /** Leaves the question that is being answered, and takes back a plan that is about to be handed over. */
  stop: () => void;
  /** Hands the last plan over: `busy()` is "give" until it is a task, the first seconds of which `stop` takes it back. */
  give: () => void;
  /** False when it did not arrive. */
  send: (ops: OwnerOp[]) => Promise<boolean>;
  /** What only passes: the other end of a call, its end. */
  hear: (hears: (op: HostOp) => void) => () => void;
};
export type Ideas = {
  /** The last one spoken in first; null until it was read. */
  list: () => IdeaHead[] | null;
  /** Why the list could not be read, or a talk not deleted. */
  error: () => string | null;
  /** Reads it when there is a reason to. Called from the page or the effect that shows it: until that goes away it is in use, and read again when the socket is back. */
  load: () => void;
  /** An id for a new talk. It is nowhere until something is said in it: until then it is the same one, with what was written there. */
  fresh: () => string;
  /** What the owner said in any talk that has not arrived. */
  unsent: () => string[];
  /** One for each id while the app runs. Called from the page or the effect that shows it, as `load` is. */
  talk: (id: string) => Talk;
  /** Gone at once; `back` for some seconds. */
  drop: (id: string) => void;
  dropped: () => IdeaHead | null;
  back: () => void;
  /** This session ends: what is on its way leaves. */
  flush: () => Promise<unknown>;
};

type Timer = ReturnType<typeof setTimeout>;
type Said = { id: string; text: string; pick?: Picked; /** "there": the server has it, the talk as it is known here does not yet. */ state: "new" | "going" | "there" | "failed" };
/** An answer that takes longer than this does not come any more. */
const BUSY_MS = 5 * 60_000;
const BACK_MS = 6000, LIST_MAX = 100;
/** Lines in one request; the server takes 40. */
const BATCH = 20;
const now = () => new Date().toISOString();

/** Where a long text may be broken, the best first: a paragraph, a line, a sentence, a word. A dot inside a number or an address ends nothing. */
const ENDS = [/\n\s*\n/g, /\n/g, /[。！？；][”’」』）】]*|[.!?;][)\]"'”’]*(?=\s)/g, /\s/g];
/** So far back from the limit an end is looked for: further, and a long text would become many more lines. */
const BACK = 1000;
/** A text as lines the server takes whole: it would cut a longer one. */
function parted(text: string): string[] {
  const parts: string[] = [];
  let rest = text.trim();
  while (rest.length > LINE_MAX) {
    const tail = rest.slice(LINE_MAX - BACK, LINE_MAX + 1);
    let at = -1;
    for (const end of ENDS) if (at < 0) at = Math.max(-1, ...[...tail.matchAll(end)].map((m) => m.index + m[0].trimEnd().length).filter((n) => n <= BACK));
    // nowhere: cut, but not through a character
    const cut = at >= 0 ? LINE_MAX - BACK + at : LINE_MAX - (/[\uD800-\uDBFF]/.test(rest[LINE_MAX - 1]) ? 1 : 0);
    parts.push(rest.slice(0, cut).trimEnd());
    rest = rest.slice(cut).trimStart();
  }
  return rest ? [...parts, rest] : parts;
}

/** The server passes on what the primary sent. A card this app cannot draw is left out, and the one to look at stays the same. */
function tidy<T extends { cards: Card[]; now: number }>(x: T): T {
  const drawn = (Array.isArray(x.cards) ? x.cards : []).map((c) => readCards([c])[0]), cards = drawn.filter((c) => !!c);
  return { ...x, cards, now: Math.max(0, Math.min(cards.length - 1, drawn.slice(0, x.now).filter((c) => !!c).length)) };
}
/** How long an answer to what the owner typed may still come. */
const waits = (x: Idea | null) => {
  const l = x && unanswered(x.lines).at(-1);
  return !l || x.failed ? 0 : Math.max(0, Math.min(BUSY_MS, Date.parse(l.at) + BUSY_MS - Date.now()));
};

function createTalk(hub: Hub, id: string, known: Idea | null, post: (id: string, ops: OwnerOp[]) => Promise<boolean>, changed: (x: Idea) => void) {
  const idea = signal(known), error = signal<string | null>(null), busy = signal<Busy>(""), said = signal<Said[]>([]);
  const ears = new Set<(op: HostOp) => void>();
  /** How many pages show it. */
  let users = 0;
  let stale = !known, reading = false, missed = false, closed = false;
  /** Something of it left this device: it may be on the server, whatever became of the answer. */
  let left = !known;
  let quiet: Timer | undefined;
  /** What is on its way: a `stop` leaves after it. */
  let sending: Promise<unknown> = Promise.resolve();

  const send = (ops: OwnerOp[]) => { left = true; return post(id, ops); };
  const work = (what: Busy, ms = BUSY_MS) => { clearTimeout(quiet); busy.set(what); if (what) quiet = setTimeout(() => busy.set(""), ms); };
  const rest = () => { if (!untracked(said).some((l) => l.state !== "failed")) work(""); };

  function show(x: Idea) {
    idea.set(x);
    // A line that turns up in the talk has arrived, also when the answer to its request got lost.
    const has = new Set(x.lines.map((l) => l.id));
    if (untracked(said).some((l) => has.has(l.id))) said.update((ls) => ls.filter((l) => !has.has(l.id)));
    changed(x);
    leaves();
  }

  async function read() {
    reading = true; missed = stale = false;
    const r = await hub.api("GET", `/api/ideas/get?id=${encodeURIComponent(id)}`);
    reading = false;
    if (closed) return;
    const was = untracked(idea);
    if (r.ok && r.data.id === id) {
      const x = tidy(r.data as Idea);
      error.set(null);
      if (!was || x.rev >= was.rev) {
        const doing = untracked(busy), last = x.plans.at(-1);
        show(x);
        const ms = waits(x);
        if (!ms) { if (doing !== "give" || !last || last.task || x.failed) rest(); } else if (!doing) work("think", ms);
      }
    } else if (!was || was.rev) { // a new one is nowhere until its first line has arrived
      stale = true;
      if (r.status === 404) error.set(L("This talk is no longer there", "这段想法已经不在了")); else if (!was) error.set(failure(r));
    }
    if (missed) await read();
  }
  /** Something was missed. A talk nobody looks at is read when it is opened again. */
  const refresh = () => { if (reading) missed = true; else if (users) void read(); else stale = true; };

  /** The lines leave in their order: none before the ones ahead of it have arrived. */
  function leaves() {
    const all = untracked(said), next = all.filter((l) => l.state === "new").slice(0, BATCH);
    if (closed || !next.length || all.some((l) => l.state === "going")) return;
    const ids = new Set(next.map((l) => l.id));
    said.set(all.map((l) => (ids.has(l.id) ? { ...l, state: "going" } : l)));
    sending = send(next.map((l) => ({ op: "say", line: { id: l.id, text: l.text, ...l.pick } }))).then((ok) => {
      if (closed || !untracked(said).some((l) => ids.has(l.id))) return leaves();
      said.update((ls) => ls.map((l) => (ids.has(l.id) ? { ...l, state: ok ? "there" : "failed" } : !ok && l.state === "new" ? { ...l, state: "failed" } : l)));
      if (ok) leaves(); else if (!waits(untracked(idea))) rest();
    });
  }
  const retry = () => said.update((ls) => ls.map((l) => (l.state === "failed" ? { ...l, state: "new" } : l)));

  /** A request without a line of its own: `failed` says that it did not arrive. */
  const ask = (op: OwnerOp, doing: Busy) => {
    work(doing);
    idea.update((x) => x && { ...x, failed: undefined });
    return (sending = sending.then(() => send([op])).then((ok) => {
      if (ok || closed) return;
      work("");
      idea.update((x) => x && { ...x, failed: L("Not sent. Try again.", "没有发出去，请再试一次") });
    }));
  };

  const talk: Talk = {
    id, idea, error, busy,
    load: () => { if (stale && !reading) void read(); },
    say: (text, pick) => {
      const parts = parted(text);
      if (!parts.length) return;
      retry();
      said.update((ls) => [...ls, ...parts.map((part) => ({ id: crypto.randomUUID(), text: part, pick, state: "new" as const }))]);
      work("think");
      leaves();
    },
    unsent: () => said().map((l) => ({ id: l.id, text: l.text, failed: l.state === "failed" })),
    again: (line) => { if (!untracked(said).some((l) => l.id === line && l.state === "failed")) return; retry(); work("think"); leaves(); },
    stop: () => void ask({ op: "stop" }, ""),
    give: () => { if (!untracked(busy)) void ask({ op: "give" }, "give"); },
    send,
    hear: (hears) => { ears.add(hears); return () => void ears.delete(hears); },
  };
  return {
    talk, idea,
    use: () => { users++; cleanup(() => { users--; }); talk.load(); },
    /** The socket is back: what came meanwhile is not here. */
    reopened: () => { if (left) refresh(); },
    hear: (f: IdeaFrame) => {
      const was = untracked(idea), newer = f.rev !== undefined && f.rev > (was?.rev ?? -1);
      if (newer) {
        if (was && f.rev === was.rev + 1) show(applyIdea(was, f.ops.map((o) => (o.op === "cards" ? tidy(o) : o)), f.at)); else refresh();
      }
      for (const o of f.ops) {
        if (o.op === "busy" || o.op === "answer" || o.op === "over") { if (o.op === "busy") work(o.busy); for (const hears of [...ears]) hears(o); }
        else if (!newer) continue;
        else if (o.op === "say") work("think");
        else if (o.op === "planned" || o.op === "given" || o.op === "failed" || (o.op === "said" && o.line.who === "noob" && !(o.line.spoken && untracked(busy) === "look"))) rest(); // on a call it speaks while it looks
      }
    },
    /** What has not reached the server yet. */
    waiting: () => untracked(said).filter((l) => l.state !== "there").map((l) => l.text),
    flush: () => sending,
    close: () => { closed = true; clearTimeout(quiet); },
  };
}

/** A row as a talk, as far as a row knows: enough for `applyIdea` to say what the next one is. It may have a plan that becomes a task. */
const asIdea = (h: IdeaHead): Idea => ({ ...newIdea(h.id, h.made), rev: h.rev, title: h.title, at: h.at, plans: [...(h.task ? [{ title: "", detail: "", steps: [], task: h.task }] : []), { title: "", detail: "", steps: [] }],
  lines: [{ id: "", at: h.at, who: h.waits ? "me" : "noob", text: "" } satisfies Line], cards: h.kinds.map((type) => ({ type }) as Block) });

export function createIdeas(hub: Hub): Ideas {
  const list = signal<IdeaHead[] | null>(null), error = signal<string | null>(null), dropped = signal<IdeaHead | null>(null);
  const talks = new Map<string, ReturnType<typeof createTalk>>(), made = new Set<string>();
  /** Dropped, here or on another device: an answer that still comes does not bring its row back. */
  const hidden = new Set<string>();
  let users = 0, stale = true, reading = false, missed = false;
  /** What changed while the list was being read, which it may not have. */
  let late: IdeaFrame[] = [];
  let undo: Timer | undefined, leaving: Promise<boolean> = Promise.resolve(true);

  const put = (x: IdeaHead) => { if (!hidden.has(x.id)) list.update((l) => l && [x, ...l.filter((y) => y.id !== x.id)].sort((a, b) => b.at.localeCompare(a.at)).slice(0, LIST_MAX)); };
  const hide = (id: string) => { hidden.add(id); list.update((l) => l && l.filter((x) => x.id !== id)); };

  async function read() {
    if (reading) { missed = true; return; }
    reading = true; missed = stale = false;
    const r = await hub.api("GET", "/api/ideas");
    reading = false;
    const came = late;
    late = [];
    if (!r.ok || !Array.isArray(r.data.ideas)) { stale = true; error.set(failure(r)); return; }
    error.set(null);
    list.set((r.data.ideas as IdeaHead[]).filter((x) => !hidden.has(x.id)));
    came.forEach(row);
    if (missed) await read();
  }
  /** Keeps the list current without asking. */
  function row(f: IdeaFrame) {
    if (f.rev === undefined) return;
    if (reading) late.push(f);
    const all = untracked(list), was = all?.find((x) => x.id === f.id);
    if (was && f.rev <= was.rev) return;
    const back = f.ops.findLastIndex((o) => o.op === "back"), gone = f.ops.findLastIndex((o) => o.op === "drop");
    if (gone > back) return hide(f.id);
    if (back >= 0) hidden.delete(f.id);
    if (!all) return;
    if (was || f.rev === 1) put({ ...headOf(applyIdea(was ? asIdea(was) : newIdea(f.id, f.at), f.ops, f.at)), rev: f.rev });
    else if (back >= 0) { if (users) void read(); else stale = true; }
  }
  function hear(f: IdeaFrame) { talks.get(f.id)?.hear(f); row(f); }
  hub.ideaFrames.add(hear);

  const post = async (id: string, ops: OwnerOp[]) => {
    const r = await hub.api("POST", "/api/ideas", { id, ops });
    // Its own frame may come later, or not at all while the socket is down.
    if (r.ok && Number.isInteger(r.data.rev) && ops.some(isKept)) hear({ id, rev: r.data.rev as number, at: now(), ops: ops.filter(isKept) });
    return r.ok;
  };
  const undoable = (x: IdeaHead) => { error.set(null); hide(x.id); dropped.set(x); clearTimeout(undo); undo = setTimeout(() => dropped.set(null), BACK_MS); };

  effect(() => {
    if (!hub.opened()) return;
    untracked(() => {
      if (users) void read(); else stale = true;
      for (const t of talks.values()) t.reopened();
    });
  });
  const flush = () => Promise.all([...talks.values()].map((t) => t.flush()));
  effect(() => { if (lifecycle() !== "active") void flush(); });
  cleanup(() => { hub.ideaFrames.delete(hear); clearTimeout(undo); for (const t of talks.values()) t.close(); });

  return {
    list, error, dropped, flush,
    load: () => { users++; cleanup(() => { users--; }); if (stale) void read(); },
    fresh: () => {
      const last = [...made].at(-1);
      if (last && !untracked(() => talks.get(last)?.idea()?.rev)) return last;
      const id = crypto.randomUUID(); made.add(id); return id;
    },
    unsent: () => [...talks.values()].flatMap((t) => t.waiting()),
    talk: (id) => {
      let t = talks.get(id);
      if (!t) talks.set(id, (t = createTalk(hub, id, made.has(id) ? newIdea(id, now()) : null, post, (x) => { if (x.rev) put(headOf(x)); })));
      t.use();
      return t.talk;
    },
    drop: (id) => {
      const known = untracked(() => talks.get(id)?.idea()), x = untracked(list)?.find((h) => h.id === id) ?? (known ? headOf(known) : null);
      if (!x) return;
      undoable(x);
      leaving = post(id, [{ op: "drop" }]).then((ok) => {
        if (ok) return true;
        hidden.delete(id);
        put(x);
        if (untracked(dropped)?.id === id) dropped.set(null);
        error.set(L("Not deleted: can’t reach the server", "没有删掉：连不上服务器"));
        return false;
      });
    },
    back: () => {
      const x = untracked(dropped);
      if (!x) return;
      clearTimeout(undo);
      error.set(null);
      dropped.set(null);
      hidden.delete(x.id);
      put({ ...x, rev: x.rev + 1 }); // newer than the drop, whose answer may still come
      void leaving.then(async (gone) => {
        if (!gone || (await post(x.id, [{ op: "back" }]))) return;
        undoable(x);
        error.set(L("Not brought back: can’t reach the server", "没有恢复：连不上服务器"));
      });
    },
  };
}
