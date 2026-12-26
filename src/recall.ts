// Memory that finds the task instead of filling every prompt: the lines of memory/ and knowledge/ (facts about one
// project or tool per file), of the lessons runs left behind and of the owner's past answers that share words with it.
// `noob recall "<words>"` asks the same question by hand.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname } from "node:path";
import { MEMORY_LOGS, P, asText, fileId, isMemoryArchive, list, readDoc, today } from "./core";
import { answerText, choice, isMergeCard } from "./waits";

export type Hit = { text: string; src: string; score: number };

/** Latin words (and the parts of compound ones), numbers, and pairs of CJK characters. */
export function words(text: string): string[] {
  const out: string[] = [];
  for (const m of text.toLowerCase().matchAll(/[a-z0-9][a-z0-9_.-]*[a-z0-9]|[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]+/g)) {
    const w = m[0];
    if (/^[a-z0-9]/.test(w)) { out.push(w); if (/[_.-]/.test(w)) out.push(...w.split(/[_.-]+/).filter((x) => x.length > 1)); }
    else for (let i = 0; i < Math.max(1, w.length - 1); i++) out.push(w.slice(i, i + 2));
  }
  return out;
}

/** The entries of a memory file: list items with their continuation lines, and plain paragraphs. */
function entries(path: string): string[] {
  const out: string[] = [];
  for (const line of readFileSync(path, "utf8").split("\n")) {
    if (/^\s*$|^#|^\s*[|:-]+\s*$|^---/.test(line)) { out.push(""); continue; }
    if (/^[-*|]\s|^\d+[.)]\s/.test(line) || !out.length || !out.at(-1)) out.push(line.trim());
    else out[out.length - 1] += ` ${line.trim()}`;
  }
  return out.filter((x) => x.length > 12);
}

type Doc = { text: string; src: string; boost: number };
function corpus(projects: string[]): Doc[] {
  const docs: Doc[] = [];
  const add = (path: string, src: string, boost = 1) => { for (const text of entries(path)) docs.push({ text, src, boost }); };
  for (const p of list(P("memory"))) if (!isMemoryArchive(basename(p))) add(p, `memory/${basename(p)}`, MEMORY_LOGS.has(basename(p)) ? 1.1 : 1);
  for (const p of list(P("knowledge"))) add(p, `knowledge/${basename(p)}`, projects.includes(basename(p, ".md")) ? 1.2 : 1);
  for (const p of list(P("memory", "experience"))) add(p, `memory/experience/${basename(p)}`, projects.includes(basename(p, ".md")) ? 1.3 : 1);
  for (const d of list(P("agents"), /.*/)) if (existsSync(`${d}/memory.md`)) add(`${d}/memory.md`, `agents/${basename(d)}/memory.md`); // lessons from before skills
  for (const p of list(P("decisions", "closed"))) {
    const m = readDoc(p).meta;
    if (!m.question || !m.answer || m.superseded_by || m.answered_by === "system" || m.kind === "proposals") continue;
    if (isMergeCard(m) && choice(m.answer) === choice(m.recommendation)) continue; // that one merge went ahead: nothing to learn from it
    docs.push({ text: `${m.question} → ${answerText(m, m.answer).slice(0, 200)} (${/^owner/.test(m.answered_by ?? "") ? "owner" : m.answered_by}, ${(m.answered ?? "").slice(0, 10)})`, src: m.id ?? basename(p, ".md"), boost: /^owner/.test(m.answered_by ?? "") ? 1.2 : 1 });
  }
  return docs;
}

/** The entries that fit `query` best (BM25), without near-copies of one another, within `chars`. `shown`: text the reader
 *  already has (a prompt opens with the start of owner.md and focus.md), whose entries would only take room. */
export function recall(query: string, o: { projects?: string[]; chars?: number; max?: number; shown?: string } = {}): Hit[] {
  const flat = (s: string) => s.replace(/\s+/g, " "), shown = flat(o.shown ?? "");
  const docs = corpus(o.projects ?? []).filter((d) => !shown.includes(flat(d.text))).map((d) => ({ ...d, words: words(d.text) }));
  if (!docs.length) return [];
  const want = new Set(words(query)), df = new Map<string, number>();
  for (const d of docs) for (const w of new Set(d.words)) if (want.has(w)) df.set(w, (df.get(w) ?? 0) + 1);
  const avg = docs.reduce((n, d) => n + d.words.length, 0) / docs.length;
  const hits = docs.map((d) => {
    const tf = new Map<string, number>();
    for (const w of d.words) if (df.has(w)) tf.set(w, (tf.get(w) ?? 0) + 1);
    let score = 0;
    for (const [w, n] of tf) score += Math.log(1 + (docs.length - df.get(w)! + 0.5) / (df.get(w)! + 0.5)) * (n * 2.2) / (n + 1.2 * (0.4 + 0.6 * d.words.length / avg));
    return { ...d, score: tf.size > 1 || want.size < 3 ? score * d.boost : 0 }; // one shared word is no reason
  }).filter((h) => h.score > 0).sort((a, b) => b.score - a.score);
  const out: (Hit & { set: Set<string> })[] = [];
  let left = o.chars ?? 3000;
  for (const h of hits) {
    if (out.length >= (o.max ?? 12) || h.score < hits[0].score / 4) break;
    const set = new Set(h.words), text = h.text.length > 500 ? `${h.text.slice(0, 499)}…` : h.text;
    if (text.length > left || out.some((x) => { const same = [...set].filter((w) => x.set.has(w)).length; return same / (set.size + x.set.size - same) > 0.7; })) continue;
    left -= text.length;
    out.push({ text, src: h.src, score: h.score, set });
  }
  return out.map(({ set, ...h }) => h);
}

export type SimilarDecision = { id: string; question: string; answer: string; at: string };

const SIMILAR_STOP = new Set([
  "the", "a", "an", "to", "of", "in", "on", "for", "is", "are", "was", "were", "be", "been",
  "it", "its", "or", "and", "with", "this", "that", "these", "those", "by", "from", "at", "as",
  "do", "does", "did", "we", "you", "our", "your", "should", "can", "could", "will", "would", "may",
  "now", "not", "no", "yes", "if", "so", "but", "about", "into", "out", "up", "how", "what", "which",
  "pr", "prs", "issue", "issues", "pull", "request", "merge", "merging", "merged", "keep", "wait",
  "use", "using", "new", "make", "get", "set", "run",
]);
const ZH_BOILER = /现在|这个|那个|这些|那些|是否|需要|可以|应该|怎么|如何|处理|一下|还是|合并|吗|呢|吧|的|了|把|给|在|和|与|或/g;
const SIMILAR_MIN = 0.35;
const cut = (s: string, max: number) => { const t = s.replace(/\s+/g, " ").trim(); return t.length > max ? `${t.slice(0, max - 1)}…` : t; };

/** Content terms of a decision question: `words()` without stopwords, boilerplate, numbers, URLs, or compound wrappers. */
function questionTerms(text: string): Set<string> {
  const clean = text.replace(/https?:\/\/\S+/g, " ").replace(ZH_BOILER, " ");
  const out = new Set<string>();
  for (const w of words(clean)) {
    if (w.length < 2 || SIMILAR_STOP.has(w) || /^\d+$/.test(w)) continue;
    if (/^[a-z0-9]/.test(w) && /[_.-]/.test(w) && w.split(/[_.-]+/).some((x) => x.length > 1)) continue;
    out.add(w);
  }
  return out;
}

/** Earlier settled decisions the owner answered that share enough content words with `question`, best first (at most `max`).
 *  Informs the owner only; never answers anything. */
export function similarDecisions(question: string, o: { exclude?: string; projects?: string[]; max?: number } = {}): SimilarDecision[] {
  const want = questionTerms(question);
  if (want.size < 2) return [];
  const docs: { id: string; question: string; answer: string; at: string; terms: Set<string>; channels: string[] }[] = [];
  for (const p of list(P("decisions", "closed"))) {
    const m = readDoc(p).meta;
    const id = m.id || fileId(p);
    if (id === o.exclude || !m.question || !m.answer || m.superseded_by || m.ignored === "yes") continue;
    if (!/^owner/.test(m.answered_by ?? "") || m.kind === "proposals" || m.kind === "menu") continue;
    const terms = questionTerms(m.question);
    if (terms.size < 2) continue;
    docs.push({
      id, question: cut(m.question, 140), answer: cut(answerText(m, m.answer), 200),
      at: m.answered || m.created || "", terms, channels: (m.channels ?? "").split(",").map((c) => c.trim()).filter(Boolean),
    });
  }
  if (!docs.length) return [];
  const df = new Map<string, number>();
  for (const d of docs) for (const w of d.terms) df.set(w, (df.get(w) ?? 0) + 1);
  const idf = (w: string) => Math.log(1 + (docs.length + 1) / (Math.max(1, df.get(w) ?? 0) + 1));
  const weight = (set: Set<string>) => { let s = 0; for (const w of set) s += idf(w); return s; };
  const qWeight = weight(want);
  const mine = new Set((o.projects ?? []).filter(Boolean));
  return docs.map((d) => {
    let shared = 0, overlap = 0;
    for (const w of want) if (d.terms.has(w)) { shared++; overlap += idf(w); }
    const dice = shared >= 2 ? (2 * overlap) / (qWeight + weight(d.terms)) : 0;
    const sameProject = mine.size && d.channels.some((c) => mine.has(c)) ? 1 : 0;
    return { ...d, dice, rank: dice * (sameProject ? 1.1 : 1) };
  })
    .filter((h) => h.dice >= SIMILAR_MIN)
    .sort((a, b) => b.rank - a.rank || b.at.localeCompare(a.at) || b.id.localeCompare(a.id))
    .slice(0, o.max ?? 3)
    .map(({ id, question, answer, at }) => ({ id, question, answer, at }));
}

/** Past this a file's oldest lessons move to memory/archive/, verbatim. Recall only reads it, so it costs no prompt. */
export const EXPERIENCE_BUDGET = 60_000;
/** A run's lessons, for the next run whose task sounds like this one. Only ever appended: machines write the same files
 *  and sync joins appended lines, so nothing here may rewrite one (`trimExperience`, on the primary alone). */
export function remember(meta: Record<string, string | undefined>, lessons: unknown) {
  // a single lesson the model sent as a bare string (not the array the spec asks for) is still a lesson
  const items = (Array.isArray(lessons) ? lessons : typeof lessons === "string" ? [lessons] : [])
    .map((l) => asText(l).replace(/\s*\n\s*/g, " ").trim()).filter(Boolean);
  if (!items.length) return;
  const project = (meta.channels ?? "").split(",")[0]?.trim() || "general";
  const f = P("memory", "experience", `${project}.md`);
  const have = existsSync(f) ? readFileSync(f, "utf8") : "";
  mkdirSync(dirname(f), { recursive: true });
  if (!have) writeFileSync(f, `# Lessons from runs: ${project}\n\n`);
  appendFileSync(f, items.filter((l) => !have.includes(`- ${l} _(`)).map((l) => `- ${l} _(${meta.id}, ${today()})_\n`).join(""));
}

/** Primary only: moves the oldest lessons of an outgrown file to memory/archive/. */
export function trimExperience(budget = EXPERIENCE_BUDGET): string[] {
  const moved: string[] = [];
  for (const f of list(P("memory", "experience"))) {
    const text = readFileSync(f, "utf8");
    if (text.length <= budget) continue;
    const lines = text.split("\n"), old: string[] = [], keep: string[] = [];
    let size = text.length;
    for (const l of lines) if (size > budget * 0.7 && l.startsWith("- ")) { old.push(l); size -= l.length + 1; } else keep.push(l);
    const to = P("memory", "archive", `experience-${basename(f, ".md")}-${today()}.md`);
    mkdirSync(dirname(to), { recursive: true });
    appendFileSync(to, old.join("\n") + "\n");
    writeFileSync(f, keep.join("\n"));
    moved.push(`${basename(f)}: ${old.length} lessons`);
  }
  return moved;
}
