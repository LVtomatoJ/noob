// How a system is put together, worked out from its data and a width alone: where every place, part, line and word goes.
// No UI and no state, so whatever has one to draw can use it (`Arch` in app/blocks-view.tsx does). Everything it was given
// is in the picture: no part lies on another, no line runs behind a part, no word lies on a part or on another word.
import type { Block, Picture } from "./blocks";

export type ArchBlock = Extract<Block, { type: "arch" }>;
export type Rect = { x: number; y: number; w: number; h: number };
type Point = readonly [number, number];
/** A cubic Bézier curve: where it starts, its two handles, where it ends. */
export type Curve = readonly [Point, Point, Point, Point];
/** A text style as it will be drawn: how high a line of it is and how wide a text on one line. */
export type Style = { line: number; width: (text: string) => number };
export type Styles = { place: Style; label: Style; note: Style; word: Style };
/** The texts are broken into lines here, so what draws them needs no more room than was kept for them. */
export type ArchPlan = {
  width: number; height: number; /** The names of the places stand beside their parts, not above them. */ wide: boolean;
  places: { y: number; h: number; icon?: Picture; name: string[]; /** Where the name stands. */ head: Rect }[];
  parts: (Rect & { label: string[]; note: string[] })[];
  /** From end to end, each arriving at its part from straight above or below. `both`: it goes both ways. */
  lines: { curves: Curve[]; both: boolean }[];
  words: (Rect & { text: string[] })[];
};

const CJK = "\\u2e80-\\ua4cf\\uac00-\\ud7af\\uf900-\\ufaff\\uff00-\\uff60";
/** A word with what follows it, or one Chinese character with the signs that may not begin a line. */
const WORDS = new RegExp(`[${CJK}][、。，！？：；）」』】》…%·]*\\s*|[^\\s${CJK}]+\\s*`, "gu");
/** Where a long name may be broken: IdeaStore, codex-live.ts. */
const INSIDE = /(?<=[-/_.:])(?=.)|(?<=[\p{Ll}\d])(?=\p{Lu})/u;

function broken(text: string, room: number, width: Style["width"]): string[] {
  const lines: string[] = [];
  let line = "";
  const put = (piece: string) => {
    if (width((line + piece).trimEnd()) <= room) { line += piece; return; }
    const parts = piece.split(INSIDE), smaller = parts.length > 1 ? parts : [...piece];
    if (smaller.length > 1 && width(piece.trimEnd()) > room) { smaller.forEach(put); return; }
    if (line) lines.push(line.trimEnd());
    line = piece;
  };
  (text.match(WORDS) ?? []).forEach(put);
  return line ? [...lines, line.trimEnd()] : lines;
}
export const widest = (lines: string[], { width }: Style) => Math.max(0, ...lines.map(width));
/** The narrowest room in which no word of `text` is broken. */
export const wordRoom = (text: string, style: Style) => widest((text.match(WORDS) ?? []).map((w) => w.trimEnd()), style);
/** `text` in as few lines as fit in `room`, all about as long: never a lone character on the last one. */
export function wrap(text: string, room: number, style: Style): string[] {
  let best = broken(text, room, style.width);
  if (best.length > 1) for (let r = room * 0.94, least = Math.max(room / 2, wordRoom(text, style)); r >= least; r -= room * 0.06) {
    const next = broken(text, r, style.width);
    if (next.length > best.length) break;
    best = next;
  }
  return best;
}

/** From here on the names of the places stand at the left. */
const WIDE = 600;
/** Inside a part: at its sides, above and below its words together. */
const PAD_X = 7, PAD_Y = 20;
/** Between two places, and between the outermost lines and the edge. */
const LAP = 44, EDGE = 4;

/** Both ways between two parts is one line with two heads. */
type Link = { a: number; b: number; both: boolean; said: string[] };
/** A link as it runs down the picture: `xs` is where it passes each row from `top` to `bottom`, its ends included. */
type Way = { link: Link; top: number; bottom: number; xs: number[]; down: boolean };

const meet = (a: Rect, b: Rect, gap: number) => a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;
/** Points along a curve, close enough to say what it touches. */
const along = ([p, q, r, s]: Curve): Point[] => Array.from({ length: 21 }, (_, k) => {
  const t = k / 20, u = 1 - t, at = (i: 0 | 1) => u ** 3 * p[i] + 3 * u * u * t * q[i] + 3 * u * t * t * r[i] + t ** 3 * s[i];
  return [at(0), at(1)] as const;
});

export function archPlan(block: ArchBlock, width: number, styles: Styles): ArchPlan {
  const wide = width >= WIDE, { parts } = block, count = parts.length;
  const pad = wide ? 14 : 12, gapX = wide ? 34 : 26, gapY = 54;
  // the names: at the left, no narrower than their longest word; on a phone above the parts
  const side = wide ? Math.min(168, Math.max(112, 24 + Math.max(...block.places.map((p) => wordRoom(p.label, styles.place))))) : 0;
  const names = block.places.map((p) => wrap(p.label, wide ? side - 20 : width - 62, styles.place));
  const headH = wide ? pad : 32 + Math.max(...names.map((n) => n.length)) * styles.place.line;

  const room = width - side - 2 * pad;
  const cols = Math.max(2, Math.min(5, Math.floor((room + gapX) / ((wide ? 112 : 120) + gapX))));
  const W = Math.min(168, Math.floor((room - (cols - 1) * gapX) / cols));
  const texts = parts.map((p) => ({ label: wrap(p.label, W - 2 * PAD_X, styles.label), note: p.note ? wrap(p.note, W - 2 * PAD_X, styles.note) : [] }));
  const H = Math.max(...texts.map((t) => PAD_Y + t.label.length * styles.label.line + (t.note.length ? 2 + t.note.length * styles.note.line : 0)),
    ...(wide ? names.map((n) => 34 + n.length * styles.place.line - 8) : []));

  const index = new Map(parts.map((p, i) => [p.label, i])), links: Link[] = [];
  for (const l of block.links) {
    const a = index.get(l.from)!, b = index.get(l.to)!, same = links.find((o) => (o.a === a && o.b === b) || (o.a === b && o.b === a));
    if (!same) links.push({ a, b, both: false, said: l.label ? [l.label] : [] });
    else {
      if (same.a !== a) same.both = true;
      if (l.label && !same.said.includes(l.label)) same.said.push(l.label);
    }
  }

  // The rows of each place and the seats in them stay as they are; which part takes which seat is searched for.
  const rows: { place: number; xs: number[]; /** Where a line can pass: beside the parts and between them, and how much room is there. */ gaps: { x: number; room: number }[] }[] = [];
  const inside = block.places.map((p) => parts.flatMap((n, i) => (n.place === p.label ? [i] : [])));
  inside.forEach((ids, place) => {
    const per = Math.ceil(ids.length / Math.ceil(ids.length / cols));
    for (let i = 0; i < ids.length; i += per) {
      const size = Math.min(per, ids.length - i), x0 = Math.round(side + pad + (room - size * W - (size - 1) * gapX) / 2);
      const xs = Array.from({ length: size }, (_, k) => x0 + k * (W + gapX)), last = xs[size - 1] + W;
      const between = (from: number, to: number) => ({ x: (from + to) / 2, room: to - from });
      rows.push({ place, xs, gaps: [between(side + EDGE, x0), ...xs.slice(1).map((x) => between(x - gapX, x)), between(last, width - EDGE)] });
    }
  });
  const rowOf = new Array<number>(count), colOf = new Array<number>(count), xOf = new Array<number>(count);
  const seat = (order: number[][], turned = false) => {
    let r = 0;
    for (const ids of order) for (let i = 0; i < ids.length; r++) {
      const { xs } = rows[r];
      for (let k = 0; k < xs.length; k++, i++) { const c = turned ? xs.length - 1 - k : k; rowOf[ids[i]] = r; colOf[ids[i]] = c; xOf[ids[i]] = xs[c]; }
    }
  };
  const wayOf = (link: Link): Way => {
    const down = rowOf[link.a] <= rowOf[link.b], from = down ? link.a : link.b, to = down ? link.b : link.a;
    const top = rowOf[from], bottom = rowOf[to], end = xOf[to] + W / 2, xs = [xOf[from] + W / 2];
    for (let r = top + 1; r < bottom; r++) {
      const was = xs[xs.length - 1], want = was + (end - was) / (bottom - r + 1);
      let best = rows[r].gaps[0].x;
      for (const g of rows[r].gaps) if (Math.abs(g.x - want) < Math.abs(best - want)) best = g.x;
      xs.push(best);
    }
    xs.push(end);
    return { link, top, bottom, xs, down };
  };
  /** How hard the picture is to follow: long lines, lines that pass other rows, and most of all lines that cross. */
  const cost = () => {
    let sum = 0;
    const steps: number[][] = rows.map(() => []); // from where to where the lines go below each row
    for (const link of links) {
      const { top, bottom, xs } = wayOf(link);
      if (top === bottom) { sum += 6 + (Math.abs(xs[0] - xs[1]) / (W + gapX)) * 7; continue; }
      for (let i = 1; i < xs.length; i++) {
        steps[top + i - 1].push(xs[i - 1], xs[i]);
        sum += (Math.abs(xs[i] - xs[i - 1]) / (W + gapX)) * 3 + (i > 1 ? 4 : 0);
      }
    }
    for (const s of steps) for (let i = 2; i < s.length; i += 2) for (let j = 0; j < i; j += 2) if ((s[i] - s[j]) * (s[i + 1] - s[j + 1]) < 0) sum += 9;
    return sum;
  };
  const price = (order: number[][]) => { seat(order); return cost(); };
  let best = inside, least = Infinity;
  for (let start = 0; start < 6; start++) {
    // the order it came in, then five shuffled ones; from each, swap two of a place as long as that helps
    const order = inside.map((ids, k) => (start ? ids.map((id, i) => [(i * 7 + start * (k + 3) * 5) % 11, id]).sort((x, y) => x[0] - y[0]).map((x) => x[1]) : [...ids]));
    let now = price(order);
    for (let better = true; better;) {
      better = false;
      for (const ids of order) for (let i = 0; i < ids.length; i++) for (let j = 0; j < i; j++) {
        [ids[i], ids[j]] = [ids[j], ids[i]];
        const next = price(order);
        if (next < now - 1e-6) { now = next; better = true; } else [ids[i], ids[j]] = [ids[j], ids[i]];
      }
    }
    if (now < least) { least = now; best = order; }
  }

  const said = new Map(links.map((l) => [l, wrap(l.said.join(" · "), Math.min(170, width * 0.42), styles.word)]));
  const draw = (turned: boolean): ArchPlan & { /** Names with a line behind them. */ hidden: number } => {
    seat(best, turned);
    const ways = links.map(wayOf), flat = (w: Way) => w.top === w.bottom;
    // Every line has a point of its own to leave a part from, in the order of where the lines go. `end` is its last or first x.
    const ends = parts.map(() => ({ above: [] as { way: Way; end: number; to: number }[], below: [] as { way: Way; end: number; to: number }[] }));
    for (const way of ways) {
      const { link, xs, down } = way, last = xs.length - 1, from = down ? link.a : link.b, to = down ? link.b : link.a;
      ends[from].below.push({ way, end: 0, to: xs[1] });
      ends[to][flat(way) ? "below" : "above"].push({ way, end: last, to: xs[last - 1] });
    }
    const placed = ends.flatMap((sides, i) => [sides.above, sides.below].flatMap((list) => list.sort((p, q) => p.to - q.to).map((e, k) => ({ ...e, x: xOf[i] + (W * (k + 1)) / (list.length + 1) }))));
    // Lines through the same gap run side by side, closer together when there are many.
    rows.forEach((row, r) => row.gaps.forEach((gap) => {
      const through = ways.filter((w) => w.top < r && r < w.bottom && w.xs[r - w.top] === gap.x).sort((p, q) => p.xs[r - p.top - 1] - q.xs[r - q.top - 1]);
      const step = Math.min(8, Math.max(0, gap.room - 2) / Math.max(1, through.length - 1));
      const xs = through.map((_, k) => gap.x + (k - (through.length - 1) / 2) * step);
      placed.push(...through.map((way, k) => ({ way, end: r - way.top, to: 0, x: xs[k] })));
    }));
    for (const p of placed) p.way.xs[p.end] = p.x;

    // A gap grows until the words of the lines that cross it have room.
    const extra = rows.map(() => 0);
    for (let tries = 0; ; tries++) {
      const ys: number[] = [], places: ArchPlan["places"] = [];
      let y = 0;
      rows.forEach(({ place }, r) => {
        if (r && rows[r - 1].place === place) y += gapY;
        else {
          if (r) y += LAP;
          const w = wide ? side : widest(names[place], styles.place) + 50;
          places.push({ y, h: 0, icon: block.places[place].icon, name: names[place], head: { x: 0, y, w, h: 10 + names[place].length * styles.place.line } });
          y += headH;
        }
        ys.push(y);
        y += H;
        if (rows[r + 1]?.place === place) y += extra[r];
        else {
          y += pad + (r === rows.length - 1 && ways.some((w) => flat(w) && w.top === r) ? 26 + extra[r] : 0);
          const p = places[places.length - 1];
          p.h = y - p.y;
          if (wide) p.head.h = p.h;
          if (r < rows.length - 1) y += extra[r];
        }
      });

      const lines = ways.map((way) => {
        const { xs, top, down } = way;
        if (flat(way)) {
          // the further, the lower; and all at a depth of their own once their words need that
          const from = ys[top] + H, far = (w: Way) => Math.abs(colOf[w.link.a] - colOf[w.link.b]), beside = ways.filter((w) => flat(w) && w.top === top).sort((p, q) => far(p) - far(q));
          const dip = from + 30 + Math.min(8, far(way) * 4 - 4) + (extra[top] * (beside.indexOf(way) + 1)) / beside.length;
          return { way, curves: [[[xs[0], from], [xs[0], dip], [xs[1], dip], [xs[1], from]]] as Curve[] };
        }
        const curves: Curve[] = [];
        for (let i = 1; i < xs.length; i++) {
          const from = ys[top + i - 1] + H, to = ys[top + i], half = (from + to) / 2;
          curves.push([[xs[i - 1], from], [xs[i - 1], half], [xs[i], half], [xs[i], to]]);
          if (i < xs.length - 1) curves.push([[xs[i], to], [xs[i], to], [xs[i], to + H], [xs[i], to + H]]);
        }
        return { way, curves: down ? curves : curves.reverse().map(([p, q, r, s]) => [s, r, q, p] as const) };
      }).map((l) => ({ ...l, runs: l.curves.map((c) => { const dots = along(c), ys = dots.map((d) => d[1]); return { dots, top: Math.min(...ys), bottom: Math.max(...ys) }; }) }));
      type Runs = (typeof lines)[number]["runs"];
      const runsIn = (runs: Runs, x: number, y: number, right: number, bottom: number) => runs.some((r) => r.bottom > y && r.top < bottom && r.dots.some(([dx, dy]) => dx > x && dx < right && dy > y && dy < bottom));

      // A word stands on its own line, clear of the parts, the names, the heads and the other words, where the fewest other lines run.
      const heads = wide ? [] : places.map((p) => p.head), solid = [...parts.map((_, i) => ({ x: xOf[i], y: ys[rowOf[i]], w: W, h: H })), ...heads];
      const tips = lines.flatMap((l) => [l.curves[l.curves.length - 1][3], ...(l.way.link.both ? [l.curves[0][0]] : [])]).map(([tx, ty]) => ({ x: tx - 6, y: ty - 12, w: 12, h: 24 }));
      const words: ArchPlan["words"] = [];
      let lost = 0;
      for (const l of lines.filter((l) => l.way.link.said.length).sort((p, q) => p.runs.length - q.runs.length)) {
        const text = said.get(l.way.link)!, w = Math.ceil(widest(text, styles.word)) + 10, h = text.length * styles.word.line;
        const dots = l.runs.flatMap((r) => r.dots), spots: { price: number; x: number; y: number }[] = [];
        dots.forEach(([dx, dy], i) => {
          const price = Math.abs(i / dots.length - 0.5) * 4;
          spots.push({ price, x: dx - w / 2, y: dy - h / 2 }, { price: price + 5, x: dx - w - 3, y: dy - h / 2 }, { price: price + 5, x: dx + 3, y: dy - h / 2 });
        });
        let pick: { price: number; at: Rect } | undefined;
        for (const spot of spots.sort((p, q) => p.price - q.price)) {
          if (pick && spot.price >= pick.price) break;
          const at = { x: Math.max(1, Math.min(width - w - 1, spot.x)), y: spot.y, w, h };
          if (at.y < 0 || at.y + h > y || solid.some((o) => meet(o, at, 1)) || words.some((o) => meet(o, at, 2)) || tips.some((o) => meet(o, at, 0))) continue;
          let price = spot.price;
          for (const o of lines) if (o !== l && runsIn(o.runs, at.x - 2, at.y, at.x + w + 2, at.y + h)) price += 10;
          if (!pick || price < pick.price) pick = { price, at };
        }
        if (pick) words.push({ ...pick.at, text });
        else { lost++; extra[l.way.top] += h + 6; }
      }
      if (lost && tries < 12) continue;
      return {
        width, height: y, wide, places, words, lines: lines.map((l) => ({ curves: l.curves, both: l.way.link.both })),
        parts: texts.map((t, i) => ({ ...t, x: xOf[i], y: ys[rowOf[i]], w: W, h: H })),
        hidden: lines.reduce((n, l) => n + heads.filter((h) => runsIn(l.runs, -1, h.y, h.w, h.y + h.h)).length, 0),
      };
    }
  };
  // On a phone the names stand at the left, over the lines: the busy side goes to the right.
  const plain = draw(false), turned = plain.hidden ? draw(true) : plain;
  const { hidden: _, ...plan } = turned.hidden < plain.hidden ? turned : plain;
  return plan;
}
