// What an agent has drawn under its words, on a phone and a desktop: the numbers are the app's to work out, a link says where
// it goes, a suggestion never sends itself, and what cannot be read takes nothing else down.
import { describe, expect, open, test } from "nsh/test";
import { STORAGE, ts, URL, go, hub, status } from "./testing";

const compare = { type: "compare", from: "之前", to: "之后", rows: [{ label: "图片大小", from: 14.2, to: 3.1, unit: "MB" }, { label: "CI", from: "45 / 50", to: "50 / 50" }] };
const bars = { type: "bars", title: "最大的图片", unit: "KB", items: [{ label: "team.jpg", value: 1412 }, { label: "map.png", value: 154 }] };
const sources = { type: "sources", items: [{ title: "PR 42", url: "https://github.com/acme/app/pull/42", note: "改了等待" }] };
const next = { type: "next", items: ["关于页也压一下", "每周查一次"] };
const stats = { type: "stats", title: "本周构建情况", from: "前一周", items: [
  { label: "构建次数", value: 46, before: 38, max: 50, unit: "次" }, { label: "一次通过率", value: 86, before: 80, unit: "%" },
  { label: "平均耗时", value: 12, unit: "秒" }, { label: "最后一次构建", value: "运行中" },
] };
const trend = { type: "trend", title: "首页加载时间", unit: "秒", limit: 2, limit_label: "目标", points: [
  { label: "星期一", value: 4 }, { label: "星期二", value: 3 }, { label: "星期三", value: 5 }, { label: "星期四", value: 1 }, { label: "星期五", value: 2 },
] };
const checks = { type: "checks", passed: 4, items: [
  { label: "编译桌面端", state: "passed" },
  { label: "真机测试", state: "skipped", note: "需要接入一台测试用的手机。" },
  { label: "登录后立即切换到另一个项目，检查首页是否仍然显示上一个项目的数据", state: "failed", note: "切换项目后，首页短暂显示了之前的统计数字。刷新后恢复正常。复现时使用了两组独立的测试数据，只有在前一个项目的请求比新请求更晚返回时，才会看到旧数字。" },
  { label: "断网后重新连接", state: "failed" },
] };
const timeline = { type: "timeline", title: "排查记录", items: [
  { time: "09:23", text: "第一次复现了切换项目时缓存没有清空的问题。" }, { time: "09:56", text: "给缓存键加上项目编号，重新跑了测试。" },
] };
const arch = { type: "arch", title: "一条消息怎么走", places: [{ label: "手机", icon: "phone" }, { label: "云端", icon: "cloud" }, { label: "主机", icon: "computer" }],
  parts: [{ label: "App", note: "手机、网页、桌面", place: "手机" }, { label: "Worker", note: "登录、收发、推送", place: "云端" }, { label: "收件箱", place: "云端" }, { label: "SQLite", note: "共享状态与历史", place: "云端" },
    { label: "PaymentOrchestrator", note: "Talks to three payment companies", place: "主机" }, { label: "审核", place: "主机" }],
  links: [{ from: "App", to: "Worker", label: "请求" }, { from: "Worker", to: "App", label: "推送" }, { from: "Worker", to: "收件箱" }, { from: "收件箱", to: "PaymentOrchestrator", label: "books the amount" }, { from: "PaymentOrchestrator", to: "审核", label: "结果" }, { from: "Worker", to: "SQLite", label: "读写" }] };
const flow = { type: "flow", title: "下单以后", items: [{ label: "下单", icon: "phone", value: "请求" }, { label: "查库存", icon: "data", value: "剩 3 件" }, { label: "付款", icon: "money" }] };
const ideas = { type: "ideas", items: [{ label: "店铺", points: ["礼品卡", "按重量算运费，超过二十公斤的分成两个包裹寄出去，再告诉客人分别什么时候到"] }, { label: "以后再说", points: [] }] };
const code = { type: "code", title: "怎么算折扣", file: "src/price.ts", at: 98, lines: ["export function price(items: Item[]) {", "", `  return ${"items.reduce((sum, x) => sum + x.price, 0) + ".repeat(3)}0;`, "}"] };
const zh = { ...STORAGE, "hub.lang": "zh" };
const said = (id: string, blocks: unknown, extra: object = {}) => ({ id, ts: ts(20), from: "dev@linux-box", kind: "notice", ref: "T-0005", text: "图片压好了", blocks, ...extra });

for (const [width, height, platform] of [[1280, 900, "macos"], [402, 874, "ios"]] as const) describe(platform, () => {
  test("the blocks stand under the words", async () => {
    const app = await open("./App.tsx", { storage: STORAGE, network: hub([], [said("b1", [compare, bars, sources])]), width, height, platform });
    await go(app, "chat");
    await app.waitFor("id:blocks-b1");
    expect(app.shows("id:block-compare >> text:−78%")).toBe(true);
    expect(app.shows("id:block-compare >> text:14.2 MB")).toBe(true);
    expect(app.shows("id:block-bars >> text:1,412 KB")).toBe(true);
    expect(app.shows("id:block-sources >> text:github.com")).toBe(true);
    expect(app.shows("id:blocks-claim")).toBe(false);
    expect(app.shows("text:/haven’t been verified/")).toBe(false);
    expect(app.shows("id:blocks-dropped")).toBe(false);
    // on one scale from zero, and inside the message
    const [box, table] = [app.layout("id:block-bars")!, app.layout("id:block-compare")!];
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    expect(table.x + table.width).toBeLessThanOrEqual(width);
    await app.press("id:block-sources >> text:PR 42");
    expect(app.openedUrls()).toEqual(["https://github.com/acme/app/pull/42"]);
  });

  test("checks are read-only, exceptions first, followed by the story", async () => {
    const app = await open("./App.tsx", { storage: zh, network: hub([], [said("built", [checks, timeline])]), width, height, platform });
    await go(app, "chat");
    await app.waitFor("id:block-checks >> text:1 / 4 通过");
    expect(app.shows("id:block-checks >> text:检查")).toBe(true);
    expect(app.count("id:block-checks >> text:没过")).toBe(2);
    expect(app.count("id:block-checks >> role:button")).toBe(0);
    const ys = [2, 3, 1, 0].map((i) => app.layout(`id:block-checks >> text:${checks.items[i].label}`)!.y);
    expect(ys[0] < ys[1] && ys[1] < ys[2] && ys[2] < ys[3]).toBe(true);
    expect(app.layout("id:block-timeline")!.y).toBeGreaterThan(ys[3]);
    expect(app.shows("id:block-timeline >> text:09:56")).toBe(true);
    const note = app.layout(`id:block-checks >> text:${checks.items[2].note}`)!;
    expect(note.x + note.width).toBeLessThanOrEqual(width);
    expect(note.y + note.height).toBeLessThanOrEqual(ys[1]);
  });

  const within = (app: Awaited<ReturnType<typeof open>>, outer: string, inner: string) => {
    const [o, i] = [app.layout(outer)!, app.layout(inner)!];
    return i.x >= o.x && i.y >= o.y && i.x + i.width <= o.x + o.width + 0.5 && i.y + i.height <= o.y + o.height + 0.5;
  };

  test("a system, its steps, ideas and code stay inside the message, and say in words what they show", async () => {
    const app = await open("./App.tsx", { storage: zh, network: hub([], [said("b1", [arch, flow]), said("b2", [ideas, code], { ts: ts(21) })]), width, height, platform });
    await go(app, "chat");
    await app.waitFor("id:block-code");
    for (const [message, block] of [["b1", "arch"], ["b1", "flow"], ["b2", "ideas"], ["b2", "code"]]) {
      expect(within(app, `id:blocks-${message}`, `id:block-${block}`)).toBe(true);
      expect(app.count(`id:block-${block} >> role:button`)).toBe(0);
    }
    const box = app.layout("id:blocks-b1")!;
    expect(box.x >= 0 && box.x + box.width <= width).toBe(true);
    expect(app.count("id:arch-part")).toBe(arch.parts.length);
    for (let i = 0; i < arch.parts.length; i++) expect(within(app, "id:block-arch", `id:arch-part >> nth=${i}`)).toBe(true);
    expect(app.shows("id:block-arch >> label:/^手机：App（手机、网页、桌面）。云端：Worker.*。App 到 Worker：请求。.*Worker 到 收件箱。/")).toBe(true);
    // a message is never wide enough for steps side by side
    expect(app.shows("id:block-flow >> id:flow-down")).toBe(true);
    expect(app.shows("id:block-flow >> label:1 下单：请求。2 查库存：剩 3 件。3 付款")).toBe(true);
    expect(app.shows("id:block-ideas >> label:/^店铺：礼品卡、按重量.*以后再说$/")).toBe(true);
    // the line that is too long moves inside the card, beside its number
    expect(app.texts("id:code-numbers")).toEqual(["98\n99\n100\n101"]);
    expect(within(app, "id:block-code", "id:code-lines")).toBe(true);
    expect(app.texts("id:code-lines")).toEqual([code.lines.join("\n")]);
  });

  test("only a quantity stands large in a flow, and the word of the last step is there", async () => {
    const steps = (...values: string[]) => ({ type: "flow", items: values.map((value, i) => ({ label: `Step ${i + 1}`, value })) });
    const app = await open("./App.tsx", { storage: STORAGE, network: hub([], [said("b1", [steps("70%", "15 min", "$18", "0.25", "~30", "+1,200 rows")]), said("b2", [steps("Share 0.25", "约 12 张", "v2 draft", "Mean of 3 runs")], { ts: ts(21) })]), width, height, platform });
    await go(app, "chat");
    await app.waitFor("id:blocks-b2");
    const high = (id: string, t: string) => app.layout(`id:blocks-${id} >> text:${t}`)!.height, large = high("b1", "70%");
    expect(["15", "$18", "0.25", "~30", "+1,200"].map((t) => high("b1", t))).toEqual(Array(5).fill(large));
    for (const t of ["Share 0.25", "约 12 张", "v2 draft", "Mean of 3 runs"]) expect([t, high("b2", t) < large, app.count(`id:blocks-b2 >> text:${t}`), within(app, "id:blocks-b2", `id:blocks-b2 >> text:${t}`)]).toEqual([t, true, 1, true]);
    expect(app.texts("id:flow-end")).toEqual(["Mean of 3 runs"]);
    const [label, end] = ["text:Step 4", "id:flow-end"].map((x) => app.layout(`id:blocks-b2 >> ${x}`)!);
    expect(end.y).toBeGreaterThanOrEqual(label.y + label.height);
  });

  test("the head of a comparison says which side was chosen, if one was", async () => {
    const app = await open("./App.tsx", { storage: zh, network: hub([], [said("b1", [{ ...compare, pick: "from" }]), said("b2", [compare], { ts: ts(21) })]), width, height, platform });
    await go(app, "chat");
    await app.waitFor("id:blocks-b2");
    expect(app.shows("id:blocks-b1 >> label:之前，选这个")).toBe(true);
    expect(app.shows("id:blocks-b2 >> label:/选这个/")).toBe(false);
  });

  test("read a trend by pointer or finger without taking over the page", async () => {
    const app = await open("./App.tsx", { storage: zh, network: hub([], [said("week", [trend])]), width, height, platform });
    await go(app, "chat");
    await app.waitFor("id:block-trend >> text:2 秒");
    expect(app.shows("id:block-trend >> text:−50%")).toBe(true);
    expect(app.shows("id:block-trend >> text:目标 2 秒")).toBe(true);
    expect(app.shows("label:/最初 星期一 4 秒，最后 星期五 2 秒，最低 星期四 1 秒，最高 星期三 5 秒/")).toBe(true);
    if (platform === "macos") {
      await app.hover("id:trend-plot");
      await app.waitFor("id:block-trend >> text:5 秒");
      expect(app.texts("id:trend-label")).toEqual(["星期三"]);
      expect(app.accessibility("id:trend-plot")!.value).toBe("星期三 5 秒");
      expect(app.shows("id:block-trend >> text:+25%")).toBe(true);
      await app.hover("id:trend-label");
    } else {
      const plot = app.layout("id:trend-plot")!;
      await app.dragAndHold("id:trend-plot", { x: -plot.width / 4, y: 3 });
      try {
        expect(app.texts("id:trend-value")).toEqual(["3 秒"]);
        expect(app.texts("id:trend-label")).toEqual(["星期二"]);
      } finally { await app.drop(); }
      await app.drag("id:trend-plot", { x: 2, y: 120 });
      expect(app.layout("id:trend-plot")!.y).toBeGreaterThan(plot.y + 40);
    }
    await app.waitFor("id:block-trend >> text:2 秒");
  });

  test("a comparison stays in its card with the longest heads and values there are", async () => {
    const long = { type: "compare", from: "PaymentOrchestratorProxy", to: "PaymentOrchestratorLocal", rows: [{ label: "L".repeat(40), from: "f".repeat(40), to: "t".repeat(40) }] };
    for (const pick of ["from", "to", undefined]) {
      const app = await open("./App.tsx", { storage: STORAGE, network: hub([], [said("b1", [{ ...long, pick }])]), width, height, platform });
      await go(app, "chat");
      await app.waitFor("id:block-compare");
      const texts = [long.from, long.to, ...Object.values(long.rows[0])];
      expect([pick, texts.filter((t) => !within(app, "id:block-compare", `id:block-compare >> text:${t}`))]).toEqual([pick, []]);
      const cell = (t: string) => app.layout(`id:block-compare >> text:${t}`)!, over = (a: string, b: string) => cell(a).x + cell(a).width <= cell(b).x;
      expect([pick, over(long.from, long.to), over(long.rows[0].label, long.rows[0].from), over(long.rows[0].from, long.rows[0].to)]).toEqual([pick, true, true, true]);
    }
  });

  test("on a task's page the steps stand side by side as soon as there is room", async () => {
    const network = { ...hub([]), [`GET ${URL}/api/tasks/get?*`]: { body: { ...status.recent[0], decisions: [], events: [said("result", [arch, flow])] } } };
    for (const [at, side] of platform === "macos" ? [[1280, "down"], [1500, "across"]] as const : [[width, "down"]] as const) {
      const app = await open("./App.tsx", { storage: zh, network, width: at, height: 1500, platform });
      if (platform === "macos") await app.press("id:today-done");
      await app.press("id:done-T-0005");
      await app.waitFor("id:task-page >> id:block-arch");
      expect([at, within(app, "id:block-flow", `id:flow-${side}`)]).toEqual([at, true]);
      for (let i = 0; i < arch.parts.length; i++) expect([at, i, within(app, "id:block-arch", `id:arch-part >> nth=${i}`)]).toEqual([at, i, true]);
    }
  });

  test("the last step's word is under it side by side as well; one with no room for it puts the steps below each other", async () => {
    if (platform !== "macos") return;
    for (const [value, side] of [["a short note", "across"], ["Wwwwwwwwwwwwwwww", "down"]] as const) {
      const steps = { type: "flow", items: ["One", "Two", "Three", "Four", "Five", "Six"].map((label, i) => ({ label, value: i === 5 ? value : undefined })) };
      const network = { ...hub([]), [`GET ${URL}/api/tasks/get?*`]: { body: { ...status.recent[0], decisions: [], events: [said("result", [steps])] } } };
      const app = await open("./App.tsx", { storage: STORAGE, network, width: 1500, height: 1500, platform });
      await app.press("id:today-done");
      await app.press("id:done-T-0005");
      await app.waitFor("id:task-page >> id:block-flow");
      expect([value, app.shows(`id:flow-${side}`), app.texts("id:flow-end"), within(app, "id:block-flow", "id:flow-end")]).toEqual([value, true, [value], true]);
    }
  });

  test("a finished task leads with its proof once, in order, and computes the changes", async () => {
    const events = [said("result", [stats, compare, bars]), said("reply", [timeline], { ts: ts(21), re: "a", text: "这是当时的排查记录。" })];
    const network = { ...hub([]), [`GET ${URL}/api/tasks/get?*`]: { body: { ...status.recent[0], decisions: [], events } } };
    const app = await open("./App.tsx", { storage: zh, network, width, height: 1500, platform });
    if (platform === "macos") await app.press("id:today-done");
    await app.press("id:done-T-0005");
    await app.waitFor("id:task-page >> id:block-stats");
    expect(app.shows("id:block-stats >> text:前一周 38，+21%")).toBe(true);
    expect(app.shows("id:block-stats >> text:前一周 80，+6 个百分点")).toBe(true);
    expect(app.shows("id:block-stats >> text:/^\\/ 50 次$/")).toBe(true);
    expect(app.count("id:block-stats >> role:progressbar")).toBe(1);
    const labels = stats.items.map((x) => app.layout(`id:block-stats >> text:${x.label}`)!);
    expect(labels[1].y).toBe(labels[0].y);
    expect(labels[2].y > labels[0].y).toBe(platform === "ios");
    expect(labels[3].x + labels[3].width).toBeLessThanOrEqual(width);
    expect(app.layout("id:task-compare")!.y).toBeGreaterThan(labels[3].y);
    expect(app.layout("id:block-bars")!.y).toBeGreaterThan(app.layout("id:task-compare")!.y);
    expect(app.shows("id:task-compare >> text:CI")).toBe(true);
    expect(app.shows("id:task-page >> text:/报告的结果|未经核对/")).toBe(false);
    expect(app.count("id:task-page >> id:block-stats")).toBe(1);
    expect(app.count("id:task-page >> id:block-bars")).toBe(1);
    expect(app.shows("id:blocks-result")).toBe(false);
    expect(app.shows("id:blocks-reply >> id:block-timeline")).toBe(true);
  });
});

test("the keyboard can reach the trend and step through it with the arrows", async () => {
  const app = await open("./App.tsx", { storage: zh, network: hub([], [said("week", [trend])]), width: 1280, height: 900, platform: "macos", reducedMotion: true });
  await go(app, "chat");
  await app.waitFor("id:trend-plot");
  const value = () => app.accessibility("id:trend-plot")!.value;
  // How many links and controls come before the plot depends on the conversation.
  for (let i = 0; i < 40 && value() !== "星期一 4 秒"; i++) {
    await app.keyboard.press("tab");
    await app.keyboard.press("right");
  }
  expect(value()).toBe("星期一 4 秒");
  await app.keyboard.press("right");
  expect(value()).toBe("星期二 3 秒");
  await app.keyboard.press("left");
  expect(value()).toBe("星期一 4 秒");
});

test("only proof moves out of its message, links and missing parts stay", async () => {
  const events = [said("result", [trend, sources, null])];
  const network = { ...hub([]), [`GET ${URL}/api/tasks/get?*`]: { body: { ...status.recent[0], decisions: [], events } } };
  const app = await open("./App.tsx", { storage: STORAGE, network, width: 1280, height: 1050, platform: "macos" });
  await app.press("id:today-done");
  await app.press("id:done-T-0005");
  await app.waitFor("id:blocks-result >> id:block-sources");
  expect(app.shows("id:blocks-result >> id:blocks-dropped")).toBe(true);
  expect(app.shows("id:blocks-result >> id:block-trend")).toBe(false);
  expect(app.count("id:task-page >> id:block-trend")).toBe(1);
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
  await app.press("id:today-done");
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
    if (!("recent" in change)) await app.press("id:today-done");
    await app.press("recent" in change ? "id:problem-T-0005" : "id:done-T-0005");
    await app.waitFor("id:task-page");
    expect(app.shows("id:task-page >> id:block-next")).toBe(false);
  });
