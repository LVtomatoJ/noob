// What the owner sees and what the machine does with a pick. Keep the prompt on the card, out of the feed.
import type { ProposalItem } from "../app/hub";
import { channels, resolveChannels } from "./channels";
import { L, loadConfig } from "./core";
import { validEvery } from "./schedule";
import { writeSettings } from "./server";

/** `gone`: it names an automation that has been removed since, so it can no longer be picked. */
export type Proposal = ProposalItem & { prompt?: string; gone?: true };
export type Suggestion = Omit<Proposal, "n">;
const line = (s: unknown) => typeof s === "string" ? s.replace(/\s+/g, " ").replaceAll(" | ", " · ").trim() : "";

/** Whitelist agent input, also when reading a card from another machine. Never take a name for a new automation. */
export function proposal(raw: Suggestion, n: number): Proposal {
  const title = line(raw.title).slice(0, 120), why = line(raw.why).slice(0, 180);
  const project = raw.project ? resolveChannels([line(raw.project)])[0] : undefined;
  const prompt = typeof raw.prompt === "string" ? raw.prompt.trim().slice(0, 4000) : "";
  const s = line(raw.every), every = s.length <= 40 && validEvery(s) ? s : undefined;
  const name = line(raw.automation);
  const existing = every && name && name.length <= 80 && !(name in Object.prototype)
    && loadConfig().routine.find((r: any) => r.name === name);
  return { n, title, why: why || undefined, project: existing ? existing.project : project, every,
    automation: existing ? name : undefined, prompt: prompt || undefined };
}

export function offers(raw: unknown): Proposal[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 9).filter((x) => line(x?.title)).map((x, i) => proposal(x, i + 1));
}

export function cardOffers(meta: Record<string, string>): Proposal[] {
  if (!meta.proposals) return [];
  try {
    const raw = JSON.parse(meta.proposals), items = offers(raw);
    // Never shift a pick to another row or replace a now missing target with a new automation.
    if (raw.length !== items.length || items.some((p, i) => p.n !== raw[i].n)) return [];
    return items.map((p, i) => p.automation === raw[i].automation ? p : { ...p, automation: line(raw[i].automation), gone: true });
  } catch { return []; }
}

export const publicItems = (items: Proposal[]): ProposalItem[] => items.map(({ prompt, gone, ...item }) => item);
export function howToPick(id: string, count: number) {
  const pick = count >= 3 ? "1,3" : "1";
  return L(`Reply \`${id} ${pick}\`, \`${id} all\` or \`${id} none\`.`, `回复 \`${id} ${pick}\`、\`${id} all\`（全做）或 \`${id} none\`（都不做）。`);
}
export const proposalLine = (p: Proposal) => {
  const schedule = p.every ? [L("Automate", "自动化"), p.every, p.automation].filter(Boolean).join(" · ") : "";
  // Keep all nine numbers and schedules visible in Discord's 1,900 characters.
  const text = `${p.n}. ${[p.title, schedule, p.project, p.why].filter(Boolean).join(" — ")}`;
  return text.length > 185 ? text.slice(0, 184) + "…" : text;
};

/** Write only what the card shows and what the owner said with the pick: an automation that exists keeps its instructions,
 *  because the card has no room for new ones. A replay after the write but before the card closed finds the same
 *  item again, even when the owner has since renamed it or a removed automation still occupies its old key. */
export function schedulePicks(id: string, picks: Proposal[], note = "") {
  const repeating = picks.filter((p) => p.every);
  if (!repeating.length) return;
  const cfg = loadConfig(), routines: Record<string, unknown> = {};
  const used = new Set([...cfg.routine.map((r: any) => r.name), ...channels().map((c) => c.slug),
    ...[cfg.routines, cfg.clis?.areas, cfg.autonomy?.areas].flatMap((a) => Object.keys(a ?? {})), ...(cfg.autonomy?.auto_routines ?? [])]);
  const said = (prompt: string) => note ? `${prompt}\n\n${L("The owner added", "补充要求")} (${id}): ${note}` : prompt;
  for (const p of repeating) {
    const key = `${id}.${p.n}`;
    const saved = Object.keys(cfg.routines ?? {}).find((name) => cfg.routines[name]?.proposal === key);
    if (saved) { p.automation = saved; continue; }
    if (p.automation) {
      routines[p.automation] = { enabled: true, every: p.every, proposal: key,
        ...(note ? { prompt: said(cfg.routine.find((r: any) => r.name === p.automation)?.prompt ?? "").trim() } : {}) };
    } else {
      const base = `proposal-${id.toLowerCase()}-${p.n}`;
      let name = base;
      for (let i = 2; used.has(name); i++) name = `${base}-${i}`;
      p.automation = name;
      routines[name] = { desc: p.title, enabled: true, every: p.every, prompt: said(p.prompt || p.title), project: p.project, proposal: key };
    }
  }
  if (Object.keys(routines).length) writeSettings({ routines });
}
