// Today: what waits comes first, a card is answered where it stands, and every row leads somewhere.
import { describe, expect, open, test } from "nsh/test";
import { STORAGE, URL, go, hub, status, ts } from "./testing";

const phone = { width: 390, height: 844, platform: "ios" as const, storage: STORAGE };
const wide = { width: 1280, height: 860, platform: "macos" as const, storage: STORAGE };

describe("today", () => {
  test("a phone answers the first card in place; the answer can be taken back, and leaves once", async () => {
    const posts: { text: string }[] = [];
    const app = await open("./App.tsx", { ...phone, network: hub(posts), clock: {} });
    await app.waitFor("1 waiting for you");
    await app.press("id:first-yes");
    await app.waitFor("id:sent-note >> text:Undo");
    expect(app.shows("id:needs-you")).toBe(false);
    await app.press("id:sent-note >> text:Undo");
    await app.waitFor("id:needs-you");
    await app.clock!.runFor(8000);
    expect(posts).toEqual([]);
    await app.press("id:first-yes");
    await app.clock!.runFor(8000);
    await app.waitUntil(() => posts.length === 1);
    expect(posts[0]).toMatchObject({ text: "D-0001 B" });
  });

  test("two jobs stand in cards of one size, more are rows that keep their titles", async () => {
    const job = (i: number, activity?: object) => ({ ...status.active[0], id: `T-010${i}`, title: `Job ${i} with a title as long as the ones a real fleet writes for its work`, started: ts(20 + i), activity });
    const run = (n: number) => ({ ...hub([]), [`GET ${URL}/api/feed`]: { body: { events: [] } }, [`GET ${URL}/api/status`]: { body: { ...status, decisions: [], recent: [], active: Array.from({ length: n }, (_, i) => job(i, i ? undefined : { at: ts(59), step: "Reading the file" })) } } });
    const two = await open("./App.tsx", { ...phone, network: run(2) });
    await two.waitFor("id:running-T-0101");
    const [a, b] = ["T-0100", "T-0101"].map((id) => two.layout(`id:running-${id}`)!);
    expect([a.width, a.height, a.y]).toEqual([b.width, b.height, b.y]);
    expect(Math.abs(two.layout("id:running-T-0101 >> id:running-card")!.height - b.height)).toBeLessThan(1);
    two.dispose();
    const five = await open("./App.tsx", { ...phone, network: run(5) });
    await five.waitFor("id:running-T-0104");
    for (const i of [0, 1, 2, 3, 4]) expect(five.layout(`id:running-T-010${i}`)!.width).toBeGreaterThan(340);
  });

  test("a merge card is called by its question, not by the line the server puts above it, on Today and on its page", async () => {
    const pr = "https://github.com/acme/shop/pull/7", ask = `Merge ${pr} and release it?`;
    const card = { id: "m", ts: ts(1), from: "hub", kind: "decision", ref: "D-0002", text: `${pr} needs you to merge\n\n${ask}\n\nAll 12 checks pass.\n\nRecommended: *A*`, options: ["A: Merge", "B: Wait"] };
    for (const question of [ask, undefined]) {
      const app = await open("./App.tsx", { ...phone, network: { ...hub([]), [`GET ${URL}/api/feed`]: { body: { events: [card] } }, [`GET ${URL}/api/status`]: { body: { ...status, decisions: [{ id: "D-0002", kind: "decision", held: true, question }] } } } });
      await app.waitFor("id:first-open >> text:Merge shop#7 and release it?");
      expect(app.shows("needs you to merge")).toBe(false);
      await app.press("id:first-open");
      await app.waitFor("id:card-D-0002");
      await app.waitFor("text:All 12 checks pass.");
      expect(app.texts().filter((t) => t.includes("and release it?")).length).toBe(1);
      app.dispose();
    }
  });

  test("the second press of a double tap does not answer the card that takes the first one's place", async () => {
    const posts: { text: string }[] = [], next = { id: "n", ts: ts(9), from: "hub", kind: "decision", ref: "D-0002", text: "Delete the old database?\n\nRecommended: *A*", options: ["A: Delete it", "B: Keep it"] };
    const app = await open("./App.tsx", { ...phone, clock: {}, network: { ...hub(posts, [next]), [`GET ${URL}/api/status`]: { body: { ...status, decisions: [...status.decisions, { id: "D-0002", kind: "decision", held: true }] } } } });
    await app.press("id:first-yes");
    await app.waitFor("id:first-D-0002");
    await app.press("id:first-yes");
    await app.clock!.runFor(8000);
    expect(posts.map((p) => p.text)).toEqual(["D-0001 B"]);
    await app.press("id:first-yes"); // meant for it
    await app.clock!.runFor(8000);
    expect(posts.map((p) => p.text)).toEqual(["D-0001 B", "D-0002 A"]);
  });

  test("one press answers with any option by its short name; without names the advice stands in full above its button, and one that fills the screen is read on its page", async () => {
    const more = "stop the old service tonight, move the 12 GB of files, point the address at the new one and keep the old one for 30 days", long = `${more}. `.repeat(4).trim();
    const show = async (options: string[]) => {
      const posts: { text: string }[] = [], ask = { id: "n", ts: ts(9), from: "hub", kind: "decision", ref: "D-0003", text: "Move the files?\n\nRecommended: *A*", options };
      const app = await open("./App.tsx", { ...phone, clock: {}, network: { ...hub(posts, [ask]), [`GET ${URL}/api/status`]: { body: { ...status, decisions: [{ id: "D-0003", kind: "decision", held: true }] } } } });
      await app.waitFor("id:first-D-0003");
      await app.clock!.runFor(600); // it took the place of another card a moment ago
      return { app, sent: async (id: string) => { await app.press(`id:${id}`); await app.clock!.runFor(8000); await app.waitUntil(() => posts.length === 1); return posts[0].text; } };
    };
    const named = await show([`A: Move tonight — ${more}`, `B: Half first — ${more}`, `C: Not now — ${long}`]);
    expect([named.app.shows("id:first-yes >> text:Move tonight"), named.app.shows("id:first-C >> text:Not now"), named.app.shows(`text:Recommended: ${more}`)]).toEqual([true, true, false]);
    expect(named.app.accessibility("id:first-yes")!.name).toBe(`Move tonight — ${more}, Recommended`); // what the button leaves out is still said
    expect(await named.sent("first-B")).toBe("D-0003 B");

    // a question with a link in it is read without the address
    const linked = await open("./App.tsx", { ...phone, network: { ...hub([]), [`GET ${URL}/api/status`]: { body: { ...status, decisions: [{ id: "D-0009", kind: "decision", held: true, question: "Ship [site#12](https://github.com/acme/site/pull/12) with **new_cart** tonight?" }] } } } });
    await linked.waitFor("text:Ship site#12 with new_cart tonight?");

    // two that go by the same name are told apart by all their words, or not here
    const twins = await show(["A: Merge — today", "B: merge — on Friday"]);
    expect([twins.app.shows("id:first-yes >> text:Merge — today"), twins.app.shows("id:first-B >> text:merge — on Friday")]).toEqual([true, true]);
    const mixed = await show([`A: Move tonight — ${more}`, `B: ${more} instead`]);
    expect([mixed.app.shows(`text:Recommended: Move tonight — ${more} (1 more option on the card)`), mixed.app.shows("id:first-B")]).toEqual([true, false]);

    const bare = await show([`A: ${more}`, `B: ${more} instead`]);
    expect([bare.app.shows(`text:Recommended: ${more} (1 more option on the card)`), bare.app.shows("id:first-B")]).toEqual([true, false]);
    expect(await bare.sent("first-yes")).toBe("D-0003 A");

    const full = await show([`A: ${long}`, `B: ${more}`]);
    expect(full.app.shows("id:first-yes")).toBe(false);
    await full.app.press("id:first-look");
    await full.app.waitFor("id:card-D-0003");
  });

  const stats = { type: "stats", items: [{ label: "Storage", value: 46 }, { label: "Requests", value: 1200 }, { label: "Errors", value: 33 }] };
  const checks = (...states: string[]) => ({ type: "checks", items: states.map((state, i) => ({ label: `Test ${i}`, state })) });
  const first = (blocks: object[], lang = "en") => open("./App.tsx", { ...phone, width: 402, storage: { ...STORAGE, "hub.lang": lang },
    network: { ...hub([]), [`GET ${URL}/api/feed`]: { body: { events: [{ id: "c", ts: ts(9), from: "hub", kind: "decision", ref: "D-0001", text: "Move?", options: ["A: Yes"], blocks }] } } } });

  test("the first card prefers a named, rounded comparison and has no verification line", async () => {
    const app = await first([stats, { type: "compare", title: "Monthly cost", from: "Before", to: "After", rows: [{ label: "Hosting", from: 1234567.891, to: 99.5, unit: "USD" }] }]);
    await app.waitFor("id:first-D-0001 >> text:1,234,567.89");
    await app.waitFor("id:first-D-0001 >> text:/Monthly cost · Hosting/");
    expect(app.shows("id:first-D-0001 >> text:/not verified|Storage/")).toBe(false);
  });

  test("two figures fit above the answers, ahead of checks", async () => {
    const app = await first([checks("failed"), stats]);
    await app.waitFor("id:first-open >> text:46");
    expect(app.shows("id:first-open >> text:1,200")).toBe(true);
    expect(app.shows("id:first-open >> text:/Errors|failed|not verified/")).toBe(false);
  });

  for (const [line, states] of [["2 项没过", ["passed", "failed", "skipped", "failed"]], ["1 项没测", ["passed", "skipped"]], ["6 项都通过", Array(6).fill("passed")]] as const) test(`only one line for checks, ${line}`, async () => {
    const app = await first([checks(...states)], "zh");
    await app.waitFor(`id:first-open >> text:${line}`);
    expect(app.shows("id:first-open >> text:/未经核对|Test/")).toBe(false);
  });

  test("a window opens with what waits, and a row of the list takes its place", async () => {
    const app = await open("./App.tsx", { ...wide, network: hub([]) });
    await app.waitFor("id:page-card");
    await app.press("id:running-T-0007");
    await app.waitFor("id:page-task");
    await app.waitUntil(() => !app.shows("id:page-card"));
    expect(app.shows("id:today-list")).toBe(true);
  });

  test("what failed is said, and no answer is asked for where none waits", async () => {
    const calm = { ...status, decisions: [], active: [], recent: [{ id: "T-0011", title: "Publish the site", agent: "noob", state: "failed", updated: ts(50), summary: "The build broke" }] };
    const app = await open("./App.tsx", { ...phone, network: { ...hub([]), [`GET ${URL}/api/feed`]: { body: { events: [] } }, [`GET ${URL}/api/status`]: { body: calm } } });
    await app.waitFor("id:problem-T-0011");
    expect(app.shows("id:needs-you")).toBe(false);
    await app.press("id:problem-T-0011");
    await app.waitFor("id:page-task");
  });

  test("a screen reader hears what a sighted reader sees: the words of a row, and beside a note its way back", async () => {
    const app = await open("./App.tsx", { ...phone, storage: { "hub.url": "http://demo", "hub.token": "demo", "hub.notifyAsked": "1", "hub.lang": "en" } });
    await app.waitFor("id:problem-T-0112");
    const name = (what: string) => app.accessibility(what)!.name;
    expect(name("id:problem-T-0112")).toMatch(/^Dependency audit: .*Failed · The new major version/);
    expect(name("id:running-T-0118")).toMatch(/Listing outdated packages.*min$/);
    expect(name("id:first-D-0041 >> role:button >> nth=0")).toMatch(/45 \/ 50 Before.*50 \/ 50 After/);
    // VoiceOver does not enter a named status or a button, so nothing to press may be inside one
    await app.press("id:first-yes");
    await app.waitFor("id:note-action");
    expect(app.accessibility("role:status")!.children).toEqual([]);
  });

  test("the next automation of today is said by its time, without a date", async () => {
    const calm = { ...status, decisions: [], active: [], recent: [] }, routine = { name: "deps", desc: "Dependency audit", every: "daily 14:00", enabled: true, next: new Date(2026, 11, 26, 14).toISOString() };
    const app = await open("./App.tsx", { ...wide, clock: { time: new Date(2026, 11, 26, 9) }, network: { ...hub([]), [`GET ${URL}/api/feed`]: { body: { events: [] } }, [`GET ${URL}/api/status`]: { body: calm },
      [`GET ${URL}/api/settings`]: { body: { effective: { autonomy: "assisted", clis: ["claude"], routines: [routine] }, current: {}, options: { clis: [], autonomy: [] } } } } });
    await app.waitFor("id:up-next >> text:Today 14:00");
  });

  for (const size of [phone, wide]) test(`${size.platform}: every place opens and leads back`, async () => {
    const app = await open("./App.tsx", { ...size, network: hub([]) });
    for (const place of ["projects", "skills", "knowledge", "machines", "chat", "settings", "automations", "today"] as const) await go(app, place);
    await app.waitFor(size === phone ? "id:today" : "id:today-list");
  });
});
