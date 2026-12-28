// Subscription quota probing and passive stream capture for Claude Code, Codex, and Antigravity (`agy`).
// Readings are cached per machine in ~/.noob/accounts/quota.json and piggyback on the regular host heartbeat,
// so they add zero extra Cloudflare Worker requests or SQLite writes.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  type AccountQuota,
  type QuotaWindow,
  clampPct,
  mergeQuotaWindows,
  sortQuotaWindows,
} from "../app/quota";
import {
  type Account,
  accountEnv,
  accountNeedsLogin,
  allAccounts,
  claudeOAuthToken,
  credStamp,
  enabled,
  sharedKeyId,
  usesGateway,
} from "./accounts";
import { AGENT_CLIS, type Cfg, HOME_DIR, which } from "./core";

const QUOTA_FILE = () => join(HOME_DIR, "accounts", "quota.json");
const PROBE_TTL_MS = 15 * 60_000;
const FAIL_BACKOFF_MS = 30 * 60_000;
const PROBE_TIMEOUT_MS = 20_000;
const SESSION_MINS = 5 * 60;
const WEEK_MINS = 7 * 24 * 60;
const MONTH_MINS = 30 * 24 * 60;

type StoredEntry = {
  quota?: AccountQuota;
  probedAt?: number;
  failedAt?: number;
  cred?: number;
  key?: string;
};
type QuotaStore = { accounts: Record<string, StoredEntry> };

export const quotaAccountKey = (a: Pick<Account, "cli" | "name">) => `${a.cli}-${a.name}`;

function loadStore(): QuotaStore {
  try {
    const raw = JSON.parse(readFileSync(QUOTA_FILE(), "utf8"));
    if (raw && typeof raw === "object" && raw.accounts && typeof raw.accounts === "object") return raw as QuotaStore;
  } catch {}
  return { accounts: {} };
}

function saveStore(store: QuotaStore) {
  const dir = join(HOME_DIR, "accounts");
  mkdirSync(dir, { recursive: true });
  writeFileSync(QUOTA_FILE(), JSON.stringify(store, null, 2), { mode: 0o600 });
}

function isoFromEpochSeconds(v: unknown): string | undefined {
  if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) return undefined;
  return new Date(v * 1000).toISOString();
}

function isoFromString(v: unknown): string | undefined {
  if (typeof v !== "string" || !v.trim()) return undefined;
  const ms = Date.parse(v);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined;
}

// ------------------------------------------------------------------ parsers (pure, unit-tested)

/** Parse Claude Code `get_usage` / `GET /api/oauth/usage` payload into unified windows. */
export function parseClaudeUsage(raw: unknown, checkedAt = new Date().toISOString()): AccountQuota | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, any>;
  // Both SDK control response ({ rate_limits_available, rate_limits }) and direct OAuth usage JSON are accepted.
  if (obj.rate_limits_available === false) return null;
  const rl = (obj.rate_limits && typeof obj.rate_limits === "object" ? obj.rate_limits : obj) as Record<string, any>;
  const windows: QuotaWindow[] = [];

  const addFixed = (id: string, kind: QuotaWindow["kind"], windowMins: number, w: any, label?: string) => {
    if (!w || typeof w !== "object") return;
    const util = typeof w.utilization === "number" ? w.utilization : undefined;
    if (util === undefined || !Number.isFinite(util)) return;
    // OAuth endpoint / get_usage report 0..100; guard against 0..1 fractional payloads.
    const usedPct = util > 0 && util <= 1 && w.utilization_unit === "ratio" ? util * 100 : util;
    const resetsAt = isoFromString(w.resets_at) ?? isoFromEpochSeconds(w.resets_at);
    windows.push({ id, kind, ...(label ? { label } : {}), usedPct: clampPct(usedPct), ...(resetsAt ? { resetsAt } : {}), windowMins });
  };

  addFixed("five_hour", "session", SESSION_MINS, rl.five_hour);
  addFixed("seven_day", "weekly", WEEK_MINS, rl.seven_day);
  addFixed("seven_day_sonnet", "weekly", WEEK_MINS, rl.seven_day_sonnet, "Sonnet");
  addFixed("seven_day_opus", "weekly", WEEK_MINS, rl.seven_day_opus, "Opus");

  if (Array.isArray(rl.model_scoped)) {
    for (const entry of rl.model_scoped) {
      if (!entry || typeof entry !== "object" || typeof entry.display_name !== "string") continue;
      if (typeof entry.utilization !== "number" || !Number.isFinite(entry.utilization)) continue;
      const slug = entry.display_name.toLowerCase().replace(/[^a-z0-9]+/g, "_");
      const id = `seven_day_${slug}`;
      if (windows.some((w) => w.id === id)) continue;
      const resetsAt = isoFromString(entry.resets_at);
      windows.push({
        id, kind: "weekly", label: entry.display_name.trim(),
        usedPct: clampPct(entry.utilization), ...(resetsAt ? { resetsAt } : {}), windowMins: WEEK_MINS,
      });
    }
  }
  if (Array.isArray(rl.limits)) {
    for (const limit of rl.limits) {
      if (limit?.kind === "weekly_scoped" && limit.scope?.model?.display_name && typeof limit.percent === "number") {
        const name = String(limit.scope.model.display_name).trim();
        const id = `seven_day_${name.toLowerCase().replace(/[^a-z0-9]+/g, "_")}`;
        if (windows.some((w) => w.id === id)) continue;
        const resetsAt = isoFromString(limit.resets_at);
        windows.push({ id, kind: "weekly", label: name, usedPct: clampPct(limit.percent), ...(resetsAt ? { resetsAt } : {}), windowMins: WEEK_MINS });
      }
    }
  }

  const extra = rl.extra_usage;
  if (extra?.is_enabled === true) {
    const pct = typeof extra.used_credits === "number" && typeof extra.monthly_limit === "number" && extra.monthly_limit > 0
      ? (extra.used_credits / extra.monthly_limit) * 100
      : typeof extra.utilization === "number" ? extra.utilization : undefined;
    if (pct !== undefined && Number.isFinite(pct) && pct >= 0) {
      windows.push({ id: "monthly_spend", kind: "monthly", usedPct: clampPct(pct) });
    }
  }

  if (!windows.length) return null;
  return { checkedAt, windows: sortQuotaWindows(windows) };
}

/** Parse one streamed Claude `rate_limit_event` (`rate_limit_info` object; utilization is 0..1). */
export function parseClaudeRateLimitEvent(info: unknown): QuotaWindow | null {
  if (!info || typeof info !== "object") return null;
  const r = info as Record<string, any>;
  const type = typeof r.rateLimitType === "string" ? r.rateLimitType : typeof r.rate_limit_type === "string" ? r.rate_limit_type : "";
  if (!type) return null;
  const rawUtil = typeof r.utilization === "number" ? r.utilization : undefined;
  const status = typeof r.status === "string" ? r.status : "";
  const usedPct = rawUtil !== undefined && Number.isFinite(rawUtil)
    ? (rawUtil <= 1 ? rawUtil * 100 : rawUtil)
    : status === "rejected" ? 100 : undefined;
  if (usedPct === undefined) return null;
  const resetsAt = isoFromEpochSeconds(r.resetsAt ?? r.resets_at) ?? isoFromString(r.resetsAt ?? r.resets_at);
  if (type === "five_hour") return { id: "five_hour", kind: "session", usedPct: clampPct(usedPct), ...(resetsAt ? { resetsAt } : {}), windowMins: SESSION_MINS };
  if (type === "seven_day") return { id: "seven_day", kind: "weekly", usedPct: clampPct(usedPct), ...(resetsAt ? { resetsAt } : {}), windowMins: WEEK_MINS };
  if (type === "seven_day_sonnet") return { id: "seven_day_sonnet", kind: "weekly", label: "Sonnet", usedPct: clampPct(usedPct), ...(resetsAt ? { resetsAt } : {}), windowMins: WEEK_MINS };
  if (type === "seven_day_opus") return { id: "seven_day_opus", kind: "weekly", label: "Opus", usedPct: clampPct(usedPct), ...(resetsAt ? { resetsAt } : {}), windowMins: WEEK_MINS };
  return null;
}

/** Parse Codex `account/rateLimits/read` or `account/rateLimits/updated` payload. */
export function parseCodexRateLimits(raw: unknown, checkedAt = new Date().toISOString()): AccountQuota | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, any>;
  const snap = (obj.rateLimits && typeof obj.rateLimits === "object" ? obj.rateLimits : obj) as Record<string, any>;
  // Ignore model-specific secondary buckets when limitId names another pool.
  if (snap.limitId && snap.limitId !== "codex") return null;
  const planType = typeof snap.planType === "string" ? snap.planType : typeof snap.plan_type === "string" ? snap.plan_type : undefined;
  const isMonthly = planType === "free" || planType === "go";
  const windows: QuotaWindow[] = [];

  const kindOf = (mins: number): QuotaWindow["kind"] => (mins >= MONTH_MINS ? "monthly" : mins >= WEEK_MINS ? "weekly" : "session");
  const add = (id: "primary" | "secondary", w: any, fallbackMins: number) => {
    if (!w || typeof w !== "object") return;
    const used = typeof w.usedPercent === "number" ? w.usedPercent : typeof w.used_percent === "number" ? w.used_percent : undefined;
    if (used === undefined || !Number.isFinite(used)) return;
    const mins = typeof w.windowDurationMins === "number" ? w.windowDurationMins
      : typeof w.window_minutes === "number" ? w.window_minutes
      : typeof w.limit_window_seconds === "number" ? Math.round(w.limit_window_seconds / 60)
      : fallbackMins;
    const resetsAt = isoFromEpochSeconds(w.resetsAt ?? w.resets_at ?? w.reset_at)
      ?? isoFromString(w.resetsAt ?? w.resets_at ?? w.reset_at);
    windows.push({ id, kind: kindOf(mins), usedPct: clampPct(used), ...(resetsAt ? { resetsAt } : {}), windowMins: mins });
  };

  add("primary", snap.primary ?? snap.primary_window, isMonthly ? MONTH_MINS : SESSION_MINS);
  add("secondary", snap.secondary ?? snap.secondary_window, WEEK_MINS);

  const ind = snap.individualLimit ?? snap.individual_limit;
  if (ind && typeof ind.remainingPercent === "number" && Number.isFinite(ind.remainingPercent)) {
    const resetsAt = isoFromEpochSeconds(ind.resetsAt);
    windows.push({ id: "individual", kind: "monthly", usedPct: clampPct(100 - ind.remainingPercent), ...(resetsAt ? { resetsAt } : {}) });
  }

  if (!windows.length) return null;
  const plan = planType ? planType[0].toUpperCase() + planType.slice(1) : undefined;
  return { checkedAt, windows: sortQuotaWindows(windows), ...(plan ? { plan } : {}) };
}

/** Parse `agy usage --json` stdout into unified windows (separate Gemini and Claude/GPT pools). */
export function parseAgyUsageJson(stdout: string, checkedAt = new Date().toISOString()): AccountQuota | null {
  let parsed: any;
  try { parsed = JSON.parse(stdout.trim()); } catch { return null; }
  if (parsed?.status !== "SUCCESS" || parsed?.command?.name !== "usage") return null;
  const groups = parsed.command?.data?.groups;
  if (!Array.isArray(groups)) return null;

  const windows: QuotaWindow[] = [];
  for (const group of groups) {
    const rawName = typeof group?.name === "string" ? group.name.trim() : "";
    const shortName = rawName
      .replace(/^gemini\s+models$/i, "Gemini")
      .replace(/^claude\s+and\s+gpt\s+models$/i, "Claude / GPT")
      .replace(/^claude\s+and\s+gpt$/i, "Claude / GPT");
    const prefix = /^gemini/i.test(shortName) ? "gemini" : /claude|gpt/i.test(shortName) ? "3p" : "";
    for (const bucket of Array.isArray(group?.buckets) ? group.buckets : []) {
      const rem = bucket?.remaining_fraction;
      if (typeof rem !== "number" || !Number.isFinite(rem)) continue;
      const win = typeof bucket.window === "string" ? bucket.window.toLowerCase() : "";
      const kind: QuotaWindow["kind"] = win === "5h" ? "session" : win === "weekly" ? "weekly" : "other";
      const windowMins = win === "5h" ? SESSION_MINS : win === "weekly" ? WEEK_MINS : undefined;
      const id = prefix && win ? `${prefix}-${win}` : String(bucket.id || `${prefix || "agy"}-${win || windows.length}`);
      const resetsAt = isoFromString(bucket.reset_time);
      windows.push({
        id, kind, ...(shortName ? { label: shortName } : {}),
        usedPct: clampPct((1 - rem) * 100),
        ...(resetsAt ? { resetsAt } : {}),
        ...(windowMins ? { windowMins } : {}),
      });
    }
  }
  if (!windows.length) return null;
  return { checkedAt, windows: sortQuotaWindows(windows) };
}

// ------------------------------------------------------------------ cache access & passive updates

/** Return cached quota for an account (for heartbeat reporting), dropping entries invalidated by a credential change. */
export function readAccountQuota(a: Account): AccountQuota | undefined {
  const entry = loadStore().accounts[quotaAccountKey(a)];
  if (!entry?.quota?.windows?.length) return undefined;
  const curKey = sharedKeyId(a);
  if ((entry.key ?? "") !== curKey) return undefined;
  const curCred = credStamp(a);
  if (entry.cred !== undefined && curCred > entry.cred) return undefined;
  return entry.quota;
}

/** Merge a mid-run Claude `rate_limit_event` into the local quota cache (zero extra network/process cost). */
export function recordClaudeRateLimit(accountKey: string, info: unknown, now = new Date()): boolean {
  if (!accountKey) return false;
  const win = parseClaudeRateLimitEvent(info);
  if (!win) return false;
  const store = loadStore();
  const prev = store.accounts[accountKey] ?? {};
  store.accounts[accountKey] = {
    ...prev,
    quota: mergeQuotaWindows(prev.quota, [win], now.toISOString()),
  };
  saveStore(store);
  return true;
}

/** Merge a mid-run Codex `account/rateLimits/updated` notification into the local quota cache. */
export function recordCodexRateLimits(accountKey: string, payload: unknown, now = new Date()): boolean {
  if (!accountKey) return false;
  const parsed = parseCodexRateLimits(payload, now.toISOString());
  if (!parsed) return false;
  const store = loadStore();
  const prev = store.accounts[accountKey] ?? {};
  store.accounts[accountKey] = {
    ...prev,
    quota: mergeQuotaWindows(prev.quota, parsed.windows, parsed.checkedAt, parsed.plan),
  };
  saveStore(store);
  return true;
}

// ------------------------------------------------------------------ active low-frequency probes

/** Read a local Claude OAuth access token when available on disk or in account env (never shells out to Keychain). */
export function claudeProbeToken(a: Account): string | undefined {
  const env = accountEnv(a);
  if (env.CLAUDE_CODE_OAUTH_TOKEN) return env.CLAUDE_CODE_OAUTH_TOKEN;
  const tok = claudeOAuthToken(a);
  if (tok) return tok;
  const dir = a.default ? join(homedir(), ".claude") : a.dir;
  try {
    const j = JSON.parse(readFileSync(join(dir, ".credentials.json"), "utf8"));
    const access = j?.claudeAiOauth?.accessToken;
    if (typeof access === "string" && access.trim()) return access.trim();
  } catch {}
  return undefined;
}

async function probeClaudeHttp(token: string, fetchImpl: typeof fetch = fetch): Promise<AccountQuota | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 10_000);
  try {
    const res = await fetchImpl("https://api.anthropic.com/api/oauth/usage", {
      headers: {
        Authorization: `Bearer ${token}`,
        "anthropic-beta": "oauth-2025-04-20",
        "User-Agent": "claude-code/2.1.273",
        Accept: "application/json",
      },
      signal: ctrl.signal,
    });
    if (!res.ok) return null;
    return parseClaudeUsage(await res.json());
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Fallback Claude probe via the CLI's stream-json control protocol (works with macOS Keychain logins too; sends no prompt). */
async function probeClaudeCli(a: Account): Promise<AccountQuota | null> {
  if (!which("claude")) return null;
  const env = { ...process.env, ...accountEnv(a) };
  const proc = Bun.spawn(
    ["claude", "-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--setting-sources", ""],
    { env, stdin: "pipe", stdout: "pipe", stderr: "ignore" },
  );
  const stdin = proc.stdin as import("bun").FileSink;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const initId = "noob-init-1";
    const usageId = "noob-usage-2";
    const send = (msg: object) => { stdin.write(JSON.stringify(msg) + "\n"); stdin.flush(); };
    send({ type: "control_request", request_id: initId, request: { subtype: "initialize" } });

    const result = await new Promise<AccountQuota | null>((resolve) => {
      let done = false;
      const finish = (q: AccountQuota | null) => {
        if (done) return;
        done = true;
        try { stdin.end(); } catch {}
        try { proc.kill(); } catch {}
        resolve(q);
      };
      timer = setTimeout(() => finish(null), PROBE_TIMEOUT_MS);
      const dec = new TextDecoder();
      let buf = "";
      let asked = false;
      (async () => {
        for await (const chunk of proc.stdout as ReadableStream<Uint8Array>) {
          buf += dec.decode(chunk, { stream: true });
          const lines = buf.split("\n");
          buf = lines.pop() ?? "";
          for (const line of lines) {
            if (!line.trim()) continue;
            let e: any;
            try { e = JSON.parse(line); } catch { continue; }
            if (e.type === "control_response" && e.response?.request_id === initId && !asked) {
              asked = true;
              send({ type: "control_request", request_id: usageId, request: { subtype: "get_usage", skip_behaviors: true } });
            } else if (e.type === "control_response" && e.response?.request_id === usageId) {
              const payload = e.response?.subtype === "success" ? e.response.response : null;
              finish(parseClaudeUsage(payload));
              return;
            }
          }
        }
        finish(null);
      })().catch(() => finish(null));
    });
    return result;
  } finally {
    if (timer) clearTimeout(timer);
    try { proc.kill(); } catch {}
  }
}

async function probeCodex(a: Account): Promise<AccountQuota | null> {
  if (!which("codex")) return null;
  const env = { ...process.env, ...accountEnv(a) };
  const proc = Bun.spawn(["codex", "app-server"], { env, stdin: "pipe", stdout: "pipe", stderr: "ignore" });
  const stdin = proc.stdin as import("bun").FileSink;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const send = (msg: object) => { stdin.write(JSON.stringify(msg) + "\n"); stdin.flush(); };
    send({ id: 1, method: "initialize", params: { clientInfo: { name: "noob", title: null, version: "1" }, capabilities: null } });

    return await new Promise<AccountQuota | null>((resolve) => {
      let done = false;
      const finish = (q: AccountQuota | null) => {
        if (done) return;
        done = true;
        try { stdin.end(); } catch {}
        try { proc.kill(); } catch {}
        resolve(q);
      };
      timer = setTimeout(() => finish(null), PROBE_TIMEOUT_MS);
      const dec = new TextDecoder();
      let buf = "";
      (async () => {
        for await (const chunk of proc.stdout as ReadableStream<Uint8Array>) {
          buf += dec.decode(chunk, { stream: true });
          const lines = buf.split("\n");
          buf = lines.pop() ?? "";
          for (const line of lines) {
            if (!line.trim()) continue;
            let m: any;
            try { m = JSON.parse(line); } catch { continue; }
            if (m.id === 1 && !m.error) {
              send({ method: "initialized" });
              send({ id: 2, method: "account/rateLimits/read", params: null });
            } else if (m.id === 2) {
              finish(m.error ? null : parseCodexRateLimits(m.result));
              return;
            }
          }
        }
        finish(null);
      })().catch(() => finish(null));
    });
  } finally {
    if (timer) clearTimeout(timer);
    try { proc.kill(); } catch {}
  }
}

async function probeAgy(a: Account): Promise<AccountQuota | null> {
  if (!which("agy")) return null;
  const env = { ...process.env, ...accountEnv(a) };
  const proc = Bun.spawn(["agy", "usage", "--json"], { env, stdin: "ignore", stdout: "pipe", stderr: "ignore" });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const out = await Promise.race([
      new Response(proc.stdout).text(),
      new Promise<string>((_, reject) => {
        timer = setTimeout(() => { try { proc.kill(); } catch {}; reject(new Error("timeout")); }, PROBE_TIMEOUT_MS);
      }),
    ]);
    await proc.exited;
    return parseAgyUsageJson(out);
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function probeAccountQuota(a: Account, fetchImpl: typeof fetch = fetch): Promise<AccountQuota | null> {
  if (a.auth === "api") return null;
  if (a.cli === "agy") return probeAgy(a);
  if (a.cli === "codex") return probeCodex(a);
  if (a.cli === "claude") {
    const token = claudeProbeToken(a);
    if (token) {
      const direct = await probeClaudeHttp(token, fetchImpl);
      if (direct) return direct;
    }
    return probeClaudeCli(a);
  }
  return null;
}

/** Decide whether an account is due for a background quota probe. */
export function isQuotaProbeDue(entry: StoredEntry | undefined, now = Date.now(), ttlMs = PROBE_TTL_MS): boolean {
  if (!entry) return true;
  if (entry.failedAt && now - entry.failedAt < FAIL_BACKOFF_MS) return false;
  // Refresh right after an exhausted window's reset time has elapsed.
  const justReset = entry.quota?.windows.some((w) => w.usedPct >= 100 && w.resetsAt && Date.parse(w.resetsAt) <= now && (!entry.probedAt || Date.parse(w.resetsAt) > entry.probedAt));
  if (justReset) return true;
  const last = Math.max(entry.probedAt ?? 0, entry.quota ? Date.parse(entry.quota.checkedAt) || 0 : 0);
  return now - last >= ttlMs;
}

let refreshing = false;

/** Refresh stale subscription quotas for enabled OAuth accounts on this machine. Non-overlapping and throttled. */
export async function refreshQuotas(cfg: Cfg, opts: { force?: boolean; probe?: (a: Account) => Promise<AccountQuota | null> } = {}): Promise<number> {
  if (refreshing) return 0;
  refreshing = true;
  let updated = 0;
  try {
    const probe = opts.probe ?? probeAccountQuota;
    const candidates = [...AGENT_CLIS].filter(which).flatMap((cli) => allAccounts(cfg, cli))
      .filter((a) => enabled(a, cfg) && !usesGateway(a) && !accountNeedsLogin(a));
    const store = loadStore();
    const now = Date.now();
    for (const a of candidates) {
      const k = quotaAccountKey(a);
      const cur = store.accounts[k];
      const curKey = sharedKeyId(a);
      const curCred = credStamp(a);
      const changed = cur && ((cur.key ?? "") !== curKey || (cur.cred !== undefined && curCred > cur.cred));
      if (!opts.force && !changed && !isQuotaProbeDue(cur, now)) continue;
      const quota = await probe(a).catch(() => null);
      const fresh = loadStore(); // reload in case a running agent wrote a passive update while probing
      const prev = fresh.accounts[k];
      if (quota) {
        fresh.accounts[k] = { quota, probedAt: Date.now(), cred: curCred, key: curKey };
        updated++;
      } else {
        // Keep last good quota when a probe fails, only stamp backoff (clear if credential changed).
        fresh.accounts[k] = { ...(changed ? {} : prev), failedAt: Date.now(), cred: curCred, key: curKey };
      }
      saveStore(fresh);
    }
  } finally {
    refreshing = false;
  }
  return updated;
}

/** Check whether a file exists for tests. */
export const quotaStoreExists = () => existsSync(QUOTA_FILE());
