/** A Markdown document (an agent's report) rather than an image: shown as a file card, opened in a reader. */
export const isDoc = (url: string) => /\.(md|markdown)(\?|$)/i.test(url);
/** An HTML page an agent made, to use rather than to read: opened inside the app, with nothing it could reach. */
export const isPage = (url: string) => /\.html?(\?|$)/i.test(url);
/** What a page may do: run what it came with. It loads and sends nothing. */
const PAGE_CSP = "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; form-action 'none'; base-uri 'none'";
/** A page as the app shows it. The policy stands in front, where the page cannot take it back; the rest is where its own rules win. */
export const pageHtml = (text: string, dark: boolean) =>
  `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${PAGE_CSP}"><meta name="viewport" content="width=device-width,initial-scale=1"><style>:root{color-scheme:${dark ? "dark" : "light"};font:16px/1.5 system-ui,sans-serif}</style>${text}`;
/** What a page calls itself. */
export const pageTitle = (text: string): string | null =>
  /<title[^>]*>([^<]*)<\/title>/i.exec(text)?.[1].replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim().slice(0, 80) || null;
/** A file the client can decode as an image: the types the server serves inline as images (cloud/src/uploads.ts).
 *  Anything else — a log, a patch, a pptx, an svg the server sends as a download — is a file card; sending it to the image
 *  decoder only ever fails, and a failed load reads as "the image expired" while the file is perfectly fine.
 *  Extensionless uploads and unnamed blob previews are images. */
export const isImage = (url: string) => {
  if (/^blob:/i.test(url)) return !isDoc(url);
  if (/^data:image\//i.test(url)) return true;
  const name = url.replace(/[?#].*$/, "").split("/").pop() || "";
  return !name.includes(".") || /\.(png|jpe?g|gif|webp|avif|heic|heif|bmp)$/i.test(name);
};
/** An attachment's file name for display, without the storage timestamps ("1731-1732-report.md" → "report.md"). */
export const attachmentName = (url: string) => {
  if (/^blob:/i.test(url) && url.includes("#")) return decodeURIComponent(url.slice(url.indexOf("#") + 1));
  const last = decodeURIComponent(url.replace(/[?#].*$/, "").split("/").pop() || "");
  return last.replace(/^(\d{10,}-)+/, "") || last;
};
/** Older uploads replaced every non-ASCII character with "_". Two "____.md" files need not be revisions of each other. */
export const lostAttachmentName = (name: string) => /^[-_.\s]+(?:\.[^.]+)?$/.test(name) || /^\.(md|markdown|html?)$/i.test(name);
export const attachmentKey = (path: string, name = attachmentName(path)) =>
  lostAttachmentName(name) ? path.replace(/[?#].*$/, "") : name;

/** On a task detail request only, recover headings for old, unnamed reports. Look up at most ten distinct media ids. */
export function reportTitles(events: { from?: string; attachments?: unknown }[], heading: (id: string) => string | null | undefined) {
  const seen = new Set<string>(), titles: Record<string, string> = {};
  for (let i = events.length - 1; i >= 0 && seen.size < 10; i--) {
    const e = events[i];
    if (e.from === "owner" || !Array.isArray(e.attachments)) continue;
    for (let j = e.attachments.length - 1; j >= 0 && seen.size < 10; j--) {
      const path = e.attachments[j];
      if (typeof path !== "string" || !/^\/media\/[\w.-]+\.(md|markdown)$/i.test(path) || seen.has(path)) continue;
      const name = attachmentName(path);
      if (!lostAttachmentName(name)) continue;
      seen.add(path);
      const title = heading(path.slice(7))?.trim();
      if (title && !lostAttachmentName(title)) titles[path] = title.slice(0, 160);
    }
  }
  return Object.keys(titles).length ? { reportTitles: titles } : {};
}

/** The default reach of `recentDocs`, in days. */
export const RECENT_DOC_DAYS = 7;
/**
 * The Markdown reports attached to `events` in the last `days` days (every one with `Infinity`), newest first, each
 * file once. A file uploaded again (a report rewritten after its first post) gets a new storage timestamp, so files
 * are told apart by their display name within one conversation (a task, a channel or the main chat) and only the
 * newest upload is listed; two tasks' `report.md` both list.
 */
export function recentDocs(events: { ts: string; attachments?: string[]; ref?: string; channel?: string }[], now = Date.now(), days = RECENT_DOC_DAYS): { path: string; name: string; ts: string }[] {
  const since = Number.isFinite(days) ? new Date(now - days * 86_400_000).toISOString() : "";
  const seen = new Set<string>();
  const out: { path: string; name: string; ts: string }[] = [];
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (e.ts < since) break;
    for (const path of [...(e.attachments ?? [])].reverse()) {
      const name = attachmentName(path);
      const key = `${e.ref ?? ""}|${e.channel ?? ""}|${attachmentKey(path, name)}`;
      if (!isDoc(path) || seen.has(key)) continue;
      seen.add(key);
      out.push({ path, name, ts: e.ts });
    }
  }
  return out;
}

/**
 * A report's title for lists: its first level-1 heading as plain text ("# **Q4** [plan](x)" → "Q4 plan"), or null
 * when it has none and the file name has to do.
 */
export function docTitle(text: string): string | null {
  let fence = false;
  for (const line of text.split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    if (fence) continue;
    const m = /^ {0,3}#\s+(.+?)(?:\s+#+)?\s*$/.exec(line);
    if (!m) continue;
    const plain = m[1]
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/(\*\*|__|\*|_|~~|`)(\S(?:.*?\S)?)\1/g, "$2")
      .trim();
    if (plain) return plain;
  }
  return null;
}
