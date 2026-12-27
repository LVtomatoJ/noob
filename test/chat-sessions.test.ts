import { expect, test } from "bun:test";
import { ChatSessions, type ChatConnection } from "../src/chat-sessions";

// A CLI that numbers each process, knows how many prompts it has seen, and can exit during idle.
function client(pool: ChatSessions) {
  const stopped = new Set<number>();
  let next = 0;
  const create = async (): Promise<ChatConnection> => {
    const id = ++next;
    let count = 0;
    return {
      send: async (text) => {
        if (text === "break" && count > 0) throw Object.assign(new Error("pipe closed"), { code: "EPIPE" });
        if (text === "timeout" && count > 0) throw new Error("model timeout");
        return [id, ++count].join("/");
      },
      close: () => { stopped.add(id); },
      alive: () => !stopped.has(id),
    };
  };
  const ask = async (key: string, scope = "read", account = "first", text = "message") => {
    const lease = pool.turn(key, scope);
    const conversation = await lease.open(account, create);
    let done = false;
    try {
      const reply = await conversation.send(text);
      done = true;
      return reply;
    } finally {
      lease.finish(done);
      conversation.close();
    }
  };
  return { ask, create, stopped };
}

test("discard a disconnected idle CLI and retry that prompt once, never a timeout", async () => {
  const pool = new ChatSessions(), { ask, stopped } = client(pool);
  expect(await ask("main")).toBe("1/1");
  expect(await ask("main", "read", "first", "break")).toBe("2/1");
  expect(stopped.has(1)).toBe(true);
  await expect(ask("main", "read", "first", "timeout")).rejects.toThrow("model timeout");
  expect(await ask("main")).toBe("3/1");
  pool.clear();
});

test("switching account, permissions, model or channel never revives the previous CLI", async () => {
  const pool = new ChatSessions(), { ask, stopped } = client(pool);
  expect(await ask("main")).toBe("1/1");
  expect(await ask("task:1")).toBe("2/1");
  expect(await ask("main")).toBe("1/2");
  expect(await ask("main", "read", "second")).toBe("3/1");
  expect(await ask("main", "read", "first")).toBe("4/1");
  expect(await ask("main", "act")).toBe("5/1");
  expect(await ask("main", "act:other")).toBe("6/1");
  expect(await ask("task:1")).toBe("2/2");
  pool.clear();
  expect(stopped.size).toBe(6);
});

test("cached process count and context limits never close an in-flight turn", async () => {
  const pool = new ChatSessions({ capacity: 1, messages: 2, chars: 100 });
  const { ask, create, stopped } = client(pool);
  expect(await ask("main")).toBe("1/1");
  const busy = pool.turn("main", "read"), conv = await busy.open("first", create);
  expect(await ask("project")).toBe("2/1");
  expect(await ask("other")).toBe("3/1");
  expect(stopped.has(2)).toBe(true);
  expect(stopped.has(3)).toBe(false);
  expect(stopped.has(1)).toBe(false);
  expect(await conv.send("same chat")).toBe("1/2");
  busy.finish(true);
  conv.close();
  expect(stopped.has(1)).toBe(true);
  await ask("main", "read", "first", "x".repeat(120));
  expect(stopped.has(4)).toBe(true);
  expect(await ask("main")).toBe("5/1");
  stopped.add(5);
  expect(await ask("main")).toBe("6/1");
  pool.clear();
});

test("an idle conversation is closed even without another message", async () => {
  const pool = new ChatSessions({ idleMs: 20 });
  const { ask, stopped } = client(pool);
  expect(await ask("main")).toBe("1/1");
  await Bun.sleep(60);
  expect(stopped.has(1)).toBe(true);
  pool.clear();
});

test("resetting chat history starts over, even when the account and model are the same", async () => {
  const pool = new ChatSessions(), { create, stopped } = client(pool);
  for (const message of ["a", "b"]) {
    const turn = pool.turn("main", "ask", { message, events: [] });
    turn.context(["current"], [], () => undefined, () => "continue");
    const conn = await turn.open("account", create);
    await conn.send("question");
    turn.finish(true);
    conn.close();
  }
  expect(stopped.has(1)).toBe(true);
  pool.clear();
});

test("a dead connection receives the delta only once and the replacement starts with a full prompt", async () => {
  const pool = new ChatSessions(), seen: string[] = [];
  let count = 0;
  const create = async () => ({
    send: async (text: string) => {
      seen.push(text);
      if (++count === 2) throw Object.assign(new Error("CLI exited"), { code: "CHAT_EOF" });
      return "ok";
    },
    close() {},
  });
  const events: { id: string }[] = [];
  for (const message of ["a", "b", "c"]) {
    const turn = pool.turn("main", "ask", { message, events });
    turn.context(["current"], [], () => undefined, () => "delta " + message);
    const conn = await turn.open("account", create);
    await conn.send("full " + message);
    turn.finish(true);
    conn.close();
    events.push({ id: message });
  }
  expect(seen).toEqual(["full a", "delta b", "full b", "delta c"]);
  pool.clear();
});

test("a configuration reset while a reply is in flight discards it when it finishes", async () => {
  const pool = new ChatSessions(), { create, stopped, ask } = client(pool);
  const previous = pool.turn("main", "read"), conv = await previous.open("first", create);
  pool.clear();
  expect(await conv.send("accepted before reset")).toBe("1/1");
  previous.finish(true);
  conv.close();
  expect(stopped.has(1)).toBe(true);
  expect(await ask("main")).toBe("2/1");
  pool.clear();
});
