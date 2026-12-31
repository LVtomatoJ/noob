// Ideas: the page with the talks, the way to it, and what the device keeps of a talk (ideas-store.fixture.tsx has it without a page).
import { describe, expect, open, test } from "nsh/test";
import { appMenu, type MenuApp, type MenuChat } from "./app-menu";
import { applyIdea, headOf, type HostOp, type Idea, type IdeaOp, LINE_MAX, newIdea, type OwnerOp, type Picked } from "./ideas";
import { go, hub, status, STORAGE, URL } from "./testing";

const phone = { width: 402, height: 874, platform: "ios" as const, storage: STORAGE, clock: {} };
const wide = { width: 1440, height: 900, platform: "macos" as const, storage: STORAGE, clock: {} };
const on = { ...status, ideas: { call: false }, hub: { online: true, asks: true, ideas: true } };
const at = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const head = (n: number, over = {}) => ({ id: `talk-000${n}`, rev: 4, title: `Talk ${n}`, made: at(n * 100), at: at(n * 60), kinds: ["arch", "flow"], ...over });
const three = () => ({ body: { ideas: [head(1), head(2, { task: "T-0007" }), head(3)] } });

/** The whole app with a server that has these talks and writes down what it is asked to do. */
async function app(size: typeof phone | typeof wide, over: { ideas?: () => object; post?: () => object; status?: object } = {}) {
  const posts: { id: string; ops: OwnerOp[] }[] = [];
  let rev = 4;
  const a = await open("./App.tsx", { ...size, network: {
    ...hub([]),
    [`GET ${URL}/api/status`]: { body: over.status ?? on },
    [`GET ${URL}/api/ideas`]: over.ideas ?? three,
    [`POST ${URL}/api/ideas`]: (r: { body?: string | null }) => { posts.push(JSON.parse(r.body!)); return over.post?.() ?? { body: { ok: true, rev: ++rev } }; },
  } });
  return { a, posts };
}

describe("the talks on a phone", () => {
  const listed = async (over = {}) => { const t = await app(phone, over); await go(t.a, "ideas"); await t.a.waitFor("id:page-ideas"); return t; };

  test("a swipe to the left uncovers the bin, a press on it deletes, and that can be taken back for some seconds", async () => {
    const { a, posts } = await listed();
    await a.waitFor("id:idea-talk-0001");
    expect(a.shows("id:idea-talk-0002 >> text:/Handed over as T-0007/")).toBe(true);
    await a.drag("id:idea-talk-0002", { x: -120, y: 0 });
    // While the bin is out a press anywhere else only puts it away.
    await a.press("id:idea-talk-0001");
    expect(a.shows("id:page-idea")).toBe(false);

    await a.drag("id:idea-talk-0002", { x: -120, y: 0 });
    await a.press("id:idea-delete-talk-0002");
    await a.waitFor("id:idea-dropped");
    expect(a.shows("id:idea-talk-0002")).toBe(false);
    await a.waitUntil(() => posts.length === 1);
    expect(posts[0]).toEqual({ id: "talk-0002", ops: [{ op: "drop" }] });
    await a.press("id:note-action");
    await a.waitFor("id:idea-talk-0002");
    await a.waitUntil(() => posts.length === 2);
    expect(posts[1]).toEqual({ id: "talk-0002", ops: [{ op: "back" }] });
    expect(a.shows("id:idea-dropped")).toBe(false);

    await a.drag("id:idea-talk-0003", { x: -120, y: 0 });
    await a.press("id:idea-delete-talk-0003");
    await a.waitFor("id:idea-dropped");
    await a.clock!.runFor(6100);
    expect([a.shows("id:idea-dropped"), a.shows("id:idea-talk-0003")]).toEqual([false, false]);
  });

  test("a small slow drag, or one to the right, uncovers nothing: the next press opens the talk", async () => {
    for (const x of [-20, 90]) {
      const { a } = await listed();
      await a.waitFor("id:idea-talk-0001");
      const to = (dx: number) => ({ type: "move" as const, position: { x: 180 + dx, y: 40 } });
      await a.touch([{ id: 1, actions: [{ type: "down", target: "id:idea-talk-0001", position: { x: 180, y: 40 } }, to(x / 2), to(x), { type: "pause", duration: 400 }, to(x), { type: "up" }] }]);
      await a.clock!.runFor(500);
      expect(a.shows("id:page-idea")).toBe(false);
      await a.press("id:idea-talk-0001");
      await a.waitFor("id:page-idea");
    }
  });

  test("a screen reader deletes without a swipe, and hears what a talk is about", async () => {
    const { a, posts } = await listed();
    await a.waitFor("id:idea-talk-0002");
    const row = a.accessibility("id:idea-talk-0002")!;
    expect(row.label).toContain("Talk 2");
    expect(row.label).toContain("T-0007");
    expect(row.label).toContain("steps");
    expect(a.accessibility("id:idea-delete-talk-0002")!.label).toBe("Delete “Talk 2”");
    await a.press("id:idea-delete-talk-0002");
    await a.waitUntil(() => posts.length === 1);
  });

  test("a delete that does not arrive brings the row back and says so, until one does", async () => {
    let ok = false;
    const { a } = await listed({ post: () => (ok ? { body: { ok: true, rev: 5 } } : { status: 503, body: {} }) });
    await a.waitFor("id:idea-talk-0001");
    await a.press("id:idea-delete-talk-0001");
    await a.waitFor("id:ideas-error");
    expect([a.shows("id:idea-talk-0001"), a.shows("id:idea-dropped")]).toEqual([true, false]);
    ok = true;
    await a.clock!.runFor(600);
    await a.press("id:idea-delete-talk-0001");
    await a.clock!.runFor(600);
    expect([a.shows("id:idea-talk-0001"), a.shows("id:ideas-error")]).toEqual([false, false]);
  });

  test("none yet, a list that cannot be read, and a server without it", async () => {
    const none = await listed({ ideas: () => ({ body: { ideas: [] } }) });
    await none.a.waitFor("id:ideas-none");
    expect([none.a.shows("id:idea-type"), none.a.shows("id:idea-call")]).toEqual([true, false]);
    await none.a.press("id:idea-type");
    await none.a.waitFor("id:page-idea");

    let ok = false;
    const down = await listed({ ideas: () => (ok ? three() : { status: 500, body: {} }) });
    await down.a.waitFor("id:ideas-error");
    ok = true;
    await down.a.press("id:ideas-error >> role:button");
    await down.a.waitFor("id:idea-talk-0001");
    expect(down.a.shows("id:ideas-error")).toBe(false);

    const old = await listed({ ideas: () => ({ status: 404, body: {} }) });
    await old.a.waitFor("id:ideas-error >> text:/doesn’t have this yet/");
  });

  test("a fleet without it has no way there", async () => {
    for (const s of [status, { ...on, hub: { online: true, asks: true } }]) {
      const { a } = await app(phone, { status: s });
      await a.waitFor("id:tab-noob");
      await a.press("id:tab-noob");
      await a.waitFor("id:nav-chat");
      expect(a.shows("id:nav-ideas")).toBe(false);
    }
  });
});

describe("the talks in a window", () => {
  test("the bin shows under the pointer and for the keyboard", async () => {
    const { a, posts } = await app(wide);
    await go(a, "ideas");
    await a.waitFor("id:idea-talk-0001");
    const seen = () => a.viewStyle("id:idea-delete-talk-0001")!.effectiveOpacity;
    expect(seen()).toBe(0);
    await a.hover("id:idea-row-talk-0001");
    expect(seen()).toBe(1);
    await a.hover("id:idea-row-talk-0003");
    expect(seen()).toBe(0);
    for (let i = 0; i < 40 && seen() === 0; i++) await a.keyboard.press("Tab");
    expect(seen()).toBe(1);
    await a.keyboard.press("Enter");
    await a.waitUntil(() => posts.length === 1);
    expect(posts[0]).toEqual({ id: "talk-0001", ops: [{ op: "drop" }] });
    expect(a.shows("id:page-idea")).toBe(false);
    // The row below is under the pointer now: a second press right away does nothing, a later one deletes it.
    await a.press("id:idea-delete-talk-0002");
    expect(a.shows("id:idea-talk-0002")).toBe(true);
    await a.clock!.runFor(600);
    await a.press("id:idea-delete-talk-0002");
    await a.waitUntil(() => posts.length === 2);
  });

  test("the sidebar and the search lead there, unless the fleet has none", async () => {
    for (const has of [true, false]) {
      const { a } = await app(wide, { status: has ? on : status });
      await a.waitFor("id:sidebar");
      expect(a.shows("id:nav-ideas")).toBe(has);
      await a.press("id:search");
      await a.waitFor("id:search-field");
      await a.type("id:search-field", "ideas");
      await a.clock!.runFor(400);
      expect(a.shows("id:hit-page:ideas")).toBe(has);
    }
  });

  test("so does the menu", () => {
    const go = (ideas?: boolean) => JSON.stringify(appMenu({ ideas } as MenuChat, {} as MenuApp));
    expect([go(true).includes('"Ideas"'), go(false).includes('"Ideas"'), go().includes('"Ideas"')]).toEqual([true, false, false]);
  });

  test("the browser opens on the talk that a desktop app hands over, once", async () => {
    const at = async (page: object) => (await open("./App.tsx", { ...wide, platform: "web", host: { handlers: { page: { origin: URL, ...page } } }, network: { ...hub([]), [`GET ${URL}/api/status`]: { body: on }, [`GET ${URL}/api/ideas`]: three, [`GET ${URL}/api/ideas/get?*`]: { body: full() } } }));
    const a = await at({ idea: "talk-0001" });
    await a.waitFor("id:page-idea");
    await go(a, "today");
    await a.clock!.runFor(1000);
    expect(a.shows("id:page-idea")).toBe(false);
    const wrong = await at({ idea: "../nowhere" });
    await wrong.waitFor("id:sidebar");
    await wrong.clock!.runFor(1000);
    expect(wrong.shows("id:page-idea")).toBe(false);
  });
});

// ---------------------------------------------------------------- what is kept on the device

type State = { rows: string[] | null; error: string | null; dropped?: string; waiting: string[] };
type TalkState = { id: string; rev?: number; lines?: string[]; cards?: number; now?: number; plan?: string; task?: string; failed?: string; error: string | null; busy: string; unsent: string[] };
const T1 = "talk-0001";
const line = (id: string, text: string, who: "me" | "noob" = "noob", when = at(0)) => ({ op: "said" as const, line: { id: `line-000${id}`, at: when, who, text } });
/** A talk with one question and its answer. */
const full = (id = T1): Idea => applyIdea(applyIdea(newIdea(id, at(90)), [line("1", "How?", "me", at(80))], at(80)), [line("2", "Like this.", "noob", at(79))], at(79));

async function store(over: { talks?: Idea[]; clock?: object } = {}) {
  const talks = new Map((over.talks ?? [full()]).map((x) => [x.id, x])), posts: { id: string; ops: OwnerOp[] }[] = [];
  const net = { up: true, /** The request arrives, its answer does not. */ lost: false, delay: 0, listed: 200 };
  const a = await open("./ideas-store.fixture.tsx", { ...phone, network: {
    "GET https://hub.test/api/ideas": () => (net.up ? { status: net.listed, delay: net.delay, body: { ideas: [...talks.values()].map(headOf) } } : { error: "offline" }),
    "GET https://hub.test/api/ideas/get?*": (r: { url: string }) => { const x = talks.get(r.url.split("id=")[1]!); return !net.up ? { error: "offline" } : x ? { body: x, delay: net.delay } : { status: 404, body: {} }; },
    "POST https://hub.test/api/ideas": (r: { body?: string | null }) => {
      if (!net.up) return { error: "offline" };
      const b = JSON.parse(r.body!) as { id: string; ops: OwnerOp[] };
      posts.push(b);
      const x = keep(b.id, b.ops);
      return net.lost ? { error: "reset" } : { body: { ok: true, rev: x.rev }, delay: net.delay };
    },
  } });
  const keep = (id: string, ops: IdeaOp[]) => { const x = applyIdea(talks.get(id) ?? newIdea(id, at(0)), ops, at(0)); talks.set(id, x); return x; };
  const state = <S,>(name: string) => JSON.parse(a.texts(`id:${name}`)[0] ?? "null") as S;
  return {
    a, posts, net, talks, keep,
    list: () => state<State>("list"), talk: () => state<TalkState>("talk"),
    act: (what: string, more: { id?: string; text?: string; pick?: Picked } = {}) => a.host.send("do", { what, ...more }),
    /** The primary says something: the server keeps it, and this device hears of it unless `silent`. */
    hears: async (ops: HostOp[], o: { id?: string; silent?: boolean } = {}) => {
      const id = o.id ?? T1, was = talks.get(id)?.rev ?? 0, x = keep(id, ops);
      if (!o.silent) await a.host.send("frame", { id, ...(x.rev !== was ? { rev: x.rev } : {}), at: at(0), ops });
    },
    reads: (path = "/get") => a.requests().filter((r) => r.method === "GET" && (path === "/get" ? r.url.includes("/get") : !r.url.includes("/get"))).length,
  };
}
const until = (s: Awaited<ReturnType<typeof store>>, ok: () => boolean) => s.a.waitUntil(ok);

describe("a talk on this device", () => {
  test("is read once and then follows the frames; one that was missed makes it read again, an old one does nothing", async () => {
    const s = await store();
    await s.act("show", { id: T1 });
    await until(s, () => s.talk()?.rev === 2);
    expect(s.talk().lines).toEqual(["How?", "Like this."]);
    await s.hears([line("3", "One more thing.")]);
    expect([s.talk().rev, s.talk().lines!.length, s.reads()]).toEqual([3, 3, 1]);
    await s.a.host.send("frame", { id: T1, rev: 3, at: at(0), ops: [line("9", "Old")] });
    expect(s.talk().lines!.length).toBe(3);
    await s.hears([line("4", "Missed.")], { silent: true });
    await s.hears([line("5", "Heard.")]);
    await until(s, () => s.talk().rev === 5);
    expect([s.talk().lines, s.reads()]).toEqual([["How?", "Like this.", "One more thing.", "Missed.", "Heard."], 2]);
    await s.a.clock!.runFor(20 * 60_000);
    expect(s.a.requests().length).toBe(2); // nothing asks by the clock
  });

  test("a card this app cannot draw is left out, and the one to look at stays the same", async () => {
    const s = await store(), card = { type: "flow", items: [{ label: "One" }, { label: "Two" }] };
    await s.act("show", { id: T1 });
    await until(s, () => s.talk()?.rev === 2);
    await s.hears([{ op: "cards", cards: [{ type: "hologram" }, card, card] as never, now: 2 }]);
    expect([s.talk().cards, s.talk().now]).toEqual([2, 1]);
  });

  test("words show at once, leave in their order, and think until the answer", async () => {
    const s = await store();
    s.net.delay = 300;
    await s.act("show", { id: "new" });
    expect(s.talk()).toMatchObject({ rev: 0, lines: [], error: null, busy: "" });
    await s.act("say", { text: " First " });
    await s.act("say", { text: "Second" });
    expect([s.talk().unsent, s.talk().busy]).toEqual([["First", "Second"], "think"]);
    await until(s, () => s.posts.length === 2);
    await until(s, () => s.talk().unsent.length === 0);
    expect(s.posts.map((p) => p.ops.map((o) => (o.op === "say" ? o.line.text : o.op)))).toEqual([["First"], ["Second"]]);
    expect([s.talk().lines, s.talk().busy, s.reads()]).toEqual([["First", "Second"], "think", 0]);
    await s.hears([line("7", "Yes.")], { id: s.talk().id });
    expect([s.talk().busy, s.talk().lines!.at(-1)]).toEqual(["", "Yes."]);
  });

  test("a long text is broken where it has an end, into lines the server takes whole", async () => {
    const s = await store(), said = async (text: string) => {
      const from = s.posts.length;
      await s.act("say", { text });
      await until(s, () => s.posts.length > from && s.talk().unsent.length === 0);
      const lines = s.posts.slice(from).flatMap((p) => p.ops).map((o) => (o.op === "say" ? o.line.text : ""));
      expect(s.posts.length).toBe(from + 1); // one request, however many lines
      expect(lines.filter((l) => !l || l.length > LINE_MAX || l !== l.trim())).toEqual([]);
      return lines;
    };
    await s.act("show", { id: "new" });
    const words = (n: number) => "word ".repeat(Math.ceil(n / 5)).slice(0, n - 1) + "x", ends = async (text: string) => (await said(text)).map((l) => l.length);
    // the best end there is, though a lesser one comes later
    expect(await ends(`${words(3200)}\n\n${words(300)}\n${words(200)}. ${words(3000)}`)).toEqual([3200, 3503]);
    expect(await ends(`${words(3500)}\n${words(200)}. ${words(3000)}`)).toEqual([3500, 3202]);
    expect(await ends(`${words(3500)}. ${words(3000)}`)).toEqual([3501, 3000]);
    expect(await ends(`${"字".repeat(3600)}。”${"字".repeat(3000)}`)).toEqual([3602, 3000]);
    // a dot in a number is none, and one far back is not looked for
    expect(await ends(`${words(2000)}\n\n${words(1700)} 0.25 ${"y".repeat(1000)}`)).toEqual([3707, 1000]);
    // the limit itself is an end; nothing to go by: a cut, but not through a character
    expect(await ends(`${"z".repeat(LINE_MAX)} end`)).toEqual([LINE_MAX, 3]);
    expect(await ends(`a${"😀".repeat(2500)}`)).toEqual([3999, 1002]);
    const text = `${words(3900)}\n\n`.repeat(3);
    expect((await said(text)).join("\n\n")).toBe(text.trim());
  });

  test("a line that did not leave holds the next ones back, and all go with the next try", async () => {
    const s = await store();
    await s.act("show", { id: T1 });
    await until(s, () => s.talk()?.rev === 2);
    s.net.up = false;
    await s.act("say", { text: "First" });
    await until(s, () => s.talk().unsent[0] === "First failed");
    expect(s.talk().busy).toBe("");
    s.net.up = true;
    await s.act("again");
    await until(s, () => s.talk().unsent.length === 0);
    expect([s.talk().lines!.at(-1), s.talk().busy]).toEqual(["First", "think"]);
  });

  test("a line takes the model picked for it along, every part of it, also when it is sent again", async () => {
    const s = await store(), pick = { model: "claude:claude-sonnet-5-6", effort: "high" } as const;
    const lines = () => s.posts.flatMap((p) => p.ops).map((o) => o.op === "say" && [o.line.text.length, o.line.model, o.line.effort]);
    await s.act("show", { id: T1 });
    await until(s, () => s.talk()?.rev === 2);
    s.net.up = false;
    await s.act("say", { text: "z".repeat(LINE_MAX + 5), pick });
    await until(s, () => !!s.talk().unsent[0]?.endsWith(" failed"));
    s.net.up = true;
    await s.act("again");
    await until(s, () => s.talk().unsent.length === 0);
    expect(lines()).toEqual([[LINE_MAX, pick.model, "high"], [5, pick.model, "high"]]);
    await s.act("say", { text: "And?" }); // nothing picked: no such fields at all
    await until(s, () => lines().length === 3);
    expect(Object.keys((s.posts.at(-1)!.ops[0] as { line: object }).line).sort()).toEqual(["id", "text"]);
  });

  test("a new talk is the same one until something of it has arrived", async () => {
    const s = await store();
    s.net.up = false;
    await s.act("show", { id: "new" });
    await until(s, () => !!s.talk());
    const id = s.talk().id;
    await s.act("say", { text: "First" });
    await until(s, () => s.talk().unsent[0] === "First failed");
    await s.a.host.send("look");
    expect(s.list().waiting).toEqual(["First"]);
    await s.act("show", { id: T1 });
    await s.act("show", { id: "new" });
    await until(s, () => s.talk().id === id);
    expect(s.talk().unsent).toEqual(["First failed"]);
    s.net.up = true;
    await s.act("again");
    await until(s, () => s.posts.length === 1);
    await s.a.host.send("look");
    await until(s, () => !s.list().waiting.length);
    await s.a.host.send("frame", { id, rev: 1, at: at(0), ops: s.posts[0].ops });
    await until(s, () => s.talk().unsent.length === 0);
    await s.act("show", { id: "new" });
    await until(s, () => s.talk().id !== id);
  });

  test("a line whose answer got lost is sent again under the same id, and is there once", async () => {
    const s = await store();
    await s.act("show", { id: T1 });
    await until(s, () => s.talk()?.rev === 2);
    s.net.lost = true;
    await s.act("say", { text: "Once" });
    await until(s, () => s.talk().unsent[0] === "Once failed");
    s.net.lost = false;
    await s.act("again");
    await until(s, () => s.posts.length === 2);
    const ids = s.posts.map((p) => (p.ops[0] as { line: { id: string } }).line.id);
    expect(ids[0]).toBe(ids[1]);
    await until(s, () => s.talk().unsent.length === 0);
    expect(s.talk().lines).toEqual(["How?", "Like this.", "Once"]);
  });

  test("the answer may come before the request is done", async () => {
    const s = await store();
    await s.act("show", { id: T1 });
    await until(s, () => s.talk()?.rev === 2);
    s.net.delay = 1000;
    await s.act("say", { text: "Quick?" });
    await until(s, () => s.posts.length === 1);
    await s.a.host.send("frame", { id: T1, rev: 3, at: at(0), ops: s.posts[0].ops });
    await s.hears([line("8", "Quick.")]);
    expect([s.talk().busy, s.talk().unsent, s.talk().lines!.slice(-2)]).toEqual(["", [], ["Quick?", "Quick."]]);
    await s.a.clock!.runFor(1500);
    expect([s.talk().busy, s.talk().rev, s.reads()]).toEqual(["", 4, 1]);
  });

  test("thinking ends by itself, by a failure, and goes on in a talk opened right after a question", async () => {
    const s = await store({ talks: [applyIdea(newIdea(T1, at(3)), [line("1", "Still there?", "me", at(2))], at(2))] });
    await s.act("show", { id: T1 });
    await until(s, () => s.talk()?.busy === "think");
    await s.a.clock!.runFor(3 * 60_000 + 1000);
    expect(s.talk().busy).toBe("");
    await s.act("say", { text: "Hello?" });
    await s.hears([{ op: "busy", busy: "look" }]);
    await s.hears([{ op: "said", line: { ...line("8", "Let me look.").line, spoken: true } }]);
    expect(s.talk().busy).toBe("look"); // on a call it speaks while it looks
    await s.hears([{ op: "busy", busy: "think" }]);
    await s.hears([{ op: "said", line: { ...line("9", "Here it is.").line, spoken: true } }]);
    expect(s.talk().busy).toBe("");
    await until(s, () => s.talk().unsent.length === 0);
    await s.hears([{ op: "failed", text: "No answer" }]);
    expect([s.talk().busy, s.talk().failed]).toEqual(["", "No answer"]);
  });

  test("the socket is back: only what is on the screen is read again", async () => {
    const s = await store({ talks: [full(), full("talk-0002")] });
    await s.act("list");
    await s.act("show", { id: "talk-0002" });
    await until(s, () => s.talk()?.id === "talk-0002" && s.talk().rev === 2);
    await s.act("show", { id: T1 });
    await until(s, () => s.talk()?.id === T1 && s.talk().rev === 2);
    const before = s.a.requests().length;
    await s.hears([line("6", "While away.")], { silent: true });
    await s.a.host.send("opened");
    await until(s, () => s.talk().rev === 3);
    expect(s.a.requests().slice(before).map((r) => r.url.split("/api")[1]).sort()).toEqual(["/ideas", `/ideas/get?id=${T1}`]);
    expect(s.list().rows![0]).toContain(`${T1} 3`);
    // The other one is read when it is opened again.
    await s.act("show", { id: "talk-0002" });
    await until(s, () => s.a.requests().length === before + 3);
  });

  test("one that is gone, and one that cannot be read", async () => {
    const s = await store({ talks: [] });
    await s.act("show", { id: "talk-0404" });
    await until(s, () => !!s.talk()?.error);
    expect(s.talk().error).toBe("This talk is no longer there");
  });
});

describe("a plan", () => {
  const plan: HostOp = { op: "planned", plan: { title: "A page", detail: "", steps: ["Write it"] } };
  const planned = async () => { const s = await store({ talks: [applyIdea(full(), [plan], at(1))] }); await s.act("show", { id: T1 }); await until(s, () => s.talk()?.plan === "A page"); return s; };

  test("is handed over with a press, unless it is taken back", async () => {
    const s = await planned();
    await s.act("give");
    await s.act("give");
    await until(s, () => s.posts.length === 1);
    expect([s.posts[0].ops, s.talk().busy]).toEqual([[{ op: "give" }], "give"]);
    await s.act("stop");
    await until(s, () => s.posts.length === 2);
    expect([s.posts[1].ops, s.talk().busy, s.talk().task]).toEqual([[{ op: "stop" }], "", undefined]);
    await s.act("give");
    await s.hears([{ op: "given", task: "T-0042" }]);
    expect([s.talk().task, s.talk().busy]).toEqual(["T-0042", ""]);
  });

  test("the primary hands it over by itself when the owner said so; a press that did not leave says that", async () => {
    const s = await planned();
    await s.hears([{ op: "busy", busy: "give" }]);
    expect(s.talk().busy).toBe("give");
    await s.act("stop");
    await until(s, () => s.posts.length === 1);
    s.net.up = false;
    await s.act("give");
    await until(s, () => !!s.talk().failed);
    expect([s.talk().failed, s.talk().busy]).toEqual(["Not sent. Try again.", ""]);
  });
});

describe("the list on this device", () => {
  test("follows the frames without asking", async () => {
    const s = await store({ talks: [full(), full("talk-0002")] });
    await s.act("list");
    await until(s, () => s.list().rows?.length === 2);
    await s.hears([line("3", "More.")], { id: "talk-0002" });
    expect(s.list().rows).toEqual(["talk-0002 3 How?", `${T1} 2 How?`]);
    await s.hears([{ op: "given", task: "T-0009" }], { id: "talk-0002" });
    await s.hears([line("1", "New one", "me")], { id: "talk-0003" });
    expect(s.list().rows).toEqual(["talk-0003 1 New one", "talk-0002 4 How? T-0009", `${T1} 2 How?`]);
    await s.a.host.send("frame", { id: T1, rev: 3, at: at(0), ops: [{ op: "drop" }] });
    expect(s.list().rows!.length).toBe(2);
    expect(s.reads("list")).toBe(1);
  });

  test("a frame that comes while it is being read is not lost", async () => {
    const s = await store();
    s.net.delay = 500;
    await s.act("list");
    await s.hears([line("1", "Meanwhile", "me")], { id: "talk-0009" });
    s.talks.delete("talk-0009");
    await until(s, () => s.list().rows !== null);
    expect(s.list().rows!.sort()).toEqual([`${T1} 2 How?`, "talk-0009 1 Meanwhile"].sort());
  });

  test("taken back before the delete was answered: the row stays, and the server hears both in their order", async () => {
    const s = await store();
    await s.act("list");
    await until(s, () => s.list().rows?.length === 1);
    s.net.delay = 800;
    await s.act("drop", { id: T1 });
    expect([s.list().rows, s.list().dropped]).toEqual([[], T1]);
    await s.act("back");
    expect([s.list().rows!.length, s.list().dropped]).toEqual([1, undefined]);
    await s.a.clock!.runFor(2500);
    await until(s, () => s.posts.length === 2);
    expect(s.posts.flatMap((p) => p.ops.map((o) => o.op))).toEqual(["drop", "back"]);
    await s.a.clock!.runFor(8000);
    expect(s.list().rows!.length).toBe(1);
  });

  test("a delete that did not arrive, and one that could not be taken back", async () => {
    const s = await store();
    await s.act("list");
    await until(s, () => s.list().rows?.length === 1);
    s.net.up = false;
    await s.act("drop", { id: T1 });
    await until(s, () => !!s.list().error);
    expect([s.list().rows!.length, s.list().dropped, s.list().error]).toEqual([1, undefined, "Not deleted: can’t reach the server"]);
    s.net.up = true;
    await s.act("drop", { id: T1 });
    await until(s, () => s.posts.length === 1);
    s.net.up = false;
    await s.act("back");
    await until(s, () => s.list().error === "Not brought back: can’t reach the server");
    expect([s.list().rows, s.list().dropped]).toEqual([[], T1]);
  });
});
