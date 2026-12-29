// A job's model belongs to this handover or retry. The chat still has its own model and timing.
import { describe, expect, open, test } from "nsh/test";
import { jobRunners } from "./job-model";
import { go, hub, status, STORAGE, ts, URL } from "./testing";

const phone = { width: 402, height: 874, platform: "ios" as const };
const wide = { width: 1280, height: 820, platform: "macos" as const };
const claude = { id: "claude:claude-sonnet-5-6", name: "Sonnet 5.6", deep: true };
const codex = { id: "codex:gpt-6.3-astra", name: "GPT-6.3 Astra", deep: true };
const agy = { id: "agy:gemini-4-neon-high", name: "Gemini 4 Neon", deep: true };
const custom = { id: "claude:custom-build-2026-12", name: "Claude Sonnet custom build for translations and automated publishing" };
const project = { slug: "site", name: "The website and documentation for the international launch", status: "active", created: ts(-900), last_activity: ts(5), stale: false, count: 0, refs: [], items: [] };
const failed = { ...status.recent[0], state: "failed", cli: "claude", summary: "Missing a format" };
const worker = { ...status.hosts[0], clis: ["claude", "codex"] };
const scheduler = { ...worker, host: "scheduler", worker_disabled: true, clis: ["agy"] };
const features = { online: true, seen: ts(60), asks: true, models: true };
const storage = { ...STORAGE, "hub.model": codex.id };
type Post = { text: string; channel?: string; run_model?: string; run_effort?: string; model?: string; effort?: string };
type App = Awaited<ReturnType<typeof open>>;
const network = (posts: Post[], patch = {}, retries: unknown[] = []) => ({
  ...hub(posts), [`GET ${URL}/api/feed`]: { body: { events: [] } },
  [`GET ${URL}/api/status`]: { body: {
    ...status, decisions: [], hosts: [worker, scheduler], hub: features,
    chat: [{ id: "claude:haiku", name: "Haiku 5.5" }, codex],
    taskModels: [claude, codex, agy, custom], taskOrders: { general: ["codex", "claude", "agy"], site: ["claude"] }, ...patch,
  } },
  [`GET ${URL}/api/channels`]: { body: { channels: [project] } },
  [`GET ${URL}/api/tasks/get?*`]: { body: failed },
  [`POST ${URL}/api/tasks/retry`]: (r: { body?: string | null }) => { retries.push(JSON.parse(r.body!)); return { body: { ok: true } }; },
  [`GET ${URL}/api/settings`]: { body: { current: { commands: [{ name: "Report", text: "Write a report" }] }, effective: { routines: [], clis: ["claude"] }, options: { clis: [], autonomy: [] } } },
});
async function ask(app: App) {
  await app.waitUntil(() => app.shows("id:sidebar") || app.shows("id:tab-noob"));
  if (app.shows("id:sidebar")) await app.keyboard.press("mod+n");
  else await app.press("label:Hand over a job");
  await app.waitFor("id:ask >> id:composer");
}
async function pick(app: App, where: string, choice: { id: string }) {
  await app.press(`id:${where}-model`);
  await app.press(`id:${where}-model-${choice.id}`);
  await app.waitUntil(() => !app.shows(`id:${where}-model-panel`));
}

describe("execution models", () => {
  const choices = { taskModels: [claude, { ...codex, efforts: ["low", "medium", "high", "persistent"], defaultEffort: "medium" }],
    hub: { ...features, effort: true } };
  test("a one-job effort survives undo, applies to only that job, and is independent of chat", async () => {
    const posts: Post[] = [];
    const app = await open("./App.tsx", { ...phone, storage, clock: {}, network: network(posts, choices) });
    await ask(app);
    await pick(app, "ask", codex);
    await app.press("id:ask-model");
    await app.press("id:ask-model-effort");
    await app.press("id:ask-model-effort-persistent");
    await app.type("id:ask >> id:composer", "Investigate the intermittent tests.");
    await app.press("id:ask >> id:send");
    await app.press("id:ask-undo");
    expect(app.accessibility("id:ask-model")?.name).toContain("Persistent");
    await app.press("id:ask >> id:send");
    await app.press("id:ask-again");
    await app.clock!.runFor(6000);
    expect(posts[0]).toMatchObject({ run_model: codex.id, run_effort: "persistent" });
    expect(posts[0].effort).toBeUndefined();
    expect(posts[0].model).toBeUndefined();
    await pick(app, "ask", claude);
    await app.type("id:ask >> id:composer", "Check the logs.");
    await app.press("id:ask >> id:send");
    await app.clock!.runFor(6000);
    expect(posts[1].run_model).toBe(claude.id);
    expect(posts[1].run_effort).toBeUndefined();
  });

  test("a retry sends a separate effort only after confirmation and only with a supporting Worker", async () => {
    for (const modern of [true, false]) {
      const retries: unknown[] = [];
      const mock = { ...choices, recent: [failed], hub: { ...features, effort: modern } };
      const app = await open("./App.tsx", { ...phone, storage, clock: {}, network: network([], mock, retries) });
      await app.press("id:problem-T-0005");
      await app.press("id:retry-other");
      await pick(app, "retry", codex);
      expect(app.shows("id:retry-model-effort")).toBe(modern);
      if (modern) {
        await app.press("id:retry-model-effort");
        await app.press("id:retry-model-effort-high");
      }
      expect(retries).toEqual([]);
      await app.press("id:retry-selected");
      await app.waitUntil(() => retries.length === 1);
      expect(retries).toEqual([{ id: failed.id, cli: "codex", model: "gpt-6.3-astra", ...(modern ? { effort: "high" } : {}) }]);
      app.dispose();
    }
  });

  test("a retry lists its automation or project's order before other explicit alternatives", () => {
    const hosts = [{ host: "worker", caps: ["cli:claude", "cli:codex", "cli:agy"] }];
    const fleet = { ...status, hosts, taskOrders: { general: ["agy", "claude"], site: ["codex"], audit: ["claude", "agy"] } };
    const task = { ...failed, channels: ["unknown", "site"] };
    expect(jobRunners(fleet, "site")).toEqual(["codex"]);
    expect(jobRunners(fleet, undefined, task)).toEqual(["codex", "agy", "claude"]);
    expect(jobRunners(fleet, undefined, { ...task, source: "approved:routine:audit" })).toEqual(["claude", "agy", "codex"]);
    expect(jobRunners(fleet, undefined, { ...task, required_host: "lost" })).toEqual([]);
  });

  test("handover follows the project's runners and Undo preserves its choice, independent of the chat model", async () => {
    const posts: Post[] = [];
    const app = await open("./App.tsx", { ...phone, storage, clock: {}, network: network(posts) });
    await ask(app);
    await pick(app, "ask", codex);
    await app.press("id:ask-project");
    await app.press("id:ask-project-site");
    await app.waitFor("id:ask-model >> text:Auto");
    await app.press("id:ask-model");
    expect(app.shows(`id:ask-model-${codex.id}`)).toBe(false);
    await app.press(`id:ask-model-${claude.id}`);
    await app.type("id:ask >> id:composer", "Review the website");
    await app.press("id:ask >> id:send");
    await app.press("id:ask-undo");
    await app.waitFor(`id:ask-model >> text:${claude.name}`);
    await app.clock!.runFor(6000);
    expect(posts).toEqual([]);
    await app.press("id:ask >> id:send");
    await app.press("id:ask-again");
    await app.waitFor("id:ask-model >> text:Auto");
    await app.clock!.runFor(6000);
    expect(posts.length).toBe(1);
    expect(posts[0]).toMatchObject({ text: "Review the website", channel: "site", run_model: claude.id });
    expect(posts[0].model).toBeUndefined();
    await app.press("id:ask-close");
    await go(app, "chat");
    await app.type("id:composer", "What changed?");
    await app.press("id:send");
    await app.waitUntil(() => posts.length === 2);
    expect(posts[1].model).toBe(codex.id);
    expect(posts[1].run_model).toBeUndefined();
  });

  test("a narrow phone keeps both long names operable and restores the model when Undo reopens the handover", async () => {
    const app = await open("./App.tsx", { ...phone, storage, clock: {}, network: network([]) });
    await ask(app);
    await app.setViewport(320, 650);
    await app.press("id:ask-project");
    await app.press("id:ask-project-site");
    await pick(app, "ask", custom);
    const left = app.layout("id:ask-project")!, right = app.layout("id:ask-model")!;
    expect(left.width).toBeGreaterThanOrEqual(44);
    expect(left.x + left.width).toBeLessThanOrEqual(right.x);
    expect(right.width).toBeGreaterThanOrEqual(44);
    expect(right.x + right.width).toBeLessThanOrEqual(320);
    expect(app.accessibility("id:ask-model")?.name).toBe(`Model: ${custom.name}`);
    await app.type("id:ask >> id:composer", "Update the guide");
    await app.press("id:ask >> id:send");
    await app.press("id:ask-close");
    await app.press("id:sent-note >> text:Undo");
    await app.waitFor("id:ask-model");
    expect(app.value("id:ask >> id:composer")).toBe("Update the guide");
    expect(app.accessibility("id:ask-model")?.name).toBe(`Model: ${custom.name}`);
  });

  test("long handover labels leave the desktop command and send buttons on one line", async () => {
    const app = await open("./App.tsx", { ...wide, storage, clock: {}, network: network([]) });
    await ask(app);
    await app.press("id:ask-project");
    await app.press("id:ask-project-site");
    await pick(app, "ask", custom);
    const right = app.layout("id:ask-model")!, send = app.layout("id:ask >> id:send")!;
    expect(right.x + right.width).toBeLessThanOrEqual(send.x);
    expect(send.height).toBeLessThanOrEqual(36);
    expect(app.layout("id:ask >> id:slash")!.height).toBeLessThanOrEqual(32);
  });

  for (const effort of [undefined, "high"] as const) test(`Today opens the main conversation and sends once with Opus and ${effort ?? "default"} effort`, async () => {
    const posts: Post[] = [];
    const opus = { id: "claude:claude-opus-5-6", name: "Opus 5.6", deep: true, efforts: ["low", "high"] };
    const chat = [{ id: "claude:claude-haiku-5-5", name: "Haiku 5.5" }, opus, codex];
    const app = await open("./App.tsx", { ...wide, storage: STORAGE, clock: {}, network: network(posts, { chat, hub: { ...features, effort: true } }) });
    await app.waitFor("id:today-summary");
    await app.press("id:today-model");
    expect(app.shows(`id:today-model-${claude.id}`)).toBe(false); // only offered for jobs
    await app.press(`id:today-model-${opus.id}`);
    if (effort) {
      await app.press("id:today-model");
      await app.press("id:today-model-effort");
      await app.press(`id:today-model-effort-${effort}`);
    }
    await app.type("id:today-composer", "Review the launch");
    await app.press("id:today-send");
    await app.waitFor("id:chat >> text:Review the launch");
    await app.waitUntil(() => posts.length === 1);
    expect(posts[0]).toMatchObject({ text: "Review the launch", model: opus.id });
    expect(posts[0].effort).toBe(effort);
    expect(posts[0].run_model).toBeUndefined();
    expect(posts[0].run_effort).toBeUndefined();
    expect(app.value("id:chat >> id:composer")).toBe("");
    expect(app.accessibility("id:chat-model")?.name).toContain("Opus 5.6");
    expect(app.shows("id:recall-send")).toBe(false);
    await pick(app, "chat", codex);
    await app.type("id:composer", "Review notes");
    await go(app, "today");
    expect(app.value("id:today-composer")).toBe("Review notes");
    expect(app.accessibility("id:today-model")?.name).toContain("Astra");
    await app.press("id:today-slash");
    await app.press("id:command-saved:0");
    await app.waitFor("id:chat >> text:Write a report");
    await app.clock!.runFor(6000);
    expect(posts.length).toBe(2);
    expect(posts[1]).toMatchObject({ text: "Write a report", model: codex.id });
    expect(posts[1].run_model).toBeUndefined();
    expect(posts[1].effort).toBeUndefined();
    expect(app.value("id:composer")).toBe("Review notes");
  });

  test("a task and Today have independent drafts, and the focused field owns the send shortcut", async () => {
    const posts: Post[] = [];
    const app = await open("./App.tsx", { ...wide, storage, clock: {}, network: network(posts) });
    await app.waitFor("id:today-summary");
    await app.type("id:today-composer", "Check the release");
    await app.press("id:running-T-0007");
    await app.waitFor("id:task-page >> id:composer");
    await app.type("id:task-page >> id:composer", "Private to this task");
    expect(app.value("id:today-composer")).toBe("Check the release");
    await app.type("id:today-composer", " notes");
    await app.keyboard.press("mod+enter");
    await app.waitFor("id:chat");
    await app.waitUntil(() => posts.length === 1);
    expect(posts[0]).toMatchObject({ text: "Check the release notes", model: codex.id });
    await go(app, "today");
    await app.waitFor("id:task-page");
    expect(app.value("id:today-composer")).toBe("");
    expect(app.value("id:task-page >> id:composer")).toBe("Private to this task");
    await app.clock!.runFor(6000);
    expect(posts.length).toBe(1);
  });

  test("retry needs confirmation and posts both the chosen runner and its native model, once", async () => {
    const retries: unknown[] = [];
    const app = await open("./App.tsx", { ...phone, storage, clock: {}, network: network([], { recent: [failed] }, retries) });
    await app.press("id:problem-T-0005");
    await app.press("id:retry-other");
    await app.setViewport(320, 650);
    await pick(app, "retry", custom);
    expect(app.layout("id:retry-selected")!.height).toBeLessThanOrEqual(48);
    await app.press("id:retry-model");
    expect(app.shows(`id:retry-model-${agy.id}`)).toBe(false);
    expect(app.layout(`id:retry-model-${codex.id}`)!.y).toBeLessThan(app.layout(`id:retry-model-${claude.id}`)!.y);
    await app.press(`id:retry-model-${codex.id}`);
    await app.waitFor(`id:retry-model >> text:${codex.name}`);
    expect(retries).toEqual([]);
    await app.press("id:retry-selected");
    await app.waitUntil(() => retries.length > 0);
    expect(retries).toEqual([{ id: failed.id, cli: "codex", model: "gpt-6.3-astra" }]);
  });

  test("a retry uses the task's host pin even when its previous worker offers more models", async () => {
    const hosts = [
      { host: "studio", caps: ["os:macos", "cli:claude"] },
      { host: "previous", caps: ["os:macos", "cli:codex"] },
    ];
    const task = { ...failed, host: "previous", required_host: "studio", requires: "os:macos" };
    const app = await open("./App.tsx", { ...phone, storage, network: {
      ...network([], { recent: [failed], hosts }),
      [`GET ${URL}/api/tasks/get?*`]: { body: task },
    } });
    await app.press("id:problem-T-0005");
    await app.waitFor("id:retry-other");
    await app.press("id:retry-other");
    await app.waitFor("id:retry-model");
    expect(app.shows("id:retry-codex")).toBe(false);
    await app.press("id:retry-model");
    expect(app.shows(`id:retry-model-${claude.id}`)).toBe(true);
    expect(app.shows(`id:retry-model-${codex.id}`)).toBe(false);
  });

  test("a retry without a host pin needs every required capability together on one machine", async () => {
    const hosts = [
      { host: "previous", caps: ["os:macos", "cli:claude"] },
      { host: "other", caps: ["os:linux", "ios", "cli:codex"] },
      { host: "studio", caps: ["os:macos", "xcode", "cli:agy"] },
    ];
    const task = { ...failed, host: "previous", requires: "os:macos, ios|xcode" };
    const retries: unknown[] = [];
    const app = await open("./App.tsx", { ...phone, storage, network: network([], { recent: [task], hosts }, retries) });
    await app.press("id:problem-T-0005");
    await app.press("id:retry-other");
    await app.waitFor("id:retry-agy");
    expect(app.shows("id:retry-codex")).toBe(false);
    await app.press("id:retry-model");
    expect(app.shows(`id:retry-model-${claude.id}`)).toBe(false);
    expect(app.shows(`id:retry-model-${codex.id}`)).toBe(false);
    await app.press(`id:retry-model-${agy.id}`);
    await app.press("id:retry-selected");
    await app.waitUntil(() => retries.length === 1);
    expect(retries).toEqual([{ id: failed.id, cli: "agy", model: "gemini-4-neon-high" }]);
  });

  test("a Worker without support keeps runner-only retry and can still hand jobs over", async () => {
    const posts: Post[] = [], retries: unknown[] = [];
    const app = await open("./App.tsx", { ...phone, storage, clock: {}, network: network(posts, { recent: [failed], hub: { online: true, asks: true } }, retries) });
    await ask(app);
    expect(app.shows("id:ask-model")).toBe(false);
    await app.type("id:ask >> id:composer", "Check dependencies");
    await app.press("id:ask >> id:send");
    await app.press("id:ask-close");
    await app.clock!.runFor(6000);
    expect(posts[0].run_model).toBeUndefined();
    await app.press("id:problem-T-0005");
    await app.press("id:retry-other");
    expect(app.shows("id:retry-model")).toBe(false);
    await app.press("id:retry-codex");
    await app.waitUntil(() => retries.length > 0);
    expect(retries).toEqual([{ id: failed.id, cli: "codex" }]);
  });

  test("runner-only retry honors CLI capabilities, disabled hosts and explicit empty lists", async () => {
    const launch = (hosts: object[]) => open("./App.tsx", { ...phone, storage, clock: {}, network: network([], { recent: [failed], taskModels: undefined, hosts }) });
    for (const hosts of [[scheduler], [{ ...worker, clis: [] }], [{ ...worker, clis: undefined, caps: ["cli:claude"] }]]) {
      const app = await launch(hosts);
      await app.press("id:problem-T-0005");
      await app.waitFor("id:retry-task");
      expect(app.shows("id:retry-other")).toBe(false);
      app.dispose();
    }
    const app = await launch([{ ...worker, clis: undefined, caps: ["cli:codex"] }, scheduler]);
    await app.press("id:problem-T-0005");
    await app.press("id:retry-other");
    await app.waitFor("id:retry-codex");
    expect(app.shows("id:retry-agy")).toBe(false);
    expect(app.shows("id:retry-model")).toBe(false);
  });

  test("the Today model list follows chat availability independently of job runners", async () => {
    for (const patch of [{ taskModels: undefined }, { hub: { online: true } }, { hosts: [] }, { hosts: [scheduler] }, { hosts: [{ ...worker, clis: [] }] }, { taskOrders: { general: ["agy"] } }]) {
      const app = await open("./App.tsx", { ...wide, storage, clock: {}, network: network([], patch) });
      await app.waitFor("id:today-summary >> id:today-composer");
      expect(app.shows("id:today-model")).toBe(!patch.hub);
      await ask(app);
      expect(app.shows("id:ask-model")).toBe(false);
      app.dispose();
    }
  });
});
