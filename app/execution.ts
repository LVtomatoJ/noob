// Shared by the daemon, the settings API (local and cloud), the client and its offline demo.
// A null machine entry explicitly follows the fleet again, even if config.toml had an override.
export type HostLimit = number | "auto" | null;
export type Parallel = { source: "local" | "machine" | "global"; limit: number | null };
export type Capacity = Parallel & { reason?: "memory" | "disk" | "cpu" | "full" | "paused" | "account" | "exclusive" | "draining" | "bench" };
export const MAX_PARALLEL = 32;
export function parallelFor(name: string, global: number | null, table?: Record<string, HostLimit>, local?: number): Parallel {
  if (local != null) return { source: "local", limit: local };
  const own = table && Object.prototype.hasOwnProperty.call(table, name) ? table[name] : null;
  if (own === "auto" || typeof own === "number") return { source: "machine", limit: own === "auto" ? null : own };
  return { source: "global", limit: global };
}

// [default, minimum, maximum]. CPU thresholds use fractions on the wire. Null keeps the runner's adaptive timeout.
export const executionFields = {
  resources: {
    min_parallel: [2, 1, 2], cores_per_agent: [3, 1, 64], mem_per_agent_gb: [6, 1, 512],
    mem_min_pct: [10, 1, 95], disk_hard_min_gb: [5, 1, 4096],
    load_mid: [0.7, 0.01, 0.99], load_high: [0.9, 0.02, 1], heavy_max_load: [0.5, 0.01, 1], heavy_wait_minutes: [60, 0, 1440],
    disk_min_gb: [30, 1, 4096], disk_min_pct: [10, 1, 95],
  },
  clis: { timeout_minutes: [60, 1, 1440], stall_minutes: [20, 1, 1440], checkpoint_minutes: [null, 0, 1435] },
  router: { timeout_seconds: [null, 5, 1800] },
  judge: { timeout_minutes: [10, 1, 120] },
  fleet: { max_attempts: [2, 1, 10], prefer_wait_minutes: [10, 0, 1440], plan_wait_minutes: [3, 0, 60] },
  idle: { after_minutes: [20, 1, 10080], cooldown_minutes: [180, 0, 10080], max_open_cards: [0, 0, 100] },
} as const;
type Fields = typeof executionFields;
export type Section = keyof Fields;
type Numbers = { [G in Section]: { [K in keyof Fields[G]]: Fields[G][K] extends readonly [null, number, number] ? number | null : number } };
export type Execution = Numbers & {
  fleet: { host_parallel: Record<string, HostLimit> };
  idle: { enabled: boolean; quiet_hours: string; explore: boolean };
};
type Table = Record<string, unknown>;
const table = (v: unknown): v is Table => !!v && typeof v === "object" && !Array.isArray(v);
const sections = Object.keys(executionFields) as Section[];
const validHost = (h: string) => /^[\w.-]{1,255}$/.test(h) && !["__proto__", "prototype", "constructor", ".", ".."].includes(h);
const limit = (n: unknown, min: number) => typeof n === "number" && Number.isInteger(n) && n >= min && n <= MAX_PARALLEL;
const validOwn = (n: unknown): n is HostLimit => n === null || n === "auto" || limit(n, 0);

/** Only these fields leave the shared config. Also overlay saves while the cloud still has the previous snapshot. */
export function executionSettings(raw: Table = {}, base?: Execution): Execution {
  const view = {} as Execution;
  for (const group of sections) {
    const values: Table = {};
    const patch = raw[group];
    for (const [key, [fallback]] of Object.entries(executionFields[group])) {
      const v = table(patch) ? patch[key] : undefined;
      values[key] = typeof v === "number" || (v === null && fallback === null) ? v : (base?.[group] as Table | undefined)?.[key] ?? fallback;
    }
    Object.assign(view, { [group]: values });
  }
  const hosts = table(raw.fleet) ? raw.fleet.host_parallel : undefined;
  view.fleet.host_parallel = { ...base?.fleet.host_parallel };
  if (table(hosts)) for (const [name, n] of Object.entries(hosts)) if (validHost(name) && validOwn(n)) view.fleet.host_parallel[name] = n;
  const idle = table(raw.idle) ? raw.idle : {};
  view.idle.enabled = typeof idle.enabled === "boolean" ? idle.enabled : base?.idle.enabled ?? true;
  view.idle.quiet_hours = typeof idle.quiet_hours === "string" ? idle.quiet_hours : base?.idle.quiet_hours ?? "";
  view.idle.explore = idle.mode === undefined ? !!base?.idle.explore : idle.mode === "explore";
  return view;
}

export function validQuietHours(hours: string) {
  return hours === "" || (/^([01]\d|2[0-3]):[0-5]\d-([01]\d|2[0-3]):[0-5]\d$/.test(hours) && hours.slice(0, 5) !== hours.slice(6));
}

/** Check only edited fields. An older machine's unrelated local setting cannot block an account or model edit. */
export function executionProblem(patch: Table, base?: Execution): string | undefined {
  if ("host" in patch && (!table(patch.host) || ("max_parallel" in patch.host && patch.host.max_parallel !== null && !limit(patch.host.max_parallel, 1)))) return "invalid host.max_parallel";
  if (table(patch.fleet) && "host_parallel" in patch.fleet) {
    const hosts = patch.fleet.host_parallel;
    if (!table(hosts) || Object.entries(hosts).some(([name, n]) => !validHost(name) || !validOwn(n))) return "invalid fleet.host_parallel";
  }
  if (table(patch.idle)) {
    const { enabled, quiet_hours } = patch.idle;
    if (enabled !== undefined && typeof enabled !== "boolean") return "invalid idle.enabled";
    if (quiet_hours !== undefined && (typeof quiet_hours !== "string" || !validQuietHours(quiet_hours))) return "invalid idle.quiet_hours";
  }
  for (const group of sections) {
    const row = patch[group];
    if (row === undefined) continue;
    if (!table(row)) return "invalid " + group;
    for (const [key, [fallback, min, max]] of Object.entries(executionFields[group])) {
      const v = row[key];
      if (v === undefined || (fallback === null && v === null)) continue;
      if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max || (max > 1 && !Number.isInteger(v))) return "invalid " + group + "." + key;
    }
  }
  if (table(patch.resources) && ("load_mid" in patch.resources || "load_high" in patch.resources)) {
    const r = executionSettings(patch, base).resources;
    if (r.load_mid >= r.load_high) return "load_mid must be below load_high";
  }
  if (table(patch.clis) && ("timeout_minutes" in patch.clis || "checkpoint_minutes" in patch.clis)) {
    const c = executionSettings(patch, base).clis;
    if (c.checkpoint_minutes != null && c.checkpoint_minutes > Math.max(0, c.timeout_minutes - 5)) return "checkpoint_minutes must leave five minutes for work";
  }
}

type Readings = { cores: number; memTotalGB?: number; cpuBusyPct?: number | null; loadRatio: number; memFreePct: number; diskFreeGB: number };
type Resources = Partial<Execution["resources"]>;
// macOS loadavg counts runnable GUI threads. Prefer measured utilisation whenever there is a sample.
export const pressureOf = (s?: Partial<Pick<Readings, "cpuBusyPct" | "loadRatio">>) =>
  s?.cpuBusyPct == null ? (s?.loadRatio ?? 0) : s.cpuBusyPct / 100;

export function normalSlots(s: Pick<Readings, "cores" | "memTotalGB">, limit: number | null, r: Resources = {}) {
  if (limit != null) return Math.max(0, limit);
  // A build with its compilers needs about 6 GB. Never scale a large machine by cores alone when RAM is known.
  const fit = s.memTotalGB ? Math.floor(s.memTotalGB / (r.mem_per_agent_gb ?? executionFields.resources.mem_per_agent_gb[0])) : Infinity;
  const byCPU = Math.floor(s.cores / Math.max(1, r.cores_per_agent ?? executionFields.resources.cores_per_agent[0]));
  return Math.max(r.min_parallel ?? executionFields.resources.min_parallel[0], Math.min(byCPU, fit));
}

/** One decision for the dispatcher, the heartbeat's explanation and the offline demo. Never stop a running task. */
export function admission(s: Readings, limit: number | null, r: Resources = {}, running: number, blocked?: Capacity["reason"]) {
  const slots = normalSlots(s, limit, r);
  const result = (allowed: number, reason?: Capacity["reason"]) =>
    ({ slots, allowed, free: Math.max(0, allowed - running), reason });
  if (!slots) return result(0, "paused");
  if (blocked) return result(0, blocked);
  const defaults = executionFields.resources;
  if (s.memFreePct < (r.mem_min_pct ?? defaults.mem_min_pct[0])) return result(Math.min(running, 1), "memory");
  if (s.diskFreeGB < (r.disk_hard_min_gb ?? defaults.disk_hard_min_gb[0])) return result(Math.min(running, 1), "disk");
  const p = pressureOf(s);
  const allowed = p > (r.load_high ?? defaults.load_high[0]) ? Math.max(1, Math.min(running, slots - 1))
    : p > (r.load_mid ?? defaults.load_mid[0]) ? Math.max(1, Math.ceil(slots / 2)) : slots;
  return result(allowed, running >= slots ? "full" : allowed < slots ? "cpu" : undefined);
}
