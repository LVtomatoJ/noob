// The page of a talk and its cards on a phone and in a window, with the app's own store and a server the test plays (idea-page.fixture.tsx).
import { describe, expect, open, test } from "nsh/test";
import type { Scene } from "./idea-page.fixture";
import type { HostOp } from "./ideas";
import type { ModelChoice } from "./models";
import { go } from "./testing";

const PHONE = { platform: "ios", width: 402, height: 874 } as const, WINDOW = { platform: "macos", width: 1440, height: 900 } as const;
const BOTH = [["phone", PHONE], ["window", WINDOW]] as const;
type Sent = { op: string; line?: { id: string; text: string; model?: string; effort?: string } };

async function start(size: { platform: "ios" | "macos"; width: number; height: number }, scene: Scene, over: { reducedMotion?: boolean; line?: boolean } = {}) {
  const ops: Sent[] = [], opened: unknown[] = [];
  const app = await open("./idea-page.fixture.tsx", {
    ...size, ...over, clock: {}, storage: { scene: JSON.stringify(scene) },
    host: { handlers: { callReady: over.line !== false, callOffer: () => "v=0 mine", callAnswer: {}, callMute: {}, callEnd: {} } },
    network: {
      "POST https://hub.test/ops": (r: { body?: string | null }) => { ops.push(...JSON.parse(r.body!)); return { body: {} }; },
      "POST https://hub.test/open": (r: { body?: string | null }) => { opened.push(JSON.parse(r.body!)); return { body: {} }; },
    },
  });
  await app.waitUntil(() => app.shows("id:idea") || app.shows("id:call-status"));
  await app.wait(300);
  const primary = async (...o: HostOp[]) => { await app.host.send("primary", o); await app.wait(700); };
  /** The cards there are now, by kind; the last one is the new one. */
  const cards = async (...kinds: string[]) => { await app.host.send("cards", kinds); await app.wait(700); };
  const say = async (text: string) => { await app.type("id:idea-field", text); await app.press("id:idea-send"); await app.wait(400); };
  const box = (id: string) => { const l = app.layout(`id:${id}`); if (!l) throw new Error(`${id} is not there`); return l; };
  /** The card in the middle of the phone. */
  const front = () => Array.from({ length: 12 }, (_, i) => i).find((i) => app.shows(`id:idea-card-${i}`) && Math.abs(box(`idea-card-${i}`).x - 30) < 2);
  return { app, ops, opened, primary, cards, say, box, front };
}
const LONG: ModelChoice = { id: "agy:some-very-long-model-name-preview", name: "Some Very Long Model Name With Everything 12.5 Preview (Extended)", deep: true };
const CHAT: ModelChoice[] = [{ id: "claude:claude-haiku-5-5", name: "Haiku 5.5", fast: true }, { id: "claude:claude-opus-5-6", name: "Opus 5.6", deep: true }, { id: "claude:claude-sonnet-5-6", name: "Sonnet 5.6", deep: true, efforts: ["low", "high"], defaultEffort: "low" }, LONG];
/** A primary that takes a model with a line; the chat's own usual one is another. */
const MODELS = { chat: CHAT, ideas: { call: true, model: "claude:claude-opus-5-6" }, hub: { online: true, ideas: true, asks: true, effort: true } };
const noob = (text: string, id = "line-0100"): HostOp => ({ op: "said", line: { id, at: "2026-01-05T08:01:00Z", who: "noob", text } });

for (const [name, size] of BOTH) describe(`a talk in a ${name}`, () => {
  test("nothing said yet: the field has the keyboard and nothing else speaks", async () => {
    const { app, say, ops } = await start(size, { talk: "new" });
    expect(app.shows("id:idea-empty")).toBe(true);
    expect(app.texts().filter((t) => t.trim())).toEqual(["New idea"]);
    await app.keyboard.press("a"); // without a press on it first
    expect(app.value("id:idea-field")).toBe("a");
    await app.clear("id:idea-field");
    await say("A place to think");
    await app.waitUntil(() => ops.length === 1);
    expect(ops[0]).toMatchObject({ op: "say", line: { text: "A place to think" } });
    expect([app.shows("id:idea-empty"), app.value("id:idea-field")]).toEqual([false, ""]);
    expect(app.texts("id:idea-said")).toEqual(["A place to think"]);
  });

  test("says what Noob is at, and an answer that failed can be asked for again", async () => {
    const { app, primary, say, ops } = await start(size, { talk: "short" });
    await say("And what does it cost?");
    expect(app.shows("id:idea-busy >> text:Thinking…")).toBe(true);
    await primary({ op: "busy", busy: "look" });
    expect(app.shows("id:idea-busy >> text:Looking it up…")).toBe(true);
    await primary({ op: "failed", text: "The AI account has no room left until 18:00." });
    expect(app.shows("id:idea-busy")).toBe(false);
    expect(app.texts("id:idea-failed").join()).toContain("no room left until 18:00");
    await app.press("id:idea-failed >> text:Try again");
    await app.waitUntil(() => ops.filter((o) => o.op === "say").length === 2);
    expect(app.shows("id:idea-busy")).toBe(true);
    expect(app.texts("id:idea-said").filter((t) => t.includes("cost"))).toEqual(["And what does it cost?"]);
    await primary(noob("About ten rows a question."));
    expect([app.shows("id:idea-busy"), app.shows("id:idea-failed")]).toEqual([false, false]);
    expect(app.texts("id:idea-answer").at(-1)).toBe("About ten rows a question.");
  });

  test("who answers can be picked for this talk, goes along with each line, and goes back to the usual one", async () => {
    const { app, say, primary, ops } = await start(size, { talk: "short", status: MODELS });
    expect(app.accessibility("id:idea-model")!.label).toBe("Model: Opus 5.6");
    await say("One"); await primary(noob("Yes."));
    await app.press("id:idea-model"); await app.press("id:idea-model-claude:claude-sonnet-5-6"); await app.wait(300);
    expect([app.shows("id:idea-model-panel"), app.accessibility("id:idea-model")!.label]).toEqual([false, "Model: Sonnet 5.6"]);
    await say("Two"); await primary(noob("Yes.", "line-0101"));
    await app.press("id:idea-model"); await app.press("id:idea-model-effort"); await app.press("id:idea-model-effort-high"); await app.wait(300);
    await say("Three"); await primary({ op: "failed", text: "No room left." });
    await app.press("id:idea-failed >> text:Try again"); // with the same model
    await app.waitUntil(() => ops.length === 4);
    await primary(noob("Yes.", "line-0102"));
    await app.press("id:idea-model");
    expect(app.texts("id:idea-model-reset").join()).toContain("Follow default · Opus 5.6");
    await app.press("id:idea-model-reset"); await app.wait(300);
    await say("Four");
    await app.waitUntil(() => ops.length === 5);
    expect(ops.map((o) => [o.line!.text, o.line!.model, o.line!.effort])).toEqual([["One", undefined, undefined], ["Two", "claude:claude-sonnet-5-6", undefined], ["Three", "claude:claude-sonnet-5-6", "high"], ["Three", "claude:claude-sonnet-5-6", "high"], ["Four", undefined, undefined]]);
  });

  test("the picker has its own line above the field, however long the name, and is not there on an older primary", async () => {
    const { app, box } = await start(size, { talk: "short", status: { ...MODELS, ideas: { call: true, model: LONG.id } } }), at = box("idea-model"), field = box("idea-field");
    expect([at.x >= 0, at.x + at.width <= size.width, at.y + at.height <= field.y]).toEqual([true, true, true]);
    if (size === PHONE) expect(at.height).toBeGreaterThanOrEqual(44);
    await app.host.send("status", { ideas: { call: true } }); await app.wait(100);
    expect(app.shows("id:idea-model")).toBe(false);
    expect(box("idea-field").width).toBe(field.width); // the words have as much room with it as without
    await app.host.send("status", { ideas: MODELS.ideas, chat: [] }); await app.wait(100);
    expect(app.shows("id:idea-model")).toBe(false);
  });

  test("a miss after the answer asks for nothing by itself: no plan, no line said again", async () => {
    const { app, primary, ops } = await start(size, { talk: "short" });
    await primary({ op: "busy", busy: "look" }, { op: "failed", text: "No card this time." });
    expect([app.shows("id:idea-failed"), app.shows("text:Try again")]).toEqual([true, false]);
    // the owner had the last word, on a call: a hand-over that fails is not answered by saying it again
    await primary({ op: "said", line: { id: "line-0099", at: "2026-01-05T08:01:00Z", who: "me", text: "Fine, that is it.", spoken: true } }, { op: "planned", plan: { title: "Keep the draft", detail: "", steps: ["Look at it"] } });
    await app.press("id:idea-give");
    await app.waitUntil(() => ops.length === 1);
    expect([app.shows("text:Handing over…"), app.shows("id:idea-busy")]).toEqual([true, false]);
    await primary({ op: "failed", text: "Handing it over did not work." });
    expect([app.shows("text:Try again"), app.enabled("id:idea-give")]).toEqual([false, true]);
    expect(ops.map((o) => o.op)).toEqual(["give"]);
  });

  test("a line that did not leave says so and is sent again", async () => {
    const { app, say, ops } = await start(size, { talk: "short" });
    await app.host.send("refuses", true);
    await say("Can you hear me?");
    await app.waitFor("id:idea-unsent");
    expect(app.texts("id:idea-unsent").join()).toContain("Not sent");
    await app.host.send("refuses", false);
    await app.press("id:idea-unsent >> text:Try again");
    await app.waitUntil(() => ops.length === 1);
    await app.wait(300);
    expect([ops[0].line?.text, app.shows("id:idea-unsent"), app.count("id:idea-said")]).toEqual(["Can you hear me?", false, 2]);
  });

  test("a plan under the line it was laid out for, taken back while it is handed over, and each keeps its task", async () => {
    const { app, primary, ops, opened, box, say } = await start(size, { talk: "short" });
    const laid = (title: string): HostOp => ({ op: "planned", plan: { title, detail: "", steps: ["Look at how it is kept today", "Send it after typing stops"] } });
    await say("Go ahead then");
    await primary({ op: "busy", busy: "plan" });
    expect([app.shows("id:idea-busy >> text:Laying out the plan…"), app.shows("id:idea-stop")]).toEqual([true, true]);
    await primary(noob("Here is the plan. I am handing it over."), laid("Keep the draft"), { op: "busy", busy: "give" });
    expect(app.texts("id:idea-plan").join()).toContain("Keep the draft");
    expect([app.shows("text:Handing over…"), app.shows("id:idea-give"), app.shows("id:idea-busy")]).toEqual([true, false, false]);
    expect(box("idea-take-back").y + box("idea-take-back").height).toBeLessThanOrEqual(box("idea-field").y); // in sight at once
    await app.press("id:idea-take-back");
    await app.waitUntil(() => ops.some((o) => o.op === "stop"));
    expect([app.shows("text:Handing over…"), app.enabled("id:idea-give")]).toEqual([false, true]);
    await app.press("id:idea-give");
    await app.waitUntil(() => ops.some((o) => o.op === "give"));
    expect(app.shows("text:Handing over…")).toBe(true);
    await primary({ op: "given", task: "T-0116" });
    expect([app.shows("text:Handing over…"), app.shows("id:idea-give")]).toEqual([false, false]);
    // the next one in the same talk
    await say("And this as well");
    await primary(noob("Here is the plan."), laid("Another one"));
    expect([app.count("id:idea-plan"), app.count("id:idea-task"), app.count("id:idea-give")]).toEqual([2, 1, 1]);
    // how the task stands, as long as the status names it
    const row = () => app.texts("id:idea-task"), task = (state: string) => ({ id: "T-0116", title: "Keep the draft", agent: "", state });
    expect(row()).toEqual(["Handed over as T-0116"]);
    for (const [status, words] of [[{ active: [task("active")] }, "In progress"], [{ active: [task("inbox")] }, "Queued"], [{ active: [task("parked")] }, "Waiting on external result"], [{ active: [], recent: [task("failed")] }, "Failed"], [{ active: [], recent: [task("done")] }, "Done"], [{ active: [], recent: [] }, ""]] as const) {
      await app.host.send("status", status);
      await app.wait(100);
      expect(row()).toEqual([`Handed over as T-0116${words}`]);
    }
    await app.press("id:idea-task");
    await app.waitUntil(() => opened.length === 1);
    expect(opened).toEqual([{ name: "task", id: "T-0116" }]);
  });

  test("a long text of the owner's is folded, and opens and closes", async () => {
    const { app, primary, box } = await start(size, { talk: "short" }), id = "line-0050";
    const text = Array.from({ length: 60 }, (_, i) => `Point ${i + 1}: what was said about it in the meeting, and who takes it on.`).join("\n");
    await primary({ op: "said", line: { id, at: "2026-01-05T08:01:00Z", who: "me", text } }, noob("All of it."));
    expect(app.count(/* the short one has none */ "text:Show all")).toBe(1);
    expect(box(`fold-${id}`).height).toBeLessThanOrEqual(320);
    expect(box(`fold-${id}`).x + box(`fold-${id}`).width).toBeLessThanOrEqual(size.width);
    await app.press(`id:unfold-${id}`);
    await app.wait(300);
    expect(box(`fold-${id}`).height).toBeGreaterThan(1000);
    await app.press(`id:unfold-${id}`);
    await app.wait(300);
    expect(box(`fold-${id}`).height).toBeLessThanOrEqual(320);
  });

  test("with an empty field the key stops what is being answered; what is written goes along", async () => {
    const { app, say, ops, primary } = await start(size, { talk: "short" });
    await say("What does it cost?");
    await app.waitFor("id:idea-stop");
    await app.type("id:idea-field", "in a month");
    expect([app.shows("id:idea-stop"), app.enabled("id:idea-send")]).toEqual([false, true]);
    await app.press("id:idea-send");
    await app.waitUntil(() => ops.length === 2);
    await app.press("id:idea-stop");
    await app.waitUntil(() => ops.length === 3);
    await primary(noob("Stopped."), { op: "busy", busy: "" });
    expect([ops.map((o) => o.op), app.shows("id:idea-busy"), app.shows("id:idea-stop"), app.shows("id:idea-send")]).toEqual([["say", "say", "stop"], false, false, true]);
  });

  test("voice input while a question is answered: one stop key at a time, and it stops a plan being laid out as well", async () => {
    const { app, say, ops, primary } = await start(size, { talk: "short" });
    await say("Go and do it");
    await app.press("id:idea-dictate");
    expect([app.shows("label:Stop voice input"), app.shows("id:idea-stop")]).toEqual([true, false]);
    await app.press("id:idea-dictate");
    await primary({ op: "busy", busy: "plan" });
    await app.press("id:idea-stop");
    await app.waitUntil(() => ops.length === 2);
    expect(ops.map((o) => o.op)).toEqual(["say", "stop"]);
  });

  test("reads without a connection or with something older, and says why nothing can be sent", async () => {
    const t = await start(size, { talk: "long" }), why = () => t.app.texts("id:idea-why").join();
    await t.app.type("id:idea-field", "Half a thought");
    for (const [event, state, words] of [["offline", true, /No connection/], ["offline", false, /^$/], ["status", { hub: { online: true } }, /update the Worker/], ["status", { ideas: null, hub: { online: true, ideas: true } }, /primary can’t answer here yet/]] as const) {
      await t.app.host.send(event, state);
      await t.app.wait(100);
      expect(why()).toMatch(words);
      const free = String(words) === "/^$/";
      expect([t.app.enabled("id:idea-send"), t.app.value("id:idea-field"), t.app.shows("id:idea-answer")]).toEqual([free, "Half a thought", true]);
    }
    // away for a while: what is said waits for it
    await t.app.host.send("status", { ideas: { call: true }, hub: { online: false, ideas: true } });
    await t.app.wait(100);
    expect(why()).toMatch(/primary is offline/);
    await t.app.press("id:idea-send");
    await t.app.waitUntil(() => t.ops.length === 1);
  });

  test(size === PHONE ? "the return key makes a new line" : "the return key sends", async () => {
    const { app, ops } = await start(size, { talk: "short" });
    await app.type("id:idea-field", "And then?");
    await app.submit("id:idea-field");
    await app.wait(300);
    expect([ops.map((o) => o.line?.text), app.value("id:idea-field")?.trim()]).toEqual(size === PHONE ? [[], "And then?"] : [["And then?"], ""]);
  });

  test("the draft and the field stay: through the first card, and when the page is left", async () => {
    const { app, primary, cards } = await start(size, { talk: "empty" });
    await app.type("id:idea-field", "Half a though");
    await primary(noob("Go on."));
    await cards("flow");
    await app.keyboard.press("t"); // it still has the keyboard
    expect(app.value("id:idea-field")).toBe("Half a thought");
    await app.press("id:back");
    await app.press("id:return");
    await app.waitFor("id:idea-field");
    expect(app.value("id:idea-field")).toBe("Half a thought");
  });

  test("the call takes the place of the page and gives it back", async () => {
    const { app } = await start(size, { talk: "short" });
    await app.type("id:idea-field", "Half a thought");
    expect(app.shows("id:idea-call")).toBe(size === WINDOW); // on a phone what is written takes its room
    await app.clear("id:idea-field");
    await app.press("id:idea-call");
    await app.waitFor("id:call-hang-up");
    expect(app.shows("id:idea-field")).toBe(false);
    const other = size === PHONE ? WINDOW : PHONE; // a window made small or a phone unfolded
    await app.setViewport(other.width, other.height);
    await app.wait(300);
    expect([app.shows("id:call-hang-up"), [...app.host.calls(), ...app.host.posts()].filter((c) => c.name === "callEnd").length]).toEqual([true, 0]);
    await app.press("id:call-hang-up");
    await app.waitFor("id:idea-field");
  });

  test("a route asks for its call once, and only where there can be one", async () => {
    const { app } = await start(size, { talk: "short", call: true });
    await app.waitFor("id:call-hang-up");
    await app.press("id:call-hang-up");
    await app.waitFor("id:idea-field");
    await app.press("id:back");
    await app.press("id:return");
    await app.wait(500);
    expect([app.shows("id:idea-field"), app.shows("id:call-hang-up")]).toEqual([true, false]);
    const none = await start(size, { talk: "short", call: true, status: { ideas: { call: false } } });
    expect([none.app.shows("id:idea-field"), none.app.shows("id:idea-call")]).toEqual([true, false]);
  });

  if (size === WINDOW) test("an app without a line opens the talk in the browser, once, and stays on its page", async () => {
    const { app } = await start(size, { talk: "short" }, { line: false });
    await app.press("id:idea-call");
    await app.waitUntil(() => app.openedUrls().length > 0);
    await app.wait(300);
    expect([app.openedUrls(), app.shows("id:idea-field"), app.shows("id:call-bubble")]).toEqual([["https://hub.test/?idea=talk-0001&call=1"], true, false]);
  });

  test("a talk that is not there says so", async () => {
    const { app } = await start(size, { talk: "none" });
    expect([app.shows("id:idea-error"), app.shows("id:idea-field")]).toEqual([true, false]);
  });

  for (const zh of [false, true]) test(`long words and every kind of card fit, ${zh ? "Chinese" : "English"}`, async () => {
    const { app, box } = await start(size, { talk: "planned", zh });
    expect(app.count("id:idea-answer")).toBeGreaterThan(0);
    for (const id of ["idea-answer >> nth=1", "idea-plan", "idea-field"]) { const b = box(id); expect([id, b.x >= 0 && b.x + b.width <= size.width]).toEqual([id, true]); }
    if (size === PHONE) { await app.press("id:idea-to-cards"); await app.wait(300); }
    for (const kind of ["ideas", "arch", "flow", "code", "compare", "bars", "stats", "timeline"]) expect([kind, app.count(`id:block-${kind}`)]).toEqual([kind, 1]);
  });
});

describe("cards on a phone", () => {
  test("stand one press away, one at a time with the next one looking in", async () => {
    const { app, box, front } = await start(PHONE, { talk: "long" });
    await app.press("id:idea-to-cards");
    await app.wait(400);
    expect(front()).toBe(3); // the one the talk is at
    expect(app.shows("id:idea-field")).toBe(false);
    const next = box("idea-card-4");
    expect([next.x < 402, next.x > 340]).toEqual([true, true]);
    await app.press("id:idea-type");
    await app.wait(300);
    await app.keyboard.press("t"); // the field has the keyboard
    expect(app.value("id:idea-field")).toBe("t");
  });

  test("move to what is new, unless the owner turned to another one since", async () => {
    const { app, front, cards } = await start(PHONE, { talk: "long" });
    await app.press("id:idea-to-cards");
    await app.wait(400);
    await cards("ideas", "arch", "flow", "code", "compare");
    expect(front()).toBe(4);
    await app.drag("id:idea-card-4", { x: 260, y: 0 });
    await app.wait(700);
    expect(front()).toBe(3);
    await cards("ideas", "arch", "flow", "code", "compare", "bars");
    expect(front()).toBe(3); // looking at another
    await cards("ideas", "arch", "flow", "code", "compare", "bars", "stats");
    expect(front()).toBe(6); // that was one change ago
  });

  test("a change under the finger waits until it is lifted", async () => {
    const { app, box, front, cards } = await start(PHONE, { talk: "long" });
    await app.press("id:idea-to-cards");
    await app.wait(400);
    await app.dragAndHold("id:idea-card-3", { x: -20, y: 0 });
    await cards("ideas", "arch", "flow", "code", "compare", "bars", "stats", "timeline", "flow");
    const x = box("idea-card-3").x;
    expect([x < 30, x > 0]).toEqual([true, true]); // still under it
    await app.drop();
    await app.wait(900);
    expect(front()).toBe(8);
  });

  test("each stands under the question it was drawn for last, and that question stays in sight", async () => {
    const { app, say, primary, cards } = await start(PHONE, { talk: "short" });
    const y = (what: string) => app.layout(what)!.y, down = (...what: string[]) => what.map(y).every((v, i, all) => !i || v > all[i - 1]);
    expect(app.count("id:idea-inline")).toBe(1);
    await say("Where is it kept?");
    await primary(noob("In a table of its own."));
    await cards("flow", "compare");
    expect(down("id:block-flow", "text:Where is it kept?", "id:block-compare")).toBe(true);
    // the next thing was asked before this one's cards were drawn; the ideas go in front of the others and move none of them
    await say("What does it cost?");
    await cards("ideas", "flow", "compare", "bars");
    expect(down("text:Where is it kept?", "id:block-compare", "id:block-bars", "text:What does it cost?")).toBe(true);
    // a changed one comes down to the question that changed it
    await primary(noob("Not much.", "line-0101"));
    await cards("ideas", "flow=Another title", "compare", "bars");
    expect(down("id:block-bars", "text:What does it cost?", "id:block-flow")).toBe(true);
    // more than fits: the page goes as far as the question, not to its end
    await cards("ideas", "flow=Another title", "compare", "bars", "timeline", "arch");
    expect(y("text:What does it cost?")).toBeGreaterThan(50);
    expect(y("text:What does it cost?")).toBeLessThan(200);
  });

  test("the call is offered beside the way back to typing", async () => {
    const { app } = await start(PHONE, { talk: "long" });
    await app.press("id:idea-to-cards");
    await app.press("id:idea-call");
    await app.waitFor("id:call-hang-up");
  });
});

describe("cards in a window", () => {
  test("stand side by side: an architecture over the whole row, a flow and code over two columns", async () => {
    const { app, box } = await start(WINDOW, { talk: "long" });
    expect([app.shows("id:idea-field"), app.shows("id:idea-to-cards"), app.shows("id:idea-inline")]).toEqual([true, false, false]);
    const [ideas, arch, flow, code] = [0, 1, 2, 3].map((i) => box(`idea-card-${i}`)), one = ideas.width;
    expect(one).toBeGreaterThan(320);
    expect([flow, code].map((b) => Math.round(b.width - 2 * one))).toEqual([18, 18]);
    expect(arch.width).toBeGreaterThanOrEqual(2 * one + 18);
    expect(arch.x).toBe(ideas.x);
  });

  test("few of them stay the size of cards", async () => {
    const { box, cards } = await start(WINDOW, { talk: "short" });
    await cards("stats");
    expect(box("idea-card-0").width).toBeLessThanOrEqual(430);
  });

  // headless, movements end at once: how one looks is only seen in a browser
  for (const reducedMotion of [false, true]) test(`a new one is brought into view${reducedMotion ? ", with less motion as well" : ""}`, async () => {
    const { box, cards } = await start(WINDOW, { talk: "long" }, { reducedMotion });
    await cards("ideas", "arch", "flow", "code", "compare", "bars", "stats", "timeline", "flow");
    const b = box("idea-card-8");
    expect([b.y >= 0, b.y + b.height <= 900]).toEqual([true, true]);
  });
});

for (const [name, size] of BOTH) test(`in the app, a ${name}: a plan of the demo is handed over and its task opens`, async () => {
  const app = await open("./App.tsx", { ...size, clock: {}, network: {} });
  await app.waitFor("id:try-demo");
  await app.press("id:try-demo");
  await go(app, "ideas");
  await app.press("id:idea-demo-idea-readers");
  await app.waitFor("id:idea-give");
  await app.press("id:idea-give");
  await app.waitFor("id:idea-take-back");
  await app.waitFor("id:idea-task", { timeout: 20_000 });
  await app.press("id:idea-task");
  await app.waitFor("id:page-task");
});
