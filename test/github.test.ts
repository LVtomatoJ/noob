import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { belongsToTask, extractResultPrRefs, githubStarved, normalizePull, refreshOpenPulls, taskPulls } from "../src/github";

afterEach(() => mock.restore());

test("a machine without gh is not starved: the tick keeps picking up work", async () => {
  spyOn(Bun, "which").mockReturnValue(null);
  spyOn(Bun, "spawn").mockImplementation(() => { throw new Error('Executable not found in $PATH: "gh"'); });
  expect(await githubStarved({} as never)).toEqual({ starved: false, note: "" });
});

test("normalizePull validates github.com PR URLs, maps states and caps long titles", () => {
  expect(normalizePull({ url: "https://github.com/acme/website/pull/42", title: "Fix login", state: "OPEN", isDraft: true }))
    .toEqual({ url: "https://github.com/acme/website/pull/42", title: "Fix login", state: "draft" });
  expect(normalizePull({ url: "https://github.com/acme/website/pull/42", title: "Fix login", state: "OPEN", isDraft: false })?.state).toBe("open");
  expect(normalizePull({ url: "https://github.com/acme/website/pull/42", title: "Fix login", state: "MERGED" })?.state).toBe("merged");
  expect(normalizePull({ url: "https://github.com/acme/website/pull/42", title: "Fix login", state: "CLOSED" })?.state).toBe("closed");
  expect(normalizePull({ url: "https://gitlab.com/acme/website/pull/42", title: "Not GH", state: "OPEN" })).toBeNull();
  expect(normalizePull({ url: "https://github.com/acme/website/issues/42", title: "Issue", state: "OPEN" })).toBeNull();
  const long = normalizePull({ url: "https://github.com/acme/website/pull/43", title: "x".repeat(200), state: "OPEN" })!;
  expect(long.title.length).toBeLessThanOrEqual(120);
  expect(long.title.endsWith("…")).toBe(true);
});

test("extractResultPrRefs and belongsToTask separate task PRs from old background citations", () => {
  const refs = extractResultPrRefs({
    summary: "Opened https://github.com/acme/website/pull/42 (follows acme/website#10) and PR #43",
    blocks: [{ kind: "sources", items: [{ url: "https://github.com/acme/api/pull/7" }] }],
  }, "acme/website");
  expect(refs).toEqual([
    { repo: "acme/website", number: 42 },
    { repo: "acme/api", number: 7 },
    { repo: "acme/website", number: 10 },
    { repo: "acme/website", number: 43 },
  ]);
  const meta = { id: "T-0100", created: "2026-12-20T10:00:00Z" };
  const tracked = new Set(["acme/website#99"]);
  const existing = new Set<string>();
  // merged before the task existed → background, excluded
  expect(belongsToTask({ url: "https://github.com/acme/website/pull/10", state: "MERGED", mergedAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z" }, meta, tracked, existing)).toBe(false);
  // unrelated old open PR untouched during task → excluded
  expect(belongsToTask({ url: "https://github.com/acme/website/pull/11", state: "OPEN", createdAt: "2026-11-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z" }, meta, tracked, existing)).toBe(false);
  // PR opened during this task → included
  expect(belongsToTask({ url: "https://github.com/acme/website/pull/42", state: "OPEN", createdAt: "2026-12-20T10:05:00Z" }, meta, tracked, existing)).toBe(true);
  // older open PR explicitly tracked in the task spec → included
  expect(belongsToTask({ url: "https://github.com/acme/website/pull/99", state: "OPEN", createdAt: "2026-11-01T00:00:00Z", updatedAt: "2026-11-02T00:00:00Z" }, meta, tracked, existing)).toBe(true);
  // PR whose branch names this task → included
  expect(belongsToTask({ url: "https://github.com/acme/website/pull/44", state: "OPEN", headRefName: "agent/T-0100-fix", createdAt: "2026-12-19T00:00:00Z" }, meta, tracked, existing)).toBe(true);
});

test("taskPulls combines branch and confirmed result PRs, caps at 6, and skips gh when unneeded", async () => {
  const calls: string[][] = [];
  const meta = { id: "T-0120", created: "2026-12-20T10:00:00Z", repo: "acme/website" };
  // no feature branch, no PR refs, no existing pulls → 0 gh calls
  expect(await taskPulls(meta, "body", { summary: "all good" }, undefined, {
    branchInfo: async () => ({ branch: "main", repo: "acme/website", defaultBranch: "main" }),
    runGh: async (a) => { calls.push(a); return null; },
  })).toBeUndefined();
  expect(calls).toHaveLength(0);

  // branch PR + confirmed result PR + unconfirmed fake PR + old background PR
  const pulls = await taskPulls(meta, "body", {
    summary: "See https://github.com/acme/website/pull/42, https://github.com/acme/website/pull/43, https://github.com/acme/website/pull/10, https://github.com/acme/website/pull/999, https://evil.example/acme/website/pull/1",
  }, undefined, {
    branchInfo: async () => ({ branch: "agent/T-0120-fix", repo: "acme/website", defaultBranch: "main" }),
    runGh: async (args) => {
      calls.push(args);
      if (args[1] === "list") return [{ url: "https://github.com/acme/website/pull/42", title: "Branch PR", state: "OPEN", isDraft: false }];
      const n = args[2];
      if (n === "43") return { url: "https://github.com/acme/website/pull/43", title: "Follow-up PR", state: "OPEN", isDraft: true, createdAt: "2026-12-20T10:10:00Z" };
      if (n === "10") return { url: "https://github.com/acme/website/pull/10", title: "Old background PR", state: "MERGED", mergedAt: "2026-11-01T00:00:00Z" };
      return null; // #999 unconfirmed
    },
  });
  expect(pulls).toEqual([
    { url: "https://github.com/acme/website/pull/42", title: "Branch PR", state: "open" },
    { url: "https://github.com/acme/website/pull/43", title: "Follow-up PR", state: "draft" },
  ]);
  // #42 was already confirmed by `gh pr list`, so `gh pr view` was not called for it
  expect(calls.some((a) => a[1] === "view" && a[2] === "42")).toBe(false);

  // cap at 6 PRs
  const many = Array.from({ length: 8 }, (_, i) => ({
    url: `https://github.com/acme/website/pull/${100 + i}`, title: `PR ${i}`, state: "OPEN", isDraft: false,
  }));
  const capped = await taskPulls(meta, "", { summary: "" }, undefined, {
    branchInfo: async () => ({ branch: "agent/T-0120-many", repo: "acme/website", defaultBranch: "main" }),
    runGh: async () => many,
  });
  expect(capped).toHaveLength(6);
});

test("refreshOpenPulls refreshes only open and draft pulls and leaves merged/closed untouched", async () => {
  const viewed: string[] = [];
  const raw = JSON.stringify([
    { url: "https://github.com/acme/website/pull/39", title: "Already merged", state: "merged" },
    { url: "https://github.com/acme/website/pull/42", title: "Still open", state: "open" },
    { url: "https://github.com/acme/website/pull/43", title: "Draft PR", state: "draft" },
  ]);
  const updated = await refreshOpenPulls(raw, {
    runGh: async (args) => {
      viewed.push(args[2]);
      if (args[2] === "42") return { url: "https://github.com/acme/website/pull/42", title: "Still open", state: "MERGED" };
      return null; // offline for #43: keep previous state
    },
  });
  expect(viewed.sort()).toEqual(["42", "43"]);
  expect(JSON.parse(updated!)).toEqual([
    { url: "https://github.com/acme/website/pull/39", title: "Already merged", state: "merged" },
    { url: "https://github.com/acme/website/pull/42", title: "Still open", state: "merged" },
    { url: "https://github.com/acme/website/pull/43", title: "Draft PR", state: "draft" },
  ]);
});
