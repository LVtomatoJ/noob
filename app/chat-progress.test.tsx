import { describe, expect, open, test } from "nsh/test";
import { createDemoHub } from "./demo";
import { go, hub, status, STORAGE, URL } from "./testing";

const chat = [{ id: "claude:claude-haiku-5-5", name: "Haiku 5.5" }, { id: "codex:gpt-6.3-astra", name: "GPT-6.3 Astra", deep: true }];
const phone = { width: 402, height: 874, platform: "ios" as const };
const network = (posts: any[], modern = true) => ({
  ...hub(posts),
  [`GET ${URL}/api/status`]: { body: { ...status, chat, chatQuick: true, hub: { online: true, asks: true, models: modern } } },
  [`GET ${URL}/api/tasks/get?*`]: { body: { ...status.active[0], state: "active" } },
});

describe("chat progress", () => {
  test("a legacy speed preference has no effect on model selection, main chat or task questions", async () => {
    const posts: any[] = [];
    const app = await open("./App.tsx", { ...phone, storage: { ...STORAGE, "hub.quickChats": JSON.stringify(["", "task:T-0007"].map(box => JSON.stringify([URL, box]))) }, network: network(posts) });
    await go(app, "chat");
    await app.press("id:chat-model");
    const quick = "id:chat-quick", model = "id:chat-model-" + chat[1].id;
    expect(app.accessibility(model)?.name).toMatch(/Web search/);
    expect(app.shows(quick)).toBe(false);
    await app.press(model);
    await app.type("id:composer", "How is it?");
    await app.press("id:send");
    await app.waitUntil(() => posts.length === 1);
    expect(posts[0].model).toBe(chat[1].id);
    expect(posts[0].quick).toBeUndefined();
    const storage = app.storage();
    const next = await open("./App.tsx", { ...phone, storage, network: network(posts) });
    await next.press("id:running-T-0007");
    await next.type("id:task-page >> id:composer", "What happened here?");
    await next.press("id:task-page >> id:send");
    await next.waitUntil(() => posts.length === 2);
    expect(posts[1]).toMatchObject({ mode: "ask", model: chat[1].id });
    expect(posts[1].quick).toBeUndefined();
    await go(next, "chat");
    await next.press("id:chat-model");
    expect(next.shows(quick)).toBe(false);
    expect(next.accessibility(model)?.name).toMatch(/Web search/);
    const old = await open("./App.tsx", { ...phone, storage, network: network(posts, false) });
    await go(old, "chat");
    await old.press("id:chat-model");
    expect(old.shows(quick)).toBe(false);
    await old.press(model);
    await old.type("id:composer", "How are you?");
    await old.press("id:send");
    await old.waitUntil(() => posts.length === 3);
    expect(posts[2].quick).toBeUndefined();
  });

  test("the demo pushes stages, then a single reply and no stage in the feed", async () => {
    const server = createDemoHub({ pace: 0 });
    const frames: any[] = [];
    server.connect((data) => frames.push(JSON.parse(data)));
    const ev = (await server.handle("POST", "/api/messages", { text: "What is happening?", model: chat[1].id, quick: true })).data as any;
    expect(ev.quick).toBeUndefined();
    expect("chatQuick" in server.status()).toBe(false);
    expect(frames.filter((f) => f.$chat?.id === ev.id).map((f) => f.$chat.stage)).toEqual(["model", "tools", "model", "responding"]);
    const list = (await server.handle("GET", "/api/feed")).data as any;
    expect(list.events.filter((e: any) => e.re === ev.id)).toHaveLength(1);
    expect(list.events.some((e: any) => !!e.$chat)).toBe(false);
    const update = (router: unknown) => server.handle("PUT", "/api/settings", { router });
    expect((await update({ cli: "codex", model: "--bad" })).status).toBe(400);
    expect((await update({ cli: "codex", model: "custom-1", fallback: ["agy:my-second"] })).status).toBe(200);
    expect(server.status().chat!.slice(0, 2).map((c) => c.id)).toEqual(["codex:custom-1", "agy:my-second"]);
    const pause = (enabled: boolean) => server.handle("PUT", "/api/settings", { claude_accounts: { "codex.default": { enabled } } });
    await pause(false);
    expect(server.status().chat![0].id).toBe("agy:my-second");
    expect(server.status().chat!.some((c) => c.id.startsWith("codex:"))).toBe(false);
    await pause(true);
    expect(server.status().chat![0].id).toBe("codex:custom-1");
  });

  test("a visible question gets a real stage label and progress disappears on reply", async () => {
    const app = await open("./App.tsx", { ...phone, storage: { ...STORAGE, "hub.url": "http://demo", "hub.token": "demo", "hub.model": chat[1].id } });
    await go(app, "chat");
    await app.type("id:composer", "How are the projects doing?");
    await app.press("id:send");
    await app.waitFor("id:thinking >> text:/Looking up 3 tasks/");
    await app.waitFor("id:thinking >> text:/Reviewing 3 tasks.*Round 2/");
    await app.waitUntil(() => !app.shows("id:thinking"));
    expect(app.shows("text:/I can only make something up/")).toBe(true);
  });
});
