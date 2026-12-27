import { describe, expect, open, test } from "nsh/test";
import { go, hub, status, STORAGE, ts, URL } from "./testing";

const branch = { id: "e9", ts: ts(9), from: "hub", kind: "decision", ref: "D-0009", text: "旧分支还要吗", options: ["A: 删掉", "B: 留着"] };
const now = { ...status, decisions: [...status.decisions, { id: "D-0009", kind: "decision", question: "删掉旧分支？", held: true }], active: [{ ...status.active[0], started: ts(30), activity: { command: "npm outdated", at: ts(59) } }] };
type Post = { text: string; client_id?: string };
const start = async (posts: Post[], over: object = {}) => {
  const app = await open("./tray-app.fixture.tsx", { platform: "macos", width: 1280, height: 800, storage: STORAGE, clock: {}, network: { ...hub(posts, [branch]), [`GET ${URL}/api/status`]: { body: now } }, ...over });
  await app.waitFor("text:截图检查 gallery");
  return app;
};
const said = (posts: Post[]) => posts.map((p) => p.text);

describe("the small window at the tray icon", () => {
  const checks = { type: "checks", items: [{ label: "Lint", state: "skipped" }, { label: "Build", state: "failed" }] };
  const stats = { type: "stats", items: [{ label: "Traffic", value: 46, unit: "GB" }, { label: "Errors", value: 32 }] };
  const compare = { type: "compare", from: "Before", to: "Now", rows: [{ label: "Size", from: 38, to: 19 }] };
  for (const [blocks, label, absent] of [
    [[checks, stats, compare], "Before 38", "Traffic|failed"],
    [[checks, stats], "Traffic", "Errors|failed"],
    [[checks], "1 failed", "skipped|Lint"],
  ] as const) test(`the first card shows only the shortest proof, ${label}`, async () => {
    const event = { ...branch, ref: "D-0001", blocks };
    const app = await start([], { network: { ...hub([]), [`GET ${URL}/api/feed`]: { body: { events: [event] } } } });
    await app.keyboard.press("f12");
    await app.waitFor(`id:tray-first-open >> text:${label}`);
    expect(app.shows(`id:tray-first-open >> text:/not verified|${absent}/`)).toBe(false);
    if (label === "Traffic") expect(app.shows("id:tray-first-open >> text:46")).toBe(true);
  });

  test("shows what waits and what runs, under the icon; a number answers the first card there, not the one the main window has open", async () => {
    const posts: Post[] = [], app = await start(posts);
    await go(app, "chat"); // the keys of the conversation act on its newest card, D-0009
    await app.keyboard.press("f12");
    expect(app.windowIds()).toEqual(["main", "tray"]);
    expect(app.window("tray").state()!.focused).toBe(true);
    expect(app.window("tray").state()!.bounds.origin).toEqual({ x: 523, y: 32 });
    for (const id of ["tray-first-D-0001", "tray-D-0009", "tray-T-0007"]) expect(app.shows(`id:${id}`)).toBe(true);
    expect(app.count("text:Running a command")).toBe(1);
    const tall = app.window("tray").state()!.bounds.size.height;
    await app.keyboard.press("1");
    // the next card takes its place, and the second press of a double one does not answer it
    expect(app.shows("id:tray-first-D-0009")).toBe(true);
    await app.keyboard.press("1");
    expect(app.shows("id:tray-first-D-0009")).toBe(true);
    expect(app.count("text:Answered: B: 升级")).toBe(1);
    await app.clock!.runFor(5100);
    expect(said(posts)).toEqual(["D-0001 B"]);
    expect(app.shows("id:tray-sent")).toBe(false);
    expect(app.window("tray").state()!.bounds.size.height).toBeLessThan(tall);
    // keys only the main window knows do nothing from here
    for (const k of ["9", "alt+9", "j", "mod+,", "r", "?"]) await app.keyboard.press(k === "?" ? "shift+/" : k);
    expect(app.shows("id:composer-area")).toBe(true);
    expect(app.count("text:Keyboard shortcuts")).toBe(0);
    expect(app.windowIds()).toEqual(["main", "tray"]);
  });

  test("an answer is taken back there, and a job is handed over from its field, where digits are only digits", async () => {
    const posts: Post[] = [], app = await start(posts);
    await app.keyboard.press("f12");
    await app.press("id:tray-answer-A");
    expect(app.shows("id:tray-first-D-0009")).toBe(true);
    await app.press("id:tray-undo");
    expect(app.shows("id:tray-first-D-0001")).toBe(true);
    await app.type("id:tray-field", "查 1 下日志");
    expect(app.shows("id:tray-first-D-0001")).toBe(true);
    // Escape closes the window; its words are there the next time
    await app.keyboard.press("escape");
    expect(app.windowIds()).toEqual(["main"]);
    await app.clock!.runFor(1000);
    await app.keyboard.press("f12");
    expect(app.value("id:tray-field")).toBe("查 1 下日志");
    await app.press("id:tray-send");
    expect(app.value("id:tray-field")).toBe("");
    expect(app.count("text:Handed over")).toBeGreaterThan(0);
    await app.press("id:tray-undo");
    expect(app.value("id:tray-field")).toBe("查 1 下日志");
    await app.submit("id:tray-field");
    await app.clock!.runFor(5100);
    expect(said(posts)).toEqual(["查 1 下日志"]);
  });

  test("of options too long for a button it offers the recommended one, whose words stand above it", async () => {
    const more = "stop the old service tonight, move the files and point the address at the new one", posts: Post[] = [];
    const ask = { ...branch, text: "Move the files?\n\nRecommended: *A*", options: [`A: ${more}`, `B: Not now — ${more}`] };
    const app = await start(posts, { network: { ...hub(posts, [ask]), [`GET ${URL}/api/status`]: { body: { ...now, decisions: [now.decisions.at(-1)] } } } });
    await app.keyboard.press("f12");
    await app.waitFor(`text:Recommended: ${more} (1 more option on the card)`);
    expect(app.shows("id:tray-answer-B")).toBe(false);
    await app.clock!.runFor(600);
    await app.keyboard.press("1");
    await app.clock!.runFor(8000);
    expect(said(posts)).toEqual(["D-0009 A"]);
  });

  test("says that there is no connection, where an answer would do nothing; and an answer can be taken back though an earlier message failed", async () => {
    let up = true;
    const posts: Post[] = [], ok = hub(posts, [branch]), say = `POST ${URL}/api/messages`, when = (key: string, body: unknown) => ({ [key]: () => (up ? { body } : { error: "offline" }) });
    const app = await start(posts, { network: { ...ok, ...when(`GET ${URL}/api/feed?*`, { events: [] }), ...when(`GET ${URL}/api/status`, now), [say]: (r: { body?: string | null }) => (JSON.parse(r.body!).text === "查日志" ? { status: 500, body: {} } : (ok as any)[say](r)) } });
    await app.keyboard.press("f12");
    await app.type("id:tray-field", "查日志");
    await app.submit("id:tray-field");
    await app.clock!.runFor(5100);
    expect(app.count("text:Not sent: 查日志")).toBeGreaterThan(0);
    await app.press("id:tray-answer-A");
    await app.press("id:tray-undo");
    expect(app.shows("id:tray-first-D-0001")).toBe(true);
    expect(app.shows("id:tray-offline")).toBe(false);
    up = false;
    await app.clock!.runFor(70_000);
    await app.waitFor("id:tray-offline >> text:No connection: answers can’t leave now");
    expect(app.enabled("id:tray-answer-A")).toBe(false);
    await app.keyboard.press("1");
    up = true;
    await app.press("id:tray-reconnect");
    await app.waitUntil(() => app.enabled("id:tray-answer-A"));
    expect(app.shows("id:tray-first-D-0001")).toBe(true);
    expect(posts).toEqual([]);
  });

  test("a row opens in the main window, a second press on the icon closes it, and so does the end of the session", async () => {
    const app = await start([], { network: { ...hub([], [branch]), [`GET ${URL}/api/status`]: { body: now }, [`POST ${URL}/api/messages`]: { status: 401, body: {} } } });
    await app.keyboard.press("f12");
    await app.press("id:tray-T-0007");
    expect(app.windowIds()).toEqual(["main"]);
    expect(app.window("main").state()!.focused).toBe(true);
    expect(app.shows("id:page-task")).toBe(true);
    await app.clock!.runFor(1000);
    await app.keyboard.press("f12");
    await app.keyboard.press("f12");
    expect(app.windowIds()).toEqual(["main"]);
    await app.clock!.runFor(1000);
    await app.keyboard.press("f12");
    await app.keyboard.press("1");
    await app.clock!.runFor(5100);
    expect(app.windowIds()).toEqual(["main"]);
    expect(app.shows("id:sidebar")).toBe(false);
  });

  test("its sizes are a small window's, however narrow the main one is", async () => {
    const size = async (width: number) => {
      const app = await start([], { width });
      await app.keyboard.press("f12");
      expect(app.shows("id:tab-noob")).toBe(width === 700); // a phone's layout and sizes over there
      return [app.spanStyle("id:tray-under-way >> text:Under way").fontSize, app.layout("id:tray-T-0007")!.height];
    };
    expect(await size(700)).toEqual(await size(1280));
  });

  test("where the system does not say where the icon is, or the app may not open it, a press brings up the main window", async () => {
    const app = await start([]);
    await app.window("main").pressClose();
    await app.waitUntil(() => app.window("main").state()?.visible === false);
    await app.keyboard.press("f11");
    expect(app.window("main").state()!.visible).toBe(true);
    await app.keyboard.press("f10");
    await app.keyboard.press("f12");
    expect(app.windowIds()).toEqual(["main"]);
    expect(app.window("main").state()!.focused).toBe(true);
  });
});
