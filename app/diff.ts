// What changed between two versions of a skill, line by line: pure, drawn by the Skills pages.
import type { SkillFile } from "./skills";

export type Row = { op: " " | "+" | "-"; text: string };
/** A stretch of rows with one sign; `fold`: out of sight until asked for. */
export type Part = { op: Row["op"]; fold: boolean; rows: Row[] };
export type FileChange = {
  path: string; state: "added" | "removed" | "changed"; added: number; removed: number;
  /** null: not text, so there is nothing to compare line by line. */
  parts: Part[] | null;
  /** It is a program Noob may run, now or before. */
  exec: boolean;
};

const lines = (s: string) => { const all = s.split(/\r?\n/); if (all.at(-1) === "") all.pop(); return all; };

/** The longest common lines stay, the rest is removed or added, removals first. */
export function lineDiff(before: string, after: string): Row[] {
  const a = lines(before), b = lines(after);
  let head = 0, tail = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const x = a.slice(head, a.length - tail), y = b.slice(head, b.length - tail), w = y.length + 1;
  const row = (op: Row["op"]) => (text: string): Row => ({ op, text });
  const middle: Row[] = [];
  // shortcut: past 2M cells (two rewritten texts of 1,400 lines) everything between the equal ends counts as replaced; a linear-space diff if skills ever get that long
  if (x.length * y.length > 2_000_000) middle.push(...x.map(row("-")), ...y.map(row("+")));
  else {
    const same = new Uint32Array((x.length + 1) * w);
    for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--)
      same[i * w + j] = x[i] === y[j] ? same[(i + 1) * w + j + 1] + 1 : Math.max(same[(i + 1) * w + j], same[i * w + j + 1]);
    let i = 0, j = 0;
    while (i < x.length || j < y.length) {
      if (i < x.length && j < y.length && x[i] === y[j]) { middle.push({ op: " ", text: x[i++] }); j++; }
      else if (j >= y.length || (i < x.length && same[(i + 1) * w + j] >= same[i * w + j + 1])) middle.push({ op: "-", text: x[i++] });
      else middle.push({ op: "+", text: y[j++] });
    }
  }
  return [...a.slice(0, head).map(row(" ")), ...middle, ...a.slice(a.length - tail).map(row(" "))];
}

/** Rows in stretches: far from any change the unchanged ones fold, and so does the end of a very long change. */
export function folded(rows: Row[], around = 3, long = 100): Part[] {
  const out: Part[] = [];
  const put = (op: Row["op"], fold: boolean, part: Row[]) => { if (part.length) out.push({ op, fold, rows: part }); };
  for (let at = 0; at < rows.length;) {
    const op = rows[at].op;
    let end = at;
    while (end < rows.length && rows[end].op === op) end++;
    const run = rows.slice(at, end);
    const from = op !== " " ? long : at ? around : 0, to = op !== " " || end === rows.length ? run.length : run.length - around;
    if (to - from > 3) { put(op, false, run.slice(0, from)); put(op, true, run.slice(from, to)); put(op, false, run.slice(to)); }
    else put(op, false, run);
    at = end;
  }
  return out;
}

/** The files two versions differ in, SKILL.md first. */
export function fileChanges(before: SkillFile[], after: SkillFile[]): FileChange[] {
  const old = new Map(before.map((f) => [f.path, f])), now = new Map(after.map((f) => [f.path, f]));
  const paths = [...new Set([...old.keys(), ...now.keys()])].sort((a, b) => Number(b === "SKILL.md") - Number(a === "SKILL.md") || (a < b ? -1 : 1));
  return paths.flatMap((path): FileChange[] => {
    const a = old.get(path), b = now.get(path);
    if (a && b && a.text === b.text && a.size === b.size && !!a.exec === !!b.exec) return [];
    const readable = (!a || a.text !== undefined) && (!b || b.text !== undefined);
    const rows = readable ? lineDiff(a?.text ?? "", b?.text ?? "") : [];
    const count = (op: string) => rows.filter((r) => r.op === op).length;
    return [{ path, state: !a ? "added" : !b ? "removed" : "changed", added: count("+"), removed: count("-"), parts: readable ? folded(rows) : null, exec: !!(a?.exec || b?.exec) }];
  });
}
