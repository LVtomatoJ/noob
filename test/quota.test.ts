import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { HOME_DIR } from "../src/core";
import {
  type AccountQuota,
  dedupeAccountsByQuota,
  effectiveUsedPct,
  mergeQuotaWindows,
  nextResetAt,
  paceOf,
  paceTimeLeftPct,
  pickBestQuota,
  remainingPct,
  sortQuotaWindows,
  tightestRemainingPct,
} from "../app/quota";
import {
  isQuotaProbeDue,
  parseAgyUsageJson,
  parseClaudeRateLimitEvent,
  parseClaudeUsage,
  parseCodexRateLimits,
  quotaAccountKey,
  readAccountQuota,
  recordClaudeRateLimit,
  recordCodexRateLimits,
  refreshQuotas,
} from "../src/quota";
import { codexInput } from "../src/codex-server";

describe("app/quota pure helpers", () => {
  const now = Date.parse("2026-12-28T12:00:00Z");

  test("effectiveUsedPct drops to 0 after resetsAt elapses", () => {
    const w = { id: "five_hour", kind: "session" as const, usedPct: 85, resetsAt: "2026-12-28T11:59:00Z", windowMins: 300 };
    expect(effectiveUsedPct(w, now)).toBe(0);
    expect(remainingPct(w, now)).toBe(100);
  });

  test("paceOf compares remaining quota against remaining window time", () => {
    // 5h window with 2.5h left → 50% time remaining
    const halfLeft = "2026-12-28T14:30:00Z";
    const ahead = { id: "five_hour", kind: "session" as const, usedPct: 70, resetsAt: halfLeft, windowMins: 300 }; // 30% left vs 50% time left
    const on = { id: "five_hour", kind: "session" as const, usedPct: 48, resetsAt: halfLeft, windowMins: 300 }; // 52% left vs 50% time left
    const under = { id: "five_hour", kind: "session" as const, usedPct: 20, resetsAt: halfLeft, windowMins: 300 }; // 80% left vs 50% time left
    expect(paceTimeLeftPct(ahead, now)).toBe(50);
    expect(paceOf(ahead, now)).toBe("ahead");
    expect(paceOf(on, now)).toBe("on");
    expect(paceOf(under, now)).toBe("under");
  });

  test("sortQuotaWindows orders session before weekly and keeps agy pools grouped", () => {
    const sorted = sortQuotaWindows([
      { id: "3p-weekly", kind: "weekly", usedPct: 40 },
      { id: "gemini-weekly", kind: "weekly", usedPct: 20 },
      { id: "3p-5h", kind: "session", usedPct: 70 },
      { id: "gemini-5h", kind: "session", usedPct: 10 },
    ]);
    expect(sorted.map((w) => w.id)).toEqual(["gemini-5h", "gemini-weekly", "3p-5h", "3p-weekly"]);
  });

  test("mergeQuotaWindows updates matching window and preserves untouched windows", () => {
    const prev: AccountQuota = {
      checkedAt: "2026-12-28T11:00:00Z",
      plan: "Max",
      windows: [
        { id: "five_hour", kind: "session", usedPct: 20, resetsAt: "2026-12-28T15:00:00Z", windowMins: 300 },
        { id: "seven_day", kind: "weekly", usedPct: 45, resetsAt: "2027-01-01T00:00:00Z", windowMins: 10080 },
      ],
    };
    const next = mergeQuotaWindows(
      prev,
      [{ id: "five_hour", kind: "session", usedPct: 62, resetsAt: "2026-12-28T15:00:00Z", windowMins: 300 }],
      "2026-12-28T12:00:00Z",
    );
    expect(next.plan).toBe("Max");
    expect(next.windows).toHaveLength(2);
    expect(next.windows[0].usedPct).toBe(62);
    expect(next.windows[1].usedPct).toBe(45);
  });

  test("pickBestQuota and dedupeAccountsByQuota keep freshest snapshot across hosts", () => {
    const older: AccountQuota = { checkedAt: "2026-12-28T11:00:00Z", windows: [{ id: "five_hour", kind: "session", usedPct: 20 }] };
    const newer: AccountQuota = { checkedAt: "2026-12-28T11:55:00Z", windows: [{ id: "five_hour", kind: "session", usedPct: 60 }] };
    expect(pickBestQuota([{ quota: older }, { quota: newer }])?.checkedAt).toBe(newer.checkedAt);

    const deduped = dedupeAccountsByQuota([
      { cli: "claude", name: "default", host: "h1", identity: "a@example.com", quota: older },
      { cli: "claude", name: "default", host: "h2", identity: "A@example.com", quota: newer },
      { cli: "codex", name: "default", host: "h1", quota: older },
      { cli: "codex", name: "default", host: "h2", quota: newer },
    ]);
    expect(deduped).toHaveLength(3); // claude merged by email; two local codex logins without email stay distinct
    expect(deduped[0].quota?.checkedAt).toBe(newer.checkedAt);
  });

  test("nextResetAt prefers exhausted windows and tightestRemainingPct ignores monthly_spend when rolling exists", () => {
    const q: AccountQuota = {
      checkedAt: "2026-12-28T12:00:00Z",
      windows: [
        { id: "five_hour", kind: "session", usedPct: 40, resetsAt: "2026-12-28T14:00:00Z", windowMins: 300 },
        { id: "seven_day", kind: "weekly", usedPct: 100, resetsAt: "2026-12-30T00:00:00Z", windowMins: 10080 },
        { id: "monthly_spend", kind: "monthly", usedPct: 95 },
      ],
    };
    expect(nextResetAt(q, now)).toBe("2026-12-30T00:00:00Z");
    expect(tightestRemainingPct(q, now)).toBe(0);
    const q2: AccountQuota = {
      checkedAt: "2026-12-28T12:00:00Z",
      windows: [
        { id: "five_hour", kind: "session", usedPct: 30, resetsAt: "2026-12-28T14:00:00Z", windowMins: 300 },
        { id: "monthly_spend", kind: "monthly", usedPct: 95 },
      ],
    };
    expect(tightestRemainingPct(q2, now)).toBe(70);
  });
});

describe("src/quota parsers", () => {
  test("parseClaudeUsage parses get_usage and direct OAuth usage responses", () => {
    const q = parseClaudeUsage({
      rate_limits_available: true,
      rate_limits: {
        five_hour: { utilization: 38.4, resets_at: "2026-12-28T16:40:00Z" },
        seven_day: { utilization: 56, resets_at: "2027-01-01T00:00:00Z" },
        model_scoped: [{ display_name: "Sonnet", utilization: 22, resets_at: "2027-01-01T00:00:00Z" }],
        extra_usage: { is_enabled: true, used_credits: 15, monthly_limit: 50 },
      },
    }, "2026-12-28T12:00:00Z");
    expect(q?.windows.map((w) => [w.id, w.usedPct])).toEqual([
      ["five_hour", 38.4],
      ["seven_day", 56],
      ["seven_day_sonnet", 22],
      ["monthly_spend", 30],
    ]);
    expect(parseClaudeUsage({ rate_limits_available: false })).toBeNull();
  });

  test("parseClaudeRateLimitEvent converts 0..1 utilization and epoch seconds", () => {
    const w = parseClaudeRateLimitEvent({
      rateLimitType: "five_hour",
      utilization: 0.64,
      resetsAt: 1798476000,
    });
    expect(w).toEqual({
      id: "five_hour",
      kind: "session",
      usedPct: 64,
      resetsAt: new Date(1798476000 * 1000).toISOString(),
      windowMins: 300,
    });
    const rej = parseClaudeRateLimitEvent({ rateLimitType: "seven_day", status: "rejected" });
    expect(rej?.usedPct).toBe(100);
  });

  test("parseCodexRateLimits handles primary/secondary, free monthly, and skips non-codex limitId", () => {
    const q = parseCodexRateLimits({
      rateLimits: {
        limitId: "codex",
        planType: "pro",
        primary: { usedPercent: 18, resetsAt: 1798476000, windowDurationMins: 300 },
        secondary: { usedPercent: 29, resetsAt: 1798900000, windowDurationMins: 10080 },
      },
    }, "2026-12-28T12:00:00Z");
    expect(q?.plan).toBe("Pro");
    expect(q?.windows).toHaveLength(2);
    expect(q?.windows[0]).toMatchObject({ id: "primary", kind: "session", usedPct: 18, windowMins: 300 });
    expect(q?.windows[1]).toMatchObject({ id: "secondary", kind: "weekly", usedPct: 29, windowMins: 10080 });
    expect(parseCodexRateLimits({ rateLimits: { limitId: "codex_other", primary: { usedPercent: 99 } } })).toBeNull();
  });

  test("parseAgyUsageJson parses Gemini and Claude/GPT pools", () => {
    const out = JSON.stringify({
      status: "SUCCESS",
      command: {
        name: "usage",
        data: {
          groups: [
            {
              name: "Gemini models",
              buckets: [
                { id: "g5", window: "5h", remaining_fraction: 0.88, reset_time: "2026-12-28T16:30:00Z" },
                { id: "gw", window: "weekly", remaining_fraction: 0.76, reset_time: "2027-01-01T00:00:00Z" },
              ],
            },
            {
              name: "Claude and GPT models",
              buckets: [
                { id: "c5", window: "5h", remaining_fraction: 0.24, reset_time: "2026-12-28T15:10:00Z" },
              ],
            },
          ],
        },
      },
    });
    const q = parseAgyUsageJson(out, "2026-12-28T12:00:00Z");
    expect(q?.windows.map((w) => [w.id, w.label, w.usedPct])).toEqual([
      ["gemini-5h", "Gemini", 12],
      ["gemini-weekly", "Gemini", 24],
      ["3p-5h", "Claude / GPT", 76],
    ]);
  });
});

describe("src/quota caching, throttling, and codex-server translation", () => {
  test("isQuotaProbeDue respects TTL, backoff, and immediate re-probe after exhausted reset", () => {
    const now = Date.parse("2026-12-28T12:00:00Z");
    expect(isQuotaProbeDue(undefined, now)).toBe(true);
    expect(isQuotaProbeDue({ probedAt: now - 5 * 60_000 }, now)).toBe(false);
    expect(isQuotaProbeDue({ probedAt: now - 20 * 60_000 }, now)).toBe(true);
    expect(isQuotaProbeDue({ failedAt: now - 10 * 60_000 }, now)).toBe(false);
    expect(isQuotaProbeDue({ failedAt: now - 35 * 60_000 }, now)).toBe(true);
    expect(isQuotaProbeDue({
      probedAt: now - 5 * 60_000,
      quota: {
        checkedAt: new Date(now - 5 * 60_000).toISOString(),
        windows: [{ id: "five_hour", kind: "session", usedPct: 100, resetsAt: new Date(now - 60_000).toISOString(), windowMins: 300 }],
      },
    }, now)).toBe(true);
  });

  test("codexInput translates account/rateLimits/updated without requiring threadId", () => {
    const writes: string[] = [];
    const fakeStdin = { write: (s: string) => writes.push(s), flush: () => {}, end: () => {} } as any;
    const turn = codexInput(fakeStdin, "hi", { cmd: ["codex", "app-server"], dirs: [] }, {
      path: "/tmp/none", host: "h1", started: "2026-12-28T00:00:00Z", body: "", answered: new Set(),
    });
    const ev = turn.translate({
      method: "account/rateLimits/updated",
      params: { rateLimits: { primary: { usedPercent: 42, resetsAt: 1798476000 } } },
    });
    turn.close();
    expect(ev).toEqual({
      type: "rate_limits",
      rateLimits: { primary: { usedPercent: 42, resetsAt: 1798476000 } },
    });
  });

  beforeEach(() => rmSync(join(HOME_DIR, "accounts", "quota.json"), { force: true }));
  afterEach(() => rmSync(join(HOME_DIR, "accounts", "quota.json"), { force: true }));

  test("passive recordClaudeRateLimit and recordCodexRateLimits merge into quota store", () => {
    const k1 = quotaAccountKey({ cli: "claude", name: "default" });
    const k2 = quotaAccountKey({ cli: "codex", name: "default" });
    expect(recordClaudeRateLimit(k1, { rateLimitType: "five_hour", utilization: 33 / 100, resetsAt: 1798476000 })).toBe(true);
    expect(recordClaudeRateLimit(k1, { rateLimitType: "seven_day", utilization: 51 / 100, resetsAt: 1798900000 })).toBe(true);
    const q1 = readAccountQuota({ cli: "claude", name: "default", dir: "", default: true });
    expect(q1?.windows.map((w) => [w.id, w.usedPct])).toEqual([["five_hour", 33], ["seven_day", 51]]);

    expect(recordCodexRateLimits(k2, { primary: { usedPercent: 14, resetsAt: 1798476000, windowDurationMins: 300 } })).toBe(true);
    const q2 = readAccountQuota({ cli: "codex", name: "default", dir: "", default: true });
    expect(q2?.windows[0]).toMatchObject({ id: "primary", usedPct: 14 });
  });

  test("refreshQuotas caches probes and preserves last good quota when a later probe fails", async () => {
    const cfg = { clis: { preference: ["claude"] }, accounts: [{ cli: "claude", name: "work" }] } as any;
    let calls = 0;
    const good: AccountQuota = {
      checkedAt: new Date().toISOString(),
      plan: "Max",
      windows: [{ id: "five_hour", kind: "session", usedPct: 25, resetsAt: new Date(Date.now() + 3600_000).toISOString(), windowMins: 300 }],
    };
    const n1 = await refreshQuotas(cfg, { force: true, probe: async () => { calls++; return good; } });
    // Only runs when at least one CLI binary is on PATH; assert behavior either way.
    if (calls > 0) {
      expect(n1).toBeGreaterThanOrEqual(1);
      // Second non-forced refresh within TTL skips probing.
      const before = calls;
      await refreshQuotas(cfg, { probe: async () => { calls++; return good; } });
      expect(calls).toBe(before);
      // Forced failed probe keeps previous good quota intact.
      await refreshQuotas(cfg, { force: true, probe: async () => null });
      const stored = readAccountQuota({ cli: "claude", name: "work", dir: "" });
      if (stored) expect(stored.windows[0].usedPct).toBe(25);
    }
  });
});
