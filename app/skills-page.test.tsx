import { describe, expect, open, test } from "nsh/test";
import { fileChanges, folded, lineDiff } from "./diff";
import { lang } from "./i18n";
import { editSkill, riskWords, skillParts } from "./pages/skills";
import { SHIPPED_SKILLS_ZH } from "./shipped-skills";
import { type Skill, skillSummary } from "./skills";
import { go } from "./testing";

const DEMO_STORAGE = { "hub.url": "http://demo", "hub.token": "demo", "hub.notifyAsked": "1", "hub.lang": "zh" };
const demo = (width = 1280, height = 820) => open("./App.tsx", { storage: DEMO_STORAGE, width, height, platform: "macos", colorScheme: "light" });
const demoPhone = () => open("./App.tsx", { storage: DEMO_STORAGE, width: 390, height: 844, platform: "ios", colorScheme: "light" });

async function library() {
  const app = await demo();
  await app.waitFor("id:today-list");
  await app.press("id:nav-skills");
  await app.waitFor("id:skill-deliver-change");
  return app;
}
type App = Awaited<ReturnType<typeof demo>>;
const says = (app: App, text: string) => app.waitUntil(() => app.texts().some((t) => t.includes(text)));

describe("skills in the demo", () => {
  test("a waiting change stands on top of the list with its headline and opens the change route", async () => {
    const app = await library();
    await app.waitFor("id:changes");
    await says(app, "先确认主分支本来是好的");
    await app.press("id:change-deliver-change");
    await app.waitFor("id:page-change");
  });

  test("an edit becomes a new version; going back shows what would change and asks first", async () => {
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
    await app.press("id:skill-versions-open");
    await app.waitFor("id:skill-versions-rail");
    await app.press("id:version-1");
    await app.waitFor("id:rollback-diff");
    await says(app, "和 v2 比，会有这些变化");
    await says(app, "先看测试。"); // shows what going back to v1 removes before confirming
    await app.waitFor("id:rollback-1");
    app.onDialog(() => "取消");
    await app.press("id:rollback-1");
    await app.waitUntil(() => app.dialogs().length === 1);
    expect(app.shows("text:/v2 在用/")).toBe(true);
    app.onDialog(() => "回到这一版");
    await app.press("id:rollback-1");
    await app.waitUntil(() => app.shows("text:/v1 在用/"));
    await app.press("id:back");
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
    await app.waitUntil(() => !app.shows("id:skill-review-pr"));
    await app.press("id:archived");
    await app.waitFor("id:skill-review-pr");
  });

  test("the page lists what changed lately, and a line opens the skill", async () => {
    const app = await library();
    await app.waitFor("id:recent-changes");
    await app.press("id:recent-changes-toggle");
    await says(app, "提出改动 v3");
    expect(app.texts().some((t) => t.includes("随 Noob 提供"))).toBe(false); // what an install brings is no news
    await app.press("id:skill-review-pr");
    await app.waitUntil(() => app.shows("text:/按 PR 的最新提交审查/"));
    await app.press("id:recent-changes >> label:deliver-change · 提出改动");
    await app.waitUntil(() => app.shows("text:/把一个代码改动从需求做到可以合并的 PR/"));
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

  test("versions rail compares v2 and v1 side by side and Edit it opens the editor", async () => {
    const app = await library();
    await app.waitFor("id:skill-scores");
    await app.press("id:skill-compare-versions");
    await app.waitFor("id:skill-versions-rail");
    await says(app, "写明检查的输出");
    await app.waitFor("id:diff");
    await app.press("id:versions-edit");
    await app.waitFor("id:skill-edit");
  });

  test("on a phone: skills list, learning mode menu, skill tabs, version diff and sheet editor work", async () => {
    const app = await demoPhone();
    await go(app, "skills");
    await app.waitFor("id:skills-page");
    await says(app, "1 条改动等你");
    await says(app, "先确认主分支本来是好的");
    await app.press("id:learning-mode");
    await app.press("id:mode-auto");
    await says(app, "低风险自动生效");
    await app.press("id:skill-deliver-change");
    await app.waitFor("id:skill-page");
    await app.waitFor("id:skill-scores");
    await app.waitFor("id:see-change");
    await app.press("id:file-references/evidence.md");
    await says(app, "审查的人需要看到什么");
    await app.press("最近使用");
    await app.waitFor("id:use-T-0116");
    await app.press("版本");
    await app.waitFor("id:version-2");
    await app.press("id:compare-2");
    await app.waitFor("id:diff");
    await app.press("id:skill-menu");
    await app.press("id:skill-edit-open");
    await app.waitFor("id:skill-edit");
  });
});

// A real store's answers, for what the demo has none of: files that are not text, refusals, unused folding and an older server.
const URL = "http://hub.test:8787";
const ts = new Date(Date.now() - 3_600_000).toISOString();
const oldTs = new Date(Date.now() - 30 * 86_400_000).toISOString();
const MD = "---\nname: ship\ndescription: Use when shipping.\nallowed-tools: Bash(make:*)\n---\n\n# Ship\n\nRun [it](scripts/go.sh).\n";
type Sent = { path: string; body: any };
type Reply = { status?: number; body?: unknown };
function store(
  sent: Sent[],
  answer: (act: string, body: any) => Reply,
  opts: { note?: string; headline?: string; files?: unknown[]; reasons?: string[]; extraVersions?: Record<string, unknown>[]; log?: Record<string, unknown>[] } = {},
) {
  const row = { id: "ship", scope: "", name: "ship", status: "active", version: 2, hash: "b", locked: false, origin: "owner", description: "Use when shipping.", updated: ts, uses: 0, pending: opts.files ? 3 : undefined };
  const files = [{ path: "SKILL.md", text: MD, size: MD.length }, { path: "assets/logo.png", size: 900 }, { path: "scripts/go.sh", text: "make\n", size: 5, exec: true }];
  const version = (n: number, state: string, more = {}) => ({ version: n, state, origin: "owner", description: "", hash: String(n), note: "", evidence: [], risk: null, by: "owner", ts, outcomes: {}, ...more });
  const versions = [
    ...(opts.files ? [version(3, "proposed", { origin: "learned", by: "box/T-0009", headline: opts.headline, note: opts.note ?? "", hash: opts.files.length ? "3" : "", evidence: ["T-0009"], risk: { owner: true, reasons: opts.reasons ?? [] } })] : []),
    ...(opts.extraVersions ?? []),
    version(2, "active"),
  ];
  const get = (r: { url: string }) => ({ body: { ...row, shown: r.url.includes("version=3") ? 3 : 2, files: r.url.includes("version=3") ? opts.files : files, versions, recent: [], log: opts.log ?? [] } });
  return {
    [`GET ${URL}/api/feed*`]: { body: { events: [] } },
    [`GET ${URL}/api/status`]: { body: { tasks: { proposed: 0, inbox: 0, active: 0, blocked: 0, failed: 0, done: 0 }, active: [], decisions: [], recent: [], hosts: [], skills: { rev: 1, mode: "review", pending: opts.files ? 1 : 0 } } },
    [`GET ${URL}/api/skills`]: { body: { rev: 1, mode: "review", pending: opts.files ? 1 : 0, skills: [row] } },
    [`GET ${URL}/api/skills/get*`]: get,
    [`GET ${URL}/api/skills/log`]: { body: { log: opts.log ?? [] } },
    [`POST ${URL}/api/skills/*`]: (r: { url: string; body?: string | null }) => {
      const act = r.url.split("/").pop()!, body = JSON.parse(r.body!);
      sent.push({ path: act, body });
      return act === "fetch" ? { body: { skills: [{ id: "ship", version: 2, files: [{ path: "assets/logo.png", content: "iVBORw==" }] }] } } : answer(act, body);
    },
  };
}
const real = (network: object, width = 1280, height = 820) => open("./App.tsx", { storage: { "hub.url": URL, "hub.token": "tok", "hub.notifyAsked": "1", "hub.lang": "zh" }, network: network as never, width, height, platform: "macos", colorScheme: "light" });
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
    await app.waitFor("id:skill-edit-open");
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

  test("a turned-down version and its reason stay in the skill's versions and history", async () => {
    const app = await ship(store([], () => ({ body: { ok: true } }), {
      extraVersions: [{ version: 3, state: "rejected", origin: "learned", description: "Use when shipping.", hash: "3", note: "太慢了", evidence: ["T-0009"], risk: null, by: "box/T-0009", ts, outcomes: {} }],
      log: [{ ts, skill: "ship", version: 3, action: "rejected", by: "owner", note: "太慢了" }],
    }));
    await app.waitFor("id:skill-versions-open");
    await app.press("id:skill-versions-open");
    await app.waitFor("id:version-3");
    expect(app.shows("没采纳")).toBe(true);
    await app.press("id:skill-log-toggle");
    await says(app, "太慢了");
  });

  test("risk reasons translate into plain words, and a refused action is shown on the skill page", async () => {
    lang.set("zh");
    expect(riskWords("runs code: scripts/go.sh")).toBe("新增或改了 Noob 会运行的程序：scripts/go.sh");
    expect(riskWords('drops a rule: "Ask first."')).toBe("去掉了一条规矩：「Ask first.」");
    expect(riskWords("replaces the shared skill ship in web")).toBe("在 web 里会替代同名的通用 Skill");
    expect(riskWords("this exact content was in use as v4 and was taken back")).toBe("和用过又退回的 v4 内容一样");
    expect(riskWords("made from v1, but v2 is in use")).toBe("是在 v1 上改的，不是在用的 v2");
    expect(riskWords("made from an unknown version, but v2 is in use")).toBe("没有说明是在哪一版上改的，在用的是 v2");

    const app = await ship(store([], () => ({ status: 500, body: { error: "storage is full" } })));
    await app.waitFor("id:skill-lock");
    await app.press("id:skill-lock");
    await says(app, "storage is full");
  });

  test("each version is read once, a list failure can be retried, and a change that moved on leaves the list", async () => {
    const sent: Sent[] = [], asked: string[] = [], files = [{ path: "SKILL.md", text: `${MD}Fast.\n`, size: MD.length + 6 }];
    const v1Files = [{ path: "SKILL.md", text: "---\nname: ship\ndescription: Ship.\n---\n\n# Ship\n", size: 46 }];
    let list: Reply | null = null;
    const net = store(sent, () => ({ body: { ok: true } }), {
      note: "快一点", files,
      extraVersions: [{ version: 1, state: "superseded", origin: "builtin", description: "Ship.", hash: "1", note: "shipped with Noob", evidence: [], risk: null, by: "studio", ts: oldTs, outcomes: {} }],
    }) as Record<string, any>;
    const all = net[`GET ${URL}/api/skills`], get = net[`GET ${URL}/api/skills/get*`];
    const app = await ship({
      ...net,
      [`GET ${URL}/api/skills`]: () => list ?? all,
      [`GET ${URL}/api/skills/get*`]: (r: { url: string }) => {
        const ver = r.url.split("&version=")[1];
        if (ver) asked.push(ver);
        if (ver === "1") return { body: { ...get(r).body, shown: 1, files: v1Files } };
        return get(r);
      },
    });
    await app.waitFor("id:changes");
    await says(app, "快一点");
    asked.length = 0; // Today, where the app opened, had read the change it shows first
    // Open versions and switch v2 -> v1 -> v2 -> v1: v1 is fetched once, v2 is reused from the initial detail read
    await app.press("id:skill-versions-open");
    await app.waitFor("id:diff");
    await app.press("id:version-1");
    await app.waitFor("id:rollback-diff");
    await app.press("id:version-2");
    await app.waitFor("id:diff");
    await app.press("id:version-1");
    await app.waitFor("id:rollback-diff");
    expect(asked.filter((v) => v === "1").length).toBe(1);
    expect(asked.filter((v) => v === "2").length).toBe(0);
    await app.press("id:back");
    // A failed reload after an action shows skills-problem with retry
    list = { status: 500, body: {} };
    await app.press("id:skill-lock");
    await app.waitFor("id:skills-problem");
    // When retried and the waiting change has moved on, the waiting block leaves
    list = { body: { rev: 2, mode: "review", pending: 0, skills: [{ ...all.body.skills[0], pending: undefined }] } };
    await app.press("id:skills-problem >> text:重试");
    await app.waitUntil(() => !app.shows("id:changes"));
  });

  test("an edit outlasts leaving the page; a cancel asks before it throws one away", async () => {
    const app = await ship(store([], () => ({ body: { id: "ship", version: 3, state: "active" } })));
    await app.waitFor("id:skill-edit-open");
    await app.press("id:skill-edit-open");
    await app.type("id:skill-body", "Then rest.");
    await app.press("id:nav-today");
    await app.waitFor("id:today-summary");
    await app.press("id:nav-skills");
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
    await app.press("id:new-skill");
    await app.type("id:skill-name", "notes");
    await app.press("id:new-skill-page-close");
    await app.press("id:new-skill");
    expect(app.value("id:skill-name")).toBe("notes");
    await app.press("id:new-skill-cancel");
    await app.waitUntil(() => !app.shows("id:skill-name"));
    await app.press("id:new-skill");
    expect(app.value("id:skill-name")).toBe("");
  });

  test("what was being written stays with its server: another one with a skill of the same name does not get it", async () => {
    const net = store([], () => ({ body: { ok: true } })) as Record<string, any>, id = "deliver-change"; // the demo has one too
    const [row] = net[`GET ${URL}/api/skills`].body.skills, get = net[`GET ${URL}/api/skills/get*`];
    const app = await real({
      ...net,
      [`GET ${URL}/api/skills`]: { body: { rev: 1, mode: "review", pending: 0, skills: [{ ...row, id, name: id }] } },
      [`GET ${URL}/api/skills/get*`]: (r: { url: string }) => ({ body: { ...get(r).body, id, name: id } }),
      [`POST ${URL}/api/auth/logout`]: { body: { ok: true } },
    });
    await app.press("id:nav-skills");
    await app.waitFor(`id:skill-${id}`);
    await app.waitFor("id:skill-edit-open");
    await app.press("id:skill-edit-open");
    await app.type("id:skill-body", "Then rest.");
    await app.press("id:nav-settings");
    await app.waitFor("id:settings-tab-account");
    await app.press("id:settings-tab-account");
    app.onDialog((d) => (d.title === "退出登录？" ? "退出登录" : null));
    await app.press("id:logout");
    await app.waitFor("id:try-demo");
    await app.press("id:try-demo");
    await app.waitFor("id:today-list");
    await app.press("id:nav-skills");
    await app.waitFor(`id:skill-${id}`);
    await app.waitFor("id:skill-content");
    expect(app.shows("id:skill-edit")).toBe(false);
  });

  test("a name that was only ever turned down is free, and restoring says that it closes the change that waits", async () => {
    const sent: Sent[] = [];
    const net = store(sent, () => ({ body: { ok: true, id: "tidy", version: 2, state: "active" } }), { files: [] }) as Record<string, any>;
    const [row] = net[`GET ${URL}/api/skills`].body.skills, get = net[`GET ${URL}/api/skills/get*`];
    const app = await ship({
      ...net,
      [`GET ${URL}/api/skills`]: { body: { rev: 1, mode: "review", pending: 1, skills: [{ ...row, status: "archived" }, { ...row, id: "tidy", name: "tidy", status: "archived", version: 0, pending: undefined }] } },
      [`GET ${URL}/api/skills/get*`]: (r: { url: string }) => { const a = get(r); return { body: { ...a.body, status: "archived" } }; },
    }, "id:archived");
    await app.press("id:skill-ship");
    await app.waitFor("id:skill-restore");
    app.onDialog(() => "恢复");
    await app.press("id:skill-restore");
    await app.waitUntil(() => sent.length === 1);
    expect(app.dialogs()[0]!.message).toContain("等你确认的那条改动也会作废");
    await app.press("id:new-skill");
    await app.type("id:skill-name", "tidy");
    await app.type("id:skill-description", "Use when tidying.");
    await app.type("id:skill-body", "Tidy.");
    await app.press("id:skill-create");
    await app.waitUntil(() => sent.length === 2);
    expect(sent[1]!.body).toMatchObject({ name: "tidy", base: 0 });
  });

  test("a removal is named as one in the waiting block and opens the change route", async () => {
    const app = await ship(store([], () => ({ body: { ok: true } }), { note: "没人用了", files: [], reasons: ["removes the skill"] }));
    await app.waitFor("id:change-ship");
    await says(app, "移除 ship");
    await app.press("id:change-ship");
    await app.waitFor("id:page-change");
  });

  test("unused skills fold away behind Not used yet when used skills exist, and appear on tap or search", async () => {
    const net = store([], () => ({ body: { ok: true } })) as Record<string, any>;
    const [row] = net[`GET ${URL}/api/skills`].body.skills;
    const app = await real({
      ...net,
      [`GET ${URL}/api/skills`]: {
        body: {
          rev: 1, mode: "review", pending: 0,
          skills: [
            { ...row, id: "busy", name: "busy", uses: 12 },
            { ...row, id: "dormant", name: "dormant", origin: "builtin", uses: 0, updated: oldTs, description: "Rarely needed." },
          ],
        },
      },
    });
    await app.press("id:nav-skills");
    await app.waitFor("id:skill-busy");
    expect(app.shows("id:skill-dormant")).toBe(false);
    await app.waitFor("id:unused");
    await app.press("id:unused");
    await app.waitFor("id:skill-dormant");
    await app.press("id:unused");
    await app.waitUntil(() => !app.shows("id:skill-dormant"));
    await app.type("id:skill-search", "Rarely");
    await app.waitFor("id:skill-dormant");
  });

  test("an older server without skills says so instead of loading forever", async () => {
    const app = await real({ ...store([], () => ({})), [`GET ${URL}/api/skills`]: { status: 404, body: { error: "not found" } } });
    await app.press("id:nav-skills");
    await app.waitFor("id:skills-problem");
    await says(app, "服务器还没有这个功能");
    expect(app.shows("读取中…")).toBe(false);
  });

  test("an offline server shows the connection problem with retry", async () => {
    const app = await real({ ...store([], () => ({})), [`GET ${URL}/api/skills`]: { status: 0, body: {} } });
    await app.press("id:nav-skills");
    await app.waitFor("id:skills-problem");
    await says(app, "连不上服务器");
  });
});

describe("skills the way a grown store has them", () => {
  const SAID = "当要整理一个小组件（widget layout）的版面、间距和颜色时用。先看现有的样子，再动手。";
  const grown = (get: (url: string) => object, opts: Parameters<typeof store>[2] = {}) => {
    const net = store([], () => ({ body: { ok: true } }), opts) as Record<string, any>, all = net[`GET ${URL}/api/skills`], was = net[`GET ${URL}/api/skills/get*`];
    const row = { ...all.body.skills[0], name: "小组件版面", description: SAID, uses: 12, last_used: ts };
    return {
      ...net, [`GET ${URL}/api/skills`]: { body: { ...all.body, skills: [row] } },
      [`GET ${URL}/api/skills/get*`]: (r: { url: string }) => { const { body } = was(r); return { body: { ...body, ...row }, ...get(r.url) }; },
    };
  };
  const phone = (network: object, more: object = {}) => open("./App.tsx", { ...more, storage: { "hub.url": URL, "hub.token": "tok", "hub.notifyAsked": "1", "hub.lang": "zh" }, network: network as never, width: 390, height: 844, platform: "ios", colorScheme: "light" });

  test("a Chinese description is read without the words that are there for the agent; any other stays as written", () => {
    const say = (description: string) => skillSummary({ description });
    expect(say(SAID)).toBe("整理一个小组件的版面、间距和颜色。先看现有的样子，再动手。");
    expect(say("当需要改文案时使用这个 Skill。")).toBe("当需要改文案时使用这个 Skill。");
    expect(say("当要更新 Demo（示例网站）的首页、改 Logo（标志）时用。")).toBe("更新 Demo 的首页、改 Logo。");
    expect(say("写周报（周五）。")).toBe("写周报（周五）。");
    expect(say("Use when shipping.")).toBe("Use when shipping.");
  });

  test("a skill's page has its name and what it is for at once, gives up a read that never ends, and opens again without waiting", async () => {
    let delay = 600_000;
    const app = await phone(grown(() => ({ delay })), { clock: {} });
    await go(app, "skills");
    await app.press("id:skill-ship");
    await app.waitFor("读取中…");
    await app.waitFor("id:skill-page >> text:小组件版面");
    await app.waitFor("id:skill-page >> text:/^整理一个小组件的版面/");
    expect(app.shows("id:skill-page >> text:/用过 12 次/")).toBe(true);
    await app.clock!.runFor(46_000);
    await app.waitFor("id:skill-problem");
    expect(app.shows("读取中…")).toBe(false);
    delay = 0;
    await app.press("id:skill-problem >> text:重试");
    await app.waitFor("id:skill-content");
    await app.press("id:back");
    await app.waitFor("id:skill-ship");
    delay = 600_000;
    await app.press("id:skill-ship");
    await app.waitFor("id:skill-content");
    expect(app.shows("读取中…")).toBe(false);
  });

  test("a skill opened again shows the copy read last, and can be changed only once it was read anew", async () => {
    const sent: Sent[] = [], old = { state: "superseded", origin: "owner", description: "Ship.", note: "", evidence: [], risk: null, by: "owner", ts, outcomes: {} };
    let live = 3, delay = 0;
    const net = store(sent, (_, b) => { live = b.version ?? live; return { body: { ok: true } }; }) as Record<string, any>, all = net[`GET ${URL}/api/skills`], was = net[`GET ${URL}/api/skills/get*`];
    const row = () => ({ ...all.body.skills[0], version: live });
    const app = await phone({ ...net, [`GET ${URL}/api/skills`]: () => ({ body: { ...all.body, skills: [row()] } }),
      [`GET ${URL}/api/skills/get*`]: (r: { url: string }) => { const { body } = was(r); return { delay, body: { ...body, ...row(), shown: live, versions: [2, 3, 4].filter((n) => n <= Math.max(live, 3)).map((n) => ({ ...old, version: n, hash: String(n), state: n === live ? "active" : "superseded" })).reverse(),
        files: body.files.map((f: { path: string }) => (f.path === "SKILL.md" ? { ...f, text: `---\nname: ship\ndescription: Use when shipping.\n---\n\nMethod of v${live}.\n` } : f)) } }; },
    }, { clock: {} });
    await go(app, "skills");
    await app.press("id:skill-ship");
    await app.waitFor("text:Method of v3.");
    await app.press("id:back");
    await app.waitFor("id:skill-ship");
    live = 4; delay = 5000;
    await app.press("id:skill-ship");
    await app.waitFor("text:Method of v3."); // to read while it is asked for again
    const refused = async (what: string) => expect(await app.press(what).then(() => "pressed", (e: Error) => e.message)).toContain("is disabled");
    await app.press("id:skill-menu");
    for (const x of ["edit-open", "lock", "archive"]) await refused(`id:skill-${x}`);
    await app.keyboard.press("escape");
    await app.press("id:skill-page >> text:版本");
    await app.waitFor("id:rollback-2");
    app.onDialog(() => "回到这一版");
    await refused("id:rollback-2");
    await app.clock!.runFor(5100);
    await app.waitFor("id:rollback-3");
    delay = 0;
    await app.press("id:rollback-2");
    await app.waitUntil(() => sent.length === 1);
    await app.press("id:skill-note-toast >> text:撤回");
    await app.waitUntil(() => sent.length === 2);
    expect(sent.map((x) => [x.path, x.body.version])).toEqual([["rollback", 2], ["rollback", 4]]);
    await app.press("id:skill-page >> text:做法");
    await app.waitFor("text:Method of v4.");
    await app.press("id:skill-menu");
    await app.press("id:skill-edit-open");
    await app.waitFor("id:skill-body");
  });

  test("versions and history say what happened and when, not on which machine and in which task", async () => {
    const learned = { origin: "learned", by: "box/T-0009", evidence: [], risk: null, ts, outcomes: {}, description: "" };
    const app = await phone(grown(() => ({}), {
      extraVersions: [{ ...learned, version: 1, state: "superseded", hash: "1", note: "先量一遍每个元素的边距，再决定哪些可以合并，最后才改颜色和字号" }],
      log: [
        { ts, skill: "ship", version: 1, action: "published by learning", by: "box/T-0009", note: "Brought over from the fleet's former roles, policies and notes." },
        { ts, skill: "ship", version: 2, action: "published", by: "owner", note: "" },
      ],
    }));
    await go(app, "skills");
    await app.press("id:skill-ship");
    await app.waitFor("id:skill-content");
    await app.press("版本");
    await app.waitFor("id:version-1");
    const words = app.layout("id:version-1 >> text:/^先量一遍/")!, button = app.layout("id:rollback-1")!;
    expect(words.x + words.width).toBeLessThanOrEqual(button.x);
    await app.press("id:skill-log-toggle");
    await says(app, "由以前的分工、规则和笔记整理而来");
    expect(app.texts().filter((t) => /T-0009|box/.test(t))).toEqual([]);
  });

  test("a change is named while it is read; one that is settled leads to the skill", async () => {
    const files = [{ path: "SKILL.md", text: MD, size: MD.length }];
    let settled = false;
    const app = await phone(grown((url) => (settled ? { status: 404, body: {} } : { delay: url.includes("version=") ? 3000 : 0 }), { files, headline: "先看手机，再看窗口" }));
    await go(app, "skills");
    await says(app, "先看手机，再看窗口");
    await app.press("id:change-ship");
    await app.waitFor("id:loading-change >> text:先看手机，再看窗口");
    await app.waitFor("id:diff");
    await app.press("id:back");
    settled = true;
    await app.press("id:change-ship");
    await app.press("id:moved-skill");
    await app.waitFor("id:skill-page");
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
