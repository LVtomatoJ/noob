import { expect, test } from "nsh/test";
import { asksOf, cardText, mediaUrl, recommended, sentAt, taskConversation, type TaskInfo, type HubEvent } from "./hub";

test("task request, intervening results and follow-ups share chronological order", () => {
  const task: TaskInfo = { id: "T-1004", title: "Thread", agent: "lead", created: "2026-11-08T01:00:00Z", request: "Original request", runs: [
    { ts: "2026-11-08T02:00:00Z", host: "linux", cli: "codex", status: "waiting", summary: "First result" },
    { ts: "2026-11-09T02:00:00Z", host: "linux", cli: "codex", status: "done", summary: "Final result" },
  ] };
  const events: HubEvent[] = [{ id: "followup", ts: "2026-11-09T09:00:00+08:00", from: "owner", kind: "owner", text: "Follow-up" },
    { id: "final", ts: "2026-11-09T02:00:00Z", from: "lead", kind: "notice", text: "Final result" }];
  expect(taskConversation(task, events).map((e) => e.text)).toEqual(["Original request", "First result", "Follow-up", "Final result"]);
  expect(events).toHaveLength(2);
});

test("shows a request's attached images as media, not host paths", () => {
  const request = "Images do not show\n\nAttached images from the owner (absolute paths on the primary host; open them to see; a .md is a long text the owner pasted, already included above):\n- /home/u/.noob/attachments/k/1796-a-image.png\n- /home/u/.noob/attachments/k/1797-b-image.png";
  const [e] = taskConversation({ id: "T-1", title: "t", agent: "lead", request, created: "2026-12-04T00:00:00Z" } as TaskInfo, []);
  expect(e.text).toBe("Images do not show");
  expect(e.attachments).toEqual(["/media/1796-a-image.png", "/media/1797-b-image.png"]);
});

test("a task made from a message shows that message once, though its request is cut and lists host paths", () => {
  const list = "\n\nAttached images from the owner (absolute paths on the primary host; open them to see; a .md is a long text the owner pasted, already included above):\n- /home/u/.noob/attachments/k/1796-a-image.png";
  const words = "Images do not show. ".repeat(80).trim();
  const event: HubEvent = { id: "m1", ts: "2026-12-04T00:00:00Z", from: "owner", kind: "owner", text: words, attachments: ["/media/1796-a-image.png"] };
  const task = { id: "T-1", title: "t", agent: "noob", created: "2026-12-04T00:00:05Z" } as TaskInfo;
  expect(taskConversation({ ...task, message: "m1", request: words.slice(0, 1200) }, [event]).map((e) => e.id)).toEqual(["m1"]);
  // an older server does not say which message it was
  expect(taskConversation({ ...task, request: words + list }, [event]).map((e) => e.id)).toEqual(["m1"]);
  expect(taskConversation({ ...task, message: "m1", request: "Images" + list }, []).map((e) => e.attachments)).toEqual([["/media/1796-a-image.png"]]);
});

test("a waiting notice already carrying a run's summary is not shown twice", () => {
  const task: TaskInfo = { id: "T-1005", title: "Parked", agent: "lead", created: "2026-11-08T01:00:00Z", runs: [
    { ts: "2026-11-08T02:00:00Z", host: "linux", cli: "codex", status: "waiting", summary: "Still reviewing" },
  ] };
  // what notify() posts for a parked run: the summary, then the waiting line; non-chat tasks also get the title first
  const events: HubEvent[] = [{ id: "notice", ts: "2026-11-08T02:00:01Z", from: "lead@linux", kind: "notice", ref: "T-1005", text: "Still reviewing\n等待: 下一轮评审" },
    { id: "titled", ts: "2026-11-08T03:00:00Z", from: "lead@linux", kind: "notice", ref: "T-1005", text: "Parked\nStill reviewing\n等待: 下一轮评审" }];
  expect(taskConversation(task, events).map((e) => e.id)).toEqual(["notice", "titled"]);
});

test("a message sent now sorts after everything shown, though the device's clock is behind", () => {
  const now = Date.parse("2026-12-23T01:00:00.000Z");
  expect(sentAt([], now)).toBe("2026-12-23T01:00:00.000Z");
  expect(sentAt([{ ts: "2026-12-23T00:59:00.000Z" }], now)).toBe("2026-12-23T01:00:00.000Z");
  expect(sentAt([{ ts: "2026-12-23T01:01:30.000Z" }, { ts: "bad" }], now)).toBe("2026-12-23T01:01:30.001Z");
});

test("a refreshed card stands in for the one before it, and the mark comes from the card's own line", () => {
  const card = (id: string, text: string, ref = "D-0001"): HubEvent => ({ id, ts: `2026-11-09T0${id}:00:00Z`, from: "hub", kind: "decision", ref, text, options: ["A: x", "B: y"] });
  const old = card("1", "Merge?"), other = card("2", "Buy?", "D-0002"), now = card("3", "Merge?\n\n建议：先备份\n还没试过线上\n\n建议：*B*");
  expect(asksOf([old, other, now])).toEqual([other, now]);
  expect(recommended(now)).toBe("B");
  expect(cardText(now.text)).toBe("Merge?\n\n建议：先备份\n还没试过线上");
  expect(cardText("Merge?\n\n建议：先备份")).toBe("Merge?\n\n建议：先备份"); // the agent's own words stay
  const unsure = { ...now, text: "Merge?\n\nRecommended: *B (after the backup)*" };
  expect([recommended(unsure), cardText(unsure.text)]).toEqual(["B", unsure.text]); // more than a letter: the condition stays readable
  for (const [rec, mark] of [["-", null], ["all", "all"], ["1,3", "1"]]) expect([recommended({ ...now, text: `Which?\n建议：*${rec}*` }), cardText(`Which?\n建议：*${rec}*`)]).toEqual([mark, "Which?"]);
});

test("an attachment is only ever loaded from the hub: its address carries the owner's session", () => {
  expect(mediaUrl("https://hub.example", "tok", "/media/a.png")).toBe("https://hub.example/media/a.png?token=tok");
  for (const path of ["https://evil.example/a.png", "//evil.example/a.png", "@evil.example/a.png", ".evil.example/a.png"]) expect(new URL(mediaUrl("https://hub.example", "tok", path) || "https://hub.example").host).toBe("hub.example");
});
