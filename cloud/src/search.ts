// Full-text search for messages and uploaded reports (SQLite FTS5 in the Durable Object, and shared helpers for the local server).
//
// Why custom CJK unigrams + bigrams over FTS5 unicode61 (instead of SQLite's built-in trigram tokenizer):
//   - Trigram needs >= 3 characters per query term, so 1- or 2-character Chinese queries ("登", "登录") cannot use the
//     index and fall back to a full scan of every row (rows_read is billed per row).
//   - Storing deduplicated ASCII/Unicode words plus CJK unigrams and overlapping bigrams in a contentless FTS5 table
//     (`content='', contentless_delete=1, detail=none`) lets 1-char, 2-char, and longer CJK/English queries hit the
//     index directly, supports ORDER BY rowid DESC LIMIT N without a temp sort, and keeps ~72 bytes/message (~360 KB
//     for 5,000 messages) instead of duplicating raw text.
import { attachmentName, docTitle } from "../../app/files";

export interface SearchSql {
  exec(query: string, ...bindings: any[]): { toArray(): any[] };
}

export type SearchMessage = { id: string; ts: string; from: string; text: string; ref?: string; channel?: string };
export type SearchReport = { path: string; title: string; line: string; ts: string };
export type SearchResult = { messages: SearchMessage[]; reports: SearchReport[] };
export type BackfillCursor = { before: number; done?: boolean; day?: string; steps?: number };

export const REPORT_INDEX_BYTES = 8_192;
export const BACKFILL_BATCH = 50;
/** Cap background backfill (triggered by appends) per UTC day so an existing hub finishes over a few days without
 *  eating the free-plan write allowance (51 billed rows a step × 20 = ~1,000 rows a day). */
export const BACKFILL_DAILY_STEPS = 20;
const RESULT_LIMIT = 20;

const CJK_CHAR = /[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af\uf900-\ufaff]/;
const SEG_RE = /[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af\uf900-\ufaff]+|(?:(?![\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af\uf900-\ufaff])[\p{L}\p{N}])+/gu;

export const normText = (s: string) => s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
export const queryWords = (q: string) => normText(q.slice(0, 200)).trim().split(/\s+/).filter(Boolean);
export const textHasAll = (text: string, words: string[]) => {
  if (!words.length) return false;
  const low = normText(text);
  return words.every((w) => low.includes(w));
};

/** Best matching line for a snippet: prefers the line hitting the most query words (and body lines over `# ` headings on reports). */
export function matchLine(text: string, words: string[], skipHeading = false): string {
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  let best = "", score = -1;
  for (const l of lines) {
    const low = normText(l);
    const hits = words.filter((w) => low.includes(w)).length;
    if (!hits) continue;
    const s = hits * 2 + (skipHeading && /^#\s/.test(l) ? 0 : 1);
    if (s > score) { score = s; best = l; if (s === words.length * 2 + 1) break; }
  }
  return (best || lines.find((l) => !skipHeading || !/^#\s/.test(l)) || lines[0] || "").slice(0, 200);
}

/** Space-separated deduplicated tokens for FTS5: words as-is, plus CJK unigrams and overlapping bigrams. */
export function ftsTokens(text: string, maxChars = 4000, maxTokens = 400): string {
  const seen = new Set<string>();
  for (const m of text.slice(0, maxChars).toLowerCase().matchAll(SEG_RE)) {
    const w = m[0];
    if (!CJK_CHAR.test(w[0]!)) {
      seen.add(w);
      if (seen.size >= maxTokens) break;
      continue;
    }
    for (let i = 0; i < w.length && seen.size < maxTokens; i++) {
      seen.add(w[i]!);
      if (i + 1 < w.length && seen.size < maxTokens) seen.add(w.slice(i, i + 2));
    }
    if (seen.size >= maxTokens) break;
  }
  return [...seen].join(" ");
}

/** Safe FTS5 MATCH expression: every piece is quoted (never interprets AND/OR/NOT/punctuation); ASCII >= 3 chars prefix-matches. */
export function ftsQuery(q: string): string {
  const parts: string[] = [];
  for (const m of q.slice(0, 200).toLowerCase().matchAll(SEG_RE)) {
    const w = m[0];
    if (!CJK_CHAR.test(w[0]!)) { parts.push(w.length >= 3 ? `"${w}"*` : `"${w}"`); continue; }
    if (w.length === 1) parts.push(`"${w}"`);
    else for (let i = 0; i < w.length - 1; i++) parts.push(`"${w.slice(i, i + 2)}"`);
  }
  return [...new Set(parts)].slice(0, 24).join(" AND ");
}

/** Login links carry one-time auth URLs and daemon chatter is internal; everything else the owner sees is searchable. */
export const isSearchableEvent = (e: { kind?: unknown; text?: unknown } | null | undefined): boolean =>
  !!e && e.kind !== "login" && e.kind !== "daemon" && typeof e.text === "string" && !!e.text.trim();

export const isTextReport = (name: string, type = ""): boolean =>
  /\.(md|markdown|txt)$/i.test(name) || /^text\/(markdown|x-markdown|plain)\b/i.test(type);

/** First `REPORT_INDEX_BYTES` of a UTF-8 buffer (null for binary blobs containing NUL bytes). */
export function reportSample(buf: Uint8Array): string | null {
  const head = buf.subarray(0, REPORT_INDEX_BYTES);
  if (!head.length || head.includes(0)) return null;
  let s = new TextDecoder().decode(head);
  if (buf.length > REPORT_INDEX_BYTES) s = s.replace(/\uFFFD+$/, "");
  return s.trim() ? s : null;
}

export function initSearchSchema(sql: SearchSql) {
  sql.exec(`CREATE VIRTUAL TABLE IF NOT EXISTS events_fts USING fts5(body, tokenize='unicode61', content='', contentless_delete=1, detail=none);
    CREATE TABLE IF NOT EXISTS media_docs (seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, title TEXT NOT NULL, text TEXT NOT NULL, ts TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS media_docs_ts ON media_docs (ts);
    CREATE VIRTUAL TABLE IF NOT EXISTS media_docs_fts USING fts5(body, tokenize='unicode61', content='', contentless_delete=1, detail=none);`);
}

export function indexEvent(sql: SearchSql, seq: number, ev: { kind?: unknown; text?: unknown }) {
  if (!isSearchableEvent(ev)) return;
  const tok = ftsTokens(String(ev.text));
  if (tok) sql.exec("INSERT INTO events_fts (rowid, body) VALUES (?, ?)", seq, tok);
}

export function indexReport(sql: SearchSql, id: string, buf: Uint8Array, ts: string) {
  const text = reportSample(buf);
  if (!text) return;
  const title = docTitle(text) || attachmentName(id);
  const old = sql.exec("SELECT seq FROM media_docs WHERE id = ?", id).toArray()[0];
  if (old) sql.exec("DELETE FROM media_docs_fts WHERE rowid = ?", old.seq);
  const seq = Number(sql.exec("INSERT OR REPLACE INTO media_docs (id, title, text, ts) VALUES (?, ?, ?, ?) RETURNING seq", id, title, text, ts).toArray()[0]?.seq ?? 0);
  if (!seq) return;
  const tok = ftsTokens(`${title}\n${text}`, REPORT_INDEX_BYTES, 600);
  if (tok) sql.exec("INSERT INTO media_docs_fts (rowid, body) VALUES (?, ?)", seq, tok);
}

/** Snapshot the backfill watermark once before new appends begin, so fresh DBs skip backfill forever and existing DBs
 *  only walk rows strictly older than the first post-deploy append. */
export function ensureBackfillCursor(sql: SearchSql, getKv: (k: string) => any, setKv: (k: string, v: unknown) => void): BackfillCursor {
  const cur = getKv("events_fts_cursor") as BackfillCursor | null;
  if (cur) return cur;
  const hi = sql.exec("SELECT MAX(seq) AS hi FROM events").toArray()[0]?.hi;
  const next: BackfillCursor = hi == null ? { before: 0, done: true } : { before: Number(hi) + 1 };
  setKv("events_fts_cursor", next);
  return next;
}

/** Indexes up to `batch` pre-existing events newest-first in one transaction; returns how many rows were processed.
 *  Once done, never queries `events` again. */
export function backfillEvents(
  sql: SearchSql,
  tx: (fn: () => void) => void,
  getKv: (k: string) => any,
  setKv: (k: string, v: unknown) => void,
  opts: { batch?: number; dailyCap?: number; day?: string } = {},
): number {
  const cur = ensureBackfillCursor(sql, getKv, setKv);
  if (cur.done) return 0;
  const day = opts.day ?? new Date().toISOString().slice(0, 10);
  const steps = cur.day === day ? (cur.steps ?? 0) : 0;
  if (opts.dailyCap !== undefined && steps >= opts.dailyCap) return 0;
  const batch = opts.batch ?? BACKFILL_BATCH;
  const rows = sql.exec("SELECT seq, json FROM events WHERE seq < ? ORDER BY seq DESC LIMIT ?", cur.before, batch).toArray();
  tx(() => {
    for (const r of rows) {
      try { indexEvent(sql, Number(r.seq), JSON.parse(String(r.json))); } catch {}
    }
    const last = rows.length ? Number(rows[rows.length - 1].seq) : 0;
    const done = rows.length < batch || last <= 1;
    setKv("events_fts_cursor", done ? { before: 0, done: true } : { before: last, day, steps: steps + 1 });
  });
  return rows.length;
}

export function searchHub(sql: SearchSql, query: string): SearchResult {
  const words = queryWords(query), mq = ftsQuery(query);
  if (!words.length || !mq) return { messages: [], reports: [] };

  const messages: SearchMessage[] = [];
  const evIds = sql.exec("SELECT rowid FROM events_fts WHERE events_fts MATCH ? ORDER BY rowid DESC LIMIT 60", mq).toArray().map((r) => Number(r.rowid));
  if (evIds.length) {
    const rows = sql.exec(`SELECT seq, json FROM events WHERE seq IN (${evIds.map(() => "?").join(",")}) ORDER BY seq DESC`, ...evIds).toArray();
    for (const r of rows) {
      if (messages.length >= RESULT_LIMIT) break;
      let ev: any;
      try { ev = JSON.parse(String(r.json)); } catch { continue; }
      if (!isSearchableEvent(ev) || !textHasAll(ev.text, words)) continue;
      messages.push({ id: String(ev.id), ts: String(ev.ts), from: String(ev.from), text: matchLine(ev.text, words),
        ...(ev.ref ? { ref: String(ev.ref) } : {}), ...(ev.channel ? { channel: String(ev.channel) } : {}) });
    }
  }

  const reports: SearchReport[] = [];
  const docIds = sql.exec("SELECT rowid FROM media_docs_fts WHERE media_docs_fts MATCH ? ORDER BY rowid DESC LIMIT 40", mq).toArray().map((r) => Number(r.rowid));
  if (docIds.length) {
    const rows = sql.exec(`SELECT seq, id, title, text, ts FROM media_docs WHERE seq IN (${docIds.map(() => "?").join(",")}) ORDER BY seq DESC`, ...docIds).toArray();
    for (const r of rows) {
      if (reports.length >= RESULT_LIMIT) break;
      const title = String(r.title), text = String(r.text);
      if (!textHasAll(`${title}\n${text}`, words)) continue;
      reports.push({ path: `/media/${r.id}`, title, line: matchLine(text, words, true), ts: String(r.ts) });
    }
  }
  return { messages, reports };
}
