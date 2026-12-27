import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { AgyModel, ClaudeModel, closeChatSpares, createChatModel } from "../src/brain";
import { ChatSessions, type ModelProgress } from "../src/chat-sessions";
import { HOME_DIR } from "../src/core";

// Isolate both the CLI lookup and account cooldowns from other tests in this process.
async function withCli(script: string, run: (path: string) => Promise<void>) {
  const state = join(HOME_DIR, "accounts", "state.json");
  mkdirSync(dirname(state), { recursive: true });
  const previous = existsSync(state) ? readFileSync(state) : undefined, path = process.env.PATH;
  const bin = mkdtempSync(join(HOME_DIR, "chat-stream-"));
  const oldEnv = Object.fromEntries(["HOME", "CLAUDE_CONFIG_DIR", "CODEX_HOME"].map((key) => [key, process.env[key]]));
  try {
    for (const key in oldEnv) process.env[key] = bin;
    writeFileSync(state, '{"seq":0,"accounts":{}}');
    const cli = join(bin, "codex");
    writeFileSync(cli, `#!${process.execPath}\n${script}`, { mode: 0o700 });
    process.env.PATH = bin;
    await run(cli);
  } finally {
    closeChatSpares();
    for (const [key, value] of Object.entries(oldEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    if (path === undefined) delete process.env.PATH;
    else process.env.PATH = path;
    if (previous) writeFileSync(state, previous);
    else rmSync(state, { force: true });
    rmSync(bin, { recursive: true, force: true });
  }
}

const codex = (seconds = 10) => createChatModel({ router: { cli: "codex", fallback: [], timeout_seconds: seconds } }, (cli) => cli === "codex").model;
const stream = `
const input = await Bun.stdin.text();
const say = (text) => JSON.stringify({type:"item.completed", item:{type:"agent_message", text}});
console.log("noise");
console.log(JSON.stringify({type:"item.completed", item:{type:"reasoning", text:"ignore"}}));
console.log(say("interim"));
if (input.endsWith("failed")) {
  console.log(JSON.stringify({type:"turn.failed", error:{message:"test failure"}}));
} else if (input.endsWith("complete")) {
  console.log(JSON.stringify({type:"error", message:"retrying"}));
  const bytes = Buffer.from(say("你好") + "\\n");
  const split = bytes.indexOf("你") + 1;
  process.stdout.write(bytes.subarray(0, split));
  await Bun.sleep(5);
  process.stdout.write(bytes.subarray(split));
  console.log(JSON.stringify({type:"item.completed",item:{type:"agent_message",phase:"commentary",text:"ignore me"}}));
  console.log(JSON.stringify({type:"turn.completed"}));
  // An ephemeral CLI can be slow to shut down. Its completed turn is already final.
  await Bun.sleep(2000);
  process.exit(1);
} else if (input.endsWith("old")) {
  process.stdout.write(say("no trailing newline"));
} else {
  await Bun.sleep(20000);
}
`;

test.skipIf(process.platform === "win32")("Codex reads only the final completed answer without waiting for shutdown", () => withCli(stream, async () => {
  const stages: string[] = [];
  const session = await codex().open("system", (stage) => stages.push(stage));
  try {
    expect(await session.send("complete")).toBe("你好");
    expect(stages).toEqual(["responding"]);
    expect(await session.send("old")).toBe("no trailing newline");
    await expect(session.send("failed")).rejects.toThrow("test failure");
  } finally { session.close(); }
}));

test.skipIf(process.platform === "win32")("Codex never acts on an interim answer when the turn hangs or chat closes", () => withCli(stream, async () => {
  const slow = await codex(0.08).open("system");
  try { await expect(slow.send("hang")).rejects.toThrow("model timeout"); }
  finally { slow.close(); }
  const cancelled = await codex().open("system", () => cancelled.close());
  await expect(cancelled.send("hang")).rejects.toThrow("closed");
}));

test.skipIf(process.platform === "win32")("cancelling a Codex launcher also stops its native child", () => withCli(`
const child = Bun.spawn([process.execPath, "-e", ${JSON.stringify(`
  import { existsSync } from "node:fs";
  console.log(JSON.stringify({type:"item.completed", item:{type:"agent_message", text:"interim"}}));
  for (let i = 0; i < 1000 && existsSync(process.env.HOME); i++) {
    if (existsSync(process.env.HOME + "/resume")) {
      await Bun.write(process.env.HOME + "/continued", "running");
      break;
    }
    await Bun.sleep(10);
  }
`)}], { stdout: "inherit", stderr: "inherit", stdin: "ignore" });
await child.exited;
`, async (cli) => {
  const session = await codex().open("system", () => session.close());
  await expect(session.send("cancel")).rejects.toThrow("closed");
  writeFileSync(join(dirname(cli), "resume"), "now");
  await Bun.sleep(100);
  expect(existsSync(join(dirname(cli), "continued"))).toBe(false);
}));

test.skipIf(process.platform === "win32")("Agy and Claude reuse one process, signal reply text once per turn and return only final results", () => withCli(`
const claude = process.argv.includes("--system-prompt");
let turn = 0;
for await (const _ of Bun.stdin.stream()) {
  const update = (type, text) => console.log(JSON.stringify(claude
    ? {type:"assistant", message:{content:[{type, text}]}}
    : {event:"step_update", step_update:{step_type:type === "text" ? "agent_response" : type, text_delta:text}}));
  update("thinking", "ignore");
  update("text", "part 1");
  update("text", "part 2");
  const response = "done " + ++turn;
  console.log(JSON.stringify(claude ? {type:"result", result:response} : {event:"result", result:{response}}));
}
`, async (cli) => {
  for (const model of [new AgyModel("test", cli, 10_000, true), new ClaudeModel("test", cli, 10_000, true)]) {
    const stages: string[] = [];
    const session = await model.open("system", (stage) => stages.push(stage));
    try {
      expect(await session.send("first")).toBe("done 1");
      expect(stages).toEqual(["responding"]);
      expect(await session.send("next")).toBe("done 2");
      expect(stages).toEqual(["responding", "responding"]);
    } finally { session.close(); }
  }
}));

test.skipIf(process.platform === "win32")("a deep chat also prepares a blank CLI for the next conversation", () => withCli(`
import { readdirSync, writeFileSync } from "node:fs";
writeFileSync(process.env.HOME+"/ready-"+process.pid, "");
for await (const line of console) {
  const ready=()=>readdirSync(process.env.HOME).filter(name=>name.startsWith("ready-")).length;
  for(let i=0;i<2000 && ready()<2;i++) await Bun.sleep(5);
  console.log(JSON.stringify({ event:"result",result: { response:ready()>=2?"ready":"cold" } }));
}
`, async (cli) => {
  const model = new AgyModel("neon", cli, 15000, true);
  const first = await model.open("system");
  try { expect(await first.send("hello")).toBe("ready"); }
  finally { first.close(); }
}));

test.skipIf(process.platform === "win32")("streaming chats refresh the progress listener and never reuse a previous model or mode", () => withCli(`
let count = 0;
for await (const line of console) {
  console.log(JSON.stringify({ event:"step_update", step_update:{ step_type:"agent_response", text_delta:"stream" } }));
  console.log(JSON.stringify({ event:"result", result:{ response:String(++count) } }));
}
`, async (cli) => {
  const pool = new ChatSessions(), stages: string[] = [];
  const ask = async (model: string, listener: ModelProgress, deep = true) => {
    const turn = pool.turn("main", "ask");
    const conn = await new AgyModel(model, cli, 10_000, deep).open("system", listener, turn);
    try { return await conn.send("test"); }
    finally { turn.finish(true); conn.close(); }
  };
  const listener = (id: string) => () => stages.push(id);
  try {
    expect(await ask("one", listener("a"))).toBe("1");
    expect(await ask("one", listener("b"))).toBe("2");
    expect(await ask("two", listener("c"))).toBe("1");
    expect(await ask("two", listener("d"), false)).toBe("1");
    expect(stages).toEqual(["a", "b", "c", "d"]);
  } finally { pool.clear(); }
}));

test.skipIf(process.platform === "win32")("Codex replays limited in-memory evidence and keeps ephemeral read-only execution", () => withCli(`
const input = await Bun.stdin.text();
if (!["--ignore-user-config", "--ignore-rules", "--ephemeral", "read-only"].every(flag => process.argv.includes(flag))) process.exit(2);
const text = String(input.split("prior evidence").length - 1);
console.log(JSON.stringify({type:"item.completed", item:{type:"agent_message", text}}));
console.log(JSON.stringify({type:"turn.completed"}));
`, async () => {
  const pool = new ChatSessions();
  try {
    for (let i = 0; i < 5; i++) {
      const turn = pool.turn("main", "ask");
      const conn = await codex().open("system", undefined, turn);
      try {
        expect(await conn.send(i === 0 ? "prior evidence" : "follow up")).toBe(i < 4 ? "1" : "0");
        expect(turn.continuity).toBe(i > 0 && i < 4 ? "history" : "fresh");
      } finally { turn.finish(true); conn.close(); }
    }
  } finally { pool.clear(); }
}));

test.skipIf(process.platform === "win32")("a Claude effort change discards both a parked conversation and a spare process", () => withCli(`
let count = 0;
const i = process.argv.indexOf("--effort");
const level = i < 0 ? "default" : process.argv[i + 1];
for await (const _ of console) {
  console.log(JSON.stringify({ type:"result", result: level + "-" + ++count }));
}
`, async (cli) => {
  const pool = new ChatSessions();
  const ask = async (level?: "low" | "high") => {
    const turn = pool.turn("main", "ask");
    const conn = await new ClaudeModel("same", cli, 10_000, false, level).open("system", undefined, turn);
    try { return await conn.send("hi"); }
    finally { turn.finish(true); conn.close(); }
  };
  try {
    expect(await ask("low")).toBe("low-1");
    expect(await ask("low")).toBe("low-2");
    expect(await ask("high")).toBe("high-1");
    expect(await ask()).toBe("default-1");
  } finally { pool.clear(); }
}));
