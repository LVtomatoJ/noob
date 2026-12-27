// Only the daemon asks installed CLIs for their own catalogs. The app, status and task
// paths use the last known snapshot and never start an agent or contact a provider.
import { mkdtemp, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { AGENT_CLIS, AGY_DEFAULT_MODEL, AGY_FAST_MODEL, EFFORTS, isEffort, modelChoice, runnerEffort, validModelId,
  type AgentCli, type Effort, type ModelChoice } from "../app/models";
import { accountEnv, claudeAuthArgs, claudeSettingsPath, credStamp, pickAccount, userSettingsEnv } from "./accounts";
import { type Cfg, unshim, which } from "./core";

const LIMIT = 128, MAX_BYTES = 1024 * 1024;
const TIMEOUT = 20_000, CHECK_LOGIN = 60_000, REFRESH = 6 * 3600_000;

// Project only public model metadata. Never forward an account, description, provider
// instruction, arbitrary option or CLI error to the client. Tool access stays with Noob.
function choice(cli: AgentCli, model: unknown, label: unknown, levels?: unknown[], defaultLevel?: unknown): ModelChoice | undefined {
  if (!validModelId(model) || /^(sk-|gh[pousr]_|github_pat_)/i.test(model)) return;
  const row = modelChoice(cli + ":" + model);
  const name = typeof label === "string" && /^[\p{L}\p{N}() +_.-]{1,80}$/u.test(label) && !/\b(sk-|gh[pousr]_|github_pat_)/i.test(label)
    ? label.trim().replace(/^(GPT-[\d.]+)-/, "$1 ") : "";
  const efforts = EFFORTS.filter(v => runnerEffort(cli, v) && levels?.includes(v));
  return { ...row, name: name || row.name,
    ...(efforts.length ? { efforts } : {}),
    ...(isEffort(defaultLevel) && efforts.includes(defaultLevel) ? { defaultEffort: defaultLevel } : {}) };
}

function listed(cli: "claude" | "codex", models: unknown, cached = false): ModelChoice[] {
  const result = new Map<string, ModelChoice>();
  if (!Array.isArray(models)) return [];
  for (const m of models) {
    if (!m || typeof m !== "object" || m.hidden) continue;
    if ((cached || m.visibility !== undefined) && m.visibility !== "list") continue;
    let row: ModelChoice | undefined;
    if (cli === "claude") {
      // A default alias may point to another row. Prefer that row's concrete name.
      const alias = m.value === "default";
      if (alias && (!validModelId(m.resolvedModel) || result.has("claude:" + m.resolvedModel))) continue;
      row = choice(cli, m.resolvedModel ?? m.value, alias ? undefined : m.displayName,
        m.supportsEffort !== false && Array.isArray(m.supportedEffortLevels) ? m.supportedEffortLevels : []);
    } else {
      const levels: unknown = cached ? m.supported_reasoning_levels : m.supportedReasoningEfforts;
      const efforts = Array.isArray(levels) ? levels.map(v => typeof v === "string" ? v : cached ? v?.effort : v?.reasoningEffort) : [];
      row = cached ? choice(cli, m.slug, m.display_name, efforts, m.default_reasoning_level)
        : choice(cli, m.model ?? m.id, m.displayName, efforts, m.defaultReasoningEffort);
    }
    if (row) result.set(row.id, row);
    if (result.size >= LIMIT) break;
  }
  return [...result.values()];
}

// Agy lists "gemini-4-neon-high<TAB>Gemini Neon (High)". Match both parts:
// Orchestrator (Neon) and Orchestrator (Carbon) are distinct, not reasoning levels.
function agyModels(lines: string[]): ModelChoice[] {
  const groups = new Map<string, { model: string; name: string; variants: Partial<Record<Effort, string>> }>();
  for (const line of lines) {
    const [model, label] = line.trim().split("\t");
    if (!label || !validModelId(model)) continue;
    const suffix = label.match(/\s+\(([a-z]+)\)$/i), level = suffix?.[1].toLowerCase();
    const effort = runnerEffort("agy", level) && model.endsWith("-" + level) ? level : undefined;
    const family = effort ? model.slice(0, -effort.length - 1) : model;
    const version = /^gemini-(\d+)-/.exec(model)?.[1];
    let name = effort ? label.slice(0, suffix!.index) : label;
    if (version) name = name.replace(/^Gemini (?=[A-Za-z])/, "Gemini " + version + " ");
    const g = groups.get(family) ?? { model, name, variants: {} };
    if (effort) g.variants[effort] = model;
    if (model === AGY_DEFAULT_MODEL || model === AGY_FAST_MODEL) g.model = model;
    groups.set(family, g);
    if (groups.size >= LIMIT) break;
  }
  const rows: ModelChoice[] = [];
  for (const { model, name, variants } of groups.values()) {
    const defaultLevel = EFFORTS.find(e => variants[e] === model);
    const row = choice("agy", model, name, Object.keys(variants), defaultLevel);
    if (row) rows.push(row.efforts ? { ...row, variants } : row);
  }
  return rows;
}

async function* lines(stdout: ReadableStream<Uint8Array>) {
  let buffer = "", bytes = 0;
  const decoder = new TextDecoder();
  for await (const chunk of stdout) {
    if ((bytes += chunk.byteLength) > MAX_BYTES) throw new Error("oversized model listing");
    const batch = (buffer + decoder.decode(chunk, { stream: true })).split("\n");
    buffer = batch.pop()!;
    for (const line of batch) if (line) yield line;
  }
  buffer += decoder.decode();
  if (buffer) yield buffer;
}

/** No thread/start or user turn. Claude returns models while initializing, Codex
 *  needs a model/list call after initialization, and Agy has a dedicated command. */
async function probe(cli: AgentCli, env: Record<string, string>, cwd: string): Promise<ModelChoice[]> {
  const argv = cli === "claude"
    ? ["claude", "-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose",
       "--no-session-persistence", "--tools", "", "--strict-mcp-config", "--setting-sources", "", "--disable-slash-commands", ...claudeAuthArgs(env)]
    : cli === "codex" ? ["codex", "app-server"]
    : ["agy", ...(env.NOOB_AGY_AUTH === "api" ? ["--settings", '{"modelProvider":"gemini"}'] : []), "models"];
  const p = Bun.spawn(unshim(argv), { cwd, stdin: "pipe", stdout: "pipe", stderr: "ignore", env: { ...process.env, ...env },
    detached: process.platform !== "win32", windowsHide: true });
  const send = async (m: object) => { await p.stdin.write(JSON.stringify(m) + "\n"); await p.stdin.flush(); };
  const read = async () => {
    if (cli === "claude") await send({ type: "control_request", request_id: "1", request: { subtype: "initialize" } });
    if (cli !== "codex") await p.stdin.end();
    else await send({ id: 1, method: "initialize", params: { clientInfo: { name: "noob", title: null, version: "1" }, capabilities: null } });
    let expected = 1, rows: ModelChoice[] = [];
    const models: unknown[] = [], text: string[] = [];
    for await (const line of lines(p.stdout)) {
      if (cli === "agy") { if (line.includes("\t")) text.push(line); continue; }
      let m;
      try { m = JSON.parse(line); } catch { continue; }
      if (cli === "claude") {
        const r = m?.response;
        if (m?.type === "control_response" && r?.request_id === "1" && r.subtype === "success") rows = listed(cli, r.response?.models);
        continue;
      }
      if (m?.id !== expected || m.method || !expected) continue;
      if (m.error || !m.result) return [];
      let cursor;
      if (expected === 1) await send({ method: "initialized" });
      else {
        if (!Array.isArray(m.result.data)) return [];
        models.push(...m.result.data.slice(0, LIMIT - models.length));
        cursor = m.result.nextCursor;
        if (!cursor || models.length >= LIMIT || expected >= 9) {
          rows = listed(cli, models);
          expected = 0;
          await p.stdin.end();
          continue;
        }
      }
      await send({ id: ++expected, method: "model/list", params: { includeHidden: false, limit: LIMIT, cursor } });
    }
    if (await p.exited !== 0) return [];
    return cli === "agy" ? agyModels(text) : rows;
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([read(), new Promise<ModelChoice[]>(resolve => { timer = setTimeout(() => resolve([]), TIMEOUT); })]);
  } finally {
    clearTimeout(timer);
    if (p.exitCode === null && !p.killed) {
      // An npm launcher can leave its native child holding the pipes after timeout.
      try { process.platform === "win32" ? p.kill("SIGKILL") : process.kill(-p.pid, "SIGKILL"); }
      catch { try { p.kill("SIGKILL"); } catch {} }
    }
  }
}

type Snapshot = { scope: bigint; login?: bigint; checkAt: number; refreshAt: number; failures: number; rows: ModelChoice[]; pending?: Promise<void> };
const snapshots = new Map<AgentCli, Snapshot>();
function scope(cfg: Cfg, cli: AgentCli) {
  return Bun.hash(JSON.stringify([cfg.host?.name, cfg.accounts, cfg.claude_accounts, cfg.clis?.[cli]?.command,
    process.env.PATH, process.env.HOME, process.env.CODEX_HOME, process.env.CLAUDE_CONFIG_DIR, process.env.AGY_ACCOUNT]));
}

/** No disk access. A credentials change or a new account preference must never
 *  reuse a different login's results, even if the previous probe finishes later. */
export function currentCatalog(cfg: Cfg): ModelChoice[] {
  return AGENT_CLIS.flatMap(cli => {
    const entry = snapshots.get(cli);
    return entry && entry.scope === scope(cfg, cli) ? entry.rows : [];
  });
}
export const pendingCatalog = (cli: AgentCli) => snapshots.get(cli)?.pending;

async function discover(entry: Snapshot, cli: AgentCli, env: Record<string, string>, changed: number) {
  if (cli === "codex" && !entry.rows.length) {
    // The CLI's own cache is a quick first view and an offline fallback. A login
    // in a different CODEX_HOME, or a newer login in the same one, must not see it.
    try {
      const file = Bun.file(join(env.CODEX_HOME || process.env.CODEX_HOME || join(homedir(), ".codex"), "models_cache.json"));
      if (file.size > 0 && file.size <= 4 * MAX_BYTES && file.lastModified >= changed) {
        entry.rows = listed("codex", (await file.json()).models, true);
      }
    } catch { /* absent or being rewritten */ }
  }
  const cwd = await mkdtemp(join(tmpdir(), "noob-models-"));
  try {
    const result = await probe(cli, env, cwd);
    if (result.length) {
      entry.rows = result;
      entry.failures = 0;
      entry.refreshAt = Date.now() + REFRESH;
    }
  } finally { await rm(cwd, { force: true, recursive: true }); }
}

function refresh(cfg: Cfg, cli: AgentCli) {
  const key = scope(cfg, cli), prev = snapshots.get(cli), now = Date.now();
  if (prev?.scope === key && now < prev.checkAt) return prev.pending;
  const entry: Snapshot = { scope: key, rows: [], checkAt: now + CHECK_LOGIN, refreshAt: 0, failures: 0 };
  snapshots.set(cli, entry);
  if (Array.isArray(cfg.clis?.[cli]?.command) || !which(cli)) return;
  const a = pickAccount(cfg, [cli]);
  if (!a) return;
  const auth = accountEnv(a);
  const settings = cli === "claude" ? userSettingsEnv(claudeSettingsPath({ ...process.env, ...auth })) : {};
  const env = { ...settings, ...auth };
  const home = cli === "codex" ? process.env.CODEX_HOME : cli === "claude" ? process.env.CLAUDE_CONFIG_DIR : undefined;
  const stamp = credStamp(cli === "agy" ? { ...a, default: true } : a.default && home ? { ...a, default: false, dir: home } : a);
  entry.login = Bun.hash(JSON.stringify([a, stamp, env, home, process.env.AGY_ACCOUNT, process.env.PATH, process.env.HOME]));
  if (prev && prev.login === entry.login) {
    if (prev.pending || now < prev.refreshAt) {
      prev.checkAt = entry.checkAt;
      prev.scope = key;
      snapshots.set(cli, prev);
      return prev.pending;
    }
    entry.rows = prev.rows;
    entry.failures = prev.failures;
  }
  entry.refreshAt = now + Math.min(3600_000, 300_000 * 2 ** entry.failures);
  entry.failures++;
  entry.pending = discover(entry, cli, env, stamp).catch(() => {}).finally(() => { delete entry.pending; });
  return entry.pending;
}

/** Called on the existing daemon loop after shared secrets have loaded. A failed
 *  listing leaves other CLIs alone and backs off without touching account state. */
export async function refreshCatalog(cfg: Cfg, only?: AgentCli): Promise<void> {
  await Promise.all((only ? [only] : AGENT_CLIS).map(async (cli) => {
    try { await refresh(cfg, cli); } catch { /* unavailable login, keep using configured defaults */ }
  }));
}
