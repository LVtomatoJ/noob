import { describe, expect, open, test } from "nsh/test";
import { fileChanges, folded, lineDiff } from "./diff";
import { lang } from "./i18n";
import { editSkill, skillParts } from "./pages/skills";
import { SHIPPED_SKILLS_ZH } from "./shipped-skills";
import { type Skill, skillSummary } from "./skills";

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
    await app.type("id:skill-name", "bad--name");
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

  test("the page lists what changed lately, and a line opens the skill", async () => {
    const app = await library();
    await app.waitFor("id:recent-changes");
    await says(app, "提出改动 · v3 · studio");
    expect(app.texts().some((t) => t.includes("随 Noob 提供"))).toBe(false); // what an install brings is no news
    await app.press("id:recent-changes >> label:deliver-change · 提出改动");
    await app.waitFor("id:skill-page");
  });

  test("in Chinese a skill Noob ships says in Chinese what it is for, whatever its version; one described anew says what was written", () => {
    const [en, zh] = Object.entries(SHIPPED_SKILLS_ZH)[0], skill = (description: string) => ({ name: "x", origin: "learned", description }) as Skill;
    lang.set("zh");
    expect([en, "Use when shipping."].map((d) => skillSummary(skill(d)))).toEqual([zh, "Use when shipping."]);
    lang.set("en");
    expect(skillSummary(skill(en))).toBe(en);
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
async function ship(network: object, ...presses: string[]) {
  const app = await real(network);
  await app.press("id:nav-skills");
  for (const p of presses) { await app.waitFor(p); await app.press(p); }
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
    expect(app.accessibility("id:edit-text-scripts/go.sh")?.name).toBe("scripts/go.sh");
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
    const app = await ship(store([], () => ({ status: 500, body: { error: "storage is full" } }), { note: "快一点", files, reasons: ["runs code: scripts/go.sh", 'drops a rule: "Ask first."', "replaces the shared skill ship in web", "this exact content was in use as v4 and was taken back", "made from v1, but v2 is in use", "made from an unknown version, but v2 is in use"] }));
    await says(app, "新增或改了 Noob 会运行的程序：scripts/go.sh");
    expect(app.shows("去掉了一条规矩：「Ask first.」")).toBe(true);
    for (const t of ["在 web 里会替代同名的通用 Skill", "和用过又退回的 v4 内容一样", "是在 v1 上改的，不是在用的 v2", "没有说明是在哪一版上改的，在用的是 v2"]) expect(app.shows(t)).toBe(true);
    await app.press("id:see-change");
    await app.waitFor("id:diff");
    await app.press("id:publish");
    await says(app, "storage is full");
    expect(app.shows("id:diff")).toBe(true);
  });

  test("a change that moved on meanwhile leaves the list, one whose list cannot be read can be pressed again, and each version is read once", async () => {
    const sent: Sent[] = [], asked: string[] = [], files = [{ path: "SKILL.md", text: `${MD}Fast.\n`, size: MD.length + 6 }];
    let list: Reply | null = null;
    // cloud/src/skills.ts: publishing a version that no longer waits is a 409 without a version
    const net = store(sent, () => (sent.length === 1 ? { body: { ok: true, version: 3 } } : { status: 409, body: { error: "version 3 is superseded" } }), { note: "快一点", files }) as Record<string, any>;
    const all = net[`GET ${URL}/api/skills`], get = net[`GET ${URL}/api/skills/get*`];
    const app = await ship({ ...net, [`GET ${URL}/api/skills`]: () => list ?? all, [`GET ${URL}/api/skills/get*`]: (r: { url: string }) => { asked.push(r.url.split("&version=")[1]!); return get(r); } });
    await app.press("id:see-change");
    await app.waitFor("id:diff");
    expect(asked).toEqual(["3", "2"]);
    list = { status: 500, body: {} };
    await app.press("id:publish");
    await app.waitFor("id:skills-problem");
    expect(app.enabled("id:publish")).toBe(true);
    list = { body: { rev: 2, mode: "review", pending: 0, skills: [{ ...all.body.skills[0], pending: undefined }] } };
    await app.press("id:publish");
    await app.waitUntil(() => !app.shows("id:changes"));
    expect(sent.length).toBe(2);
  });

  test("an edit outlasts leaving the page; a cancel asks before it throws one away", async () => {
    const app = await ship(store([], () => ({ body: { id: "ship", version: 3, state: "active" } })));
    await app.press("id:skill-ship");
    await app.press("id:skill-edit-open");
    await app.type("id:skill-body", "Then rest.");
    await app.back();
    await app.press("id:skill-ship");
    await app.waitFor("id:skill-edit");
    expect(app.value("id:skill-body")).toContain("Then rest.");
    app.onDialog(() => "继续编辑");
    await app.press("id:skill-cancel");
    await app.waitUntil(() => app.dialogs().length === 1);
    expect(app.shows("id:skill-edit")).toBe(true);
    app.onDialog(() => "放弃");
    await app.press("id:skill-cancel");
    await app.waitFor("id:skill-content");
    await app.press("id:skill-edit-open");
    expect(app.value("id:skill-body")).not.toContain("Then rest.");
    await app.press("id:skill-cancel"); // nothing typed: nothing to ask
    await app.waitFor("id:skill-content");
    await app.back();
    await app.press("id:new-skill");
    await app.type("id:skill-name", "notes");
    await app.back();
    await app.press("id:new-skill");
    expect(app.value("id:skill-name")).toBe("notes");
    await app.press("id:new-skill-cancel");
    await app.waitFor("id:skill-ship");
    await app.press("id:new-skill");
    expect(app.value("id:skill-name")).toBe("");
  });

  test("what was being written stays with its server: another one with a skill of the same name does not get it", async () => {
    const net = store([], () => ({ body: { ok: true } })) as Record<string, any>, id = "deliver-change"; // the demo has one too
    const [row] = net[`GET ${URL}/api/skills`].body.skills, get = net[`GET ${URL}/api/skills/get*`];
    const app = await real({ ...net, [`GET ${URL}/api/skills`]: { body: { rev: 1, mode: "review", pending: 0, skills: [{ ...row, id, name: id }] } },
      [`GET ${URL}/api/skills/get*`]: (r: { url: string }) => ({ body: { ...get(r).body, id, name: id } }), [`POST ${URL}/api/auth/logout`]: { body: { ok: true } } });
    await app.press("id:nav-skills");
    await app.waitFor(`id:skill-${id}`);
    await app.press(`id:skill-${id}`);
    await app.press("id:skill-edit-open");
    await app.type("id:skill-body", "Then rest.");
    await app.press("id:user-menu");
    await app.press("id:settings");
    await app.press("id:settings-tab-account");
    await app.press("id:logout");
    await app.waitFor("id:try-demo");
    await app.press("id:try-demo");
    await app.waitFor("id:workbench");
    await app.press("id:nav-skills");
    await app.waitFor(`id:skill-${id}`);
    await app.press(`id:skill-${id}`);
    await app.waitFor("id:diff");
    expect(app.shows("id:skill-edit")).toBe(false);
  });

  test("a name that was only ever turned down is free, and restoring says that it closes the change that waits", async () => {
    const sent: Sent[] = [];
    const net = store(sent, () => ({ body: { ok: true, id: "tidy", version: 2, state: "active" } }), { files: [] }) as Record<string, any>;
    const [row] = net[`GET ${URL}/api/skills`].body.skills, get = net[`GET ${URL}/api/skills/get*`];
    const app = await ship({ ...net, [`GET ${URL}/api/skills`]: { body: { rev: 1, mode: "review", pending: 1, skills: [{ ...row, status: "archived" }, { ...row, id: "tidy", name: "tidy", status: "archived", version: 0, pending: undefined }] } },
      [`GET ${URL}/api/skills/get*`]: (r: { url: string }) => { const a = get(r); return { body: { ...a.body, status: "archived" } }; } }, "id:archived");
    await app.press("id:skill-ship");
    await app.waitFor("id:skill-restore");
    app.onDialog(() => "恢复");
    await app.press("id:skill-restore");
    await app.waitUntil(() => sent.length === 1);
    expect(app.dialogs()[0]!.message).toContain("等你确认的那条改动也会作废");
    await app.back();
    await app.press("id:new-skill");
    await app.type("id:skill-name", "tidy");
    await app.type("id:skill-description", "Use when tidying.");
    await app.type("id:skill-body", "Tidy.");
    await app.press("id:skill-create");
    await app.waitUntil(() => sent.length === 2);
    expect(sent[1]!.body).toMatchObject({ name: "tidy", base: 0 });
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
