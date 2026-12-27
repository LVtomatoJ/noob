// Model order is an owner's setting. The account list does not need the underlying credentials to show availability.
import { describe, expect, open, test } from "nsh/test";
import { STORAGE, URL, go, hub, status } from "./testing";
import { runnerOrders } from "./models";

async function setup(width = 402, hosts: unknown[] = status.hosts) {
  const saves: any[] = [], reveals: string[][] = [];
  const models = {
    router: ["claude:claude-haiku-5-5", "codex:gpt-6-luna", "agy:gemini-4-carbon-low"],
    judge: ["claude:claude-opus-5-6", "codex"],
    defaults: { claude: "claude-opus-5-6", agy: "gemini-4-neon-high" },
    orders: { general: ["claude", "codex"] }, areas: {},
  };
  let current: any = {};
  const view = () => ({
    current,
    effective: { routines: [], autonomy: "onboarding", clis: ["claude", "codex"], models },
    options: { clis: runnerOrders(), autonomy: [] },
  });
  const app = await open("./App.tsx", {
    platform: width < 800 ? "ios" : "macos", colorScheme: width < 800 ? "light" : "dark",
    width, height: 830, storage: { ...STORAGE, "hub.lang": "zh", "hub.showPrivate": "1" },
    network: {
      ...hub([]),
      [`GET ${URL}/api/status`]: { body: { ...status, hosts } },
      [`GET ${URL}/api/secrets`]: { body: { secrets: [{ name: "CLAUDE_ACCOUNT_EXTRA_TOKEN", updated: "2026-01-01" }] } },
      [`POST ${URL}/api/secrets/reveal`]: (r: { body?: string | null }) => {
        reveals.push(JSON.parse(r.body!).names);
        return { body: { values: {} } };
      },
      [`GET ${URL}/api/settings`]: () => ({ body: view() }),
      [`PUT ${URL}/api/settings`]: (r: { body?: string | null }) => {
        const patch = JSON.parse(r.body!);
        saves.push(patch);
        current = { ...current, ...patch, clis: { ...current.clis, ...patch.clis } };
        return { body: view() };
      },
    },
  });
  await go(app, "settings");
  await app.press(width < 800 ? "id:settings-section-claude" : "id:settings-tab-claude");
  await app.waitFor("id:account-models");
  return { app, saves, reveals };
}

describe("Models and accounts", () => {
  test("separate defaults, editable fallback order and no credential fetch in the list", async () => {
    const { app, saves, reveals } = await setup();
    await app.waitFor("id:account-extra");
    expect(reveals).toHaveLength(0);
    expect(app.shows("id:accounts-codex")).toBe(true);
    expect(app.shows("id:accounts-agy")).toBe(true);
    expect(app.shows("id:account-extra >> text:/共享/")).toBe(true);
    expect(app.shows("id:account-default >> text:/linux-box/")).toBe(true);
    const chat = "id:account-router";
    await app.press(chat);
    await app.press(chat + "-codex:gpt-6-luna-up");
    await app.press(chat + "-agy:gemini-4-carbon-low-remove");
    await app.press(chat + "-save");
    await app.waitUntil(() => saves.length === 1);
    expect(saves[0]).toEqual({ router: { cli: "codex", model: "gpt-6-luna", fallback: ["claude:claude-haiku-5-5"] } });
    expect(app.accessibility(chat)?.name).toMatch(/GPT-6 Luna → Haiku/);
    const jobs = "id:account-runners";
    await app.press(jobs);
    await app.press(jobs + "-add-agy");
    await app.press(jobs + "-agy-up");
    await app.press(jobs + "-agy-pick");
    await app.press(jobs + "-agy-pick-agy:gemini-4-carbon-medium");
    await app.press(jobs + "-save");
    await app.waitUntil(() => saves.length === 2);
    expect(saves[1]).toEqual({ clis: { areas: { general: ["claude", "agy", "codex"] }, models: { general: { agy: "gemini-4-carbon-medium" } } } });
    expect(app.accessibility(jobs)?.name).toMatch(/Opus 5.6 → Gemini 4 Carbon Medium → Codex/);
    expect(app.accessibility("id:account-judge")?.name).toMatch(/Opus 5.6 → Codex/);
    expect(reveals).toHaveLength(0);
  });

  test("distinguishes a missing or paused primary from a working account on a task machine", async () => {
    const primary = { ...status.hosts[0], accounts: [{ cli: "claude", name: "default", state: "off" }] };
    const worker = { ...status.hosts[0], primary: false, host: "worker", accounts: [{ cli: "claude", name: "other", state: "ok", active: true, model: "test.model" }] };
    const { app } = await setup(320, [primary, worker]);
    expect(app.accessibility("id:account-router")?.name).toContain("主机账号已暂停");
    expect(app.accessibility("id:account-judge")?.name).toContain("主机账号已暂停");
    expect(app.accessibility("id:account-runners")?.name).not.toContain("主机账号已暂停");
    await app.press("id:account-router");
    expect(app.shows("text:主机未安装")).toBe(true);
    await app.press("id:account-router-panel-close");
    await app.press("id:account-other");
    expect(app.shows("text:/任务默认 · test.model/")).toBe(true);
  });

  test("a bare CLI is allowed for a judge, and a model id cannot inject CLI options", async () => {
    const { app, saves } = await setup(1220);
    const id = "id:account-judge";
    await app.press(id);
    await app.press(id + "-codex-up");
    await app.press(id + "-manual");
    await app.press(id + "-manual-agy");
    await app.type(id + "-input", "--model");
    expect(app.accessibility(id + "-use")?.disabled).toBe(true);
    await app.clear(id + "-input");
    await app.type(id + "-input", "review.experimental-1");
    await app.press(id + "-use");
    await app.press(id + "-save");
    await app.waitUntil(() => saves.length === 1);
    expect(saves[0]).toEqual({ judge: { cli: "codex", model: null, fallback: ["claude:claude-opus-5-6", "agy:review.experimental-1"] } });
    expect(app.accessibility(id)?.name).toMatch(/Codex → Opus 5.6 → review.experimental-1/);
    await app.press(id);
    await app.press(id + "-codex-remove");
    await app.press(id + "-panel-close");
    expect(saves.length).toBe(1);
    expect(app.accessibility(id)?.name).toMatch(/Codex → Opus/);
  });

  test("the add button distinguishes on-machine sign-in from shared credentials", async () => {
    const { app, saves, reveals } = await setup(320);
    await app.waitFor("id:account-extra");
    await app.press("id:account-new");
    await app.waitFor("id:account-token");
    await app.press("id:add-codex");
    expect(app.shows("id:account-token")).toBe(false);
    expect(app.shows("text:codex login")).toBe(true);
    await app.press("id:add-agy");
    expect(app.shows("text:agy")).toBe(true);
    await app.press("id:account-save");
    await app.waitUntil(() => !app.shows("id:account-editor"));
    expect(saves).toHaveLength(0);
    expect(reveals).toHaveLength(0);
  });
});
