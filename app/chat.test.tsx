// The chat and a project's: messages, cards, tasks, unread marks.
import { describe, expect, open, test } from "nsh/test";
import { URL as ParsedURL } from "url";
import { URL, STORAGE, ts, events, status, prDecision, hub, auth, here } from "./testing";

type App = Awaited<ReturnType<typeof open>>;
const toMachine = async (app: App) => {
  await app.press("id:nav-machines");
  await app.press("id:machine-open-linux-box");
  await app.waitFor("id:page-host");
};
const toAllTasks = async (app: App) => {
  await app.press("Overview");
  await app.press("id:open-tasks");
  await app.waitFor("id:task-history");
};

describe("channel", () => {
  test("virtualized timeline recycles messages and jumps to an off-screen decision", async () => {
    const many = Array.from({ length: 90 }, (_, i) => ({
      id: `long-${i}`, ts: ts(10 + i / 100), from: "agent", kind: "notice", text: `Long timeline message ${i}`,
    }));
    const app = await open("./App.tsx", { storage: STORAGE, width: 390, height: 800, platform: "ios", network: hub([], many) });
    await app.waitFor("Long timeline message 89");
    expect(app.shows("Long timeline message 0")).toBe(false);
    await app.scroll("id:timeline", -20000);
    await app.waitFor("Long timeline message 0");
    expect(app.shows("Long timeline message 89")).toBe(false);
    await app.scroll("id:timeline", 20000);
    await app.waitFor("Long timeline message 89");
    expect(app.shows("Long timeline message 0")).toBe(false);
  });
  test("decision jumps load older history and return to the bottom promptly", async () => {
    const many = Array.from({ length: 500 }, (_, i) => ({
      id: `jump-${i}`, ts: ts(10 + i / 100), from: "agent", kind: "notice",
      text: `Jump message ${i}\n${"Long message content. ".repeat(i % 9 + 1)}`,
    }));
    const app = await open("./App.tsx", { storage: STORAGE, width: 1200, height: 800, platform: "macos", network: hub([], many) });
    await app.waitFor("text:/Jump message 499/");
    await app.wait(350);
    const start = Date.now();
    await app.keyboard.press("k");
    await app.waitFor("id:opt-D-0001-B", { timeout: 2000 });
    expect(Date.now() - start).toBeLessThan(2000);
    await app.waitFor("label:Back to bottom");
    await app.wait(700);
    await app.press("label:Back to bottom");
    await app.waitFor("text:/Jump message 499/", { timeout: 2000 });
    await app.waitUntil(() => !app.shows("label:Back to bottom"), { timeout: 2000 });
  });
  test("sending while reading history keeps the place and shows a floating sent status", async () => {
    const posts: { text: string; reply_to?: string }[] = [];
    const many = Array.from({ length: 120 }, (_, i) => ({ id: `read-${i}`, ts: ts(10 + i / 100), from: "agent", kind: "notice", text: `Read message ${i}` }));
    const app = await open("./App.tsx", { storage: STORAGE, width: 1200, height: 800, platform: "macos", network: hub(posts, many) });
    await app.waitFor("Read message 119");
    await app.wait(300);
    await app.scroll("id:timeline", -2500);
    await app.waitFor("label:Back to bottom");
    const onScreen = () => app.texts().filter((t) => t.startsWith("Read message"));
    const before = onScreen();
    await app.type("id:composer", "顺带一句");
    await app.keyboard.press("mod+enter");
    await app.wait(300);
    expect(app.shows("id:send-status")).toBe(false); // the hold for Undo is not shown as "Sending…"
    await app.waitUntil(() => posts.length === 1, { timeout: 10000 });
    await app.waitFor("id:send-status >> text:Sent", { timeout: 8000 });
    expect(app.shows("label:Back to bottom")).toBe(true); // still reading where it was
    expect(app.shows("text:/new messages/")).toBe(false); // the owner's own message is not news to them
    expect(onScreen().filter((t) => !before.includes(t))).toEqual([]);
    await app.waitUntil(() => !app.shows("id:send-status"), { timeout: 4000 });
  });
  for (const platform of ["ios", "macos"] as const) test(`a sent message is the last one at once, though the device's clock is behind the hub's (${platform})`, async () => {
    const posts: { text: string }[] = [];
    const ahead = Array.from({ length: 60 }, (_, i) => ({ id: `ahead-${i}`, ts: new Date(Date.now() + 90_000 - (60 - i) * 1000).toISOString(), from: "agent", kind: "notice", text: `Ahead message ${i}` }));
    const app = await open("./App.tsx", { storage: STORAGE, width: 390, height: 800, platform, network: hub(posts, ahead) });
    await app.waitFor("Ahead message 59");
    await app.wait(300);
    for (const text of ["马上出现", "紧接着也出现"]) {
      await app.type("id:composer", text);
      if (platform === "ios") await app.press("label:Send");
      else await app.keyboard.press("mod+enter");
      await app.waitFor(`id:timeline >> text:${text}`, { timeout: 1000 });
      expect(posts.length).toBe(0); // before the hub has it
    }
  });
  test("a task page's box puts what was said last, though the device's clock is behind the hub's", async () => {
    const ahead = { id: "ahead", ts: new Date(Date.now() + 90_000).toISOString(), from: "dev@linux-box", kind: "notice", ref: "T-0007", thread: true, text: "Ahead of this clock" };
    const app = await open("./App.tsx", { storage: STORAGE, width: 1200, height: 800, platform: "macos", network: {
      ...hub([], [ahead]),
      [`POST ${URL}/api/messages`]: { body: {}, delay: 5000 },
    } });
    await app.press("text:截图检查 gallery");
    await app.waitFor("text:Ahead of this clock");
    await app.type("id:task-composer", "再看一眼");
    await app.press("id:task-send");
    await app.waitFor("text:再看一眼");
    expect(app.layout("text:再看一眼")!.y).toBeGreaterThan(app.layout("text:Ahead of this clock")!.y);
  });
  test("the channel shows the newest 200 messages; older ones load on request", async () => {
    const many = Array.from({ length: 250 }, (_, i) => ({ id: `page-${i}`, ts: ts(i / 5), from: "agent", kind: "notice", text: `Paged message ${i}` }));
    const app = await open("./App.tsx", { storage: STORAGE, width: 390, height: 800, platform: "ios", network: hub([], many) });
    await app.waitFor("Paged message 249");
    const toTop = async (seen: string) => { for (let i = 0; i < 100 && !app.shows(seen); i++) await app.scroll("id:timeline", -2000).catch(() => {}); };
    await toTop("id:timeline-more");
    expect(app.shows("id:timeline-more")).toBe(true);
    expect(app.shows("Paged message 0")).toBe(false);
    await app.press("id:timeline-more");
    await toTop("Paged message 0");
    expect(app.shows("Paged message 0")).toBe(true);
  });
  for (const platform of ["ios", "macos", "android"] as const) test(`a new message leaves a timeline scrolled up where it is; at the end it follows (${platform})`, async () => {
    const many = Array.from({ length: 250 }, (_, i) => ({ id: `tail-${i}`, ts: ts(10 + i / 100), from: "agent", kind: "notice", text: `Tail message ${i}` }));
    const later: unknown[] = [];
    const arrive = (text: string) => later.push({ id: text, ts: new Date().toISOString(), from: "agent", kind: "notice", text });
    const app = await open("./App.tsx", {
      storage: STORAGE, width: 390, height: 800, platform,
      network: { ...hub([], many), [`GET ${URL}/api/feed?*`]: () => ({ body: { events: later.splice(0) } }) },
    });
    await app.waitUntil(() => app.texts().some((text) => text.startsWith("Tail message")));
    if (app.shows("label:Back to bottom")) await app.press("label:Back to bottom");
    await app.waitFor("Tail message 249");
    await app.wait(300); // Let initial list measurements and the initial scroll settle.
    expect(app.shows("label:Back to bottom")).toBe(false);

    // Just off the end, closer than a message: it stays put and counts what came below.
    await app.scroll("id:timeline", platform === "ios" ? -40 : -240);
    await app.waitFor("Back to bottom");
    arrive("Below the fold");
    await app.waitFor("1 new messages", { timeout: 10000 });
    await app.wait(300); // following would reach the end, and the end clears the count
    expect(app.shows("1 new messages")).toBe(true);

    // Further up, what is on screen does not change.
    await app.scroll("id:timeline", -1500);
    const onScreen = () => app.texts().filter((t) => t.startsWith("Tail message"));
    const before = onScreen();
    expect(before.length).toBeGreaterThan(0);
    arrive("Further below");
    await app.waitFor("2 new messages", { timeout: 10000 });
    await app.wait(300);
    // Rows mounted around the viewport come and go; none from nearer the end may appear.
    expect(onScreen().filter((t) => !before.includes(t))).toEqual([]);

    // Back at the end, new messages show by themselves.
    await app.press("label:Back to bottom");
    await app.waitFor("Further below");
    await app.waitUntil(() => !app.shows("label:Back to bottom"));
    arrive("Followed");
    await app.waitFor("Followed", { timeout: 10000 });
    expect(app.shows("label:Back to bottom")).toBe(false);
  });

  test("a new message preserves existing content", async () => {
    let arrival = false;
    const old = { id: "old", ts: "2026-11-07T01:00:00Z", from: "lead", kind: "notice", text: "Existing message stays in place" };
    const next = { id: "next", ts: "2026-11-07T02:00:00Z", from: "lead", kind: "notice", text: "New message enters smoothly" };
    const app = await open("./App.tsx", {
      width: 600, height: 800,
      storage: STORAGE,
      network: {
        [`GET ${URL}/api/feed`]: { body: { events: [old] } },
        [`GET ${URL}/api/feed?*`]: () => ({ body: { events: arrival ? [next] : [] } }),
        [`GET ${URL}/api/status`]: { body: { tasks: {}, active: [], decisions: [], recent: [], hosts: [] } },
      },
    });
    await app.waitFor(old.text);
    arrival = true;
    await app.waitFor(next.text, { timeout: 10000 });
    await app.wait(300);
    expect(app.shows(old.text)).toBe(true);
  });

  test("proposal selection survives a recycled timeline cell", async () => {
    const proposal = { id: "proposal-long", ts: ts(8), from: "hub", kind: "proposals", ref: "P-0900", text: "请选择\n1. 保存选择" };
    const many = Array.from({ length: 90 }, (_, i) => ({ id: `recycle-${i}`, ts: ts(10 + i / 100), from: "agent", kind: "notice", text: `Recycled message ${i}` }));
    const app = await open("./App.tsx", { storage: STORAGE, width: 390, height: 800, platform: "ios", network: hub([], [proposal, ...many]) });
    await app.waitFor("Recycled message 89");
    await app.scroll("id:timeline", -20000);
    await app.waitFor("id:proposal-P-0900-1");
    await app.press("id:proposal-P-0900-1");
    await app.waitFor("Approve selected (1)");
    await app.scroll("id:timeline", 20000);
    await app.waitFor("Recycled message 89");
    await app.scroll("id:timeline", -20000);
    await app.waitFor("Approve selected (1)");
  });

  test("a message's avatar sits in the name's row on a phone, and in its own column when wide", async () => {
    const app = await open("./App.tsx", { storage: STORAGE, network: hub([]), width: 390, height: 800, platform: "ios" });
    await app.waitFor("text:/修好了/");
    expect(app.shows("id:avatar-inline-e6")).toBe(true);
    expect(app.shows("id:avatar-column-e6")).toBe(false);
    await app.setViewport(1200, 800);
    await app.waitFor("id:avatar-column-e6");
    expect(app.shows("id:avatar-inline-e6")).toBe(false);
  });

  test("shows the timeline, cards, sidebar and overview", async () => {
    const app = await open("./App.tsx", { storage: STORAGE, network: hub([]), width: 1200, height: 800, platform: "macos" });
    await app.waitFor("要不要升级依赖？建议：B");
    expect(app.shows(new Date(events[0].ts).toDateString() === new Date().toDateString() ? "Today" : "Yesterday")).toBe(true);
    expect(app.shows("Decide")).toBe(true);
    expect(app.shows("id:opt-D-0001-B")).toBe(true);
    expect(app.shows("All")).toBe(true);
    expect(app.shows("None")).toBe(true);
    expect(app.shows("↳ P-0002") || app.shows("P-0002")).toBe(true);
    expect(app.shows("text:/设置已更新/")).toBe(false);
    // sidebar
    await app.waitFor("截图检查 gallery");
    expect(app.shows("label:1 waiting for you")).toBe(true);
    // the overview: the same card, what runs and where, what came out
    await app.press("Overview");
    await app.waitFor("1 thing needs you");
    expect(app.shows("id:needs-you >> text:Needs your decision")).toBe(true);
    expect(app.shows("id:needs-you >> id:opt-D-0001-B")).toBe(true);
    expect(app.shows("id:running-T-0007 >> text:/linux-box/")).toBe(true);
    expect(app.shows("id:results >> text:修复登录页")).toBe(true);
  });

  for (const os of ["macos", "linux"] as const) test(`a task tag opens the task on ${os}; a GitHub PR link stays a plain link`, async () => {
    const app = await open("./App.tsx", { storage: STORAGE, network: hub([]), width: 1200, height: 800, platform: os });
    await app.waitFor("text:app#42");
    expect(app.shows("id:gh-chip-app-42")).toBe(false);
    expect(app.shows("text:/github\\.com\\/acme\\/app/")).toBe(false);
    await app.press("text:app#42");
    expect(app.openedUrls()).toEqual(["https://github.com/acme/app/pull/42"]);
    expect(app.shows("id:task-chip-T-0005")).toBe(os !== "macos");
    await app.press(os === "macos" ? "text:T-0005" : "id:task-chip-T-0005");
    await app.waitFor("Task T-0005");
  });

  test("macOS decision and proposal tags remain visible message text", async () => {
    const extra = [{ id: "e30", ts: ts(40), from: "dev@linux-box", kind: "notice", text: "按 D-0408 选 A 处理，参考 P-H0001" }];
    const app = await open("./App.tsx", { storage: STORAGE, network: hub([], extra), width: 1200, height: 800, platform: "macos" });
    await app.waitFor("text:/按 D-0408 选 A 处理/");
    expect(app.shows("text:/P-H0001/")).toBe(true);
  });

  test("an id inside a file path stays plain text; one on its own is a chip", async () => {
    const extra = [{ id: "e30", ts: ts(40), from: "dev@linux-box", kind: "notice", text: "依据 tasks/done/T-0005.md 和 D-0294/notes，不重复 T-0005" }];
    const app = await open("./App.tsx", { storage: STORAGE, network: hub([], extra), width: 1200, height: 800, platform: "linux" });
    await app.waitFor("text:/tasks\\/done\\/T-0005\\.md/");
    expect(app.shows("text:/D-0294\\/notes/")).toBe(true);
    // The chip of the id on its own (the earlier message has one too).
    expect(app.shows("id:task-chip-T-0005 >> nth=1")).toBe(true);
    expect(app.shows("id:task-chip-T-0005 >> nth=2")).toBe(false);
  });

  test("a task page is its conversation: what was said about it, and a box that adds to it", async () => {
    const posts: { text: string; reply_to?: string }[] = [];
    const said = [
      { id: "e10", ts: ts(10), from: "owner", kind: "owner", ref: "T-0005", text: "登录页在手机上也看一下" },
      { id: "e11", ts: ts(11), from: "dev@linux-box", kind: "notice", ref: "T-0005", text: "手机上也正常，截图附上" },
      { id: "e12", ts: ts(12), from: "hub", kind: "system", ref: "T-0005", text: "收到，已补充到 T-0005" },
    ];
    const app = await open("./App.tsx", { storage: STORAGE, network: {
      ...hub(posts, said),
      [`GET ${URL}/api/tasks/get?*`]: { body: { id: "T-0005", title: "修复登录页", agent: "dev", state: "done", created: ts(1), request: "请修复登录页在手机上的布局", runs: [
        { ts: ts(5), host: "linux-box", cli: "codex", status: "done", summary: "已修复登录页布局，桌面验证通过" },
      ] } },
    }, width: 1200, height: 800, platform: "macos" });
    await app.press("text:T-0005 >> nth=0");
    await app.waitFor("id:task-head");
    await app.waitFor("text:已修复登录页布局，桌面验证通过");
    expect(app.shows("text:请修复登录页在手机上的布局")).toBe(true);
    expect(app.shows("text:登录页在手机上也看一下")).toBe(true);
    expect(app.shows("text:手机上也正常，截图附上")).toBe(true);
    // bottom-aligned like the main chat: a short conversation sits on the box, not under the page's bar
    const last = app.layout("text:手机上也正常，截图附上")!;
    const box = app.layout("id:task-composer")!;
    expect(box.y - (last.y + last.height)).toBeLessThan(120);
    if (process.env.NOOB_SHOT) await app.screenshot(`${process.env.NOOB_SHOT}/task-page.png`);
    await app.type("id:task-composer", "再看下 iPad");
    await app.press("id:task-send");
    expect(app.value("id:task-composer")).toBe(""); // reads as sent before the hub answers
    expect(app.shows("Sending…")).toBe(false);
    await app.waitUntil(() => posts.length === 1);
    expect(posts[0]).toEqual({ text: "再看下 iPad", reply_to: "T-0005", thread: true });
    await app.waitUntil(() => app.value("id:task-composer") === "");
    await app.waitFor("text:再看下 iPad");
  });

  test("a short task conversation sits on the box, bottom-aligned like the main chat", async () => {
    const app = await open("./App.tsx", { storage: STORAGE, network: {
      ...hub([], []),
      [`GET ${URL}/api/tasks/get?*`]: { body: { id: "T-0007", title: "截图检查 gallery", agent: "dev", state: "active", created: ts(1), request: "只有一句话的任务", runs: [] } },
    }, width: 1200, height: 800, platform: "macos" });
    await app.press("text:截图检查 gallery");
    await app.waitFor("text:只有一句话的任务");
    const only = app.layout("text:只有一句话的任务")!;
    const box = app.layout("id:task-composer")!;
    expect(box.y - (only.y + only.height)).toBeLessThan(120);
    expect(app.layout("id:task-head")!.y).toBeGreaterThan(300);
    if (process.env.NOOB_SHOT) await app.screenshot(`${process.env.NOOB_SHOT}/task-short.png`);
  });

  test("a running task shows its agent's plan as a checklist", async () => {
    const plan = [
      { text: "Read the reference screenshots", state: "done" },
      { text: "Merge the task list PR", state: "done" },
      { text: "Building the plan checklist", state: "active" },
      { text: "Screenshot it in light and dark", state: "todo" },
      { text: "Open the PR", state: "todo" },
    ];
    const app = await open("./App.tsx", { storage: STORAGE, network: {
      ...hub([], []),
      [`GET ${URL}/api/status`]: { body: { ...status, active: [{ ...status.active[0], state: "active", started: ts(1),
        activity: { at: new Date().toISOString(), step: "Bash · bun test", steps: 12, plan } }] } },
      [`GET ${URL}/api/tasks/get?*`]: { body: { id: "T-0007", title: "截图检查 gallery", agent: "dev", state: "active", created: ts(1), started: ts(1), request: "做计划清单", runs: [] } },
    }, width: 1200, height: 800, platform: "macos" });
    await app.press("text:截图检查 gallery");
    await app.waitFor("id:task-plan");
    expect(app.shows("text:Plan")).toBe(true);
    expect(app.shows("text:· 2 of 5 done")).toBe(true);
    expect(app.shows("text:Building the plan checklist")).toBe(true);
    expect(app.shows("text:Open the PR")).toBe(true);
    if (process.env.NOOB_SHOT) await app.screenshot(`${process.env.NOOB_SHOT}/task-plan.png`).catch(() => {});
  });

  test("a task page labels its conversation and folds the activity log behind a counted section head", async () => {
    const said = [{ id: "s1", ts: ts(5), from: "dev@linux-box", kind: "notice", ref: "T-0007", text: "Started on the gallery screenshots" }];
    const app = await open("./App.tsx", { storage: STORAGE, network: {
      ...hub([], said),
      [`GET ${URL}/api/status`]: { body: { ...status, active: [{ ...status.active[0], state: "active", started: ts(1),
        steps: [{ day: "12-12", time: "15:01", text: "Read the screenshots" }, { day: "12-12", time: "15:04", text: "Opened the PR" }] }] } },
    }, width: 1200, height: 800, platform: "macos" });
    await app.press("text:截图检查 gallery >> nth=0");
    await app.waitFor("id:task-activity-toggle");
    expect(app.shows("id:task-talk-head")).toBe(true);
    expect(app.shows("text:Opened the PR")).toBe(false);
    await app.screenshot("/tmp/noob-frame.png").catch(() => {}); // a frame must land before the press registers
    await app.press("id:task-activity-toggle");
    await app.waitFor("text:Opened the PR");
    if (process.env.NOOB_SHOT) await app.screenshot(`${process.env.NOOB_SHOT}/task-sections.png`).catch(() => {});
  });

  test("a task page lists its reports and files under Outputs, newest first, and opens a report in the reader", async () => {
    const said = [
      { id: "o1", ts: ts(5), from: "dev@linux-box", kind: "notice", ref: "T-0005", text: "First pass", attachments: ["/media/1762650000000-first-pass.md", "/media/1762650000001-shot.png"] },
      { id: "o2", ts: ts(6), from: "dev@linux-box", kind: "notice", ref: "T-0005", text: "Logs", attachments: ["/media/1762650000002-build.log"] },
      { id: "o3", ts: ts(7), from: "dev@linux-box", kind: "notice", ref: "T-0005", text: "Final", attachments: ["/media/1762650000003-final-review.md", "/media/1762650000009-first-pass.md"] },
      { id: "o4", ts: ts(8), from: "owner", kind: "owner", ref: "T-0005", text: "mine", attachments: ["/media/1762650000004-owner-notes.md"] },
    ];
    const app = await open("./App.tsx", { storage: STORAGE, width: 1200, height: 800, platform: "macos", network: {
      ...hub([], said),
      [`GET ${URL}/media/*`]: { body: "# Final review\n\nAll checks pass." },
      [`GET ${URL}/api/tasks/get?*`]: { body: { id: "T-0005", title: "修复登录页", agent: "dev", state: "done", created: ts(1), runs: [] } },
    } });
    await app.waitFor("text:T-0005 >> nth=0");
    await app.press("text:T-0005 >> nth=0");
    await app.waitFor("id:task-outputs");
    expect(app.shows("text:Outputs")).toBe(true);
    // the image stays in the conversation, the owner's own file is not an output
    expect(app.count("id:task-output")).toBe(3);
    const at = (name: string) => app.layout(`text:${name} >> nth=0`)!.y;
    // a report sent again (uploaded anew) lists once, at its newest place
    expect(at("first-pass")).toBeLessThan(at("final-review"));
    expect(at("final-review")).toBeLessThan(at("build.log"));
    if (process.env.NOOB_SHOT) await app.screenshot(`${process.env.NOOB_SHOT}/task-outputs.png`).catch(() => {});
    await app.screenshot("/tmp/noob-frame.png").catch(() => {}); // a frame must land before the press registers
    await app.press("id:task-output >> nth=0");
    await app.waitUntil(() => app.shows("text:All checks pass."));
  });

  test("a main-chat message about a task names the task and its state on a light line that opens it", async () => {
    const said = [{ id: "r1", ts: ts(5), from: "dev@linux-box", kind: "notice", ref: "T-0005", text: "Opened PR #42 and asked about the release." }];
    for (const scheme of ["light", "dark"] as const) {
      const app = await open("./App.tsx", { storage: STORAGE, width: 1200, height: 800, platform: "macos", network: {
        ...hub([], said),
        [`GET ${URL}/api/status`]: { body: { ...status, recent: [{ ...status.recent[0], state: "blocked" }] } },
        [`GET ${URL}/api/tasks/get?*`]: { body: { id: "T-0005", title: "修复登录页", agent: "dev", state: "blocked", created: ts(1), runs: [] } },
      } });
      app.setColorScheme(scheme);
      await app.waitFor("id:task-ref-T-0005");
      expect(app.shows("text:· Needs your decision")).toBe(true);
      if (process.env.NOOB_SHOT) await app.screenshot(`${process.env.NOOB_SHOT}/task-ref-${scheme}.png`).catch(() => {});
      await app.screenshot("/tmp/noob-frame.png").catch(() => {}); // a frame must land before the press registers
      await app.press("id:task-ref-T-0005");
      await app.waitFor("id:task-head");
    }
  });

  test("a task page sums up its decisions, their answers and the last result under Decisions & updates", async () => {
    const said = [
      { id: "d1", ts: ts(5), from: "dev@linux-box", kind: "decision", ref: "D-0101", text: "Merge NSH #5771 now?\n\nDetails", options: ["A: Merge now — ships today", "B: Wait — keeps it open"] },
      { id: "d2", ts: ts(6), from: "owner", kind: "owner", text: "D-0101 A" },
      { id: "d3", ts: ts(7), from: "dev@linux-box", kind: "decision", ref: "D-0102", text: "Release it this week?", options: ["A: Yes", "B: No"] },
    ];
    for (const scheme of ["light", "dark"] as const) {
      const app = await open("./App.tsx", { storage: STORAGE, width: 1200, height: 800, platform: "macos", network: {
        ...hub([], said),
        [`GET ${URL}/api/tasks/get?*`]: { body: { id: "T-0005", title: "修复登录页", agent: "dev", state: "blocked", created: ts(1), decisions: ["D-0101", "D-0102"],
          runs: [{ ts: ts(8), host: "linux-box", cli: "claude", status: "needs_decision", summary: "Opened PR #5771; waiting on the release question." }] } },
      } });
      app.setColorScheme(scheme);
      await app.waitFor("text:T-0005 >> nth=0");
      await app.press("text:T-0005 >> nth=0");
      await app.waitFor("id:task-decisions");
      expect(app.shows("text:Decisions & updates")).toBe(true);
      expect(app.count("id:task-decision")).toBe(2);
      await app.waitFor("text:/D-0101 · A: Merge now/");
      await app.waitFor("text:/D-0102 · Needs your decision/");
      await app.waitFor("id:task-result");
      if (process.env.NOOB_SHOT) await app.screenshot(`${process.env.NOOB_SHOT}/task-decisions-${scheme}.png`).catch(() => {});
    }
  });

  test("a task page's box takes a pasted image and sends it with the words, landing on the end", async () => {
    const posts: { text: string; attachments?: string[] }[] = [];
    const said = Array.from({ length: 30 }, (_, i) => ({ id: `t${i}`, ts: ts(10 + i), from: "dev@linux-box", kind: "notice", ref: "T-0005", text: `Task line ${i}\n${"Longer progress text. ".repeat(6)}` }));
    const app = await open("./App.tsx", { storage: STORAGE, network: {
      ...hub(posts, said),
      [`POST ${URL}/api/uploads`]: { body: { url: "/media/shot-1.png" } },
      [`GET ${URL}/api/tasks/get?*`]: { body: { id: "T-0005", title: "修复登录页", agent: "dev", state: "active", created: ts(1), request: "请修复登录页", runs: [] } },
    }, width: 1200, height: 800, platform: "macos" });
    await app.press("text:截图检查 gallery");
    await app.waitFor("id:task-composer");
    await app.paste("id:task-composer", { files: [here("icon.png")] });
    await app.waitFor("id:task-attachment");
    await app.paste("id:task-composer", { files: [here("hub.ts")] });
    await app.waitFor("id:task-attach-note");
    await app.type("id:task-composer", "看这张图");
    await app.press("id:task-send");
    expect(app.count("id:task-attachment")).toBe(0);
    await app.waitUntil(() => posts.length === 1, { timeout: 8000 });
    expect(posts[0]).toMatchObject({ text: "看这张图", reply_to: "T-0007", thread: true, attachments: ["/media/shot-1.png"] });
    await app.waitFor("text:看这张图");
  });

  // macOS sends Copy to the input that has the keyboard: a press on what a page shows takes it back, as the main timeline does
  test("on macOS a press on a task page's messages or its report takes the keyboard from the task's box", async () => {
    const said = [
      { id: "e11", ts: ts(11), from: "dev@linux-box", kind: "notice", ref: "T-0005", text: "手机上也正常，截图附上" },
      { id: "r1", ts: ts(12), from: "dev@linux-box", kind: "notice", ref: "T-0005", text: "验收报告", attachments: ["/media/1762650000000-acceptance.md"] },
    ];
    const app = await open("./App.tsx", { storage: STORAGE, width: 1200, height: 800, platform: "macos", network: {
      ...hub([], said),
      [`GET ${URL}/media/*`]: { body: "# Acceptance\n\nCopy works on every page." },
      [`GET ${URL}/api/tasks/get?*`]: { body: { id: "T-0005", title: "修复登录页", agent: "dev", state: "done", created: ts(1), runs: [] } },
    } });
    await app.waitFor("text:T-0005 >> nth=0");
    await app.press("text:T-0005 >> nth=0");
    await app.waitFor("text:手机上也正常，截图附上");
    await app.type("id:task-composer", "草稿");
    await app.keyboard.press("a");
    await app.waitUntil(() => app.value("id:task-composer") === "草稿a");
    await app.drag("text:手机上也正常，截图附上", { x: 40, y: 0 });
    await app.keyboard.press("b");
    expect(app.value("id:task-composer")).toBe("草稿a");
    await app.press("id:doc-attachment");
    await app.waitUntil(() => app.shows("text:Copy works on every page."));
    await app.type("id:task-composer", "草稿");
    const draft = app.value("id:task-composer");
    await app.drag("text:Copy works on every page.", { x: 40, y: 0 });
    await app.keyboard.press("c");
    expect(app.value("id:task-composer")).toBe(draft);
  });

  test("on macOS a press on a channel's messages or its report takes the keyboard from the composer", async () => {
    const chans = [{ slug: "docs-i18n", name: "Docs i18n", goal: "文档多语言", status: "active", created: ts(-900), last_activity: ts(5), stale: false, count: 0, refs: [], items: [] }];
    const talk = [
      { id: "c2", ts: ts(4), from: "lead@primary", kind: "notice", text: "日文已完成 80%，剩下 API 文档", channel: "docs-i18n" },
      { id: "c3", ts: ts(5), from: "lead@primary", kind: "notice", text: "日文报告", channel: "docs-i18n", attachments: ["/media/1762650000000-ja.md"] },
    ];
    const app = await open("./App.tsx", {
      storage: STORAGE, width: 1400, height: 800, platform: "macos",
      network: { ...hub([], talk), [`GET ${URL}/api/channels`]: { body: { channels: chans } }, [`GET ${URL}/api/channels/feed?*`]: { body: { events: talk } },
        [`GET ${URL}/media/*`]: { body: "# Japanese\n\nAll strings are translated." } },
    });
    await app.waitFor("id:side-project-docs-i18n");
    await app.press("id:side-project-docs-i18n");
    await app.waitFor("text:日文已完成 80%，剩下 API 文档");
    await app.type("id:composer", "草稿");
    const draft = app.value("id:composer");
    await app.drag("text:日文已完成 80%，剩下 API 文档", { x: 40, y: 0 });
    await app.keyboard.press("x");
    expect(app.value("id:composer")).toBe(draft);
    // the report stays closed until the user opens it
    await app.press("id:doc-attachment");
    await app.waitUntil(() => app.shows("text:All strings are translated."));
    await app.type("id:composer", "草稿");
    const again = app.value("id:composer");
    await app.drag("text:All strings are translated.", { x: 40, y: 0 });
    await app.keyboard.press("y");
    expect(app.value("id:composer")).toBe(again);
  });

  test("a task's conversation stays on its page: the main channel skips it, old messages load, and its cards can be answered there", async () => {
    const posts: { text: string; reply_to?: string }[] = [];
    const said = [
      { id: "e20", ts: ts(20), from: "owner", kind: "owner", ref: "T-0005", thread: true, text: "只在任务里说的话" },
      { id: "e21", ts: ts(21), from: "hub", kind: "system", ref: "T-0005", thread: true, text: "任务里的回复" },
      { id: "e22", ts: ts(22), from: "dev@linux-box", kind: "notice", ref: "T-0005", text: "主要结果在主会话" },
    ];
    const net = {
      ...hub(posts, said),
      [`GET ${URL}/api/tasks/get?*`]: { body: { id: "T-0005", title: "t", agent: "lead", state: "done", decisions: ["D-0701"], events: [
        { id: "e1", ts: ts(1), from: "dev@linux-box", kind: "notice", ref: "T-0005", text: "很久以前的对话" },
        { id: "e2", ts: ts(2), from: "dev@linux-box", kind: "decision", ref: "D-0701", text: "要合并吗？", options: ["A: 合并", "B: 等"] },
      ] } },
    };
    const app = await open("./App.tsx", { storage: STORAGE, network: net, width: 1200, height: 800, platform: "macos" });
    await app.waitFor("text:主要结果在主会话");
    expect(app.shows("text:只在任务里说的话")).toBe(false);
    expect(app.shows("text:任务里的回复")).toBe(false);
    await app.press("text:T-0005 >> nth=0");
    await app.waitFor("text:很久以前的对话");
    expect(app.shows("text:只在任务里说的话")).toBe(true);
    expect(app.shows("text:任务里的回复")).toBe(true);
    await app.press("text:/A: 合并/");
    await app.waitUntil(() => posts.length === 1);
    expect(posts[0]).toEqual({ text: "D-0701 A", reply_to: "D-0701", thread: true });
  });

    test("a decision's PR references are links, host-lettered ids are chips, option buttons shorten PR links", async () => {
    const app = await open("./App.tsx", { storage: STORAGE, network: hub([], [prDecision]), width: 1200, height: 800, platform: "macos" });
    await app.waitFor("text:/D-H0002/");
    expect(app.shows("id:gh-chip-nsh-747")).toBe(false);
    expect(app.shows("text:/A: squash 合并 nsh#747 — 进入发布/")).toBe(true);
    expect(app.shows("text:/github\\.com\\/acme\\/nsh/")).toBe(false);
    await app.press("text:nsh #747");
    expect(app.openedUrls()).toEqual(["https://github.com/acme/nsh/issues/747"]);
    // repositories no link names stay text
    expect(app.shows("text:/other#3/")).toBe(true);
    // the recommendation marks its option instead of a line of its own
    expect(app.shows("text:/建议：\\*?A/")).toBe(false);
    expect(app.shows("text:Recommended")).toBe(true);
  });

  test("a bare #746 links to the repository its thread names", async () => {
    const thread = [
      prDecision,
      { id: "e10", ts: ts(10), from: "owner", kind: "owner", ref: "T-0129", text: "Review NSH#746, 754 770" },
      { id: "e11", ts: ts(11), from: "lead@linux-box", kind: "notice", ref: "T-0129", text: "都审完了。可以合并：#746（重跑 CI）、#770（要等 `#763` 先合）。" },
    ];
    const app = await open("./App.tsx", { storage: STORAGE, network: hub([], thread), width: 1200, height: 800, platform: "macos" });
    await app.waitFor("text:#770");
    await app.press("text:#770");
    await app.press("text:NSH#746");
    expect(app.openedUrls()).toEqual(["https://github.com/acme/nsh/issues/770", "https://github.com/acme/nsh/issues/746"]);
  });

  test("a #N after a repository the channel never linked stays text, not the one named before it", async () => {
    const thread = [
      { id: "e10", ts: ts(10), from: "lead@linux-box", kind: "notice", text: "见 https://github.com/acme/core-api/pull/41" },
      { id: "e11", ts: ts(11), from: "lead@linux-box", kind: "notice", text: "core-api #41 只等评审。video-tool #2、#3 和 docs #12 都能合并。\ncore-api：#42 待审；\ndocs：#13 无检查记录。" },
    ];
    const app = await open("./App.tsx", { storage: STORAGE, network: hub([], thread), width: 1200, height: 800, platform: "macos" });
    await app.waitFor("text:#42");
    for (const n of ["#2", "#3", "#12", "#13"]) expect(app.shows(`text:${n}`)).toBe(false);
    await app.press("text:core-api #41");
    await app.press("text:#42");
    expect(app.openedUrls()).toEqual(["https://github.com/acme/core-api/issues/41", "https://github.com/acme/core-api/issues/42"]);
  });

  test("a paragraph links each PR once: the bare URL after its ref is dropped", async () => {
    const thread = [
      { id: "e10", ts: ts(10), from: "reviewer@linux-box", kind: "notice", text: "已评审 NSH #1394 https://github.com/acme/nsh/pull/1394 ，没发现问题。" },
    ];
    const app = await open("./App.tsx", { storage: STORAGE, network: hub([], thread), width: 1200, height: 800, platform: "macos" });
    await app.waitFor("text:NSH #1394");
    expect(app.shows("text:nsh#1394")).toBe(false);
    await app.press("text:NSH #1394");
    expect(app.openedUrls()).toEqual(["https://github.com/acme/nsh/issues/1394"]);
  });

  test("an answer quotes the card it replies to; pressing the quote previews it, Go to message goes back", async () => {
    const reply = { id: "e9", ts: ts(9), from: "owner", kind: "owner", ref: "D-0001", text: "B，但先跑一遍测试" };
    const app = await open("./App.tsx", { storage: STORAGE, network: hub([], [reply]), width: 1200, height: 800, platform: "macos" });
    await app.waitFor("id:reply-to-D-0001");
    expect(app.shows("text:要不要升级依赖？建议：B >> nth=1")).toBe(true);
    await app.press("id:reply-to-D-0001");
    await app.waitFor("id:reply-preview-D-0001");
    await app.press("id:reply-goto-D-0001");
    await app.waitUntil(() => !app.shows("id:reply-preview-D-0001"));
  });

  test("answers a decision with one tap, in the chat and on the overview", async () => {
    const posts: { text: string; reply_to?: string }[] = [];
    const app = await open("./App.tsx", { storage: STORAGE, network: hub(posts), width: 1200, height: 800, platform: "macos" });
    await app.waitFor("id:opt-D-0001-B");
    await app.waitFor("id:nav-workbench-count");
    await app.press("id:opt-D-0001-B");
    // the sidebar's count drops the moment the answer is chosen, before it is even posted
    expect(app.shows("id:nav-workbench-count")).toBe(false);
    expect(posts).toEqual([]);
    await app.waitUntil(() => posts.length === 1);
    expect(posts[0]).toMatchObject({ text: "D-0001 B" });
    expect(app.shows("id:nav-workbench-count")).toBe(false);

    const sent: { text: string; reply_to?: string }[] = [];
    const overview = await open("./App.tsx", { storage: { ...STORAGE, "hub.home": "overview" }, network: hub(sent), width: 1200, height: 800, platform: "macos" });
    await overview.waitFor("id:needs-you >> id:opt-D-0001-B");
    await overview.press("id:opt-D-0001-B");
    // the card is gone at once, and until it is posted the answer can be taken back
    expect(overview.shows("id:needs-you")).toBe(false);
    await overview.press("id:answer-sent >> text:Undo");
    await overview.waitFor("id:needs-you >> id:opt-D-0001-A");
    await overview.press("id:opt-D-0001-A");
    expect(overview.shows("id:needs-you")).toBe(false);
    await overview.waitUntil(() => sent.length === 1);
    expect(sent[0]).toMatchObject({ text: "D-0001 A" });
    await overview.waitUntil(() => !overview.shows("id:answer-sent"));
    expect(overview.shows("id:needs-you")).toBe(false);
  });

  test("a card asked again: only the newest one can be answered, in the chat and on the overview", async () => {
    const again = [
      { id: "r1", ts: ts(10), from: "hub", kind: "decision", ref: "D-0801", text: "发布 1.4.0 吗？", options: ["A: 发布 1.4.0", "B: 再等等"] },
      { id: "r2", ts: ts(20), from: "hub", kind: "decision", ref: "D-0801", text: "发布 1.4.1 吗？", options: ["A: 发布 1.4.1", "B: 再等等"] },
    ];
    const posts: { text: string; reply_to?: string }[] = [];
    const app = await open("./App.tsx", { storage: STORAGE, network: hub(posts, again), width: 1200, height: 1100, platform: "macos" });
    await app.waitFor("id:replaced-r1");
    expect(app.shows("id:replaced-r2")).toBe(false);
    await app.press("id:msg-r1 >> id:opt-D-0801-A").catch(() => {}); // disabled
    await app.press("id:msg-r2 >> id:opt-D-0801-A");
    await app.waitUntil(() => posts.length === 1);
    expect(posts.map((p) => p.text)).toEqual(["D-0801 A"]);

    const overview = await open("./App.tsx", { storage: { ...STORAGE, "hub.home": "overview" }, network: { ...hub([], again), [`GET ${URL}/api/status`]: { body: { ...status, decisions: [{ id: "D-0801", kind: "decision", question: "发布 1.4.1 吗？", held: true }] } } }, width: 1200, height: 1100, platform: "macos" });
    await overview.waitFor("id:needs-you >> text:/发布 1.4.1/");
    expect(overview.shows("id:needs-you >> text:/发布 1.4.0/")).toBe(false);
  });

  test("an answer given in a project counts everywhere at once, not only in that project", async () => {
    const card = { id: "c1", ts: ts(7), from: "dev@linux-box", kind: "decision", ref: "D-0001", text: "要不要升级依赖？", options: ["A: 不升级", "B: 升级"], channel: "shop" };
    const chans = [{ slug: "shop", name: "Shop", goal: "", status: "active", created: ts(-900), last_activity: ts(7), stale: false, count: 1, refs: ["D-0001"], items: [] }];
    const app = await open("./App.tsx", {
      storage: { ...STORAGE, "hub.home": "overview" }, width: 1200, height: 800, platform: "macos",
      network: { ...hub([]), [`GET ${URL}/api/channels`]: { body: { channels: chans } }, [`GET ${URL}/api/channels/feed?*`]: { body: { events: [card] } } },
    });
    await app.waitFor("id:side-project-shop");
    await app.press("id:side-project-shop");
    await app.waitFor("id:opt-D-0001-B");
    await app.press("id:opt-D-0001-B");
    await app.press("id:nav-workbench");
    // the answer can still be on its way: the sidebar and the overview agree that nothing waits
    await app.waitFor("id:workbench");
    expect(app.shows("id:needs-you")).toBe(false);
    expect(app.shows("id:nav-workbench-count")).toBe(false);
  });

  test("a next-steps menu takes several items at once", async () => {
    const posts: { text: string; reply_to?: string }[] = [];
    const menu = { id: "menu-1", ts: ts(9), from: "dev@linux-box", kind: "menu", ref: "D-0900", text: "*D-0900* · dev：团队空闲了，下一步做哪些？\n1. [rust-maintainer] 修复快捷键串窗\n2. [rust-maintainer] 修复窗口属性丢失\n3. [rust-maintainer] 修复依赖冲突\n建议：*1*",
      options: ["1. [rust-maintainer] 修复快捷键串窗", "2. [rust-maintainer] 修复窗口属性丢失", "3. [rust-maintainer] 修复依赖冲突"] };
    const app = await open("./App.tsx", { storage: STORAGE, network: hub(posts, [menu]), width: 1200, height: 800, platform: "macos" });
    await app.waitFor("id:proposal-D-0900-1");
    await app.press("id:proposal-D-0900-1");
    await app.press("id:proposal-D-0900-3");
    await app.waitFor("Approve selected (2)");
    await app.press("id:approve-D-0900");
    await app.waitUntil(() => posts.length === 1);
    expect(posts[0]).toMatchObject({ text: "D-0900 1,3" });
  });

  test("replies to an agent's message: the reply names its task and quotes it", async () => {
    const posts: { text: string; reply_to?: string }[] = [];
    const said = { id: "e9", ts: ts(9), from: "dev@linux-box", kind: "notice", ref: "T-0125", text: "\n  \t nsh #812   主要修的是文字排版\n细节在 PR 里" };
    const app = await open("./App.tsx", { storage: STORAGE, network: hub(posts, [said]), width: 1200, height: 800, platform: "macos" });
    await app.waitFor("id:reply-e9");
    expect(app.shows("id:reply-e1")).toBe(false); // a message with no task can't be replied to
    await app.hover("text:/主要修的是文字排版/");
    await app.press("id:reply-e9");
    await app.waitFor("id:reply-chip");
    expect(app.shows("id:reply-chip >> text:nsh #812 主要修的是文字排版")).toBe(true);
    expect(app.shows("id:reply-chip >> text:/Noob/")).toBe(false); // no name: everything is said by Noob
    await app.type("id:composer", "为何我看图片不清晰呢");
    await app.press("id:send");
    await app.waitUntil(() => posts.length === 1, { timeout: 10_000 });
    expect(posts[0]).toMatchObject({ text: "为何我看图片不清晰呢", reply_to: "T-0125" });
    expect(app.shows("id:reply-chip")).toBe(false);
    await app.waitFor("id:reply-to-T-0125");
    expect(app.shows("text:/Noob: nsh #812 +主要修的是文字排版/")).toBe(true);
  });

  test("a question can be ignored from its card in the chat or on the overview", async () => {
    const posts: { text: string; reply_to?: string }[] = [];
    const app = await open("./App.tsx", { storage: STORAGE, network: hub(posts, [prDecision]), width: 1200, height: 800, platform: "macos" });
    await app.waitFor("id:ignore-D-H0003");
    await app.press("id:ignore-D-H0003");
    await app.waitUntil(() => posts.length === 1);
    expect(posts[0]).toMatchObject({ text: "D-H0003 忽略" });
    await app.waitFor("text:/^Ignored$/");
    await app.press("Overview");
    await app.press("id:needs-you >> id:ignore-D-0001");
    await app.waitUntil(() => posts.length === 2);
    expect(posts[1]).toMatchObject({ text: "D-0001 忽略" });
    await app.waitUntil(() => !app.shows("id:needs-you"));
  });

  test("the sidebar's right-click menu ends a running task; a stuck one is ended on its page", async () => {
    const cancels: unknown[] = [];
    const stuck = { id: "T-0003", title: "升级依赖", agent: "dev", state: "blocked", decision: "D-0001", updated: ts(20) };
    const withTask = { ...status, recent: [stuck, ...status.recent], decisions: [{ ...status.decisions[0], task: "T-0003" }] };
    const app = await open("./App.tsx", {
      storage: STORAGE, width: 1200, height: 800, platform: "macos",
      network: { ...hub([]), [`GET ${URL}/api/status`]: { body: withTask }, [`GET ${URL}/api/tasks?*`]: { body: { tasks: withTask.recent, total: 2 } },
        [`GET ${URL}/api/tasks/get?*`]: { body: { ...stuck, runs: [] } },
        [`POST ${URL}/api/tasks/cancel`]: (r: { body?: string | null }) => { cancels.push(JSON.parse(r.body!)); return { body: { ok: true } }; } },
    });
    await app.waitFor("text:截图检查 gallery");
    app.onDialog((d) => (d.title === "Cancel T-0007?" ? "Cancel task" : null));
    await app.rightClick("text:截图检查 gallery");
    await app.press("id:side-cancel-T-0007");
    await app.waitUntil(() => cancels.length === 1);
    expect(cancels[0]).toEqual({ id: "T-0007" });
    app.onDialog((d) => (d.title === "Mark T-0007 as done?" ? "Mark as done" : null));
    await app.rightClick("text:截图检查 gallery");
    await app.press("id:side-done-T-0007");
    await app.waitUntil(() => cancels.length === 2);
    expect(cancels[1]).toEqual({ id: "T-0007", done: true });
    await toAllTasks(app);
    await app.press("label:T-0003 升级依赖");
    app.onDialog((d) => (d.title === "Cancel T-0003?" ? "Cancel task" : null));
    await app.press("id:cancel-task");
    await app.waitUntil(() => cancels.length === 3);
    expect(cancels[2]).toEqual({ id: "T-0003" });
  });

  test("a task that could not be cancelled says so and keeps its buttons", async () => {
    const task = { ...status.active[0], state: "active" };
    const app = await open("./App.tsx", { storage: STORAGE, width: 1200, height: 800, platform: "macos", network: { ...hub([]), [`GET ${URL}/api/status`]: { body: { ...status, active: [task] } }, [`GET ${URL}/api/tasks/get?*`]: { body: { ...task, runs: [] } }, [`POST ${URL}/api/tasks/cancel`]: { status: 503, body: { error: "down" } } } });
    await app.press("text:截图检查 gallery");
    await app.waitFor("id:cancel-task");
    app.onDialog(() => "Cancel task");
    await app.press("id:cancel-task");
    await app.waitFor("text:down");
    expect(app.shows("id:cancel-task")).toBe(true);
  });

  test("Other instructions replies to the item from the composer", async () => {
    const posts: { text: string; reply_to?: string }[] = [];
    const app = await open("./App.tsx", { storage: STORAGE, network: hub(posts), width: 1200, height: 800, platform: "macos" });
    await app.waitFor("id:opt-D-0001-B");
    await app.press("id:other-D-0001");
    await app.waitFor("id:reply-chip >> text:要不要升级依赖？建议：B");
    await app.type("id:composer", "先等一周");
    await app.keyboard.press("mod+enter");
    await app.waitUntil(() => posts.length === 1);
    expect(posts[0]).toMatchObject({ text: "先等一周", reply_to: "D-0001" });
    expect(app.value("id:composer")).toBe("");
  });

  test("a message's quick actions copy its text and reply to its task", async () => {
    const posts: { text: string; reply_to?: string }[] = [];
    const done = { id: "e8", ts: ts(8), from: "lead@mac", kind: "notice", ref: "T-0009", text: "T-0009 已完成，PR 已开" };
    const app = await open("./App.tsx", { storage: STORAGE, network: hub(posts, [done]), width: 1200, height: 800, platform: "macos" });
    await app.waitFor("id:copy-e8");
    await app.hover("text:/已完成，PR 已开/");
    await app.press("id:copy-e8");
    await app.waitUntil(() => app.clipboard() === "T-0009 已完成，PR 已开");
    await app.waitFor("label:Copied");
    // an open question answers through its card, so it has no reply action
    expect(app.shows("id:reply-e2")).toBe(false);
    await app.press("id:reply-e8");
    await app.waitFor("id:reply-chip >> text:T-0009 已完成，PR 已开");
    await app.type("id:composer", "再加个截图");
    await app.keyboard.press("mod+enter");
    await app.waitUntil(() => posts.length === 1);
    expect(posts[0]).toMatchObject({ text: "再加个截图", reply_to: "T-0009" });
  });

  test("a machine opens its page, and its tasks open theirs", async () => {
    const app = await open("./App.tsx", { storage: STORAGE, network: hub([]), width: 1200, height: 800, platform: "macos" });
    await toMachine(app);
    expect(app.shows("id:page-host >> text:linux-box")).toBe(true);
    await app.waitFor("id:page-host >> text:Running");
    await app.waitFor("60% used");
    await app.press("id:page-host >> label:T-0005 修复登录页");
    await app.waitFor("Task T-0005");
  });

  test("a machine page on a phone keeps a long latest step inside the screen", async () => {
    const step = "Bash · Capture phone screenshots and compare every page with the desktop layout";
    const host = { ...status.hosts[0], running: [{ ...status.hosts[0].running[0], activity: { at: new Date().toISOString(), step, model: "claude-opus-5-6" } }] };
    const app = await open("./App.tsx", {
      storage: STORAGE, width: 390, height: 844, platform: "ios",
      network: { ...hub([]), [`GET ${URL}/api/status`]: { body: { ...status, hosts: [host] } } },
    });
    await app.press("label:Menu");
    await toMachine(app);
    await app.waitFor("id:page-host >> text:Running");
    expect(app.shows("id:page-host >> text:截图检查 gallery")).toBe(true);
  });

  test("all tasks: older ones load page by page, and any of them opens", async () => {
    const row = (i: number) => ({ id: `T-${1000 + i}`, title: `旧任务 ${i}`, agent: "lead", state: "done", updated: ts(1) });
    const app = await open("./App.tsx", {
      storage: STORAGE, width: 1200, height: 800, platform: "macos",
      network: {
        ...hub([]),
        [`GET ${URL}/api/tasks?*`]: (r: { url: string }) => {
          const u = new ParsedURL(r.url), offset = Number(u.searchParams.get("offset"));
          if (u.searchParams.get("q")) return { body: { tasks: [row(70)], total: 1 } };
          return { body: { tasks: Array.from({ length: offset ? 20 : 50 }, (_, i) => row(i + offset)), total: 70 } };
        },
        [`GET ${URL}/api/tasks/get?*`]: { body: { ...row(1), request: "很久以前的请求", runs: [{ ts: ts(1), host: "h", cli: "claude", status: "done", summary: "早就做完了" }] } },
      },
    });
    await toAllTasks(app);
    await app.waitFor("旧任务 0");
    await app.waitFor("Load more (20 left)");
    await app.press("id:task-more");
    await app.waitFor("旧任务 69");
    await app.press("label:T-1001 旧任务 1");
    await app.waitFor("很久以前的请求");
    await app.waitFor("早就做完了");
  });

  test("all tasks: Return searches, the result line names the query, and clearing brings every task back", async () => {
    const row = (i: number) => ({ id: `T-${1000 + i}`, title: `旧任务 ${i}`, agent: "lead", state: "done", updated: ts(1) });
    const app = await open("./App.tsx", {
      storage: STORAGE, width: 1200, height: 800, platform: "macos",
      network: {
        ...hub([]),
        [`GET ${URL}/api/tasks?*`]: (r: { url: string }) => {
          const q = new ParsedURL(r.url).searchParams.get("q");
          if (q) return { body: { tasks: [row(70)], total: 1 } };
          return { body: { tasks: Array.from({ length: 3 }, (_, i) => row(i)), total: 3 } };
        },
      },
    });
    await toAllTasks(app);
    await app.waitFor("旧任务 0");
    expect(app.shows("Search")).toBe(false); // no separate button: Return searches
    await app.type("id:task-search", "旧任务 70");
    await app.submit("id:task-search");
    await app.waitFor("1 task matches “旧任务 70”");
    expect(app.shows("旧任务 0")).toBe(false);
    await app.press("id:task-search-clear");
    await app.waitFor("旧任务 0");
    expect(app.shows("task matches")).toBe(false);
  });

  test("all tasks: each row reads the state and the latest result under its title", async () => {
    const tasks = [
      { id: "T-2001", title: "Release Editor v0.2.7", agent: "release-manager", state: "active", updated: ts(1) },
      { id: "T-2002", title: "Review #5767 input method prefix", agent: "reviewer", state: "blocked", updated: ts(8), summary: "Asked the author to keep start internal; the fix stays, the public API does not change." },
      { id: "T-2003", title: "Fix ScrollView blank space after a taller window", agent: "rust-maintainer", state: "done", updated: ts(30), summary: "Opened PR #5771: the offset is clamped again whenever the viewport grows." },
      { id: "T-2004", title: "Windows Input shows boxes for Chinese typed via WM_CHAR", agent: "rust-maintainer", state: "failed", updated: ts(90), summary: "RichEdit kept the Latin font for WM_CHAR input; needs the paste path instead." },
      { id: "T-2005", title: "Triage new issues", agent: "dispatcher", state: "inbox", updated: ts(120) },
      { id: "T-2006", title: "Retry the gui-bench run", agent: "planner", state: "cancelled", updated: ts(200) },
    ];
    for (const scheme of ["light", "dark"] as const) {
      const app = await open("./App.tsx", {
        storage: STORAGE, width: 1100, height: 640, platform: "macos",
        network: { ...hub([]), [`GET ${URL}/api/tasks?*`]: { body: { tasks, total: tasks.length } } },
      });
      app.setColorScheme(scheme);
      await toAllTasks(app);
      await app.waitFor("Fix ScrollView blank space after a taller window");
      await app.waitFor("text:/Opened PR #5771/");
      await app.waitFor("id:task-history >> text:Needs your decision");
      if (process.env.NOOB_SHOT) await app.screenshot(`${process.env.NOOB_SHOT}/task-history-${scheme}.png`);
    }
  });

  test("all tasks: the filter menu narrows the list to one status and Show all clears it", async () => {
    const tasks = [
      { id: "T-2101", title: "Release Editor v0.2.7", agent: "release-manager", state: "active", updated: ts(1) },
      { id: "T-2102", title: "Fix ScrollView blank space after a taller window", agent: "rust-maintainer", state: "done", updated: ts(30), summary: "Opened PR #5771." },
      { id: "T-2103", title: "Measure Player sidebar frames", agent: "rust-maintainer", state: "done", updated: ts(60), summary: "Worst frame 7.9 ms." },
    ];
    const asked: string[] = [];
    for (const scheme of ["light", "dark"] as const) {
      const app = await open("./App.tsx", {
        storage: STORAGE, width: 1100, height: 640, platform: "macos",
        network: { ...hub([]), [`GET ${URL}/api/tasks?*`]: (req: { url: string }) => {
          asked.push(req.url);
          const shown = req.url.includes("state=done") ? tasks.filter((t) => t.state === "done") : tasks;
          return { body: { tasks: shown, total: shown.length } };
        } },
      });
      app.setColorScheme(scheme);
      await toAllTasks(app);
      await app.waitFor("Release Editor v0.2.7");
      // a frame has to land before the trigger takes a press in the headless window; a capture waits for one
      // without --target there is no platform to draw, and no frame to wait for either
      await app.screenshot(`${process.env.NOOB_SHOT ?? "/tmp"}/task-filter-closed-${scheme}.png`).catch(() => {});
      await app.press("id:task-filter");
      await app.waitFor("id:task-filter-done");
      await app.press("id:task-filter-done");
      await app.waitFor("id:task-filter-count");
      expect(app.shows("Release Editor v0.2.7")).toBe(false);
      expect(app.shows("Measure Player sidebar frames")).toBe(true);
      if (process.env.NOOB_SHOT) await app.screenshot(`${process.env.NOOB_SHOT}/task-filter-done-${scheme}.png`);
      await app.press("id:task-filter-clear");
      await app.waitFor("Release Editor v0.2.7");
      // the same menu orders the list: newest created first
      await app.press("id:task-filter");
      await app.waitFor("id:task-sort-created");
      await app.press("id:task-sort-created");
      await app.waitFor("Release Editor v0.2.7");
    }
    expect(asked.some((u) => u.includes("state=done"))).toBe(true);
    expect(asked.some((u) => u.includes("sort=created"))).toBe(true);
  });

  test("the sidebar lists the projects busy most recently and every one with something unread; the rest are on their page", async () => {
    const room = (i: number, over: object = {}) => ({ slug: `p${i}`, name: `P${i}`, goal: `goal ${i}`, status: "active", created: ts(-900), last_activity: ts(-i * 10), stale: false, count: 0, refs: [], items: [], ...over });
    const chans = [...Array.from({ length: 7 }, (_, i) => room(i)), room(7, { stale: true }), room(8, { status: "archived", last_activity: ts(10) })];
    const news = { id: "n6", ts: ts(5), from: "lead@mac", kind: "notice", text: "P6 上线了", channel: "p6" };
    const app = await open("./App.tsx", {
      storage: STORAGE, width: 1200, height: 800, platform: "macos",
      network: { ...hub([], [news]), [`GET ${URL}/api/channels`]: { body: { channels: chans } }, [`GET ${URL}/api/channels/feed?*`]: { body: { events: [] } } },
    });
    await app.waitFor("id:side-project-unread-p6");
    const listed = () => chans.map((c) => c.slug).filter((slug) => app.shows(`id:side-project-${slug}`));
    expect(listed()).toEqual(["p0", "p1", "p2", "p3", "p4", "p6"]);
    await app.press("id:nav-projects");
    await app.press("id:project-p7");
    await app.waitFor("id:channel-stale");
    expect(app.shows("id:channel-page >> text:goal 7")).toBe(true);
    expect(listed()).toEqual(["p0", "p1", "p2", "p3", "p4", "p6", "p7"]); // the open one is there too
  });

  test("a channel is its own room: messages sent there carry the channel, and its talk stays out of the main chat", async () => {
    const posts: any[] = [];
    const chans = [{ slug: "docs-i18n", name: "Docs i18n", goal: "文档多语言", status: "active", created: ts(-900), last_activity: ts(5), stale: false, count: 0, refs: [], items: [] }];
    const talk = [
      { id: "c1", ts: ts(3), from: "owner", kind: "owner", text: "日文翻译进度如何？", channel: "docs-i18n" },
      { id: "c2", ts: ts(4), from: "lead@primary", kind: "notice", text: "日文已完成 80%，剩下 API 文档", channel: "docs-i18n" },
    ];
    const app = await open("./App.tsx", {
      storage: STORAGE, width: 1200, height: 800, platform: "macos",
      network: { ...hub(posts, talk), [`GET ${URL}/api/channels`]: { body: { channels: chans } }, [`GET ${URL}/api/channels/feed?*`]: { body: { events: talk } } },
    });
    await app.waitFor("id:composer");
    expect(app.shows("日文已完成 80%，剩下 API 文档")).toBe(false);
    await app.waitFor("id:side-project-docs-i18n");
    await app.press("id:side-project-docs-i18n");
    await app.waitFor("日文已完成 80%，剩下 API 文档");
    await app.type("id:composer", "韩文也一起补上");
    await app.press("id:send");
    await app.waitUntil(() => posts.length === 1, { timeout: 10_000 });
    expect(posts[0]).toMatchObject({ text: "韩文也一起补上", channel: "docs-i18n" });
    await app.waitFor("韩文也一起补上");
    await app.press("id:nav-workbench");
    await app.waitFor("id:opt-D-0001-B"); // the main chat again
    expect(app.shows("韩文也一起补上")).toBe(false);
    expect(app.shows("日文已完成 80%，剩下 API 文档")).toBe(false);
  });

  test("a dropped connection stays quiet until reconnecting keeps failing", async () => {
    const app = await open("./App.tsx", { storage: STORAGE, network: hub([]) });
    await app.waitFor("id:composer");
    expect(app.shows("text:/Lost connection/")).toBe(false);
    await app.waitUntil(() => app.shows("text:/Lost connection/"), { timeout: 30_000 });
  });

  test("a task no online machine can run says which machine it waits for", async () => {
    const nohost = { id: "T-0097", title: "在 Windows 上实测拖入文件", agent: "reviewer", state: "nohost", needs: "os:windows", created: ts(40), updated: ts(40) };
    const app = await open("./App.tsx", {
      storage: STORAGE, width: 1200, height: 800, platform: "macos",
      network: { ...hub([]), [`GET ${URL}/api/status`]: { body: { ...status, recent: [nohost, ...status.recent] } } },
    });
    await app.press("Overview");
    await app.waitFor("1 task waits for: Windows machine");
    await app.press("id:problem-nohost:os:windows");
    await app.waitFor("id:task-nohost");
    expect(app.shows("id:cancel-task")).toBe(true);
    expect(app.shows("id:finish-task")).toBe(true);
  });

  test("an automation's run waiting on something slow stays in the list, and can be cancelled", async () => {
    const parked = { id: "T-0236", title: "macos-check · 2026-11-04 10:00", agent: "rust-maintainer", state: "parked", started: ts(40), updated: ts(40) };
    // more finished after it than a page of the history holds
    const newer = Array.from({ length: 50 }, (_, i) => ({ id: `T-${1000 + i}`, title: `Later ${i}`, state: "done", updated: ts(50) }));
    const app = await open("./App.tsx", {
      storage: STORAGE, width: 1200, height: 800, platform: "macos",
      network: { ...hub([]), [`GET ${URL}/api/status`]: { body: { ...status, recent: [parked, ...status.recent] } }, [`GET ${URL}/api/tasks/get?*`]: { body: { ...parked, runs: [] } },
        [`GET ${URL}/api/tasks?*`]: (r: { url: string }) => ({ body: r.url.includes("state=waiting") ? { tasks: [parked], total: 1 } : { tasks: newer, total: 51 } }) },
    });
    await app.press("Overview");
    await app.press("id:queued >> text:1 waiting");
    await app.waitFor("id:task-history >> text:Waiting on external result");
    await app.press("label:T-0236 macos-check · 2026-11-04 10:00");
    await app.waitFor("id:cancel-task");
  });

  test("a downloaded OTA keeps its restart while settings offers the newer shell in NSH's update window", async () => {
    const calls: string[] = [];
    const prompts: unknown[] = [];
    let downloads = 0;
    const app = await open("./App.tsx", {
      storage: STORAGE, width: 1200, height: 800, platform: "macos",
      network: { ...hub([]), [`GET ${URL}/api/settings`]: { status: 500 } },
      modules: { "nsh/updater": {
        shellInfo: { version: "0.3.18", build: 18, nshVersion: "0.5.0", packages: true },
        runningPackage: null,
        checkForPackage: () => { calls.push("package-check"); return { version: "0.3.19", build: 19 }; },
        downloadPackage: () => { calls.push("package-download"); },
        checkForUpdate: () => { calls.push("shell-check"); return { version: "0.3.19", url: "https://example.com/noob.zip", canInstall: true, shell: false }; },
        downloadUpdate: () => { downloads++; },
        installAndRestart: () => { calls.push("install"); },
        promptForUpdate: (options: unknown) => { prompts.push(options); },
      } },
    });
    await app.press("id:user-menu");
    await app.press("id:settings");
    await app.press("id:settings-tab-version");
    await app.waitFor("Update shell to 0.3.19", { timeout: 15000 });
    expect(calls).toEqual(["package-check", "package-download", "shell-check"]);
    expect(downloads).toBe(0);
    expect(app.shows("id:shell-update-dot")).toBe(true);
    // The OTA is not hidden behind the shell: the sidebar still restarts into it.
    expect(app.shows("id:app-update")).toBe(true);
    await app.press("label:Update shell to 0.3.19");
    // NSH's window shows the notes, then downloads and installs; the button itself downloads nothing.
    await app.waitUntil(() => prompts.some((o) => (o as { quiet?: boolean }).quiet === false));
    expect(prompts.at(-1)).toEqual({ quiet: false, locale: "en" });
    expect(downloads).toBe(0);
    expect(calls).not.toContain("install");
  });

  test("the TestFlight app says who updates it, with no check and no warning", async () => {
    const app = await open("./App.tsx", {
      storage: STORAGE, width: 1200, height: 800, platform: "ios",
      network: { ...hub([]), [`GET ${URL}/api/settings`]: { status: 500 } },
      modules: { "nsh/updater": {
        shellInfo: { version: null, build: null, nshVersion: "0.10.0", packages: false },
        runningPackage: null, checkForPackage: () => null, checkForUpdate: () => null,
      } },
    });
    await app.press("id:user-menu");
    await app.press("id:settings");
    await app.press("id:settings-tab-version");
    await app.waitFor("Updated by TestFlight");
    expect(app.shows("id:check-update")).toBe(false);
    expect(app.shows("id:version-shell")).toBe(false);
  });

  test("machines show the code they run, and settings updates them all after a confirm", async () => {
    let updates = 0;
    const app = await open("./App.tsx", {
      storage: STORAGE, width: 1200, height: 800, platform: "macos",
      network: { ...hub([]), [`GET ${URL}/api/settings`]: { status: 500 }, [`POST ${URL}/api/fleet/update`]: () => { updates++; return { body: { ok: true } }; } },
    });
    await toMachine(app);
    await app.waitFor("id:rev-linux-box");
    expect(app.shows("c1cc085")).toBe(true);
    await app.waitFor("id:lan-linux-box");
    expect(app.shows("text:****")).toBe(true);
    expect(app.shows("192.168.1.20")).toBe(false);
    expect(app.count("id:page-host >> id:primary-linux-box")).toBe(1);
    await app.press("id:user-menu");
    await app.press("id:settings");
    await app.press("id:settings-tab-version");
    await app.waitFor("id:version-linux-box");
    await app.waitFor("id:primary-linux-box");
    app.onDialog((d) => (d.title === "Update all machines?" ? "Cancel" : null));
    await app.press("id:update-fleet");
    await app.waitUntil(() => app.dialogs().length === 1);
    expect(updates).toBe(0);
    app.onDialog((d) => (d.title === "Update all machines?" ? "Update" : null));
    await app.press("id:update-fleet");
    await app.waitUntil(() => updates === 1);
    // busy at once, before any machine reports: a second click sends nothing
    await app.waitFor("Asking every machine to update…");
    expect(app.shows("Updating…")).toBe(true);
    const pressed = await app.press("id:update-fleet").then(() => "pressed", (e: Error) => e.message);
    expect(pressed).toContain("is disabled");
    expect(updates).toBe(1);
  });

  test("pinning an account shows the pin at once and holds the other Use until the machine takes it", async () => {
    const pins: unknown[] = [];
    const withAccounts = (mode: string) => ({ ...status, hosts: [{ ...status.hosts[0], accounts: [
      { cli: "claude", name: "default", auth: "oauth", mode, identity: "setup-token (shared)", state: "login" },
      { cli: "claude", name: "api", auth: "api", mode, identity: "gateway · shared key", state: "cooldown", until: ts(90) },
    ] }] });
    const app = await open("./App.tsx", {
      storage: STORAGE, width: 1200, height: 800, platform: "macos",
      network: { ...hub([]), [`GET ${URL}/api/status`]: { body: withAccounts("auto") },
        [`POST ${URL}/api/fleet/auth`]: (r: { body?: string | null }) => { pins.push(JSON.parse(r.body!)); return { body: { ok: true } }; } },
    });
    await toMachine(app);
    await app.waitFor("id:auth-use-claude-default");
    expect(app.shows("id:auth-stuck-claude")).toBe(false);
    await app.press("id:auth-use-claude-default");
    await app.waitUntil(() => pins.length === 1);
    expect(pins[0]).toEqual({ host: "linux-box", cli: "claude", mode: "oauth" });
    // the click shows at once: the subscription reads Pinned, the other Use waits for the machine
    await app.waitFor("id:auth-badge-claude-default");
    expect(app.shows("Pinned")).toBe(true);
    expect(app.shows("Switching… the machine picks it up with its next sync.")).toBe(true);
    const again = await app.press("id:auth-use-claude-api").then(() => "pressed", (e: Error) => e.message);
    expect(again).toContain("is disabled");
    // the machine took the pin, but the pinned login cannot run: say so instead of looking idle
    expect(app.shows("id:auth-stuck-claude")).toBe(false);
  });

  test("a machine pinned to an account that cannot run says it is stuck", async () => {
    const withAccounts = (mode: string) => ({ ...status, hosts: [{ ...status.hosts[0], accounts: [
      { cli: "claude", name: "default", auth: "oauth", mode, identity: "setup-token (shared)", state: "login" },
      { cli: "claude", name: "api", auth: "api", mode, identity: "gateway · shared key", state: "cooldown", until: ts(90) },
    ] }] });
    const taken = await open("./App.tsx", {
      storage: STORAGE, width: 1200, height: 800, platform: "macos",
      network: { ...hub([]), [`GET ${URL}/api/status`]: { body: withAccounts("oauth") } },
    });
    await toMachine(taken);
    await taken.waitFor("id:auth-stuck-claude");
    expect(taken.shows("id:auth-badge-claude-default")).toBe(true);
    expect(taken.shows("id:auth-use-claude-api")).toBe(true);
    expect(taken.shows("Switching… the machine picks it up with its next sync.")).toBe(false);
  });

  test("a failed update request says so and lets the owner try again", async () => {
    let updates = 0;
    const app = await open("./App.tsx", {
      storage: STORAGE, width: 1200, height: 800, platform: "macos",
      network: { ...hub([]), [`GET ${URL}/api/settings`]: { status: 500 }, [`POST ${URL}/api/fleet/update`]: () => { updates++; return { status: 503, body: {} }; } },
    });
    await app.press("id:user-menu");
    await app.press("id:settings");
    await app.press("id:settings-tab-version");
    app.onDialog((d) => (d.title === "Update all machines?" ? "Update" : null));
    await app.press("id:update-fleet");
    await app.waitFor("id:update-fleet-error");
    expect(app.shows("Couldn't start the update: the server answered 503. Try again.")).toBe(true);
    await app.press("id:update-fleet");
    await app.waitUntil(() => updates === 2);
  });

  test("while an update runs, each machine shows its progress and the button waits", async () => {
    const at = new Date(Date.now() - 60_000).toISOString();
    const mk = (state: string, detail?: string) => ({ at, ts: new Date().toISOString(), state, detail });
    const hosts = [
      { ...status.hosts[0], update: mk("waiting", "等 1 个任务跑完后重启") },
      { ...status.hosts[0], host: "mac-mini", update: mk("done", "abc1234") },
      { ...status.hosts[0], host: "old-box", update: undefined },
      { ...status.hosts[0], host: "win-box", update: mk("failed", "有本地改动或测试没通过，仍在运行旧代码") },
    ];
    const app = await open("./App.tsx", {
      storage: STORAGE, width: 1200, height: 800, platform: "macos",
      network: { ...hub([]), [`GET ${URL}/api/settings`]: { status: 500 }, [`GET ${URL}/api/status`]: { body: { ...status, hosts, update: { at } } } },
    });
    await app.press("id:user-menu");
    await app.press("id:settings");
    await app.press("id:settings-tab-version");
    await app.waitFor("等 1 个任务跑完后重启…");
    expect(app.shows("Updated to abc1234")).toBe(true);
    expect(app.shows("Waiting for a reply…")).toBe(true);
    expect(app.shows("Update failed: 有本地改动或测试没通过，仍在运行旧代码")).toBe(true);
    expect(app.shows("Updating · 1/4 done · 1 with problems")).toBe(true);
    expect(app.shows("Updating…")).toBe(true);
  });

  test("sends a task with the button, and the drawer opens on phones", async () => {
    const posts: { text: string; reply_to?: string }[] = [];
    const app = await open("./App.tsx", { storage: STORAGE, network: hub(posts) });
    await app.waitFor("id:composer");
    await app.press("label:Menu");
    await app.waitFor("id:side-nav");
    await app.press("label:Close menu");
    await app.waitUntil(() => !app.shows("id:side-nav"));
    await app.type("id:composer", "截图检查\n两个平台");
    await app.press("id:send");
    await app.waitUntil(() => posts.length === 1);
    expect(posts[0]).toMatchObject({ text: "截图检查\n两个平台" });
  });
});

test("projects share per-message read state with main chat, and Menu can mark all as read", async () => {
  const older = { id: "shared-old", ts: ts(59), from: "agent", kind: "notice", text: "Shared channel result", ref: "T-0700" };
  const c = { slug: "mail", name: "Mail", goal: "Mail quality", status: "active", created: ts(-900), last_activity: older.ts, stale: false, count: 1,
    items: [{ id: "T-0700", kind: "task", title: "Review mail", state: "done", updated: older.ts }] };
  const later: unknown[] = [];
  const app = await open("./App.tsx", { storage: STORAGE, width: 1200, height: 800, platform: "linux", network: {
    ...hub([]),
    [`GET ${URL}/api/feed?*`]: () => ({ body: { events: later.splice(0) } }),
    [`GET ${URL}/api/channels`]: { body: { channels: [c, { ...c, slug: "mail-perf", name: "Mail performance" }] } },
    [`GET ${URL}/api/tasks/get?*`]: { body: { id: "T-0700", title: "Review mail", agent: "lead", state: "done", request: "Review mail", runs: [], steps: [], events: [older] } },
    [`GET ${URL}/api/channels/feed?*`]: { body: { events: [older, { id: "step", ts: ts(-299), from: "agent", kind: "notice", text: "Running cargo test", ref: "T-0700", thread: true }, { id: "ack", ts: ts(-298), from: "hub", kind: "notice", text: "收到 D-1", ref: "T-0700" }] } },
  } });
  // The main chat reads everything at or above its newest row on screen, so the result arrives while another page is open.
  await app.press("id:nav-machines");
  await app.waitFor("id:page-machines");
  later.push(older);
  await app.waitFor("id:side-project-unread-mail", { timeout: 10000 });
  await app.waitFor("id:side-project-unread-mail-perf");
  await app.press("id:side-project-mail");
  await app.waitFor("text:Shared channel result");
  expect(app.shows("text:Running cargo test")).toBe(false); // task-thread steps stay on the task page
  expect(app.shows("text:收到 D-1")).toBe(false);
  await app.waitUntil(() => {
    const raw = app.storage()[`hub.read:${URL}`];
    return !!raw && JSON.parse(raw).ids.includes("shared-old");
  });
  expect(app.shows("id:side-project-unread-mail")).toBe(false);
  expect(app.shows("id:side-project-unread-mail-perf")).toBe(false);
  // a main-chat result arriving while the project is open stays unread, for Mark all as read to clear
  later.push({ id: "main-new", ts: ts(59.5), from: "agent", kind: "notice", text: "Main chat result" });
  await app.press("id:user-menu");
  await app.waitUntil(() => app.enabled("id:mark-all-read"), { timeout: 10000 });
  await app.waitFor("id:nav-unread"); // and the sidebar says so on every page
  await app.press("id:mark-all-read");
  await app.waitUntil(() => !app.shows("id:nav-unread"));
  await app.waitUntil(() => { const raw = app.storage()[`hub.read:${URL}`]; return !!raw && !!JSON.parse(raw).through; });
  await app.press("id:user-menu");
  await app.waitFor("id:mark-all-read");
  expect(app.enabled("id:mark-all-read")).toBe(false);
});

test("switching to a project with as many rows reads its newest message, not the last view's rows", async () => {
  // The list reports viewable rows by index; a project with the same rows as the one before reports nothing new.
  const room = (slug: string, name: string, at: string) => ({ slug, name, goal: name, status: "active", created: ts(-900), last_activity: at, stale: false, count: 1, refs: [], items: [] });
  const a = { id: "room-a", ts: ts(40), from: "agent", kind: "notice", text: "Room A update", channel: "room-a" };
  const b = { id: "room-b", ts: ts(50), from: "agent", kind: "notice", text: "Room B update", channel: "room-b" };
  const app = await open("./App.tsx", { storage: STORAGE, width: 1200, height: 800, platform: "macos", network: {
    ...hub([], [a, b]),
    [`GET ${URL}/api/channels`]: { body: { channels: [room("room-a", "Room A", a.ts), room("room-b", "Room B", b.ts)] } },
    [`GET ${URL}/api/channels/feed?*`]: (r: { url: string }) => ({ body: { events: r.url.includes("room-a") ? [a] : [b] } }),
  } });
  const readIds = () => { const raw = app.storage()[`hub.read:${URL}`]; return raw ? (JSON.parse(raw).ids as string[]) : []; };
  await app.waitFor("id:side-project-unread-room-a");
  await app.waitFor("id:side-project-unread-room-b");
  await app.press("id:side-project-room-a");
  await app.waitFor("text:Room A update");
  await app.waitUntil(() => readIds().includes("room-a"), { timeout: 10000 });
  await app.press("id:side-project-room-b");
  await app.waitFor("text:Room B update");
  await app.waitUntil(() => readIds().includes("room-b"), { timeout: 10000 });
  await app.waitUntil(() => !app.shows("id:side-project-unread-room-b"));
  expect(app.shows("id:unread-dot-room-b")).toBe(false);
});
