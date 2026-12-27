import { expect, test } from "bun:test";
import { FallbackModel, type Model } from "../src/brain";
import { ChatSessions } from "../src/chat-sessions";

const fake = (name: string, failAt: number, log: string[]): Model => ({
  async open() {
    let n = 0;
    return {
      send: async (t: string) => { log.push(`${name}:${t}`); if (++n === failAt) throw new Error("model timeout"); return `${name}:${t}`; },
      close: () => {},
    };
  },
});

test("a replacement gets the actual completed conversation in one call, then continues normally", async () => {
  const log: string[] = [];
  const fell: number[] = [];
  const stages: string[] = [];
  const conv = await new FallbackModel([fake("haiku", 2, log), fake("sonnet", 0, log)], (i) => fell.push(i)).open("sys", (stage) => stages.push(stage));
  expect(await conv.send("a")).toBe("haiku:a");
  const retry = await conv.send("Tool results: b");
  expect(retry).toStartWith("sonnet:");
  expect(retry).toContain('"input":"a"');
  expect(retry).toContain('"assistant":"haiku:a"');
  expect(retry).toEndWith("Tool results: b");
  expect(await conv.send("c")).toBe("sonnet:c");
  expect(log).toEqual(["haiku:a", "haiku:Tool results: b", retry, "sonnet:c"]);
  expect(fell).toEqual([0]);
  expect(stages).toEqual(["fallback"]);
  conv.close();
  await expect(conv.send("d")).rejects.toThrow("closed");
  expect(log).toHaveLength(4);
});

test("when every model fails the error reaches the caller", async () => {
  const conv = await new FallbackModel([fake("a", 1, []), fake("b", 1, [])]).open("sys");
  await expect(conv.send("x")).rejects.toThrow("model timeout");
});

test("a backup after a resumed lookup gets full context and the completed read exactly once", async () => {
  const pool = new ChatSessions(), received: string[] = [], backup: string[] = [];
  const first: Model = { open: async (_, __, turn) => turn!.open("login", async () => ({
    send: async (text) => {
      received.push(text);
      if (text === "records") throw new Error("quota");
      return text === "delta" ? "read tasks" : "ok";
    },
    close() {},
  })) };
  const models = new FallbackModel([first, fake("backup", 0, backup)]);
  const ask = async (read: boolean) => {
    const turn = pool.turn("main", "ask");
    turn.context([], [], () => undefined, () => "delta");
    const chat = await models.open("system", undefined, turn);
    try {
      await chat.send("full context");
      if (read) await chat.send("records");
    } finally { turn.finish(true); chat.close(); }
  };
  try {
    await ask(false);
    await ask(true);
    await ask(false);
    expect(received).toEqual(["full context", "delta", "records", "full context"]);
    expect(backup).toHaveLength(1);
    expect(backup[0]).toContain('"input":"full context","assistant":"read tasks"');
    expect(backup[0]).toEndWith("records");
  } finally { pool.clear(); }
});

test("a conversation closed while a model thinks opens no other one: its process would never end", async () => {
  const opened: string[] = [], closed: string[] = [];
  const slow = (id: string): Model => ({ open: async () => { opened.push(id); let end = (_: Error) => {}; return { send: () => new Promise<string>((_, no) => { end = no; }), close: () => { closed.push(id); end(new Error("model process ended")); } }; } });
  const conv = await new FallbackModel([slow("haiku"), slow("sonnet")]).open("sys");
  const answer = conv.send("hi").catch((e: Error) => e.message);
  await Bun.sleep(1);
  conv.close();
  expect(await answer).toBe("model process ended");
  expect(opened).toEqual(["haiku"]);
  expect(closed).toContain("haiku");
});
