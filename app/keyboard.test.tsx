// The keys of the app: what waits, the message box, handing over, the sidebar, taking back, and what Escape leaves first.
import { describe, expect, open, test } from "nsh/test";
import { URL, STORAGE, ts, status, hub, go } from "./testing";

const desk = { storage: STORAGE, width: 1280, height: 860, platform: "macos" as const };
const second = { id: "e8", ts: ts(8), from: "hub", kind: "decision", ref: "D-0002", text: "发不发新版本？建议：A", options: ["A: 发", "B: 不发"] };
const two = (posts: { text: string }[] = [], extra: unknown[] = []) => ({ ...hub(posts, [second, ...extra]), [`GET ${URL}/api/status`]: { body: { ...status, decisions: [...status.decisions, { id: "D-0002", kind: "decision", question: "发不发新版本？", held: true }] } } });

describe("keys", () => {
  test("J and K walk through what waits, from anywhere, and stop at its ends; with Alt also while writing", async () => {
    const app = await open("./App.tsx", { ...desk, network: two() });
    await app.waitFor("id:card-D-0001");
    for (const [key, id] of [["j", "D-0002"], ["j", "D-0002"], ["k", "D-0001"], ["k", "D-0001"]]) {
      await app.keyboard.press(key);
      await app.waitFor(`id:card-${id}`);
    }
    await go(app, "chat");
    await app.type("id:composer", "half a thought");
    await app.keyboard.press("j"); // a letter like any other
    expect(app.shows("id:composer")).toBe(true);
    await app.keyboard.press("alt+j");
    await app.waitFor("id:card-D-0001");
    expect(app.accessibility("id:nav-today")?.selected).toBe(true);
    await go(app, "chat");
    expect(app.value("id:composer")).toMatch(/^half a thought/);
  });

  test("under a dialog the keys of the page do nothing: a number does not answer what cannot be seen", async () => {
    const posts: { text: string }[] = [], app = await open("./App.tsx", { ...desk, network: two(posts), clock: {} });
    await go(app, "chat");
    await app.keyboard.press("shift+/");
    await app.waitFor("id:help");
    for (const key of ["1", "alt+1", "j", "r", "/"]) await app.keyboard.press(key);
    await app.clock!.runFor(8000);
    expect(posts).toEqual([]);
    expect(app.shows("id:composer")).toBe(true);
    expect(app.shows("id:reply-chip")).toBe(false);
    await app.keyboard.press("escape");
    await app.waitUntil(() => !app.shows("id:help"));
    await app.keyboard.press("1"); // the newest of the conversation
    await app.clock!.runFor(8000);
    await app.waitUntil(() => posts.length === 1);
    expect(posts[0]).toMatchObject({ text: "D-0002 A" });
  });

  test("in the chat they act on the newest card that still waits, and a second press at once is not meant for the next one", async () => {
    // D-0003 was settled elsewhere: its ask stays in the feed, the hub lists it no longer
    const posts: { text: string }[] = [], app = await open("./App.tsx", { ...desk, network: two(posts, [{ ...second, id: "e9", ts: ts(9), ref: "D-0003" }]), clock: {} });
    await go(app, "chat");
    await app.keyboard.press("1");
    await app.keyboard.press("1");
    await app.clock!.runFor(8000);
    expect(posts.map((p) => p.text)).toEqual(["D-0002 A"]);
    await app.keyboard.press("2");
    await app.clock!.runFor(8000);
    expect(posts.map((p) => p.text)).toEqual(["D-0002 A", "D-0001 B"]);
  });

  test("mod+enter sends only what is in sight, and a number under an open menu answers nothing", async () => {
    const posts: { text: string }[] = [], app = await open("./App.tsx", { ...desk, network: two(posts), clock: {} });
    await go(app, "chat");
    await app.rightClick("id:nav-chat");
    await app.waitFor("Mark all as read");
    await app.keyboard.press("1");
    await app.keyboard.press("escape");
    await app.waitUntil(() => !app.shows("Mark all as read"));
    await app.type("id:composer", "half a thought");
    for (const [key, id] of [["mod+k", "search-panel"], ["mod+n", "ask"]]) {
      await app.keyboard.press(key);
      await app.waitFor(`id:${id}`);
      if (id === "ask") await app.type("id:ask >> id:composer", "a job");
      await app.keyboard.press("mod+enter");
      await app.keyboard.press("mod+enter");
      await app.keyboard.press("escape");
      await app.waitUntil(() => !app.shows(`id:${id}`));
    }
    await app.clock!.runFor(8000);
    expect(posts.map((p) => p.text)).toEqual(["a job"]);
    expect(app.value("id:composer")).toBe("half a thought");
  });

  test("settings asked for by their key open in sight, not under a dialog", async () => {
    const app = await open("./App.tsx", { ...desk, network: two() });
    await app.waitFor("id:card-D-0001");
    for (const key of ["mod+n", "mod+k"]) {
      await app.keyboard.press(key);
      await app.waitFor(key === "mod+n" ? "id:ask" : "id:search-panel");
      await app.keyboard.press("mod+,");
      await app.waitUntil(() => !app.shows("id:ask") && !app.shows("id:search-panel"));
      expect(app.accessibility("id:nav-settings")?.selected).toBe(true);
      await go(app, "today");
    }
  });

  test("/ goes to the message box, and to a new job where there is none; mod+n and mod+k open theirs from a text field too", async () => {
    const app = await open("./App.tsx", { ...desk, network: two() });
    await go(app, "chat");
    await app.keyboard.press("/");
    await app.keyboard.press("j"); // typed, not a step to the next card
    expect(app.shows("id:composer")).toBe(true);
    expect(app.shows("id:ask")).toBe(false);
    await app.keyboard.press("mod+k");
    await app.waitFor("id:search-panel");
    await app.keyboard.press("escape");
    await app.waitUntil(() => !app.shows("id:search-panel"));
    await go(app, "machines");
    await app.keyboard.press("/");
    await app.waitFor("id:ask");
    await app.keyboard.press("escape");
    await app.waitUntil(() => !app.shows("id:ask"));
    await app.keyboard.press("mod+n");
    await app.waitFor("id:ask");
    await app.type("id:ask >> id:composer", "/"); // the saved commands are listed there too, though it is a dialog itself
    await app.waitFor("id:ask >> id:commands");
  });

  test("mod+b folds the sidebar to its icons and back", async () => {
    const app = await open("./App.tsx", { ...desk, reducedMotion: true, network: hub([]) });
    await app.waitFor("id:sidebar");
    const wide = app.layout("id:sidebar")!.width;
    await app.keyboard.press("mod+b");
    await app.waitUntil(() => app.layout("id:sidebar")!.width < 100);
    await app.keyboard.press("mod+b");
    await app.waitUntil(() => app.layout("id:sidebar")!.width === wide);
  });

  test("mod+z takes back what was just said while nothing is being written; else it is the field's own undo", async () => {
    const posts: { text: string }[] = [], app = await open("./App.tsx", { ...desk, network: hub(posts), clock: {} });
    await go(app, "chat");
    await app.type("id:composer", "发错了");
    await app.submit("id:composer");
    await app.type("id:composer", "下一句");
    await app.keyboard.press("mod+z");
    expect(app.count("text:发错了")).toBe(1); // still on its way
    await app.clear("id:composer");
    await app.keyboard.press("mod+z");
    await app.waitUntil(() => app.value("id:composer") === "发错了");
    await app.clock!.runFor(8000);
    expect(posts).toEqual([]);
  });

  test("mod+z in another field takes nothing back; outside one it does, whatever else is half written", async () => {
    const posts: { text: string }[] = [], app = await open("./App.tsx", { ...desk, network: two(posts), clock: {} });
    await go(app, "chat");
    await app.type("id:composer", "half a thought");
    await go(app, "today");
    expect(app.value("id:today-composer")).toBe("half a thought");
    await app.press("id:first-open");
    await app.press("id:opt-D-0001-B");
    await app.keyboard.press("mod+k");
    await app.type("id:search-field", "x");
    await app.keyboard.press("mod+z");
    await app.keyboard.press("escape");
    await app.waitUntil(() => !app.shows("id:search-panel"));
    expect(app.shows("id:undo-answer")).toBe(true);
    await app.keyboard.press("mod+z");
    await app.waitFor("id:opt-D-0001-B");
    await app.clock!.runFor(8000);
    expect(posts).toEqual([]);
  });

  test("Escape leaves the task first, then cancels a shared reply on Today without losing the text", async () => {
    const app = await open("./App.tsx", { ...desk, network: hub([]) });
    await go(app, "chat");
    await app.press("id:other-D-0001");
    await app.type("id:composer", "Check the logs");
    await go(app, "today");
    await app.waitFor("id:today-reply-chip");
    await app.press("id:running-T-0007");
    await app.waitFor("id:task-page");
    await app.keyboard.press("escape");
    await app.waitFor("id:today-summary");
    expect(app.shows("id:today-reply-chip")).toBe(true);
    await app.keyboard.press("escape");
    await app.waitFor("id:today-reply-chip", { state: "gone" });
    expect(app.value("id:today-composer")).toBe("Check the logs");
  });

  for (const platform of ["macos", "windows", "web", "ios"] as const) test(`Escape leaves the box and keeps its text, then the page; a reply begun in the chat stays until it is its turn (${platform})`, async () => {
    const app = await open("./App.tsx", { ...desk, platform, network: hub([]) });
    await go(app, "chat");
    await app.type("id:composer", "half a thought");
    await app.keyboard.press("escape");
    await app.wait(300);
    expect(app.value("id:composer")).toBe("half a thought");
    await app.keyboard.press("r"); // a key again, not a letter: the box was left
    await app.waitFor("id:reply-chip");
    expect(app.value("id:composer")).toBe("half a thought");
    await app.press(platform === "macos" ? "text:T-0005" : "id:task-chip-T-0005 >> nth=0");
    await app.waitFor("id:page-task");
    await app.keyboard.press("escape");
    await app.waitUntil(() => !app.shows("id:page-task"));
    expect(app.shows("id:reply-chip")).toBe(true);
    await app.keyboard.press("escape");
    await app.waitUntil(() => !app.shows("id:reply-chip"));
    expect(app.value("id:composer")).toBe("half a thought");
  });

  for (const platform of ["macos", "windows", "web", "ios"] as const) test(`Escape leaves a task's box and keeps its text; the next one goes back (${platform})`, async () => {
    const app = await open("./App.tsx", { ...desk, platform, network: { ...hub([]), [`GET ${URL}/api/tasks/get?*`]: { body: { ...status.recent[0], request: "修", runs: [] } } } });
    await go(app, "chat");
    await app.press(platform === "macos" ? "text:T-0005" : "id:task-chip-T-0005 >> nth=0");
    await app.waitFor("id:page-task >> id:composer");
    await app.type("id:page-task >> id:composer", "half a thought");
    await app.keyboard.press("escape");
    await app.wait(300);
    expect(app.value("id:page-task >> id:composer")).toBe("half a thought");
    await app.keyboard.press("escape");
    await app.waitUntil(() => !app.shows("id:page-task"));
  });
});

describe("Escape and a picture shown full size", () => {
  const shot = { id: "i1", ts: ts(8), from: "lead@mac", kind: "notice", text: "截图", attachments: ["/media/1-a.png"] };

  test("it closes the picture, not the page under it", async () => {
    const said = { id: "r9", ts: ts(9), from: "dev@linux-box", kind: "notice", ref: "T-0005", thread: true, text: "截图", attachments: ["/media/1-a.png"] };
    const app = await open("./App.tsx", { ...desk, platform: "linux", network: {
      ...hub([], [said]),
      [`GET ${URL}/api/tasks/get?*`]: { body: { id: "T-0005", title: "调研", agent: "dev", state: "done", created: ts(1), request: "调研", runs: [] } },
    } });
    await go(app, "chat");
    await app.press("id:task-chip-T-0005 >> nth=0");
    await app.waitFor("id:page-task >> label:View full size");
    await app.press("id:page-task >> label:View full size");
    await app.waitFor("id:image-viewer");
    await app.keyboard.press("escape");
    await app.waitFor("id:image-viewer", { state: "gone" });
    expect(app.shows("id:page-task")).toBe(true);
    await app.keyboard.press("escape"); // the next one leaves the page
    await app.waitUntil(() => !app.shows("id:page-task"));
  });

  test("it closes the picture before what waits under it: a pending reply, a half-typed command", async () => {
    const app = await open("./App.tsx", { ...desk, platform: "linux", network: hub([], [shot]) });
    await go(app, "chat");
    await app.keyboard.press("r");
    await app.waitFor("id:reply-chip");
    for (const typed of ["", "/"]) {
      if (typed) await app.type("id:composer", typed);
      await app.press("label:View full size");
      await app.waitFor("id:image-viewer");
      await app.keyboard.press("escape");
      await app.waitFor("id:image-viewer", { state: "gone" });
      expect(app.shows("id:reply-chip")).toBe(true);
      expect(app.value("id:composer")).toBe(typed);
    }
    await app.keyboard.press("escape");
    await app.waitFor("id:commands", { state: "gone" });
    await app.keyboard.press("escape");
    await app.waitFor("id:reply-chip", { state: "gone" });
  });
});
