import { describe, expect, open, test } from "nsh/test";

type App = Awaited<ReturnType<typeof open>>;
type Look = { width?: number; height?: number; colorScheme?: "light" | "dark"; name?: string };
const demo = (look: Look = {}) => open("./App.tsx", { storage: { "hub.url": "http://demo", "hub.token": "demo", "hub.notifyAsked": "1", "hub.lang": "zh" }, width: look.width ?? 1280, height: look.height ?? 820, colorScheme: look.colorScheme ?? "light" });
const enter = async (app: App) => {
  await app.waitFor("id:workbench");
  if (!app.shows("id:nav-knowledge")) await app.press("菜单");
  await app.press("id:nav-knowledge");
  await app.waitFor("id:knowledge-search");
  await app.waitUntil(() => !app.shows("id:drawer")); // a phone's drawer slides away over the page
};

// ---------------------------------------------------------------- a server whose files change under the page
const URL = "http://hub.test:8787";
type Stored = { content: string; version: number };
function server(files: Record<string, Stored>, opts: { denied?: string; old?: boolean; noWrite?: boolean; listed?: string[]; events?: object[] } = {}) {
  const writes: { path: string; content: string; version: number }[] = [];
  const query = (url: string, k: string) => decodeURIComponent(new RegExp(`[?&]${k}=([^&]*)`).exec(url)?.[1] ?? "");
  const updated = new Date(Date.now() - 3600_000).toISOString();
  return {
    writes,
    network: {
      [`GET ${URL}/api/feed`]: { body: { events: opts.events ?? [] } },
      [`GET ${URL}/api/feed?*`]: { body: { events: [] } },
      [`GET ${URL}/api/status`]: { body: { tasks: { proposed: 0, inbox: 0, active: 0, blocked: 0, failed: 0, done: 0 }, active: [], decisions: [], recent: [], hosts: [] } },
      [`GET ${URL}/api/files/list?*`]: (r: { url: string }) => {
        const prefix = query(r.url, "prefix");
        if (prefix === opts.denied) return { status: 403, body: { error: "prefix not readable" } };
        return { body: { files: [...Object.keys(files), ...(opts.listed ?? [])].filter((p) => p.startsWith(prefix)).map((path) => ({ path, size: 1, updated, version: files[path]?.version ?? 1 })) } };
      },
      [`GET ${URL}/api/files/read?*`]: (r: { url: string }) => {
        const path = query(r.url, "path"), f = files[path];
        return f ? { body: { path, content: f.content, version: f.version, updated } } : { status: 404, body: { error: "not found" } };
      },
      // a server from before the search and editing refuses both this way
      [`GET ${URL}/api/files/search?*`]: opts.old ? { status: 403, body: { error: "forbidden" } } : { body: { files: [] } },
      [`POST ${URL}/api/files/write`]: (r: { body?: string | null }) => {
        const b = JSON.parse(r.body!) as { path: string; content: string; version: number }, live = files[b.path]?.version ?? 0;
        writes.push(b);
        if (opts.old) return { status: 403, body: { error: "forbidden" } };
        if (opts.noWrite) return { status: 500, body: { error: "disk full" } };
        if (b.version !== live) return { status: 409, body: { error: "the file changed meanwhile", version: live } };
        files[b.path] = { content: b.content, version: live + 1 };
        return { body: { path: b.path, version: live + 1, updated: new Date().toISOString() } };
      },
    },
  };
}
const at = async (s: ReturnType<typeof server>, look: Look = {}) => {
  const app = await open("./App.tsx", { storage: { "hub.url": URL, "hub.token": "tok", "hub.notifyAsked": "1", "hub.lang": "zh" }, network: s.network, width: look.width ?? 1280, height: look.height ?? 820, colorScheme: look.colorScheme ?? "light" });
  await enter(app);
  return app;
};

describe("the list and the search", () => {
  for (const look of [{ name: "wide" }, { name: "phone", width: 390, height: 844 }, { name: "narrow", width: 340, height: 700 }, { name: "dark", colorScheme: "dark" }] as Look[])
    test(`${look.name}: groups, a search on Return, a result opened, and one press back to the groups`, async () => {
      const app = await demo(look);
      await enter(app);
      await app.waitFor("id:file-knowledge/website.md");
      expect(app.shows("text:/只有你能改/")).toBe(true);
      expect(app.shows("id:file-memory/archive/lessons-2025.md")).toBe(false);
      await app.press("id:older-experience");
      expect(app.shows("id:file-memory/archive/lessons-2025.md")).toBe(true);
      await app.type("id:knowledge-search", "登录 cookie");
      expect(app.shows("id:group-owner")).toBe(true); // nothing is asked while typing
      await app.submit("id:knowledge-search");
      await app.waitFor("id:found-memory/lessons.md");
      expect(app.shows("id:group-owner")).toBe(false);
      await app.press("id:found-memory/lessons.md");
      await app.waitFor("id:doc-text");
      await app.back();
      await app.press("id:knowledge-search-clear");
      await app.waitFor("id:group-owner");
      expect(app.value("id:knowledge-search")).toBe("");
    });

  test("what an older server does not know is said, and the rest stays", async () => {
    const app = await at(server({ "memory/owner.md": { content: "x", version: 1 } }, { denied: "knowledge/", old: true }));
    await app.waitFor("id:knowledge-error");
    expect(app.shows("id:file-memory/owner.md")).toBe(true);
    expect(app.shows("id:group-knowledge")).toBe(false); // unread is not empty
    await app.type("id:knowledge-search", "x");
    await app.submit("id:knowledge-search");
    await app.waitFor("id:search-error");
    expect(app.shows("text:/服务器还没有这个功能/")).toBe(true);
    expect(app.shows("id:file-memory/owner.md")).toBe(true);
    await app.press("id:file-memory/owner.md");
    await app.press("id:doc-edit");
    await app.type("id:doc-editor", "y");
    await app.press("id:doc-save");
    await app.waitFor("text:/没有保存：服务器还没有这个功能/");
    expect(app.value("id:doc-editor")).toBe("xy");
  });
});

describe("a document", () => {
  test("an edit is saved, shown, and can be followed by another", async () => {
    const app = await demo();
    await enter(app);
    await app.press("id:file-policies/gates.md");
    await app.waitFor("id:doc-text");
    await app.press("id:doc-edit");
    await app.type("id:doc-editor", "\n删除分支也要先问我。\n");
    await app.press("id:doc-save");
    await app.waitFor("text:/删除分支也要先问我/");
    expect(app.shows("id:doc-editor")).toBe(false);
    await app.press("id:doc-edit");
    await app.type("id:doc-editor", "\n改价格也是。\n");
    await app.press("id:doc-save");
    await app.waitFor("text:/改价格也是/");
    expect(app.shows("id:doc-editor")).toBe(false);
  });

  test("front matter is hidden when read and kept when saved", async () => {
    const s = server({ "memory/taste.md": { content: "---\nkind: taste\n---\n# 口味\n\n少即是多。\n", version: 4 } });
    const app = await at(s);
    await app.press("id:file-memory/taste.md");
    await app.waitFor("text:/少即是多/");
    expect(app.shows("text:/kind: taste/")).toBe(false);
    await app.press("id:doc-edit");
    await app.type("id:doc-editor", "不要动画。\n");
    await app.press("id:doc-save");
    await app.waitUntil(() => s.writes.length === 1);
    expect(s.writes[0]).toEqual({ path: "memory/taste.md", content: "---\nkind: taste\n---\n# 口味\n\n少即是多。\n不要动画。\n", version: 4 });
  });

  for (const look of [{ name: "wide" }, { name: "phone", width: 390, height: 844 }, { name: "narrow", width: 340, height: 700 }] as Look[])
    test(`${look.name}: changed meanwhile, nothing typed is lost and the next save knows what it replaces`, async () => {
      const path = `memory/principles-${look.name}.md`;
      const files = { [path]: { content: "# 原则\n\n- 先说结论。\n- 小步提交。\n", version: 1 } };
      const s = server(files);
      const app = await at(s, look);
      await app.press(`id:file-${path}`);
      await app.waitFor("id:doc-text");
      await app.press("id:doc-edit");
      await app.type("id:doc-editor", "- 周五不发版。\n");
      files[path] = { content: "# 原则\n\n- 先说结论。\n- 小步提交，一次一件事。\n- 数字带单位。\n", version: 2 };
      await app.press("id:doc-save");
      await app.waitFor("id:doc-changed");
      const mine = "# 原则\n\n- 先说结论。\n- 小步提交。\n- 周五不发版。\n";
      expect(app.value("id:doc-editor")).toBe(mine);
      expect(files[path].version).toBe(2);
      await app.press("id:doc-reload");
      await app.waitFor("id:doc-diff");
      expect(app.shows("text:/数字带单位/")).toBe(true);
      expect(app.value("id:doc-editor")).toBe(mine);
      await app.back(); // the notice stays with the text
      await app.press(`id:unsaved-${path}`);
      await app.waitFor("id:doc-diff");
      await app.type("id:doc-editor", "- 数字带单位。\n");
      await app.press("id:doc-save");
      await app.waitUntil(() => !app.shows("id:doc-editor"));
      expect(s.writes.map((w) => w.version)).toEqual([1, 2]);
      expect(files[path].content).toBe(`${mine}- 数字带单位。\n`);
    });

  test("a save that fails says why and keeps the text", async () => {
    const s = server({ "memory/disk.md": { content: "旧\n", version: 1 } }, { noWrite: true });
    const app = await at(s);
    await app.press("id:file-memory/disk.md");
    await app.waitFor("id:doc-text");
    await app.press("id:doc-edit");
    await app.type("id:doc-editor", "新\n");
    await app.press("id:doc-save");
    await app.waitFor("text:/没有保存：disk full/");
    expect(app.value("id:doc-editor")).toBe("旧\n新\n");
  });

  test("a save whose answer was lost is recognised, not reported as someone else's change", async () => {
    const files = { "memory/focus.md": { content: "旧\n", version: 1 } };
    const app = await at(server(files));
    await app.press("id:file-memory/focus.md");
    await app.waitFor("id:doc-text");
    await app.press("id:doc-edit");
    await app.type("id:doc-editor", "新\n");
    files["memory/focus.md"] = { content: "旧\n新\n", version: 2 };
    await app.press("id:doc-save");
    await app.waitFor("id:doc-reload");
    await app.press("id:doc-reload");
    await app.waitUntil(() => !app.shows("id:doc-editor"));
    expect(app.shows("id:doc-text")).toBe(true);
  });

  test("leaving keeps the text, the list says so, and giving it up is asked first", async () => {
    const app = await demo();
    await enter(app);
    await app.press("id:file-memory/preferences.md");
    await app.waitFor("id:doc-text");
    await app.press("id:doc-edit");
    await app.type("id:doc-editor", "- 中文回复。\n");
    await app.back();
    await app.waitFor("id:unsaved-memory/preferences.md");
    await app.press("id:unsaved-memory/preferences.md");
    await app.waitFor("id:doc-editor");
    expect(app.value("id:doc-editor")).toContain("- 中文回复。");
    app.onDialog((d) => (d.title === "放弃你写的内容？" ? "继续编辑" : null));
    await app.press("id:doc-cancel");
    await app.waitUntil(() => app.dialogs().length === 1);
    expect(app.value("id:doc-editor")).toContain("- 中文回复。");
    app.onDialog((d) => (d.title === "放弃你写的内容？" ? "放弃" : null));
    await app.press("id:doc-cancel");
    await app.waitFor("id:doc-text");
    expect(app.shows("text:/中文回复/")).toBe(false);
    await app.back();
    expect(app.shows("id:unsaved")).toBe(false);
  });

  for (const look of [{ name: "wide" }, { name: "phone", width: 390, height: 844 }] as Look[])
    test(`${look.name}: a project without a file yet opens ready to write, and is created on save`, async () => {
      const path = `knowledge/app-${look.name}.md`;
      const s = server({}, { listed: [path] });
      const app = await at(s, look);
      await app.press(`id:file-${path}`);
      await app.waitFor("id:doc-editor");
      await app.type("id:doc-editor", "- 用 Bun 构建。");
      await app.press("id:doc-save");
      await app.waitFor("id:doc-text");
      expect(s.writes).toEqual([{ path, content: "- 用 Bun 构建。", version: 0 }]);
    });

  for (const look of [{ name: "wide" }, { name: "phone", width: 390, height: 844 }] as Look[])
    test(`${look.name}: a precedent reads as its question and the option chosen`, async () => {
      const app = await at(server({ "decisions/closed/D-0101.md": { version: 2, content: "---\nid: D-0101\ntask: T-0200\nquestion: 网站的统计脚本换成自托管的吗？\nrecommendation: A\noptions: A: 换成自托管，旧数据保留一年 | B: 保持现状\nanswered_by: owner(app)\nanswered: 2026-12-20T08:02:00Z\nanswer: a\n---\n## Context\n现在的脚本让首屏慢 0.4 秒。\n\n## Options\n- A: 换成自托管，旧数据保留一年\n- B: 保持现状\n\n## Answer (owner(app))\na\n" } }), look);
      await app.press("id:file-decisions/closed/D-0101.md");
      await app.waitFor("网站的统计脚本换成自托管的吗？");
      expect(app.shows("text:/你决定的/")).toBe(true);
      expect(app.shows("text:/首屏慢/")).toBe(true);
      expect(app.shows("text:/## Answer|Answer \\(owner/")).toBe(false);
      expect(app.shows("id:doc-edit")).toBe(false);
    });

  const card = (meta: string, answer: string) => `---\nid: D-0102\nquestion: 日报几点发？\noptions: A: 早上 | B: 晚上\nanswered: 2026-12-21T08:02:00Z\n${meta}\n---\n## Context\n每天都有人看。\n\n## Options\n- A: 早上\n- B: 晚上\n\n${answer}\n`;
  for (const [name, content, shown, hidden] of [
    ["corrected later", card("answered_by: owner(app)\nanswer: 每周五发一次\namended: yes", "## Answer (judge)\nA\nReason: 一直是早上\n\n## Owner correction (owner(app))\n每周五发一次"), ["你决定的", "当时的答复", "一直是早上", "后来改成"], []],
    ["answered in several lines", card("answered_by: owner(app)\nanswer: 都不要。 每周五发一次。", "## Answer (owner(app))\n都不要。\n每周五发一次。"), ["每周五发一次"], ["当时的答复"]],
    ["set aside", card("answered_by: owner(app)\nanswer: 忽略\nignored: yes", "## Answer (owner(app))\n忽略: the owner skipped this card without choosing."), ["你跳过了这张卡"], ["你决定的", "the owner skipped"]],
    ["decided by Noob", card("answered_by: judge\nanswer: A", "## Answer (judge)\nA\nReason: 和上次一样 (cite: D-0090)"), ["A: 早上", "和上次一样", "按你以前的答复定的"], ["当时的答复"]],
    ["sent back by the judge", card("answered_by: judge\nanswer: SENT BACK by judge: 先自己量一下", "## Answer (judge)\nSENT BACK by judge: 先自己量一下"), ["先自己量一下", "直接退回了"], ["SENT BACK", "按你以前的答复定的", "当时的答复"]],
  ] as [string, string, string[], string[]][])
    test(`a precedent ${name}`, async () => {
      const app = await at(server({ "decisions/closed/D-0102.md": { version: 3, content } }));
      await app.press("id:file-decisions/closed/D-0102.md");
      await app.waitFor("日报几点发？");
      for (const x of shown) expect(app.shows(`text:/${x}/`)).toBe(true);
      for (const x of hidden) expect(app.shows(`text:/${x}/`)).toBe(false);
    });

  test("precedents are listed by what they asked, when the app knows it", async () => {
    const event = (ref: string, text: string) => ({ id: ref, ts: "2026-12-20T08:00:00Z", from: "noob@mac", kind: "decision", ref, text, options: ["A: 合并", "B: 等等"] });
    const app = await at(server({ "decisions/closed/D-0103.md": { version: 1, content: "x" }, "decisions/closed/D-0104.md": { version: 1, content: "x" }, "decisions/closed/D-0105.md": { version: 1, content: "x" }, "agents/dev/memory.md": { version: 1, content: "x" } }, {
      events: [event("D-0103", "https://github.com/acme/app/pull/7 需要你点合并\n合并 [#7](https://github.com/acme/app/pull/7) 吗？\n\n改动很小。"), event("D-0104", "要不要升级 `bun`？")],
    }), { height: 1500 });
    await app.waitFor("合并 #7 吗？");
    expect(app.shows("要不要升级 bun？")).toBe(true);
    expect(app.shows("D-0105")).toBe(true);
    expect(app.shows("dev/memory")).toBe(false);
    await app.press("id:older-roles");
    expect(app.shows("dev/memory")).toBe(true);
  });

  test("a rule that is gone says so instead of opening an empty editor", async () => {
    const app = await at(server({}, { listed: ["policies/old.md"] }));
    await app.press("id:file-policies/old.md");
    await app.waitFor("这个文件已经不在了。");
    expect(app.shows("id:doc-editor")).toBe(false);
  });
});
