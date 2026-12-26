import { expect, test } from "bun:test";
import { FallbackModel, type Model } from "../src/brain";

const fake = (name: string, failAt: number, log: string[]): Model => ({
  async open() {
    let n = 0;
    return {
      send: async (t: string) => { log.push(`${name}:${t}`); if (++n === failAt) throw new Error("model timeout"); return `${name}:${t}`; },
      close: () => {},
    };
  },
});

test("a failing chat model hands the conversation to the next one, replaying earlier turns", async () => {
  const log: string[] = [];
  const fell: number[] = [];
  const conv = await new FallbackModel([fake("haiku", 2, log), fake("sonnet", 0, log)], (i) => fell.push(i)).open("sys");
  expect(await conv.send("a")).toBe("haiku:a");
  expect(await conv.send("b")).toBe("sonnet:b");
  expect(log).toEqual(["haiku:a", "haiku:b", "sonnet:a", "sonnet:b"]);
  expect(fell).toEqual([0]);
});

test("when every model fails the error reaches the caller", async () => {
  const conv = await new FallbackModel([fake("a", 1, []), fake("b", 1, [])]).open("sys");
  await expect(conv.send("x")).rejects.toThrow("model timeout");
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
