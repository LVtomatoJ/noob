// What an agent may ask the app to draw under its words: a few kinds of block, as data. The agent picks a kind and fills it
// in; how it looks, where a link goes and what a press does belong to the app (app/blocks-view.tsx). Read here on the machine
// that ran the agent and again in the app, because the server in between passes on whatever it is sent. No UI in this file.

/** What a part or a step can be drawn as (app/ui/icons.tsx has them all). */
export const PICTURES = ["phone", "computer", "cloud", "mic", "chat", "doc", "key", "person", "noob", "web", "clock", "money", "box", "sum", "chart", "groups", "filter", "data", "bell", "shield", "bolt"] as const;
export type Picture = typeof PICTURES[number];

export type Block =
  | { type: "compare"; title?: string; from: string; to: string; rows: { label: string; from: string | number; to: string | number; unit?: string }[]; /** The one that was chosen. */ pick?: "from" | "to" }
  | { type: "bars"; title?: string; unit?: string; items: { label: string; value: number }[] }
  | { type: "stats"; title?: string; from?: string; items: { label: string; value: number | string; unit?: string; before?: number; max?: number }[] }
  | { type: "trend"; title: string; unit?: string; points: { label: string; value: number }[]; limit?: number; limit_label?: string }
  | { type: "checks"; title?: string; items: { label: string; state: "passed" | "failed" | "skipped"; note?: string }[] }
  | { type: "timeline"; title?: string; items: { time: string; text: string }[] }
  /** How a system is put together: its places (a phone, the cloud, a machine), the parts in them, and who hands what to whom. */
  | { type: "arch"; title?: string; places: { label: string; icon?: Picture }[]; parts: { label: string; note?: string; place: string }[]; links: { from: string; to: string; label?: string }[] }
  /** How something runs, or how a figure is worked out, step by step. `value`: the step's figure in the example, or what it hands on. */
  | { type: "flow"; title?: string; items: { label: string; icon?: Picture; value?: string }[] }
  /** What somebody thinks of doing, by topic. */
  | { type: "ideas"; title?: string; items: { label: string; points: string[] }[] }
  /** Lines of a file as they are, copied by the machine that read it, never by a model. `at`: the first one's number. */
  | { type: "code"; title?: string; file: string; at: number; lines: string[] }
  | { type: "sources"; title?: string; items: { title: string; note?: string; url?: string; ref?: string }[] }
  | { type: "next"; items: string[] };

export type Proof = Exclude<Block, { type: "sources" | "next" }>;
export const isProof = (b: Block): b is Proof => b.type !== "sources" && b.type !== "next";
export function checkCounts(b: Extract<Block, { type: "checks" }>) {
  const n = { failed: 0, skipped: 0, passed: 0 };
  for (const item of b.items) n[item.state]++;
  return n;
}

const MAX_BLOCKS = 3, MAX_ROWS = 8;
/** Of all blocks of a message together, as JSON: a machine's queue to the server stops at an event it refuses. */
const MAX_SIZE = 6000;
const PARTS = 16, LINKS = 20, CODE_LINES = 40, CODE_WIDTH = 220;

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
  const out = Array.from(v, read);
  return out.every((x) => x !== null) ? (out as T[]) : null;
}

const picture = (v: unknown) => PICTURES.find((p) => p === v);

/** One block, or null when it cannot be drawn. */
export function readBlock(v: unknown, ask = false): Block | null {
  const b = obj(v), title = line(b.title) || undefined;
  if (b.type === "compare") {
    const from = line(b.from, 24), to = line(b.to, 24), value = (x: unknown) => (number(x) ? x : line(x, 40));
    const list = rows(b.rows, 1, MAX_ROWS, (x) => {
      const r = obj(x), label = line(r.label, 40), a = value(r.from), z = value(r.to), unit = line(r.unit, 12) || undefined;
      return label && a !== "" && z !== "" ? { label, from: a, to: z, unit } : null;
    });
    const pick = b.pick === "from" || b.pick === "to" ? b.pick : undefined;
    return from && to && list ? { type: "compare", title, from, to, rows: list, ...(pick ? { pick } : {}) } : null;
  }
  if (b.type === "bars") {
    const items = rows(b.items, 2, MAX_ROWS, (x) => { const r = obj(x), label = line(r.label, 40); return label && number(r.value) && r.value >= 0 ? { label, value: r.value } : null; });
    return items?.some((x) => x.value > 0) ? { type: "bars", title, unit: line(b.unit, 12) || undefined, items } : null;
  }
  if (b.type === "stats") {
    const items = rows(b.items, 1, 4, (x) => {
      const r = obj(x), label = line(r.label, 24), value = number(r.value) ? r.value : typeof r.value === "string" ? line(r.value, 12) : "";
      const { before, max } = r;
      if (!label || value === "") return null;
      if (before !== undefined && (!number(before) || !number(value))) return null;
      if (max !== undefined && (!number(max) || max <= 0 || !number(value) || value < 0)) return null;
      return { label, value, unit: line(r.unit, 12) || undefined, before, max };
    });
    return items ? { type: "stats", title, from: line(b.from, 24) || undefined, items } : null;
  }
  if (b.type === "trend") {
    const limit = b.limit;
    if (!title || limit !== undefined && !number(limit)) return null;
    const points = rows(b.points, 3, 60, (x) => {
      const r = obj(x), label = line(r.label, 16);
      return label && number(r.value) ? { label, value: r.value } : null;
    });
    return points ? { type: "trend", title, unit: line(b.unit, 12) || undefined, points, limit, limit_label: line(b.limit_label, 24) || undefined } : null;
  }
  if (b.type === "checks") {
    const order = { failed: 0, skipped: 1, passed: 2 };
    const items = rows(b.items, 1, 12, (x) => {
      const r = obj(x), label = line(r.label, 60), state = r.state;
      if (!label || (state !== "failed" && state !== "skipped" && state !== "passed")) return null;
      return { label, state, note: line(r.note, 120) || undefined } as const;
    });
    return items ? { type: "checks", title, items: items.sort((a, b) => order[a.state] - order[b.state]) } : null;
  }
  if (b.type === "timeline") {
    const items = rows(b.items, 2, 12, (x) => {
      const r = obj(x), time = line(r.time, 16), text = line(r.text, 120);
      return time && text ? { time, text } : null;
    });
    return items ? { type: "timeline", title, items } : null;
  }
  if (b.type === "arch") {
    const places = rows(b.places, 1, 5, (x) => { const r = obj(x), label = line(r.label, 16); return label ? { label, icon: picture(r.icon) } : null; });
    const names = new Set(places?.map((p) => p.label)), known = new Set<string>();
    const parts = rows(b.parts, 2, PARTS, (x) => {
      const r = obj(x), label = line(r.label, 24), place = line(r.place, 16);
      if (!label || !names.has(place) || known.has(label)) return null;
      known.add(label);
      return { label, note: line(r.note, 40) || undefined, place };
    });
    const links = rows(b.links, 1, LINKS, (x) => {
      const r = obj(x), from = line(r.from, 24), to = line(r.to, 24);
      return known.has(from) && known.has(to) && from !== to ? { from, to, label: line(r.label, 16) || undefined } : null;
    });
    // a place with nothing in it would be an empty band
    return places && names.size === places.length && parts && links ? { type: "arch", title, places: places.filter((p) => parts.some((n) => n.place === p.label)), parts, links } : null;
  }
  if (b.type === "flow") {
    const items = rows(b.items, 2, 6, (x) => { const r = obj(x), label = line(r.label, 24); return label ? { label, icon: picture(r.icon), value: line(r.value, 16) || undefined } : null; });
    return items ? { type: "flow", title, items } : null;
  }
  if (b.type === "ideas") {
    const items = rows(b.items, 1, 6, (x) => {
      const r = obj(x), label = line(r.label, 24), points = rows(r.points, 0, 6, (p) => line(p, 40) || null);
      return label && points ? { label, points } : null;
    });
    return items ? { type: "ideas", title, items } : null;
  }
  if (b.type === "code") {
    // Kept as they are, spaces and all: only what turns text around or hides it goes, and a very long line shows that it was cut.
    const lines = rows(b.lines, 1, CODE_LINES, (x) => {
      if (typeof x !== "string") return null;
      const s = [...x.replaceAll("\t", "  ").replace(/[\p{Default_Ignorable_Code_Point}\u0000-\u001f\u007f-\u009f\u2028\u2029\u061c]/gu, "")];
      return s.length > CODE_WIDTH ? `${s.slice(0, CODE_WIDTH - 1).join("")}…` : s.join("");
    });
    const file = line(b.file, 160);
    return lines && file && Number.isInteger(b.at) && (b.at as number) > 0 && (b.at as number) < 1e6 ? { type: "code", title, file, at: b.at as number, lines } : null;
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
