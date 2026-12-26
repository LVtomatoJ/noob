// What an agent has drawn under its words, on a phone and a desktop: the numbers are the app's to work out, a link says where
// it goes, a suggestion never sends itself, and what cannot be read takes nothing else down.
import { describe, expect, open, test } from "nsh/test";
import { STORAGE, ts, URL, go, hub, status } from "./testing";

const compare = { type: "compare", from: "之前", to: "之后", rows: [{ label: "图片大小", from: 14.2, to: 3.1, unit: "MB" }, { label: "CI", from: "45 / 50", to: "50 / 50" }] };
const bars = { type: "bars", title: "最大的图片", unit: "KB", items: [{ label: "team.jpg", value: 1412 }, { label: "map.png", value: 154 }] };
const sources = { type: "sources", items: [{ title: "PR 42", url: "https://github.com/acme/app/pull/42", note: "改了等待" }] };
const next = { type: "next", items: ["关于页也压一下", "每周查一次"] };
const said = (id: string, blocks: unknown, extra: object = {}) => ({ id, ts: ts(20), from: "dev@linux-box", kind: "notice", ref: "T-0005", text: "图片压好了", blocks, ...extra });

for (const [width, height, platform] of [[1200, 900, "macos"], [390, 844, "ios"]] as const) describe(platform, () => {
  test("the blocks stand under the words", async () => {
    const app = await open("./App.tsx", { storage: STORAGE, network: hub([], [said("b1", [compare, bars, sources])]), width, height, platform });
    await go(app, "chat");
    await app.waitFor("id:blocks-b1");
    expect(app.shows("id:block-compare >> text:−78%")).toBe(true);
    expect(app.shows("id:block-compare >> text:14.2 MB")).toBe(true);
    expect(app.shows("id:block-bars >> text:1,412 KB")).toBe(true);
    expect(app.shows("id:block-sources >> text:github.com")).toBe(true);
    expect(app.shows("id:blocks-claim")).toBe(true);
    expect(app.shows("id:blocks-dropped")).toBe(false);
    // on one scale from zero, and inside the message
    const [box, table] = [app.layout("id:block-bars")!, app.layout("id:block-compare")!];
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    expect(table.x + table.width).toBeLessThanOrEqual(width);
    await app.press("id:block-sources >> text:PR 42");
    expect(app.openedUrls()).toEqual(["https://github.com/acme/app/pull/42"]);
  });
});

test("a suggestion goes into the box, under what stands there, and is not sent", async () => {
  const posts: { text: string }[] = [];
  const app = await open("./App.tsx", { storage: STORAGE, network: hub(posts, [said("b1", [next])]), width: 1200, height: 900, platform: "macos" });
  await go(app, "chat");
  await app.waitFor("id:block-next");
  expect(app.shows("id:blocks-claim")).toBe(false);
  await app.press("text:关于页也压一下");
  expect(app.value("id:composer")).toBe("关于页也压一下");
  expect(app.shows("id:reply-chip")).toBe(true); // about that task
  await app.press("text:每周查一次");
  expect(app.value("id:composer")).toBe("关于页也压一下\n每周查一次");
  expect(posts).toEqual([]);
});

test("a task's page fills its own box", async () => {
  const posts: { text: string }[] = [];
  const net = { ...hub(posts, []), [`GET ${URL}/api/tasks/get?*`]: { body: { id: "T-0005", title: "修复登录页", agent: "dev", state: "done", decisions: [], events: [said("b1", [next])] } } };
  const app = await open("./App.tsx", { storage: STORAGE, network: net, width: 1200, height: 900, platform: "macos" });
  await app.press("id:done-T-0005");
  await app.waitFor("id:task-page >> id:block-next");
  await app.press("id:task-page >> text:每周查一次");
  expect(app.value("id:task-page >> id:composer")).toBe("每周查一次");
  expect(posts).toEqual([]);
});

test("what cannot be read is left out and said so; a card gets no suggestions beside its options", async () => {
  const junk = [{ type: "map", tiles: 3 }, { type: "bars", items: [null] }, compare];
  const card = { id: "b2", ts: ts(30), from: "hub", kind: "decision", ref: "D-0802", text: "合并吗？\n\n建议：*A*", options: ["A: 合并", "B: 等"], blocks: [sources, next] };
  const odd = said("b3", "not a list", { ts: ts(40), text: "最后一条" });
  const net = { ...hub([], [said("b1", junk), card, odd]), [`GET ${URL}/api/status`]: { body: { ...status, decisions: [{ id: "D-0802", kind: "decision", question: "合并吗？", held: true }] } } };
  const app = await open("./App.tsx", { storage: STORAGE, network: net, width: 1200, height: 1200, platform: "macos" });
  await go(app, "chat");
  await app.waitFor("id:blocks-b1 >> id:block-compare");
  expect(app.shows("id:blocks-b1 >> id:blocks-dropped")).toBe(true);
  expect(app.shows("id:block-next")).toBe(false);
  expect(app.shows("text:最后一条")).toBe(true);
  // the waiting card itself, on its own page
  await app.press("id:open-D-0802");
  await app.waitFor("id:card-D-0802 >> id:block-sources");
  expect(app.shows("id:card-D-0802 >> id:block-next")).toBe(false);
  expect(app.shows("id:opt-D-0802-A")).toBe(true);
});

test("suggested lines go once the task says more or has a question open", async () => {
  const more = said("b9", undefined, { ts: ts(50), text: "又查了一遍" });
  const app = await open("./App.tsx", { storage: STORAGE, network: hub([], [said("b1", [next]), more]), width: 1200, height: 900, platform: "macos" });
  await go(app, "chat");
  await app.waitFor("text:又查了一遍");
  expect(app.shows("id:block-next")).toBe(false);
});

// Without the gate a press here, once sent, answers that card: the server takes words about a blocked task as the answer to its question.
for (const [name, change] of [["the card names the task", { decisions: [{ id: "D-0900", kind: "decision", question: "合并吗？", held: true, task: "T-0005" }] }],
  ["the task is blocked", { recent: [{ ...status.recent[0], state: "blocked" }] }]] as const)
  test(`no suggested line while a question about the task is open: ${name}`, async () => {
    const net = { ...hub([], [said("b1", [next])]), [`GET ${URL}/api/status`]: { body: { ...status, ...change } },
      [`GET ${URL}/api/tasks/get?*`]: { body: { id: "T-0005", title: "修复登录页", agent: "dev", state: "blocked", decisions: [], events: [said("b1", [next])] } } };
    const app = await open("./App.tsx", { storage: STORAGE, network: net, width: 1200, height: 900, platform: "macos" });
    await go(app, "chat");
    await app.waitFor("text:图片压好了");
    expect(app.shows("id:block-next")).toBe(false);
    await go(app, "today");
    await app.press("recent" in change ? "id:problem-T-0005" : "id:done-T-0005");
    await app.waitFor("id:task-page");
    expect(app.shows("id:task-page >> id:block-next")).toBe(false);
  });
