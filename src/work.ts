// What used to hang on an agent's role, split into what it was: ability is skills (skills.ts), and here the two rules an
// owner sets per kind of work: which CLIs may run it (`[clis.areas]`) and how much it may decide (`[autonomy.areas]`).
// An area is an automation (a routine's name) or a project (a channel's slug).
import type { Cfg } from "./core";

/** Who runs every task. Records from before skills carry a role in `agent` (lead, reviewer, …); it stays as history. */
export const AGENT = "noob";
type Meta = Record<string, string | undefined>;

export const routineOf = (source?: string): string => source?.match(/^(?:approved:)?routine:(.+)$/)?.[1] ?? "";
/** The task as its level sees it: `gate_channels`, where set, are its projects without the ones its own runs named, or a
 *  run could raise its level by naming a freer project. */
const gated = (meta: Meta): Meta => ({ ...meta, channels: meta.gate_channels ?? meta.channels });
const projects = (meta: Meta) => (meta.channels ?? "").split(",").map((s) => s.trim()).filter(Boolean);

/** The one name statistics and allowances count this work under. */
export function areaOf(meta: Meta): string {
  return routineOf(meta.source) || projects(meta)[0] || (meta.agent && meta.agent !== AGENT ? meta.agent : "general");
}

/** The role settings made before skills still apply to: the task's own, or the one its routine names in config.toml. */
const formerRole = (meta: Meta, cfg: Cfg): string | undefined =>
  (cfg.routine ?? []).find((r: any) => r.name === routineOf(meta.source))?.agent ?? (meta.agent === AGENT ? undefined : meta.agent);

/** What the owner set for this automation or project itself. */
function own<T>(table: any, meta: Meta): T | undefined {
  for (const area of [routineOf(meta.source), ...projects(meta)]) if (area && table?.areas?.[area] != null) return table.areas[area]; // null: set back to the default
}

function setting<T>(table: any, meta: Meta, cfg: Cfg): T | undefined {
  const mine = own<T>(table, meta);
  if (mine !== undefined) return mine;
  const role = formerRole(meta, cfg);
  return role ? table?.agents?.[role] : undefined;
}

/** The owner's CLI list for this work, in order; undefined when they set none. It also limits quota and login failover.
 *  The list of `general` covers all work without its own. Before skills that was `lead`, who took what nobody else had. */
export function clisFor(meta: Meta, cfg: Cfg): string[] | undefined {
  const list = setting<unknown>(cfg.clis, meta, cfg) ?? cfg.clis?.areas?.general ?? (formerRole(meta, cfg) ? undefined : cfg.clis?.agents?.lead);
  return Array.isArray(list) && list.length ? list : undefined;
}

export type Level = "onboarding" | "assisted" | "autonomous";
const STRICT: Level[] = ["onboarding", "assisted", "autonomous"];
/** `from`, or less where a run filed this under a project the owner is stricter with: naming a project neither raises the
 *  level (`gated`) nor gets round that setting. An automation's own setting comes first. */
function stricter(cfg: Cfg, meta: Meta, from: Level): Level {
  if (meta.gate_channels === undefined || cfg.autonomy?.areas?.[routineOf(meta.source)] != null) return from;
  const given = projects(gated(meta)), named = projects(meta).filter((p) => !given.includes(p)).map((p) => cfg.autonomy?.areas?.[p]);
  return STRICT.find((l) => l === from || named.includes(l)) ?? from;
}
/** How much this work may decide without the owner. Unlike the CLI list, a level given to `lead` covers only tasks that
 *  still name it: a wider reach here would be a permission nobody gave. */
export const level = (cfg: Cfg, meta?: Meta): Level =>
  stricter(cfg, meta ?? {}, (meta && setting<Level>(cfg.autonomy, gated(meta), cfg)) || cfg.autonomy?.level || "onboarding");
/** May this work start without the owner? A level a former role had never counted here, so it does not now. */
export const startLevel = (cfg: Cfg, meta: Meta): Level =>
  stricter(cfg, meta, own<Level>(cfg.autonomy, gated(meta)) || cfg.autonomy?.level || "onboarding");
