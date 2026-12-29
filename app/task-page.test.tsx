// One task in Today, opened from a message, and through a run changing state.
import { expect, open, test } from "nsh/test";
import { headlineOf } from "./pages/task";
import { whyFailed } from "./hub";
import { go, here, hub, status, STORAGE, ts, URL } from "./testing";

const wide = { width: 1280, height: 860, platform: "macos" as const, storage: STORAGE };
const phone = { width: 390, height: 844, platform: "ios" as const, storage: STORAGE };
const demo = { "hub.url": "http://demo", "hub.token": "demo", "hub.notifyAsked": "1", "hub.lang": "zh" };
const task = { ...status.active[0], state: "active", started: ts(40) };
const done = status.recent[0];
const failed = { ...done, state: "failed", cli: "claude", summary: "Missing a format" };
const get = `GET ${URL}/api/tasks/get?*`, cancel = `POST ${URL}/api/tasks/cancel`;
const retry = `POST ${URL}/api/tasks/retry`, restore = `POST ${URL}/api/tasks/restore`;
const notice = (i: number, text: string, extra = {}) => ({ id: `note-${i}`, ts: ts(i), from: "noob@linux-box", kind: "notice", ref: done.id, text, ...extra });
type App = Awaited<ReturnType<typeof open>>;
const see = async (app: App, id = "running-T-0007") => {
  const tab = `id:today-${id.split("-")[0]}`;
  if (app.shows(tab)) await app.press(tab);
  await app.waitFor(`id:${id}`);
  await app.press(`id:${id}`);
  await app.waitFor("id:task-page");
};
const pendingCard = (id: string) => ({
  [`GET ${URL}/api/status`]: { body: { ...status, decisions: [...status.decisions, { id, kind: "decision", held: true, task: done.id }] } },
});
const live = (t: object) => ({ ...hub([]), [`GET ${URL}/api/status`]: { body: { ...status, active: [t] } }, [get]: { body: t } });
const fleet = (...clis: string[]) => [{ ...status.hosts[0], clis: ["gh", ...clis] }];
const recent = (t: object) => ({ ...hub([]), [`GET ${URL}/api/status`]: { body: { ...status, recent: [t] } }, [get]: { body: t } });
const record = (posts: unknown[]) => (r: { body?: string | null }) => {
  posts.push(JSON.parse(r.body!));
  return { body: { ok: true } };
};

test("a running task shows its agent's plan as a checklist and times the finished steps", async () => {
  const plan = [{ text: "Read the files", state: "done", at: ts(30) }, { text: "Test on a phone", state: "active" }, { text: "Open a PR", state: "todo" }];
  const app = await open("./App.tsx", { ...phone, network: live({ ...task, activity: { at: ts(59), command: "bun test", step: "Checking the gallery", plan }, findings: [{ text: "Images fit", at: ts(57) }] }) });
  await see(app);
  await app.waitFor("id:task-plan");
  expect(app.shows("1 of 3 done")).toBe(true);
  expect(app.shows("id:task-plan >> text:Test on a phone")).toBe(true);
  expect(app.shows("id:task-plan >> text:Open a PR")).toBe(true);
  expect(app.shows("id:task-plan >> text:/[0-9]{2}:[0-9]{2}/")).toBe(true);
  expect(app.shows("id:task-activity >> text:Checking the gallery")).toBe(true); // what it is for; the command is the log's
  expect(app.shows("bun test")).toBe(false);
  expect(app.shows("Images fit")).toBe(true);
});

test("a task page labels its conversation and folds the old activity log behind a counted section head", async () => {
  const t = { ...task, request: "Start on the gallery", steps: [{ day: "12-12", time: "15:01", text: "Read the screenshots" }, { day: "12-12", time: "15:04", text: "Opened the PR" }] };
  const app = await open("./App.tsx", { ...wide, network: live(t) });
  await see(app);
  await app.waitFor("id:task-activity-toggle >> text:2 steps");
  expect(app.shows("id:task-talk-head")).toBe(true);
  expect(app.shows("Opened the PR")).toBe(false);
  await app.press("id:task-activity-toggle");
  await app.waitFor("Opened the PR");
});

test("a window unfolds the activity log directly below its row, before findings, outputs or retry actions", async () => {
  for (const job of [task, failed]) {
    const running = job.state === "active";
    const t = { ...job, log: [{ at: ts(1), text: "Read the report" }], findings: [{ at: ts(2), text: "Images fit" }],
      events: [notice(3, "Report", { ref: job.id, attachments: ["/media/report.md"] })] };
    const app = await open("./App.tsx", { ...wide, network: running ? live(t) : recent(t) });
    await see(app, running ? "running-T-0007" : "problem-T-0005");
    await app.waitFor("id:task-outputs");
    const toggle = "id:task-activity-toggle";
    const row = app.layout(toggle)!;
    expect(app.accessibility(toggle)?.expanded).toBe(false);
    await app.press(toggle);
    await app.waitFor("id:task-log >> text:Read the report");
    expect(app.accessibility(toggle)?.expanded).toBe(true);
    expect(app.layout(toggle)!.y).toBe(row.y);
    expect(app.count("id:task-log")).toBe(1);
    const log = app.layout("id:task-log")!;
    expect(log.y).toBeGreaterThanOrEqual(row.y + row.height);
    expect(log.y + log.height).toBeLessThanOrEqual(app.layout(running ? "id:task-findings" : "id:retry-task")!.y);
    expect(log.y + log.height).toBeLessThanOrEqual(app.layout("id:task-outputs")!.y);
    await app.press(toggle);
    await app.waitUntil(() => !app.shows("id:task-log"));
    expect(app.accessibility(toggle)?.expanded).toBe(false);
    expect(app.shows("id:task-outputs")).toBe(true);
  }
});

test("a journal line leaves its room to the words: a short day, a short link, the rest on a press", async () => {
  const text = `Merged https://github.com/acme/website/pull/42 after the nightly run and ${"looked at one more page, ".repeat(12)}done`;
  const app = await open("./App.tsx", { ...phone, network: live({ ...task, request: "Start on the gallery", steps: [{ day: "2020-12-12", time: "15:01", text }] }) });
  await see(app);
  await app.press("id:task-activity-toggle");
  await app.waitFor("12-12 15:01");
  expect(app.shows("2020-12-12")).toBe(false);
  expect(app.texts().some((t) => t.startsWith("Merged website#42 after"))).toBe(true);
  const closed = app.layout("id:log-line")!.height;
  await app.press("id:log-line");
  await app.waitUntil(() => app.layout("id:log-line")!.height > closed + 40);
});

test("the log separates runs, opens a plan step and expands a long command", async () => {
  const cmd = "bun test " + "example.test.ts ".repeat(8);
  const log = [{ at: ts(1), run: 0, text: "First pass", item: "Test" }, { at: ts(5), run: 1, text: "Second pass", item: "Test", command: cmd }];
  const app = await open("./App.tsx", { ...phone, network: live({ ...task, log, log_more: true }) });
  await see(app);
  await app.press("id:task-activity-toggle");
  await app.waitFor("Earlier steps are unavailable.");
  expect(app.shows("Run 1")).toBe(true);
  expect(app.shows("Run 2")).toBe(true);
  expect(app.shows("First pass")).toBe(false);
  await app.press("id:log-group-0-0");
  await app.waitFor("First pass");
  expect(app.shows("id:log-command")).toBe(false);
  await app.press("text:Second pass");
  await app.waitFor("id:log-command");
});

test("the step a task takes now is no part of a run that is over", async () => {
  const run = { host: "linux-box", cli: "codex", status: "failed", summary: "The build failed" };
  const log = [{ at: ts(1), run: 0, text: "First pass" }, { at: ts(5), run: 1, text: "Second pass" }], activity = { at: ts(59), step: "Looking at the third way" };
  const app = await open("./App.tsx", { ...phone, network: live({ ...task, log, activity, runs: [{ ...run, ts: ts(2) }, { ...run, ts: ts(6) }] }) });
  await see(app);
  await app.press("id:task-activity-toggle");
  await app.waitFor("id:log-group-2-0 >> text:Run 3");
  expect(app.shows("id:log-group-1-0 >> text:/1 step$/")).toBe(true);
  expect(app.shows("id:log-line >> text:Looking at the third way")).toBe(true);
  // the log of the run that is under way takes it in
  const same = await open("./App.tsx", { ...phone, network: live({ ...task, log, activity, runs: [{ ...run, ts: ts(2) }] }) });
  await see(same);
  await same.press("id:task-activity-toggle");
  await same.waitFor("id:log-group-1-0 >> text:/2 steps$/");
  expect(same.shows("id:log-group-2-0")).toBe(false);
});

test("the log a phone had open does not come back by itself after another run", async () => {
  const log = [{ at: ts(1), run: 0, text: "First pass" }];
  for (const size of [phone, wide]) {
    let now: object = { ...status, active: [], recent: [done] };
    const app = await open("./App.tsx", { ...size, clock: {}, network: { ...hub([]), [`GET ${URL}/api/status`]: () => ({ body: now }), [get]: { body: { ...done, log } } } });
    await see(app, "done-T-0005");
    await app.press("id:task-activity-toggle");
    await app.waitFor("First pass");
    now = { ...status, active: [{ ...done, state: "active", started: ts(59) }], recent: [] };
    await app.clock!.runFor(125_000);
    if (size === phone) await app.waitFor("id:task-progress"); // one page of a phone's three
    now = { ...status, active: [], recent: [done] };
    await app.clock!.runFor(125_000);
    if (size === phone) await app.waitUntil(() => !app.shows("id:task-progress"));
    expect(app.shows("First pass")).toBe(size === wide); // in a window it unfolds in the page, and stays as the owner left it
  }
});

test("an expired log does not claim that the machine took zero steps", async () => {
  const app = await open("./App.tsx", { ...phone, network: live({ ...task, log_more: true }) });
  await see(app);
  await app.press("id:task-activity-toggle");
  await app.waitFor("Earlier steps are unavailable.");
  expect(app.shows("0 steps")).toBe(false);
});

test("a task page's box puts what was said last, though the device's clock is behind the hub's", async () => {
  const ahead = notice(1, "Ahead of this clock", { ref: task.id, thread: true, ts: new Date(Date.now() + 90_000).toISOString() });
  const app = await open("./App.tsx", { ...wide, network: { ...live(task), [get]: { body: { ...task, events: [ahead] } } }, clock: {} });
  await see(app);
  await app.waitFor("Ahead of this clock");
  await app.type("id:composer", "Look again");
  await app.press("id:send");
  await app.waitFor("Look again");
  expect(app.layout("Look again")!.y).toBeGreaterThan(app.layout("Ahead of this clock")!.y);
});

test("a task page is its conversation, with old runs, an undoable reply and its own draft", async () => {
  const posts: { text: string }[] = [];
  const events = [notice(10, "Check the phone too", { from: "owner", kind: "owner" }), notice(11, "Looks good on phones"), notice(12, "Hub receipt", { from: "hub", kind: "system" })];
  const app = await open("./App.tsx", { ...wide, clock: {}, network: {
    ...hub(posts, events), [get]: { body: { ...done, created: ts(1), request: "Fix the layout", runs: [{ ts: ts(5), host: "linux-box", cli: "codex", status: "done", summary: "Fixed the layout" }] } },
  } });
  await see(app, "done-T-0005");
  await app.waitFor("Fix the layout");
  expect(app.shows("Fixed the layout")).toBe(true);
  expect(app.shows("Check the phone too")).toBe(true);
  expect(app.shows("Looks good on phones")).toBe(true);
  expect(app.shows("Hub receipt")).toBe(false);
  await app.type("id:composer", "Check on a tablet");
  await app.press("id:send");
  expect(app.value("id:composer")).toBe("");
  await app.waitFor("Check on a tablet");
  await app.press("id:sent-note >> text:Undo");
  expect(app.value("id:composer")).toBe("Check on a tablet");
  await see(app);
  expect(app.value("id:composer")).toBe("");
  await see(app, "done-T-0005");
  expect(app.value("id:composer")).toBe("Check on a tablet");
  await app.press("id:send");
  await app.clock!.runFor(8000);
  await app.waitUntil(() => posts.length === 1);
  expect(posts[0]).toMatchObject({ text: "Check on a tablet", reply_to: done.id, thread: true });
});

test("a short task conversation sits on the box and the agent acknowledges the message it took in", async () => {
  const message = notice(11, "Please check checkout", { ref: task.id, kind: "owner", from: "owner", thread: true });
  const app = await open("./App.tsx", { ...phone, network: live({ ...task, activity: { at: ts(59), heard: message.id }, events: [message] }) });
  await see(app);
  await app.press("id:task-talk");
  await app.waitFor("id:task-heard");
  const last = app.layout("Please check checkout")!; // its time and "Seen by Noob" stand between
  expect(app.layout("id:composer")!.y - last.y - last.height).toBeLessThan(160);
});

test("a short conversation in a window sits on the box with the task title at the top", async () => {
  const app = await open("./App.tsx", { ...wide, network: live({ ...task, request: "Check the screenshots" }) });
  await see(app);
  await app.waitFor("Check the screenshots");
  const last = app.layout("Check the screenshots")!;
  expect(app.layout("id:composer")!.y - last.y - last.height).toBeLessThan(120);
  expect(app.layout("id:task-title")!.y).toBeLessThan(140);
});

test("in a window an automation's brief alone follows what came out, without a hole; a failed task's name has a line of its own", async () => {
  const run = { ...failed, source: "routine:nightly-check", title: "Nightly check of the shop", request: "Look at every page of the shop and say what is broken. ".repeat(12), runs: [{ state: "failed", host: "linux-box", summary: "agent returned no result block. tail: Get \"https://api.example.com/v1\": dial tcp: connection refused", ts: ts(10) }] };
  const app = await open("./App.tsx", { ...wide, network: recent({ ...run, runs: [run.runs[0], ...run.runs] }) });
  await see(app, "problem-T-0005");
  await app.waitFor("id:task-name");
  expect(app.shows("id:task-conversation >> text:The AI service could not be reached")).toBe(true);
  expect(app.shows("text:/no result block/")).toBe(false);
  const talk = app.layout("id:task-talk-head")!, next = app.layout("id:away-task")!;
  expect(talk.y - next.y - next.height).toBeLessThan(60);
});

test("Talk names the automation that started a run and links to it", async () => {
  const app = await open("./App.tsx", { ...phone, storage: demo });
  await app.waitFor("id:running-T-0118");
  await app.scroll("id:today", 400);   // out from under the tab bar
  await see(app, "running-T-0118");
  await app.press("id:task-talk");
  await app.waitFor("id:task-origin >> text:依赖检查");
  expect(app.shows("检查所有仓库里过期或有漏洞的依赖，安全的升级直接开 PR。")).toBe(true);
  await app.press("id:task-origin");
  await app.waitFor("id:page-automation");
});

test("words on a running task's page only ask; the button under the answer hands them over, and the page shows when Noob heard them", async () => {
  const app = await open("./App.tsx", { ...phone, storage: demo, clock: {} });
  await app.waitFor("id:running-T-0118");
  await app.scroll("id:today", 400);   // out from under the tab bar
  await see(app, "running-T-0118");
  await app.type("id:composer", "价格页也看看");
  await app.press("id:send");
  await app.waitFor("价格页也看看");
  await app.waitFor("id:thinking");
  await app.clock!.runFor(3000);
  await app.press("让它照做");
  await app.waitFor("已交代");
  expect(app.shows("id:thinking")).toBe(false);
  expect(app.shows("id:task-heard")).toBe(false);
  await app.clock!.runFor(8000);
  await app.waitFor("id:task-heard");
});

test("a task page lists its reports and files under Outputs, newest first, and opens a report in the reader", async () => {
  const events = [
    notice(5, "First pass", { attachments: ["/media/1762650000000-first-pass.md", "/media/shot.png"] }),
    notice(6, "Logs", { attachments: ["/media/log.txt", "/media/build.log"] }),
    notice(7, "Final", { attachments: ["/media/final-review.md", "/media/1762650000009-first-pass.md"] }),
    notice(8, "Mine", { from: "owner", kind: "owner", attachments: ["/media/owner-notes.md"] }),
  ];
  const app = await open("./App.tsx", { ...wide, network: {
    ...hub([], events), [get]: { body: done }, [`GET ${URL}/media/1762650000009-first-pass.md*`]: { body: "# Acceptance\n\nAll checks pass." },
  } });
  await see(app, "done-T-0005");
  await app.waitFor("id:task-outputs");
  expect(app.count("id:task-output")).toBe(3);
  const y = (name: string) => app.layout(`id:task-outputs >> text:${name}`)!.y;
  expect(y("first-pass")).toBeLessThan(y("final-review"));
  expect(y("final-review")).toBeLessThan(y("build.log"));
  await app.press("id:task-outputs-more");
  await app.waitFor("id:task-outputs >> text:log.txt");
  expect(app.count("id:task-output")).toBe(4);
  await app.press("id:task-output >> nth=0");
  await app.waitFor("All checks pass.");
  expect(app.layout("id:task-reader")!.x).toBeGreaterThanOrEqual(app.layout("id:task-title")!.x + app.layout("id:task-title")!.width);
  await app.press("id:doc-expand");
  await app.waitFor("id:doc-dialog >> id:doc-reader");
  await app.press("id:doc-expand");
  await app.waitFor("id:task-reader >> id:doc-reader");
  await app.keyboard.press("Escape");
  await app.waitUntil(() => !app.shows("id:doc-reader"));
  expect(app.shows("id:done-T-0005")).toBe(true);
});

test("old reports with identical underscore names stay separate and use their headings without downloading the list", async () => {
  const a = "/media/1762650000010-____.md", b = "/media/1762650000012-____.md";
  const reads: string[] = [];
  const app = await open("./App.tsx", { ...wide, network: {
    ...hub([], [notice(5, "Results", { attachments: [a, b, "/media/1762650000011-release.patch"] })]),
    [get]: { body: { ...done, reportTitles: { [a]: "如何优化发布流程" } } },
    [`GET ${URL}/media/*`]: (r: { url: string }) => { reads.push(r.url); return { body: "# 对照案例\n\n结果如下" }; },
  } });
  await see(app, "done-T-0005");
  await app.waitFor("id:task-outputs >> text:如何优化发布流程");
  expect(app.count("id:task-output")).toBe(3);
  expect(app.shows("id:task-outputs >> text:____")).toBe(false);
  expect(app.shows("id:task-outputs >> text:release.patch")).toBe(true);
  expect(reads).toEqual([]);
  await app.press("id:task-output >> text:Report");
  await app.waitFor("id:task-reader >> text:结果如下");
  await app.waitFor("id:task-output >> text:对照案例");
  expect(reads.length).toBe(1);
  expect(reads[0]).toContain(b);
});

test("a page among a task's outputs opens beside the task", async () => {
  const app = await open("./App.tsx", { ...wide, network: {
    ...hub([], [notice(5, "Done", { attachments: ["/media/1762650000000-cost.html"] })]), [get]: { body: done }, [`GET ${URL}/media/*`]: { body: "<title>Costs</title><p>1</p>" },
  } });
  await see(app, "done-T-0005");
  await app.waitFor("id:task-output >> text:cost");
  await app.press("id:task-output");
  await app.waitFor("id:task-reader >> id:web-page");
  await app.waitUntil(() => app.texts("id:doc-title")[0] === "Costs");
});

test("a report on a task page opens in a dialog that belongs to that page", async () => {
  const r = notice(9, "Findings", { thread: true, attachments: ["/media/task-report.md"] });
  const app = await open("./App.tsx", { ...wide, platform: "linux", network: { ...hub([], [r]), [get]: { body: done }, [`GET ${URL}/media/*`]: { body: "# Task findings" } } });
  await go(app, "chat");
  await app.press("id:task-chip-T-0005 >> nth=0");
  await app.waitFor("id:doc-attachment");
  expect(app.shows("id:doc-reader")).toBe(false);
  await app.press("id:doc-attachment");
  await app.waitFor("id:doc-dialog");
  await app.waitFor("Task findings");
  await app.keyboard.press("Escape");
  await app.waitUntil(() => !app.shows("id:doc-reader"));
  expect(app.shows("id:task-page")).toBe(true);
  await app.press("id:back");
  await app.waitFor("id:timeline");
  expect(app.shows("id:doc-reader")).toBe(false);
});

test("on macOS a press on a task page's messages or report takes the keyboard from its box", async () => {
  const events = [notice(11, "Phone layout works"), notice(12, "Report", { attachments: ["/media/acceptance.md"] })];
  const app = await open("./App.tsx", { ...wide, network: { ...hub([], events), [get]: { body: done }, [`GET ${URL}/media/*`]: { body: "# Acceptance\n\nCopy works here." } } });
  await see(app, "done-T-0005");
  await app.waitFor("Phone layout works");
  await app.type("id:composer", "Draft");
  await app.keyboard.press("a");
  await app.waitUntil(() => app.value("id:composer") === "Drafta");
  await app.drag("Phone layout works", { x: 40, y: 0 });
  await app.keyboard.press("b");
  expect(app.value("id:composer")).toBe("Drafta");
  await app.press("id:doc-attachment");
  await app.waitFor("Copy works here.");
  await app.drag("Copy works here.", { x: 40, y: 0 });
  await app.keyboard.press("c");
  expect(app.value("id:composer")).toBe("Drafta");
});

test("a task page sums up what the owner decided, in the words of the option", async () => {
  const events = [
    notice(5, "Merge now?", { kind: "decision", ref: "D-0101", options: ["A: Merge now", "B: Wait"] }),
    { id: "answer", ts: ts(6), kind: "owner", from: "owner", text: "D-0101 A" },
    notice(7, "Release this week?", { kind: "decision", ref: "D-0102", options: ["A: Yes", "B: No"] }),
  ];
  const app = await open("./App.tsx", { ...wide, network: {
    ...hub([], events), ...pendingCard("D-0102"), [get]: { body: { ...done, decisions: ["D-0101", "D-0102"], runs: [{ ts: ts(8), status: "done", summary: "Opened a pull request" }] } },
  } });
  await see(app, "done-T-0005");
  await app.waitFor("id:task-decisions");
  expect(app.count("id:task-decision")).toBe(2);
  expect(app.shows("id:task-decision >> text:Merge now")).toBe(true);
  expect(app.shows("id:task-decision >> text:Needs your decision")).toBe(true);
  expect(app.count("Opened a pull request")).toBe(1); // the result is said once
});

test("a task page's box takes a pasted image and sends it with the words, landing on the end", async () => {
  const posts: { text: string }[] = [];
  const events = Array.from({ length: 32 }, (_, i) => notice(i, `Task line ${i}\n${"Longer progress text. ".repeat(6)}`));
  const app = await open("./App.tsx", { ...wide, clock: {}, network: {
    ...hub(posts, events), [get]: { body: done }, [`POST ${URL}/api/uploads`]: { body: { url: "/media/shot-1.png" } },
  } });
  await see(app, "done-T-0005");
  await app.paste("id:composer", { files: [here("icon.png")] });
  await app.waitFor("id:attachment");
  await app.paste("id:composer", { files: [here("hub.ts")] });
  await app.waitFor("id:attach-note");
  await app.type("id:composer", "See the photo");
  await app.press("id:send");
  expect(app.count("id:attachment")).toBe(0);
  await app.clock!.runFor(8000);
  await app.waitUntil(() => posts.length === 1);
  expect(posts[0]).toMatchObject({ text: "See the photo", reply_to: done.id, thread: true, attachments: ["/media/shot-1.png"] });
  await app.waitFor("See the photo");
});

test("a task's conversation stays on its page, old messages load, and its cards can be answered there", async () => {
  const posts: { text: string }[] = [];
  const events = [notice(20, "Private words", { from: "owner", kind: "owner", thread: true }), notice(21, "Private reply", { from: "hub", kind: "system", thread: true }), notice(22, "Public result")];
  const app = await open("./App.tsx", { ...wide, height: 1300, clock: {}, network: {
    ...hub(posts, events), ...pendingCard("D-0701"), [get]: { body: { ...done, decisions: ["D-0701"], events: [notice(1, "An earlier message"), notice(2, "Merge it?", { ref: "D-0701", kind: "decision", options: ["A: Merge", "B: Wait"] })] } },
  } });
  await go(app, "chat");
  await app.waitFor("Public result");
  expect(app.shows("Private words")).toBe(false);
  expect(app.shows("Private reply")).toBe(false);
  await app.press("text:T-0005 >> nth=0");
  await app.waitFor("An earlier message");
  expect(app.shows("Private words")).toBe(true);
  expect(app.shows("Private reply")).toBe(true);
  await app.press("id:opt-D-0701-A");
  await app.clock!.runFor(8000);
  await app.waitUntil(() => posts.length === 1);
  expect(posts[0]).toMatchObject({ text: "D-0701 A", reply_to: "D-0701", thread: true });
});

test("undoing a written reply in a task keeps the question it was answering", async () => {
  const posts: { text: string }[] = [];
  const question = notice(2, "Merge it?", { ref: "D-0701", kind: "decision", options: ["A: Merge", "B: Wait"] });
  const app = await open("./App.tsx", { ...wide, clock: {}, network: {
    ...hub(posts), ...pendingCard("D-0701"), [get]: { body: { ...done, decisions: ["D-0701"], events: [question] } },
  } });
  await see(app, "done-T-0005");
  await app.press("id:other-D-0701");
  await app.type("id:composer", "Wait for a review");
  await app.press("id:send");
  await app.press("id:sent-note >> text:Undo");
  expect(app.value("id:composer")).toBe("Wait for a review");
  await app.press("id:send");
  await app.clock!.runFor(8000);
  expect(posts.length).toBe(1);
  expect(posts[0]).toMatchObject({ text: "Wait for a review", reply_to: "D-0701", thread: true });
});

test("a finished task pairs the comparison and open question with its changed files, report and PR", async () => {
  const app = await open("./App.tsx", { ...wide, storage: demo });
  await see(app, "done-T-0116");
  await app.waitFor("id:task-compare >> text:45");
  expect(app.shows("id:task-compare >> text:50")).toBe(true);
  expect(app.shows("id:task-compare >> text:CI 通过次数")).toBe(true);
  expect(app.shows("text:/Noob 报告的结果/")).toBe(false);
  expect(app.count("id:task-page >> id:block-timeline")).toBe(1);
  expect(app.shows("id:task-changes >> text:+11")).toBe(true);
  expect(app.shows("id:task-pull >> text:website #42 · 待合并")).toBe(true);
  expect(app.shows("id:task-waiting >> text:等你决定")).toBe(true);
  await app.press("id:task-pull");
  expect(app.openedUrls()).toEqual(["https://github.com/acme/website/pull/42"]);
  await app.press("id:task-waiting >> id:task-decision");
  await app.waitFor("id:page-card");
  expect(app.openedUrls()).toEqual(["https://github.com/acme/website/pull/42"]);
});

test("a phone lays out all fifty runs of each comparison in five rows", async () => {
  const app = await open("./App.tsx", { ...phone, storage: demo });
  await app.scroll("id:today", 480);
  await see(app, "done-T-0116");
  await app.waitFor("id:task-tries");
  expect(app.count("id:task-tries")).toBe(2);
  expect(app.layout("id:task-tries >> nth=0")!.height).toBe(80);
  expect(app.shows("id:task-waiting >> text:等你决定")).toBe(true);
});

const suggestion = notice(30, "Ready", { blocks: [{ type: "next", items: ["Do this weekly"] }] });
test("a task's page fills its own box and never sends suggested words by itself", async () => {
  const posts: { text: string }[] = [];
  const app = await open("./App.tsx", { ...wide, clock: {}, network: { ...hub(posts), [get]: { body: { ...done, events: [suggestion] } } } });
  await see(app, "done-T-0005");
  await app.type("id:composer", "Look here first");
  await app.press("id:next-say");
  expect(app.value("id:composer")).toBe("Look here first\nDo this weekly");
  await app.clock!.runFor(8000);
  expect(posts).toEqual([]);
});

test("suggested lines go once the task says more or has a question open", async () => {
  for (const reason of ["later", "blocked", "pending", "unheld", "file"]) {
    const t = reason === "blocked" ? { ...done, state: "blocked" } : done;
    const decisions = ["pending", "unheld"].includes(reason) ? [{ ...status.decisions[0], held: reason === "pending", task: done.id }] : status.decisions;
    const events = [suggestion, ...reason === "later" ? [notice(31, "More")] : []];
    const app = await open("./App.tsx", { ...wide, network: {
      ...hub([], events), [`GET ${URL}/api/status`]: { body: { ...status, recent: [t], decisions } }, [get]: { body: { ...t, state: reason === "file" ? "blocked" : t.state, events } },
    } });
    await see(app, reason === "blocked" ? "problem-T-0005" : "done-T-0005");
    await app.waitFor("Ready");
    expect(app.shows("id:block-next")).toBe(false);
  }
});

test("a successful cancellation reads the outcome once when status still says running", async () => {
  let reads = 0;
  const app = await open("./App.tsx", { ...wide, clock: {}, network: {
    ...live(task), [get]: () => ({ body: ++reads === 1 ? task : { ...task, state: "cancelled" } }), [cancel]: record([]),
  } });
  await see(app);
  await app.waitUntil(() => reads === 1);
  app.onDialog(() => "Cancel task");
  await app.press("id:cancel-task");
  await app.clock!.runFor(4500);
  await app.waitFor("id:restore-task");
  expect(reads).toBe(2);
  expect(app.shows("id:cancel-task")).toBe(false);
});

test("a stuck task can be ended on its page, and cancelling a running task asks first", async () => {
  const posts: unknown[] = [];
  const stuck = { ...done, state: "blocked" };
  const app = await open("./App.tsx", { ...wide, network: { ...recent(stuck), [cancel]: record(posts) } });
  await see(app);
  app.onDialog(() => "Keep");
  await app.press("id:cancel-task");
  expect(posts).toEqual([]);
  app.onDialog((dlg) => dlg.title === "Cancel T-0007?" ? "Cancel task" : null);
  await app.press("id:cancel-task");
  await app.waitUntil(() => posts.length === 1);
  await see(app, "problem-T-0005");
  await app.waitFor("Stopped, with no open question to answer");
  app.onDialog((dlg) => dlg.title === "Cancel T-0005?" ? "Cancel task" : null);
  await app.press("id:cancel-task");
  await app.waitUntil(() => posts.length === 2);
  expect(posts).toEqual([{ id: task.id }, { id: stuck.id }]);
});

test("a phone can mark a running task done from More", async () => {
  const posts: unknown[] = [];
  const app = await open("./App.tsx", { ...phone, network: { ...live(task), [cancel]: record(posts) } });
  await see(app);
  app.onDialog((dlg) => dlg.title === "Mark T-0007 as done?" ? "Mark as done" : null);
  await app.press("id:task-more");
  await app.press("id:finish-task");
  await app.waitUntil(() => posts.length === 1);
  expect(posts).toEqual([{ id: task.id, done: true }]);
});

test("a task that could not be cancelled says so and keeps its buttons", async () => {
  const app = await open("./App.tsx", { ...wide, network: { ...live(task), [cancel]: { status: 503, body: { error: "down" } } } });
  await see(app);
  app.onDialog(() => "Cancel task");
  await app.press("id:cancel-task");
  await app.waitFor("down");
  expect(app.shows("id:cancel-task")).toBe(true);
  await app.press("id:task-more");
  await app.waitFor("id:finish-task");
});

test("a task no online machine can run says which machine it waits for", async () => {
  const t = { ...done, state: "nohost", needs: "os:windows" };
  const app = await open("./App.tsx", { ...wide, network: recent(t) });
  await see(app, "problem-nohost:os:windows");
  await app.waitFor("id:task-nohost >> text:Waiting for Windows machine");
  expect(app.shows("id:cancel-task")).toBe(true);
  await app.press("id:task-more");
  await app.waitFor("id:finish-task");
});

test("a task that needs a capability waits for a machine with it", async () => {
  const app = await open("./App.tsx", { ...wide, network: recent({ ...done, state: "nohost", needs: "docker" }) });
  await see(app, "problem-nohost:docker");
  await app.waitFor("id:task-nohost >> text:Waiting for a machine with docker");
});

test("queued and parked tasks say what they are waiting for, even with no detail endpoint", async () => {
  for (const [state, title] of [["inbox", "Queued"], ["parked", "Waiting on external result"], ["waiting", "Waiting on subtasks"]]) {
    const app = await open("./App.tsx", { ...wide, network: { ...recent({ ...done, state }), [get]: { status: 404, body: {} } } });
    await see(app, "queued-T-0005");
    await app.waitFor(`id:task-page >> text:${title}`);
    expect(app.shows("id:cancel-task")).toBe(true);
    expect(app.shows("id:task-plan")).toBe(false);
    expect(app.shows("id:task-activity-toggle")).toBe(false);
    expect(app.shows("Reload")).toBe(false);
  }
});

test("a cancelled task's open page says how it ended, restores it, and its skills open their page", async () => {
  const app = await open("./App.tsx", { ...wide, storage: demo, clock: {} });
  await see(app, "running-T-0117");
  app.onDialog(() => "取消任务");
  await app.press("id:cancel-task");
  await app.clock!.runFor(4000);
  await app.waitFor("已取消");
  expect(app.shows("id:cancel-task")).toBe(false);
  await app.press("id:restore-task");
  await app.clock!.runFor(4000);
  await app.waitFor("id:task-page >> text:排队中");
  await see(app, "done-T-0116");
  await app.scroll("id:task-conversation", 620);
  await app.press("id:task-skills >> text:deliver-change v2");
  await app.waitFor("id:page-skill");
});

test("a failed task shows where it stopped and retries once with the chosen runner", async () => {
  const posts: unknown[] = [];
  const t = { ...failed, plan: [{ text: "Read", state: "done" }, { text: "Build", state: "active" }] };
  const app = await open("./App.tsx", { ...phone, network: { ...recent(t), [`GET ${URL}/api/status`]: { body: { ...status, recent: [t], hosts: fleet("claude", "codex", "agy") } }, [retry]: record(posts) } });
  await see(app, "problem-T-0005");
  await app.waitFor("Stopped at step 2");
  expect(app.shows("Stopped here")).toBe(true);
  expect(app.shows("Missing a format")).toBe(true);
  await app.press("id:retry-other");
  await app.waitFor("id:retry-agy");
  expect(app.shows("id:retry-claude")).toBe(false);
  await app.press("id:retry-codex");
  await app.waitUntil(() => posts.length === 1);
  expect(posts).toEqual([{ id: failed.id, cli: "codex" }]);
});

test("another runner is offered only where a machine has one that takes tasks", async () => {
  const at = (hosts: object[]) => open("./App.tsx", { ...phone, network: { ...recent(failed), [`GET ${URL}/api/status`]: { body: { ...status, recent: [failed], hosts } } } });
  let app = await at([...fleet("claude", "codex"), { ...fleet("agy")[0], host: "scheduler", worker_disabled: true }]);
  await see(app, "problem-T-0005");
  await app.press("id:retry-other");
  await app.waitFor("id:retry-codex");
  expect(app.shows("id:retry-agy")).toBe(false);
  app = await at(fleet("claude"));
  await see(app, "problem-T-0005");
  await app.waitFor("id:retry-task");
  expect(app.shows("id:retry-other")).toBe(false);
  expect(app.shows("What now?")).toBe(false);
  await app.press("id:task-more");
  await app.waitFor("id:finish-task");
  expect(app.shows("Try another runner")).toBe(false);
  app = await at([{ ...status.hosts[0], clis: undefined, caps: [] }]); // an older server without CLI information
  await see(app, "problem-T-0005");
  await app.press("id:retry-other");
  await app.waitFor("id:retry-agy");
});

test("a run started after a failure does not show the failed run's findings as its own", async () => {
  const old = { findings: [{ text: "The format is missing", at: ts(25) }] };
  let now: { state: string } = failed;
  const app = await open("./App.tsx", { ...phone, clock: {}, network: {
    ...hub([]), [`GET ${URL}/api/status`]: () => ({ body: { ...status, active: now.state === "active" ? [now] : [], recent: now.state === "active" ? [] : [now] } }),
    [get]: () => ({ body: now.state === "active" ? now : { ...now, ...old } }), [retry]: record([]),
  } });
  await see(app, "problem-T-0005");
  await app.waitFor("The format is missing");
  now = { ...failed, state: "inbox" };
  await app.press("id:retry-task");
  await app.clock!.runFor(130_000); // the next status
  await app.waitFor("Queued");
  const run = { ...failed, state: "active", started: ts(59), activity: { at: ts(59), step: "Reading the notes" } };
  now = run;
  await app.clock!.runFor(130_000);
  await app.waitFor("Reading the notes");
  expect(app.shows("The format is missing")).toBe(false);
  now = { ...run, findings: [{ text: "The header has two formats", at: ts(59) }] } as typeof now;
  await app.clock!.runFor(130_000);
  await app.waitFor("The header has two formats");
});

test("a request the primary has not seen stays announced, is sent once, and ends with the new state", async () => {
  const posts: unknown[] = [];
  let online = false, state = "active";
  const now = () => ({ ...task, state });
  const app = await open("./App.tsx", { ...wide, clock: {}, network: {
    ...hub([]), [`GET ${URL}/api/status`]: () => ({ body: { ...status, active: state === "active" ? [now()] : [], hub: { online } } }), [get]: () => ({ body: now() }), [cancel]: record(posts),
  } });
  await see(app);
  app.onDialog(() => "Cancel task");
  await app.press("id:cancel-task");
  await app.clock!.runFor(60_000);
  expect(app.shows("The primary is offline. This happens when it is back.")).toBe(true);
  await app.press("id:cancel-task").catch(() => {});
  expect(posts).toEqual([{ id: task.id }]);
  online = true; state = "cancelled";
  await app.clock!.runFor(130_000);
  await app.waitFor("id:restore-task");
  expect(app.shows("text:/primary is offline|Waiting for the machine/")).toBe(false);
});

test("putting away failed work can be undone without starting a new run", async () => {
  const app = await open("./App.tsx", { ...phone, storage: demo, clock: {} });
  await see(app, "problem-T-0112");
  app.onDialog(() => "收起来");
  await app.press("id:away-task");
  await app.clock!.runFor(4500);
  await app.waitFor("id:restore-task");
  await app.press("id:restore-task");
  await app.clock!.runFor(4500);
  await app.waitFor("id:retry-task");
  expect(app.shows("停在第 2 步")).toBe(true);
  await app.press("id:retry-task");
  await app.clock!.runFor(3000);
  await app.waitFor("看上次哪里出了错");
  expect(app.shows("id:retry-task")).toBe(false);
  expect(app.shows("id:task-plan")).toBe(false);
});

test("an older server leaves instructions available after retry returns 404", async () => {
  const posts: unknown[] = [];
  const app = await open("./App.tsx", { ...phone, network: {
    ...recent(failed), [retry]: (r: { body?: string | null }) => { record(posts)(r); return { status: 404, body: { error: "too old" } }; },
  } });
  await see(app, "problem-T-0005");
  await app.press("id:retry-task");
  await app.waitFor("id:composer");
  expect(posts).toEqual([{ id: failed.id }]);
  expect(app.shows("id:retry-other")).toBe(false);
  expect(app.shows("too old")).toBe(false);
});

test("a conflicting retry reads the task again, and an old server hides restore", async () => {
  let reads = 0;
  const app = await open("./App.tsx", { ...wide, network: {
    ...recent(failed), [get]: () => ({ body: ++reads === 1 ? failed : { ...failed, state: "cancelled" } }),
    [retry]: { status: 409, body: { error: "not failed" } }, [restore]: { status: 404, body: { error: "too old" } },
  } });
  await see(app, "problem-T-0005");
  await app.waitUntil(() => reads === 1);
  await app.press("id:retry-task");
  await app.waitFor("id:restore-task");
  expect(reads).toBe(2);
  expect(app.shows("id:retry-task")).toBe(false);
  await app.press("id:restore-task");
  await app.waitUntil(() => !app.shows("id:restore-task"));
  expect(app.shows("too old")).toBe(false);
});

// ---------------------------------------------------------------- the shapes real work has

const LONG = "Checkout：把退款失败的订单列出来，能重试的重新入队，并在原来的 issue 里说明原因";
const repo = "https://github.com/acme/checkout-service";

test("the first words of a result stand large only when they say something short", () => {
  expect(headlineOf("退款重试已合并并上线：失败的订单十分钟后会再试一次。").head).toBe("退款重试已合并并上线");
  expect(headlineOf("没有新问题。15 个 PR 都没有冲突。")).toEqual({ head: "没有新问题", rest: "15 个 PR 都没有冲突。" });
  expect(headlineOf("Nothing new")).toEqual({ head: "Nothing new", rest: "" });
  expect(headlineOf("Checkout：三张账单还没有寄到，要等下个月一号以后，银行把上个月的流水全部给出来才能对账，现在没有结论。").head).toBe(""); // a project's name is no result
  expect(headlineOf(`Merged in ${repo}/pull/2044 today.`).head).toBe("Merged in checkout-service#2044 today");
  // the head has no links; what follows it keeps its own
  expect(headlineOf(`Fixed the cart. The change is in [the pull request](${repo}/pull/2044) and in ${repo}/pull/2045.`)).toEqual({ head: "Fixed the cart", rest: `The change is in [the pull request](${repo}/pull/2044) and in ${repo}/pull/2045.` });
  expect(headlineOf(`Merged ${repo}/pull/2044: the cart is quicker, see ${repo}/issues/2041.`)).toEqual({ head: "Merged checkout-service#2044", rest: `the cart is quicker, see ${repo}/issues/2041.` });
  expect(headlineOf(`Looked at [the cart](${repo}/pull/2044) again.`)).toEqual({ head: "", rest: `Looked at [the cart](${repo}/pull/2044) again.` });
});

test("the links in a finished task's result open", async () => {
  const summary = `Fixed the cart. The change is in [the pull request](${repo}/pull/2044) and waits for ${repo}/pull/2045.`;
  const t = { ...done, title: "Mend the cart", runs: [{ ts: ts(9), host: "linux-box", cli: "claude", status: "done", summary }] };
  const app = await open("./App.tsx", { ...phone, network: recent(t) });
  await see(app, "done-T-0005");
  await app.waitFor("Fixed the cart");
  await app.waitFor("id:task-summary");
  expect(app.shows("text:/github\\.com/")).toBe(false); // a bare address reads as its short name
  await app.press("text:the pull request");
  await app.press("text:checkout-service#2045");
  await app.waitUntil(() => app.openedUrls().length === 2);
  expect(app.openedUrls()).toEqual([`${repo}/pull/2044`, `${repo}/pull/2045`]);
});

const broke = (raw: string) => `agent returned no result block. tail: ${raw}`;

test("why a run stopped is said in words, and what its CLI printed is kept apart", () => {
  const tail = (raw: string) => whyFailed(broke(raw));
  const link = "mple.com/v3/signin/continue?plt=AbC_d-3f&continue=https://example.com/auth"; // the end of a long one
  expect(tail(link)).toEqual({ text: "The AI account has to sign in again", raw: link });
  for (const [raw, text] of [
    ['ERROR: Get "https://example.com/oauth2/userinfo": EOF', /could not be reached/],
    ["Looked at the cart first.ERROR: stream disconnected before completion", /could not be reached/], // the runner puts the error right behind the agent's words
    ["API Error: 503 No available accounts. This is a server-side issue, usually temporary", /could not be reached/],
    ["API Error: Request blocked before it reached the API (HTTP 403) · signing in again won't change this · check your VPN", /could not be reached/],
    ["Claude Code can't use your Claude subscription, usually because a payment is past due · Pay or renew", /subscription/],
    ["usually because a payment is past due", /subscription/],
    ["You've hit your 5-hour limit · resets 3pm", /quota/],
    ["ERROR: Your workspace is out of credits. Ask your workspace owner to refill in order to continue.", /quota/],
    ["Not logged in · Please run /login", /sign in again/],
    ["Pushed the login page.ERROR: unexpected status 401 Unauthorized", /sign in again/],
    ["[Request interrupted by user]", /interrupted/],
    ["McpError: HTTP 401 Unauthorized (token_expired)", /^It stopped without a result$/],
    ["Error: EDQUOT: disk quota exceeded, write", /^It stopped without a result$/],
    ["Error: EACCES: permission denied, open '/srv/shop/deploy.key'", /^It stopped without a result$/],
    ["2026-01-05T08:00:00.123Z ERROR models::manager: failed to refresh available models: request timed out", /^It stopped without a result$/],
    ['ed the cart", "followups": [], "channels": ["shop"]}', /^It stopped without a result$/],
  ] as const) {
    expect(tail(raw).text).toMatch(text);
    expect(tail(raw).raw).toBe(raw);
  }
  expect(whyFailed("(RESOURCE_EXHAUSTED, no summary)").text).toBe("The AI account has used up its quota");
  expect(tail("")).toEqual({ text: "It stopped without a result", raw: "" });
  expect(whyFailed("Missing a format")).toEqual({ text: "Missing a format" });
});

test("a cause is never guessed from a word in what the agent said last: that is shown as it is", () => {
  for (const said of [
    "Added logging to the importer and pushed the branch.", "Designing the new menu now, two of five pages are ready.",
    "All 42 tests of the subscription page pass; the PR is open.", "cat > notes.md <<EOF", "The import timed out twice, so I made it smaller.",
    "The page now says that a payment is past due.", "I added a rate limit of 5 requests to the form.", "The upload goes on after it was interrupted.",
    "A shop answering ECONNRESET is asked again, and so is one with a 401.", "Next I look at the authentication of the login page.", "登录页的错误提示改好了，还差一张截图。", "…and then nothing",
    "The form showed \"Error: connection refused\" and I fixed it.", "The shop answers \"Invalid API key\" when the key is empty.",
    "The log says ERROR: connection refused when the shop is closed.", "Without a key the page shows `API Error: 401`.", "Not logged in users now see the form.", "Invalid API key messages are in both languages now.", "https://shop.example.com/signin/new",
  ]) expect(whyFailed(broke(said))).toEqual({ text: said });
});

test("a run that waits, asks or hands on without a word has not stopped without a result", () => {
  for (const status of ["done", "waiting", "needs_decision", "delegated"]) expect(whyFailed(`(${status}, no summary)`)).toEqual({ text: "" });
  expect(whyFailed("(failed, no summary)").text).toBe("It stopped without a result");
});

test("a run that ended in the middle of its work shows the agent's last words, on the page and in the conversation", async () => {
  const said = "Added logging to the importer and pushed the branch.", run = { ts: ts(9), host: "linux-box", cli: "codex", status: "failed", summary: broke(said) };
  for (const size of [phone, wide]) {
    const app = await open("./App.tsx", { ...size, network: recent({ ...failed, summary: broke(said), runs: [run, { ...run, ts: ts(12), summary: broke("Looking at the cart now.") }] }) });
    await app.waitFor("id:problem-T-0005");
    expect(app.shows("text:/sign in/")).toBe(false);
    await see(app, "problem-T-0005");
    await app.waitFor("id:task-head >> text:Looking at the cart now.");
    expect(app.shows("id:task-head >> text:/^It stopped without a result/")).toBe(true);
    expect(app.shows(`text:${said}`)).toBe(true); // the first run, in the conversation
    expect(app.shows("text:/no result block/")).toBe(false);
    expect(app.shows("id:task-raw-toggle")).toBe(false);
  }
});

test("what an earlier run printed when it broke off is behind a press in the conversation, and stays open while the task goes on", async () => {
  const run = { ts: ts(9), host: "linux-box", cli: "codex", status: "failed", summary: broke("Error: EACCES: permission denied, open '/srv/shop/deploy.key'") };
  for (const size of [phone, wide]) for (const state of ["active", "done"]) {
    let step = 1;
    const now = () => ({ ...(state === "active" ? { ...task, activity: { at: ts(59), step: `Step ${step}` } } : done), runs: state === "active" ? [run] : [run, { ...run, ts: ts(20), status: "done", summary: "Deployed the shop." }] });
    const app = await open("./App.tsx", { ...size, clock: {}, network: { ...hub([]), [get]: () => ({ body: now() }), [`GET ${URL}/api/status`]: () => ({ body: { ...status, ...(state === "active" ? { active: [now()] } : { recent: [now()] }) } }) } });
    await see(app, state === "active" ? "running-T-0007" : "done-T-0005");
    if (state === "active" && size === phone) await app.press("id:task-talk");
    await app.waitFor("text:It stopped without a result");
    expect(app.shows("text:/EACCES/")).toBe(false);
    await app.press("id:task-raw-toggle");
    await app.waitFor("text:/EACCES/");
    step++;
    await app.clock!.runFor(125_000);
    expect(app.shows("text:/EACCES/")).toBe(true);
    await app.press("id:task-raw-toggle");
    await app.waitUntil(() => !app.shows("text:/EACCES/"));
  }
});

test("a link in why a task failed opens", async () => {
  const page = "https://hosting.example.com/approve/12";
  for (const size of [phone, wide]) {
    const app = await open("./App.tsx", { ...size, network: recent({ ...failed, summary: `Allow it at ${page} first.`, runs: [{ ts: ts(9), host: "linux-box", cli: "claude", status: "failed", summary: `Allow it at ${page} first.` }] }) });
    await see(app, "problem-T-0005");
    await app.waitFor("id:task-head >> text:Why");
    await app.press(`id:task-head >> text:${page}`);
    await app.waitUntil(() => app.openedUrls().length === 1);
    expect(app.openedUrls()).toEqual([page]);
  }
  // also one a CLI printed, behind its press
  const said = broke(`Claude Code can't use your Claude subscription, usually because a payment is past due · Pay or renew at ${page} (if you just paid, try again shortly)`);
  const app = await open("./App.tsx", { ...phone, network: recent({ ...failed, summary: said, runs: [{ ts: ts(9), host: "linux-box", cli: "claude", status: "failed", summary: said }] }) });
  await see(app, "problem-T-0005");
  await app.press("id:task-raw-toggle");
  await app.press(`text:${page}`);
  await app.waitUntil(() => app.openedUrls().length === 1);
});

test("a phone shows a finished task by what came out of it: the title whole, links short, the machine's part folded", async () => {
  const t = { ...done, title: LONG, source: "followup:T-0004", request: `来源：${repo}/issues/2041\n\n${"先核对生产日志，再补测试，最后在 issue 里回复。".repeat(30)}`, cli: "claude", changes: { files: 0 },
    runs: [{ ts: ts(9), host: "linux-box", cli: "claude", status: "done", summary: `退款重试已合并并上线：失败的订单十分钟后会再试一次（${repo}/pull/2044）。历史订单没有补。` }],
    pulls: [{ url: `${repo}/pull/2044`, title: "Try a failed refund again after ten minutes", state: "merged" }],
    findings: Array.from({ length: 6 }, (_, i) => ({ at: ts(i), text: `第 ${i + 1} 条线索` })),
    log: Array.from({ length: 101 }, (_, i) => i % 2 ? { at: ts(0), run: 0, text: `umask 077; grep -n error step-${i}.log…`, command: `/usr/bin/bash -lc "umask 077; grep -n error step-${i}.log | head"` } : { at: ts(0), run: 0, text: "exec" }) };
  const app = await open("./App.tsx", { ...phone, height: 1500, network: recent(t) });
  await see(app, "done-T-0005");
  await app.waitFor("退款重试已合并并上线");
  expect(app.shows("id:task-title")).toBe(true); // the bar cuts it
  expect(app.shows("text:/https:/")).toBe(false);
  expect(app.shows("id:task-pull >> text:checkout-service #2044 · Merged")).toBe(true);
  expect(app.shows("id:task-changes")).toBe(false); // "0 files changed" says nothing
  expect(app.shows("第 6 条线索")).toBe(false);
  await app.press("id:task-findings-more");
  await app.waitFor("第 6 条线索");
  // Noob wrote the job, not the owner: it says so, folded, and leads to the task it came from
  expect(app.shows("id:task-origin >> text:Goes on from T-0004")).toBe(true);
  const folded = app.layout("id:task-brief")!.height;
  expect(folded).toBeLessThan(180);
  for (const id of ["task-brief-toggle", "task-findings-more"]) expect(app.layout(`id:${id}`)!.height).toBeGreaterThan(43);
  // a hundred steps open over the page: the bare "exec" lines are gone and the latest are in sight
  await app.press("id:task-activity-toggle");
  await app.waitFor("id:task-log-panel >> text:50 steps");
  expect(app.count("id:log-line")).toBe(20);
  expect(app.shows("exec")).toBe(false);
  expect(app.layout("id:log-earlier")!.height).toBeGreaterThan(43);
  await app.waitFor("umask 077; grep -n error step-99.log | head"); // without the shell around it
  await app.press("id:log-earlier");
  await app.waitUntil(() => app.count("id:log-line") > 20);
});

test("a failed run's sign-in link is behind a press", async () => {
  const raw = `mple.com/v3/signin/continue?plt=${"AbCd3f_".repeat(30)}`;
  const app = await open("./App.tsx", { ...phone, network: recent({ ...failed, summary: `agent returned no result block. tail: ${raw}`, runs: [{ ts: ts(9), host: "linux-box", cli: "agy", status: "failed", summary: `agent returned no result block. tail: ${raw}` }] }) });
  await see(app, "problem-T-0005");
  await app.waitFor("The AI account has to sign in again");
  expect(app.shows("text:/signin/")).toBe(false);
  expect(app.layout("id:task-raw-toggle")!.height).toBeGreaterThan(43);
  await app.press("id:task-raw-toggle");
  await app.waitFor("id:task-raw");
});

test("an automation's name is asked for once, however often the task moves and even when the server does not know", async () => {
  let asked = 0, now: object = { ...task, source: "routine:nightly-check" };
  const app = await open("./App.tsx", { ...phone, clock: {}, network: { ...hub([]), [`GET ${URL}/api/settings`]: () => { asked++; return { status: 404, body: {} }; }, [get]: () => ({ body: now }), [`GET ${URL}/api/status`]: () => ({ body: { ...status, active: [now] } }) } });
  await app.waitFor("id:running-T-0007");
  const before = asked; // Today asks too
  await see(app);
  for (const n of [1, 2, 3]) {
    now = { ...task, source: "routine:nightly-check", activity: { at: ts(n), step: `Step ${n}`, steps: n } };
    await app.clock!.runFor(125_000);
    await app.waitFor(`text:/^Last step: Step ${n}\\./`);
  }
  expect(asked - before).toBeLessThan(2);
});

test("an answer that is a whole instruction shows by its name, and whole at a press", async () => {
  const option = `A: Merge tonight — ${"restart only the gateway, wait for the health check, then post the result in the issue; ".repeat(5)}`;
  const events = [notice(5, `${repo}/pull/2044 needs your merge`, { kind: "decision", ref: "D-0101", options: [option, "B: Wait"] }), { id: "answer", ts: ts(6), kind: "owner", from: "owner", text: "D-0101 A" }];
  const app = await open("./App.tsx", { ...phone, network: { ...hub([], events), [get]: { body: { ...done, decisions: ["D-0101"] } } } });
  await see(app, "done-T-0005");
  await app.waitFor("id:task-decision >> text:Merge tonight");
  expect(app.shows("id:task-decision >> text:checkout-service#2044 needs your merge")).toBe(true);
  expect(app.shows("text:/restart only the gateway/")).toBe(false);
  await app.press("id:task-decision");
  await app.waitFor("text:/restart only the gateway/");
});

test("a run that has gone quiet says for how long, and a running one shows its newest findings", async () => {
  const at = new Date(Date.now() - 14 * 60_000).toISOString(), started = new Date(Date.now() - 95 * 60_000).toISOString();
  const findings = Array.from({ length: 6 }, (_, i) => ({ at: ts(i), text: `Lead ${i + 1}` }));
  const app = await open("./App.tsx", { ...phone, network: live({ ...task, started, findings, activity: { at, step: "exec", steps: 32 } }) });
  await see(app);
  await app.waitFor("id:task-activity >> text:Quiet for 14 min");
  expect(app.shows("text:/^1:35:/")).toBe(true); // hours, not 95 minutes
  expect(app.shows("Lead 6")).toBe(true);
  expect(app.shows("Lead 2")).toBe(false);
  await app.press("id:task-findings-more");
  await app.waitFor("Lead 2");
});

const pastRef = "D-X0701";
const pastCard = notice(-1440, "Publish the batch?", { kind: "decision", ref: pastRef, options: ["A: Publish", "B: Hold"] });
const pastTask = async ({ archive, device = wide, events = [pastCard] }: {
  archive?: string; device?: typeof wide | typeof phone; events?: typeof pastCard[];
} = {}) => {
  const reads: string[] = [];
  const posts: { text: string }[] = [];
  const app = await open("./App.tsx", { ...device, clock: {}, network: {
    ...hub(posts), [`GET ${URL}/api/status`]: { body: { ...status, decisions: [], active: [task] } },
    [`GET ${URL}/api/files/read?*`]: (r: { url: string }) => {
      reads.push(decodeURIComponent(r.url));
      return archive ? { body: { content: archive } } : { status: 404, body: {} };
    },
    [get]: { body: { ...task, decision: pastRef, decisions: [pastRef], events } },
  } });
  await see(app);
  await app.waitFor("text:Publish the batch? >> nth=0");
  return { app, posts, reads };
};

test("past task card without a recent answer cannot be answered twice", async () => {
  const { app } = await pastTask();
  expect(app.shows(`id:opt-${pastRef}-A`)).toBe(false);
  expect(app.shows(`id:replied-${pastRef}`)).toBe(true);
});

test("past task card opens its original question outside the recent feed", async () => {
  const { app, posts } = await pastTask();
  await app.press(`id:replied-${pastRef}`);
  await app.waitFor("id:page-card");
  expect(app.shows("This card is unavailable.")).toBe(false);
  expect(app.shows("id:page-card >> text:Publish the batch?")).toBe(true);
  await app.keyboard.press("1");
  await app.clock!.runFor(8000);
  expect(posts).toEqual([]);
});

test("past task card can use the answer in the task alone, without copying the question into Chat", async () => {
  const answer = notice(-1437, "B", { kind: "owner", from: "owner", ref: pastRef });
  const { app, posts, reads } = await pastTask({ events: [pastCard, answer] });
  await app.press(`id:replied-${pastRef}`);
  await app.waitFor("id:card-state >> text:Hold");
  expect(reads).toEqual([]);
  expect(app.shows(`id:opt-${pastRef}-A`)).toBe(false);
  await go(app, "chat");
  await app.waitFor("id:composer");
  expect(app.shows("Publish the batch?")).toBe(false);
  expect(posts).toEqual([]);
});

test("a fresh question replacing a past task card can arrive just before its status", async () => {
  const again = notice(60, "Publish the smaller batch?", { kind: "decision", ref: pastRef, options: ["A: Publish two", "B: Wait"] });
  const { app, reads } = await pastTask({ events: [pastCard, again] });
  await app.waitFor(`id:opt-${pastRef}-A`);
  expect(app.count(`id:opt-${pastRef}-A`)).toBe(1);
  expect(app.shows(`id:replaced-${pastCard.id}`)).toBe(true);
  expect(reads).toEqual([]);
});

test("past task card retrieves the archived chat choice only on open", async () => {
  const archived = `---
id: ${pastRef}
question: Publish the batch?
task: T-0007
options: A: Publish | B: Hold
answer: A
answered_by: owner(chat)
answered: ${ts(-1437)}
---
## Context
The batch is ready.
## Answer (owner(chat))
A`;
  for (const device of [wide, phone]) {
    const { app, posts, reads } = await pastTask({ archive: archived, device });
    expect(reads).toEqual([]);
    const route = device === phone ? "id:task-decision" : `id:replied-${pastRef}`;
    expect(app.shows(route + (device === phone ? " >> text:View history" : " >> text:No longer waiting"))).toBe(true);
    await app.press(route);
    await app.waitFor("id:precedent >> text:A: Publish");
    expect(reads).toEqual([`${URL}/api/files/read?path=decisions/closed/${pastRef}.md`]);
    expect(app.shows("id:page-card >> text:Publish the batch?")).toBe(true);
    expect(app.shows(`id:opt-${pastRef}-A`)).toBe(false);
    expect(app.shows(`id:ignore-${pastRef}`)).toBe(false);
    expect(app.shows("id:composer")).toBe(false);
    await app.keyboard.press("1");
    await app.clock!.runFor(8000);
    expect(posts).toEqual([]);
    await app.press("id:back");
    await app.waitFor(route);
  }
});
