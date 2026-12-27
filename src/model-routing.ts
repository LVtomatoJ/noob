// The chat and quick planner share the same ordered targets. The independent judge keeps its own list.
import {
  AGY_DEFAULT_MODEL, AGY_FAST_FALLBACK_MODEL, AGENT_CLIS, fastModels as routerModels, findModel, isAgentCli,
  isEffort, modelId, parseModelId, resolveSelection, runnerEffort, validModelId, withModelFallbacks, type AgentCli, type Effort, type ModelSettings, type ModelTarget,
} from "../app/models";
import { currentCatalog, pendingCatalog } from "./model-discovery";
import { readIf, type Cfg } from "./core";
import { join } from "node:path";
import { homedir } from "node:os";

/** A native variant carries its level for timing and diagnostics, never as a second CLI flag. */
export type RouterTarget = ModelTarget & { variantEffort?: Effort };

/** Startup discovery runs outside the message path. For an explicit effort, wait only for a needed initial
 * listing that's already in flight. A failed or unsupported listing must still let the model run. */
export async function readyForEffort(cfg: Cfg, route?: "router" | "judge", pick?: AgentCli) {
  const needed = new Set<AgentCli>();
  if (pick) needed.add(pick);
  if (route) for (const [id, level] of Object.entries(cfg[route]?.efforts ?? {})) {
    const t = parseModelId(id);
    if (t && isEffort(level)) needed.add(t.cli);
  }
  if (!needed.size) return;
  const catalog = currentCatalog(cfg);
  const waiting = [...needed].filter(cli => !catalog.some(c => c.id.startsWith(cli + ":"))).map(pendingCatalog);
  await Promise.allSettled(waiting);
}

/** Keep an existing model if a machine no longer advertises the selected effort. Never synthesize an
 * Antigravity ID or pass another machine's choice of CLI flags through to this one. */
export function executionTarget(cfg: Cfg, { cli, model, effort }: ModelTarget): RouterTarget {
  if (isEffort(effort)) {
    const choice = resolveSelection(withModelFallbacks(currentCatalog(cfg)), `${cli}:${model}`, effort);
    if (choice) return choice.effort ? choice : { ...choice, variantEffort: effort };
  }
  return { cli, model };
}

/** Legacy [clis.<cli>] overrides still work on installations without discovery or with custom models.
 * When a runner did advertise this model, its own supported levels constrain even a global override. */
export function nativeEffort(cfg: Cfg, cli: AgentCli, model: string | undefined, value: unknown): Effort | undefined {
  if (!runnerEffort(cli, value)) return;
  const known = model ? findModel(currentCatalog(cfg), `${cli}:${model}`) : undefined;
  if (!known || known.efforts?.includes(value)) return value;
}

/** A global Codex preference predates per-model settings. Only report it when it will actually be sent. */
export function codexOverride(cfg: Cfg, model?: string) {
  return nativeEffort(cfg, "codex", model, cfg.clis?.codex?.reasoning_effort);
}

function parseRouterTarget(entry: unknown, defaultCli: AgentCli): RouterTarget | null {
  if (entry && typeof entry === "object") {
    const e = entry as { cli?: unknown; model?: unknown };
    const cli = isAgentCli(e.cli) ? e.cli : defaultCli;
    const model = typeof e.model === "string" && e.model.trim() ? e.model.trim() : routerModels[cli];
    return { cli, model };
  }
  if (typeof entry !== "string" || !entry.trim()) return null;
  const s = entry.trim();
  if (isAgentCli(s)) return { cli: s, model: routerModels[s] };
  const colon = s.indexOf(":");
  if (colon > 0) {
    const prefix = s.slice(0, colon);
    const rest = s.slice(colon + 1).trim();
    if (isAgentCli(prefix)) return { cli: prefix, model: rest || routerModels[prefix] };
  }
  return { cli: defaultCli, model: s };
}

/** Resolve `[router]` config into an ordered primary + fallback chain.
 *  - `router.cli`: `"claude"` (default), `"agy"`, or `"codex"`
 *  - `router.model`: primary model, defaulting to the CLI's fast model above
 *  - `router.fallback`: list of `"model"`, `"cli:model"`, `"cli"`, or `{ cli, model }`.
 *    When omitted, tries the primary CLI's alternate model where applicable, then the other installed CLIs. */
export function configuredRouterChain(cfg: Cfg, installed: (cli: string) => boolean = (c) => !!Bun.which(c)): RouterTarget[] {
  const configuredCli: unknown = cfg.router?.cli;
  const cli = isAgentCli(configuredCli) ? configuredCli : "claude";
  const primary: RouterTarget = {
    cli,
    model: typeof cfg.router?.model === "string" && cfg.router.model.trim() ? cfg.router.model.trim() : routerModels[cli],
  };
  let fallbacks: RouterTarget[];
  if (Array.isArray(cfg.router?.fallback)) {
    fallbacks = (cfg.router.fallback as unknown[]).map((e) => parseRouterTarget(e, cli)).filter((x): x is RouterTarget => !!x);
  } else {
    const otherClis: AgentCli[] = ["claude", "agy", "codex"];
    fallbacks = otherClis.filter((other) => other !== cli && installed(other)).map((other) => ({ cli: other, model: routerModels[other] }));
    if (cli === "claude") fallbacks.unshift({ cli, model: "claude-sonnet-5-6" });
    if (cli === "agy") fallbacks.unshift({ cli, model: AGY_FAST_FALLBACK_MODEL });
  }
  const seen = new Set<string>();
  const all = [primary, ...fallbacks].filter((t) => {
    const k = `${t.cli}:${t.model}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  const runnable = all.filter((t) => installed(t.cli));
  return runnable.length ? runnable : all;
}

/** Keep the persisted order in the settings UI. At launch an Antigravity effort may change the actual
 * model ID, including to the same variant as an existing fallback. Try each resulting model once. */
export function resolveRouterChain(cfg: Cfg, installed?: (cli: string) => boolean): RouterTarget[] {
  const chain = configuredRouterChain(cfg, installed);
  if (!cfg.router?.efforts && !cfg.clis?.codex?.reasoning_effort) return chain;
  const unique = new Map<string, RouterTarget>();
  for (const target of chain) {
    const run = executionTarget(cfg, { ...target, effort: cfg.router?.efforts?.[modelId(target)] });
    const global = run.cli === "codex" && !run.effort && codexOverride(cfg, run.model);
    if (global) run.effort = global;
    if (!unique.has(modelId(run))) unique.set(modelId(run), run);
  }
  return [...unique.values()];
}

/** A bare judge runner keeps its own native default. In particular Codex has no forced judge model. */
export function judgeOrder(cfg: Cfg): string[] {
  const primary = isAgentCli(cfg.judge?.cli) ? cfg.judge.cli : "claude";
  const defaults = ["claude", "agy", "codex"].filter((c) => c !== primary);
  const rest: string[] = Array.isArray(cfg.judge?.fallback) ? cfg.judge.fallback.filter((key: unknown) => isAgentCli(key) || parseModelId(key)) : defaults;
  return [...new Set([validModelId(cfg.judge?.model) ? `${primary}:${cfg.judge.model}` : primary, ...rest])];
}

export function modelSettings(cfg: Cfg, router = configuredRouterChain(cfg, () => true)): ModelSettings {
  const defaults: ModelSettings["defaults"] = { claude: "claude-opus-5-6", agy: AGY_DEFAULT_MODEL };
  for (const cli of AGENT_CLIS) if (validModelId(cfg.clis?.[cli]?.model)) defaults[cli] = cfg.clis[cli].model;
  return {
    router: router.map(modelId), judge: judgeOrder(cfg), catalog: currentCatalog(cfg),
    routerEfforts: cfg.router?.efforts ?? {}, judgeEfforts: cfg.judge?.efforts ?? {}, efforts: cfg.clis?.efforts ?? {},
    orders: cfg.clis?.areas ?? {}, areas: cfg.clis?.models ?? {}, defaults,
    fixed: AGENT_CLIS.filter((cli) => Array.isArray(cfg.clis?.[cli]?.command)),
  };
}

/** The model a CLI is started with: an explicit `--model`/`-m`, else Codex's or Agy's own config default. */
export function startModel(cli: string, cmd: string[], codexHome?: string): string | undefined {
  codexHome ??= process.env.CODEX_HOME ?? join(homedir(), ".codex");
  const i = cmd.findIndex((c) => c === "--model" || c === "-m");
  if (i >= 0 && cmd[i + 1]) return cmd[i + 1];
  if (cli === "codex") return readIf(join(codexHome, "config.toml"), 100000).match(/^\s*model\s*=\s*"([^"]+)"/m)?.[1];
  if (cli === "agy") {
    try {
      const m = JSON.parse(readIf(join(homedir(), ".gemini", "antigravity-cli", "settings.json"), 100000))?.model;
      if (typeof m === "string" && m) return m;
    } catch {}
  }
  return undefined;
}

/** Each machine reports its own effective model for unscoped tasks. A named Codex login
 *  can have its own config.toml. Never substitute the primary's login for one on a worker. */
export function accountModel(cfg: Cfg, cli: AgentCli, codexHome?: string) {
  const command = cfg.clis?.[cli]?.command;
  if (Array.isArray(command)) return startModel(cli, command, codexHome);
  const general = cfg.clis?.models?.general?.[cli];
  if (validModelId(general)) return executionTarget(cfg, { cli, model: general, effort: cfg.clis?.efforts?.general?.[cli] }).model;
  return cfg.clis?.[cli]?.model ?? (cli === "claude" ? "claude-opus-5-6" : cli === "agy" ? AGY_DEFAULT_MODEL : startModel(cli, [], codexHome));
}
