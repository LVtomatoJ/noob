// Reports: message cards, reader dialog/sheet, reading time, large numeric tables, copy/download/zoom/retry, and Reports page.
import { describe, expect, open, test } from "nsh/test";
import { tidyTitles } from "./hub";
import { collectEventReports, readingMinutes, splitReport } from "./reader";
import { go, hub, status, STORAGE, ts, URL } from "./testing";

const desk = { storage: STORAGE, width: 1200, height: 800, platform: "linux" as const };
const phone = { storage: STORAGE, width: 390, height: 844, platform: "ios" as const };

describe("report helpers", () => {
  test("readingMinutes estimates reading time for English and Chinese text, at least 1", () => {
    expect(readingMinutes("Short note.")).toBe(1);
    expect(readingMinutes("word ".repeat(660))).toBe(3);
    expect(readingMinutes("汉字".repeat(700))).toBe(4);
  });

  test("splitReport pulls out leading H1 and numeric tables while leaving prose tables and code blocks alone", () => {
    const md = [
      "# Flaky login test",
      "",
      "**Cause:** raced cookie.",
      "",
      "| Runs | Before | After |",
      "|---|---|---|",
      "| CI | 45 / 50 | 50 / 50 |",
      "",
      "| File | Notes |",
      "|---|---|",
      "| login.ts | Waits for the session cookie |",
      "",
      "```markdown",
      "| A | B |",
      "|---|---|",
      "| 1 | 2 |",
      "```",
    ].join("\n");
    const out = splitReport(md);
    expect(out.heading).toBe("Flaky login test");
    expect(out.chunks.map((c) => c.kind)).toEqual(["md", "table", "md"]);
    const table = out.chunks[1];
    expect(table.kind === "table" && table.labelFirst).toBe(true);
    expect(table.kind === "table" && table.rows[0].map((c) => c.text)).toEqual(["CI", "45 / 50", "50 / 50"]);
    // prose table and fenced code table stay in markdown for desk.rich(..., true)
    expect(out.chunks[2].kind === "md" && out.chunks[2].text).toContain("Waits for the session cookie");
    expect(out.chunks[2].kind === "md" && out.chunks[2].text).toContain("```markdown");
    // Markdown inside a label is the renderer's work, a name with underscores is not Markdown
    const kinds = (label: string) => splitReport(`| Part | Lines |\n|---|---|\n| ${label} | 120 |`).chunks.map((c) => c.kind);
    for (const label of ["`cloud/src` (new)", "the **new** part", "[docs](https://a.example)", "an _old_ one"]) expect(kinds(label)).toEqual(["md"]);
    for (const label of ["`cloud/src`", "read_run_log", "2 * 3"]) expect(kinds(label)).toEqual(["table"]);
  });

  test("collectEventReports collects /media/*.md attachments and links, and ignores external URLs", () => {
    const evs = [
      { id: "1", ts: ts(1), from: "noob", kind: "notice" as const, ref: "T-0114", text: "See reports/2026-weekly.md and [bad](https://evil.example/a.md)" },
      { id: "2", ts: ts(2), from: "noob", kind: "notice" as const, ref: "T-0116", text: "Done [Report](/media/flaky-login-test.md)", attachments: ["/media/1762650000000-a.md", "https://evil.example/b.md"] },
    ];
    const { docs, taskByFile } = collectEventReports(evs, URL, "tok");
    expect(docs.map((d) => d.name)).toEqual(["a.md", "flaky-login-test.md"]);
    expect(docs.every((d) => d.src.startsWith(`${URL}/media/`))).toBe(true);
    expect(docs[0].task).toBe("T-0116");
    expect(taskByFile.get("reports/2026-weekly.md")).toBe("T-0114");
  });

  test("a report is about what its message says first: without ids, marks and the link of the pull request", () => {
    const about = (text: string, attachments = ["/media/1762650000000-report.md"]) => collectEventReports([{ id: "1", ts: ts(1), from: "noob", kind: "decision" as const, ref: "D-0042", text, attachments }], URL, "tok").docs;
    expect(about("T-0114 · **Keep the cart's prices after a reload**\n\nDetails below.")[0].about).toBe("Keep the cart's prices after a reload");
    expect(about("https://github.com/acme/shop/pull/1042\nMerge the cart fix?")[0].about).toBe("Merge the cart fix?");
    expect(about("Merge https://github.com/acme/shop/pull/1042 into [main](https://github.com/acme/shop)?")[0].about).toBe("Merge shop#1042 into main?");
    expect(about("One file")[0].part).toBe(undefined);
    // several files of one message: each by its own name too
    expect(about("Two files", ["/media/1762650000000-before.md", "/media/1762650000000-after.md"]).map((d) => d.part).sort()).toEqual(["after", "before"]);
  });

  test("only a run of an automation loses the time in its title: files, reports and what an agent had drawn keep their day", () => {
    const run = { id: "T-0101", title: "Check links · 2026-01-05 08:00" }, week = (day: string) => ({ title: `Weekly review · 2026-12-${day}`, path: `reports/${day}.md` });
    expect(tidyTitles({ active: [run], hosts: [{ running: [run] }], tasks: [{ id: "T-0102", title: "Plan for · 2026-12-07" }] }))
      .toEqual({ active: [{ id: "T-0101", title: "Check links" }], hosts: [{ running: [{ id: "T-0101", title: "Check links" }] }], tasks: [{ id: "T-0102", title: "Plan for · 2026-12-07" }] });
    const kept = { files: [week("07"), week("14")], events: [{ id: "e1", blocks: [{ type: "sources", items: [{ title: "Export · 2026-12-07 10:00", url: "https://acme.example/1" }] }] }], pulls: [{ title: "Prices · 2026-12-07 10:00", url: "https://acme.example/2" }] };
    expect(tidyTitles(JSON.parse(JSON.stringify(kept)))).toEqual(kept);
  });
});

describe("reports", () => {
  // Inherited from images.test.tsx: "a log or a report file is a file card that opens it, not an expired image"
  test("a log or a report file is a file card that opens it, not an expired image", async () => {
    const files = {
      id: "f1", ts: ts(8), from: "lead@mac", kind: "notice", text: "收口完成",
      attachments: ["/media/1794484440777-report.md", "/media/1794484440793-verify.log"],
    };
    const secure = URL.replace("http:", "https:");
    const network = Object.fromEntries(
      Object.entries({ ...hub([], [files]), [`GET ${URL}/media/*`]: { body: "# report" } }).map(([key, value]) => [key.replace(URL, secure), value]),
    );
    const app = await open("./App.tsx", { ...desk, storage: { ...STORAGE, "hub.url": secure }, network });
    await go(app, "chat");
    await app.waitFor("id:file-attachment");
    expect(app.count("id:file-attachment")).toBe(1);
    expect(app.shows("text:verify.log")).toBe(true);
    expect(app.shows("id:media-gone")).toBe(false);
    await app.press("id:file-attachment");
    await app.waitUntil(() => app.openedUrls().length === 1);
    expect(app.openedUrls()).toEqual([`${secure}/media/1794484440793-verify.log?token=tok`]);
    // a report opens in the reader, whose download button saves the file itself
    await app.press("id:doc-attachment");
    await app.waitFor("id:doc-download");
    await app.press("id:doc-download");
    await app.waitUntil(() => app.openedUrls().length === 2);
    expect(app.openedUrls()[1]).toBe(`${secure}/media/1794484440777-report.md?token=tok`);
  });

  // Inherited from images.test.tsx: "a report in a message opens in a dialog that zooms, maximizes and closes; entering the chat leaves it closed"
  test("a report beside chat zooms, copies, renders numeric tables, expands to a dialog and closes", async () => {
    const body = "# T-9170 Push notifications\n\nAPNs and **FCM** support. D-O0011 remains readable.\n\n| Runs | Before | After |\n|---|---|---|\n| CI | 45 / 50 | 50 / 50 |\n";
    const report = { id: "r1", ts: ts(8), from: "lead@mac", kind: "notice", ref: "T-0005", text: "推送通知梳理完成", attachments: ["/media/1762650000000-push-notifications.md"] };
    const app = await open("./App.tsx", {
      ...desk,
      network: { ...hub([], [report]), [`GET ${URL}/media/*`]: { body } },
    });
    await go(app, "chat");
    await app.waitFor("id:doc-attachment");
    expect(app.shows("text:push-notifications")).toBe(true);
    // a report already in the conversation stays closed until the user opens it
    await app.wait(300);
    expect(app.shows("id:doc-reader")).toBe(false);
    await app.press("id:doc-attachment");
    await app.waitFor("id:task-reader");
    expect(app.shows("id:doc-dialog")).toBe(false);
    expect(app.layout("id:task-reader")!.x).toBeGreaterThanOrEqual(app.layout("id:chat")!.x + app.layout("id:chat")!.width);
    await app.waitUntil(() => app.shows("text:T-9170 Push notifications"));
    expect(app.shows("id:task-chip-T-9170")).toBe(false);
    expect(app.shows("id:doc-reader >> text:/1 min read/")).toBe(true);
    expect(app.shows("id:doc-num-table")).toBe(true);
    expect(app.shows("id:doc-num-table >> text:45 / 50")).toBe(true);
    expect(app.shows("id:doc-num-table >> text:50 / 50")).toBe(true);
    expect(app.shows("text:100%")).toBe(true);
    // a single report: no list or switcher in the dialog
    expect(app.shows("id:doc-list")).toBe(false);
    expect(app.shows("id:doc-older")).toBe(false);
    // copy full text puts the markdown on the clipboard
    await app.press("id:doc-copy");
    await app.waitFor("id:doc-copied");
    expect(app.clipboard()).toBe(body);
    // zoom in and out
    await app.press("id:doc-zoom-in");
    await app.waitUntil(() => app.shows("text:113%"));
    await app.press("id:doc-zoom-out");
    await app.press("id:doc-zoom-out");
    await app.waitUntil(() => app.shows("text:88%"));
    // maximize and restore
    await app.press("id:doc-expand");
    await app.waitFor("id:doc-dialog >> label:Restore reader");
    await app.keyboard.press("Shift+Escape");
    await app.waitFor("label:Maximize reader");
    await app.press("id:doc-close");
    await app.waitUntil(() => !app.shows("id:doc-reader"));
    // the card reopens it, and Escape closes it again without leaving the page
    await app.press("id:doc-attachment");
    await app.waitFor("id:doc-reader");
    await app.keyboard.press("Escape");
    await app.waitUntil(() => !app.shows("id:doc-reader"));
    expect(app.shows("id:composer")).toBe(true);
  });

  // Inherited from images.test.tsx: "the Reports page lists every report, shows the newest and switches between them"
  test("the Reports page lists every report by day with title and task, shows the newest beside it and switches between them", async () => {
    const old = { id: "r0", ts: new Date(Date.now() - 8 * 86_400_000).toISOString(), from: "lead@mac", kind: "notice", ref: "T-0005", text: "旧报告", attachments: ["/media/1762000000000-stale.md"] };
    const first = { id: "r1", ts: ts(6), from: "lead@mac", kind: "notice", ref: "T-0007", text: "第一份", attachments: ["/media/1762650000000-alpha.md"] };
    const second = { id: "r2", ts: ts(8), from: "lead@mac", kind: "notice", ref: "T-0005", text: "第二份", attachments: ["/media/1762650000001-beta.md"] };
    const weeklyTs = new Date(Date.now() - 2 * 86_400_000).toISOString();
    const app = await open("./App.tsx", {
      ...desk,
      network: {
        ...hub([], [old, first, second]),
        [`GET ${URL}/media/*`]: (req: { url: string }) => ({ body: req.url.includes("alpha") ? "# Alpha body\n\nAlpha detail." : req.url.includes("stale") ? "# Stale body\n\nStale detail." : "# Beta body\n\nBeta detail." }),
        [`GET ${URL}/api/files/list?*`]: { body: { files: [{ path: "reports/2026-weekly.md", title: "Weekly summary", size: 60, updated: weeklyTs, used: ["T-0005"] }] } },
        [`GET ${URL}/api/files/read?*`]: { body: { path: "reports/2026-weekly.md", content: "# Weekly summary\n\nAll green this week.", size: 60, updated: weeklyTs } },
      },
    });
    await app.waitFor("id:open-reports");
    await app.press("id:open-reports");
    await app.waitFor("id:reports");
    expect(app.shows("id:page-title")).toBe(true);
    // the newest opens by itself, inline: no dialog, no close button
    await app.waitUntil(() => app.shows("text:Beta detail."));
    expect(app.shows("id:doc-dialog")).toBe(false);
    expect(app.shows("id:doc-close")).toBe(false);
    // every report is listed (attachments + reports/, older than 7 days too), by title and task
    expect(app.count("id:doc-list-item")).toBe(4);
    expect(app.shows("id:doc-list >> text:截图检查 gallery")).toBe(true); // not opened yet: by its task
    expect(app.shows("text:/alpha/")).toBe(false);
    expect(app.shows("id:doc-list >> text:修复登录页")).toBe(true);
    expect(app.shows("id:doc-list >> text:Weekly summary")).toBe(true);
    // switching by list, older/newer, and reading a file from reports/
    await app.press("id:doc-list-item >> nth=1");
    await app.waitUntil(() => app.shows("text:Alpha detail."));
    expect(app.shows("label:Alpha body")).toBe(true); // by its own heading once it was read
    await app.press("id:doc-older");
    await app.waitUntil(() => app.shows("text:All green this week."));
    await app.press("id:doc-older");
    await app.waitUntil(() => app.shows("text:Stale detail."));
    await app.press("id:doc-newer");
    await app.waitUntil(() => app.shows("text:All green this week."));
    // the list folds away for a wider text, and the title switches reports meanwhile
    await app.press("id:doc-list-toggle");
    await app.waitUntil(() => !app.shows("id:doc-list"));
    await app.waitFor("id:doc-switch");
    await app.press("id:doc-list-toggle");
    await app.waitFor("id:doc-list");
  });

  // Inherited from images.test.tsx: "the Reports page says so when there are none"
  test("the Reports page says so when there are none", async () => {
    for (const list of [{ body: { files: [] } }, { status: 404, body: { error: "not found" } }]) { // an older server has no such list
      const app = await open("./App.tsx", { ...desk, network: { ...hub([]), [`GET ${URL}/api/files/list?*`]: list } });
      await app.waitFor("id:open-reports");
      await app.press("id:open-reports");
      await app.waitFor("id:reports-empty");
    }
  });

  // Inherited from images.test.tsx: "a report that fails to load offers Retry, which loads it"
  test("a report that fails to load offers Try again, which loads it", async () => {
    let calls = 0;
    const report = { id: "r1", ts: ts(8), from: "lead@mac", kind: "notice", text: "报告", attachments: ["/media/1762650000000-flaky.md"] };
    const app = await open("./App.tsx", {
      ...desk,
      network: { ...hub([], [report]), [`GET ${URL}/media/*`]: () => (++calls === 1 ? { status: 500, body: "" } : { body: "# Second try\n\nLoaded cleanly." }) },
    });
    await go(app, "chat");
    await app.press("id:doc-attachment");
    await app.waitFor("id:doc-retry");
    expect(app.shows("text:Couldn’t load (500)")).toBe(true);
    await app.press("id:doc-retry");
    await app.waitUntil(() => app.shows("text:Loaded cleanly."));
    expect(calls).toBe(2);
  });

  // Inherited from images.test.tsx: "a report that arrives while the chat is open does not open by itself"
  test("a report that arrives while the chat is open does not open by itself", async () => {
    const later: unknown[] = [];
    const app = await open("./App.tsx", {
      ...desk,
      network: { ...hub([]), [`GET ${URL}/api/feed?*`]: () => ({ body: { events: later.splice(0) } }), [`GET ${URL}/media/*`]: { body: "# Fresh report" } },
    });
    await go(app, "chat");
    await app.waitFor("id:composer");
    later.push({ id: "r2", ts: new Date().toISOString(), from: "lead@mac", kind: "notice", text: "新报告", attachments: ["/media/1762650000001-fresh.md"] });
    await app.waitFor("id:doc-attachment", { timeout: 10000 });
    await app.wait(300);
    expect(app.shows("id:doc-reader")).toBe(false);
  });

  test("a saved report that was also sent is listed once, opens as it was rewritten, and stays while another arrives", async () => {
    const path = "reports/daily/2026-12-26.md", later: unknown[] = [], reads: string[] = [];
    let version = 1;
    const sent = { id: "r1", ts: ts(20), from: "noob", kind: "notice", ref: "T-0005", text: "Daily", attachments: ["/media/1762650000000-2026-12-26.md"] };
    const other = { id: "r0", ts: ts(10), from: "noob", kind: "notice", ref: "T-0007", text: "Other", attachments: ["/media/1762650000001-other.md"] };
    const app = await open("./App.tsx", {
      ...desk, clock: {},
      network: {
        ...hub([], [other, sent]), [`GET ${URL}/media/*`]: { body: "# Other\n\nOther text." }, [`GET ${URL}/api/feed?*`]: () => ({ body: { events: later.splice(0) } }),
        [`GET ${URL}/api/files/list?*`]: () => ({ body: { files: [{ path, title: `Daily ${version}`, size: 9, updated: ts(20 + version), used: ["T-0005"] }] } }),
        [`GET ${URL}/api/files/read?*`]: (r: { url: string }) => { reads.push(r.url); return { body: { path, content: `# Daily ${version}\n\nText ${version}.` } }; },
      },
    });
    const enter = async () => { await app.waitFor("id:open-reports"); await app.press("id:open-reports"); };
    await enter();
    await app.waitFor("text:Text 1.");
    expect(app.count("id:doc-list-item")).toBe(2);
    expect(app.shows("id:doc-list >> text:修复登录页")).toBe(true); // the task that sent it
    // with a newer one on top the reader stays where it is
    later.push({ id: "r9", ts: new Date(Date.now() + 1000).toISOString(), from: "noob", kind: "notice", ref: "T-0007", text: "New", attachments: ["/media/1762650000009-new.md"] });
    for (let i = 0; i < 20 && app.count("id:doc-list-item") < 3; i++) await app.clock!.runFor(15_000);
    expect(app.count("id:doc-list-item")).toBe(3);
    expect(app.shows("text:Text 1.")).toBe(true);
    // the automation ran again: same file, new text
    version = 2;
    await go(app, "chat");
    await go(app, "today");
    await enter();
    await app.waitFor("label:Daily 2");
    await app.press("label:Daily 2");
    await app.waitFor("text:Text 2.");
    expect(app.shows("text:Text 1.")).toBe(false);
    expect(reads.length).toBe(2);
  });

  test("on a phone and an Android the system's back leads from a report to the list, then to Today", async () => {
    const wideTable = "# Usage\n\n| Day | Requests | Rows read | Rows written | Storage | Errors |\n|---|---|---|---|---|---|\n| Mon | 18,204 | 1,204,553 | 9,120 | 812 MB | 3 |\n";
    const r1 = { id: "r1", ts: ts(8), from: "noob", kind: "notice", ref: "T-0005", text: "Done", attachments: ["/media/1762650000001-usage.md"] };
    for (const platform of ["ios", "android"] as const) {
      const app = await open("./App.tsx", { ...phone, platform, network: { ...hub([], [r1]), [`GET ${URL}/media/*`]: { body: wideTable } } });
      await app.waitFor("id:open-reports");
      await app.press("id:open-reports");
      await app.waitFor("id:reports-item");
      await app.press("id:reports-item");
      await app.waitFor("id:doc-heading");
      expect(app.shows("id:doc-num-table")).toBe(false); // six columns have no room for large figures
      await app.back();
      await app.waitUntil(() => !app.shows("id:doc-reader"));
      expect(app.shows("id:reports-item")).toBe(true);
      await app.back();
      await app.waitFor("id:tab-today");
    }
  });

  test("a report over a tablet's page keeps a readable width", async () => {
    const report = { id: "r1", ts: ts(8), from: "noob", kind: "notice", text: "Report", attachments: ["/media/1762650000000-usage.md"] };
    const app = await open("./App.tsx", { storage: STORAGE, width: 1180, height: 820, platform: "ios", network: { ...hub([], [report]), [`GET ${URL}/media/*`]: { body: "# Usage\n\n| Day | Requests |\n|---|---|\n| Mon | 18,204 |\n" } } });
    await go(app, "chat");
    await app.press("id:doc-attachment");
    await app.waitFor("id:doc-sheet >> id:doc-num-table");
    expect(app.layout("id:doc-num-table")!.width).toBe(728);
  });

  test("on a phone Reports lists by day and opens a reader with text size, copy and related links", async () => {
    const body = "# Flaky login test\n\nFixed it.\n\n| Runs | Before | After |\n|---|---|---|\n| CI | 45 / 50 | 50 / 50 |\n";
    const r1 = { id: "r1", ts: ts(8), from: "noob", kind: "notice", ref: "T-0005", text: "Done", attachments: ["/media/1762650000001-login.md"] };
    const r2 = { id: "r2", ts: new Date(Date.now() - 86_400_000).toISOString(), from: "noob", kind: "notice", ref: "T-0007", text: "Older", attachments: ["/media/1762650000000-older.md"] };
    const app = await open("./App.tsx", {
      ...phone,
      network: { ...hub([], [r2, r1]), [`GET ${URL}/media/*`]: (req: { url: string }) => ({ body: req.url.includes("login") ? body : "# Older report\n\nYesterday's notes." }) },
    });
    await app.waitFor("id:open-reports");
    await app.press("id:open-reports");
    await app.waitFor("id:reports-item");
    expect(app.count("id:reports-item")).toBe(2);
    expect(app.shows("id:reports-item >> text:修复登录页")).toBe(true);
    await app.press("id:reports-item >> nth=0");
    await app.waitFor("id:doc-heading");
    expect(app.shows("id:doc-num-table")).toBe(true);
    expect(app.shows("id:doc-reader >> text:/1 min read/")).toBe(true);
    // text size popover zooms text
    await app.press("id:doc-text-size");
    await app.waitFor("id:doc-size-bar");
    await app.press("id:doc-zoom-in");
    await app.waitFor("id:doc-size-bar >> text:113%");
    // share menu copies full text
    await app.press("id:doc-share");
    await app.waitFor("id:doc-copy");
    await app.press("id:doc-copy");
    await app.waitFor("id:doc-copied");
    expect(app.clipboard()).toBe(body);
    // adjacent report link switches to the older report
    await app.press("id:doc-adjacent");
    await app.waitUntil(() => app.shows("text:Yesterday's notes."));
    // back returns to the reports list
    await app.press("id:back");
    await app.waitFor("id:reports-item");
  });

  test("Reports says what each one is about without opening any", async () => {
    const card = (n: number, text: string, files: string[], ref = `D-00${40 + n}`) => ({ id: `c${n}`, ts: ts(30 - n), from: "noob", kind: "decision", ref, text, options: ["A: Yes", "B: No"], attachments: files.map((f) => `/media/17626500000${10 + n}-${f}.md`) });
    const cards = [
      card(1, "https://github.com/acme/shop/pull/1042\nMerge the fix that keeps the cart's prices after a reload, now that all checks are green?", ["pr"]),
      card(2, "Which of the two layouts should the order page get?", ["incident", "report"]),
      card(3, "Done", ["report"], "T-0005"),
    ];
    const file = (path: string, title?: string) => ({ path, title, size: 9, updated: ts(10) });
    const reads: string[] = [];
    const app = await open("./App.tsx", {
      ...phone,
      network: {
        ...hub([], cards), [`GET ${URL}/media/*`]: (r: { url: string }) => { reads.push(r.url); return { body: "# T-0044 Two layouts of the order page\n\nSide by side." }; },
        [`GET ${URL}/api/files/list?*`]: { body: { files: [
          file("reports/prices.md", "T-0102 — Prices of 3 delivery services"), file("reports/plain-notes.md"),
        ] } },
      },
    });
    await app.waitFor("id:open-reports");
    await app.press("id:open-reports");
    await app.waitFor("id:reports-item >> text:Prices of 3 delivery services");
    expect(app.count("id:reports-item")).toBe(6);
    expect(app.shows("id:reports-item >> text:Merge the fix that keeps the cart's prices after a reload, now that all checks are green?")).toBe(true);
    expect(app.count("id:reports-item >> text:Which of the two layouts should the order page get?")).toBe(2);
    expect(app.shows("id:reports-item >> text:incident")).toBe(true); // what tells the two of one card apart
    expect(app.shows("id:reports-item >> text:修复登录页")).toBe(true); // its task
    expect(app.shows("id:reports-item >> text:plain-notes")).toBe(true); // nothing else is known of it
    expect(app.shows("text:/T-0102|^pr$|github/")).toBe(false);
    expect(reads).toEqual([]);
    // read once, it is called by its own heading, over what it came with
    await app.press("id:reports-item >> text:incident");
    await app.waitFor("text:Side by side.");
    await app.press("id:back");
    await app.waitFor("id:reports-item >> text:Two layouts of the order page");
    expect(app.count("id:reports-item >> text:Which of the two layouts should the order page get?")).toBe(2);
    expect(reads.length).toBe(1);
  });

  test("a report whose file is gone says so in words, in the reader and in the list", async () => {
    const lost = { id: "r1", ts: ts(8), from: "noob", kind: "decision", ref: "D-0051", text: "Send the letter to all 1204 customers?", options: ["A: Yes", "B: No"], attachments: ["/media/1762650000000-report.md"] };
    for (const size of [phone, desk]) {
      const app = await open("./App.tsx", { ...size, network: { ...hub([], [lost]), [`GET ${URL}/media/*`]: { status: 404, body: "" } } });
      await app.waitFor("id:open-reports");
      await app.press("id:open-reports");
      if (size === phone) { await app.waitFor("id:reports-item"); await app.press("id:reports-item"); }
      await app.waitFor("The file is gone. Files sent with a message are deleted after a while.");
      expect(app.shows("id:doc-heading")).toBe(true);
      expect(app.shows("id:doc-retry")).toBe(false); // trying again brings nothing back
      const said = app.layout("id:doc-status")!;
      expect(said.x + said.width).toBeLessThanOrEqual(size.width);
      if (size === phone) await app.press("id:back");
      await app.waitFor(`id:${size === phone ? "reports-item" : "doc-list-item"} >> text:The file is gone`);
    }
  });

  test("saved reports of different days keep the day in their names", async () => {
    const weeks = ["07", "14", "21"].map((day) => ({ path: `reports/shop-${day}.md`, title: `Shop weekly review · 2026-12-${day}`, size: 9, updated: ts(10) }));
    const app = await open("./App.tsx", { ...phone, network: { ...hub([]), [`GET ${URL}/api/files/list?*`]: { body: { files: weeks } } } });
    await app.waitFor("id:open-reports");
    await app.press("id:open-reports");
    for (const w of weeks) await app.waitFor(`id:reports-item >> text:${w.title}`);
  });

  test("a list of reports that is slow but still coming is waited for; one that never answers says so and can be asked again", async () => {
    const list = JSON.stringify({ files: [{ path: "reports/weekly.md", title: "Weekly review", size: 9, updated: ts(10) }] }), third = Math.ceil(list.length / 3);
    const sent = { id: "r1", ts: ts(8), from: "noob", kind: "notice", ref: "T-0005", text: "Done", attachments: ["/media/1762650000001-login.md"] };
    for (const [size, extra] of [[phone, []], [phone, [sent]], [desk, []], [desk, [sent]]] as const) {
      let slow = false;
      const app = await open("./App.tsx", { ...size, clock: {}, network: { ...hub([], [...extra]), [`GET ${URL}/media/*`]: { body: "# Login" },
        [`GET ${URL}/api/files/list?*`]: () => (slow
          ? { headers: { "content-type": "application/json" }, body: list.slice(0, third), parts: [1, 2].map((i) => ({ body: list.slice(i * third, (i + 1) * third), delay: 30_000 })) }
          : { delay: 600_000, body: "" }) } });
      await app.waitFor("id:open-reports");
      await app.press("id:open-reports");
      await app.clock!.runFor(46_000);
      await app.waitFor("id:reports-error");
      expect(app.shows("id:reports-empty")).toBe(false);
      slow = true;
      await app.press("id:reports-error >> text:Try again");
      await app.clock!.runFor(61_000);
      await app.waitFor(`id:${size === phone ? "reports-item" : extra.length ? "doc-list-item" : "doc-reader"} >> text:Weekly review`);
      expect(app.shows("id:reports-error")).toBe(false);
    }
  });

  test("a new status or a new message leaves the open report alone: no second read of a file that cannot be read, and the text size stays open", async () => {
    const r1 = { id: "r1", ts: ts(8), from: "noob", kind: "notice", ref: "T-0005", text: "Done", attachments: ["/media/1762650000001-login.md"] };
    const saved = { path: "reports/plan.md", title: "Plan", size: 9, updated: ts(20) };
    for (const [size, code, row] of [[phone, 404, 1], [phone, 503, 0], [desk, 404, 0], [phone, 200, 1]] as const) {
      let reads = 0, seen = 0;
      const read = () => { reads++; return code === 200 ? { body: "# Login test\n\nFixed." } : { status: code, body: "" }; };
      const app = await open("./App.tsx", { ...size, clock: {}, network: { ...hub([], [r1]), [`GET ${URL}/media/*`]: read, [`GET ${URL}/api/files/read?*`]: read, [`GET ${URL}/api/files/list?*`]: { body: { files: [saved] } },
        [`GET ${URL}/api/feed?*`]: () => ({ body: { events: [{ id: `n${++seen}`, ts: new Date().toISOString(), from: "noob", kind: "notice", text: `News ${seen}` }] } }),
        [`GET ${URL}/api/status`]: () => { seen++; return { body: { ...status, recent: [{ ...status.recent[0], title: `Fix the login page, step ${seen}` }] } }; } } });
      await app.waitFor("id:open-reports");
      await app.press("id:open-reports");
      if (size === phone) { await app.waitFor("id:reports-item"); await app.press(`id:reports-item >> nth=${row}`); }
      await app.waitFor(code === 200 ? "text:Fixed." : "id:doc-status");
      if (code === 200) { await app.press("id:doc-text-size"); await app.waitFor("id:doc-size-bar"); }
      const before = [reads, seen];
      await app.clock!.runFor(250_000); // without a socket the status is read every two minutes
      expect(seen).toBeGreaterThan(before[1] + 1);
      expect(reads).toBe(before[0]);
      if (code === 200) expect(app.shows("id:doc-size-bar")).toBe(true);
    }
  });
});
