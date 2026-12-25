// What the last days can teach, computed from the records and handed to the review runs (routine:evolve*): the run judges
// causes and proposes changes (templates/skills/improve-skills), this only lists the cases, so none is missed or made up.
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { P, list, readDoc } from "./core";
import { choice } from "./decisions";
import { redact } from "./sessions";
import { skillStore } from "./skills";
import { areaOf } from "./work";
import { words } from "./recall";

const DAY = 86_400_000;
const line = (s: string, max = 240) => { const t = redact(s.replace(/[!-~]{100,}/g, "<long link>").replace(/\s+/g, " ").trim()); return t.length > max ? `${t.slice(0, max - 1)}…` : t; };
const section = (title: string, items: string[], max: number) =>
  items.length ? `### ${title} (${items.length})\n${items.slice(0, max).map((x) => `- ${x}`).join("\n")}${items.length > max ? `\n- … ${items.length - max} more` : ""}` : "";

/** Failed tasks, and finished ones the owner sent back, newest first. The same failure of the same work is one case. */
function troubled(since: string): string[] {
  const out: { at: string; text: string; key: string; ids: string[] }[] = [];
  for (const state of ["failed", "done", "blocked", "waiting", "inbox"]) for (const p of list(P("tasks", state), /^T-.*\.md$/)) {
    const { meta: m, body } = readDoc(p);
    const at = m.finished ?? m.created ?? "";
    const back = [...body.matchAll(/^## Owner follow-up (\S+)\n> (.+)/gm)].filter((x) => x[1] >= since);
    if (state !== "failed" && !back.length) continue;
    if (at < since && !back.length) continue;
    const runs = body.split(/^## Run /m).slice(1), last = runs.at(-1)?.split("\n").slice(1).join(" ").replace(/\*\*/g, "") ?? "";
    const key = back.length ? m.id : `${areaOf(m)} ${last.replace(/\S{25,}/g, "").replace(/[\d\W_]+/g, "").slice(0, 120)}`, twin = out.find((x) => x.key === key);
    if (twin && twin.at >= at) { twin.ids.push(m.id); continue; }
    if (twin) out.splice(out.indexOf(twin), 1);
    out.push({ at: back.at(-1)?.[1] ?? at, key, ids: [...(twin?.ids ?? []), m.id], text: `${m.id} [${state}] ${line(m.title ?? "", 100)} (${areaOf(m)}${m.skills_used ? `; skills ${m.skills_used}` : ""}${runs.length > 2 ? `; ${runs.length} runs` : ""})`
      + `${state === "failed" && last ? `: ${line(last)}` : ""}${back.map((b) => `\n  owner: "${line(b[2])}"`).join("")}` });
  }
  return out.sort((a, b) => b.at.localeCompare(a.at)).map((x) => (x.ids.length > 1 ? `${x.ids.length}×, newest ${x.text}` : x.text));
}

/** Cards where the owner chose something else than was recommended, or overruled the judge. */
function overruled(since: string): string[] {
  return list(P("decisions", "closed")).map((p) => readDoc(p).meta)
    .filter((m) => (m.answered ?? "") >= since && /^owner/.test(m.answered_by ?? "") && m.kind !== "proposals" && m.kind !== "menu"
      && (m.overridden_judge || (m.recommendation && choice(m.answer ?? "") !== choice(m.recommendation))))
    .sort((a, b) => b.answered.localeCompare(a.answered))
    .map((m) => ({ ...m, said: (a = "") => (/^[A-Z]$/i.test(a.trim()) && (m.options ?? "").split(" | ").find((o) => o.trim().toUpperCase().startsWith(`${a.trim().toUpperCase()}:`))) || a }) as Record<string, any>)
    .map((m) => `${m.id} (${m.task ?? "?"}, ${areaOf(m)}) ${line(m.question ?? "", 160)}: ${m.overridden_judge ? `the judge said "${line(m.overridden_judge, 80)}"` : `recommended "${line(m.said(m.recommendation), 120)}"`}, the owner answered "${line(m.said(m.answer), 200)}"`);
}

/** Lessons of the runs since, the ones several tasks noted first. */
function lessons(since: string): string[] {
  const all: { text: string; src: string; set: Set<string>; n: number }[] = [];
  for (const p of list(P("memory", "experience"))) for (const l of readFileSync(p, "utf8").split("\n")) {
    const [, text, id, day] = l.match(/^- (.+) _\((\S+), (\d{4}-\d\d-\d\d)\)_$/) ?? [];
    if (!text || day < since.slice(0, 10)) continue;
    const set = new Set(words(text));
    const twin = all.find((x) => { const same = [...set].filter((w) => x.set.has(w)).length; return same / (set.size + x.set.size - same) > 0.4; });
    if (twin) { twin.n++; twin.src += `, ${id}`; } else all.push({ text, src: `${basename(p, ".md")}: ${id}`, set, n: 1 });
  }
  return all.reverse().sort((a, b) => b.n - a.n).map((x) => `${x.n > 1 ? `${x.n}× ` : ""}${line(x.text, 300)} [${x.src}]`);
}

const results = (o: Record<string, number>) => Object.entries(o).map(([k, n]) => `${n} ${k}`).join(", ") || "no finished run";
async function skillsNow(since: string): Promise<string[]> {
  const cat = (await skillStore("/api/skills"))?.json;
  if (!Array.isArray(cat?.skills)) return ["the skill store could not be reached"];
  const month = new Date(Date.now() - 30 * DAY).toISOString(), out: string[] = [], idle: string[] = [];
  for (const s of cat.skills) {
    if (s.status !== "active" && !s.pending) continue;
    if ((s.last_used ?? "") < since && !s.pending) { if ((s.last_used ?? s.updated ?? "") < month) idle.push(s.id); continue; }
    const d = (await skillStore(`/api/skills/get?id=${encodeURIComponent(s.id)}`))?.json;
    const mine = (d?.versions ?? []).filter((v: any) => v.version === s.version || Object.keys(v.outcomes).length).slice(0, 3);
    out.push(`${s.id}@${s.version} (${s.origin || "new"}, ${s.uses} uses)${s.pending ? `, v${s.pending} waits for the owner` : ""}: ${mine.map((v: any) => `v${v.version} ${results(v.outcomes)}`).join("; ")}`);
  }
  if (idle.length) out.push(`not opened in 30 days: ${idle.join(", ")}`);
  return out;
}
async function skillChanges(since: string): Promise<string[]> {
  const log: any[] = (await skillStore("/api/skills/log"))?.json?.log ?? [];
  return log.filter((l) => l.ts >= since && /reject|rolled back|archived/.test(l.action)).map((l) => `${l.skill} v${l.version}: ${l.action} (${l.by})${l.note ? `: ${line(l.note, 200)}` : ""}`);
}

export async function learningDigest(days: number): Promise<string> {
  const since = new Date(Date.now() - days * DAY).toISOString();
  const down = list(P("tasks", "rejected"), /^T-.*\.md$/).map((p) => readDoc(p).meta).filter((m) => /^rejected:/.test(m.approval ?? "") && (m.created ?? "") >= since);
  const parts = [
    section("Failed, or sent back by the owner", troubled(since), 25),
    section("The owner chose otherwise", overruled(since), 20),
    section("Proposed work the owner turned down", down.map((m) => `${m.id} ${line(m.title ?? "", 120)} (${areaOf(m)})`), 12),
    section("Lessons runs left", lessons(since), 30),
    section("Skills: use and results", await skillsNow(since), 40),
    section("Skill changes undone or refused", await skillChanges(since), 15),
  ].filter(Boolean);
  return `## The last ${days} days, from the records\n${parts.join("\n\n") || "Nothing went wrong, nothing was corrected and no lesson was left."}`;
}
