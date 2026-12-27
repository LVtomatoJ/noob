// What used to hang on an agent's role, split into what it was: ability is skills (skills.ts), and here the rules an owner
// sets per kind of work: CLI order (`[clis.areas]`), models (`[clis.models]`) and autonomy (`[autonomy.areas]`).
// An area is an automation (a routine's name) or a project (a channel's slug).
import { AGENT_CLIS, type AgentCli, isAgentCli, validModelId } from "../app/models";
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

/** Fleet fallback when the owner set no list for this work. */
export function defaultClis(cfg: Cfg): AgentCli[] {
  const pref = Array.isArray(cfg.clis?.preference) ? cfg.clis.preference.filter(isAgentCli) : [];
  return pref.length ? pref : [...AGENT_CLIS];
}

/** The owner's CLI list for this work, in order; undefined when they set none. It also limits quota and login failover.
 *  The list of `general` covers all work without its own. Before skills that was `lead`, who took what nobody else had. */
export function clisFor(meta: Meta, cfg: Cfg): string[] | undefined {
  const list = setting<unknown>(cfg.clis, meta, cfg) ?? cfg.clis?.areas?.general ?? (formerRole(meta, cfg) ? undefined : cfg.clis?.agents?.lead);
  const policy = Array.isArray(list) && list.length ? list : undefined;
  // A task can prefer or narrow the area's list. A later policy edit can retire that choice; use today's list then.
  let order = policy;
  if (meta.cli_order) {
    const wanted = meta.cli_order.split(",").map((c) => c.trim()).filter((c) => isAgentCli(c) && (!policy || policy.includes(c)));
    if (wanted.length) order = [...new Set(wanted)];
  }
  // A model chosen in chat changes the first choice only. It never authorizes a runner or drops the other backups.
  const first = meta.cli_preferred;
  if (!isAgentCli(first)) return order;
  const allowed = order ?? defaultClis(cfg);
  return allowed.includes(first) ? [first, ...allowed.filter((cli) => cli !== first)] : allowed;
}

type TaskModels = Partial<Record<AgentCli, string>>;

/** Resolve each runner independently. An unset (or cleared) model inherits from the next area. A retry's model lives
 *  only as long as its CLI pin. `meta.model` records what ran last and never selects the next run's model. */
export function scopedModels(meta: Meta, cfg: Cfg): TaskModels {
  const areas = [routineOf(meta.source), ...projects(meta), "general"].filter(Boolean);
  const out: TaskModels = {};
  for (const cli of AGENT_CLIS) {
    const retry = meta.cli_restore !== undefined && meta.cli === cli ? meta.retry_model : undefined;
    const own = meta[`model_${cli}`];
    if (validModelId(retry)) out[cli] = retry;
    else if (validModelId(own)) out[cli] = own;
    else for (const area of areas) {
      const model = cfg.clis?.models?.[area]?.[cli];
      if (validModelId(model)) { out[cli] = model; break; }
    }
  }
  return out;
}

/** Configured models, including the original [clis.<cli>].model. CLI and account defaults apply at launch. */
export function taskModels(meta: Meta, cfg: Cfg): TaskModels {
  const out = scopedModels(meta, cfg);
  for (const cli of AGENT_CLIS) {
    const model = cfg.clis?.[cli]?.model;
    if (!out[cli] && typeof model === "string" && model) out[cli] = model;
  }
  return out;
}

export type Level = "onboarding" | "assisted" | "autonomous";
const STRICT: Level[] = ["onboarding", "assisted", "autonomous"];
/** The level `of` its own projects, or less where a run filed this under one the owner is stricter with, be it by that project's
 *  setting or by the general one: naming a project neither raises the level (`gated`) nor gets round it. */
function strictest(meta: Meta, of: (m: Meta) => Level): Level {
  const given = projects(gated(meta)), from = of(gated(meta));
  const all = [from, ...projects(meta).filter((p) => !given.includes(p)).map((p) => of({ ...meta, channels: p }))];
  return STRICT.find((l) => all.includes(l)) ?? from;
}
/** How much this work may decide without the owner. Unlike the CLI list, a level given to `lead` covers only tasks that
 *  still name it: a wider reach here would be a permission nobody gave. */
export const level = (cfg: Cfg, meta?: Meta): Level =>
  strictest(meta ?? {}, (m) => (meta && setting<Level>(cfg.autonomy, m, cfg)) || cfg.autonomy?.level || "onboarding");
/** May this work start without the owner? A level a former role had never counted here, so it does not now. */
export const startLevel = (cfg: Cfg, meta: Meta): Level =>
  strictest(meta, (m) => own<Level>(cfg.autonomy, m) || cfg.autonomy?.level || "onboarding");
