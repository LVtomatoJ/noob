import { expect, mock, test } from "bun:test";

// app/hub.ts reaches "nsh" only through i18n's language signal; a plain stand-in is enough here
mock.module("nsh", () => ({ signal: <T>(v: T) => Object.assign(() => v, { set: (n: T) => { v = n; } }) }));
const { settingsShown } = await import("../app/hub");

// The cloud answers PUT /api/settings with the patch merged into `current` but the old `effective`
// (cloud/src/index.ts) until the primary pushes its next snapshot. The screen must show what was saved.
const stale = () => ({
  current: {} as Record<string, unknown>,
  effective: {
    agents: [], autonomy: "onboarding", routines: [], max_parallel: 2,
    hosts: [
      { host: "mini", priority: 0, tags: ["-ios"], caps: ["os:macos", "android"] },
      { host: "box", priority: 3, tags: ["bench"], caps: ["os:linux", "bench"] },
    ],
  },
  options: { clis: [], autonomy: [] },
}) as any;

test("saved machine tags show before the primary reports them", () => {
  const v = stale();
  v.current = { fleet: { host_tags: { mini: ["ios", "mac"] } } };
  const hosts = settingsShown(v).effective.hosts!;
  expect(hosts.find((h) => h.host === "mini")!.tags).toEqual(["ios", "mac"]);
  expect(hosts.find((h) => h.host === "box")!.tags).toEqual(["bench"]); // untouched machines keep theirs
});

test("an emptied tag list shows empty, not the old tags", () => {
  const v = stale();
  v.current = { fleet: { host_tags: { mini: [] } } };
  expect(settingsShown(v).effective.hosts!.find((h) => h.host === "mini")!.tags).toEqual([]);
});

test("saved priority and tags overlay together", () => {
  const v = stale();
  v.current = { fleet: { host_priority: { box: 7 }, host_tags: { box: ["bench", "gpu"] } } };
  const box = settingsShown(v).effective.hosts!.find((h) => h.host === "box")!;
  expect(box).toMatchObject({ priority: 7, tags: ["bench", "gpu"] });
});

test("an area's own CLI list and level show at once, and set back to null follow the default again", () => {
  const v = stale();
  v.effective.clis = ["claude"];
  v.effective.routines = [
    { name: "deps", every: "1d", enabled: true, clis: ["codex"], clis_own: ["codex"], autonomy: "autonomous", autonomy_own: "autonomous" },
    { name: "watch", every: "1h", enabled: true, clis: ["claude"], clis_own: null, autonomy: "onboarding", autonomy_own: null },
  ];
  v.current = { clis: { areas: { deps: null, general: ["claude", "agy"] } }, autonomy: { level: "assisted", areas: { deps: null, watch: "autonomous" } } };
  const [deps, watch] = settingsShown(v).effective.routines;
  expect(deps).toMatchObject({ clis: ["claude", "agy"], clis_own: null, autonomy: "assisted", autonomy_own: null });
  expect(watch).toMatchObject({ clis: ["claude", "agy"], autonomy: "autonomous", autonomy_own: "autonomous" });
});

test("an automation made or removed in the app shows that way before the primary reports it", () => {
  const v = stale();
  v.effective.routines = [{ name: "old", every: "1d", enabled: true, custom: true }];
  v.current = { routines: { old: { removed: true }, digest: { every: "weekly FRI 17:00", prompt: "Sum up the week", desc: "Friday digest" } } };
  expect(settingsShown(v).effective.routines).toMatchObject([{ name: "digest", every: "weekly FRI 17:00", enabled: true, custom: true, task: true }]);
});

test("automatic and inherited limits override stale fixed values without inventing support on older servers", async () => {
  const { executionSettings } = await import("../app/execution");
  const v = stale();
  v.current = { host: { max_parallel: null }, fleet: { host_parallel: { mini: null, box: 0 } }, resources: { cores_per_agent: 4 } };
  expect(settingsShown(v).effective.execution).toBeUndefined();
  v.effective.execution = executionSettings({ fleet: { host_parallel: { mini: 1, desktop: "auto" } }, resources: { mem_per_agent_gb: 8 } });
  const shown = settingsShown(v).effective;
  expect(shown.max_parallel).toBeNull();
  expect(shown.execution?.fleet.host_parallel).toEqual({ mini: null, box: 0, desktop: "auto" });
  expect(shown.execution?.resources).toMatchObject({ cores_per_agent: 4, mem_per_agent_gb: 8 });
});
