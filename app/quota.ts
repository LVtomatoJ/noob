// Subscription quota window model, pace math, and cross-machine deduplication.
// Pure TypeScript (no Node or NSH imports) so both the daemon (src/) and the app (app/) share one schema.

export type QuotaWindowKind = "session" | "weekly" | "monthly" | "other";

export type QuotaWindow = {
  /** Stable id per provider: e.g. "five_hour", "seven_day", "primary", "secondary", "gemini-5h", "3p-weekly". */
  id: string;
  kind: QuotaWindowKind;
  /** Optional short label for scoped/grouped windows (e.g. "Gemini", "Claude / GPT", "Sonnet"). */
  label?: string;
  /** Used percentage, 0..100. */
  usedPct: number;
  /** ISO 8601 timestamp when this window resets. */
  resetsAt?: string;
  /** Rolling window duration in minutes (e.g. 300 for 5h, 10080 for 7d), used to compute pace. */
  windowMins?: number;
};

export type AccountQuota = {
  /** ISO 8601 timestamp when this snapshot was read. */
  checkedAt: string;
  windows: QuotaWindow[];
  /** Plan tier when reported (e.g. "Max", "Pro", "Plus"). */
  plan?: string;
};

export type QuotaPace = "ahead" | "on" | "under";

export function clampPct(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(100, Math.round(n * 10) / 10));
}

/** Whether a window's reset time has already passed locally. */
export function isWindowReset(w: Pick<QuotaWindow, "resetsAt">, now = Date.now()): boolean {
  if (!w.resetsAt) return false;
  const ts = Date.parse(w.resetsAt);
  return Number.isFinite(ts) && ts <= now;
}

/** Effective used percentage at `now`: drops to 0 once `resetsAt` has elapsed locally. */
export function effectiveUsedPct(w: QuotaWindow, now = Date.now()): number {
  if (isWindowReset(w, now)) return 0;
  return clampPct(w.usedPct);
}

/** Remaining percentage (0..100) at `now`. */
export function remainingPct(w: QuotaWindow, now = Date.now()): number {
  return clampPct(100 - effectiveUsedPct(w, now));
}

/** Fraction (0..100) of the window's time still remaining until `resetsAt`. Null when duration or reset is unknown. */
export function paceTimeLeftPct(w: QuotaWindow, now = Date.now()): number | null {
  if (!w.resetsAt || !w.windowMins || w.windowMins <= 0) return null;
  const resetMs = Date.parse(w.resetsAt);
  if (!Number.isFinite(resetMs) || resetMs <= now) return null;
  const durationMs = w.windowMins * 60_000;
  const leftMs = resetMs - now;
  if (leftMs > durationMs * 1.05) return null;
  return clampPct((leftMs / durationMs) * 100);
}

/** Compare remaining quota against remaining window time:
 *  - "ahead": spending faster than the window elapses (remaining quota < remaining time - 5%)
 *  - "under": headroom left (remaining quota > remaining time + 5%)
 *  - "on": roughly matching the clock */
export function paceOf(w: QuotaWindow, now = Date.now()): QuotaPace | null {
  const timeLeft = paceTimeLeftPct(w, now);
  if (timeLeft === null) return null;
  // Don't judge pace at the very start of a fresh window (< 3% elapsed).
  if (timeLeft > 97) return null;
  const left = remainingPct(w, now);
  const diff = left - timeLeft;
  if (diff <= -5) return "ahead";
  if (diff >= 5) return "under";
  return "on";
}

const KIND_ORDER: Record<QuotaWindowKind, number> = { session: 0, weekly: 1, monthly: 2, other: 3 };

/** Stable display order: session (5h) before weekly (7d) before monthly, keeping provider groups together. */
export function sortQuotaWindows(windows: readonly QuotaWindow[]): QuotaWindow[] {
  const groupRank = (id: string) => (id.startsWith("gemini-") ? 0 : id.startsWith("3p-") ? 1 : 2);
  return [...windows].sort((a, b) => {
    const ga = groupRank(a.id), gb = groupRank(b.id);
    if (ga !== gb) return ga - gb;
    const ka = KIND_ORDER[a.kind] ?? 3, kb = KIND_ORDER[b.kind] ?? 3;
    if (ka !== kb) return ka - kb;
    return a.id.localeCompare(b.id);
  });
}

/** Merge sparse window updates (e.g. a mid-run rate_limit_event) into an existing snapshot by window id. */
export function mergeQuotaWindows(
  prev: AccountQuota | undefined,
  incoming: readonly QuotaWindow[],
  checkedAt: string,
  plan?: string,
): AccountQuota {
  const map = new Map<string, QuotaWindow>();
  for (const w of prev?.windows ?? []) map.set(w.id, w);
  for (const w of incoming) {
    const old = map.get(w.id);
    map.set(w.id, {
      ...old,
      ...w,
      usedPct: clampPct(w.usedPct),
      resetsAt: w.resetsAt ?? old?.resetsAt,
      windowMins: w.windowMins ?? old?.windowMins,
      label: w.label ?? old?.label,
    });
  }
  return {
    checkedAt,
    windows: sortQuotaWindows([...map.values()]),
    ...(plan ?? prev?.plan ? { plan: plan ?? prev?.plan } : {}),
  };
}

/** Pick the freshest quota snapshot across multiple machine reports for the same account. */
export function pickBestQuota(
  reports: readonly { quota?: AccountQuota }[],
): AccountQuota | undefined {
  let best: AccountQuota | undefined;
  let bestMs = -1;
  for (const r of reports) {
    const q = r.quota;
    if (!q || !Array.isArray(q.windows) || !q.windows.length) continue;
    const ms = Date.parse(q.checkedAt);
    const score = Number.isFinite(ms) ? ms : 0;
    if (!best || score > bestMs) {
      best = q;
      bestMs = score;
    }
  }
  return best;
}

/** Earliest upcoming reset timestamp across an account's windows (preferring exhausted windows if any). */
export function nextResetAt(quota: AccountQuota | undefined, now = Date.now()): string | undefined {
  if (!quota?.windows.length) return undefined;
  const active = quota.windows.filter((w) => w.resetsAt && Date.parse(w.resetsAt) > now);
  if (!active.length) return undefined;
  const exhausted = active.filter((w) => effectiveUsedPct(w, now) >= 100);
  const pool = exhausted.length ? exhausted : active;
  return pool.map((w) => w.resetsAt!).sort((a, b) => Date.parse(a) - Date.parse(b))[0];
}

/** Lowest remaining percentage across an account's main windows (ignoring monthly spend cap when rolling windows exist). */
export function tightestRemainingPct(quota: AccountQuota | undefined, now = Date.now()): number | null {
  if (!quota?.windows.length) return null;
  const hasRolling = quota.windows.some((w) => w.kind === "session" || w.kind === "weekly");
  const main = hasRolling ? quota.windows.filter((w) => w.id !== "monthly_spend" && w.id !== "individual") : quota.windows;
  const list = main.length ? main : quota.windows;
  return Math.min(...list.map((w) => remainingPct(w, now)));
}

/** Deduplicate accounts across hosts (same cli + email, or shared claude name, else host/name) keeping freshest quota. */
export function dedupeAccountsByQuota<T extends { cli: string; name: string; host?: string; identity?: string; quota?: AccountQuota }>(
  reports: readonly T[],
): T[] {
  const map = new Map<string, T>();
  for (const r of reports) {
    const email = r.identity?.includes("@") ? r.identity.trim().toLowerCase() : "";
    const k = email ? `${r.cli}:${email}` : r.cli === "claude" ? `${r.cli}:${r.name}` : `${r.cli}:${r.host ?? ""}/${r.name}`;
    const prev = map.get(k);
    if (!prev) { map.set(k, r); continue; }
    const prevMs = prev.quota ? Date.parse(prev.quota.checkedAt) || 0 : -1;
    const curMs = r.quota ? Date.parse(r.quota.checkedAt) || 0 : -1;
    if (curMs > prevMs) map.set(k, r);
  }
  return [...map.values()];
}
