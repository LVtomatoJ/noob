// What is saved in the UI, resolved by the primary and accepted by a mixed-version cloud hub.
import { expect, test } from "bun:test";
import { modelCatalog, modelPatchProblem, modelsShown, orderPatch, runnerOrders } from "../app/models";
import { judgeOrder, modelSettings, resolveRouterChain } from "../src/model-routing";
import { localHub } from "./hub-local";
import type { Cfg } from "../src/core";

const chat = ["codex:gpt-6.3-astra", "claude:claude-haiku-5-5", "agy:custom-1"];
const review = ["agy:custom-judge", "codex", "claude:claude-opus-5-6"];

test("new and old UIs cover all nonempty runner orders without duplicating a runner", () => {
  const choices = runnerOrders();
  expect(new Set(choices.map((c) => c.join(","))).size).toBe(15);
  expect(choices.every((c) => c.length && new Set(c).size === c.length)).toBe(true);
  expect(choices).toContainEqual(["codex", "agy", "claude"]);
});

test("chat, job execution and reviews keep independent orders, including locally unavailable models", () => {
  const cfg = { ...orderPatch("judge", review), ...orderPatch("router", chat),
    clis: { areas: { general: ["agy", "claude"] }, models: { docs: { codex: "site" } } } } as Cfg;
  expect(judgeOrder(cfg)).toEqual(review);
  expect(resolveRouterChain(cfg, (cli) => cli === "claude")).toEqual([{ cli: "claude", model: "claude-haiku-5-5" }]);
  const view = modelSettings(cfg);
  expect(view.router).toEqual(chat);
  expect(view.judge).toEqual(review);
  expect(modelCatalog(view).map((c) => c.id)).toContain("codex:site");
  const projected = modelsShown(view, { ...orderPatch("router", chat.slice().reverse()), clis: { models: { docs: { codex: null } } } });
  expect(projected.judge).toEqual(view.judge);
  expect(projected.router).toEqual(chat.slice().reverse());
  expect(projected.areas.docs).toEqual({ codex: null });
  expect(view.areas.docs).toEqual({ codex: "site" });
  expect(modelsShown(view, orderPatch("judge", ["codex", "agy"])).judge).toEqual(["codex", "agy"]);
});

test("cloud accepts owner changes and rejects malformed new settings before they reach the inbox", async () => {
  const { owner, machine } = await localHub();
  const settings = { ...orderPatch("router", chat), ...orderPatch("judge", review),
    clis: { areas: { docs: ["codex", "agy"] }, models: { docs: { agy: "custom-1" } } } };
  const put = (body: unknown) => owner("/api/settings", { method: "PUT", body });
  expect((await machine("/api/settings", { method: "PUT", body: settings })).status).toBe(403);
  for (const invalid of [{ clis: [] }, { router: "codex" }, { judge: false }, { router: { cli: "other" } }, { router: { model: "-flag" } }, { judge: { fallback: ["invalid:foo"] } },
    { clis: { models: { docs: { codex: "two words" } } } }, { clis: { areas: { docs: ["agy", "agy"] } } },
    { clis: { areas: { docs: [] } } }, { clis: { models: { docs: { other: "any" } } } }]) {
    expect(modelPatchProblem(invalid)).toBeDefined();
    expect((await put(invalid)).status).toBe(400);
  }
  expect((await put(settings)).json.current).toEqual(settings);
  expect((await machine("/api/host/inbox")).json.items.map((i: any) => i.patch)).toEqual([settings]);
  expect(modelPatchProblem({ router: { fallback: ["sonnet", "codex", { cli: "agy", model: "new-id" }] } })).toBeUndefined();
});

test("a job's model is independent of a chat pick, absent from ask-only turns, and preserved by the Worker", async () => {
  const { owner, machine } = await localHub();
  const draft = { text: "make it", model: chat[0], run_model: "agy:custom-1" };
  const send = async (more: object) => (await owner("/api/messages", { body: { ...draft, ...more } })).json;
  const job = await send({ mode: "do" });
  expect(job).toMatchObject({ mode: "do", ...draft });
  expect(await send({ mode: "ask" })).not.toHaveProperty("run_model");
  expect(await send({ run_model: "agy:--bad" })).not.toHaveProperty("run_model");
  expect((await machine("/api/host/inbox")).json.items[0].event.run_model).toBe("agy:custom-1");
});

test("the cloud relays only whitelisted stage fields from host sockets, with no event, SQL storage or echo", async () => {
  const { hub, owner } = await localHub();
  const frames: any[] = [], other: any[] = [];
  const host = { send: (d: string) => other.push(d) }, chat = { send: (d: string) => frames.push(JSON.parse(d)) };
  const legacy = { send: (d: string) => other.push(d) };
  hub.ctx.getWebSockets = (tag: string) => tag === "host" ? [host] : tag === "chat" ? [chat] : [chat, legacy];
  const original = (await owner("/api/feed")).json;
  const stage = { id: "e-1", stage: "tools", round: 2, lookup: "tasks", count: 3 };
  const data = JSON.stringify({ $chat: { ...stage, text: "private", args: { repo: "secret" } } });
  hub.webSocketMessage(chat, data);
  hub.webSocketMessage(host, "no json");
  hub.webSocketMessage(host, JSON.stringify({ $chat: { ...stage, stage: "draft" } }));
  hub.webSocketMessage(host, JSON.stringify({ $chat: { ...stage, id: "bad id" } }));
  hub.webSocketMessage(host, data + " ".repeat(256));
  expect(frames).toHaveLength(0);
  hub.webSocketMessage(host, data);
  expect(frames).toEqual([{ $chat: stage }]);
  const clean = { id: stage.id, stage: stage.stage, round: stage.round };
  for (const extra of [{ lookup: "private", count: 2 }, { lookup: { name: "tasks" }, count: 3 }, { count: 1 }]) {
    hub.webSocketMessage(host, JSON.stringify({ $chat: { ...clean, ...extra } }));
    expect(frames.at(-1)).toEqual({ $chat: clean });
  }
  hub.webSocketMessage(host, JSON.stringify({ $chat: { ...stage, stage: "model", count: 9.99 } }));
  expect(frames.at(-1)).toEqual({ $chat: { ...clean, stage: "model", lookup: "tasks" } });
  hub.webSocketMessage(host, JSON.stringify({ $chat: { ...stage, stage: "queued" } }));
  expect(frames.at(-1)).toEqual({ $chat: { ...clean, stage: "queued" } });
  expect(other).toHaveLength(0);
  expect((await owner("/api/feed")).json).toEqual(original);
  expect(hub.today().routes.ws.slice(1)).toEqual([0, 0]);
});

test("an account reports its own startup model and the primary preserves remote and old reports", async () => {
  const { P } = await import("../src/core");
  const { accountModel } = await import("../src/model-routing");
  const { status } = await import("../src/server");
  const { mkdirSync, writeFileSync, rmSync } = await import("node:fs");
  const folder = P("logs", "named-codex-test"), path = P("fleet", "hosts", "remote-model.json");
  try {
    mkdirSync(folder, { recursive: true });
    mkdirSync(P("fleet", "hosts"), { recursive: true });
    writeFileSync(P("logs", "named-codex-test", "config.toml"), 'model = "my-codex-default"\n');
    expect(accountModel({}, "codex", folder)).toBe("my-codex-default");
    expect(accountModel({ clis: { models: { general: { codex: "explicit" } } } }, "codex", folder)).toBe("explicit");
    expect(accountModel({ clis: { codex: { command: ["custom", "-m", "literal"] }, models: { general: { codex: "ignore" } } } }, "codex", folder)).toBe("literal");
    const accounts = [{ cli: "codex", name: "work", auth: "oauth", mode: "auto", state: "ok", model: "my-codex-default" }, { cli: "claude", name: "default", auth: "oauth", mode: "auto", state: "ok" }] as const;
    writeFileSync(path, JSON.stringify({ host: "remote-model", caps: ["cli:codex", "cli:claude"], seen: new Date().toISOString(), busy: 0, accounts }));
    expect(status().hosts.find((h) => h.host === "remote-model")?.accounts).toEqual([...accounts]);
  } finally {
    rmSync(path, { force: true });
    rmSync(folder, { force: true, recursive: true });
  }
});
