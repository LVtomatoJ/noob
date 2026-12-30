// Ideas (docs/ideas.md): the talks, one row each, and their three routes. What a talk is and how it changes stands in
// app/ideas.ts; here is where it is kept, who may change it and who hears of it. A primary without a Worker has the same
// routes over files (src/idea-store.ts).
import { type Idea, type IdeaFrame, type IdeaHead, type IdeaOp, IDEA_ID, SDP_MAX, applyIdea, headOf, isForHost, isKept, newIdea, readOps } from "../../app/ideas";
import type { FilesSql } from "./files";
import { readObject } from "./request";

/** `gone`: when the owner dropped it. */
export type Kept = { idea: Idea; gone: number | null };
export type IdeaStore = {
  /** Without those dropped, the last one spoken in first, at most LIST. */
  list(): IdeaHead[];
  get(id: string): Kept | null;
  put(now: Kept, was: Kept | null): void;
  /** Deletes those dropped before `t`. */
  purge(t: number): void;
};
export type IdeaPlace = {
  store: IdeaStore;
  /** Why the primary cannot be told of these now; null when it can. */
  refuses(ops: IdeaOp[]): { error: string; status: number } | null;
  /** To the primary. */
  tell(id: string, ops: IdeaOp[]): void;
  /** To the owner's open apps. */
  show(frame: IdeaFrame): void;
};

export const LIST = 100;
/** A talk as JSON, in bytes: a row holds at most 2 MB, its head included. */
export const TALK_MAX = 1_900_000;
const BODY_MAX = 1_000_000, KEEP_DROPPED_MS = 7 * 86_400_000;
/** A frame on the primary's socket: the other end of a call with its line ends escaped. */
export const PASS_MAX = 2 * SDP_MAX;

export function initIdeasSchema(sql: FilesSql) {
  // one index for the list (`gone` is null, by `at`) and for deleting what was dropped long ago
  sql.exec(`CREATE TABLE IF NOT EXISTS ideas (id TEXT PRIMARY KEY, at TEXT, gone INTEGER, head TEXT, json TEXT);
    CREATE INDEX IF NOT EXISTS ideas_list ON ideas (gone, at);`);
}
const parse = <T>(v: unknown): T | null => { try { return JSON.parse(String(v)) as T; } catch { return null; } };
export const ideaTable = (sql: FilesSql): IdeaStore => ({
  list: () => sql.exec("SELECT head FROM ideas WHERE gone IS NULL ORDER BY at DESC LIMIT ?", LIST).toArray().flatMap((r) => parse<IdeaHead>(r.head) ?? []),
  get(id) {
    const r = sql.exec("SELECT gone, json FROM ideas WHERE id = ?", id).toArray()[0], idea = r && parse<Idea>(r.json);
    return idea ? { idea, gone: r.gone as number | null } : null;
  },
  put({ idea, gone }, was) {
    const head = JSON.stringify(headOf(idea)), text = JSON.stringify(idea);
    // Cloudflare bills an index entry as a row, and any UPDATE that names its columns rewrites it (measured: 1 row, else 2, a new talk 3)
    if (was && was.gone === gone && was.idea.at === idea.at) sql.exec("UPDATE ideas SET head = ?, json = ? WHERE id = ?", head, text, idea.id);
    else sql.exec(`INSERT INTO ideas (id, at, gone, head, json) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (id) DO UPDATE SET at = excluded.at, gone = excluded.gone, head = excluded.head, json = excluded.json`, idea.id, idea.at, gone, head, text);
  },
  purge: (t) => void sql.exec("DELETE FROM ideas WHERE gone < ?", t),
});

const bytes = (v: unknown) => new TextEncoder().encode(JSON.stringify(v)).length;
/** The oldest words go before the talk outgrows its row; its cards and the last words stay. */
function fit(x: Idea): Idea {
  let over = bytes(x) - TALK_MAX, cut = 0;
  while (over > 0 && cut < x.lines.length - 1) over -= bytes(x.lines[cut++]) + 1;
  return cut ? { ...x, lines: x.lines.slice(cut) } : x;
}

/** What one side did. No `await` in here: two requests never mix, and what is kept is always passed on too. */
export function changeIdea(place: IdeaPlace, who: "owner" | "host", id: string, ops: IdeaOp[]): { ok: true; rev: number } | { error: string; status: number } {
  const no = who === "owner" ? place.refuses(ops.filter(isForHost)) : null;
  if (no) return no;
  const had = place.store.get(id), at = new Date().toISOString();
  const has = (...kinds: IdeaOp["op"][]) => ops.some((o) => kinds.includes(o.op));
  // one that was dropped is not there, except to take that back
  if (had ? had.gone !== null && !has("drop", "back") : who !== "owner" || !has("say", "call")) return { error: "no such talk", status: 404 };
  const was = had?.idea ?? newIdea(id, at);
  // a request that was sent again brings the same words
  const fresh = ops.filter((o) => (o.op !== "say" && o.op !== "said") || !was.lines.some((l) => l.id === o.line.id));
  const idea = applyIdea(was, fresh, at), changed = idea !== was;
  const hides = fresh.findLast((o) => o.op === "drop" || o.op === "back")?.op;
  if (hides === "drop") place.store.purge(Date.now() - KEEP_DROPPED_MS);
  // a call makes the talk too: the primary's first words have to find it
  if (changed || !had) place.store.put({ idea: fit(idea), gone: hides === "drop" ? Date.now() : hides === "back" ? null : had?.gone ?? null }, had);
  const shown = fresh.filter((o) => o.op !== "call"); // this device's end of the line is for the primary alone
  if (shown.length) place.show({ id, ...(changed ? { rev: idea.rev } : {}), at, ops: shown });
  const told = who === "owner" ? fresh.filter(isForHost) : [];
  if (told.length) place.tell(id, told);
  return { ok: true, rev: idea.rev };
}

/** What came over the primary's socket, when all of it only passes; null for anything else. */
export function passing(v: unknown): IdeaFrame | null {
  const { id, ops: given } = (v && typeof v === "object" ? v : {}) as { id?: unknown; ops?: unknown }, ops = readOps(given, "host");
  return typeof id === "string" && IDEA_ID.test(id) && ops && !ops.some(isKept) ? { id, at: new Date().toISOString(), ops } : null;
}

const json = (d: unknown, status = 200) => Response.json(d, { status });
/** `who`: an owner's session or the machine key. Whoever may do neither must not get here. */
export async function handleIdeas(req: Request, url: URL, who: "owner" | "host", place: IdeaPlace): Promise<Response | null> {
  if (url.pathname === "/api/ideas" && req.method === "GET") return json({ ideas: place.store.list().filter((h) => h.rev) }); // a call without a word is no talk yet
  if (url.pathname === "/api/ideas/get" && req.method === "GET") {
    const id = url.searchParams.get("id") ?? "", kept = IDEA_ID.test(id) ? place.store.get(id) : null;
    return kept && kept.gone === null ? json(kept.idea) : json({ error: "no such talk" }, 404);
  }
  if (url.pathname !== "/api/ideas" || req.method !== "POST") return null;
  if (Number(req.headers.get("content-length")) > BODY_MAX) return json({ error: "too large" }, 413);
  const text = await req.text().catch(() => "");
  if (text.length > BODY_MAX) return json({ error: "too large" }, 413);
  const { id, ops: given } = await readObject(text) ?? {}, ops = readOps(given, who);
  if (typeof id !== "string" || !IDEA_ID.test(id) || !ops) return json({ error: "id and ops required" }, 400);
  const r = changeIdea(place, who, id, ops);
  return "ok" in r ? json(r) : json({ error: r.error }, r.status);
}
