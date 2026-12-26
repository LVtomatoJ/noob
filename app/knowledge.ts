// Knowledge helpers and shared store: grouping by title, history diffs, revert decoding, precedent parsing, and drafts.
import { signal, untracked } from "nsh";
import { keepsWriting } from "./desk";
import { lineDiff } from "./diff";
import { docTitle } from "./files";
import { type DataFile, dateTimeOf, dayKey, dayLabel, RECENT_PRECEDENTS, RULE_PREFIXES, stripFrontMatter, type TaskInfo } from "./hub";
import { L, lang } from "./i18n";
import type { Hub } from "./look";
import { failure } from "./parts";

export const FOUND_MAX = 60; // the most a search answers with (searchFiles in cloud/src/files.ts)
/** What the server lets the owner write: EDITABLE in cloud/src/files.ts. */
export const EDITABLE = /^(?:policies|memory|knowledge)\/(?:[\p{L}\p{N}._-]+\/)*[\p{L}\p{N}._-]+\.md$/u;
/** Memory files about the owner; the other ones hold experience. */
const ABOUT_OWNER = /^(?:owner|principles|preferences|taste|focus)\b/i;
/** Superseded entries moved out verbatim: anywhere in memory, and what stands under a project's own file. */
const isArchived = (path: string) => /^memory\/.*archive|^knowledge\/(?:archive\/|.+\/archive)/i.test(path);
const DECISIONS = "decisions/closed/";

export type Doc = { content: string; /** 0: there is no such file yet. */ version: number; updated?: string };
export type Draft = { text: string; /** The file as it was when the editing began. */ base: string; /** The version a save replaces. */ from: Doc };
export type Found = { path: string; count: number; lines: string[] };
export type HistoryEntry = {
  seq: number;
  version: number;
  hash?: string;
  ts: string;
  by: string;
  msg?: string;
  task?: string;
  deleted?: boolean;
  size?: number;
  content?: string | null;
};
export type KnowledgeItem = { path: string; title: string; updated?: string; by?: string; version?: number };
export type KnowledgeGroup = {
  key: string;
  title: string;
  hint: string;
  /** Not read yet, though the others are. */
  loading?: boolean;
  items: KnowledgeItem[];
  older: KnowledgeItem[];
};

/** Text being edited, by path. It outlives its page, so leaving with unsaved text loses nothing. */
export const drafts = signal<Record<string, Draft>>({});
keepsWriting(() => drafts.set({}));
export const setDraft = (path: string, d: Draft | null) =>
  drafts.update(({ [path]: _, ...rest }) => (d ? { ...rest, [path]: d } : rest));
export const isDirty = (d?: Draft) => !!d && d.text !== d.from.content;

/** Why a call failed. 403: a server from before the folder, the search or editing was there. */
export const why = (r: { status: number; data?: Record<string, any> }) =>
  failure({ ...r, status: r.status === 403 ? 404 : r.status });

/** One line of Markdown as plain text, for a title. */
export const plainLine = (line: string) => line.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*`]/g, "");
export const nameOf = (path: string) => path.split("/").pop()!.replace(/\.md$/i, "");

/** The files Noob starts itself (templates/memory, src/recall.ts, the skills) begin in English: here they have names of the app's language. */
const OWN_FILES = (): [RegExp, string][] => [
  [/^Owner profile\b/i, L("Who you are", "你的情况")], [/^Owner principles\b/i, L("Your principles", "你的原则")], [/^Owner['’]s taste\b/i, L("Your taste", "你的品味")],
  [/^Current focus\b/i, L("Current focus", "当前重点")], [/^Lessons learned\b/i, L("General lessons", "通用经验")], [/^Live experiments\b/i, L("Live experiments", "进行中的试验")],
  [/^Lessons from runs: /i, ""],
];
/** A remark in brackets behind a name: long, or with a day, a task or a commit in it. A short one ("staging") tells two files apart. */
const isRemark = (x: string) => x.length > 12 || /\d{1,2}-\d{2}|\bT-[A-Z]?\d{3,}|\b(?=[a-f]*\d)[\da-f]{7,}\b/.test(x);
const inWords = (line: string) => OWN_FILES().reduce((t, [english, name]) => t.replace(english, name), line.trim());
/** The first line of a file as its name: agents write there when it was last checked, by which task and where the rest went. */
export function fileTitle(line: string): string {
  const short = inWords(line)
    .replace(/\s*[（(]([^（）()]*)[）)]/g, (all, x: string) => (isRemark(x) ? "" : all))
    .replace(/\s*[·,，、]?\s*\bT-[A-Z]?\d{3,}\b/g, "").replace(/^[\s·,，:：]+|[\s·,，:：]+$/g, "");
  return short || line.trim();
}
/** The whole first line, for the file's own page, where its name leaves some of it out. */
export const wholeTitle = (line: string) => (inWords(line) === fileTitle(line) ? "" : inWords(line));
/** Notes of the roles an earlier version had: every one began alike. */
function roleNotes(path: string): string {
  const [, role, file] = /^agents\/([^/]+)\/(.+)\.md$/i.exec(path) ?? [], day = /\d{4}-[01]\d-[0-3]\d/.exec(file ?? "")?.[0];
  return !role ? "" : file === "profile" ? L(`${role}: its job`, `${role}：分工`) : /archive/i.test(file!) ? L(`${role}: older notes`, `${role}：更早的笔记`) + (day ? L(", ", "，") + dayLabel(day) : "") : file === "memory" ? L(`${role}: notes`, `${role}：笔记`) : "";
}
/** Where a file stands in its group's folder: "shop/archive-1", "D-0041". */
const placeIn = (path: string) => path.replace(/^(?:decisions\/closed|[^/]+)\//, "").replace(/\.md$/i, "");
/** What a file is called on every page. `names`: what the app itself knows to call it (its project, the question of a card). */
export function titleOf(path: string, line?: string | null, names?: Map<string, string>): string {
  const known = names?.get(path), said = line?.trim();
  if (path.startsWith(DECISIONS)) return said || known || nameOf(path);
  return (path.startsWith("memory/experience/") && known) || roleNotes(path) || (said ? fileTitle(said) : known || placeIn(path));
}
const titled = new WeakMap<DataFile[], { names?: Map<string, string>; lang: string; titles: Map<string, string> }>();
/** `titleOf` for a whole list, kept with it since every row asks. Of those that would read the same each says where it stands; one in force only beside another in force. */
function titlesOf(files: DataFile[], names?: Map<string, string>): Map<string, string> {
  const kept = titled.get(files);
  if (kept && kept.names === names && kept.lang === lang()) return kept.titles;
  const all = files.map((f) => ({ path: f.path, title: titleOf(f.path, f.title, names), old: isArchived(f.path) })), count = new Map<string, number>();
  const key = (title: string, old: boolean) => `${old} ${title}`, add = (k: string) => count.set(k, (count.get(k) ?? 0) + 1);
  for (const f of all) { add(key(f.title, true)); if (!f.old) add(key(f.title, false)); }
  const titles = new Map(all.map((f) => [f.path, count.get(key(f.title, f.old))! > 1 ? `${f.title} · ${placeIn(f.path)}` : f.title]));
  titled.set(files, { names, lang: lang(), titles });
  return titles;
}

/** Decode base64 of UTF-8 bytes returned by `/api/files/history?content=1`. */
export function decodeBase64Utf8(b64: string): string | null {
  try {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

/** Calm relative age for list rows and history entries ("刚刚", "38 分钟前", "昨天", "4 天前"); after a week the day itself. */
export function ageLabel(iso?: string, now = Date.now()): string {
  if (!iso) return "";
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  const m = Math.max(0, Math.round((now - t) / 60_000));
  if (m < 1) return L("just now", "刚刚");
  if (m < 60) return L(`${m} min ago`, `${m} 分钟前`);
  const h = Math.floor(m / 60);
  if (h < 24) return L(`${h} h ago`, `${h} 小时前`);
  const d = Math.floor(h / 24);
  if (d === 1) return L("Yesterday", "昨天");
  return d < 7 ? L(`${d} d ago`, `${d} 天前`) : dayLabel(dayKey(iso), new Date(now));
}

/** Group files from `/api/files/list` by the knowledge sections, named by `titleOf`. */
export function groupKnowledge(lists: Record<string, DataFile[]>, names?: Map<string, string>): KnowledgeGroup[] {
  const titles = new Map(Object.values(lists).flatMap((files) => [...titlesOf(files, names)]));
  const item = (f: DataFile): KnowledgeItem => ({ path: f.path, title: titles.get(f.path)!, updated: f.updated, by: f.by, version: f.version });
  const md = (pre: string) => (lists[pre] ?? []).filter((f) => /\.md$/i.test(f.path));
  const newest = (a: DataFile, b: DataFile) =>
    ((b.updated ?? "") < (a.updated ?? "") ? -1 : (b.updated ?? "") > (a.updated ?? "") ? 1 : a.path < b.path ? 1 : -1);
  const live = (pre: string) => md(pre).filter((f) => !isArchived(f.path)).map(item);
  const old = (pre: string) => md(pre).filter((f) => isArchived(f.path)).sort(newest).map(item);
  const memory = live("memory/"), about = memory.filter((it) => ABOUT_OWNER.test(it.path.slice("memory/".length)));
  const decisions = md(DECISIONS).sort(newest).map(item);
  return [
    {
      key: "owner",
      title: L("About you", "关于你"),
      hint: L("Your preferences, principles and current focus. Checked whenever a task needs them.", "你的偏好、原则和当前重点。每个任务用得上时会查。"),
      loading: !lists["memory/"],
      items: about,
      older: [],
    },
    {
      key: "knowledge",
      title: L("Projects", "项目知识"),
      hint: L("Facts about one project. Work on it finds them first.", "某个项目的事实，做这个项目时先查到。"),
      loading: !lists["knowledge/"],
      items: live("knowledge/"),
      older: old("knowledge/"),
    },
    {
      key: "experience",
      title: L("Experience", "经验"),
      hint: L("Lessons from finished work. Newer ones replace the older ones.", "做过的工作留下的教训。更早的已经被后来的取代。"),
      loading: !lists["memory/"],
      items: memory.filter((it) => !about.includes(it)),
      older: old("memory/"),
    },
    {
      key: "policies",
      title: L("Rules", "规则"),
      hint: L("What is allowed and what waits for you. Only you can change these.", "哪些可以做、哪些要等你。只有你能改。"),
      loading: !lists["policies/"],
      items: md("policies/").map(item),
      older: [],
    },
    {
      key: "decisions",
      title: L("Past decisions", "以前的决定"),
      hint: L("Settled decisions, newest first; similar questions follow them.", "已经拍板的决定，最新的在前，之后同类问题照此处理。"),
      loading: !lists[DECISIONS],
      items: decisions.slice(0, RECENT_PRECEDENTS),
      older: decisions.slice(RECENT_PRECEDENTS),
    },
    {
      key: "roles",
      title: L("Old notes", "以前的笔记"),
      hint: L("Kept from an earlier version. Looked up when a task needs them.", "旧版本留下的，任务需要时才会查。"),
      items: [],
      older: md("agents/").sort(newest).map(item),
    },
  ].filter((g) => g.key !== "roles" || g.older.length);
}

/** A file's display title, group name, and metadata from the loaded lists. */
export function placeOf(
  path: string,
  lists?: Record<string, DataFile[]> | null,
  names?: Map<string, string>,
): { title: string; group: string; groupKey: string; file?: DataFile } {
  const pre = RULE_PREFIXES.find((p) => path.startsWith(p));
  const file = pre ? (lists?.[pre] ?? []).find((f) => f.path === path) : undefined;
  const g = pre && groupKnowledge({ [pre]: [file ?? { path, size: 0 }] }, names).find((x) => x.items.length || x.older.length);
  if (!g) return { title: nameOf(path), group: "", groupKey: "", file };
  const item = [...g.items, ...g.older][0]!;
  return { title: (file && titlesOf(lists![pre!]!, names).get(path)) ?? item.title, group: g.title, groupKey: g.key, file };
}

/** The group's explanatory hint for a path, shown under the info card inside the document page. */
export function groupHint(path: string): string {
  const pre = RULE_PREFIXES.find((p) => path.startsWith(p));
  if (!pre) return "";
  const g = groupKnowledge({ [pre]: [{ path, size: 0 }] }).find((x) => x.items.length || x.older.length);
  return g?.hint ?? "";
}

// ---------------------------------------------------------------- diffs (edit preview + history)

export type DiffSummary = {
  lines: string[];
  added: number;
  removed: number;
  label: string;
};

/** Changed lines between `before` and `after`, for the live pre-save diff and history comparison. */
export function editDiffSummary(before: string, after: string): DiffSummary {
  const rows = lineDiff(before, after);
  const changed = rows.filter((r) => r.op !== " ");
  const nonEmpty = changed.filter((r) => r.text.trim());
  const shown = nonEmpty.length ? nonEmpty : changed;
  const added = nonEmpty.filter((r) => r.op === "+").length;
  const removed = nonEmpty.filter((r) => r.op === "-").length;
  const label = [
    added ? L(`${added} added`, `加了 ${added} 行`) : "",
    removed ? L(`${removed} removed`, `去掉 ${removed} 行`) : "",
  ].filter(Boolean).join(L(", ", "，")) || L("Only blank lines or order changed", "只有空行或顺序变了");
  return {
    lines: shown.map((r) => `${r.op} ${r.text}`),
    added,
    removed,
    label,
  };
}

export type LastChangeInfo = {
  latest: HistoryEntry;
  prev: HistoryEntry | null;
  diff: DiffSummary | null;
  addedLastLine: boolean;
};

/** Compare the latest two history entries (base64 UTF-8) to describe who changed what. */
export function describeLastChange(history: HistoryEntry[]): LastChangeInfo | null {
  const latest = history[0];
  if (!latest) return null;
  const prev = history[1] ?? null;
  if (!prev || latest.content == null || prev.content == null) {
    return { latest, prev, diff: null, addedLastLine: false };
  }
  const after = decodeBase64Utf8(latest.content);
  const before = decodeBase64Utf8(prev.content);
  if (after == null || before == null) return { latest, prev, diff: null, addedLastLine: false };
  const diff = editDiffSummary(before, after);
  const afterLines = after.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const addedLine = diff.added === 1 && diff.removed === 0 ? diff.lines.find((l) => l.startsWith("+ "))?.slice(2).trim() : null;
  const addedLastLine = !!addedLine && afterLines.length > 0 && afterLines.at(-1) === addedLine;
  return { latest, prev, diff, addedLastLine };
}

/** Human-readable headline for the latest change row. */
export function lastChangeHeadline(info: LastChangeInfo): string {
  const { latest, diff, addedLastLine } = info;
  if (latest.by === "owner") return L("You edited this", "你改的");
  if (!diff || (!diff.added && !diff.removed)) return L("Updated by Noob", "Noob 更新了这一页");
  if (addedLastLine) return L("Noob added the last line", "Noob 加了最后一行");
  if (diff.added && !diff.removed) return L(`Noob added ${diff.added} ${diff.added === 1 ? "line" : "lines"}`, `Noob 加了 ${diff.added} 行`);
  if (diff.removed && !diff.added) return L(`Noob removed ${diff.removed} ${diff.removed === 1 ? "line" : "lines"}`, `Noob 去掉了 ${diff.removed} 行`);
  return L(`Noob changed ${diff.added + diff.removed} lines`, `Noob 改了 ${diff.added} 行，去掉 ${diff.removed} 行`);
}

/** Diff lines between an arbitrary history entry and the entry before it (all of it when it is the first). */
export function entryDiffLines(entry: HistoryEntry, older?: HistoryEntry | null): string[] | null {
  if (entry.content == null) return null;
  const cur = decodeBase64Utf8(entry.content);
  if (cur == null) return null;
  if (!older && entry.version > 1) return null; // the one before is no longer kept: what changed is not known
  if (!older || older.content == null) {
    return cur.split(/\r?\n/).filter((l, i, arr) => i < arr.length - 1 || l !== "").map((l) => `+ ${l}`);
  }
  const prev = decodeBase64Utf8(older.content);
  if (prev == null) return null;
  const d = editDiffSummary(prev, cur);
  return d.lines;
}

/** The lines of `a` that `b` does not have (for conflict diffs). */
export const linesOnlyIn = (a: string, b: string) => {
  const has = new Set(b.split("\n"));
  return a.split("\n").filter((l) => l.trim() && !has.has(l));
};

// ---------------------------------------------------------------- document formatting

export type PaperBlock =
  | { kind: "h2"; text: string }
  | { kind: "p"; segs: { code: boolean; text: string }[] };

/**
 * Short, plain knowledge notes (preferences, rules, project facts, lessons) read as large editorial sentences
 * matching the approved P-Doc / M-Docs drawings. Longer or richer Markdown (tables, fenced code, links) uses Rich.
 */
export function paperBlocks(text: string): PaperBlock[] | null {
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > 480) return null;
  if (/```|~~~|\|.*\||\!\[|\]\(|^\s*>/m.test(trimmed)) return null;
  if (/^\s{2,}[-*+]\s/m.test(trimmed)) return null;
  if (/<[a-zA-Z][^>]*>/.test(trimmed)) return null;
  const rawLines = trimmed.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (rawLines.length === 0 || rawLines.length > 8) return null;
  const blocks: PaperBlock[] = [];
  for (const line of rawLines) {
    if (line.startsWith("### ") || line.startsWith("# ")) return null;
    if (line.startsWith("## ")) {
      blocks.push({ kind: "h2", text: line.slice(3).trim() });
      continue;
    }
    const clean = line.replace(/^[-*+]\s+/, "");
    // leave bold/italic rich syntax to Rich if used heavily
    if (/\*\*|__/.test(clean)) return null;
    const parts = clean.split("`");
    if (parts.length % 2 === 0) return null; // unbalanced backtick
    const segs = parts.map((t, i) => ({ code: i % 2 === 1, text: t })).filter((x) => x.text);
    blocks.push({ kind: "p", segs });
  }
  return blocks;
}

/** Up to `max` short lines from a document for the phone's featured "About you" card. */
export function previewLines(content: string, max = 3): string[] {
  const body = stripFrontMatter(content).trim();
  const rest = /^#\s/.test(body) ? body.replace(/^.*\n?/, "") : body;
  return rest
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"))
    .map((l) => {
      // what a line is about stands in bold at its start: enough on a card
      const item = l.replace(/^[-*+]\s+/, ""), lead = /^\*\*(.{2,}?)\*\*/.exec(item)?.[1];
      return lead ? fileTitle(plainLine(lead).replace(/[。.：:\s]+$/, "")) : plainLine(item).trim();
    })
    .filter(Boolean)
    .slice(0, max);
}

/** Leading level-1 heading, if the document starts with one, and the rest of the body. */
export function splitHeading(content: string): { heading: string | null; text: string } {
  const body = stripFrontMatter(content).trim();
  const heading = /^#\s/.test(body) ? docTitle(body) : null;
  const text = heading ? body.replace(/^.*\n?/, "").trim() : body;
  return { heading, text };
}

// ---------------------------------------------------------------- settled decisions (precedents)

/** How the primary writes that the judge turned a question down (sendBack in src/decisions.ts). */
const SENT_BACK = /^SENT BACK by judge: /;

export type Precedent = {
  question: string;
  answer: string;
  by: string;
  recommended?: string;
  task?: string;
  context?: string;
  parts: { title: string; text: string }[];
};

/** A closed card, as the primary files it (closeDecision in src/decisions.ts). */
export function parsePrecedent(content: string): Precedent | null {
  const meta: Record<string, string> = {};
  for (const l of (/^---\r?\n([\s\S]*?)\r?\n---/.exec(content)?.[1] ?? "").split("\n")) {
    const i = l.indexOf(":");
    if (i > 0) meta[l.slice(0, i).trim()] = l.slice(i + 1).trim();
  }
  const { question, answer } = meta;
  if (!question || !answer) return null;
  const skipped = meta.ignored === "yes";
  const body = stripFrontMatter(content), at = body.search(/^## Answer/m), said = body.slice(at).replace(/^.*\n/, "").trim();
  const flat = (x: string) => `${x.replace(/\s+/g, " ").trim()} `;
  const same = at >= 0 && (skipped || flat(said).startsWith(flat(answer)));
  const opts = (meta.options ?? "").split(" | ").map((o) => o.trim()).filter(Boolean);
  const expand = (letter: string) =>
    /^[a-z]$/i.test(letter) ? opts.find((o) => new RegExp(`^\\s*${letter}\\b`, "i").test(o)) : undefined;
  const picked = expand(answer);
  const recLetter = meta.recommendation?.trim();
  const recommended = !skipped && recLetter && recLetter.toLowerCase() !== answer.trim().toLowerCase()
    ? expand(recLetter) ?? recLetter
    : undefined;
  const who = skipped
    ? ""
    : /^owner/.test(meta.answered_by ?? "")
      ? L("You decided", "你决定的")
      : SENT_BACK.test(answer)
        ? L("Noob sent it back without asking you", "Noob 没有问你，直接退回了")
        : meta.answered_by === "judge"
          ? L("Noob decided, from your earlier answers", "Noob 按你以前的答复定的")
          : L("Closed automatically", "自动关闭的");
  const allParts = (same ? body.slice(0, at) : body)
    .split(/^## (?=(?:Context|Options)$|(?:Answer|Owner)\b)/m)
    .flatMap((part, i) => {
      const [head, ...lines] = i ? part.split("\n") : ["", part];
      // the one that was chosen stands under the answer already
      const rest = head === "Options" && picked && same ? lines.filter((l) => l.replace(/^[-*]\s+/, "").trim() !== picked) : lines, text = rest.join("\n").trim();
      return text
        ? [{
            key: head || "Details",
            text,
            title: head === "Context"
              ? L("Background", "背景")
              : head === "Options"
                ? rest.length < lines.length ? L("Other options", "其他选项") : L("Options", "选项")
                : /^Answer/.test(head!)
                  ? L("The answer at the time", "当时的答复")
                  : head
                    ? L("Changed to", "后来改成")
                    : L("Details", "详情"),
          }]
        : [];
    });
  const ctxIdx = allParts.findIndex((p) => p.key === "Context");
  const context = ctxIdx >= 0 ? allParts[ctxIdx]!.text : undefined;
  const parts = allParts.filter((_, i) => i !== ctxIdx).map(({ title, text }) => ({ title, text }));
  const pickedRest = picked && same ? said.slice(answer.length).trim() : "";
  return {
    question: plainLine(question),
    answer: skipped
      ? L("You set this aside without choosing, so Noob decided by itself.", "你跳过了这张卡，没有选，由 Noob 自己判断。")
      : picked
        ? (pickedRest ? `${picked}\n\n${pickedRest}` : picked)
        : (same ? said : answer).replace(SENT_BACK, ""),
    by: [who, meta.answered && dateTimeOf(meta.answered)].filter(Boolean).join(" · "),
    recommended,
    task: meta.task && /^T-/.test(meta.task) ? meta.task : undefined,
    context,
    parts,
  };
}

export const readOnlyNote = (path: string) =>
  path.startsWith("decisions/")
    ? L("Read-only: a record of what was settled. To change your mind, tell Noob in the conversation.", "只读：这是当时定下的记录。想改主意，在对话里告诉 Noob。")
    : path.startsWith("agents/")
      ? L("Read-only: old notes, kept for reference.", "只读：以前的笔记，留着备查。")
      : path.startsWith("reports/")
        ? ""
        : L("This file can only be read here.", "这个文件在这里只能看。");

export const editorPlaceholder = (path: string) => (path.startsWith("knowledge/")
  ? L(`# ${nameOf(path)}\n\nWhat Noob should know when it works on this project, one fact a line:\n- Where the code is, how it is built and released\n- What was agreed, and what to stay away from\n- What went wrong before`, `# ${nameOf(path)}\n\n做这个项目时 Noob 该知道的事，一行一条：\n- 代码在哪，怎么构建和发布\n- 已经定下的约定，不能碰的地方\n- 以前踩过的坑`)
  : L("What Noob should remember, one line each:\n- Reports start with the conclusion\n- No releases on Friday afternoons", "希望 Noob 记住的事，一行一条：\n- 报告先说结论\n- 周五下午不发版"));

// ---------------------------------------------------------------- per-hub reactive store

export type KnowledgeStore = ReturnType<typeof createKnowledgeStore>;

function createKnowledgeStore(hub: Hub) {
  const lists = signal<Record<string, DataFile[]> | null>(null);
  const error = signal("");
  const unfolded = signal<string[]>([]);
  const query = signal("");
  const searched = signal("");
  const found = signal<Found[] | null>(null);
  const searching = signal(false);
  const searchError = signal("");
  /** The last save that went through: a page that shows the file and did not make it takes it over. */
  const saved = signal<{ path: string; doc: Doc } | null>(null);
  const ownerPreview = signal<{ path: string; lines: string[] } | null>(null);

  let loadSeq = 0;
  const load = async () => {
    const mine = ++loadSeq;
    const read = async (pres: readonly string[]) => {
      const all = await Promise.all(pres.map((pre) => hub.api("GET", `/api/files/list?prefix=${encodeURIComponent(pre)}`)));
      if (mine !== loadSeq) return "";
      lists.set({ ...untracked(lists), ...Object.fromEntries(pres.flatMap((pre, i) => (all[i]!.ok ? [[pre, (all[i]!.data.files as DataFile[] | undefined) ?? []]] : []))) });
      const bad = all.find((r) => !r.ok);
      return bad ? why(bad) : "";
    };
    // thousands of settled decisions take their time: the rest does not wait for them
    const said = await Promise.all([read(RULE_PREFIXES.filter((p) => p !== DECISIONS)), read([DECISIONS])]);
    if (mine === loadSeq) error.set(said.find(Boolean) ?? "");
  };

  let previewed = "";
  const loadOwnerPreview = async ({ path, version, updated }: KnowledgeItem) => {
    const want = `${path} ${version} ${updated}`;
    if (previewed === want) return;
    previewed = want;
    const r = await hub.api("GET", `/api/files/read?path=${encodeURIComponent(path)}`);
    if (previewed !== want) return;
    if (r.ok && typeof r.data.content === "string") {
      ownerPreview.set({ path, lines: previewLines(r.data.content, 3) });
    } else previewed = ""; // the next visit asks again
  };

  let searchSeq = 0;
  const search = async (q: string) => {
    const mine = ++searchSeq;
    searchError.set("");
    if (!q) { searching.set(false); found.set(null); searched.set(""); return; }
    searching.set(true);
    const r = await hub.api("GET", `/api/files/search?q=${encodeURIComponent(q)}`);
    if (mine !== searchSeq) return;
    searching.set(false);
    if (!r.ok) {
      searched.set("");
      found.set(null);
      searchError.set(why(r));
      return;
    }
    searched.set(q);
    const hits = ((r.data.files as Found[] | undefined) ?? []).slice();
    // also match names from loaded lists (the page itself looks through the decisions' questions)
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const cur = untracked(lists);
    if (cur && words.length) {
      const seen = new Set(hits.map((h) => h.path));
      for (const pre of ["memory/", "knowledge/", "policies/", "agents/"] as const) {
        for (const f of cur[pre] ?? []) {
          if (seen.has(f.path) || !f.title) continue;
          const t = `${f.title} ${titleOf(f.path, f.title)}`.toLowerCase();
          if (words.every((w) => t.includes(w))) {
            seen.add(f.path);
            hits.push({ path: f.path, count: 1, lines: [f.title] });
          }
        }
      }
    }
    // what is in force comes before what was put away
    const rank = (f: Found) => Number(isArchived(f.path) || f.path.startsWith("agents/"));
    found.set(hits.sort((a, b) => rank(a) - rank(b)).slice(0, FOUND_MAX));
  };

  const toggle = (key: string) =>
    unfolded.update((u) => (u.includes(key) ? u.filter((k) => k !== key) : [...u, key]));

  const notifySaved = (path: string, doc: Doc) => {
    saved.set({ path, doc });
    void load();
    const q = untracked(searched);
    if (q) void search(q);
  };

  return {
    lists, error, unfolded, query, searched, found, searching, searchError, saved, ownerPreview,
    load, loadOwnerPreview, search, toggle, notifySaved,
  };
}

const stores = new WeakMap<Hub, KnowledgeStore>();
export function knowledgeOf(hub: Hub): KnowledgeStore {
  let s = stores.get(hub);
  if (!s) { s = createKnowledgeStore(hub); stores.set(hub, s); }
  return s;
}

/** Tasks by their number. The status carries the latest few; the last 200 are read once an hour at most, when a page meets a number it cannot name. */
const tasks = new WeakMap<Hub, ReturnType<typeof createTaskNames>>();
function createTaskNames(hub: Hub) {
  const more = signal<Record<string, TaskInfo>>({});
  const find = (id: string): TaskInfo | undefined => {
    const s = hub.status(), active = s?.active?.find((t) => t.id === id);
    return active ? { ...active, state: "active" } : s?.recent?.find((t) => t.id === id) ?? more()[id];
  };
  let asked = 0;
  const want = (ids: string[]) => {
    if (untracked(() => ids.every(find)) || Date.now() - asked < 3_600_000) return;
    asked = Date.now();
    void hub.api("GET", "/api/tasks?limit=200").then((r) => {
      if (r.ok && Array.isArray(r.data.tasks)) more.set(Object.fromEntries((r.data.tasks as TaskInfo[]).map((t) => [t.id, t])));
    });
  };
  return { find, want };
}
export function tasksOf(hub: Hub) {
  let s = tasks.get(hub);
  if (!s) { s = createTaskNames(hub); tasks.set(hub, s); }
  return s;
}
