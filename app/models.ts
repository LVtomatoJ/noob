// Shared by the app, the primary and the Worker. Model IDs travel as data, never as command-line options.
export const AGENT_CLIS = ["claude", "codex", "agy"] as const;
export type AgentCli = (typeof AGENT_CLIS)[number];
export const isAgentCli = (c: unknown): c is AgentCli => typeof c === "string" && (AGENT_CLIS as readonly string[]).includes(c);
export const validModelId = (id: unknown): id is string => typeof id === "string" && /^[a-zA-Z0-9][\w.-]{0,95}$/.test(id);
export const EFFORTS = ["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra", "persistent"] as const;
export type Effort = (typeof EFFORTS)[number];
export const isEffort = (level: unknown): level is Effort => typeof level === "string" && (EFFORTS as readonly string[]).includes(level);
export const longEffort = (level?: Effort) => !!level && ["high", "xhigh", "max", "ultra", "persistent"].includes(level);
/** A model can narrow the CLI's accepted flags, but cannot introduce a new flag. */
export function runnerEffort(cli: AgentCli, value: unknown): value is Effort {
  if (!isEffort(value)) return false;
  return cli === "codex" || (cli === "agy" && value === "none") || ["low", "medium", "high", "xhigh", "max"].includes(value);
}

export type ModelTarget = { cli: AgentCli; model: string; effort?: Effort };
export const modelId = ({ cli, model }: ModelTarget) => `${cli}:${model}`;
export function parseModelId(id: unknown): ModelTarget | undefined {
  if (typeof id !== "string") return;
  const i = id.indexOf(":"), cli = id.slice(0, i), model = id.slice(i + 1);
  return i > 0 && isAgentCli(cli) && validModelId(model) ? { cli, model } : undefined;
}

export type ChatMode = "ask" | "do";
export type ChatFields = { mode?: ChatMode; model?: string; effort?: Effort; run_model?: string; run_effort?: Effort };
/** The conversation and the task it may create have separate preferences. An effort never stands alone. */
export function chatFields(mode: unknown, model: unknown, run?: unknown, effort?: unknown, runEffort?: unknown): ChatFields {
  const fields: ChatFields = {};
  if (mode === "ask" || mode === "do") fields.mode = mode;
  const chat = parseModelId(model), task = mode === "ask" ? undefined : parseModelId(run);
  if (chat) {
    fields.model = modelId(chat);
    if (runnerEffort(chat.cli, effort)) fields.effort = effort;
  }
  if (task) {
    fields.run_model = modelId(task);
    if (runnerEffort(task.cli, runEffort)) fields.run_effort = runEffort;
  }
  return fields;
}

export function retryModelProblem(cli: unknown, model: unknown, effort: unknown) {
  if (model !== undefined && (!isAgentCli(cli) || !validModelId(model))) return "invalid model";
  if (effort !== undefined && (!model || !isAgentCli(cli) || !runnerEffort(cli, effort))) return "invalid effort";
}

export const AGY_DEFAULT_MODEL = "gemini-4-neon-high";
export const AGY_FAST_MODEL = "gemini-4-carbon-low";
export const AGY_FAST_FALLBACK_MODEL = "gemini-4-carbon-medium";
export const fastModels: Record<AgentCli, string> = { claude: "claude-haiku-5-5", agy: AGY_FAST_MODEL, codex: "gpt-6-luna" };
export type ModelChoice = {
  id: string; name: string; deep?: boolean; fast?: boolean;
  /** Absent on older primaries and on models without selectable reasoning. */
  efforts?: Effort[]; defaultEffort?: Effort; effort?: Effort;
  /** Explicitly selected by the owner in the chat order, distinct from a runner's advertised default. */
  routeEffort?: Effort;
  /** Some CLIs enumerate one runnable model ID per effort instead of taking a separate flag. */
  variants?: Partial<Record<Effort, string>>;
};
export type EffortAreas = Record<string, Partial<Record<AgentCli, Effort | null>> | null>;
type EffortPatch = Record<string, Effort | null>;
export type ModelMap = Partial<Record<AgentCli, string | null>>;
export type ModelAreas = Record<string, ModelMap | null>;
export type ModelSettings = {
  /** Resolved chat order, including explicitly configured models. */
  router: string[];
  judge: string[];
  catalog?: ModelChoice[];
  routerEfforts?: Record<string, Effort>;
  judgeEfforts?: Record<string, Effort>;
  efforts?: EffortAreas;
  /** A custom command decides its own model. */
  fixed?: AgentCli[];
  /** The runner's default on the primary. Other machines can have their own CLI defaults. */
  defaults: ModelMap;
  areas: ModelAreas;
  orders: Record<string, string[] | null>;
};

const presets: ModelChoice[] = [
  { id: `claude:${fastModels.claude}`, name: "Haiku 5.5", fast: true },
  { id: "claude:claude-sonnet-5-6", name: "Sonnet 5.6", deep: true },
  { id: "claude:claude-opus-5-6", name: "Opus 5.6", deep: true },
  { id: `codex:${fastModels.codex}`, name: "GPT-6 Luna", fast: true },
  { id: "codex:gpt-6.3-astra", name: "GPT-6.3 Astra", deep: true },
  { id: `agy:${AGY_FAST_MODEL}`, name: "Gemini 4 Carbon Low", fast: true },
  { id: `agy:${AGY_FAST_FALLBACK_MODEL}`, name: "Gemini 4 Carbon Medium", fast: true },
  { id: `agy:${AGY_DEFAULT_MODEL}`, name: "Gemini 4 Neon", deep: true },
];

// A new primary knows how to translate these two bundled variants even before the first listing
// finishes. A legacy settings response still needs both IDs as independent, selectable rows.
const groupedPresets: ModelChoice[] = presets.filter(c => c.id !== `agy:${AGY_FAST_FALLBACK_MODEL}`).map(c =>
  c.id === `agy:${AGY_FAST_MODEL}` ? { ...c, name: "Gemini 4 Carbon", efforts: ["low", "medium"], defaultEffort: "low",
    variants: { low: AGY_FAST_MODEL, medium: AGY_FAST_FALLBACK_MODEL } } : c);

/** A partial listing supersedes presets for that runner only. */
export function withModelFallbacks(live: ModelChoice[]) {
  const providers = new Set(live.map(c => parseModelId(c.id)?.cli));
  return [...live, ...groupedPresets.filter(c => !providers.has(parseModelId(c.id)?.cli))];
}

export function modelChoice(id: string): ModelChoice {
  const known = presets.find((c) => c.id === id);
  if (known) return known;
  const model = parseModelId(id)?.model ?? id;
  const m = model.match(/^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/);
  const name = m ? `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}${m[3] ? "." + m[3] : ""}` : model;
  return { id, name, fast: true };
}

/** Shared favorite identity for known Antigravity families. Never infer a runnable ID from a suffix. */
export function modelKey(id: string): string {
  return id.replace(/^(agy:(?:gemini|claude)-[\w.-]+)-(?:none|low|medium|high|xhigh|max)$/, "$1");
}

function match(choices: ModelChoice[], id: string) {
  const direct = choices.find(c => c.id === id);
  if (direct) return { choice: direct };
  const target = parseModelId(id);
  if (target?.cli !== "agy") return;
  for (const choice of choices) {
    if (!choice.id.startsWith("agy:") || !choice.variants) continue;
    const level = choice.efforts?.find(e => choice.variants?.[e] === target.model);
    if (level) return { choice, level };
  }
}

/** Old clients saved a complete Antigravity ID. Retain its effort when the representative ID changes. */
export function findModel(choices: ModelChoice[], id?: string, effort?: Effort): ModelChoice | undefined {
  const hit = id && match(choices, id);
  if (!hit) return;
  const level = isEffort(effort) && hit.choice.efforts?.includes(effort) ? effort : hit.level;
  return level ? { ...hit.choice, effort: level } : hit.choice;
}

/** The final conversion happens on the executing machine, using only variants advertised by that runner. */
export function resolveSelection(choices: ModelChoice[], id: string, effort?: Effort): ModelTarget | undefined {
  const target = parseModelId(id), hit = match(choices, id);
  if (!target || !hit) return;
  if (effort === undefined) return target;
  if (!runnerEffort(target.cli, effort) || !hit.choice.efforts?.includes(effort)) return;
  if (!hit.choice.variants) return { ...target, effort };
  const model = hit.choice.variants[effort];
  if (target.cli === "agy" && validModelId(model)) return { cli: target.cli, model };
}

/** Put the user's order first. A model configured locally or on another area must stay selectable. */
export function modelCatalog(settings: ModelSettings): ModelChoice[] {
  const ids = new Set([...settings.router, ...settings.judge].filter((id) => !!parseModelId(id)));
  for (const row of [settings.defaults, ...Object.values(settings.areas)]) {
    for (const cli of AGENT_CLIS) if (validModelId(row?.[cli])) ids.add(`${cli}:${row![cli]}`);
  }
  const catalog = settings.catalog ? withModelFallbacks(settings.catalog) : presets;
  const result = new Map<string, ModelChoice>();
  for (const id of ids) {
    const hit = match(catalog, id);
    if (!hit) result.set(id, modelChoice(id));
    else if (!result.has(hit.choice.id)) {
      // Keep the first configured variant as a directly runnable ID for previous clients.
      result.set(hit.choice.id, hit.level ? { ...hit.choice, id, defaultEffort: hit.level } : hit.choice);
    }
  }
  for (const c of catalog) if (!result.has(c.id)) result.set(c.id, c);
  return [...result.values()];
}

/** The first choice follows the current router, even when that model is also selectable for a longer turn. */
export function chatMenu(order: string[], catalog: ModelChoice[], enabled: (cli: AgentCli) => boolean, efforts?: Record<string, Effort>): ModelChoice[] {
  const available = (id: string) => {
    const target = parseModelId(id);
    return target && enabled(target.cli);
  };
  // Skipping an unavailable account never edits the saved order. If nobody can answer, keep the
  // default visible so older clients still support asking without handing work over.
  const id = order.find(available) ?? order[0];
  if (!id) return [];
  const first = match(catalog, id)?.choice ?? modelChoice(id);
  // The first entry follows the router by default. Selecting only an effort never grants tools.
  const { deep: _deep, fast: _fast, ...usual } = first;
  const entries = new Map<string, ModelChoice>([[first.id, usual]]);
  for (const key of order) {
    const c = match(catalog, key)?.choice;
    if (c && available(key) && !entries.has(c.id)) entries.set(c.id, c);
  }
  for (const c of catalog) if (!entries.has(c.id) && available(c.id)) entries.set(c.id, c);
  return [...entries.values()].map(c => {
    const effort = efforts?.[c.id];
    return effort && c.efforts?.includes(effort) ? { ...c, defaultEffort: effort, routeEffort: effort } : c;
  });
}

/** Older clients use a list of complete orders. The editor builds one row at a time. */
export function runnerOrders(remaining: readonly AgentCli[] = AGENT_CLIS): AgentCli[][] {
  return remaining.flatMap((cli) => [[cli], ...runnerOrders(remaining.filter((c) => c !== cli)).map((tail) => [cli, ...tail])]);
}

type Routing = { cli?: string; model?: string | null; fallback?: string[]; efforts?: EffortPatch };
export type ModelPatch = {
  clis?: { areas?: Record<string, string[] | null>; models?: ModelAreas; efforts?: EffortAreas };
  router?: Routing;
  judge?: Routing;
};

/** Project a just-saved order immediately while the primary is still applying a cloud edit. */
export function modelsShown(models: ModelSettings, current: ModelPatch): ModelSettings {
  const areas = { ...models.areas };
  for (const [name, patch] of Object.entries(current.clis?.models ?? {})) {
    areas[name] = patch ? { ...areas[name], ...patch } : null;
  }
  const order = (route: Routing | undefined, fallback: string[]) => {
    if (!route || !isAgentCli(route.cli) || !Array.isArray(route.fallback)) return fallback;
    const first = route.model ? `${route.cli}:${route.model}` : route.cli;
    const ids = [first, ...route.fallback];
    return ids.every((id) => parseModelId(id) || isAgentCli(id)) ? [...new Set(ids)] : fallback;
  };
  const levels = (prior?: Record<string, Effort>, patch?: EffortPatch) => {
    const result = { ...prior };
    for (const [id, v] of Object.entries(patch ?? {})) {
      if (isEffort(v)) result[id] = v;
      else delete result[id];
    }
    return result;
  };
  const efforts = { ...models.efforts };
  for (const [area, row] of Object.entries(current.clis?.efforts ?? {})) {
    efforts[area] = row ? { ...efforts[area], ...row } : null;
  }
  return { ...models, orders: { ...models.orders, ...current.clis?.areas }, areas,
    ...(current.clis?.efforts ? { efforts } : {}),
    ...(current.router?.efforts ? { routerEfforts: levels(models.routerEfforts, current.router.efforts) } : {}),
    ...(current.judge?.efforts ? { judgeEfforts: levels(models.judgeEfforts, current.judge.efforts) } : {}),
    router: order(current.router, models.router), judge: order(current.judge, models.judge) };
}

export function orderPatch(kind: "router" | "judge", ids: string[]) {
  const [first, ...fallback] = ids;
  const target = parseModelId(first);
  return { [kind]: { cli: target?.cli ?? first, model: target?.model ?? null, fallback } };
}

export const inheritedModel = (models: ModelSettings, cli: AgentCli, area: string, parent?: string) =>
  (parent ? models.areas[parent]?.[cli] : null) ?? (area === "general" ? null : models.areas.general?.[cli]) ?? models.defaults[cli];

/** Validate the editor's fields before they enter the inbox. Legacy router entries also allow a bare model, a
 *  bare runner or an object. Unrelated settings are deliberately left to their existing validators. */
export function modelPatchProblem(patch: Record<string, unknown>): string | undefined {
  const table = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
  const clis = patch.clis;
  if (clis != null && !table(clis)) return "invalid model settings";
  if (table(clis)) {
    for (const field of ["areas", "models", "efforts"]) {
      const dict = clis[field];
      if (dict == null) continue;
      if (!table(dict)) return "invalid model settings";
      for (const [area, row] of Object.entries(dict)) {
        if (!area || area.length > 160 || ["__proto__", "constructor", "prototype"].includes(area)) return "invalid area";
        if (row == null) continue;
        if (field === "areas") {
          if (!Array.isArray(row) || !row.length || !row.every(isAgentCli) || new Set(row).size !== row.length) return "invalid runner order";
        } else if (!table(row) || !Object.entries(row).every(([cli, m]) => isAgentCli(cli) && (m === null || (field === "efforts" ? runnerEffort(cli, m) : validModelId(m))))) {
          return field === "efforts" ? "invalid effort" : "invalid model";
        }
      }
    }
  }
  for (const kind of ["router", "judge"]) {
    const route = patch[kind];
    if (route == null) continue;
    if (!table(route)) return "invalid model settings";
    if (route.cli != null && !isAgentCli(route.cli)) return "invalid runner";
    if (route.model != null && !validModelId(route.model)) return "invalid model";
    if (route.efforts != null) {
      if (!table(route.efforts)) return "invalid effort";
      for (const [id, value] of Object.entries(route.efforts)) {
        const target = parseModelId(id);
        if (!target || (value !== null && !runnerEffort(target.cli, value))) return "invalid effort";
      }
    }
    if (route.fallback != null && (!Array.isArray(route.fallback) || route.fallback.length > 31 || !route.fallback.every((id) =>
      parseModelId(id) || isAgentCli(id) || (kind === "router" && (validModelId(id) ||
        (table(id) && (id.cli == null || isAgentCli(id.cli)) && (id.model == null || validModelId(id.model)))))))) return "invalid fallback";
  }
}
