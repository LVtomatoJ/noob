// Shared by the app, the primary and the Worker. Model IDs travel as data, never as command-line options.
export const AGENT_CLIS = ["claude", "codex", "agy"] as const;
export type AgentCli = (typeof AGENT_CLIS)[number];
export const isAgentCli = (c: unknown): c is AgentCli => typeof c === "string" && (AGENT_CLIS as readonly string[]).includes(c);
export const validModelId = (id: unknown): id is string => typeof id === "string" && /^[a-zA-Z0-9][\w.-]{0,95}$/.test(id);
export type ModelTarget = { cli: AgentCli; model: string };
export const modelId = ({ cli, model }: ModelTarget) => `${cli}:${model}`;
export function parseModelId(id: unknown): ModelTarget | undefined {
  if (typeof id !== "string") return;
  const i = id.indexOf(":"), cli = id.slice(0, i), model = id.slice(i + 1);
  return i > 0 && isAgentCli(cli) && validModelId(model) ? { cli, model } : undefined;
}

export const AGY_DEFAULT_MODEL = "gemini-4-neon-high";
export const AGY_FAST_MODEL = "gemini-4-carbon-low";
export const AGY_FAST_FALLBACK_MODEL = "gemini-4-carbon-medium";
export const fastModels: Record<AgentCli, string> = { claude: "claude-haiku-5-5", agy: AGY_FAST_MODEL, codex: "gpt-6-luna" };
export type ModelChoice = { id: string; name: string; deep?: boolean; fast?: boolean };
export type ModelMap = Partial<Record<AgentCli, string | null>>;
export type ModelAreas = Record<string, ModelMap | null>;
export type ModelSettings = {
  /** Resolved chat order, including explicitly configured models. */
  router: string[];
  judge: string[];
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

export function modelChoice(id: string): ModelChoice {
  const known = presets.find((c) => c.id === id);
  if (known) return known;
  const model = parseModelId(id)?.model ?? id;
  const m = model.match(/^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/);
  const name = m ? `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}${m[3] ? "." + m[3] : ""}` : model;
  return { id, name, fast: true };
}

/** Put the user's order first. A model configured locally or on another area must stay selectable. */
export function modelCatalog(settings: ModelSettings): ModelChoice[] {
  const ids = new Set([...settings.router, ...settings.judge].filter((id) => !!parseModelId(id)));
  for (const row of [settings.defaults, ...Object.values(settings.areas)]) {
    for (const cli of AGENT_CLIS) if (validModelId(row?.[cli])) ids.add(`${cli}:${row![cli]}`);
  }
  for (const c of presets) ids.add(c.id);
  return [...ids].map(modelChoice);
}

/** The first choice follows the current router, even when that model is also selectable for a longer turn. */
export function chatMenu(order: string[], catalog: ModelChoice[], enabled: (cli: AgentCli) => boolean): ModelChoice[] {
  const available = (id: string) => {
    const target = parseModelId(id);
    return target && enabled(target.cli);
  };
  // Skipping an unavailable account never edits the saved order. If nobody can answer, keep the
  // default visible so older clients still support asking without handing work over.
  const id = order.find(available) ?? order[0];
  if (!id) return [];
  const all = new Map(catalog.map((c) => [c.id, c]));
  const rest = [...new Set([...order, ...all.keys()])].filter((key) => key !== id && all.has(key) && available(key));
  return [{ id, name: modelChoice(id).name }, ...rest.map((key) => all.get(key)!)];
}

/** Older clients use a list of complete orders. The editor builds one row at a time. */
export function runnerOrders(remaining: readonly AgentCli[] = AGENT_CLIS): AgentCli[][] {
  return remaining.flatMap((cli) => [[cli], ...runnerOrders(remaining.filter((c) => c !== cli)).map((tail) => [cli, ...tail])]);
}

type Routing = { cli?: string; model?: string | null; fallback?: string[] };
export type ModelPatch = {
  clis?: { areas?: Record<string, string[] | null>; models?: ModelAreas };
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
  return { ...models, orders: { ...models.orders, ...current.clis?.areas }, areas,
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
    for (const field of ["areas", "models"]) {
      const dict = clis[field];
      if (dict == null) continue;
      if (!table(dict)) return "invalid model settings";
      for (const [area, row] of Object.entries(dict)) {
        if (!area || area.length > 160 || ["__proto__", "constructor", "prototype"].includes(area)) return "invalid area";
        if (row == null) continue;
        if (field === "areas") {
          if (!Array.isArray(row) || !row.length || !row.every(isAgentCli) || new Set(row).size !== row.length) return "invalid runner order";
        } else if (!table(row) || !Object.entries(row).every(([cli, m]) => isAgentCli(cli) && (m === null || validModelId(m)))) return "invalid model";
      }
    }
  }
  for (const kind of ["router", "judge"]) {
    const route = patch[kind];
    if (route == null) continue;
    if (!table(route)) return "invalid model settings";
    if (route.cli != null && !isAgentCli(route.cli)) return "invalid runner";
    if (route.model != null && !validModelId(route.model)) return "invalid model";
    if (route.fallback != null && (!Array.isArray(route.fallback) || route.fallback.length > 31 || !route.fallback.every((id) =>
      parseModelId(id) || isAgentCli(id) || (kind === "router" && (validModelId(id) ||
        (table(id) && (id.cli == null || isAgentCli(id.cli)) && (id.model == null || validModelId(id.model)))))))) return "invalid fallback";
  }
}
