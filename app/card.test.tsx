import { expect, open, test } from "nsh/test";
import { go, hub, status, STORAGE, ts, URL } from "./testing";

const wide = { width: 1280, height: 860, platform: "macos" as const, storage: STORAGE, clock: {} };
const phone = { ...wide, width: 390, height: 844, platform: "ios" as const };
const demo = { "hub.url": "http://demo", "hub.token": "demo", "hub.notifyAsked": "1", "hub.lang": "zh" };
type Posts = { text: string; reply_to?: string }[];
const one = (posts: Posts, e: { ref: string; kind: string; text: string; [key: string]: unknown }, extra: unknown[] = []) => ({
  ...hub(posts), [`GET ${URL}/api/feed`]: { body: { events: [...extra, { id: "question", ts: ts(20), from: "hub", ...e }] } },
  [`GET ${URL}/api/status`]: { body: { ...status, decisions: [{ id: e.ref, kind: e.kind, held: true }] } },
});

test("answers a decision with one tap, in the chat and on Today", async () => {
  for (const chat of [false, true]) {
    const posts: Posts = [];
    const app = await open("./App.tsx", { ...wide, network: hub(posts) });
    await app.waitFor("id:needs-you");
    if (chat) await go(app, "chat");
    await app.waitFor("id:nav-today-count");
    await app.press("id:opt-D-0001-B");
    expect(app.shows("id:nav-today-count")).toBe(false);
    if (!chat) expect(app.shows("id:needs-you")).toBe(false);
    expect(posts).toEqual([]);
    await app.clock!.runFor(8000);
    await app.waitUntil(() => posts.length === 1);
    expect(posts[0]).toMatchObject({ text: "D-0001 B" });
    if (chat) await go(app, "today");
    expect(app.shows("id:needs-you")).toBe(false);
  }
});

test("a waiting card is answered in place, and the answer can be taken back while it is held", async () => {
  const posts: Posts = [];
  const app = await open("./App.tsx", { ...wide, network: hub(posts) });
  await app.waitFor("id:opt-D-0001-B");
  expect(app.layout("id:opt-D-0001-B")!.x).toBeLessThan(app.layout("id:opt-D-0001-A")!.x);
  await app.press("id:opt-D-0001-B");
  await app.waitFor("id:answer-sent >> text:Answered: B: 升级");
  expect(app.shows("id:needs-you")).toBe(false);
  await app.press("id:undo-answer");
  await app.waitFor("id:needs-you");
  await app.clock!.runFor(8000);
  expect(posts).toEqual([]);
  await app.press("id:other-D-0001");
  expect(app.value("id:composer")).toBe("");
  await app.press("Cancel");
  await app.press("id:opt-D-0001-A");
  await app.clock!.runFor(8000);
  await app.waitUntil(() => posts.length === 1);
  expect(posts[0]).toMatchObject({ text: "D-0001 A" });
  await app.waitFor("id:today-summary");
  expect(app.shows("id:today-list")).toBe(false);
});

test("an answer that did not go out says so and is sent again by one press", async () => {
  const tries: string[] = [], posts: Posts = [];
  const net = hub(posts), post = `POST ${URL}/api/messages`;
  const app = await open("./App.tsx", { ...wide, network: { ...net, [post]: (r: { body?: string | null }) => {
    tries.push(JSON.parse(r.body!).client_id);
    return tries.length === 1 ? { status: 500, body: {} } : net[post](r);
  } } });
  await app.press("id:opt-D-0001-B");
  await app.clock!.runFor(8000);
  await app.waitFor("id:sent-note >> text:Not sent: D-0001 B");
  await app.press("id:sent-note >> text:Try again");
  await app.waitUntil(() => posts.length === 1 && !app.shows("id:sent-note"));
  expect(posts[0]).toMatchObject({ text: "D-0001 B" });
  expect(tries.length).toBe(2);
  expect(new Set(tries).size).toBe(1);
});

test("a card asked again: only the newest one can be answered, in the chat and on Today", async () => {
  const posts: Posts = [];
  const e = { kind: "decision", ref: "D-0801", text: "Release 1.4.1?", options: ["A: Release 1.4.1", "B: Wait"] };
  const old = { ...e, id: "r1", ts: ts(10), from: "hub", text: "Release 1.4.0?", options: ["A: Release 1.4.0"] };
  const app = await open("./App.tsx", { ...wide, network: one(posts, e, [old]) });
  await app.waitFor("id:card-D-0801 >> text:Release 1.4.1?");
  expect(app.shows("text:/1.4.0/")).toBe(false);
  await go(app, "chat");
  await app.waitFor("id:replaced-r1");
  await app.press("id:msg-r1 >> id:opt-D-0801-A").catch(() => {});
  await app.press("id:msg-question >> id:opt-D-0801-A");
  await app.clock!.runFor(8000);
  await app.waitUntil(() => posts.length === 1);
  expect(posts.map((p) => p.text)).toEqual(["D-0801 A"]);
});

for (const chat of [false, true]) test(`a next-steps menu takes several items at once in ${chat ? "Chat" : "Today"}`, async () => {
  const posts: Posts = [];
  const e = { kind: "menu", ref: "D-0900", text: "What next?", options: ["1. Fix keys", "2. Fix windows", "3. Fix dependencies"] };
  const app = await open("./App.tsx", { ...wide, network: one(posts, e) });
  if (chat) await go(app, "chat");
  await app.press("id:proposal-D-0900-3");
  await app.press("id:proposal-D-0900-1");
  await app.waitFor("Approve selected (2)");
  await app.press("id:approve-D-0900");
  await app.clock!.runFor(8000);
  await app.waitUntil(() => posts.length === 1);
  expect(posts[0].text).toBe("D-0900 1,3");
});

test("Later only leaves the question, Ignore closes it from either place", async () => {
  for (const chat of [false, true]) {
    const posts: Posts = [];
    const app = await open("./App.tsx", { ...wide, network: hub(posts) });
    await app.press("id:later");
    await app.clock!.runFor(8000);
    expect(posts).toEqual([]);
    expect(app.shows("id:needs-you")).toBe(true);
    if (chat) await go(app, "chat");
    else await app.press("id:first-open");
    await app.press("id:ignore-D-0001");
    await app.clock!.runFor(8000);
    await app.waitUntil(() => posts.length === 1);
    expect(posts[0].text).toBe("D-0001 忽略");
    if (chat) await app.waitFor("Ignored");
    else expect(app.shows("id:needs-you")).toBe(false);
  }
});

test("Other instructions replies to the item from the composer, undo restores its draft", async () => {
  const posts: Posts = [];
  const app = await open("./App.tsx", { ...wide, network: hub(posts) });
  await app.press("id:other-D-0001");
  await app.waitFor("id:card-D-0001 >> text:要不要升级依赖？");
  await app.type("id:composer", "先等一周");
  await app.keyboard.press("mod+enter");
  await app.press("id:undo-answer");
  await app.waitFor("id:composer");
  expect(app.value("id:composer")).toBe("先等一周");
  await app.press("id:send");
  await go(app, "machines"); // from elsewhere the note brings the card back with it
  await app.press("id:sent-note >> text:Undo");
  await app.waitFor("id:card-D-0001 >> id:composer");
  expect(app.value("id:composer")).toBe("先等一周");
  await app.press("id:send");
  await app.clock!.runFor(8000);
  await app.waitUntil(() => posts.length === 1);
  expect(posts[0]).toMatchObject({ text: "先等一周", reply_to: "D-0001" });
});

test("macOS decision and proposal tags remain visible message text", async () => {
  const app = await open("./App.tsx", { ...wide, network: hub([], [{ id: "e30", ts: ts(40), from: "noob@studio", kind: "notice", text: "按 D-0408 选 A 处理，参考 P-H0001" }]) });
  await go(app, "chat");
  await app.waitFor("text:/按 D-0408 选 A 处理/");
  expect(app.shows("text:/P-H0001/")).toBe(true);
});

for (const alt of [false, true]) test(alt ? "Alt+number answers while the cursor is in the composer" : "number keys answer the pending decision with the button in that place; r replies to it", async () => {
  const posts: Posts = [];
  const app = await open("./App.tsx", { ...wide, network: hub(posts) });
  await app.waitFor("id:opt-D-0001-B");
  await app.keyboard.press("r");
  await app.waitFor("id:composer");
  if (alt) await app.type("id:composer", "");
  else await app.keyboard.press("escape");
  await app.keyboard.press(alt ? "alt+1" : "1"); // B, the recommended one, stands first
  await app.clock!.runFor(8000);
  await app.waitUntil(() => posts.length === 1);
  expect(posts[0].text).toBe("D-0001 B");
});

test("a short answer stays centred beside an answer that wraps on a phone", async () => {
  const app = await open("./App.tsx", { ...phone, width: 402, storage: { ...demo, "hub.lang": "en" } });
  await app.press("id:first-open");
  await app.waitFor("id:opt-D-0041-C");
  const button = app.layout("id:opt-D-0041-C")!, text = app.layout("id:opt-D-0041-C >> text:Close the PR")!;
  expect(Math.abs(text.y + text.height / 2 - button.y - button.height / 2)).toBeLessThan(1);
});

test("the phone shows the answer, Undo and its sources without leaving the page", async () => {
  const app = await open("./App.tsx", { ...phone, storage: demo });
  await app.press("id:first-open");
  await app.waitFor("id:block-compare");
  expect(app.shows("id:blocks-claim")).toBe(false);
  expect(app.shows("text:/未经核对/")).toBe(false);
  expect(app.shows("id:block-timeline >> text:发生了什么")).toBe(true);
  await app.scroll("id:card-D-0041", 260);
  await app.press("id:block-sources >> text:PR #42");
  expect(app.openedUrls()).toEqual(["https://github.com/acme/website/pull/42"]);
  await app.press("id:opt-D-0041-A");
  await app.waitFor("id:answer-sent");
  await app.press("id:undo-answer");
  await app.press("id:similar-D-0038");
  await app.waitFor("id:page-doc");
});

test("a proposal starts checked, its weekly preview follows the picks and the selected numbers are sent once", async () => {
  const posts: Posts = [];
  const app = await open("./App.tsx", { ...wide, network: one(posts, { ref: "P-0007", kind: "proposals", text: "Approve?", items: [
    { n: 4, title: "Fix links", every: "daily 08:00", project: "website", why: "Two broken links" }, { n: 6, title: "Summarize", every: "weekly FRI 17:00" },
  ] }) });
  await app.waitFor("id:next-week >> text:8 runs");
  await app.press("id:proposal-P-0007-4");
  await app.waitFor("id:next-week >> text:1 run");
  await app.press("id:approve-P-0007");
  await app.clock!.runFor(8000);
  await app.waitUntil(() => posts.length === 1);
  expect(posts[0].text).toBe("P-0007 6");
});

test("the week starts today while a run is still due today, and a proposal names the automation it changes by its title", async () => {
  const at = (tz: string) => ({ effective: { tz, autonomy: "assisted", clis: ["claude"], routines: [{ name: "links", desc: "Check broken links", every: "daily 09:00", enabled: true }] }, current: {}, options: { clis: [], autonomy: [] } });
  const items = [{ n: 1, title: "Fix links", every: "daily 08:00", automation: "links" }, { n: 2, title: "Summarize", every: "weekly SAT 05:00" }];
  const app = await open("./App.tsx", { ...wide, clock: { time: Date.parse("2026-12-26T05:48:00Z") }, network: { // a Saturday
    ...one([], { ref: "P-0023", kind: "proposals", text: "Approve?", items }), [`GET ${URL}/api/settings`]: { body: at("UTC") },
  } });
  await app.waitFor("id:next-week >> text:Today");
  expect(app.shows("id:next-week >> text:8 runs")).toBe(true);
  expect([app.count("id:next-week >> text:08:00"), app.count("id:next-week >> text:05:00"), app.count("id:next-week >> text:Sat")]).toEqual([7, 1, 1]);
  expect(app.shows("Updates “Check broken links” on approval.")).toBe(true);
  await app.press("id:proposal-P-0023-1"); // the other one's time has passed today
  await app.waitFor("id:next-week >> text:1 run");
  expect(app.shows("id:next-week >> text:Today")).toBe(false);
});

// the hub's list of open cards never has a sign-in
const link = `https://example.com/login?${"scope=user%3Aprofile&".repeat(18)}state=end`;
const login = (at: number, posts: Posts = []) => ({
  ...one(posts, { ref: "L-0003", from: "hub@studio", ts: ts(at), kind: "login", text: `🔑 *L-0003* · the claude account "default" on studio needs to log in again\n1. Open: ${link}\n2. After logging in, reply with the code: \`L-0003 <code>\`` }),
  [`GET ${URL}/api/status`]: { body: { ...status, decisions: [] } },
});

test("a sign-in waits on Today and in the chat while its link is good, and the link opens without sending a reply", async () => {
  for (const [size, at] of [[wide, 55], [phone, 55], [phone, 20]] as const) {
    const posts: Posts = [], waits = at === 55;
    const app = await open("./App.tsx", { ...size, network: login(at, posts) });
    await app.waitFor(size === wide ? "id:today-done" : "id:results");
    expect(app.shows("id:waits-L-0003 >> text:/^the claude account/")).toBe(waits);
    await go(app, "chat");
    await app.waitFor("text:/needs to log in again/");
    expect(app.shows("id:replied-L-0003")).toBe(!waits);
    expect(app.shows("text:/state=end/")).toBe(waits);
    await app.press(waits ? "id:open-L-0003" : "id:replied-L-0003");
    await app.press("id:login-link");
    expect(app.openedUrls()).toEqual([link]);
    expect(app.shows("id:other-L-0003")).toBe(waits);
    expect(posts).toEqual([]);
  }
});

test("an address in the question is short in the headline, and a link under it", async () => {
  const question = "要不要照 https://github.com/acme/widgets/issues/12 的方案做？";
  const network = { ...one([], { ref: "D-0001", kind: "decision", text: `${question}\n\n先看一下。`, options: ["A: 做", "B: 不做"] }), [`GET ${URL}/api/status`]: { body: { ...status, decisions: [{ id: "D-0001", kind: "decision", question, held: true }] } } };
  const app = await open("./App.tsx", { ...wide, network });
  await app.waitFor("id:waits-D-0001 >> text:要不要照 widgets#12 的方案做？");
  expect(app.shows("text:/github\\.com/")).toBe(false);
  expect(app.count("text:要不要照 widgets#12 的方案做？")).toBe(3); // the list, the headline, the card's own words
  await app.press("text:widgets#12");
  expect(app.openedUrls()).toEqual(["https://github.com/acme/widgets/issues/12"]);
});

test("a change shows evidence, opens its diff and can be turned down and reopened", async () => {
  const app = await open("./App.tsx", { ...phone, storage: demo });
  await app.waitFor("id:skill-changes >> text:/deliver-change/");
  await app.press("id:skill-changes");
  await app.waitFor("id:diff");
  expect(app.shows("先确认主分支本来是好的")).toBe(true);
  expect(app.shows("id:evidence-T-0116 >> text:修复不稳定的登录测试")).toBe(true);
  expect(app.shows("id:evidence-D-0038 >> text:/关掉，先找原因/")).toBe(true);
  await app.press("id:expand-diff");
  await app.waitFor("id:diff >> text:/# 交付一个改动/");
  await app.press("id:refuse");
  await app.type("id:refuse-reason", "要先复现");
  await app.press("id:refuse-confirm");
  await app.waitFor("id:undo-reject");
  await app.waitFor("要先复现");
  expect(app.shows("id:still-waiting >> id:waits-P-0007")).toBe(true);
  await app.press("id:undo-reject");
  await app.waitFor("id:publish");
  await app.press("id:publish");
  await app.waitFor("id:change-result >> text:/已发布 v3/");
  expect(app.shows("id:refuse")).toBe(false);
  await app.press("id:back");
  await app.waitFor("3 件等你");
  expect(app.shows("id:skill-changes")).toBe(false);
});

test("a window moves to the next question after Undo expires", async () => {
  const app = await open("./App.tsx", { ...wide, storage: demo });
  await app.press("id:opt-D-0041-A");
  await app.waitFor("id:undo-answer");
  await app.clock!.runFor(8000);
  await app.waitFor("id:card-P-0007");
  expect(app.shows("id:waits-D-0041")).toBe(false);
  await app.press("id:later");
  await app.waitFor("id:card-D-0042");
  await app.press("id:later");
  await app.waitFor("id:diff");
  await app.press("id:refuse");
  await app.press("id:refuse-confirm");
  await app.waitFor("id:undo-reject");
  await app.clock!.runFor(6000);
  await app.waitFor("id:card-P-0007");
  expect(app.shows("id:undo-reject")).toBe(false);
});

test("publish waits for both versions, a refusal says why and keeps the button, and a conflict retires the buttons", async () => {
  const id = "ship", skill = { id, name: id, version: 2, pending: 3, scope: "", status: "active", description: "Ship a change" };
  const requests: unknown[] = [];
  let refusal: { status: number; body: object } = { status: 500, body: { error: "storage is full" } };
  const network = {
    ...hub([]), [`GET ${URL}/api/feed`]: { body: { events: [] } }, [`GET ${URL}/api/status`]: { body: { ...status, decisions: [], skills: { pending: 1, rev: 1 } } },
    [`GET ${URL}/api/skills`]: { body: { skills: [skill], rev: 1 } },
    [`GET ${URL}/api/skills/get?*`]: (r: { url: string }) => {
      const shown = Number(r.url.split("version=")[1]); requests.push(shown);
      return { body: { ...skill, shown, versions: [{ version: 3, state: "proposed", note: "New steps", risk: { reasons: ["runs code: scripts/go.sh"] } }],
        files: [{ path: "SKILL.md", text: `Version ${shown}`, size: 9 }] } };
    },
    [`POST ${URL}/api/skills/publish`]: (r: { body?: string | null }) => { requests.push(JSON.parse(r.body!)); return refusal; },
  };
  const app = await open("./App.tsx", { ...wide, network });
  await app.waitFor("id:diff");
  expect(app.shows("id:risk >> text:/scripts/")).toBe(true);
  await app.press("id:publish");
  await app.waitFor("text:/storage is full/");
  refusal = { status: 409, body: {} };
  await app.press("id:publish");
  await app.waitFor("This version is no longer waiting for approval.");
  expect(app.shows("id:publish")).toBe(false);
  expect(requests).toEqual([3, 3, 2, { id, version: 3 }, { id, version: 3 }]); // the first one for the line on Today, which says what changes
});

const quiet = (posts: Posts) => ({
  ...hub(posts), [`GET ${URL}/api/feed`]: { body: { events: [] } },
  [`GET ${URL}/api/status`]: { body: { ...status, decisions: [] } },
  [`GET ${URL}/api/settings`]: { body: { current: {}, effective: { routines: [
    { name: "check", desc: "Check links", enabled: true, every: "2h", next: ts(85) },
    { name: "paused", enabled: false, every: "2h", next: ts(65) },
  ] }, options: {} } },
});

test("Today opens chat on send and keeps Undo on a hub without chat models", async () => {
  const posts: Posts = [];
  const app = await open("./App.tsx", { ...wide, network: quiet(posts) });
  await app.waitFor("id:today-summary");
  expect(app.accessibility("id:today-composer")?.label).toBe("Message Noob");
  await app.waitFor("id:up-next >> text:Check links");
  expect(app.shows("id:next-paused")).toBe(false);
  expect(app.count("id:running-T-0007")).toBe(1);
  expect(app.shows("id:today-list")).toBe(false);
  for (const example of ["Review open pull requests", "Summarize this week’s issues", "Can we speed up the homepage?"]) {
    expect(app.shows(`id:today-summary >> text:${example}`)).toBe(false);
  }
  expect(app.value("id:today-composer")).toBe("");
  const job = "Check the release notes";
  await app.type("id:today-composer", job);
  await app.clock!.runFor(8000);
  expect(posts).toEqual([]);
  await app.press("id:today-send");
  await app.waitFor("id:chat");
  await app.press("id:recall-send");
  expect(app.value("id:composer")).toBe(job);
  await app.keyboard.press("mod+enter");
  await app.clock!.runFor(8000);
  await app.waitUntil(() => posts.length === 1);
  expect(posts[0].text).toBe(job);
  await app.press("id:nav-today");
  await app.press("id:next-check");
  await app.waitFor("id:page-automation");
});

test("a quiet phone opens running work, and a proposal left on its own stays a row", async () => {
  const app = await open("./App.tsx", { ...phone, network: quiet([]) });
  await app.waitFor("Nothing waits for you");
  expect(app.shows("id:done-T-0005")).toBe(true);
  await app.press("id:under-way >> id:running-T-0007");
  await app.waitFor("id:page-task");
  const other = await open("./App.tsx", { ...phone, storage: demo });
  await other.press("id:first-yes");
  await other.waitFor("3 件等你");
  expect(other.shows("id:first-open")).toBe(false);
  await other.press("id:waits-P-0007");
  await other.waitFor("id:approve-P-0007");
});

test("source rows can revisit a withdrawn, answered or missing question without activating its keys", async () => {
  const posts: Posts = [], first = { ref: "D-0110", kind: "decision", text: "Review?", options: ["A: Yes"] };
  const items = [{ title: "Recalled", ref: "D-0107" }, { title: "Settled", ref: "D-0108" }, { title: "Missing", ref: "D-0109" }];
  const app = await open("./App.tsx", { ...wide, network: one(posts, { ...first, blocks: [{ type: "sources", items }] }, [
    { ...first, id: "p1", ts: ts(10), ref: "D-0107", from: "hub" },
    { ...first, id: "p2", ts: ts(11), ref: "D-0108", from: "hub" },
    { id: "p3", ts: ts(12), kind: "owner", from: "owner", text: "D-0108 A" },
  ]) });
  for (const [name, state] of [["Recalled", "No longer waiting"], ["Settled", "Answered: Yes"], ["Missing", "This card is unavailable."]]) {
    await app.press(`id:block-sources >> text:${name}`);
    await app.waitFor(`text:${state} >> nth=0`);
    await app.keyboard.press("r");
    expect(app.shows("id:composer")).toBe(false);
    await app.keyboard.press("1");
    await app.clock!.runFor(8000);
    expect(posts).toEqual([]);
    await app.press("id:back");
  }
});

test("a phone keeps the answer, then shows the team's latest update and the remaining questions", async () => {
  const app = await open("./App.tsx", { ...phone, storage: demo });
  await app.press("id:first-open");
  await app.press("id:opt-D-0041-A");
  await app.waitFor("id:still-waiting >> id:waits-P-0007");
  await app.clock!.runFor(9000);
  await app.waitFor("id:card-state >> text:/已合并 PR/");
  await app.press("id:still-waiting >> id:waits-P-0007");
  await app.press("id:proposal-P-0007-1");
  await app.press("id:approve-P-0007");
  await app.waitFor("id:approved >> text:每周五总结完成的工作");
  expect(app.shows("id:approved >> text:每天检查网站死链")).toBe(false);
  expect(app.shows("id:still-waiting >> id:skill-changes")).toBe(true);
});

test("old proposals use the numbered options, and all and none keep their wire values", async () => {
  for (const choice of ["all", "none"]) {
    const posts: Posts = [], ref = "P-0021";
    const app = await open("./App.tsx", { ...wide, network: one(posts, { ref, kind: "proposals", text: "Jobs\n1. Review\n2. Publish\n9. Not a choice", options: ["1", "2", "all", "none"] }) });
    await app.waitFor("id:proposal-P-0021-1");
    expect(app.shows("id:proposal-P-0021-9")).toBe(false);
    await app.press("id:proposal-P-0021-2");
    await app.press(`id:opt-P-0021-${choice}`);
    await app.clock!.runFor(8000);
    await app.waitUntil(() => posts.length === 1);
    expect(posts[0].text).toBe(`P-0021 ${choice}`);
  }
});

test("a new interval counts from setup and the weekly count changes with it", async () => {
  const app = await open("./App.tsx", { ...wide, network: one([], { ref: "P-0022", kind: "proposals", text: "Check?", items: [
    { n: 1, title: "Check links", every: "2h" }, { n: 2, title: "Triage issues", every: "weekdays 17:00" },
  ] }) });
  await app.waitFor("id:next-week >> text:89 runs");
  expect(app.shows("id:next-week >> text:2 h after setup")).toBe(true);
  await app.press("id:proposal-P-0022-1");
  await app.waitFor("id:next-week >> text:5 runs");
  await app.press("id:proposal-P-0022-2");
  expect(app.shows("id:next-week")).toBe(false);
});

test("J and K move between cards, and going back to a card keeps its own draft", async () => {
  const app = await open("./App.tsx", { ...wide, storage: demo });
  await app.waitFor("id:card-D-0041");
  await app.keyboard.press("r");
  await app.type("id:composer", "Try both browsers");
  await app.keyboard.press("alt+j");
  await app.waitFor("id:card-P-0007");
  await app.keyboard.press("r");
  expect(app.value("id:composer")).toBe("");
  await app.keyboard.press("escape");
  await app.keyboard.press("k");
  await app.waitFor("id:card-D-0041");
  await app.keyboard.press("r");
  expect(app.value("id:composer")).toBe("Try both browsers");
});

test("going back after publication asks first, and returning to the old version is shown in place", async () => {
  const app = await open("./App.tsx", { ...phone, storage: demo });
  await app.press("id:skill-changes");
  await app.waitFor("id:publish");
  await app.press("id:publish");
  await app.waitFor("id:undo-publish");
  app.onDialog(() => "取消");
  await app.press("id:undo-publish");
  await app.waitUntil(() => app.dialogs().length === 1);
  expect(app.shows("id:undo-publish")).toBe(true);
  app.onDialog(() => "回到 v2");
  await app.press("id:undo-publish");
  await app.waitFor("id:change-result >> text:已回到 v2");
  expect(app.shows("id:undo-publish")).toBe(false);
});

test("the task behind a question supplies a report and story, and a missing task leaves the answer available", async () => {
  for (const found of [false, true]) {
    const reads: string[] = [];
    const app = await open("./App.tsx", { ...wide, network: {
      ...hub([]), [`GET ${URL}/api/status`]: { body: { ...status, decisions: [{ ...status.decisions[0], task: "T-0008" }] } },
      [`GET ${URL}/api/tasks/get?*`]: (r: { url: string }) => {
        reads.push(r.url);
        return found ? { body: { id: "T-0008", title: "Review updates", request: "Review every update", created: ts(0), events: [
          { id: "report", ref: "T-0008", ts: ts(1), from: "hub", kind: "notice", text: "Review done", attachments: ["/media/review.md", "/media/bad%2ffile.md"] },
        ] } } : { status: 404, body: {} };
      },
    } });
    await app.waitFor("id:opt-D-0001-B");
    if (found) {
      await app.waitFor("id:card-story >> text:/Review every update/");
      await app.waitFor("id:card-report >> text:review.md");
      expect(app.shows("id:card-report >> nth=1")).toBe(false);
    }
    await app.press("id:opt-D-0001-B");
    await app.press("id:undo-answer");
    expect(reads).toEqual([`${URL}/api/tasks/get?id=T-0008`]);
  }
});

test("a new skill reads more evidence only on demand, and an older server can lack Undo", async () => {
  const skill = { id: "review", name: "review", status: "draft", scope: "", description: "Review work", version: 0, pending: 1 };
  const evidence = ["T-0101", "T-0102", "T-0103", "T-0104"], reads: string[] = [];
  let rejected = false;
  const app = await open("./App.tsx", { ...wide, network: {
    ...quiet([]), [`GET ${URL}/api/status`]: { body: { ...status, decisions: [], skills: { pending: 1, rev: 1 } } },
    [`GET ${URL}/api/skills`]: () => ({ body: { skills: rejected ? [] : [skill], rev: 1 } }),
    [`GET ${URL}/api/skills/get?*`]: { body: { ...skill, shown: 1, versions: [{ version: 1, state: "proposed", evidence }], files: [{ path: "SKILL.md", text: "Review", size: 6 }] } },
    [`GET ${URL}/api/tasks/get?*`]: (r: { url: string }) => {
      const id = r.url.split("id=")[1]; reads.push(id);
      return { body: { id, title: `Check ${id}` } };
    },
    [`POST ${URL}/api/skills/reject`]: () => { rejected = true; return { body: { ok: true } }; },
    [`POST ${URL}/api/skills/reopen`]: { status: 404, body: {} },
  } });
  await app.waitFor("id:more-evidence");
  expect(reads).toEqual(evidence.slice(0, 3));
  await app.press("id:more-evidence");
  await app.waitFor("id:evidence-T-0104 >> text:/Check T-0104/");
  expect(reads).toEqual(evidence);
  await app.press("id:refuse");
  await app.press("id:refuse-confirm");
  await app.waitFor("id:undo-reject");
  await app.press("id:undo-reject");
  await app.waitUntil(() => !app.shows("id:undo-reject"));
  expect(app.shows("id:change-result >> text:/wasn’t published/")).toBe(true);
  expect(app.shows("id:publish")).toBe(false);
});

test("each option shows the number that picks it: its place, the recommended one first; a phone shows none", async () => {
  const app = await open("./App.tsx", { ...wide, network: hub([]) });
  for (const [c, key] of [["B", "1"], ["A", "2"], ["C", "3"]]) await app.waitFor(`id:opt-D-0001-${c} >> text:${key}`);
  const small = await open("./App.tsx", { ...phone, network: hub([]) });
  await small.press("id:first-open");
  await small.waitFor("id:opt-D-0001-A");
  expect(small.shows("id:opt-D-0001-A >> text:2")).toBe(false);
});

test("options keep their letters where the question speaks of them by letter", async () => {
  const e = { kind: "decision", ref: "D-0500", text: "How to store it?\nA keeps the old table and B drops it.\n\nRecommended: *B*", options: ["A: SQLite", "B: Files"] };
  const app = await open("./App.tsx", { ...wide, network: one([], e) });
  await app.waitFor("id:opt-D-0500-A >> text:A: SQLite");
  await app.waitFor("id:opt-D-0500-B >> text:B: Files");
  const small = await open("./App.tsx", { ...phone, network: one([], e) });
  await small.waitFor("id:first-yes >> text:B: Files");
});

const jobs = { ref: "P-0007", kind: "proposals", text: "Approve?", options: ["1", "2", "all", "none"], items: [{ n: 1, title: "Fix links" }, { n: 2, title: "Summarize" }] };
test("a number key sends nothing on a list to approve, where one item would turn the others down", async () => {
  const posts: Posts = [];
  const app = await open("./App.tsx", { ...wide, network: one(posts, jobs) });
  await app.waitFor("Approve selected (2)");
  for (const place of ["today", "chat"] as const) {
    await go(app, place);
    for (const key of ["1", "alt+1", "3", "4"]) await app.keyboard.press(key);
  }
  await app.clock!.runFor(8000);
  expect(posts).toEqual([]);
  await app.waitFor("id:approve-P-0007");
});

test("a question about a list to approve leaves it open: only a pick answers it", async () => {
  const posts: Posts = [];
  const app = await open("./App.tsx", { ...wide, network: one(posts, jobs) });
  await app.press("id:other-P-0007");
  await app.type("id:composer", "What would the second one cost?");
  await app.press("id:send");
  await app.press("id:sent-note >> text:Undo");
  expect(app.value("id:composer")).toBe("What would the second one cost?");
  await app.press("id:send");
  await app.clock!.runFor(8000);
  await app.waitUntil(() => posts.length === 1);
  expect(posts[0]).toMatchObject({ text: "What would the second one cost?", reply_to: "P-0007" });
  expect(app.shows("id:nav-today-count")).toBe(true);
  await go(app, "chat");
  await app.press("id:proposal-P-0007-2");
  await app.press("id:approve-P-0007");
  await app.clock!.runFor(8000);
  await app.waitUntil(() => posts.length === 2);
  expect(posts[1].text).toBe("P-0007 2");
  expect(app.shows("id:nav-today-count")).toBe(false);
});

test("a sign-in waits on Today and in Chat, though the hub lists none, until a notice says it is over or its link has run out", async () => {
  const login = (min: number) => ({ id: "l", ts: ts(min), from: "hub@box", kind: "login", ref: "L-0003", text: "🔑 *L-0003* · the claude account \"work\" on box needs to log in again\n1. Open: https://example.com/login" });
  const over = (text: string, from = "hub@box") => ({ id: "n", ts: ts(58), from, kind: "notice", text });
  for (const [events, waits] of [
    [[login(50)], true], [[login(50), over("claude-work logged in, the fleet continues", "hub@other")], true], [[login(50), over("claude-home logged in, the fleet continues")], true],
    [[login(50), over("claude-work logged in, the fleet continues")], false], [[login(50), over("claude-work 登录成功，fleet 继续运转")], false], [[login(50), over("L-0003 login did not finish (exit 1), a new link will follow")], false],
    [[login(20)], false],
  ] as const) {
    const app = await open("./App.tsx", { ...wide, network: { ...hub([]), [`GET ${URL}/api/feed`]: { body: { events } }, [`GET ${URL}/api/status`]: { body: { ...status, decisions: [] } } } });
    await app.waitFor(waits ? "id:waits-L-0003 >> text:the claude account \"work\" on box needs to log in again" : "id:today-summary");
    expect(app.shows("id:nav-today-count")).toBe(waits);
    if (waits) await app.waitFor("id:login-link");
    await go(app, "chat");
    await app.waitFor(waits ? "id:card-L-0003" : "id:replied-L-0003");
  }
});

test("a question older than the feed is read with its task; where there is none it can still be answered in words", async () => {
  const posts: Posts = [], old = { id: "D-0009", kind: "decision", question: "Merge?", held: true };
  const network = (task?: string) => ({ ...hub(posts), [`GET ${URL}/api/status`]: { body: { ...status, decisions: [{ ...old, task }] } },
    [`GET ${URL}/api/tasks/get?*`]: { body: { id: "T-0008", title: "Fix it", request: "Fix it", events: [{ id: "old", ts: ts(-9000), from: "hub", kind: "decision", ref: "D-0009", text: "Merge?\nThe tests pass.", options: ["A: Merge", "B: Wait"] }] } } });
  const app = await open("./App.tsx", { ...wide, network: network("T-0008") });
  await app.press("id:opt-D-0009-A");
  await app.clock!.runFor(8000);
  await app.waitUntil(() => posts.length === 1);
  expect(posts[0].text).toBe("D-0009 A");
  const bare = await open("./App.tsx", { ...wide, network: network() });
  await bare.waitFor("id:ignore-D-0009");
  await bare.type("id:composer", "Yes, merge it");
  await bare.press("id:send");
  await bare.waitFor("Already answered");
  await bare.press("id:sent-note >> text:Undo");
  expect(bare.value("id:composer")).toBe("Yes, merge it");
});

test("how it came to a question does not put an automation's words in the owner's mouth", async () => {
  for (const [source, says] of [["routine:weekly", "Started automatically: Run npm outdated"], ["owner@chat", "You asked: Run npm outdated"], ["followup:T-0001", "The job: Run npm outdated"]]) {
    const app = await open("./App.tsx", { ...wide, network: { ...hub([]), [`GET ${URL}/api/status`]: { body: { ...status, decisions: [{ ...status.decisions[0], task: "T-0008" }] } },
      [`GET ${URL}/api/tasks/get?*`]: { body: { id: "T-0008", title: "Updates", source, request: "Run npm outdated", created: ts(0), events: [] } } } });
    await app.waitFor(`id:card-story >> text:${says}`);
  }
});

test("Later goes on to every question that waits, then starts again", async () => {
  const card = (n: number) => ({ id: `q${n}`, ts: ts(10 + n), from: "hub", kind: "decision", ref: `D-000${n}`, text: `Question ${n}?`, options: ["A: Yes"] });
  const app = await open("./App.tsx", { ...wide, network: { ...hub([]), [`GET ${URL}/api/feed`]: { body: { events: [1, 2, 3].map(card) } }, [`GET ${URL}/api/status`]: { body: { ...status, decisions: [1, 2, 3].map((n) => ({ id: `D-000${n}`, kind: "decision", held: true })) } } } });
  for (const n of [1, 2, 3, 1]) { await app.waitFor(`id:card-D-000${n}`); await app.press("id:later"); }
});

test("options too long for a button and without a short name: the button leads to them first, and sends only what has been on the screen", async () => {
  for (const at of [phone, { ...wide, height: 620 }]) {
    const posts: Posts = [], more = "with every step written out so that nothing about it has to be guessed later on";
    const app = await open("./App.tsx", { ...at, network: { ...one(posts, { ref: "D-0009", kind: "decision", text: `Move the pictures?\n\n${"Proof that has to be read before the options. ".repeat(40)}\n\nRecommended: *A*`,
      options: [`A: Half first, ${more}`, `B: All at once, ${more}`, `C: Not now, ${more}`] }), [`GET ${URL}/api/status`]: { body: { ...status, decisions: [{ id: "D-0009", kind: "decision", held: true, task: "T-0007" }] } } } });
    if (at === phone) await app.press("id:first-open");
    await app.waitFor("id:send-D-0009 >> text:See the 3 options");
    await app.press("id:send-D-0009");
    await app.clock!.runFor(1000);
    await app.waitFor("id:send-D-0009 >> text:Go with this");
    if (at !== phone) { // the key that sends it is not for a card behind a panel or another page
      await app.keyboard.press("shift+/");
      await app.waitUntil(() => app.shows("text:Keyboard shortcuts"));
      await app.keyboard.press("mod+enter");
      await app.keyboard.press("escape");
      await app.waitUntil(() => !app.shows("text:Keyboard shortcuts"));
      await app.keyboard.press("mod+n");
      await app.type("id:ask >> id:composer", "check the backups");
      await app.keyboard.press("mod+enter");
      await app.waitFor("text:Handed over");
      await app.keyboard.press("mod+enter");
      await app.clock!.runFor(8000);
      await app.keyboard.press("mod+enter");
      await app.keyboard.press("escape");
      await app.waitUntil(() => !app.shows("id:ask"));
      await app.press("id:card-task");
      await app.waitFor("id:page-task");
      await app.keyboard.press("mod+enter");
      await app.clock!.runFor(8000);
      expect(posts.map((p) => p.text)).toEqual(["check the backups"]);
      posts.length = 0;
      await app.press("id:back");
      await app.waitFor("id:send-D-0009");
    }
    await app.clock!.runFor(8000);
    expect(posts).toEqual([]);
    await app.press("id:opt-D-0009-B");
    await app.press("id:send-D-0009 >> text:Go with this");
    await app.clock!.runFor(8000);
    await app.waitUntil(() => posts.length === 1);
    expect(posts[0]).toMatchObject({ text: "D-0009 B" });
    app.dispose();
  }
});
