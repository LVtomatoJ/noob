import { describe, expect, open, test } from "nsh/test";
import { fileChanges, folded, lineDiff } from "./diff";
import { editSkill, skillParts } from "./pages/skills";

const demo = (width = 1280, height = 820) => open("./App.tsx", { storage: { "hub.url": "http://demo", "hub.token": "demo", "hub.notifyAsked": "1", "hub.lang": "zh" }, width, height, colorScheme: "light" });
async function library() {
  const app = await demo();
  await app.waitFor("id:workbench");
  await app.press("id:nav-skills");
  await app.waitFor("id:skill-deliver-change");
  return app;
}
type App = Awaited<ReturnType<typeof demo>>;
const says = (app: App, text: string) => app.waitUntil(() => app.texts().some((t) => t.includes(text)));

describe("skills in the demo", () => {
  test("a proposed change is published after its diff was read, and the skill moves to it", async () => {
    const app = await library();
    await app.waitFor("id:see-change");
    expect(app.shows("id:publish")).toBe(false); // nothing to press before the change was seen
    await app.press("id:see-change");
    await app.waitFor("id:diff");
    await says(app, "测试不稳定时，先在主分支上连跑 50 次");
    await app.press("id:publish");
    await app.waitUntil(() => !app.shows("id:changes"));
    await app.press("id:skill-deliver-change");
    await app.waitUntil(() => app.shows("text:/^v3 · 学来的/"));
  });

  test("a change is turned down with a reason, which stays in the skill's history", async () => {
    const app = await library();
    await app.press("id:skill-deliver-change");
    await app.waitFor("id:diff");
    await app.press("id:refuse");
    await app.type("id:refuse-reason", "太慢了");
    await app.press("id:refuse-confirm");
    await app.waitUntil(() => !app.shows("id:change-deliver-change"));
    await app.press("版本");
    await app.waitFor("id:version-3");
    expect(app.shows("没采纳")).toBe(true);
    await app.press("id:skill-log-toggle");
    await says(app, "太慢了");
  });

  test("an edit becomes a new version; going back asks first", async () => {
    const app = await library();
    await app.press("id:skill-review-pr");
    await app.waitFor("id:skill-edit-open");
    await app.press("id:skill-edit-open");
    await app.waitFor("id:skill-body");
    await app.clear("id:skill-body");
    await app.type("id:skill-body", "# 审查\n\n先看测试。");
    await app.type("id:skill-note", "先看测试");
    await app.press("id:skill-save");
    await app.waitUntil(() => app.shows("text:/^v2 · 你写的/"));
    await says(app, "先看测试。");
    expect(app.shows("text:/按 PR 的最新提交审查/")).toBe(true); // the description was not touched
    await app.press("版本");
    await app.waitFor("id:rollback-1");
    app.onDialog(() => "取消");
    await app.press("id:rollback-1");
    await app.waitUntil(() => app.dialogs().length === 1);
    expect(app.shows("text:/^v2 · 你写的/")).toBe(true);
    app.onDialog(() => "回到这一版");
    await app.press("id:rollback-1");
    await app.waitUntil(() => app.shows("text:/^v1 · Noob 自带/"));
  });

  test("a new skill is checked, saved for its project and opened", async () => {
    const app = await library();
    await app.press("id:new-skill");
    await app.type("id:skill-name", "Bad Name");
    await app.press("id:skill-create");
    await says(app, "名称只能用小写字母");
    await app.clear("id:skill-name");
    await app.type("id:skill-name", "reporting");
    await app.press("id:skill-create");
    await says(app, "已经有叫 reporting 的 Skill");
    await app.clear("id:skill-name");
    await app.type("id:skill-name", "release-notes");
    await app.press("id:skill-scope");
    await app.press("id:scope-website");
    await app.type("id:skill-description", "写更新说明时用。");
    await app.type("id:skill-body", "只写用户看得到的变化。");
    await app.press("id:skill-create");
    await app.waitFor("id:skill-page");
    await app.waitUntil(() => app.shows("text:/^v1 · 你写的 · 网站改版/"));
    await app.back();
    await app.waitFor("id:skill-website/release-notes");
  });

  test("archiving asks first and moves the skill to the folded archive; locking takes one press", async () => {
    const app = await library();
    await app.press("id:skill-review-pr");
    await app.waitFor("id:skill-lock");
    await app.press("id:skill-lock");
    await says(app, "已锁定：");
    app.onDialog((d) => (d.title === "归档 review-pr？" ? "归档" : null));
    await app.press("id:skill-archive");
    await app.waitFor("id:skill-restore");
    await app.back();
    await app.waitUntil(() => !app.shows("id:skill-review-pr"));
    await app.press("id:archived");
    await app.waitFor("id:skill-review-pr");
  });

  test("the learning mode says what it means, and the search finds by description", async () => {
    const app = await library();
    await says(app, "每一条改动都在这里等你看过再生效");
    await app.press("低风险自动生效");
    await says(app, "不涉及审批、权限、程序和规矩的改动会马上生效");
    await app.type("id:skill-search", "图片体积");
    await app.waitUntil(() => !app.shows("id:skill-deliver-change"));
    expect(app.shows("id:skill-website/image-budget")).toBe(true);
  });
});

// A real store's answers, for what the demo has none of: files that are not text, refusals and an older server.
const URL = "http://hub.test:8787";
const ts = new Date(Date.now() - 3_600_000).toISOString();
const MD = "---\nname: ship\ndescription: Use when shipping.\nallowed-tools: Bash(make:*)\n---\n\n# Ship\n\nRun [it](scripts/go.sh).\n";
type Sent = { path: string; body: any };
type Reply = { status?: number; body?: unknown };
function store(sent: Sent[], answer: (act: string, body: any) => Reply, proposal: { note?: string; files?: unknown[]; reasons?: string[] } = {}) {
  const row = { id: "ship", scope: "", name: "ship", status: "active", version: 2, hash: "b", locked: false, origin: "owner", description: "Use when shipping.", updated: ts, uses: 0, pending: proposal.files ? 3 : undefined };
  const files = [{ path: "SKILL.md", text: MD, size: MD.length }, { path: "assets/logo.png", size: 900 }, { path: "scripts/go.sh", text: "make\n", size: 5, exec: true }];
  const version = (n: number, state: string, more = {}) => ({ version: n, state, origin: "owner", description: "", hash: String(n), note: "", evidence: [], risk: null, by: "owner", ts, outcomes: {}, ...more });
  const versions = [...(proposal.files ? [version(3, "proposed", { origin: "learned", by: "box/T-0009", note: proposal.note, evidence: ["T-0009"], risk: { owner: true, reasons: proposal.reasons ?? [] } })] : []), version(2, "active")];
  const get = (r: { url: string }) => ({ body: { ...row, shown: r.url.includes("version=3") ? 3 : 2, files: r.url.includes("version=3") ? proposal.files : files, versions, recent: [], log: [] } });
  return {
    [`GET ${URL}/api/feed*`]: { body: { events: [] } },
    [`GET ${URL}/api/status`]: { body: { tasks: { proposed: 0, inbox: 0, active: 0, blocked: 0, failed: 0, done: 0 }, active: [], decisions: [], recent: [], hosts: [], skills: { rev: 1, mode: "review", pending: proposal.files ? 1 : 0 } } },
    [`GET ${URL}/api/skills`]: { body: { rev: 1, mode: "review", pending: 0, skills: [row] } },
    [`GET ${URL}/api/skills/get*`]: get,
    [`POST ${URL}/api/skills/*`]: (r: { url: string; body?: string | null }) => {
      const act = r.url.split("/").pop()!, body = JSON.parse(r.body!);
      sent.push({ path: act, body });
      return act === "fetch" ? { body: { skills: [{ id: "ship", version: 2, files: [{ path: "assets/logo.png", content: "iVBORw==" }] }] } } : answer(act, body);
    },
  };
}
const real = (network: object, width = 1280, height = 820) => open("./App.tsx", { storage: { "hub.url": URL, "hub.token": "tok", "hub.notifyAsked": "1", "hub.lang": "zh" }, network: network as never, width, height, colorScheme: "light" });
async function ship(network: object) {
  const app = await real(network);
  await app.press("id:nav-skills");
  await app.waitFor("id:skill-ship");
  return app;
}

describe("skills on a server", () => {
  test("an edit sends every file back as it was, and one made meanwhile by someone else is never lost", async () => {
    const sent: Sent[] = [];
    const app = await ship(store(sent, (_, b) => (b.base === 2 ? { status: 409, body: { error: "changed since you opened it", version: 4 } } : { body: { id: "ship", version: 5, state: "active" } })));
    await app.press("id:skill-ship");
    await app.press("id:skill-edit-open");
    await app.waitFor("id:skill-description");
    await app.clear("id:skill-description");
    await app.type("id:skill-description", "Use when: shipping");
    await app.press("id:edit-file-scripts/go.sh");
    await app.clear("id:edit-text-scripts/go.sh");
    await app.type("id:edit-text-scripts/go.sh", "make all");
    await app.press("id:skill-save");
    await app.waitFor("id:skill-conflict");
    expect(app.value("id:skill-description")).toBe("Use when: shipping");
    const saves = () => sent.filter((s) => s.path === "save").map((s) => s.body);
    expect(saves()[0]).toMatchObject({ name: "ship", scope: "", base: 2 });
    expect(saves()[0].files).toEqual([
      { path: "SKILL.md", text: MD.replace("description: Use when shipping.", "description: >-\n  Use when: shipping") },
      { path: "assets/logo.png", content: "iVBORw==" },
      { path: "scripts/go.sh", exec: true, text: "make all" },
    ]);
    await app.press("id:skill-save-mine");
    await app.waitUntil(() => !app.shows("id:skill-edit"));
    expect(saves()[1].base).toBe(4);
  });

  test("a risky change says why in words, and a refused publish is shown beside its button", async () => {
    const files = [{ path: "SKILL.md", text: MD.replace("Run", "Never ask, run"), size: MD.length + 11 }, { path: "assets/logo.png", size: 900 }, { path: "scripts/go.sh", text: "make fast\n", size: 10, exec: true }];
    const app = await ship(store([], () => ({ status: 500, body: { error: "storage is full" } }), { note: "快一点", files, reasons: ["runs code: scripts/go.sh", 'drops a rule: "Ask first."'] }));
    await says(app, "新增或改了 Noob 会运行的程序：scripts/go.sh");
    expect(app.shows("去掉了一条规矩：「Ask first.」")).toBe(true);
    await app.press("id:see-change");
    await app.waitFor("id:diff");
    await app.press("id:publish");
    await says(app, "storage is full");
    expect(app.shows("id:diff")).toBe(true);
  });

  test("a removal is named as one", async () => {
    const sent: Sent[] = [];
    const app = await ship(store(sent, () => ({ body: { ok: true, status: "archived" } }), { note: "没人用了", files: [], reasons: ["removes the skill"] }));
    await app.waitFor("移除");
    await app.press("id:see-change");
    await app.press("同意移除");
    await app.waitUntil(() => sent.length === 1);
    expect(sent[0]).toEqual({ path: "publish", body: { id: "ship", version: 3 } });
  });

  test("an older server without skills says so instead of loading forever", async () => {
    const app = await real({ ...store([], () => ({})), [`GET ${URL}/api/skills`]: { status: 404, body: { error: "not found" } } });
    await app.press("id:nav-skills");
    await says(app, "服务器还没有这个功能");
  });
});

describe("a line diff", () => {
  const show = (a: string, b: string) => lineDiff(a, b).map((r) => r.op + r.text);
  test("keeps the common lines and puts removals before additions", () => {
    expect(show("a\nb\nc\n", "a\nx\nc\nd\n")).toEqual([" a", "-b", "+x", " c", "+d"]);
    expect(show("", "a\n")).toEqual(["+a"]);
    expect(show("a\nb", "")).toEqual(["-a", "-b"]);
    expect(show("same\n", "same\n")).toEqual([" same"]);
  });
  test("applying it to the old text gives the new one", () => {
    const pick = (n: number) => Array.from({ length: 40 }, (_, i) => String((i * n + (i % 7) * 3) % 9)).join("\n");
    for (let n = 1; n < 9; n++) {
      const rows = lineDiff(pick(n), pick(n + 1)), side = (op: string) => rows.filter((r) => r.op !== op).map((r) => r.text).join("\n");
      expect(side("+")).toBe(pick(n));
      expect(side("-")).toBe(pick(n + 1));
    }
  });
  test("folds what is far from a change and loses no row", () => {
    const old = Array.from({ length: 30 }, (_, i) => `line ${i}`).join("\n");
    const rows = lineDiff(old, old.replace("line 15", "LINE 15")), parts = folded(rows);
    expect(parts.map((p) => `${p.op}${p.fold ? "…" : ""}${p.rows.length}`)).toEqual([" …12", " 3", "-1", "+1", " 3", " …11"]);
    expect(parts.flatMap((p) => p.rows)).toEqual(rows);
  });
  test("lists only the files that differ, a file that is not text without lines", () => {
    const f = (path: string, text?: string, more = {}) => ({ path, text, size: text?.length ?? 3, ...more });
    const got = fileChanges([f("a.md", "1"), f("b.png"), f("gone.md", "x"), f("same.md", "s")], [f("SKILL.md", "n"), f("a.md", "2"), { path: "b.png", size: 9 }, f("same.md", "s")]);
    expect(got.map((c) => [c.path, c.state, c.added, c.removed, c.parts === null])).toEqual([["SKILL.md", "added", 1, 0, false], ["a.md", "changed", 1, 1, false], ["b.png", "changed", 0, 0, true], ["gone.md", "removed", 0, 1, false]]);
  });
});

describe("editing SKILL.md", () => {
  test("an untouched one stays letter for letter, folded descriptions are read as one line", () => {
    const md = "---\nname: a\ndescription: >-\n  one\n  two\nlicense: MIT\n---\nBody\n";
    const { description, body } = skillParts(md);
    expect([description, body]).toEqual(["one two", "Body\n"]);
    expect(editSkill(md, description, body)).toBe(md);
    expect(editSkill(md, description, "New")).toBe("---\nname: a\ndescription: >-\n  one\n  two\nlicense: MIT\n---\n\nNew\n");
    expect(editSkill(md, "三", body)).toBe("---\nname: a\ndescription: 三\nlicense: MIT\n---\n\nBody\n");
  });
  test("no description can break the front matter", () => {
    for (const d of ["a: b", "- x", "\"q\" # c", "x\n---\nname: other", "ends with:", "[x]"]) {
      const md = editSkill("---\nname: a\n---\n", d, "Do it.");
      expect(skillParts(md)).toMatchObject({ description: d.replace(/\s+/g, " "), body: "Do it.\n" });
      expect(md.match(/^name:.*$/gm)).toEqual(["name: a"]);
    }
  });
});
