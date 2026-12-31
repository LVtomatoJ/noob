// A call in a talk, with a line and a talk that the test plays (idea-call.fixture.tsx). The browser's own line is in app/host.js.
import { describe, expect, open, test } from "nsh/test";
import { go, hub, status, STORAGE, ts, URL } from "./testing";

const SIZES = [["phone", { platform: "ios", width: 402, height: 874 }], ["window", { platform: "web", width: 1440, height: 900 }]] as const;
const DESKTOPS = ["macos", "windows", "linux"] as const, desktop = (platform: (typeof DESKTOPS)[number]) => ({ platform, width: 1200, height: 800 });
type Op = { op: string; call: string; sdp?: string };
type Over = { offer?: () => unknown; answer?: () => unknown; arrives?: () => boolean; size?: (typeof SIZES)[number][1] | ReturnType<typeof desktop>; /** The app has a line of its own, and no page to make one. */ native?: boolean };

async function start(over: Over = {}) {
  const ops: Op[] = [], said: string[] = [];
  const app = await open("./idea-call.fixture.tsx", {
    ...(over.size ?? SIZES[0][1]), clock: {},
    host: { handlers: { callReady: !over.native, callOffer: over.offer ?? (() => "v=0 mine"), callAnswer: over.answer ?? {}, callMute: {}, callEnd: {} } },
    network: {
      "POST https://hub.test/ops": (r: { body?: string | null }) => { if (over.arrives && !over.arrives()) return { status: 503, body: {} }; ops.push(...JSON.parse(r.body!)); return { body: {} }; },
      "POST https://hub.test/say": (r: { body?: string | null }) => { said.push(JSON.parse(r.body!)); return { body: {} }; },
    },
  });
  if (over.native) await app.host.send("native");
  await app.waitFor("id:here >> text:here");
  const count = (name: string) => [...app.host.calls(), ...app.host.posts()].filter((c) => c.name === name).length;
  const line = (e: object) => app.host.send("call", e);
  const primary = (op: object) => app.host.send("talk", op);
  /** Up to where both ends hear each other. */
  const connect = async () => {
    const before = ops.length;
    await app.press("id:call");
    await app.waitUntil(() => ops.slice(before).some((o) => o.op === "call"));
    const { call } = ops.findLast((o) => o.op === "call")!;
    await primary({ op: "answer", call, sdp: "v=0 theirs" });
    await line({ type: "live" });
    return call;
  };
  return { app, ops, said, count, line, primary, connect };
}

for (const [name, size] of SIZES) describe(`a call in a ${name}`, () => {
  test("connects, counts the time and hangs up", async () => {
    const t = await start({ size });
    await t.app.press("id:call");
    await t.app.waitFor("id:call-status >> text:Connecting");
    await t.app.waitUntil(() => t.ops.length === 1);
    const [{ call }] = t.ops;
    expect(t.ops).toEqual([{ op: "call", call, sdp: "v=0 mine" }]);
    await t.primary({ op: "answer", call: "another-call", sdp: "v=0 not for this one" });
    expect(t.count("callAnswer")).toBe(0);
    await t.primary({ op: "answer", call, sdp: "v=0 theirs" });
    expect(t.app.host.calls().find((c) => c.name === "callAnswer")!.data).toEqual({ sdp: "v=0 theirs" });
    await t.line({ type: "live" });
    await t.app.clock!.runFor(65_000);
    expect(t.app.shows("id:call-status >> text:1:05")).toBe(true);
    await t.app.host.send("busy", "look");
    expect(t.app.shows("id:call-status >> text:Looking it up")).toBe(true);
    await t.app.press("id:call-hang-up");
    await t.app.waitFor("id:call");
    expect(t.count("callEnd")).toBe(1);
    await t.app.waitUntil(() => t.ops.length === 2);
    expect(t.ops[1]).toEqual({ op: "hang", call });
  });

  test("mutes, and a line typed goes to the talk", async () => {
    const t = await start({ size });
    await t.connect();
    await t.app.press("id:call-mute");
    expect(t.app.host.posts().find((c) => c.name === "callMute")!.data).toEqual({ on: true });
    await t.line({ type: "muted", on: true });
    expect(t.app.shows("Unmute")).toBe(true);
    await t.app.press("id:call-mute");
    expect(t.app.host.posts().filter((c) => c.name === "callMute").at(-1)!.data).toEqual({ on: false });
    await t.app.press("id:call-keyboard");
    await t.app.type("id:call-words", "  github.com/acme/app ");
    await t.app.press("id:call-send");
    await t.app.waitUntil(() => t.said.length === 1);
    expect(t.said).toEqual(["github.com/acme/app"]);
    expect(t.app.value("id:call-words")).toBe("");
    expect(t.app.shows("id:call-hang-up")).toBe(true);
    // the call ends in the middle of a word: it is still there
    await t.app.type("id:call-words", "and anoth");
    await t.app.press("id:call-hang-up");
    await t.connect();
    await t.app.press("id:call-keyboard");
    expect(t.app.value("id:call-words")).toBe("and anoth");
  });
});

describe("a call that does not work", () => {
  const says = (t: Awaited<ReturnType<typeof start>>, words: string) => t.app.waitFor(`id:call-says >> text:/${words}/`);

  test("no microphone allowed: it says so, nothing is sent, and it can be called again", async () => {
    let allowed = false;
    const t = await start({ offer: () => { if (!allowed) throw new Error("denied"); return "v=0 mine"; } });
    await t.app.press("id:call");
    await says(t, "can’t use the microphone");
    expect([t.ops.length, t.count("callEnd")]).toEqual([0, 1]);
    allowed = true;
    await t.app.press("id:call-again");
    await t.app.waitUntil(() => t.ops.length === 1);
    expect(t.app.shows("id:call-status >> text:Connecting")).toBe(true);
  });

  test("while the line is made: no network says so, hung up on the system's screen goes back to the talk", async () => {
    let why = "network";
    const t = await start({ offer: () => { throw new Error(why); } });
    await t.app.press("id:call");
    await says(t, "No connection");
    why = "over";
    await t.app.press("id:call-again");
    await t.app.waitFor("id:call");
    expect([t.app.shows("id:idea-call"), t.ops.length]).toEqual([false, 0]);
  });

  test("no answer in 30 seconds, and one that comes later opens nothing", async () => {
    const t = await start();
    await t.app.press("id:call");
    await t.app.waitUntil(() => t.ops.length === 1);
    await t.app.clock!.runFor(29_000);
    expect(t.app.shows("id:call-status >> text:Connecting")).toBe(true);
    await t.app.clock!.runFor(1500);
    await says(t, "No answer");
    expect([t.count("callEnd"), t.ops.at(-1)!.op]).toEqual([1, "hang"]);
    await t.primary({ op: "answer", call: t.ops[0].call, sdp: "v=0 late" });
    expect(t.count("callAnswer")).toBe(0);
    await t.app.press("id:call-type");
    await t.app.waitFor("id:call");
  });

  test("the primary's reason is shown as it is, and it is not told what it said", async () => {
    const t = await start(), call = await t.connect();
    await t.primary({ op: "over", call, why: "The two hours are over." });
    await says(t, "The two hours are over");
    expect([t.count("callEnd"), t.ops.length]).toEqual([1, 1]);
  });

  test("the server cannot be reached", async () => {
    const t = await start({ arrives: () => false });
    await t.app.press("id:call");
    await says(t, "Can’t reach Noob");
    expect(t.count("callEnd")).toBe(1);
  });
});

describe("the end of a call", () => {
  test("the other end hangs up", async () => {
    const t = await start(), call = await t.connect();
    await t.primary({ op: "over", call });
    await t.app.waitFor("id:call");
    expect([t.count("callEnd"), t.ops.length]).toEqual([1, 1]);
  });

  test("on the system's own screen, or because the network went: the primary hears of both", async () => {
    const t = await start(), call = await t.connect();
    await t.line({ type: "over" });
    await t.app.waitFor("id:call");
    await t.app.waitUntil(() => t.ops.length === 2);
    expect(t.ops[1]).toEqual({ op: "hang", call });
    await t.connect();
    await t.line({ type: "over", why: "network" });
    await t.app.waitFor("id:call-says >> text:The line dropped.");
    await t.app.waitUntil(() => t.ops.length === 4);
    expect(t.ops[3].op).toBe("hang");
  });

  test("it ends by itself when the primary's word does not come: its voice alone goes on, silence, two hours", async () => {
    const t = await start(), noob = async (tenths: number, loud = 0.3) => { for (let i = 0; i < tenths; i++) { await t.line({ type: "level", me: 0, noob: loud }); await t.app.clock!.runFor(100); } };
    await t.connect();
    // what is said arrives in the talk: it goes on
    await noob(250); await t.app.host.send("idea", { rev: 4 }); await noob(250); await t.app.host.send("idea", { rev: 5 });
    await t.app.clock!.runFor(5 * 60_000);
    await noob(1);
    expect(t.app.shows("id:call-hang-up")).toBe(true);
    await noob(601);
    await t.app.waitFor("id:call-says >> text:The line dropped.");
    expect(t.ops.at(-1)!.op).toBe("hang");
    await t.app.press("id:call-type");
    await t.connect();
    await noob(1);
    await t.app.clock!.runFor(11 * 60_000);
    await noob(1, 0);
    expect(t.app.shows("id:call-hang-up")).toBe(true);
    await t.app.clock!.runFor(61_000);
    await noob(1, 0);
    await t.app.waitFor("id:call");
    expect(t.count("callEnd")).toBe(2);
  });

  test("there is never a second one: another call leads back to it, and once it is over replaces it", async () => {
    const t = await start(), first = await t.connect();
    await t.app.press("id:leave");
    await t.app.waitFor("id:call-bubble");
    await t.app.press("id:another");
    await t.app.waitFor("id:call-hang-up");
    expect([t.count("callOffer"), t.count("callEnd"), t.ops.length]).toEqual([1, 0, 1]);
    await t.line({ type: "over", why: "network" });
    await t.app.waitFor("id:call-says >> text:The line dropped.");
    await t.app.press("id:another");
    await t.app.waitUntil(() => t.ops.filter((o) => o.op === "call").length === 2);
    await t.primary({ op: "over", call: first }); // the first one's end is not the second one's
    expect(t.app.shows("id:call-status >> text:Connecting")).toBe(true);
  });

  test("the session ends: the microphone is free, also when it was still being asked for", async () => {
    const t = await start(), call = await t.connect();
    await t.app.press("id:leave");
    await t.app.press("id:sign-out");
    await t.app.waitUntil(() => t.ops.length === 2);
    expect([t.count("callEnd"), t.ops[1]]).toEqual([1, { op: "hang", call }]);

    let allow = (_: string) => {};
    const slow = await start({ offer: () => new Promise((ok) => { allow = ok; }) });
    await slow.app.press("id:call");
    await slow.app.press("id:sign-out");
    const ended = slow.count("callEnd");
    allow("v=0 late");
    await slow.app.waitUntil(() => slow.count("callEnd") > ended);
    expect(slow.ops).toEqual([]);
  });
});

for (const [name, size] of SIZES) describe(`a call that got small in a ${name}`, () => {
  test("goes on with its time, shows that it is muted, and a press leads back", async () => {
    const t = await start({ size });
    await t.connect();
    await t.app.press("id:call-back");
    await t.app.waitFor("id:call-bubble");
    expect(t.app.shows("id:idea-call")).toBe(false);
    await t.app.clock!.runFor(65_000);
    expect(t.app.shows("id:call-bubble >> text:/^1:0/")).toBe(true);
    await t.line({ type: "muted", on: true });
    await t.app.press("id:call-bubble");
    await t.app.waitFor("id:call-status >> text:/^1:0/");
    expect([t.app.shows("Unmute"), t.app.shows("id:call-bubble"), t.count("callOffer"), t.count("callEnd"), t.ops.length]).toEqual([true, false, 1, 0, 1]);
  });

  test("goes where it is dragged, to the nearer side and never off the screen, and that is no press", async () => {
    const t = await start({ size });
    await t.connect();
    await t.app.press("id:leave");
    const at = async () => { await t.app.waitFor("id:call-bubble"); await t.app.clock!.runFor(2000); return t.app.layout("id:call-bubble")!; };
    const first = await at();
    expect(Math.round(size.width - first.x - first.width)).toBe(12);
    await t.app.drag("id:call-bubble", { x: -size.width * 0.7, y: 3000 });
    const then = await at();
    expect([Math.round(then.x), then.y > first.y, then.y + then.height <= size.height, t.app.shows("id:idea-call")]).toEqual([12, true, true, false]);
  });

  test("goes when the other end hangs up; a line that drops stays to say so, and a press says why", async () => {
    const t = await start({ size }), call = await t.connect();
    await t.app.press("id:leave");
    await t.primary({ op: "over", call });
    await t.app.waitUntil(() => !t.app.shows("id:call-bubble"));
    await t.connect();
    await t.app.press("id:call-back");
    await t.line({ type: "over", why: "network" });
    await t.app.waitFor("id:call-bubble >> text:Ended");
    await t.app.press("id:call-bubble");
    await t.app.waitFor("id:call-says >> text:The line dropped.");
    await t.app.press("id:call-back");
    await t.app.waitUntil(() => !t.app.shows("id:idea-call") && !t.app.shows("id:call-bubble"));
  });
});

for (const [name, size] of SIZES) test(`the real app, a ${name}: during a call a task is searched for and read, and the call is still the same one`, async () => {
  const ops: Op[] = [];
  const app = await open("./App.tsx", {
    ...size, storage: STORAGE, clock: {},
    host: { handlers: { page: { origin: URL }, callReady: true, callOffer: () => "v=0 mine", callAnswer: {}, callMute: {}, callEnd: {} } },
    network: { ...hub([]),
      [`GET ${URL}/api/status`]: { body: { ...status, ideas: { call: true }, hub: { online: true, asks: true, ideas: true } } },
      [`GET ${URL}/api/ideas`]: { body: { ideas: [] } },
      [`POST ${URL}/api/ideas`]: (r: { body?: string | null }) => { ops.push(...JSON.parse(r.body!).ops); return { body: { ok: true, rev: 1 } }; },
      [`GET ${URL}/api/tasks?*`]: { body: { tasks: [{ id: "T-0412", title: "The shop opens slowly", state: "done", updated: ts(2), summary: "It is fast now" }], total: 1 } },
      [`GET ${URL}/api/tasks/get?*`]: { body: { id: "T-0412", title: "The shop opens slowly", state: "done", updated: ts(2), summary: "It is fast now" } },
      [`GET ${URL}/api/search?*`]: { body: { messages: [], reports: [] } },
      [`GET ${URL}/api/files/search?*`]: { body: { files: [] } },
    },
  });
  const goesOn = () => [...app.host.calls(), ...app.host.posts()].filter((c) => c.name === "callOffer" || c.name === "callEnd").map((c) => c.name).join() === "callOffer" && ops.map((o) => o.op).join() === "call";
  await go(app, "ideas");
  await app.press("id:idea-call");
  await app.waitUntil(() => ops.length === 1);
  await app.host.send("call", { type: "live" });
  await app.waitFor("id:call-status >> text:/0:0/");
  await app.press("id:call-back");
  await app.waitFor("id:idea-field"); // the words of the talk
  expect([app.shows("id:call-bubble"), app.shows("id:idea-dictate"), goesOn()]).toEqual([true, false, true]);
  await go(app, "today");
  await app.press("id:search");
  await app.type("id:search-field", "shop");
  await app.clock!.runFor(1000);
  await app.press("id:hit-T-0412");
  await app.clock!.runFor(60_000);
  await app.waitFor("It is fast now");
  await app.waitFor("id:call-bubble >> text:/^1:0/");
  await app.press("id:call-bubble");
  await app.waitFor("id:call-status >> text:/^1:0/");
  expect(goesOn()).toBe(true);
  await app.press("id:call-back"); // to where the owner was
  await app.clock!.runFor(1000);
  await app.waitFor("It is fast now");
  expect([app.shows("id:idea-call"), app.shows("id:call-bubble"), goesOn()]).toEqual([false, true, true]);
  await app.press("id:call-bubble");
  await app.press("id:call-hang-up");
  await app.waitUntil(() => ops.length === 2);
  await app.waitFor("id:idea");
  expect([ops[1].op, app.shows("id:call-bubble")]).toEqual(["hang", false]);
});

test("the real app: the browser it was handed to calls after a press, never by itself, and a window made narrow and wide again keeps the call", async () => {
  const ops: Op[] = [];
  const app = await open("./App.tsx", {
    ...SIZES[1][1], platform: "web", storage: STORAGE, clock: {},
    host: { handlers: { page: { origin: URL, idea: "", call: true }, callReady: true, callOffer: () => "v=0 mine", callAnswer: {}, callMute: {}, callEnd: {} } },
    network: { ...hub([]),
      [`GET ${URL}/api/status`]: { body: { ...status, ideas: { call: true }, hub: { online: true, asks: true, ideas: true } } },
      [`GET ${URL}/api/ideas`]: { body: { ideas: [] } },
      [`POST ${URL}/api/ideas`]: (r: { body?: string | null }) => { ops.push(...JSON.parse(r.body!).ops); return { body: { ok: true, rev: 1 } }; },
    },
  });
  await app.waitFor("id:call-again");
  expect([app.host.calls().some((c) => c.name === "callOffer"), ops.length]).toEqual([false, 0]); // a link opens no microphone
  await app.press("id:call-again");
  await app.waitUntil(() => ops.some((o) => o.op === "call"));
  await app.host.send("call", { type: "live" });
  await app.waitFor("id:call-status >> text:/0:0/");
  for (const width of [402, 1440]) {
    await app.setViewport(width, 874);
    await app.clock!.runFor(1000);
    expect([width, app.shows("id:call-status >> text:/0:0/"), app.host.posts().some((p) => p.name === "callEnd"), ops.map((o) => o.op)]).toEqual([width, true, false, ["call"]]);
  }
  await app.press("id:call-hang-up");
  await app.waitUntil(() => ops.some((o) => o.op === "hang"));
  await app.waitFor("id:idea");
});

describe("a desktop app with a line of its own", () => {
  for (const platform of DESKTOPS) test(`calls in its window (${platform}), and closing that ends the call`, async () => {
    const t = await start({ native: true, size: desktop(platform) });
    const call = await t.connect();
    expect(t.app.host.calls().find((c) => c.name === "callOffer")!.data).toEqual({ title: "Reading list" });
    await t.app.waitFor("id:call-status >> text:/0:0/");
    expect([t.app.openedUrls(), t.count("callEnd")]).toEqual([[], 0]);
    await t.app.window("main").pressClose(); // on macOS the app goes on without a window
    await t.app.waitUntil(() => t.count("callEnd") === 1);
    if (platform !== "macos") return;
    await t.app.waitUntil(() => t.ops.length === 2);
    expect(t.ops[1]).toEqual({ op: "hang", call });
  });

  test("the browser takes over where the sound cannot be had, and the talk hears of one call only", async () => {
    const t = await start({ native: true, size: desktop("macos"), offer: () => { throw new Error("busy"); } });
    await t.app.press("id:call");
    await t.app.waitUntil(() => t.app.openedUrls().length === 1);
    expect(t.app.openedUrls()).toEqual(["https://hub.test/?idea=talk-0001&call=1"]);
    await t.app.waitFor("id:call");
    expect([t.app.shows("id:idea-call"), t.count("callEnd"), t.ops.length]).toEqual([false, 1, 0]);
  });

  /** Up to where the other end has answered. The sound does not start: the crate then refuses the answer, and says why in an event. */
  const opening = async (platform: (typeof DESKTOPS)[number]) => {
    const t = await start({ native: true, size: desktop(platform), answer: () => { throw new Error("over"); } });
    await t.app.press("id:call");
    await t.app.waitUntil(() => t.ops.length === 1);
    await t.primary({ op: "answer", call: t.ops[0].call, sdp: "v=0 theirs" });
    return t;
  };

  test("the browser also takes over where the sound does not start while it connects, and the call here is hung up", async () => {
    const t = await opening("macos");
    await t.line({ type: "over", why: "busy" });
    await t.app.waitUntil(() => t.app.openedUrls().length === 1 && t.ops.length === 2);
    expect([t.app.openedUrls(), t.ops[1], t.count("callEnd")]).toEqual([["https://hub.test/?idea=talk-0001&call=1"], { op: "hang", call: t.ops[0].call }, 1]);
    await t.app.waitFor("id:call");
  });

  test("a call that was live opens no browser: the line dropped, or the microphone is gone", async () => {
    const t = await start({ native: true, size: desktop("windows") });
    for (const [why, words] of [["busy", "The line dropped"], ["missing", "No microphone found"]]) {
      await t.connect();
      await t.line({ type: "over", why });
      await t.app.waitFor(`id:call-says >> text:/${words}/`);
      await t.app.press("id:call-type");
    }
    expect(t.app.openedUrls()).toEqual([]);
  });

  test("a microphone that is gone when the sound starts is said here", async () => {
    const t = await opening("linux");
    await t.line({ type: "over", why: "missing" });
    await t.app.waitFor("id:call-says >> text:/No microphone found/");
    expect(t.app.openedUrls()).toEqual([]);
  });

  for (const [why, words] of [["denied", "can’t use the microphone"], ["missing", "No microphone found"], ["network", "No connection"]]) test(`${why} is said here`, async () => {
    const t = await start({ native: true, size: desktop("windows"), offer: () => { throw new Error(why); } });
    await t.app.press("id:call");
    await t.app.waitFor(`id:call-says >> text:/${words}/`);
    expect(t.app.openedUrls()).toEqual([]);
  });
});

test("an iPhone that is on another call says so and opens no browser", async () => {
  const t = await start({ native: true, offer: () => { throw new Error("busy"); } });
  await t.app.press("id:call");
  await t.app.waitFor("id:call-says >> text:/can’t be used right now/");
  expect(t.app.openedUrls()).toEqual([]);
});

test("a desktop app without a line hands the call to the browser", async () => {
  const app = await open("./idea-call.fixture.tsx", { platform: "macos", width: 1200, height: 800, host: { handlers: { callReady: false } } });
  await app.waitFor("id:here >> text:web");
  await app.press("id:call");
  await app.waitUntil(() => app.openedUrls().length === 1);
  expect(app.openedUrls()).toEqual(["https://hub.test/?idea=talk-0001&call=1"]);
  await app.waitFor("id:call");
});

test("a phone that can make no line has no call", async () => {
  const app = await open("./idea-call.fixture.tsx", { platform: "ios", host: { handlers: { callReady: false } } });
  await app.waitFor("id:here >> text:null");
});
