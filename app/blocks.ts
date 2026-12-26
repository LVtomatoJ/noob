// What an agent may ask the app to draw under its words: a few kinds of block, as data. The agent picks a kind and fills it
// in; how it looks, where a link goes and what a press does belong to the app (app/blocks-view.tsx). Read here on the machine
// that ran the agent and again in the app, because the server in between passes on whatever it is sent. No UI in this file.

export type Block =
  | { type: "compare"; title?: string; from: string; to: string; rows: { label: string; from: string | number; to: string | number; unit?: string }[] }
  | { type: "bars"; title?: string; unit?: string; items: { label: string; value: number }[] }
  | { type: "sources"; title?: string; items: { title: string; note?: string; url?: string; ref?: string }[] }
  | { type: "next"; items: string[] };

const MAX_BLOCKS = 3, MAX_ROWS = 8;
/** Of all blocks of a message together, as JSON: a machine's queue to the server stops at an event it refuses. */
const MAX_SIZE = 6000;

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" ? (v as Obj) : {});
/** One line, without the invisible characters that turn text around or hide it. A longer one shows that it was cut. */
function line(v: unknown, max = 80): string {
  if (typeof v === "number" ? !Number.isFinite(v) : typeof v !== "string") return "";
  const s = [...String(v).replace(/[\s\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ").replace(/[\p{Default_Ignorable_Code_Point}\u061c\u2800]/gu, "").trim()];
  return s.length > max ? `${s.slice(0, max - 1).join("")}…` : s.join("");
}
const number = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && Math.abs(v) < 1e15;
/** The site of a web address, as the app shows it beside the link; null for anything else, and for one with a name before an "@". */
export const siteOf = (url: string): string | null => /^https?:\/\/([a-z0-9.-]+(?::\d+)?)(?:[/?#][^\s\\]*)?$/i.exec(url)?.[1].toLowerCase() ?? null;

/** Every row of a list, or null when one is not usable: a block is shown whole or not at all, never with a row missing. */
function rows<T>(v: unknown, min: number, max: number, read: (x: unknown) => T | null): T[] | null {
  if (!Array.isArray(v) || v.length < min || v.length > max) return null;
  const out = v.map(read);
  return out.every((x) => x !== null) ? (out as T[]) : null;
}

function readBlock(v: unknown, ask: boolean): Block | null {
  const b = obj(v), title = line(b.title) || undefined;
  if (b.type === "compare") {
    const from = line(b.from, 24), to = line(b.to, 24), value = (x: unknown) => (number(x) ? x : line(x, 40));
    const list = rows(b.rows, 1, MAX_ROWS, (x) => {
      const r = obj(x), label = line(r.label, 40), a = value(r.from), z = value(r.to), unit = line(r.unit, 12) || undefined;
      return label && a !== "" && z !== "" ? { label, from: a, to: z, unit } : null;
    });
    return from && to && list ? { type: "compare", title, from, to, rows: list } : null;
  }
  if (b.type === "bars") {
    const items = rows(b.items, 2, MAX_ROWS, (x) => { const r = obj(x), label = line(r.label, 40); return label && number(r.value) && r.value >= 0 ? { label, value: r.value } : null; });
    return items?.some((x) => x.value > 0) ? { type: "bars", title, unit: line(b.unit, 12) || undefined, items } : null;
  }
  if (b.type === "sources") {
    const items = rows(b.items, 1, 6, (x) => {
      const r = obj(x), name = line(r.title), note = line(r.note, 160) || undefined;
      const url = typeof r.url === "string" && r.url.length <= 300 && siteOf(r.url) ? r.url : undefined;
      const ref = typeof r.ref === "string" && /^[TDP]-[A-Z]?\d{4,}$/.test(r.ref) ? r.ref : undefined;
      return name && (url || ref) ? { title: name, note, url, ref } : null;
    });
    return items ? { type: "sources", title, items } : null;
  }
  // What the owner may say next. A card has its options for that. A message that names a card reads as its answer, and one
  // that starts with "/" as a command, so neither can be offered.
  if (b.type === "next" && !ask) {
    const items = rows(b.items, 1, 4, (x) => { const s = line(x, 999); return typeof x === "string" && s && s.length <= 80 && !/[DLP]-[A-Z]?\d{4,}/i.test(s) && !s.startsWith("/") ? s : null; });
    return items ? { type: "next", items } : null;
  }
  return null;
}

/** The blocks of `v` that can be drawn, and how many could not. Never throws. `ask`: they come with a question to the owner. */
export function readBlocks(v: unknown, ask = false): { blocks: Block[]; dropped: number } {
  const all = Array.isArray(v) ? v : v === undefined || v === null ? [] : [v];
  const blocks: Block[] = [];
  let size = 0;
  for (const x of all.slice(0, 20)) {
    const b = blocks.length < MAX_BLOCKS ? readBlock(x, ask) : null, n = b ? JSON.stringify(b).length : 0;
    if (b && size + n <= MAX_SIZE) { blocks.push(b); size += n; }
  }
  return { blocks, dropped: all.length - blocks.length };
}

/** An amount as the app writes it: thousands apart, two decimals at most (three digits that count below 1), then its unit. */
export function amount(v: number, unit = ""): string {
  const [whole, part] = String(Math.abs(v) < 1 ? Number(v.toPrecision(3)) : Math.round(v * 100) / 100).split(".");
  return `${whole.replace(/\B(?=(\d{3})+$)/g, ",")}${part ? `.${part}` : ""}${unit && !/^[%‰°]/.test(unit) ? " " : ""}${unit}`;
}

/** How `to` differs from `from`, worked out here and not taken from the agent; "" when they are the same, null when they are no numbers. */
export function change(from: string | number, to: string | number, unit?: string, points = "points"): string | null {
  if (typeof from !== "number" || typeof to !== "number") return null;
  if (from === to) return "";
  const sign = to > from ? "+" : "−", by = Math.abs(to - from), pct = (by / Math.abs(from)) * 100;
  if (/^[%‰]/.test(unit ?? "")) return `${sign}${amount(by)} ${unit!.startsWith("%") ? points : unit}`; // "+5%" beside two percentages reads as a wrong subtraction
  if (from <= 0 || to < 0) return `${sign}${amount(by, unit)}`;
  return pct < 0.1 ? `${sign}<0.1%` : `${sign}${amount(pct >= 10 ? Math.round(pct) : Math.round(pct * 10) / 10)}%`;
}
