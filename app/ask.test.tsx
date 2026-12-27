// Asking and handing over: words said to Noob only ask, the button under an answer hands the work over, and Today shows what finished tasks say could follow.
import { describe, expect, open, test } from "nsh/test";
import { type HubEvent, type Status, unanswered } from "./hub";
import { followUps } from "./today";
import { STORAGE, URL, go, hub, status, ts } from "./testing";

const phone = { width: 390, height: 844, platform: "ios" as const, storage: STORAGE };
const wide = { width: 1280, height: 860, platform: "macos" as const, storage: STORAGE };
const usual = { id: "claude:small", name: "Small" }, deep = { id: "claude:large", name: "Large", deep: true };
const able = { ...status, chat: [usual, deep], hub: { online: true, seen: ts(60), asks: true } };
const done = able.recent[0], running = { ...able.active[0], state: "active", started: ts(40) };
const next = (id: string, ref: string, items: string[], min = 31) => ({ id, ts: ts(min), from: "noob@linux-box", kind: "notice", ref, text: "All done.", blocks: [{ type: "next", items }] });
type Post = { text: string; reply_to?: string; mode?: string; model?: string };
const net = (posts: Post[], s: object = able, extra: unknown[] = [], later: unknown[] = []) => ({ ...hub(posts, extra), [`GET ${URL}/api/status`]: { body: s }, [`GET ${URL}/api/feed?*`]: () => ({ body: { events: later } }) });

describe("chat", () => {
  test("the model that was picked answers, says it is thinking, and its answer hands the work over in one press", async () => {
    const posts: Post[] = [], later: unknown[] = [];
    const app = await open("./App.tsx", { ...wide, clock: {}, network: net(posts, able, [], later) });
    await go(app, "chat");
    await app.press("id:chat-model");
    await app.press(`id:chat-model-${deep.id}`);
    await app.type("id:composer", "Should we move the images?");
    await app.press("id:send");
    await app.waitUntil(() => posts.length === 1);   // it leaves at once: a question needs no undo
    expect(posts[0]).toMatchObject({ text: "Should we move the images?", model: deep.id });
    expect(posts[0].mode).toBeUndefined();
    await app.waitFor("id:thinking >> text:Large is thinking…");
    later.push({ id: "a1", ts: new Date(Date.now() + 1).toISOString(), from: "Noob", kind: "system", re: "o1", model: "Large", text: "Yes, half of them first.", do: "Move half of the images" });
    await app.clock!.runFor(31000);
    await app.waitFor("Yes, half of them first.");
    expect(app.shows("id:thinking")).toBe(false);
    await app.press("id:do-it-a1");
    await app.waitFor("Handed over");
    await app.press("id:recall-send");
    await app.waitFor("id:do-it-a1");
    await app.clock!.runFor(6000);
    expect(posts.length).toBe(1);
    await app.press("id:do-it-a1");
    await app.clock!.runFor(6000);
    await app.waitUntil(() => posts.length === 2);
    expect(posts[1]).toMatchObject({ text: "Move half of the images", mode: "do" });
    expect(app.shows("id:do-it-a1")).toBe(false);
  });

  test("a fleet that cannot be asked yet gets messages as before: held for Undo, without a model or a mode", async () => {
    for (const s of [status, { ...able, hub: { online: true, seen: ts(60) } }]) {
      const posts: Post[] = [];
      const app = await open("./App.tsx", { ...wide, clock: {}, network: net(posts, s) });
      await go(app, "chat");
      expect(app.shows("id:chat-model")).toBe(false);
      await app.type("id:composer", "Hello there");
      await app.press("id:send");
      await app.waitFor("id:recall-send");
      expect(app.shows("id:thinking")).toBe(false);
      expect(posts).toEqual([]);
      await app.clock!.runFor(6000);
      await app.waitUntil(() => posts.length === 1);
      expect([posts[0].mode, posts[0].model]).toEqual([undefined, undefined]);
      app.dispose();
    }
  });

  test("the picked model stays picked when the app is opened again, and the usual one answers where the fleet lost it", async () => {
    const ask = async (s: object) => {
      const posts: Post[] = [], app = await open("./App.tsx", { ...wide, storage: { ...STORAGE, "hub.model": deep.id }, network: net(posts, s) });
      await go(app, "chat");
      await app.waitFor("id:chat-model");
      const name = app.shows("id:chat-model >> text:Large");
      await app.type("id:composer", "Hello there");
      await app.press("id:send");
      await app.waitUntil(() => posts.length === 1);
      app.dispose();
      return [name, posts[0].model];
    };
    expect(await ask(able)).toEqual([true, deep.id]);
    expect(await ask({ ...able, chat: [usual, { ...deep, id: "claude:other", name: "Other" }] })).toEqual([false, undefined]);
  });

  test("a message waits for its answer for as long as its model may take, and for none that will not come", () => {
    const at = Date.parse(ts(60)), said = (e: object = {}) => ({ id: "m", ts: ts(60), from: "owner", kind: "owner", text: "Which one is faster?", ...e }) as HubEvent;
    const waits = (e: HubEvent, min: number, events: object[] = [], s: object = able) => !!unanswered([e], events as HubEvent[], s as Status, at + min * 60_000);
    expect([waits(said(), 1), waits(said(), 3)]).toEqual([true, false]);
    const long = { ...able, chat: [{ ...usual, routeEffort: "high" }] };
    expect([waits(said(), 3, [], long), waits(said(), 9, [], long)]).toEqual([true, false]);
    expect(waits(said(), 3, [], { ...able, chat: [{ ...usual, defaultEffort: "high" }] })).toBe(false);
    expect([waits(said({ model: deep.id }), 7), waits(said({ model: deep.id }), 9)]).toEqual([true, false]);
    expect(waits(said(), 1, [{ id: "a", re: "m" }])).toBe(false);
    expect(waits(said({ text: "ok" }), 1)).toBe(false);
    expect(waits(said({ mode: "do" }), 1)).toBe(false);
    expect(waits(said({ text: "D-0001 A" }), 1)).toBe(false);
    expect(waits(said(), 1, [], { ...able, hub: { online: false, asks: true } })).toBe(false);
    expect(waits(said(), 1, [], status)).toBe(false);
  });
});

describe("a task's page", () => {
  const say = async (s: object, t: { id: string }, words: string, open_: string) => {
    const posts: Post[] = [];
    const app = await open("./App.tsx", { ...wide, clock: {}, network: { ...net(posts, s), [`GET ${URL}/api/tasks/get?*`]: { body: t } } });
    await app.waitFor(`id:${open_}`);
    await app.press(`id:${open_}`);
    await app.waitFor("id:task-page");
    await app.type("id:task-page >> id:composer", words);
    await app.press("id:task-page >> id:send");
    await app.clock!.runFor(6000);
    await app.waitUntil(() => posts.length === 1);
    app.dispose();
    return posts[0];
  };
  test("words only ask; to a failed task they say what to try; with a card open they may be its answer", async () => {
    expect(await say({ ...able, active: [running] }, running, "Look at the prices too", "running-T-0007")).toMatchObject({ reply_to: "T-0007", mode: "ask" });
    const failed = { ...done, state: "failed", summary: "Missing a format" };
    expect(await say({ ...able, recent: [failed] }, failed, "Use the other format", "problem-T-0005")).toMatchObject({ reply_to: "T-0005", mode: "do" });
    expect(await say({ ...able, recent: [failed] }, failed, "Why did it fail?", "problem-T-0005")).toMatchObject({ mode: "ask" });
    const asks = { ...running, decision: "D-0001" };
    expect((await say({ ...able, active: [asks], decisions: [{ ...able.decisions[0], task: "T-0007" }] }, asks, "Take the second", "running-T-0007")).mode).toBeUndefined();
  });
});

describe("what could follow", () => {
  test("Today offers a finished task's first suggestion: one press hands it over, and it can be taken back or put away", async () => {
    const posts: Post[] = [];
    const app = await open("./App.tsx", { ...phone, clock: {}, network: net(posts, able, [next("n1", "T-0005", ["Fix the two urgent bugs", "Sort the rest"])]) });
    await app.waitFor("id:could-follow >> text:Fix the two urgent bugs");
    expect(app.shows("Sort the rest")).toBe(false);
    expect(app.shows("1 waiting for you")).toBe(true);   // the card; a suggestion waits for nobody
    await app.press("id:next-go-T-0005");
    await app.waitUntil(() => !app.shows("id:could-follow"));
    await app.press("id:sent-note >> text:Undo");
    await app.waitFor("id:could-follow");
    await app.press("id:next-go-T-0005");
    await app.clock!.runFor(6000);
    await app.waitUntil(() => posts.length === 1);
    expect(posts[0]).toMatchObject({ text: "Fix the two urgent bugs", reply_to: "T-0005", mode: "do" });
    app.dispose();
    const again = await open("./App.tsx", { ...phone, network: net([], able, [next("n1", "T-0005", ["Fix the two urgent bugs"])]) });
    await again.press("id:next-away-T-0005");
    await again.waitUntil(() => !again.shows("id:could-follow"));
  });

  test("a long suggestion shows on Today by its short name, or leads to its words; the task's page shows them whole", async () => {
    const whole = "Move the rest — move the remaining three hundred pictures and measure ten loads", plain = "Move the remaining three hundred pictures as well and measure ten loads";
    for (const [line, title, key] of [[whole, "Move the rest", "next-go"], [plain, plain, "next-look"]]) {
      const posts: Post[] = [], app = await open("./App.tsx", { ...phone, clock: {}, network: { ...net(posts, able, [next("n1", "T-0005", [line])]), [`GET ${URL}/api/tasks/get?*`]: { body: done } } });
      await app.waitFor(`id:could-follow >> text:${title}`);
      if (key === "next-go") expect(app.shows(whole)).toBe(false);
      expect(app.shows(`id:next-go-T-0005`)).toBe(key === "next-go");
      await app.press(key === "next-go" ? "id:next-T-0005" : "id:next-look-T-0005");
      await app.waitFor(`id:task-page >> id:block-next >> text:${line}`);
      await app.press("id:task-page >> id:next-do");
      await app.clock!.runFor(6000);
      await app.waitUntil(() => posts.length === 1);
      expect(posts[0]).toMatchObject({ text: line, mode: "do" });
      app.dispose();
    }
  });

  test("a suggestion stands for a day, one for each task that is done and quiet, three at most", () => {
    const now = Date.parse(ts(60)), t = (id: string, state = "done") => ({ id, title: id, state });
    const s = { ...able, decisions: [], active: [t("T-6", "active")], recent: ["T-1", "T-2", "T-3", "T-4", "T-6"].map((id) => t(id)).concat(t("T-5", "failed")) } as unknown as Status;
    const said = ["T-1", "T-2", "T-3", "T-4", "T-5", "T-6"].map((id, i) => next(`e-${id}`, id, [`Go on with ${id}`], i)) as unknown as HubEvent[];
    const ids = (events: HubEvent[], gone: string[] = [], at = now, on: Status = s) => followUps(events, on, new Set(gone), at).map((f) => f.task.id);
    expect(ids(said)).toEqual(["T-4", "T-3", "T-2"]);
    expect(ids(said, ["e-T-4"])).toEqual(["T-3", "T-2", "T-1"]);
    expect(ids(said, [], now + 24 * 3600_000)).toEqual([]);
    expect(ids(said, [], now, { ...s, chat: undefined } as Status)).toEqual([]);
    // the owner's question leaves it standing, their order or a later word of the task's replaces it
    const after = (e: object) => ids([...said, { id: "x", ts: ts(40), ref: "T-4", text: "…", ...e } as HubEvent]);
    expect(after({ from: "owner", kind: "owner", mode: "ask" })[0]).toBe("T-4");
    expect(after({ from: "hub", kind: "system", re: "x0" })[0]).toBe("T-4");
    expect(after({ from: "owner", kind: "owner", mode: "do" })[0]).toBe("T-3");
    expect(after({ from: "noob@mac", kind: "notice" })[0]).toBe("T-3");
  });
});

test("on an iPad the bar of a page stands below the clock and the battery, and a card's first choice keeps its width beside long ones", async () => {
  const card = { id: "c", ts: ts(9), from: "hub", kind: "decision", ref: "D-0009", text: "Merge the change?\n\nRecommended: *A*", options: ["A: Merge it now and release tonight", "B: Hold it until the nightly run is over", "C: Close it and look for the cause first"] };
  const app = await open("./App.tsx", { width: 834, height: 1194, platform: "ios", storage: STORAGE, safeArea: { top: 32, bottom: 20 }, network: { ...hub([]), [`GET ${URL}/api/feed`]: { body: { events: [card] } }, [`GET ${URL}/api/status`]: { body: { ...able, decisions: [{ id: "D-0009", kind: "decision", held: true, question: "Merge the change?" }] } } } });
  await app.waitFor("id:sidebar");
  await app.waitFor("id:card-D-0009");
  // in the bar of the list and, at the far right under the battery, in the bar of the card
  for (const what of ["id:today-list >> id:search", "id:card-D-0009 >> label:Hand over a job", "id:card-D-0009 >> id:page-title"]) expect(app.layout(what)!.y).toBeGreaterThanOrEqual(32);
  expect(app.layout("id:opt-D-0009-A")!.width).toBeGreaterThan(200);
});
