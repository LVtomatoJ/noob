// Reports: loading a document, its row in a message, the reader pane, and the Reports page.
import fs from "fs/promises";
import {
  cleanup, Clipboard, computed, effect, Keyboard, openUrl, platform, safeArea, Scroll, signal, type Signal,
  untracked, View, windowSize,
} from "nsh";
import { Menu } from "nsh/base";
import { FileDialog, isAvailable as hasWindow, titleBar } from "nsh/desktop";
import { hubFetch } from "./demo";
import type { Desk } from "./desk";
import { attachmentKey, attachmentName, docTitle, isDoc, isPage, lostAttachmentName, pageHtml, pageTitle } from "./files";
import {
  cardText, clock, type DataFile, dayKey, dayRangeLabel, dateTimeOf, groupByDay, type HubEvent, mediaUrl, stripFrontMatter, timeOf,
} from "./hub";
import { L } from "./i18n";
import type { Hub } from "./look";
import { failure, Problem } from "./parts";
import { Rich } from "./rich";
import {
  Button, colors, corner, float, focusRing, Frame, Group, H, hovered, Icon, IconButton, type IconName,
  isDark, menuBox, menuEnter, MenuPanel, menuPopup, MenuRow, Nothing, raise, Row, Screen, size, T, touch, V, well,
} from "./ui";
import { showsPages, WebPage } from "./web-page";

/** A report reference: either an uploaded `/media/*.md` URL or a hub `reports/*.md` file. */
export type DocRef = {
  src: string;
  name: string;
  at?: string;
  ts?: string;
  task?: string;
  title?: string;
  /** What it came with: its task, else what the card asks, else the first words of the message. */
  about?: string;
  /** Its own name, where several came with one message. */
  part?: string;
  /** When set, loaded via GET /api/files/read instead of a /media/ URL. */
  filePath?: string;
  /** A saved file: the attachment it stands for, the same report sent with its message. */
  sent?: string;
  /** Shown in the column beside the page, not over it. */
  beside?: boolean;
};
export type ReportEntry = DocRef & { ts: string };

/** The report open in the shell's reader dialog/sheet: one at a time, scoped to the page it was opened from. */
export const reading = signal<DocRef | null>(null);
/** The page the reader belongs to; a report opened on one page never shows on another. */
export const readerAt = signal("");

type DocBody = { text: string | null; error: string };
const DOC_CACHE_MAX = 16;
const docCache = new Map<string, Signal<DocBody>>();
const docTitles = new Map<string, Signal<string | null>>();
/** The reports whose file the server no longer had when it was asked for. */
const gone = signal<ReadonlySet<string>>(new Set());
const GONE = () => L("The file is gone", "文件已经不在了");

/** The files under `reports/` as last listed, shared by the list and a report's own page over it. */
const saved = signal<DataFile[]>([]);

export function clearDocCache() {
  docCache.clear();
  docTitles.clear();
  gone.set(new Set());
  saved.set([]);
  reading.set(null);
}

/** A later run writes over a saved file: each version is a text of its own. An upload never changes. */
const cacheKey = (doc: DocRef) => (doc.filePath ? `${doc.src}@${doc.ts}` : doc.src);

function noteTitle(src: string, title: string | null) {
  if (!title) return;
  const hit = docTitles.get(src);
  if (hit) hit.set(title);
  else docTitles.set(src, signal<string | null>(title));
}

/** Notes that a report's file is gone, and says so. What is sent with a message is kept for the days the owner chose in Settings. */
function missing(src: string, sent?: boolean): string {
  gone.update((s) => new Set(s).add(src));
  return sent ? L("The file is gone. Files sent with a message are deleted after a while.", "文件已经不在了。随消息发来的文件过一段时间会自动删除。") : L("The file is gone.", "文件已经不在了。");
}

function loadDoc(doc: DocRef, body: Signal<DocBody>, hub?: Hub) {
  body.set({ text: null, error: "" });
  if (untracked(gone).has(doc.src)) gone.update((s) => new Set([...s].filter((x) => x !== doc.src)));
  if (doc.filePath && hub) {
    void hub.api("GET", `/api/files/read?path=${encodeURIComponent(doc.filePath)}`).then((r) => {
      if (!r.ok) {
        body.set({
          text: null,
          error: r.status === 404 ? missing(doc.src)
            : r.status ? L(`Couldn’t load (${r.status})`, `读取失败（${r.status}）`)
            : L("Can’t reach the server", "连不上服务器"),
        });
        return;
      }
      const text = stripFrontMatter(String(r.data.content ?? ""));
      noteTitle(doc.src, docTitle(text) ?? doc.title ?? null);
      body.set({ text, error: "" });
    });
    return;
  }
  void hubFetch(doc.src)
    .then(async (r) => {
      if (!r.ok) return body.set({ text: null, error: r.status === 404 ? missing(doc.src, true) : L(`Couldn’t load (${r.status})`, `读取失败（${r.status}）`) });
      const text = stripFrontMatter(await r.text());
      noteTitle(doc.src, isPage(doc.name) ? pageTitle(text) : docTitle(text));
      body.set({ text, error: "" });
    })
    .catch(() => {
      body.set({ text: null, error: L("Can’t reach the server", "连不上服务器") });
    });
}

/** A report's own title: its heading where it has been read, else what the list knows. A list never opens files to find out. */
function titleOf(src: string, known?: string): string | null {
  let hit = docTitles.get(src);
  if (!hit) docTitles.set(src, hit = signal<string | null>(null));
  return hit() ?? known ?? null;
}

/** Keep usable filenames. For old anonymous uploads use the heading the hub or the reader already has. */
export function recoveredName(src: string, name: string, known?: string): string | null {
  if (!lostAttachmentName(name)) return null;
  return titleOf(src, known) || (isDoc(name) ? L("Report", "报告") : isPage(name) ? L("Interactive page", "互动页面") : L("File", "文件"));
}
/** What a report is called in a list: its title without the task's id in front, else what it came with, and only then its file's name. */
function nameOf(doc: DocRef): string {
  return bare(shortLinks(titleOf(doc.src, doc.title) ?? "")) || doc.about || recoveredName(doc.src, doc.name) || stem(doc.name);
}
/** The line under it: that its file is gone, or what tells it from its neighbours. */
const underName = (doc: DocRef): string => (gone().has(doc.src) ? GONE() : doc.about && doc.about !== nameOf(doc) ? doc.about : doc.part ?? "");

function docBody(doc: DocRef, hub?: Hub) {
  const key = cacheKey(doc), hit = docCache.get(key);
  if (hit) {
    docCache.delete(key);
    docCache.set(key, hit);
    if (untracked(hit).error) loadDoc(doc, hit, hub);
    return hit;
  }
  const body = signal<DocBody>({ text: null, error: "" });
  docCache.set(key, body);
  while (docCache.size > DOC_CACHE_MAX) docCache.delete(docCache.keys().next().value!);
  loadDoc(doc, body, hub);
  return body;
}

function retryDoc(doc: DocRef, body: Signal<DocBody>, hub?: Hub) {
  if (!docCache.has(cacheKey(doc))) {
    docCache.set(cacheKey(doc), body);
    while (docCache.size > DOC_CACHE_MAX) docCache.delete(docCache.keys().next().value!);
  }
  loadDoc(doc, body, hub);
}

// ---------------------------------------------------------------- pure report parsing & helpers

const stem = (name: string) => name.replace(/\.(md|markdown|html?)$/i, "");
/** Links as words: "[Fix it](…)" its text, a pull request or an issue "app#42". */
const shortLinks = (text: string) => text.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/https:\/\/github\.com\/[\w.-]+\/([\w.-]+)\/(?:pull|issues)\/(\d+)\/?/g, "$1#$2");
/** Without the id of the task or the card in front. */
const bare = (text: string) => text.replace(/^[DLPT]-[A-Z]?\d{3,}\s*(?:[·:：—–-]\s*)?/, "") || text;
/** What a message is about: its first line, or the one after it where that only holds the link of the pull request to merge. */
function aboutOf(text: string): string {
  const lines = cardText(text).split("\n").map((l) => l.trim()).filter(Boolean);
  return bare(shortLinks(lines.find((l) => !/^https?:/.test(l)) ?? lines[0] ?? "").replace(/^#+\s+/, "").replace(/[*`]/g, "").trim());
}
const TABLE_DELIM = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
const FIGURE = /^[+-]?[$€£¥]?\d[\d,._]*\s*(?:\/\s*\d[\d,._]*|%|‰|x|×|ms|s|m|h|d|min|sec|B|KB|MB|GB|TB|k|M|G|次|张|个|件|条|秒|分|分钟|小时|天|页)?(?:\s*(?:→|->|–|-|~)\s*[+-]?[$€£¥]?\d[\d,._]*\s*(?:\/\s*\d[\d,._]*|%|‰|x|×|ms|s|m|h|d|min|sec|B|KB|MB|GB|TB|k|M|G|次|张|个|件|条|秒|分|分钟|小时|天|页)?)?$/i;

/** Minutes to read a report, counting CJK characters and Latin words at a calm reading pace. */
export function readingMinutes(text: string): number {
  const plain = text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[#*_`>|~-]/g, " ");
  const cjk = (plain.match(/[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]/g) ?? []).length;
  const words = (plain.match(/[A-Za-z0-9]+/g) ?? []).length;
  return Math.max(1, Math.round(cjk / 350 + words / 220));
}

export type NumericCell = { text: string; bold: boolean };
export type ReportChunk =
  | { kind: "md"; text: string }
  | { kind: "table"; /** Its Markdown, for where it has no room. */ text: string; head: string[]; rows: NumericCell[][]; labelFirst: boolean };

function parseTableRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|")) s = s.slice(0, -1);
  return s.split("|").map((c) => c.trim());
}

function cleanCell(raw: string): NumericCell {
  const bold = /^\*\*(.+)\*\*$/.test(raw) || /^__(.+)__$/.test(raw);
  const text = raw.replace(/^(\*\*|__|[*_`])(.*)\1$/, "$2").trim();
  return { text, bold };
}

const isFigureOrBlank = (s: string) => !s || /^[-—–]$/.test(s) || FIGURE.test(s);
/** Markdown inside a cell, which the large table would show as signs. */
const MARKS = /`[^`]+`|\*[^*]+\*|~~|\]\(|(?<!\w)_[^_]+_(?!\w)/;

/** Whether every value and every word of the headings keeps to one line in columns this wide: a number in pieces cannot be read. */
function tableFits(t: Extract<ReportChunk, { kind: "table" }>, width: number, wide: boolean, scale: number): boolean {
  const column = (width - 8 * (t.head.length - 1)) / t.head.length;
  const fit = (words: string[], font: number) => words.every((w) => [...w].reduce((n, c) => n + (c > "\u2e7f" ? 1 : /[\s,.:/]/.test(c) ? 0.32 : 0.63), 0) * font * scale <= column);
  return fit(t.rows.flatMap((r) => r.slice(t.labelFirst ? 1 : 0).map((c) => c.text)), wide ? 22 : 25) && fit(t.head.flatMap((h) => h.split(/\s+/)), wide ? 12.5 : 15);
}

/**
 * Splits a report into its leading `# ` heading (when it starts the document) and body chunks,
 * pulling out GFM tables whose value cells are all numbers so they can be drawn large.
 */
export function splitReport(text: string): { heading: string | null; chunks: ReportChunk[] } {
  const lines = text.split("\n");
  let start = 0;
  while (start < lines.length && !lines[start].trim()) start++;
  let heading: string | null = null;
  if (start < lines.length && /^ {0,3}#\s+/.test(lines[start])) {
    heading = docTitle(lines[start]);
    if (heading) start++;
  }

  const chunks: ReportChunk[] = [];
  let buf: string[] = [];
  const flush = () => {
    const md = buf.join("\n").trim();
    if (md) chunks.push({ kind: "md", text: md });
    buf = [];
  };

  let fence = false;
  for (let i = start; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*(```|~~~)/.test(line)) {
      fence = !fence;
      buf.push(line);
      continue;
    }
    if (!fence && i + 2 < lines.length && line.includes("|") && lines[i + 1].includes("|") && TABLE_DELIM.test(lines[i + 1])) {
      let end = i + 1;
      while (end + 1 < lines.length && lines[end + 1].trim() && lines[end + 1].includes("|")) end++;
      const head = parseTableRow(line).map((c) => cleanCell(c).text);
      const bodyRows = lines.slice(i + 2, end + 1).map((r) => parseTableRow(r).map(cleanCell));
      const cols = head.length;
      if (cols >= 2 && cols <= 6 && bodyRows.length >= 1 && bodyRows.every((r) => r.length === cols)) {
        const hasDigit = bodyRows.some((r) => r.some((c) => /\d/.test(c.text)));
        const allNumeric = hasDigit && bodyRows.every((r) => r.every((c) => isFigureOrBlank(c.text)));
        const restNumeric = hasDigit && bodyRows.every((r) => r[0].text.length <= 36 && !MARKS.test(r[0].text) && r.slice(1).every((c) => isFigureOrBlank(c.text)));
        if ((allNumeric || restNumeric) && !head.some((h) => MARKS.test(h))) {
          flush();
          chunks.push({ kind: "table", text: lines.slice(i, end + 1).join("\n"), head, rows: bodyRows, labelFirst: !allNumeric });
          i = end;
          continue;
        }
      }
    }
    buf.push(line);
  }
  flush();
  return { heading, chunks };
}

/** Extracts Markdown reports from feed events (attachments and `/media/*.md` links), newest first, deduplicated. */
export function collectEventReports(events: readonly HubEvent[], base: string, token: string): { docs: ReportEntry[]; taskByFile: Map<string, string> } {
  const seen = new Set<string>();
  const seenSrc = new Set<string>();
  const docs: ReportEntry[] = [];
  const taskByFile = new Map<string, string>();
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    const task = e.ref && /^T-/.test(e.ref) ? e.ref : undefined;
    if (task && e.text) {
      for (const m of e.text.matchAll(/\b(reports\/[\w./-]+\.(?:md|markdown))\b/gi)) {
        if (!taskByFile.has(m[1])) taskByFile.set(m[1], task);
      }
    }
    const paths: string[] = [];
    for (const p of [...(e.attachments ?? [])].reverse()) if (isDoc(p)) paths.push(p);
    if (e.text) {
      for (const m of e.text.matchAll(/\]\((\/media\/[^)\s]+\.(?:md|markdown))\)/gi)) paths.push(m[1]);
    }
    const about = paths.length ? aboutOf(e.text ?? "") : "";
    for (const path of paths) {
      const src = mediaUrl(base, token, path);
      if (!src) continue;
      const name = attachmentName(path);
      const key = `${e.ref ?? ""}|${e.channel ?? ""}|${attachmentKey(path, name)}`;
      if (seen.has(key) || seenSrc.has(src)) continue;
      seen.add(key);
      seenSrc.add(src);
      docs.push({ src, name, ts: e.ts, ...(task ? { task } : {}), ...(about ? { about } : {}), ...(paths.length > 1 && !lostAttachmentName(name) ? { part: stem(name) } : {}) });
    }
  }
  return { docs, taskByFile };
}

/** A report's timestamp in words: "Today 08:47", "Yesterday 07:27", or "Dec 5 16:02". */
function whenOf(iso?: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const now = new Date();
  const k = dayKey(iso);
  if (k === dayKey(now.toISOString())) return `${L("Today", "今天")} ${timeOf(iso)}`;
  const y = new Date(now.getTime() - 86_400_000);
  if (k === dayKey(y.toISOString())) return `${L("Yesterday", "昨天")} ${timeOf(iso)}`;
  return dateTimeOf(iso, now);
}

// ---------------------------------------------------------------- composer & message attachment rows

/** A long paste waiting in the composer: a Markdown file tile the size of an image thumbnail. */
export function PastedDoc(props: { name: string; size: number }) {
  return (
    <View
      testID="pasted-doc"
      accessibilityLabel={props.name}
      style={{
        width: props.size, height: props.size, borderRadius: corner.field, borderCurve: "continuous",
        borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface,
        alignItems: "center", justifyContent: "center", gap: 3,
      }}
    >
      <Icon name="document" size={18} tint={colors.muted} />
    </View>
  );
}

/** Whether a file opens in the reader: a report, and a page where there is an engine to show it. */
export const opensHere = (name: string) => isDoc(name) || (isPage(name) && showsPages());

/** A Markdown report or a page attached to a message: opens it in the reader dialog or sheet. */
export function DocAttachment(props: { src: string; name: string; testID?: string }) {
  const active = () => reading()?.src === props.src && reading()?.at === readerAt();
  const page = isPage(props.name);
  const name = () => recoveredName(props.src, props.name);
  return (
    <View
      testID={props.testID ?? "doc-attachment"}
      role="button"
      accessibilityLabel={L(`Open ${name() ?? props.name}`, `打开 ${name() ?? props.name}`)}
      accessibilityState={{ selected: active() }}
      onPress={() => {
        if (!opensHere(props.name)) return void openUrl(props.src).catch(() => {});
        reading.set(active() ? null : { src: props.src, name: props.name, at: readerAt() });
      }}
      hoverStyle={active() ? undefined : hovered()}
      activeStyle={{ opacity: 0.8 }}
      focusStyle={focusRing()}
      style={{
        flexDirection: "row", alignItems: "center", gap: 10, width: 480, maxWidth: "100%",
        paddingVertical: 10, paddingHorizontal: 12, borderRadius: corner.field, borderCurve: "continuous",
        cursor: "pointer", ...(active() ? { backgroundColor: colors.selected } : raise()),
      }}
    >
      <Icon name={page ? "sliders" : "document"} size={18} tint={colors.text} />
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <T t="row" w={600} lines={2}>{name() || (page && titleOf(props.src)) || stem(props.name)}</T>
        <T t="cap" w={400} c={colors.muted} lines={1}>
          {page ? (active() ? L("Interactive page · Open", "互动页面 · 已打开") : L("Interactive page", "互动页面"))
            : active() ? L("Markdown · Reading", "Markdown · 正在阅读") : L("Markdown · Report", "Markdown · 报告")}
        </T>
      </View>
      <Icon name="chevron" size={14} weight={2.2} tint={colors.faint} />
    </View>
  );
}

/**
 * macOS sends Copy to the input that has the keyboard, so with a box still focused, text selected on the page above it
 * cannot be copied (NSH before #1410). A press on a page with no input of its own gives the keyboard back to the window.
 */
export const releaseKeyboard = () => { if (platform.os === "macos") Keyboard.dismiss(); };

// ---------------------------------------------------------------- numeric table

function NumericTable(props: { head: string[]; rows: NumericCell[][]; labelFirst: boolean; scale: number; wide: boolean }) {
  const k = () => props.scale;
  const numCols = () => props.head.length - (props.labelFirst ? 1 : 0);
  return (
    <View
      testID="doc-num-table"
      style={{
        borderTopWidth: 1.5, borderTopColor: colors.text,
        borderBottomWidth: 0.75, borderBottomColor: colors.line,
        marginVertical: 8 * k(),
      }}
    >
      <View style={{ flexDirection: "row", paddingVertical: 10 * k(), borderBottomWidth: 0.75, borderBottomColor: colors.line, gap: 8 }}>
        {props.head.map((h, col) => (
          <T
            w={600}
            c={colors.muted}
            align={props.labelFirst && col === 0 ? undefined : "right"}
            style={{ flex: 1, fontSize: (props.wide ? 12.5 : 15) * k(), lineHeight: (props.wide ? 18 : 21) * k() }}
          >
            {h}
          </T>
        ))}
      </View>
      {props.rows.map((r, ri) => (
        <View
          style={{
            flexDirection: "row", alignItems: "baseline", paddingVertical: 11 * k(), gap: 8,
            ...(ri < props.rows.length - 1 ? { borderBottomWidth: 0.75, borderBottomColor: colors.line } : {}),
          }}
        >
          {r.map((cell, col) => {
            const isLabel = props.labelFirst && col === 0;
            const strong = !isLabel && (cell.bold || col === r.length - 1 || numCols() === 1);
            return (
              <T
                select
                num={!isLabel}
                align={isLabel ? undefined : "right"}
                w={isLabel ? 500 : strong ? 700 : 600}
                c={isLabel || strong ? colors.text : colors.muted}
                style={{
                  flex: 1,
                  fontSize: (isLabel ? (props.wide ? 15 : 19) : (props.wide ? 22 : 25)) * k(),
                  lineHeight: (isLabel ? (props.wide ? 22 : 28) : (props.wide ? 30 : 34)) * k(),
                  letterSpacing: isLabel ? 0 : -0.3,
                }}
              >
                {cell.text}
              </T>
            );
          })}
        </View>
      ))}
    </View>
  );
}

// ---------------------------------------------------------------- reader pane (DocPane)

const DOC_SCALES = [0.875, 1, 1.125, 1.25, 1.4];
/** The narrowest pane that also shows the report list beside the text. */
const DOC_LIST_MIN_PANE = 560;
/** Whether the reader's report list is folded away for wider text; kept for the session. */
const docListShut = signal(false);

async function saveTextFile(name: string, text: string): Promise<"saved" | "cancelled" | "failed"> {
  try {
    const path = await FileDialog.saveFile({ fileName: name });
    if (!path) return "cancelled";
    await fs.writeFile(path, text);
    return "saved";
  } catch {
    return "failed";
  }
}

/** What a phone's reader stands on, down to the edge of the screen. */
export const readerGround = () => (isDark() ? colors.window : colors.surface);

export type DocPaneProps = {
  doc: DocRef;
  wide: boolean;
  desk?: Desk;
  mode?: "dialog" | "page";
  expanded?: boolean;
  onExpand?: () => void;
  onClose?: () => void;
  onBack?: () => void;
  /** Reports to switch between, newest first. */
  docs?: ReportEntry[];
  onPick?: (d: DocRef) => void;
  /** The pane's width when known from the caller. */
  width?: number;
  /** Something of the app lies over the pane. */
  covered?: boolean;
};

/**
 * The report reader: hero title, reading minutes, Markdown through `desk.rich(…, true)`, large numeric tables,
 * copy full text, download, zoom, full window, close, and a Try again state when loading fails.
 * An agent's HTML page takes the whole pane instead of the text, without what only a text has (zoom, copy).
 */
export function DocPane(props: DocPaneProps) {
  const others = () => props.docs ?? [];
  const measured = signal(0);
  const paneWidth = () => props.width || measured() || (props.wide ? Math.max(0, windowSize().width - 544) : windowSize().width);
  const listable = () => props.wide && (props.mode === "page" ? others().length >= 1 : others().length > 1) && paneWidth() >= DOC_LIST_MIN_PANE;
  const listed = () => listable() && !docListShut();
  const at = () => others().findIndex((d) => d.src === props.doc.src);
  const go = (by: number) => { const i = at() + by; const d = others()[i]; if (i >= 0 && d) props.onPick?.(d); };
  const edge = () => hasWindow && props.mode === "dialog" && !!props.expanded;

  const step = signal(1);
  const scale = () => DOC_SCALES[step()];
  const sizeOpen = signal(false);
  const copied = signal("");
  let copyTimer: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => clearTimeout(copyTimer));

  const note = (msg: string) => {
    clearTimeout(copyTimer);
    copied.set(msg);
    copyTimer = setTimeout(() => copied.set(""), 3500);
  };

  // Look up cached or newly fetched body once per report: the list makes its entries anew with every status and message.
  const src = computed(() => props.doc.src), key = computed(() => cacheKey(props.doc));
  const cell = computed(() => { key(); return untracked(() => docBody(props.doc, props.desk?.hub)); });
  const body = () => cell()();

  // Defer rendering a newly switched report by one frame so switching feels instant.
  const shown = signal("");
  effect(() => {
    const now = src();
    sizeOpen.set(false);
    const t = setTimeout(() => shown.set(now), 16);
    cleanup(() => clearTimeout(t));
  });
  const ready = () => shown() === props.doc.src && body().text !== null;

  const page = () => isPage(props.doc.name);
  // made once for each page: a new theme would load it anew and lose what was entered
  const html = computed(() => (page() && ready() ? pageHtml(body().text!, untracked(isDark)) : null));
  // WebView2 is a window of its own that stays above whatever the app draws over it
  const webPage = (text: () => string) => (
    <View style={{ flex: 1, display: platform.os === "windows" && props.covered ? "none" : "flex" }}>
      <WebPage html={text()} onFail={() => { showsPages.set(false); props.onClose?.(); void openUrl(props.doc.src).catch(() => {}); }} />
    </View>
  );

  // Match the open doc back to an event when ts/task were not passed (e.g. opened from a message attachment).
  const inferred = computed(() => {
    const d = props.doc;
    if ((d.ts && d.task) || d.filePath || !props.desk) return { ts: d.ts, task: d.task };
    const clean = d.src.split("?")[0];
    for (const e of [...props.desk.hub.events()].reverse()) {
      const hit = (e.attachments ?? []).some((p) => clean.endsWith(p))
        || (e.text && e.text.includes(clean.slice(clean.indexOf("/media/"))));
      if (hit) return { ts: d.ts ?? e.ts, task: d.task ?? (e.ref && /^T-/.test(e.ref) ? e.ref : undefined) };
    }
    return { ts: d.ts, task: d.task };
  });

  const taskInfo = computed(() => {
    const id = inferred().task;
    if (!id || !props.desk) return null;
    const s = props.desk.hub.status();
    const t = [...(s?.active ?? []), ...(s?.recent ?? [])].find((x) => x.id === id);
    return { id, title: t?.title ?? id, when: t?.finished ? timeOf(t.finished) : t?.updated ? timeOf(t.updated) : "" };
  });

  const parsed = computed(() => (body().text !== null ? splitReport(body().text!) : { heading: null, chunks: [] as ReportChunk[] }));
  const headingText = () => parsed().heading ?? nameOf(props.doc);
  const metaLine = computed(() => {
    const text = body().text;
    const mins = text !== null ? readingMinutes(text) : null;
    return [whenOf(inferred().ts), mins !== null ? L(`${mins} min read`, `${mins} 分钟读完`) : ""].filter(Boolean).join(" · ");
  });

  const adjacent = computed(() => {
    if (listed() || others().length < 2) return null;
    const i = at();
    if (i < 0) return null;
    if (i + 1 < others().length) return { doc: others()[i + 1], older: true };
    return { doc: others()[i - 1], older: false };
  });

  const copyAll = async () => {
    const text = untracked(() => body().text);
    if (!text) return;
    await Clipboard.writeText(text).catch(() => {});
    note(L("Copied full text", "已复制全文"));
  };

  const downloadDoc = async () => {
    const d = props.doc;
    if (/^https?:\/\//i.test(d.src)) {
      void openUrl(d.src).catch(() => {});
      return;
    }
    const text = untracked(() => body().text);
    if (!text) return;
    const r = await saveTextFile(d.name, text);
    if (r === "saved") note(L(`Saved ${d.name}`, `已保存 ${d.name}`));
    else if (r === "failed") await copyAll();
  };

  const renderMarkdown = (md: string) => (props.desk ? props.desk.rich(md, true, scale()) : <Rich text={md} scale={scale()} report />);

  const listGroups = computed(() => groupByDay(others(), (d) => d.ts, 1));

  const btn = (p: { id: string; icon: IconName; label: string; on?: boolean; disabled?: boolean; onPress: () => void }) => (
    <IconButton testID={p.id} icon={p.icon} label={p.label} size="sm" selected={p.on} disabled={p.disabled} onPress={p.onPress} />
  );

  const listW = () => (paneWidth() < 720 ? 228 : 248);
  /** The room the text has: at most 760 with its margins, in a window also those of its sheet. */
  const textWidth = () => (props.wide ? Math.min(760, paneWidth() - (listed() ? listW() : 0)) - 104 : Math.min(760, paneWidth()) - 32);
  const large = (c: ReportChunk) => (c.kind === "table" && tableFits(c, textWidth(), props.wide, scale()) ? c : null);

  // Article body shared by phone and window layouts.
  const articleBody = () => (
    <If
      when={ready()}
      else={
        <V gap={12} style={{ alignItems: "flex-start", paddingVertical: 8 }}>
          <If when={gone().has(props.doc.src)}><T testID="doc-heading" t="title2" header>{nameOf(props.doc)}</T></If>
          <H gap={8} style={{ alignItems: "flex-start", maxWidth: "100%" }}>
            <If when={!!body().error}><Icon name="warning" size={18} tint={colors.warn} /></If>
            <T testID="doc-status" t="subh" c={body().error ? colors.warn : colors.muted} style={{ flexShrink: 1 }}>{body().error || L("Loading…", "读取中…")}</T>
          </H>
          <If when={!!body().error && !gone().has(props.doc.src)}>
            <Button testID="doc-retry" size="sm" label={L("Try again", "重试")} onPress={() => retryDoc(props.doc, cell(), props.desk?.hub)} />
          </If>
        </V>
      }
    >
      <V gap={0}>
        <T
          testID="doc-heading"
          select
          header
          style={{
            fontSize: (props.wide ? 27 : 34) * scale(),
            lineHeight: (props.wide ? 34 : 42) * scale(),
            fontWeight: "700",
            letterSpacing: props.wide ? -0.4 : -0.5,
          }}
        >
          {headingText()}
        </T>
        <If when={metaLine()}>
          <T testID="doc-meta" t="subh" c={colors.muted} num style={{ marginTop: 6 }}>{metaLine()}</T>
        </If>
        <View style={{ width: 34, height: 4, borderRadius: 2, marginTop: 18, marginBottom: 18, ...well() }} />
        <V gap={12}>
          <Each of={parsed().chunks}>
            {(c) => (
              <If when={large(c())} else={renderMarkdown(c().text)}>
                {(t) => <NumericTable head={t().head} rows={t().rows} labelFirst={t().labelFirst} scale={scale()} wide={props.wide} />}
              </If>
            )}
          </Each>
        </V>
      </V>
    </If>
  );

  const relatedFooter = () => (
    <If when={ready() && (!!taskInfo() || !!adjacent())}>
      <Group testID="doc-related">
        <If when={taskInfo()}>
          {(t) => (
            <Row
              testID="doc-task"
              icon="check"
              title={t().title}
              sub={t().when ? L(`Task that wrote this report · ${t().when}`, `写这份报告的任务，${t().when} 完成`) : L("Task that wrote this report", "写这份报告的任务")}
              go
              onPress={() => { props.onClose?.(); props.desk?.open({ name: "task", id: t().id }); }}
            />
          )}
        </If>
        <If when={adjacent()}>
          {(a) => (
            <Row
              testID="doc-adjacent"
              icon="document"
              title={nameOf(a().doc)}
              sub={a().older ? L("Older report", "较早的报告") : L("Newer report", "较新的报告")}
              go
              onPress={() => props.onPick?.(a().doc)}
            />
          )}
        </If>
      </Group>
    </If>
  );

  // ---------------- phone layout (P-Report) ----------------
  if (!props.wide) {
    return (
      <View testID="doc-reader" style={{ flex: 1, minWidth: 0, backgroundColor: readerGround() }}>
        <View
          style={{
            height: 56, flexShrink: 0, flexDirection: "row", alignItems: "center", justifyContent: "space-between",
            paddingHorizontal: 16, borderBottomWidth: 0.5, borderBottomColor: colors.line,
          }}
        >
          <View style={{ flex: 1, flexDirection: "row", alignItems: "center" }}>
            <If when={props.onBack}>
              <IconButton testID="back" icon="back" label={L("Back", "返回")} variant="float" onPress={props.onBack!} />
            </If>
            <If when={!props.onBack && props.mode !== "page" && props.onClose}>
              <IconButton testID="doc-close" icon="close" label={L("Close reader", "关闭阅读栏")} variant="float" onPress={props.onClose!} />
            </If>
          </View>
          <T t="head" lines={1} testID={props.mode === "page" ? "page-title" : "doc-title"} style={{ flexShrink: 1 }}>{page() ? nameOf(props.doc) : L("Report", "报告")}</T>
          <View style={{ flex: 1, flexDirection: "row", justifyContent: "flex-end" }}>
            <View style={{ flexDirection: "row", borderRadius: 22, borderCurve: "continuous", ...float() }}>
              <If when={!page()}><View
                role="button"
                testID="doc-text-size"
                accessibilityLabel={L("Text size", "文字大小")}
                accessibilityState={{ expanded: sizeOpen() }}
                onPress={() => sizeOpen.set(!sizeOpen())}
                activeStyle={{ opacity: 0.7 }}
                focusStyle={focusRing()}
                style={{ width: 46, height: 44, flexDirection: "row", alignItems: "baseline", justifyContent: "center", paddingTop: 10 }}
              >
                <T w={600} style={{ fontSize: 14, lineHeight: 22 }}>A</T>
                <T w={600} style={{ fontSize: 20, lineHeight: 22 }}>A</T>
              </View></If>
              <Menu
                align="end"
                offset={6}
                margin={12}
                onOpenChange={({ open }) => { if (open) sizeOpen.set(false); }}
                popupStyle={menuBox(menuPopup())}
                popupStartingStyle={menuEnter("bottom")}
                trigger={
                  <View
                    role="button"
                    testID="doc-share"
                    accessibilityLabel={L("Share", "分享")}
                    activeStyle={{ opacity: 0.7 }}
                    focusStyle={focusRing()}
                    style={{ width: 46, height: 44, alignItems: "center", justifyContent: "center" }}
                  >
                    <Icon name="share" size={20} weight={2} tint={colors.text} />
                  </View>
                }
              >
                <MenuPanel>
                  <If when={!page()}><MenuRow testID="doc-copy" icon="copy" label={L("Copy full text", "复制全文")} disabled={!body().text} onSelect={() => void copyAll()} /></If>
                  <MenuRow testID="doc-download" icon="download" label={L("Download", "下载")} onSelect={() => void downloadDoc()} />
                </MenuPanel>
              </Menu>
            </View>
          </View>
        </View>

        <If when={html()} else={
          <Scroll style={{ flex: 1 }} onTouchStartCapture={releaseKeyboard}>
            <View selectable style={{ width: "100%", maxWidth: 760, alignSelf: "center", paddingHorizontal: 16, paddingTop: 22, paddingBottom: 64, gap: 28 }}>
              {articleBody()}
              {relatedFooter()}
            </View>
          </Scroll>
        }>{(text) => webPage(text)}</If>

        <If when={sizeOpen()}>
          <View
            role="button"
            accessibilityLabel={L("Close text size", "关上文字大小")}
            onPress={() => sizeOpen.set(false)}
            style={{ position: "absolute", top: 56, left: 0, right: 0, bottom: 0 }}
          />
          <View
            role="group"
            testID="doc-size-bar"
            accessibilityLabel={L("Text size", "文字大小")}
            style={{
              position: "absolute", top: 62, right: 16, width: 264, height: 56, borderRadius: 28,
              borderCurve: "continuous", paddingHorizontal: 8, flexDirection: "row", alignItems: "center", gap: 6,
              ...float(true),
            }}
          >
            <View
              role="button"
              testID="doc-zoom-out"
              accessibilityLabel={L("Smaller text", "缩小文字")}
              accessibilityState={{ disabled: step() === 0 }}
              onPress={() => step.set(Math.max(0, step() - 1))}
              style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center", opacity: step() === 0 ? 0.35 : 1 }}
            >
              <T w={600} style={{ fontSize: 15, lineHeight: 22 }}>A</T>
            </View>
            <View style={{ flex: 1, alignItems: "center", gap: 4 }}>
              <View style={{ width: "100%", height: 5, borderRadius: 3, flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 4, ...well() }}>
                {DOC_SCALES.map((_, i) => (
                  <View style={{ width: i === step() ? 14 : 4, height: i === step() ? 14 : 4, borderRadius: 7, backgroundColor: i === step() ? colors.text : colors.faint }} />
                ))}
              </View>
              <T testID="doc-scale" t="cap" c={colors.muted} num>{`${Math.round(scale() * 100)}%`}</T>
            </View>
            <View
              role="button"
              testID="doc-zoom-in"
              accessibilityLabel={L("Larger text", "放大文字")}
              accessibilityState={{ disabled: step() === DOC_SCALES.length - 1 }}
              onPress={() => step.set(Math.min(DOC_SCALES.length - 1, step() + 1))}
              style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center", opacity: step() === DOC_SCALES.length - 1 ? 0.35 : 1 }}
            >
              <T w={600} style={{ fontSize: 23, lineHeight: 24 }}>A</T>
            </View>
          </View>
        </If>

        <If when={copied()}>
          <View style={{ position: "absolute", left: 20, right: 20, bottom: 20, alignItems: "center", pointerEvents: "none" }}>
            <View testID="doc-copied" role="status" style={{ height: 44, paddingHorizontal: 18, borderRadius: 22, flexDirection: "row", alignItems: "center", gap: 8, ...float(true) }}>
              <Icon name="check" size={16} weight={2.4} tint={colors.text} />
              <T t="subh" w={500}>{copied()}</T>
            </View>
          </View>
        </If>
      </View>
    );
  }

  // ---------------- window layout (M-Done / Reports split view) ----------------
  return (
    <View
      testID="doc-reader"
      onLayout={({ bounds }) => { if (bounds.size.width > 0) measured.set(bounds.size.width); }}
      style={{ flex: 1, minWidth: 0, backgroundColor: colors.list }}
    >
      <View
        desktop={props.mode === "page" ? { windowDrag: true } : undefined}
        style={{
          flexDirection: "row", alignItems: "center", gap: 2, height: size.bar, flexShrink: 0,
          paddingLeft: 12 + (edge() ? titleBar().left : 0),
          paddingRight: 10 + (edge() || (hasWindow && props.mode === "page") ? titleBar().right : 0),
          borderBottomWidth: 1, borderBottomColor: colors.line, backgroundColor: colors.window,
        }}
      >
        <If when={props.onBack}>
          {btn({ id: "back", icon: "back", label: L("Back", "返回"), onPress: props.onBack! })}
        </If>
        <If when={listable()} else={<Icon name={page() ? "sliders" : "document"} size={16} tint={colors.muted} />}>
          {btn({ id: "doc-list-toggle", icon: "contents", label: docListShut() ? L("Show report list", "显示报告列表") : L("Hide report list", "隐藏报告列表"), onPress: () => docListShut.set(!docListShut()) })}
        </If>
        <If
          when={!listed() && others().length > 1}
          else={
            <T
              testID={props.mode === "page" ? "page-title" : "doc-title"}
              t="head"
              lines={1}
              style={{ flex: 1, minWidth: 0, marginLeft: 8, marginRight: 6 }}
            >
              {props.mode === "page" && listed() ? L("Reports", "报告") : nameOf(props.doc)}
            </T>
          }
        >
          <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", marginLeft: 4, marginRight: 6 }}>
            <Menu
              align="start"
              offset={4}
              margin={8}
              popupStyle={touch ? menuPopup() : { ...menuBox(), maxWidth: 420, maxHeight: 420 }}
              popupStartingStyle={touch ? undefined : menuEnter("bottom")}
              trigger={
                <View
                  role="button"
                  testID="doc-switch"
                  accessibilityLabel={L("Recent reports", "最近的报告")}
                  hoverStyle={hovered()}
                  style={{ flexShrink: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 4, height: 28, paddingHorizontal: 6, borderRadius: corner.icon, cursor: "default" }}
                >
                  <T testID={props.mode === "page" ? "page-title" : "doc-title"} t="head" lines={1} style={{ flexShrink: 1 }}>
                    {nameOf(props.doc)}
                  </T>
                  <Icon name="chevron-down" size={13} tint={colors.faint} />
                </View>
              }
            >
              <MenuPanel>
                {others().map((r) => {
                  const d = () => r;
                  return (
                    <MenuRow testID="doc-switch-item" icon={d().src === props.doc.src ? "check" : "document"} onSelect={() => props.onPick?.(d())}>
                      <T t="row" w={d().src === props.doc.src ? 600 : 400} lines={1} style={{ flex: 1 }}>{nameOf(r)}</T>
                      <T t="cap" c={colors.faint} num>{clock(d().ts)}</T>
                    </MenuRow>
                  );
                })}
              </MenuPanel>
            </Menu>
          </View>
        </If>
        <If when={others().length > 1}>
          {btn({ id: "doc-newer", icon: "chevron-up", label: L("Newer report", "较新的报告"), disabled: at() <= 0, onPress: () => go(-1) })}
          {btn({ id: "doc-older", icon: "chevron-down", label: L("Older report", "较早的报告"), disabled: at() < 0 || at() >= others().length - 1, onPress: () => go(1) })}
        </If>
        <If when={!page()}>
          {btn({ id: "doc-zoom-out", icon: "zoom-out", label: L("Smaller text", "缩小文字"), disabled: step() === 0, onPress: () => step.set(Math.max(0, step() - 1)) })}
          <T testID="doc-scale" t="cap" c={colors.muted} num align="center" style={{ width: 38 }}>{`${Math.round(scale() * 100)}%`}</T>
          {btn({ id: "doc-zoom-in", icon: "zoom-in", label: L("Larger text", "放大文字"), disabled: step() === DOC_SCALES.length - 1, onPress: () => step.set(Math.min(DOC_SCALES.length - 1, step() + 1)) })}
          {btn({ id: "doc-copy", icon: "copy", label: L("Copy full text", "复制全文"), disabled: !body().text, onPress: () => void copyAll() })}
        </If>
        {btn({ id: "doc-download", icon: "download", label: L("Download", "下载"), onPress: () => void downloadDoc() })}
        <If when={props.mode !== "page" && props.onExpand}>
          {btn({ id: "doc-expand", icon: props.expanded ? "minimize" : "maximize", label: props.expanded ? L("Restore reader", "还原阅读栏") : L("Maximize reader", "放大阅读栏"), on: props.expanded, onPress: () => props.onExpand?.() })}
        </If>
        <If when={props.mode !== "page"}>
          {btn({ id: "doc-close", icon: "close", label: L("Close reader", "关闭阅读栏"), onPress: () => props.onClose?.() })}
        </If>
      </View>

      <View style={{ flex: 1, flexDirection: "row", minHeight: 0 }}>
        <If when={listed()}>
          <Scroll
            testID="doc-list"
            style={{ width: listW(), flexShrink: 0, backgroundColor: colors.list, borderRightWidth: 1, borderRightColor: colors.line }}
          >
            <View style={{ padding: 10, gap: 14 }}>
              <Each of={listGroups()} key={(g) => g.key}>
                {(g) => (
                  <V gap={4}>
                    <T t="cap" w={600} c={colors.muted} header style={{ paddingHorizontal: 10 }}>
                      {dayRangeLabel(g().newest, g().oldest)}
                    </T>
                    <V gap={1}>
                      <Each of={g().items} key={(d) => d.src}>
                        {(d) => {
                          const on = () => d().src === props.doc.src;
                          const label = () => nameOf(d()), under = () => underName(d());
                          return (
                            <View
                              role="button"
                              testID="doc-list-item"
                              accessibilityLabel={label()}
                              accessibilityState={{ selected: on() }}
                              onPress={() => { if (!on()) props.onPick?.(d()); }}
                              hoverStyle={on() ? undefined : hovered()}
                              focusStyle={focusRing(-2)}
                              style={{
                                gap: 2, paddingHorizontal: 10, paddingVertical: 7, borderRadius: corner.item,
                                borderCurve: "continuous", cursor: "default",
                                backgroundColor: on() ? colors.selected : "transparent",
                              }}
                            >
                              <T t="row" w={on() ? 600 : 400} c={gone().has(d().src) ? colors.muted : colors.text} lines={2}>{label()}</T>
                              <H gap={6}>
                                <If when={under()}><T t="cap" w={400} c={colors.muted} lines={1} style={{ flex: 1 }}>{under()}</T></If>
                                <T t="cap" w={400} c={colors.faint} num style={{ flexShrink: 0 }}>{g().newest === g().oldest ? timeOf(d().ts) : clock(d().ts)}</T>
                              </H>
                            </View>
                          );
                        }}
                      </Each>
                    </V>
                  </V>
                )}
              </Each>
            </View>
          </Scroll>
        </If>

        <If when={html()} else={
          <Scroll style={{ flex: 1 }} onTouchStartCapture={releaseKeyboard}>
            <View selectable style={{ width: "100%", maxWidth: 760, alignSelf: "center", padding: 20, paddingBottom: 40, gap: 16 }}>
              <View style={{ ...raise(), borderRadius: 16, borderCurve: "continuous", paddingHorizontal: 32, paddingTop: 28, paddingBottom: 34 }}>
                {articleBody()}
              </View>
              {relatedFooter()}
            </View>
          </Scroll>
        }>{(text) => webPage(text)}</If>
      </View>

      <If when={copied()}>
        <View style={{ position: "absolute", left: 0, right: 0, bottom: 20, alignItems: "center", pointerEvents: "none" }}>
          <View testID="doc-copied" role="status" style={{ height: 38, paddingHorizontal: 16, borderRadius: 19, flexDirection: "row", alignItems: "center", gap: 8, ...float(true) }}>
            <Icon name="check" size={16} weight={2.4} tint={colors.text} />
            <T t="body" w={500}>{copied()}</T>
          </View>
        </View>
      </If>
    </View>
  );
}

// ---------------------------------------------------------------- Reports page

/**
 * The Reports page: every Markdown report from messages and `reports/`, grouped by day and called by what it is about.
 * In a window the list sits beside the open report; on a phone the list opens the report (`src`) as a page of its own.
 */
export function ReportsPage(props: { desk: Desk; src?: string }) {
  const d = props.desk;
  const frame = Frame();
  const picked = signal<string | null>(props.src ?? null);
  const filesLoaded = signal(false), error = signal("");

  // One lightweight list call for reports saved under `reports/`; ignored on older servers that lack it.
  let alive = true;
  cleanup(() => { alive = false; });
  const load = async () => {
    const r = await d.hub.api("GET", "/api/files/list?prefix=reports/");
    if (!alive) return;
    if (r.ok && Array.isArray(r.data.files)) {
      const md = (r.data.files as DataFile[]).filter((f) => isDoc(f.path));
      for (const f of md) if (f.title) noteTitle(`file:${f.path}`, f.title);
      saved.set(md);
    }
    error.set(r.ok || r.status === 404 || r.status === 403 ? "" : L(`The saved reports could not be read: ${failure(r)}`, `保存的报告没读出来：${failure(r)}`));
    filesLoaded.set(true);
  };
  // Also when the list is back on top; the page of one report has the list from the page below.
  effect(() => { if (frame.top() && !props.src) untracked(() => void load()); });

  const docs = computed((): ReportEntry[] => {
    const { docs: sent, taskByFile } = collectEventReports(d.hub.events(), d.hub.cfg.url, d.hub.cfg.token);
    const files = saved().map((f): ReportEntry => {
      const name = attachmentName(f.path), named = taskByFile.get(f.path), by = named ?? f.used?.[0];
      // The run that saved it also sent it: one report, in the file's text, which a later run brings up to date.
      const at = sent.findIndex((e) => e.name === name && ((!!by && e.task === by) || (!!f.updated && dayKey(e.ts) === dayKey(f.updated))));
      const twin = at < 0 ? undefined : sent.splice(at, 1)[0], task = named ?? twin?.task ?? by;
      return {
        src: `file:${f.path}`, name, ts: f.updated ?? twin?.ts ?? "", filePath: f.path,
        ...(twin ? { sent: twin.src, about: twin.about } : {}), ...(f.title ? { title: f.title } : {}), ...(task ? { task } : {}),
      };
    });
    const s = d.hub.status(), titles = new Map([...(s?.recent ?? []), ...(s?.active ?? [])].map((t) => [t.id, t.title]));
    return [...sent, ...files].map((x) => (titles.has(x.task ?? "") ? { ...x, about: titles.get(x.task!) } : x)).sort((a, b) => String(b.ts).localeCompare(String(a.ts)));
  });

  // It may have been picked as a message's attachment before the files were listed.
  const chosen = () => { const src = picked(); return src ? docs().find((x) => x.src === src || x.sent === src) ?? null : null; };
  const current = () => chosen() ?? docs()[0] ?? null;
  // A window opens with the newest one, and keeps it when another arrives.
  effect(() => { if (d.wide() && d.hub.loaded() && filesLoaded() && !picked() && docs().length) picked.set(docs()[0].src); });
  const dayGroups = computed(() => groupByDay(docs(), (x) => x.ts, 1));
  const unread = () => <Problem testID="reports-error" text={error()} again={load} />;

  return (
    <If
      when={docs().length > 0}
      else={
        <Screen testID="reports" title={L("Reports", "报告")} head="large">
          <If when={filesLoaded()} else={<T t="subh" c={colors.muted}>{L("Loading…", "读取中…")}</T>}>
            <If when={!error()} else={unread()}>
              <Nothing
                testID="reports-empty"
                icon="document"
                title={L("No reports yet", "还没有报告")}
                text={L("Reports attached to messages and saved by tasks appear here.", "附在消息里的报告和任务生成的报告都会列在这里。")}
              />
            </If>
          </If>
        </Screen>
      }
    >
      <If
        when={d.wide()}
        else={
          <If
            when={chosen()}
            else={
              <Screen
                testID="reports"
                title={L("Reports", "报告")}
                head="large"
              >
                {unread()}
                <Each of={dayGroups()} key={(g) => g.key}>
                  {(g) => (
                    <Group title={dayRangeLabel(g().newest, g().oldest)}>
                      <Each of={g().items} key={(r) => r.src}>
                        {(r) => (
                          <Row
                            testID="reports-item"
                            title={nameOf(r())}
                            lines={2}
                            c={gone().has(r().src) ? colors.muted : undefined}
                            sub={underName(r())}
                            trail={timeOf(r().ts)}
                            go
                            onPress={() => d.open({ name: "reports", src: r().src })}
                          />
                        )}
                      </Each>
                    </Group>
                  )}
                </Each>
              </Screen>
            }
          >
            <View testID="reports" style={{ flex: 1, paddingTop: safeArea().top, paddingBottom: safeArea().bottom, backgroundColor: isDark() ? colors.window : colors.surface }}>
              <DocPane desk={d} mode="page" wide={false} doc={current()!} docs={docs()} onPick={(x) => picked.set(x.src)} onBack={props.src ? frame.back() : () => picked.set(null)} />
            </View>
          </If>
        }
      >
        <View testID="reports" style={{ flex: 1, minWidth: 0 }}>
          <DocPane desk={d} mode="page" wide doc={current()!} docs={docs()} onPick={(x) => picked.set(x.src)} onBack={frame.back()} />
          <If when={error()}><View style={{ paddingHorizontal: 20, paddingVertical: 10, borderTopWidth: 1, borderTopColor: colors.line }}>{unread()}</View></If>
        </View>
      </If>
    </If>
  );
}
