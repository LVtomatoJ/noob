import { describe, expect, open, test } from "nsh/test";
import { go, hub, status, STORAGE, ts, URL } from "./testing";

const phone = { width: 402, height: 874, platform: "ios" as const };
const wide = { width: 1280, height: 820, platform: "macos" as const };
const usual = { id: "claude:haiku", name: "Haiku 5.5" };
const deep = { id: "codex:gpt-6.3-astra", name: "GPT-6.3 Astra", deep: true };
const quick = { id: "agy:gemini-4-carbon-low", name: "Gemini 4 Carbon Low", fast: true };
const other = { id: "claude:sonnet", name: "Sonnet 5.6", deep: true };
const models = [usual, quick, deep, other];
const running = { ...status.active[0], state: "active", started: ts(40) };
const shop = { slug: "shop", name: "Shop", status: "active", goal: "", count: 0, refs: [], items: [], repos: [], notes: "", created: ts(4), last_activity: ts(52) };
type Post = { text: string; model?: string; channel?: string; mode?: string; reply_to?: string };
const network = (posts: Post[], chat = models, chatQuick = false) => ({
  ...hub(posts),
  [`GET ${URL}/api/status`]: { body: { ...status, active: [running], chat, chatQuick, hub: { online: true, seen: ts(60), asks: true, models: chatQuick } } },
  [`GET ${URL}/api/tasks/get?*`]: { body: running },
  [`GET ${URL}/api/channels`]: { body: { channels: [shop] } },
  [`GET ${URL}/api/channels/feed?*`]: { body: { events: [] } },
});

describe("model picker", () => {
  test("a star is local and never switches models, and a provider and search only show available choices", async () => {
    const app = await open("./App.tsx", { ...phone, storage: { ...STORAGE, "hub.lang": "zh" }, network: network([]) });
    await go(app, "chat");
    await app.press("id:chat-model");
    await app.press("id:chat-model-filter-favorites");
    await app.waitFor("点模型旁的星标，就能收藏到这里。");
    await app.press("id:chat-model-show-all");
    await app.press("id:chat-model-filter-codex");
    expect(app.shows(`id:chat-model-${quick.id}`)).toBe(false);
    const star = `id:chat-model-${deep.id}-star`;
    expect(app.layout(star)!.width).toBeGreaterThanOrEqual(44);
    await app.press(star);
    await app.waitUntil(() => app.storage()["hub.modelStars"] === JSON.stringify([deep.id]));
    await app.press("id:chat-model-filter-favorites");
    expect(app.shows(`id:chat-model-${deep.id}`)).toBe(true);
    expect(app.shows(`id:chat-model-${usual.id}`)).toBe(false);
    await app.press("id:chat-model-panel-close");
    await app.waitFor(`id:chat-model >> text:${usual.name}`);
    const storage = app.storage();
    app.dispose();
    const posts: Post[] = [], again = await open("./App.tsx", { ...phone, storage, network: network(posts) });
    await go(again, "chat");
    await again.press("id:chat-model");
    await again.press("id:chat-model-filter-favorites");
    await again.press(star);
    await again.waitFor("id:chat-model-show-all");
    await again.setKeyboardHeight(322);
    await again.type("id:chat-model-search", "GOOGLE carbon");
    await again.waitFor(`id:chat-model-${quick.id}`);
    const input = again.layout("id:chat-model-search")!;
    expect(input.y + input.height).toBeLessThanOrEqual(phone.height - 322);
    await again.press(`id:chat-model-${quick.id}`);
    await again.waitFor("id:chat-model >> text:Carbon Low");
    expect(again.storage()["hub.model"]).toBe(quick.id);
    await again.type("id:composer", "How are we doing?");
    await again.press("id:send");
    await again.waitUntil(() => posts.length === 1);
    expect(posts[0].model).toBe(quick.id);
  });

  test("favorites open on the current model, sort independently on a narrow phone and persist across sessions", async () => {
    const original = [quick.id, "codex:other-account", deep.id, usual.id];
    const storage = { ...STORAGE, "hub.model": deep.id, "hub.modelStars": JSON.stringify(original) };
    const app = await open("./App.tsx", { ...phone, storage, network: network([]) });
    await go(app, "chat");
    await app.setViewport(320, 600);
    await app.press("id:chat-model");
    await app.waitFor("id:chat-model-edit");
    const quickRow = `id:chat-model-${quick.id}`, deepRow = `id:chat-model-${deep.id}`;
    expect(app.accessibility("id:chat-model-filter-favorites")?.selected).toBe(true);
    expect(app.shows(`id:chat-model-${other.id}`)).toBe(false);
    expect(app.layout(quickRow)!.y).toBeLessThan(app.layout(deepRow)!.y);
    await app.press("id:chat-model-edit");
    expect(app.accessibility(`${quickRow}-up`)?.disabled).toBe(true);
    expect(app.accessibility(`${deepRow}-up`)?.name).toBe(`Move ${deep.name} up`);
    const up = app.layout(`${deepRow}-up`)!, down = app.layout(`${deepRow}-down`)!;
    expect(up.width).toBeGreaterThanOrEqual(44);
    expect(up.x + up.width).toBeLessThanOrEqual(down.x);
    expect(down.x + down.width).toBeLessThanOrEqual(320);
    await app.press(`${deepRow}-up`);
    await app.waitUntil(() => app.layout(deepRow)!.y < app.layout(quickRow)!.y);
    expect(app.accessibility(`${deepRow}-up`)?.disabled).toBe(true);
    await app.press(`${deepRow}-down`);
    await app.press(`${deepRow}-up`);
    await app.press("id:chat-model-edit");
    await app.waitFor(`${deepRow}-star`);
    expect(app.accessibility(deepRow)?.selected).toBe(true);
    await app.waitUntil(() => app.storage()["hub.modelStars"] === JSON.stringify([deep.id, original[1], quick.id, usual.id]));
    expect(app.storage()["hub.model"]).toBe(deep.id);
    const saved = app.storage();
    app.dispose();
    const again = await open("./App.tsx", { ...wide, storage: saved, network: network([]) });
    await go(again, "chat");
    await again.press("id:chat-model");
    await again.waitFor("id:chat-model-edit");
    expect(again.layout(deepRow)!.y).toBeLessThan(again.layout(quickRow)!.y);
    await again.press("id:chat-model-filter-all");
    expect(again.layout(deepRow)!.y).toBeGreaterThan(again.layout(quickRow)!.y);
    expect(again.accessibility(`id:chat-model-${usual.id}`)?.name).toMatch(/Default/);
    await again.press("id:chat-model-filter-favorites");
    await again.press("id:chat-model-edit");
    await again.type("id:chat-model-search", "sonnet");
    await again.waitFor(`id:chat-model-${other.id}`);
    expect(again.shows("id:chat-model-edit")).toBe(false);
    await again.submit("id:chat-model-search");
    await again.waitFor(`id:chat-model >> text:${other.name}`);
    await again.press("id:chat-model");
    expect(again.accessibility("id:chat-model-filter-all")?.selected).toBe(true);
  });

  test("a pinned speed preference leaves room for the list and gives way to search, the phone keyboard and sorting", async () => {
    const storage = { ...STORAGE, "hub.model": deep.id, "hub.modelStars": JSON.stringify([deep.id, quick.id]) };
    const app = await open("./App.tsx", { ...phone, storage, network: network([], models, true) });
    await go(app, "chat");
    await app.setViewport(320, 600);
    await app.press("id:chat-model");
    await app.waitFor("id:chat-quick");
    const option = app.layout("id:chat-quick")!, model = app.layout(`id:chat-model-${deep.id}`)!;
    expect(model.y + model.height).toBeLessThanOrEqual(option.y);
    expect(option.y + option.height).toBeLessThanOrEqual(app.layout("id:chat-model-search")!.y);
    expect(option.x + option.width).toBeLessThanOrEqual(320);
    await app.press("id:chat-quick");
    expect(app.accessibility(`id:chat-model-${deep.id}`)?.name).toMatch(/Quick reply/);
    await app.press("id:chat-model-edit");
    expect(app.shows("id:chat-quick")).toBe(false);
    await app.press("id:chat-model-edit");
    await app.waitFor("id:chat-quick");
    await app.setKeyboardHeight(280);
    await app.waitUntil(() => !app.shows("id:chat-quick"));
    await app.type("id:chat-model-search", "sonnet");
    await app.setKeyboardHeight(0);
    expect(app.shows("id:chat-quick")).toBe(false);
    await app.waitFor(`id:chat-model-${other.id}`);
    await app.press("id:chat-model-filter-all");
    await app.waitFor("id:chat-quick");
    expect(app.accessibility(`id:chat-model-${other.id}`)?.name).toMatch(/Quick reply/);
  });

  test("search supports arrows, Return, Escape and a single runner with stale favorites", async () => {
    const storage = { ...STORAGE, "hub.modelStars": JSON.stringify([deep.id]) };
    const app = await open("./App.tsx", { ...wide, colorScheme: "dark", storage, network: network([], [usual, other]) });
    await go(app, "chat");
    await app.press("id:chat-model");
    expect(app.shows("id:chat-model-filter-codex")).toBe(false);
    await app.type("id:chat-model-search", "claude");
    await app.keyboard.press("down");
    await app.submit("id:chat-model-search");
    await app.waitFor(`id:chat-model >> text:${other.name}`);
    await app.press("id:chat-model");
    await app.type("id:chat-model-search", "gpt");
    await app.waitFor("No matching models");
    await app.submit("id:chat-model-search");
    expect(app.shows("id:chat-model-panel")).toBe(true);
    await app.keyboard.press("escape");
    await app.waitUntil(() => !app.shows("id:chat-model-panel"));
    expect(app.storage()["hub.model"]).toBe(other.id);
  });

  test("each model and its star have separate touch targets, names and selected states with larger text", async () => {
    const app = await open("./App.tsx", { width: 412, height: 960, platform: "android", fontScale: 1.3, reducedMotion: true, storage: STORAGE, network: network([]) });
    await go(app, "chat");
    await app.press("id:chat-model");
    const row = `id:chat-model-${usual.id}`, star = `${row}-star`;
    expect(app.accessibility(row)?.name).toMatch(/Claude Haiku 5.5, Default, Quick reply/);
    expect(app.accessibility(row)?.selected).toBe(true);
    expect(app.layout(star)!.height).toBeGreaterThanOrEqual(48);
    expect(app.accessibility(star)?.name).toBe(`Favorite ${usual.name}`);
    await app.press(star);
    await app.waitUntil(() => app.accessibility(star)?.selected === true);
    expect(app.accessibility(star)?.name).toBe(`Remove ${usual.name} from favorites`);
    await app.press(row);
    await app.waitUntil(() => !app.shows("id:chat-model-panel"));
  });

  test("opening on a narrow phone reveals a saved choice below the fold without reordering the list", async () => {
    const more = Array.from({ length: 14 }, (_, i) => ({ id: `codex:local-${i}`, name: `A custom model for the mobile app ${i}`, fast: true }));
    const storage = { ...STORAGE, "hub.model": quick.id, "hub.modelStars": "{", "hub.modelPicks": "bad data" };
    const app = await open("./App.tsx", { ...phone, storage, network: network([], [usual, ...more, quick]) });
    await go(app, "chat");
    await app.setViewport(320, 600);
    await app.press("id:chat-model");
    const checked = app.layout(`id:chat-model-${quick.id}`)!;
    expect(checked.y).toBeGreaterThan(0);
    expect(checked.y + checked.height).toBeLessThanOrEqual(app.layout("id:chat-model-search")!.y);
    expect(app.layout(`id:chat-model-${usual.id}`)!.y).toBeLessThan(0);
    await app.press("id:chat-model-filter-all");
    await app.waitUntil(() => app.layout(`id:chat-model-${usual.id}`)!.y > 0);
    expect(app.layout(`id:chat-model-${quick.id}`)!.y).toBeGreaterThan(600);
  });

  test("a project can pin the first model over a deep main chat, then return to following it", async () => {
    const elsewhere = { url: "http://another.test", box: "project:shop", id: quick.id };
    const posts: Post[] = [], storage = { ...STORAGE, "hub.model": deep.id, "hub.modelPicks": JSON.stringify([elsewhere]), "hub.modelStars": JSON.stringify([usual.id]) };
    const app = await open("./App.tsx", { ...phone, storage, network: network(posts) });
    await go(app, "projects");
    await app.press("id:project-shop");
    await app.waitFor(`id:chat-model >> text:${deep.name}`);
    await app.press("id:chat-model");
    await app.press(`id:chat-model-${usual.id}`);
    await app.waitFor(`id:chat-model >> text:${usual.name}`);
    expect(app.storage()["hub.model"]).toBe(deep.id);
    await app.type("id:composer", "How is the shop?");
    await app.press("id:send");
    await app.waitUntil(() => posts.length === 1);
    expect(posts[0].channel).toBe("shop");
    expect(posts[0].model).toBeUndefined();
    const snapshot = app.storage();
    app.dispose();
    const again = await open("./App.tsx", { ...phone, storage: snapshot, network: network(posts) });
    await go(again, "projects");
    await again.press("id:project-shop");
    await again.waitFor(`id:chat-model >> text:${usual.name}`);
    await again.press("id:chat-model");
    expect(again.accessibility("id:chat-model-filter-favorites")?.selected).toBe(true);
    await again.press("id:chat-model-reset");
    await again.waitFor(`id:chat-model >> text:${deep.name}`);
    expect(JSON.parse(again.storage()["hub.modelPicks"])).toEqual([elsewhere]);
    await again.type("id:composer", "What changed?");
    await again.press("id:send");
    await again.waitUntil(() => posts.length === 2);
    expect(posts[1]).toMatchObject({ channel: "shop", model: deep.id });
  });

  test("a task can use a fast alternate without changing main chat and a lost pick falls back to it", async () => {
    const posts: Post[] = [], storage = { ...STORAGE, "hub.model": deep.id };
    const app = await open("./App.tsx", { ...wide, storage, network: network(posts) });
    await app.press("id:running-T-0007");
    await app.press("id:task-page >> id:chat-model");
    await app.press(`id:chat-model-${quick.id}`);
    await app.type("id:task-page >> id:composer", "What do we need?");
    await app.press("id:task-page >> id:send");
    await app.waitUntil(() => posts.length === 1);
    expect(posts[0]).toMatchObject({ reply_to: running.id, mode: "ask", model: quick.id });
    expect(app.storage()["hub.model"]).toBe(deep.id);
    const snapshot = app.storage();
    app.dispose();
    const again = await open("./App.tsx", { ...wide, storage: snapshot, network: network(posts, [usual, deep]) });
    await again.press("id:running-T-0007");
    await again.waitFor(`id:task-page >> id:chat-model >> text:${deep.name}`);
    await again.type("id:task-page >> id:composer", "What do we need now?");
    await again.press("id:task-page >> id:send");
    await again.waitUntil(() => posts.length === 2);
    expect(posts[1]).toMatchObject({ reply_to: running.id, mode: "ask", model: deep.id });
  });
});
