// What a talk is and how it changes (app/ideas.ts): the server, the demo, the app and the primary all keep it by these rules.
import { describe, expect, test } from "bun:test";
import type { Block } from "../app/blocks";
import { applyIdea, CARDS_MAX, headOf, type HostOp, type Idea, type IdeaOp, isForHost, isKept, LINE_MAX, newIdea, readCards, readOps, SDP_MAX, unanswered } from "../app/ideas";

const AT = "2026-01-02T10:00:00.000Z", LATER = "2026-01-02T10:05:00.000Z";
const say = (id = "line-0001", text = "Hello") => ({ op: "say", line: { id, text } }) as const;
const said = (id = "line-0002", text = "Yes", over = {}) => ({ op: "said", line: { id, at: AT, who: "noob", text, ...over } }) as const;
const flow = (n = 0): Block => ({ type: "flow", title: `Card ${n}`, items: [{ label: "One" }, { label: "Two" }] });
const own: Block = { type: "ideas", items: [{ label: "Mine", points: ["Keep this"] }] };
const plan = { title: "A page", detail: "What it is for", steps: ["Write it", "Show it"] };
const talk = (...ops: IdeaOp[]): Idea => applyIdea(newIdea("talk-0001", AT), ops, AT);

describe("what each side may send", () => {
  test("the owner's changes, and nothing of the primary's", () => {
    const call = { op: "call", call: "call-0001", sdp: "v=0\r\n" }, mine = [say(), { op: "stop" }, { op: "give" }, { op: "drop" }, { op: "back" }, call, { op: "hang", call: "call-0001" }];
    expect(readOps(mine, "owner")).toEqual(mine as IdeaOp[]);
    for (const op of [said(), { op: "cards", cards: [], now: 0 }, { op: "planned", plan }, { op: "given", task: "T-0001" }, { op: "failed", text: "No" }, { op: "busy", busy: "" }, { op: "answer", call: "call-0001", sdp: "v=0" }, { op: "over", call: "call-0001" }]) {
      expect(readOps([op], "owner")).toBeNull();
      expect(readOps([op], "host")).toEqual([op as IdeaOp]);
    }
    for (const op of mine) expect(readOps([op], "host")).toBeNull();
  });

  test("one that is not in order refuses the whole request", () => {
    expect(readOps([say(), { op: "say", line: { id: "x", text: "Too short an id" } }], "owner")).toBeNull();
    expect(readOps([said(), { op: "given", task: "../T-0001" }], "host")).toBeNull();
    for (const v of [null, {}, "say", [], [null], [[]], [{}], [{ op: "toString" }], [{ op: "__proto__" }], Array(41).fill({ op: "stop" })]) {
      expect(readOps(v, "owner")).toBeNull();
      expect(readOps(v, "host")).toBeNull();
    }
    expect(readOps(Array(40).fill({ op: "stop" }), "owner")).toHaveLength(40);
  });

  test("a line of the owner's: its id and its words, no more", () => {
    expect(readOps([{ op: "say", line: { id: "line-0001", text: "  Hi  ", who: "noob", at: AT, spoken: true }, extra: 1 }], "owner")).toEqual([say("line-0001", "Hi")]);
    for (const line of [undefined, { id: "line-0001" }, { id: "line-0001", text: " \n " }, { id: "line-0001", text: 5 }, { id: "line 0001", text: "x" }, { id: "a".repeat(65), text: "x" }, { id: ["line-0001"], text: "x" }]) {
      expect(readOps([{ op: "say", line }], "owner")).toBeNull();
    }
    expect((readOps([say("line-0001", "y".repeat(LINE_MAX + 50))], "owner")![0] as { line: { text: string } }).line.text).toHaveLength(LINE_MAX);
  });

  test("a call: an offer of a sane size", () => {
    const offer = (sdp: unknown, call: unknown = "call-0001") => readOps([{ op: "call", call, sdp }], "owner");
    expect(offer(`v=0${"a".repeat(SDP_MAX - 3)}`)).not.toBeNull();
    for (const bad of [offer(`v=0${"a".repeat(SDP_MAX)}`), offer("hello"), offer(5), offer("v=0", "x"), offer("v=0", null)]) expect(bad).toBeNull();
    expect(readOps([{ op: "answer", call: "call-0001", sdp: "a".repeat(SDP_MAX + 1) }], "host")).toBeNull();
  });

  test("the primary's: what is out of bounds is cut or refused", () => {
    const one = (op: object) => readOps([op], "host")?.[0];
    expect(one({ op: "said", line: { id: "line-0001", at: "yesterday", who: "noob", text: "x" } })).toBeUndefined();
    expect(one({ op: "said", line: { id: "line-0001", at: AT, who: "somebody", text: "x", spoken: "yes" } })).toEqual(said("line-0001", "x"));
    expect(one({ op: "cards", cards: [flow(1), flow(2)], now: 9, title: "t".repeat(80) })).toEqual({ op: "cards", cards: [flow(1), flow(2)], now: 1, title: "t".repeat(60) });
    for (const now of [-3, Number.NaN, "x", undefined, null]) expect(one({ op: "cards", cards: [flow()], now })).toEqual({ op: "cards", cards: [flow()], now: 0 });
    expect(one({ op: "cards", cards: [{ ...flow(), turn: "line-0001" }, { type: "no" }, { ...flow(), turn: "<b>" }], now: 0 })).toEqual({ op: "cards", cards: [{ ...flow(), turn: "line-0001" }, flow()], now: 0 });
    expect(one({ op: "cards", cards: "none" })).toEqual({ op: "cards", cards: [], now: 0 });
    expect(one({ op: "planned", plan: { ...plan, steps: ["", 5, ...Array(20).fill("Step")], repo: "", extra: true } })).toEqual({ op: "planned", plan: { ...plan, steps: Array(12).fill("Step") } });
    for (const bad of [{ ...plan, steps: [] }, { ...plan, title: "" }, null]) expect(one({ op: "planned", plan: bad })).toBeUndefined();
    expect(one({ op: "busy", busy: "asleep" })).toEqual({ op: "busy", busy: "" });
    for (const task of ["T-H0001", "T-0001"]) expect(one({ op: "given", task })).toEqual({ op: "given", task });
  });

  test("what is kept, and what the primary has to hear of", () => {
    const all = ["say", "stop", "give", "drop", "back", "call", "hang", "said", "cards", "planned", "given", "failed", "busy", "answer", "over"].map((op) => ({ op }) as IdeaOp);
    expect(all.filter(isKept).map((o) => o.op)).toEqual(["say", "drop", "back", "said", "cards", "planned", "given", "failed"]);
    expect(all.filter(isForHost).map((o) => o.op)).toEqual(["say", "stop", "give", "drop", "back", "call", "hang"]);
  });
});

describe("cards", () => {
  test("only those that can be drawn, and none that belong to the chat", () => {
    expect(readCards([flow(1), null, 5, { type: "hologram" }, { type: "flow", items: "x" }, { type: "next", items: [{ label: "Go", do: "x" }] }, own])).toEqual([flow(1), own]);
    for (const v of [null, {}, "x", 5]) expect(readCards(v)).toEqual([]);
  });

  test("the first ones make room for later ones, except the owner's ideas", () => {
    const cards = readCards([own, ...Array.from({ length: CARDS_MAX + 5 }, (_, i) => flow(i))]);
    expect(cards).toHaveLength(CARDS_MAX);
    expect([cards[0].type, cards[1], cards.at(-1)]).toEqual(["ideas", flow(6), flow(CARDS_MAX + 4)]);
    expect(readCards(Array(CARDS_MAX + 3).fill(own))).toHaveLength(CARDS_MAX);
  });
});

describe("a change", () => {
  test("the same line twice is there once, and changes nothing the second time", () => {
    const x = talk(say());
    expect(x).toMatchObject({ rev: 1, title: "Hello", lines: [{ id: "line-0001", at: AT, who: "me", text: "Hello" }] });
    expect(applyIdea(x, [say()], LATER)).toBe(x);
    expect(applyIdea(x, [say(), say("line-0003", "More")], LATER)).toMatchObject({ rev: 2, at: LATER, lines: [{ text: "Hello" }, { text: "More", at: LATER }] });
    expect(talk(say(), say()).lines).toHaveLength(1);
  });

  test("what only passes changes nothing; what is kept moves `rev` by one for a whole request", () => {
    const x = talk(say());
    expect(applyIdea(x, [{ op: "busy", busy: "think" }, { op: "stop" }, { op: "give" }, { op: "hang", call: "call-0001" }], LATER)).toBe(x);
    const y = applyIdea(x, [said(), { op: "cards", cards: [flow()], now: 0, title: "Better title" }], LATER);
    expect(y).toMatchObject({ rev: 2, title: "Better title", cards: [flow()] });
    expect(applyIdea(y, [{ op: "cards", cards: [], now: 0 }], LATER)).toMatchObject({ rev: 3, title: "Better title", at: LATER });
    expect(x).toMatchObject({ rev: 1, cards: [] }); // the one before stays as it was
  });

  test("only words move a talk to the top of the list", () => {
    const x = talk(say());
    for (const op of [{ op: "cards", cards: [flow()], now: 0 }, { op: "planned", plan }, { op: "given", task: "T-0001" }, { op: "drop" }, { op: "back" }] as IdeaOp[]) expect(applyIdea(x, [op], LATER).at).toBe(AT);
    expect(applyIdea(x, [said()], LATER).at).toBe(LATER);
  });

  test("a failure goes with the next words, a new plan can be handed over again", () => {
    const failed = applyIdea(talk(say()), [{ op: "failed", text: "No answer" }], LATER);
    expect(failed.failed).toBe("No answer");
    expect(applyIdea(failed, [say("line-0003")], LATER).failed).toBeUndefined();
    const given = applyIdea(talk(say()), [{ op: "planned", plan }, { op: "given", task: "T-0001" }], LATER);
    expect(given.plans).toEqual([{ ...plan, turn: "line-0001", task: "T-0001" }]);
    // the one that became a task stays under its line, one that did not makes room
    const two = applyIdea(given, [{ op: "planned", plan }, { op: "planned", plan: { ...plan, title: "Another" } }], LATER);
    expect([two.plans.map((p) => [p.title, p.task]), headOf(two).task]).toEqual([[["A page", "T-0001"], ["Another", undefined]], "T-0001"]);
  });

  test("a long talk keeps its last words, a title is one short line", () => {
    const many = Array.from({ length: 1600 }, (_, i) => said(`line-${10_000 + i}`, `${i}`)) as HostOp[], x = talk(...many);
    expect([x.lines.length, x.lines[0].text, x.lines.at(-1)!.text]).toEqual([1500, "100", "1599"]);
    expect([...talk(say("line-0001", `One\n two ${"😀".repeat(40)}`)).title]).toHaveLength(24);
  });

  test("a question that came before the last answer still waits, and one from the call does not", () => {
    const ids = (x: Idea) => unanswered(x.lines).map((l) => l.id), answer = (id: string, re?: string) => ({ op: "said", line: { id, at: AT, who: "noob", text: "Yes.", ...(re ? { re } : {}) } }) as HostOp;
    const x = talk(say("line-0001"), say("line-0002"), answer("line-0003", "line-0001"));
    expect([ids(x), headOf(x).waits]).toEqual([["line-0002"], true]);
    expect(ids(applyIdea(x, [answer("line-0004", "line-0002")], AT))).toEqual([]);
    expect(ids(talk(say("line-0001"), answer("line-0002", "line-gone")))).toEqual([]); // the line it names is no longer kept
    const heard: HostOp = { op: "said", line: { id: "line-0009", at: AT, who: "me", text: "Said.", spoken: true } };
    expect([ids(talk(heard)), headOf(talk(heard)).waits]).toEqual([[], undefined]);
  });

  test("words from a call go before what was typed after them", () => {
    const spoken = (id: string, who: "me" | "noob", at: string): HostOp => ({ op: "said", line: { id, at, who, text: id, spoken: true } });
    const x = applyIdea(talk(spoken("line-0001", "noob", AT)), [say("line-0002")], "2026-01-01T00:00:10Z");
    const y = applyIdea(x, [spoken("line-0003", "me", "2026-01-01T00:00:05Z"), spoken("line-0004", "noob", "2026-01-01T00:00:12Z")], LATER);
    expect(y.lines.map((l) => l.id)).toEqual(["line-0001", "line-0003", "line-0002", "line-0004"]);
  });

  test("a row of the list", () => {
    const x = talk(say(), { op: "cards", cards: [flow(1), own, flow(2)], now: 0 });
    expect(headOf(x)).toEqual({ id: "talk-0001", rev: 1, title: "Hello", made: AT, at: AT, kinds: ["flow", "ideas"], waits: true });
    expect(headOf(applyIdea(x, [said(), { op: "planned", plan }, { op: "given", task: "T-0001" }], LATER))).toEqual({ id: "talk-0001", rev: 2, title: "Hello", made: AT, at: LATER, kinds: ["flow", "ideas"], task: "T-0001" });
  });
});
