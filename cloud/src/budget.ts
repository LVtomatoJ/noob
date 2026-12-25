// Cloudflare budget: Noob's steady state must fit the Workers Free plan. This is a hard rule (see AGENTS.md).
// FREE is what Cloudflare allows per account per day (resets 00:00 UTC; storage is a total). Noob's own steady state
// must stay under TARGET (a fifth of it), because the account is shared with other projects and a busy day costs more.
// A deployment on the paid plan says so (PLANS): that moves the levels the Worker reacts at, never TARGET.
// The Worker meters itself and sheds non-essential writes past LEAN / SHED; test/budget.test.ts fails CI when a
// simulated fleet day goes over TARGET.
export const FREE = { requests: 100_000, rowsRead: 5_000_000, rowsWritten: 100_000, storageBytes: 5_000_000_000 } as const;
export const TARGET = { requests: 20_000, rowsRead: 1_000_000, rowsWritten: 20_000, storageBytes: 500_000_000 } as const;
/** What a deployment measures its day against, and the database size past which history is cut down (files.ts). `paid`
 *  (HUB_PLAN = "paid") is a 30th of what the Workers Paid plan includes per month: 10 million requests, 25 billion rows
 *  read, 50 million written; one Durable Object holds at most 10 GB. Past it the account pays, nothing fails. Durable
 *  Object requests include only 1 million, so a month at this limit would cost about 1.35 USD more.
 *  https://developers.cloudflare.com/durable-objects/platform/pricing/ (2026-12-25) */
export const PLANS = {
  free: { limits: FREE, historyBytes: TARGET.storageBytes },
  paid: { limits: { requests: 333_333, rowsRead: 833_333_333, rowsWritten: 1_666_666, storageBytes: 10_000_000_000 }, historyBytes: 5_000_000_000 },
} as const;
/** Fractions of the plan's limits: past LEAN hot state is persisted rarely; past SHED fleet chatter is refused (429, Retry-After). */
export const LEAN = 0.4, SHED = 0.7;

/** Fleet sync pacing (src/sync.ts). Journals and heartbeats go up at most every LAZY_PUSH_MS, as their latest state. */
export const LAZY_PUSH_MS = 5 * 60_000;
/** A pull right after another one is served from the mirror; commits still detect races through compare-and-swap. */
export const PULL_MIN_MS = 10_000;
/** Heartbeats go up lazily, so a machine counts as offline only after this long without one. */
export const OFFLINE_AFTER_MINUTES = 8;

/** Paths rewritten constantly whose old versions are worth nothing: append-only logs and machine heartbeats. */
export const latestOnly = (p: string) =>
  p.startsWith("journal/") || p.startsWith("logs/") || p.startsWith("fleet/") || p === "memory/lessons.md" || p === "memory/judge-feedback.md" || p.startsWith("memory/experience/");

/** An idle guest worker (src/guest.ts) asks for work this often; each ask is one request and at most one row written
 *  (its last_seen). Three guests running as services all day cost under 1k requests. Busy guests ask again right away. */
export const GUEST_IDLE_MS = 5 * 60_000;
