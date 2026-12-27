// The Worker returns a saved patch before the primary publishes the next effective snapshot.
import { describe, expect, open, test } from "nsh/test";
import { go, hub, STORAGE, URL } from "./testing";

function network(puts: unknown[], current: Record<string, unknown> = {}, pin = "claude", models = {}) {
  const effective = {
    autonomy: "assisted", clis: ["claude", "agy"],
    routines: [{
      name: "legacy", every: "1h", enabled: true, prompt: "Watch the site", task: true, project: "web",
      cli: pin, clis: [pin], clis_own: ["codex"], clis_legacy: ["codex", "agy"],
    }],
    models: {
      router: ["claude:claude-haiku-5-5"], judge: ["claude"],
      defaults: { claude: "claude-opus-5-6", agy: "gemini-4-neon-high" },
      orders: { web: ["agy", "codex"], legacy: ["codex"] }, areas: { web: { agy: "gemini-4-carbon-low" } },
      ...models,
    },
  };
  const view = () => ({ current, effective, options: { clis: [["claude"], ["codex"]], autonomy: [] } });
  const merge = (a: any, b: any): any => {
    const out = { ...a };
    for (const [k, v] of Object.entries(b)) out[k] = v && typeof v === "object" && !Array.isArray(v) ? merge(out[k], v) : v;
    return out;
  };
  return {
    ...hub([]),
    [`GET ${URL}/api/tasks?*`]: { body: { tasks: [], total: 0 } },
    [`GET ${URL}/api/settings`]: () => ({ body: view() }),
    [`PUT ${URL}/api/settings`]: (r: { body?: string | null }) => {
      const patch = JSON.parse(r.body!);
      puts.push(patch);
      current = merge(current, patch);
      return { body: view() };
    },
  };
}

const button = "id:runners-legacy";
const wide = { storage: STORAGE, width: 1280, height: 860, platform: "macos" } as const;

describe("automation task models", () => {
  test("an automation can pin its inherited model with a different effort and return to the project", async () => {
    const puts: unknown[] = [];
    const models = {
      catalog: [{ id: "agy:gemini-4-carbon-low", name: "Gemini 4 Carbon", efforts: ["low", "medium", "high"], defaultEffort: "low",
        variants: { low: "gemini-4-carbon-low", medium: "gemini-4-carbon-medium", high: "gemini-4-carbon-high" } }],
      efforts: { web: { agy: "medium" } },
    };
    const app = await open("./App.tsx", { ...wide, network: network(puts, {}, "agy", models) });
    await go(app, "automations");
    await app.waitFor(button);
    await app.press(button);
    const effort = button + "-agy-effort";
    expect(app.accessibility(effort)?.name).toContain("Medium");
    await app.press(effort);
    await app.press(effort + "-high");
    await app.press(button + "-save");
    await app.waitUntil(() => puts.length === 1);
    expect(puts[0]).toEqual({ clis: {
      models: { legacy: { agy: "gemini-4-carbon-low" } }, efforts: { legacy: { agy: "high" } },
    } });
    expect(app.accessibility(button)?.name).toContain("Gemini 4 Carbon · High");
    await app.press(button);
    await app.press(button + "-inherit");
    expect(app.accessibility(effort)?.name).toContain("Medium");
    await app.press(button + "-save");
    await app.waitUntil(() => puts.length === 2);
    expect(puts[1]).toEqual({ routines: { legacy: { cli: "auto" } }, clis: {
      areas: { legacy: null }, models: { legacy: { agy: null } }, efforts: { legacy: { agy: null } },
    } });
    expect(app.accessibility(button)?.name).toContain("Gemini 4 Carbon · Medium");
  });

  test("model changes keep a pin, a new order releases it, and resetting content leaves the order alone", async () => {
    const puts: unknown[] = [];
    const app = await open("./App.tsx", { ...wide, network: network(puts, { routines: { legacy: { prompt: "Edited" } } }) });
    await go(app, "automations");
    await app.waitFor(button);
    expect(app.accessibility(button)?.name).toMatch(/Opus 5.6$/);
    await app.press(button);
    await app.press(button + "-claude-pick");
    await app.press(button + "-claude-pick-claude:claude-haiku-5-5");
    await app.press(button + "-save");
    await app.waitUntil(() => puts.length === 1);
    expect(puts[0]).toEqual({ clis: { models: { legacy: { claude: "claude-haiku-5-5" } } } });
    expect(app.accessibility(button)?.name).toMatch(/Haiku 5.5$/);
    await app.press(button);
    await app.press(button + "-add-codex");
    await app.press(button + "-codex-up");
    await app.press(button + "-save");
    await app.waitUntil(() => puts.length === 2);
    expect(puts[1]).toEqual({ routines: { legacy: { cli: "auto" } }, clis: { areas: { legacy: ["codex", "claude"] } } });
    expect(app.accessibility(button)?.name).toMatch(/Codex → Haiku 5.5/);
    app.onDialog(() => "Go back");
    await app.press("id:reset");
    await app.waitUntil(() => puts.length === 4);
    expect(puts[3]).toEqual({ routines: { legacy: { enabled: true, cli: "auto" } } });
    expect(app.accessibility(button)?.name).toMatch(/Codex → Haiku 5.5/);
    expect(app.shows("id:reset")).toBe(false);
  });

  test("following a project releases the pin and clears only the automation's order on a phone", async () => {
    const puts: unknown[] = [];
    const app = await open("./App.tsx", { storage: STORAGE, width: 402, height: 874, platform: "ios", network: network(puts) });
    await go(app, "automations");
    await app.waitFor("id:automation-legacy");
    await app.press("id:automation-legacy");
    await app.waitFor(button);
    await app.press(button);
    await app.press(button + "-inherit");
    await app.press(button + "-save");
    await app.waitUntil(() => puts.length === 1);
    expect(puts[0]).toEqual({ routines: { legacy: { cli: "auto" } }, clis: { areas: { legacy: null } } });
    expect(app.accessibility(button)?.name).toMatch(/Gemini 4 Carbon Low → Codex/);
  });

  test("an old custom runner stays visible until the owner replaces it with a known runner", async () => {
    const puts: unknown[] = [];
    const app = await open("./App.tsx", { ...wide, network: network(puts, {}, "old-command") });
    await go(app, "automations");
    await app.waitFor(button);
    expect(app.shows(button + " >> text:old-command")).toBe(true);
    await app.press(button);
    await app.press(button + "-codex");
    await app.waitUntil(() => puts.length === 1);
    expect(puts[0]).toEqual({ routines: { legacy: { cli: "auto" } }, clis: { areas: { legacy: ["codex"] } } });
    await app.press(button);
    await app.waitFor(button + "-codex-pick");
  });

  test("without a project, the inherited list comes from the pre-migration setting", async () => {
    const puts: unknown[] = [];
    const app = await open("./App.tsx", { ...wide, network: network(puts, { routines: { legacy: { cli: "auto", project: "" } }, clis: { areas: { legacy: null } } }) });
    await go(app, "automations");
    await app.waitFor(button);
    expect(app.accessibility(button)?.name).toMatch(/Codex → Gemini 4 Neon/);
    expect(app.shows("id:reset")).toBe(true); // the project changed
    expect(puts).toEqual([]);
  });
});
