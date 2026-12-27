// Slack and Discord feed two separate standing tasks. The Worker acknowledges edits before the primary refreshes its state.
import { describe, expect, open, test } from "nsh/test";
import { STORAGE, URL, go, hub } from "./testing";

function network(puts: unknown[], old = false, extraModels = {}) {
  const common = { state: "connected", received: 25, replied: 8, waiting: 3 };
  const rules = { enabled: true, daily_limit: 10, signature: "" };
  const slack = { ...common, team: "Team", user: "owner", manifest: {}, rules: { ...rules, cli: "agy", channels: [] } };
  const discord = { ...common, bot: "bot", permissions: "0", guilds: [{ id: "guild", name: "Community", channels: [] }], rules: { ...rules, guilds: [] } };
  const models = {
    router: ["claude:claude-haiku-5-5"], judge: ["claude"], fixed: ["codex"],
    defaults: { claude: "claude-opus-5-6", agy: "gemini-4-neon-high" },
    areas: { "slack-watch": { agy: "gemini-4-carbon-low" } },
    orders: { "slack-watch": ["codex", "claude"] },
    ...extraModels,
  };
  const effective = { routines: [], autonomy: "onboarding", clis: ["claude", "codex"], slack, discord, models: old ? undefined : models };
  let current: Record<string, unknown> = {};
  const view = () => ({ current, effective, options: { clis: [], autonomy: [] } });
  return {
    ...hub([]),
    [`GET ${URL}/api/secrets`]: { body: { secrets: [] } },
    [`GET ${URL}/api/settings`]: () => ({ body: view() }),
    [`PUT ${URL}/api/settings`]: (r: { body?: string | null }) => {
      const patch = JSON.parse(r.body!);
      puts.push(patch);
      current = { ...current, ...patch, clis: { ...(current.clis as object), ...patch.clis } };
      return { body: view() };
    },
  };
}

describe("watch task models", () => {
  test("the watcher previews the supported native variant without changing the saved model", async () => {
    const puts: unknown[] = [];
    const catalog = [{ id: "agy:gemini-4-carbon-low", name: "Gemini 4 Carbon", efforts: ["low", "high"], defaultEffort: "low",
      variants: { low: "gemini-4-carbon-low", high: "gemini-4-carbon-high" } }];
    const app = await open("./App.tsx", { storage: STORAGE, width: 1280, height: 820, platform: "macos", network: network(puts, false, { catalog }) });
    await go(app, "settings");
    await app.press("id:settings-tab-slack");
    await app.press("id:slack-models");
    expect(app.shows("id:slack-models-codex-effort")).toBe(false);
    await app.press("id:slack-models-agy-effort");
    await app.press("id:slack-models-agy-effort-high");
    await app.press("id:slack-models-save");
    await app.waitUntil(() => puts.length === 1);
    expect(puts[0]).toEqual({ clis: { efforts: { "slack-watch": { agy: "high" } } } });
    await app.waitFor("id:slack-signature-preview >> text:🤖 Noob · gemini-4-carbon-high acting for @owner");
  });

  test("Slack keeps a legacy pin when choosing its model and retires it when replacing its order", async () => {
    const puts: unknown[] = [];
    const app = await open("./App.tsx", { storage: STORAGE, width: 1280, height: 820, platform: "macos", colorScheme: "dark", network: network(puts) });
    await go(app, "settings");
    await app.press("id:settings-tab-slack");
    const button = "id:slack-models";
    await app.waitFor(button);
    expect(app.accessibility(button)?.name).toMatch(/Gemini 4 Carbon Low → Codex → Opus 5.6/);
    expect(app.shows("id:slack-signature-preview >> text:🤖 Noob · gemini-4-carbon-low acting for @owner")).toBe(true);
    await app.press(button);
    await app.press(button + "-agy-pick");
    await app.press(button + "-agy-pick-agy:gemini-4-neon-high");
    await app.press(button + "-save");
    await app.waitUntil(() => puts.length === 1);
    expect(puts[0]).toEqual({ clis: { models: { "slack-watch": { agy: "gemini-4-neon-high" } } } });
    expect(app.accessibility(button)?.name).toMatch(/Gemini 4 Neon → Codex/);
    expect(app.shows("id:slack-signature-preview >> text:🤖 Noob · gemini-4-neon-high acting for @owner")).toBe(true);
    await app.press(button);
    await app.press(button + "-codex-up");
    await app.press(button + "-save");
    await app.waitUntil(() => puts.length === 2);
    expect(puts[1]).toEqual({ slack: { cli: "auto" }, clis: { areas: { "slack-watch": ["codex", "agy", "claude"] } } });
    expect(app.accessibility(button)?.name).toMatch(/Codex → Gemini 4 Neon/);
  });

  test("a phone can set and reset just Discord, with literal commands left alone", async () => {
    const puts: unknown[] = [];
    const app = await open("./App.tsx", { storage: { ...STORAGE, "hub.lang": "zh" }, width: 402, height: 874, platform: "ios", colorScheme: "light", network: network(puts) });
    await go(app, "settings");
    await app.press("id:settings-section-discord");
    const button = "id:discord-models";
    await app.waitFor(button);
    const bounds = app.layout(button)!;
    expect(bounds.height).toBeGreaterThanOrEqual(44);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(402);
    await app.press(button);
    await app.waitFor(button + "-panel");
    expect(app.shows(button + "-codex-pick")).toBe(false);
    await app.press(button + "-claude-pick");
    await app.press(button + "-claude-pick-claude:claude-sonnet-5-6");
    await app.press(button + "-add-agy");
    await app.press(button + "-save");
    await app.waitUntil(() => puts.length === 1);
    expect(puts[0]).toEqual({ clis: { areas: { "discord-watch": ["claude", "codex", "agy"] }, models: { "discord-watch": { claude: "claude-sonnet-5-6" } } } });
    expect(app.shows("id:discord-signature-preview >> text:🤖 Noob · Sonnet 5.6 acting for the maintainers")).toBe(true);
    await app.press(button);
    await app.press(button + "-inherit");
    await app.press(button + "-save");
    await app.waitUntil(() => puts.length === 2);
    expect(puts[1]).toEqual({ clis: { areas: { "discord-watch": null }, models: { "discord-watch": { claude: null } } } });
    expect(app.accessibility(button)?.name).toMatch(/Opus 5.6 → Codex/);
  });

  test("older primary machines keep their existing connection controls", async () => {
    const app = await open("./App.tsx", { storage: STORAGE, width: 1280, height: 820, platform: "macos", network: network([], true) });
    await go(app, "settings");
    await app.press("id:settings-tab-slack");
    await app.waitFor("id:slack-enabled");
    expect(app.shows("id:slack-models")).toBe(false);
  });
});
