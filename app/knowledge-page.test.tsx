import { describe, expect, open, test } from "nsh/test";
import { lang } from "./i18n";
import { ageLabel, fileTitle, previewLines } from "./knowledge";
import { go } from "./testing";

type App = Awaited<ReturnType<typeof open>>;
type Look = { width?: number; height?: number; platform?: "ios" | "macos"; colorScheme?: "light" | "dark"; name?: string };
const isWideLook = (look: Look) => (look.width ?? 1280) >= 860;
const platformOf = (look: Look) => look.platform ?? (isWideLook(look) ? "macos" : "ios");

const demo = (look: Look = {}) => open("./App.tsx", {
  storage: { "hub.url": "http://demo", "hub.token": "demo", "hub.notifyAsked": "1", "hub.lang": "zh" },
  width: look.width ?? 1280,
  height: look.height ?? 860,
  platform: platformOf(look),
  colorScheme: look.colorScheme ?? "light",
});

const enter = async (app: App) => {
  await go(app, "knowledge");
  await app.waitFor("id:knowledge-search");
};

// ---------------------------------------------------------------- a server whose files change under the page
const URL = "http://hub.test:8787";
const b64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s)));

type Stored = { content: string; version: number; title?: string; by?: string; used?: string[] };
type Hist = { seq: number; version: number; ts: string; by: string; task?: string; content: string };

function server(
  files: Record<string, Stored>,
  opts: { denied?: string; old?: boolean; noWrite?: boolean; listed?: string[]; events?: object[]; history?: Record<string, Hist[]>; status?: object; /** How long the answer to a save takes. */ slow?: number } = {},
) {
  const writes: { path: string; content: string; version: number }[] = [];
  const reverts: { path: string; seq?: number; version?: number }[] = [];
  const query = (url: string, k: string) => decodeURIComponent(new RegExp(`[?&]${k}=([^&]*)`).exec(url)?.[1] ?? "");
  const updated = new Date(Date.now() - 3600_000).toISOString();
  const hist: Record<string, Hist[]> = Object.fromEntries(
    Object.entries(opts.history ?? {}).map(([p, list]) => [p, list.map((h) => ({ ...h }))]),
  );
  let nextSeq = 100;
  return {
    writes,
    reverts,
    hist,
    network: {
      [`GET ${URL}/api/feed`]: { body: { events: opts.events ?? [] } },
      [`GET ${URL}/api/feed?*`]: { body: { events: [] } },
      [`GET ${URL}/api/status`]: { body: { tasks: { proposed: 0, inbox: 0, active: 0, blocked: 0, failed: 0, done: 0 }, active: [], decisions: [], recent: [], hosts: [], ...opts.status } },
      [`GET ${URL}/api/files/list?*`]: (r: { url: string }) => {
        const prefix = query(r.url, "prefix");
        if (prefix === opts.denied) return { status: 403, body: { error: "prefix not readable" } };
        return {
          body: {
            files: [...Object.keys(files), ...(opts.listed ?? [])].filter((p) => p.startsWith(prefix)).map((path) => {
              const f = files[path];
              return {
                path,
                size: f?.content.length ?? 1,
                updated,
                version: f?.version ?? 1,
                ...(f?.title ? { title: f.title } : {}),
                ...(f?.by ? { by: f.by } : {}),
                ...(f?.used ? { used: f.used } : {}),
              };
            }),
          },
        };
      },
      [`GET ${URL}/api/files/read?*`]: (r: { url: string }) => {
        const path = query(r.url, "path"), f = files[path];
        return f ? { body: { path, content: f.content, version: f.version, updated } } : { status: 404, body: { error: "not found" } };
      },
      [`GET ${URL}/api/files/history?*`]: (r: { url: string }) => {
        if (opts.old) return { status: 404, body: { error: "not found" } };
        const path = query(r.url, "path"), withContent = query(r.url, "content") === "1";
        const rows = hist[path] ?? (files[path] ? [{ seq: 1, version: files[path].version, ts: updated, by: files[path].by ?? "owner", content: files[path].content }] : []);
        return {
          body: {
            history: rows.slice(0, Number(query(r.url, "limit")) || 50).map(({ content, ...h }) => ({
              ...h,
              hash: String(h.seq),
              deleted: false,
              size: content.length,
              ...(withContent ? { content: b64(content) } : {}),
            })),
          },
        };
      },
      [`POST ${URL}/api/files/revert`]: (r: { body?: string | null }) => {
        const b = JSON.parse(r.body!) as { path: string; seq?: number; version?: number };
        reverts.push(b);
        if (opts.old) return { status: 404, body: { error: "not found" } };
        const target = (hist[b.path] ?? []).find((h) => (b.seq ? h.seq === b.seq : h.version === b.version));
        const cur = files[b.path];
        if (!target || !cur) return { status: 404, body: { error: "not found" } };
        const ver = cur.version + 1;
        files[b.path] = { ...cur, content: target.content, version: ver, by: "owner" };
        hist[b.path] = [{ seq: ++nextSeq, version: ver, ts: new Date().toISOString(), by: "owner", content: target.content }, ...(hist[b.path] ?? [])];
        return { body: { path: b.path, version: ver } };
      },
      // a server from before the search and editing refuses both this way
      [`GET ${URL}/api/files/search?*`]: opts.old ? { status: 403, body: { error: "forbidden" } } : { body: { files: [] } },
      [`POST ${URL}/api/files/write`]: (r: { body?: string | null }) => {
        const b = JSON.parse(r.body!) as { path: string; content: string; version: number }, live = files[b.path]?.version ?? 0;
        writes.push(b);
        if (opts.old) return { status: 403, body: { error: "forbidden" } };
        if (opts.noWrite) return { status: 500, body: { error: "disk full" } };
        if (b.version !== live) return { status: 409, body: { error: "the file changed meanwhile", version: live } };
        const old = files[b.path];
        if (old && !hist[b.path]) hist[b.path] = [{ seq: ++nextSeq, version: live, ts: updated, by: old.by ?? "owner", content: old.content }];
        files[b.path] = { ...old, content: b.content, version: live + 1, by: "owner" };
        hist[b.path] = [{ seq: ++nextSeq, version: live + 1, ts: new Date().toISOString(), by: "owner", content: b.content }, ...(hist[b.path] ?? [])];
        return { delay: opts.slow, body: { path: b.path, version: live + 1, updated: new Date().toISOString() } };
      },
    },
  };
}

const at = async (s: Pick<ReturnType<typeof server>, "network">, look: Look = {}, clock?: object) => {
  const app = await open("./App.tsx", {
    storage: { "hub.url": URL, "hub.token": "tok", "hub.notifyAsked": "1", "hub.lang": "zh" },
    network: s.network,
    clock,
    width: look.width ?? 1280,
    height: look.height ?? 860,
    platform: platformOf(look),
    colorScheme: look.colorScheme ?? "light",
  });
  await enter(app);
  return app;
};

describe("the list and the search", () => {
  for (const look of [
    { name: "wide" },
    { name: "phone", width: 390, height: 844, platform: "ios" },
    { name: "narrow", width: 340, height: 700, platform: "ios" },
    { name: "dark", colorScheme: "dark" },
  ] as Look[])
    test(`${look.name}: groups by title, a search on Return, a result opened, and back to the groups`, async () => {
      const app = await demo(look);
      await enter(app);
      await app.waitFor("id:file-knowledge/website.md");
      // listed by title, not filename
      expect(app.shows("id:file-knowledge/website.md >> text:网站")).toBe(true);
      expect(app.shows("id:file-policies/gates.md >> text:门禁")).toBe(true);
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
      if (!isWideLook(look)) await app.back();
      await app.press("id:knowledge-search-clear");
      await app.waitFor("id:group-owner");
      expect(app.value("id:knowledge-search")).toBe("");
    });

  test("what an older server does not know is said, and the rest stays", async () => {
    const app = await at(server({ "memory/owner.md": { content: "x", version: 1 } }, { denied: "knowledge/", old: true }));
    await app.waitFor("id:knowledge-error");
    expect(app.shows("id:file-memory/owner.md")).toBe(true);
    expect(app.shows("id:group-knowledge")).toBe(false); // unread is not empty
    expect(app.shows("id:doc-last-change")).toBe(false); // 404 history stays quiet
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

  test("search matches titles even when the server returns no content hit", async () => {
    const app = await at(server({
      "knowledge/billing.md": { content: "# 计费系统\n\n走 Stripe。", version: 1, title: "计费系统" },
    }));
    await app.waitFor("id:file-knowledge/billing.md");
    expect(app.shows("id:file-knowledge/billing.md >> text:计费系统")).toBe(true);
    await app.type("id:knowledge-search", "计费");
    await app.submit("id:knowledge-search");
    await app.waitFor("id:found-knowledge/billing.md");
    expect(app.shows("id:found-knowledge/billing.md >> text:计费系统")).toBe(true);
  });
});

// Shaped like a store after two months of work: remarks in every heading, more put away than in force, over a thousand decisions.
describe("a store that has grown", () => {
  const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
  const file = (path: string, title: string, days = 1) => ({ path, title, size: 40_000, updated: day(days) });
  const files = [
    file("memory/focus.md", "Current focus（改于 03-08 07:30 UTC，T-X0123；以前的在 archive/focus.md）"),
    file("memory/owner.md", "Owner profile（每月整理一次；03-02 T-0321 精简）"),
    file("memory/experience/shop.md", "Lessons from runs: shop"),
    ...Array.from({ length: 30 }, (_, i) => file(`memory/archive/focus-${i}.md`, `Current focus（12-${String(i + 1).padStart(2, "0")}，T-50${i + 10}）`, 30 - i)),
    file("knowledge/shop.md", "商店的发布、库存和对账知识"),
    ...Array.from({ length: 40 }, (_, i) => file(`knowledge/shop/archive-${i}.md`, `shop 归档 · 第 ${i} 批（T-59${i + 10}，以前的原文）`, 40 - i)),
    file("agents/dev/memory-archive-2026-03-04.md", "notes put away (T-X0654, 2026-03-04)"),
  ];
  const decisions = Array.from({ length: 1234 }, (_, i) => file(`decisions/closed/D-${String(i + 1).padStart(4, "0")}.md`, i === 7 ? "把对账脚本换成新的吗？" : `合并并上线 shop#${i + 1} 吗？`, 1234 - i));
  const network = (more: Record<string, unknown> = {}, slowDecisions = 0) => ({
    ...server({}).network,
    [`GET ${URL}/api/channels`]: { body: { channels: [{ slug: "shop", name: "网上商店", status: "active", last_activity: day(1), items: [], refs: [] }] } },
    [`GET ${URL}/api/files/list?*`]: (r: { url: string }) => {
      const pre = decodeURIComponent(r.url.split("prefix=")[1]);
      return pre === "decisions/closed/" ? { delay: slowDecisions, body: { files: decisions } } : { body: { files: files.filter((f) => f.path.startsWith(pre)) } };
    },
    [`GET ${URL}/api/files/read?*`]: { body: { content: "# Current focus（改于 03-08 07:30 UTC，T-X0123）\n\n## 在推的\n\n- **结账提速。** #12、#13 已上线，剩下的等周四维护。\n- **换仓库（会话 1a2b3c4d）。** 方案待定。\n", version: 1, updated: day(1) } },
    ...more,
  });
  const phone = { width: 390, height: 844, platform: "ios" } as Look;

  test("what was put away is folded, names are words, and settled decisions come fifty at a time", async () => {
    const app = await at({ network: network() as any }, phone);
    await app.waitFor("id:file-decisions/closed/D-1234.md");
    expect(app.shows("id:file-knowledge/shop/archive-1.md")).toBe(false);
    expect(app.shows("id:older-knowledge >> text:40")).toBe(true);
    expect(app.shows("id:file-memory/experience/shop.md >> text:网上商店")).toBe(true);
    expect(app.shows("id:file-memory/owner.md >> text:你的情况")).toBe(true);
    await app.waitFor("id:file-memory/focus.md >> text:结账提速");
    expect(app.shows("id:file-memory/focus.md >> text:换仓库")).toBe(true);
    expect(app.texts().filter((t) => /T-|D-|\.md|UTC|整理/.test(t))).toEqual([]);
    await app.press("id:older-knowledge");
    expect(app.shows("id:file-knowledge/shop/archive-39.md >> text:shop 归档 · 第 39 批")).toBe(true);
    await app.press("id:older-decisions");
    const drawn = () => decisions.filter((f) => app.shows(`id:file-${f.path}`)).length;
    expect(drawn()).toBe(70);
    await app.press("id:more-decisions");
    expect(drawn()).toBe(120);
  });

  test("a search finds a settled decision by its question, and says what a line says without its marks", async () => {
    const hit = (path: string, line: string) => ({ path, count: 31, lines: [`# ${path}`, line, "另一行也有对账"] });
    const app = await at({ network: network({ [`GET ${URL}/api/files/search?*`]: { body: { files: [
      hit("knowledge/shop/archive-3.md", "- 旧的对账"),
      hit("knowledge/shop.md", "- 上线前先看 https://github.com/acme/shop/pull/140 的说明和它后面那一长串检查，然后**对账** `run.sh`"),
      ...Array.from({ length: 12 }, (_, i) => hit(`knowledge/shop/archive-${i + 10}.md`, "- 对账")),
    ] } } }) as any }, phone);
    await app.type("id:knowledge-search", "对账");
    await app.submit("id:knowledge-search");
    await app.waitFor("id:found-decisions >> text:把对账脚本换成新的吗？");
    expect(app.layout("id:found-knowledge/shop.md")!.y).toBeLessThan(app.layout("id:found-knowledge/shop/archive-3.md")!.y); // in force first
    expect(app.texts().filter((t) => /https:|\*\*|`|另一行/.test(t))).toEqual([]);
    expect(app.shows("id:found-knowledge/shop/archive-20.md")).toBe(false);
    await app.press("id:more-found");
    expect(app.shows("id:found-knowledge/shop/archive-20.md")).toBe(true);
    await app.type("id:knowledge-search", "脚本");
    await app.submit("id:knowledge-search");
    await app.waitUntil(() => app.shows("id:found-decisions >> text:1"));
  });

  test("files whose short names are the same say which file they are, in the list, in a search and on the page; the page has the first line whole", async () => {
    const twins: Record<string, string> = {
      "knowledge/audit-api.md": "Security audit (public API and webhooks)", "knowledge/audit-payments.md": "Security audit (payments and refunds)",
      "memory/focus.md": "Current focus (12-08, T-5012)", "memory/archive/focus-1.md": "Current focus (11-20, T-5010)", "memory/archive/focus-2.md": "Current focus (12-01, T-5011)",
      "agents/dev/memory-archive-2026-03-04.md": "Put away", "agents/dev/memory-archive-2026-03-05.md": "Put away",
      "decisions/closed/D-0001.md": "Refund the order?", "decisions/closed/D-0002.md": "Refund the order?",
    };
    for (const look of [phone, {}] as Look[]) {
      const s = server(Object.fromEntries(Object.entries(twins).map(([path, title]) => [path, { content: `# ${title}\n\nText.`, version: 1, title }])));
      const app = await at({ network: { ...s.network, [`GET ${URL}/api/files/search?*`]: { body: { files: Object.keys(twins).slice(0, 5).map((path) => ({ path, count: 1, lines: ["a refund"] })) } } } as any }, look);
      await app.waitFor("id:file-knowledge/audit-api.md >> text:Security audit · audit-api");
      await app.press("id:older-experience");
      await app.press("id:older-roles");
      const wants: [string, string][] = [["knowledge/audit-payments.md", "Security audit · audit-payments"], ["memory/focus.md", "当前重点"], ["memory/archive/focus-1.md", "当前重点 · archive/focus-1"], ["memory/archive/focus-2.md", "当前重点 · archive/focus-2"]];
      for (const [path, name] of [...wants, ["agents/dev/memory-archive-2026-03-04.md", "/^dev：更早的笔记，.*3 月 4 日$/"], ["agents/dev/memory-archive-2026-03-05.md", "/^dev：更早的笔记，.*3 月 5 日$/"], ["decisions/closed/D-0002.md", "Refund the order? · D-0002"]]) await app.waitFor(`id:file-${path} >> text:${name}`);
      await app.type("id:knowledge-search", "refund");
      await app.submit("id:knowledge-search");
      for (const [path, name] of wants) await app.waitFor(`id:found-${path} >> text:${name}`);
      await app.press("id:found-knowledge/audit-payments.md");
      await app.waitFor("id:doc-whole");
      expect(app.shows("text:Security audit (payments and refunds)")).toBe(true);
      expect(app.texts().filter((t) => t === "Security audit · audit-payments").length).toBeGreaterThan(0);
    }
  });

  test("a store read in part is still being read, not empty", async () => {
    for (const look of [phone, {}] as Look[]) {
      const net = server({ "decisions/closed/D-0001.md": { content: "---\nquestion: Refund?\nanswer: yes\n---\n", version: 1, title: "Refund?" }, "memory/focus.md": { content: "# Current focus\n\n- One\n", version: 1, title: "Current focus" } }).network as Record<string, any>, list = net[`GET ${URL}/api/files/list?*`];
      const app = await at({ network: { ...net, [`GET ${URL}/api/files/list?*`]: (r: { url: string }) => ({ delay: r.url.includes("decisions") ? 0 : 8000, ...list(r) }) } as any }, look, {});
      await app.waitFor("id:file-decisions/closed/D-0001.md");
      expect(app.shows("id:group-owner >> text:读取中…")).toBe(true);
      expect(app.texts().filter((t) => /还没有知识文件|还没有内容/.test(t))).toEqual([]);
      if (look !== phone) expect(app.shows("id:knowledge-none >> text:读取中…")).toBe(true);
      await app.clock!.runFor(8100);
      await app.waitFor("id:file-memory/focus.md");
    }
  });

  test("a history that is slow but still coming is waited for; one that could not be read says so and can be asked again", async () => {
    let mode: "never" | "slow" = "never";
    const s = server({ "knowledge/shop.md": { content: "# 商店\n\n- 二\n", version: 2, title: "商店" } }).network as Record<string, any>;
    const text = JSON.stringify({ history: [2, 1].map((v) => ({ seq: v, version: v, ts: day(3 - v), by: "owner", hash: `${v}`, content: b64(v === 2 ? "# 商店\n\n- 二\n" : "# 商店\n") })) }), third = Math.ceil(text.length / 3);
    const app = await at({ network: { ...s, [`GET ${URL}/api/files/history?*`]: () => (mode === "never" ? { headers: { "content-type": "application/json" }, body: text.slice(0, third), open: true }
      : { headers: { "content-type": "application/json" }, body: text.slice(0, third), parts: [1, 2].map((i) => ({ body: text.slice(i * third, (i + 1) * third), delay: 30_000 })) }) } as any }, {}, {});
    await app.waitFor("id:doc-text");
    await app.clock!.runFor(121_000);
    await app.waitFor("id:doc-history-error");
    mode = "slow";
    await app.press("id:doc-history-error >> text:重试");
    await app.clock!.runFor(61_000);
    await app.waitFor("id:doc-revert");
    expect(app.shows("id:doc-history")).toBe(true);
    expect(app.shows("id:doc-history-error")).toBe(false);
  });

  test("the other pages do not wait for the decisions, and their group says it is still being read", async () => {
    const app = await at({ network: network({}, 9000) as any }, phone, {});
    await app.waitFor("id:file-knowledge/shop.md");
    expect(app.shows("id:group-decisions >> text:读取中…")).toBe(true);
    await app.clock!.runFor(9500);
    await app.waitFor("id:file-decisions/closed/D-1234.md");
  });

  test("a page's bar has its name, its group and its age, not its path", async () => {
    const app = await at({ network: network() as any });
    await app.waitFor("id:doc-text");
    expect(app.shows("id:page-title >> text:/当前重点/") || app.shows("当前重点")).toBe(true);
    expect(app.shows("关于你 · 昨天更新")).toBe(true);
    expect(app.shows("text:/memory\\/focus/")).toBe(false);
  });

  test("tasks that read a page are named, also the ones the status no longer has, by one read", async () => {
    let asked = 0;
    const s = server({ "knowledge/site.md": { content: "- 一\n", version: 1, title: "网站", used: ["T-0008", "T-0009", "T-0010"] }, "knowledge/api.md": { content: "- 二\n", version: 1, title: "接口", used: ["T-0007"] } },
      { status: { recent: [{ id: "T-0010", title: "修好了", state: "done" }] } });
    const app = await at({ network: { ...s.network, [`GET ${URL}/api/tasks?*`]: () => { asked++; return { body: { tasks: [{ id: "T-0009", title: "每天清点库存", state: "done" }] } }; } } as any });
    await app.press("id:file-knowledge/site.md");
    await app.waitFor("id:used-T-0009 >> text:每天清点库存");
    expect(app.layout("id:used-T-0009")!.y).toBeLessThan(app.layout("id:used-T-0008")!.y); // a number says nothing: last
    expect(app.shows("id:used-T-0010 >> text:T-0010")).toBe(false);
    await app.press("id:file-knowledge/api.md");
    await app.waitFor("id:used-T-0007");
    expect(asked).toBe(1);
  });

  test("names and ages", () => {
    lang.set("zh");
    expect(["Lessons learned (auto-appended by agents)", "Owner principles（续）：不常用的几条", "网站（预发）", "shop · 2026-03-05 · T-0638", "2026-03-05 · T-0679 · 旧货架的记录", "T-0001"].map(fileTitle))
      .toEqual(["通用经验", "你的原则（续）：不常用的几条", "网站（预发）", "shop · 2026-03-05", "2026-03-05 · 旧货架的记录", "T-0001"]);
    lang.set("en");
    expect(fileTitle("Current focus (perishable — maintained by the weekly focus check; dated)")).toBe("Current focus");
    expect(previewLines("# x\n\n- **Checkout speed.** Two of five are live.\n- Short sentences (always)\n")).toEqual(["Checkout speed", "Short sentences (always)"]);
    const now = Date.parse("2026-12-26T12:00:00Z");
    expect([1, 6, 47].map((d) => ageLabel(new Date(now - d * 86_400_000).toISOString(), now))).toEqual(["Yesterday", "6 d ago", "Nov 9"]);
  });
});

describe("a document", () => {
  test("an edit previews changed lines before saving, saves, and can be followed by another", async () => {
    const app = await demo();
    await enter(app);
    await app.press("id:file-policies/gates.md");
    await app.waitFor("id:doc-text");
    await app.press("id:doc-edit");
    await app.type("id:doc-editor", "\n删除分支也要先问我。\n");
    await app.waitFor("id:doc-preview-diff");
    expect(app.shows("id:doc-preview >> text:/加了 1 行/")).toBe(true);
    expect(app.shows("id:doc-preview-diff >> text:/删除分支也要先问我/")).toBe(true);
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
    const s = server({ "memory/taste.md": { content: "---\nkind: taste\n---\n# 口味\n\n少即是多。\n", version: 4, title: "口味" } });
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

  for (const look of [
    { name: "wide" },
    { name: "phone", width: 390, height: 844, platform: "ios" },
    { name: "narrow", width: 340, height: 700, platform: "ios" },
  ] as Look[])
    test(`${look.name}: changed meanwhile, nothing typed is lost and the next save knows what it replaces`, async () => {
      const path = `memory/principles-${look.name}.md`;
      const other = "knowledge/other.md";
      const files: Record<string, Stored> = {
        [path]: { content: "# 原则\n\n- 先说结论。\n- 小步提交。\n", version: 1, title: "原则" },
        [other]: { content: "# 其他\n\n- 说明。\n", version: 1, title: "其他" },
      };
      const s = server(files);
      const app = await at(s, look);
      await app.press(`id:file-${path}`);
      await app.waitFor("id:doc-text");
      await app.press("id:doc-edit");
      await app.type("id:doc-editor", "- 周五不发版。\n");
      files[path] = { ...files[path]!, content: "# 原则\n\n- 先说结论。\n- 小步提交，一次一件事。\n- 数字带单位。\n", version: 2 };
      await app.press("id:doc-save");
      await app.waitFor("id:doc-changed");
      const mine = "# 原则\n\n- 先说结论。\n- 小步提交。\n- 周五不发版。\n";
      expect(app.value("id:doc-editor")).toBe(mine);
      expect(files[path]!.version).toBe(2);
      await app.press("id:doc-reload");
      await app.waitFor("id:doc-diff");
      expect(app.shows("text:/数字带单位/")).toBe(true);
      expect(app.value("id:doc-editor")).toBe(mine);
      // leave the page and come back: the notice and draft stay together
      if (isWideLook(look)) await app.press(`id:file-${other}`);
      else await app.back();
      await app.press(`id:unsaved-${path}`);
      await app.waitFor("id:doc-diff");
      await app.type("id:doc-editor", "- 数字带单位。\n");
      await app.press("id:doc-save");
      await app.waitUntil(() => !app.shows("id:doc-editor"));
      expect(s.writes.map((w) => w.version)).toEqual([1, 2]);
      expect(files[path]!.content).toBe(`${mine}- 数字带单位。\n`);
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
    const files: Record<string, Stored> = { "memory/focus.md": { content: "旧\n", version: 1 } };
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

  for (const look of [{ name: "wide" }, { name: "phone", width: 390, height: 844, platform: "ios" }] as Look[])
    test(`${look.name}: leaving keeps the text, the list says so, and giving it up is asked first`, async () => {
      const app = await demo(look);
      await enter(app);
      await app.press("id:file-memory/preferences.md");
      await app.waitFor("id:doc-text");
      await app.press("id:doc-edit");
      await app.type("id:doc-editor", "- 中文回复。\n");
      if (isWideLook(look)) await app.press("id:file-knowledge/website.md");
      else await app.back();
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
      if (!isWideLook(look)) await app.back();
      expect(app.shows("id:unsaved")).toBe(false);
    });

  for (const look of [{ name: "wide" }, { name: "phone", width: 390, height: 844, platform: "ios" }] as Look[])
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

  for (const look of [{ name: "wide" }, { name: "phone", width: 390, height: 844, platform: "ios" }] as Look[])
    test(`${look.name}: a precedent reads as its question and the option chosen`, async () => {
      const app = await at(server({ "decisions/closed/D-0101.md": { version: 2, content: "---\nid: D-0101\ntask: T-0200\nquestion: 网站的统计脚本换成自托管的吗？\nrecommendation: A\noptions: A: 换成自托管，旧数据保留一年 | B: 保持现状\nanswered_by: owner(app)\nanswered: 2026-12-20T08:02:00Z\nanswer: a\n---\n## Context\n现在的脚本让首屏慢 0.4 秒。\n\n## Options\n- A: 换成自托管，旧数据保留一年\n- B: 保持现状\n\n## Answer (owner(app))\na\n" } }), look);
      await app.press("id:file-decisions/closed/D-0101.md");
      await app.waitFor("网站的统计脚本换成自托管的吗？");
      expect(app.shows("text:/你决定的/")).toBe(true);
      expect(app.shows("text:/首屏慢/")).toBe(true);
      expect(app.shows("text:/## Answer|Answer \\(owner/")).toBe(false);
      expect(app.shows("id:doc-edit")).toBe(false);
      expect(app.texts().filter((t) => /换成自托管，旧/.test(t)).length).toBe(1); // the chosen one is not listed again
      expect(app.shows("text:/保持现状/")).toBe(true);
      expect(app.shows("text:/decisions\\//")).toBe(false);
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
    expect(app.shows("dev：笔记")).toBe(false);
    await app.press("id:older-roles");
    expect(app.shows("dev：笔记")).toBe(true);
  });

  test("a rule that is gone says so instead of opening an empty editor", async () => {
    const app = await at(server({}, { listed: ["policies/old.md"] }));
    await app.press("id:file-policies/old.md");
    await app.waitFor("这个文件已经不在了。");
    expect(app.shows("id:doc-editor")).toBe(false);
  });

  test("last change shows base64 UTF-8 diff, and undoing it confirms before reverting", async () => {
    const ts1 = new Date(Date.now() - 3600_000 * 24).toISOString();
    const ts2 = new Date(Date.now() - 1800_000).toISOString();
    const s = server(
      { "memory/lessons.md": { content: "# 经验\n\n- 先等 cookie 再点登录。\n", version: 2, title: "经验", by: "linux-box" } },
      {
        history: {
          "memory/lessons.md": [
            { seq: 20, version: 2, ts: ts2, by: "linux-box", task: "T-0116", content: "# 经验\n\n- 先等 cookie 再点登录。\n" },
            { seq: 10, version: 1, ts: ts1, by: "studio", content: "# 经验\n\n" },
          ],
        },
      },
    );
    const app = await at(s);
    await app.waitFor("id:doc-last-change");
    expect(app.shows("id:doc-last-change >> text:/Noob 加了最后一行/")).toBe(true);
    expect(app.shows("id:doc-last-change >> text:/linux-box/")).toBe(true);
    expect(app.shows("id:doc-last-diff >> text:/先等 cookie 再点登录/")).toBe(true);
    // Cancel the question first: nothing is reverted
    app.onDialog((d) => (d.title === "撤掉这次修改？" ? "取消" : null));
    await app.press("id:doc-revert");
    await app.waitUntil(() => app.dialogs().length === 1);
    expect(s.reverts).toEqual([]);
    // Confirm revert: sends /api/files/revert with the previous entry's seq and reloads
    app.onDialog((d) => (d.title === "撤掉这次修改？" ? "撤掉" : null));
    await app.press("id:doc-revert");
    await app.waitUntil(() => s.reverts.length === 1);
    expect(s.reverts[0]).toEqual({ path: "memory/lessons.md", seq: 10 });
    await app.waitFor("这个文件是空的。");
  });

  test("version history shows earlier versions, diffs, and restores one after confirmation", async () => {
    const t = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
    const s = server(
      { "knowledge/site.md": { content: "# 网站\n\n- 一\n- 二\n- 三\n", version: 3, title: "网站", by: "owner" } },
      {
        history: {
          "knowledge/site.md": [
            { seq: 30, version: 3, ts: t(1), by: "owner", content: "# 网站\n\n- 一\n- 二\n- 三\n" },
            { seq: 20, version: 2, ts: t(5), by: "studio", content: "# 网站\n\n- 一\n- 二\n" },
            { seq: 10, version: 1, ts: t(20), by: "studio", content: "# 网站\n\n- 一\n" },
          ],
        },
      },
    );
    const app = await at(s);
    await app.waitFor("id:doc-history-toggle");
    await app.press("id:doc-history-toggle");
    await app.waitFor("id:history-v1");
    await app.press("id:history-diff-2");
    await app.waitFor("id:history-lines-2");
    expect(app.shows("id:history-lines-2 >> text:/二/")).toBe(true);
    app.onDialog((d) => (d.title === "回到 v1？" ? "回到这一版" : null));
    await app.press("id:history-revert-1");
    await app.waitUntil(() => s.reverts.length === 1);
    expect(s.reverts[0]).toEqual({ path: "knowledge/site.md", seq: 10 });
    await app.waitUntil(() => !app.shows("id:doc-text >> text:/三/"));
  });

  test("used tasks and read-only machine files behave as expected", async () => {
    const app = await demo();
    await enter(app);
    // memory/preferences.md opens first in wide view and lists tasks that had it to read
    await app.waitFor("id:doc-used");
    expect(app.shows("id:used-T-0116")).toBe(true);
    expect(app.shows("id:used-T-0117")).toBe(true);
    // old notes stay read-only and explain why
    await app.press("id:older-roles");
    await app.press("id:file-agents/dev/memory.md");
    await app.waitFor("id:doc-readonly");
    expect(app.shows("id:doc-edit")).toBe(false);
    expect(app.shows("text:/只读：以前的笔记/")).toBe(true);
  });

  test("undoing stops when the file moved on after the page opened, and shows what it says now", async () => {
    const path = "knowledge/site.md", at_ = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
    const files: Record<string, Stored> = { [path]: { content: "# 网站\n\n- 一\n- 二\n", version: 3, title: "网站", by: "studio" } };
    const s = server(files, { history: { [path]: [
      { seq: 30, version: 3, ts: at_(1), by: "studio", content: "# 网站\n\n- 一\n- 二\n" },
      { seq: 20, version: 2, ts: at_(5), by: "studio", content: "# 网站\n\n- 一\n" },
    ] } });
    const app = await at(s);
    await app.waitFor("id:doc-revert");
    files[path] = { ...files[path]!, content: "# 网站\n\n- 一\n- 二\n- 三\n", version: 4 };
    s.hist[path]!.unshift({ seq: 40, version: 4, ts: at_(0), by: "linux-box", content: files[path]!.content });
    app.onDialog((d) => (d.title === "撤掉这次修改？" ? "撤掉" : null));
    await app.press("id:doc-revert");
    await app.waitFor("id:doc-text >> text:/三/");
    await app.waitFor("text:/没有撤掉/");
    expect(s.reverts).toEqual([]);
    // the change on screen is the new one now: undoing takes back that one alone
    await app.waitFor("id:doc-last-diff >> text:/三/");
    await app.press("id:doc-revert");
    await app.waitUntil(() => s.reverts.length === 1);
    expect(s.reverts[0]).toEqual({ path, seq: 30 });
  });

  test("the history compares its oldest entry with the one before, and offers no change where that is gone", async () => {
    const path = "knowledge/site.md", text = (v: number) => `# 网站\n\n${Array.from({ length: v }, (_, i) => `- 第 ${i + 1} 行\n`).join("")}`;
    const entries = (from: number, to: number) => Array.from({ length: from - to + 1 }, (_, i) => ({ seq: from - i, version: from - i, ts: new Date(Date.now() - i * 3600_000).toISOString(), by: "studio", content: text(from - i) }));
    const s = server({ [path]: { content: text(40), version: 40, title: "网站" }, "knowledge/two.md": { content: text(30), version: 30, title: "二" } }, { history: { [path]: entries(40, 11), "knowledge/two.md": entries(30, 29) } });
    const app = await at(s, { height: 3000 });
    await app.waitFor("id:doc-history >> text:最近 15 个版本");
    await app.press("id:doc-history-toggle");
    expect([app.shows("id:history-v26"), app.shows("id:history-v25")]).toEqual([true, false]);
    await app.press("id:history-diff-26");
    await app.waitFor("id:history-lines-26 >> text:/第 26 行/");
    expect(app.shows("id:history-lines-26 >> text:/第 25 行/")).toBe(false);
    await app.press("id:file-knowledge/two.md");
    await app.waitFor("id:doc-history >> text:2 个版本");
    await app.press("id:doc-history-toggle");
    expect([app.shows("id:history-diff-30"), app.shows("id:history-diff-29")]).toEqual([true, false]);
  });

  for (const back of [false, true])
    test(`a save answered after its page was left is no longer unsaved${back ? ", also on the page opened again meanwhile" : ""}`, async () => {
      const path = "knowledge/site.md", s = server({ [path]: { content: "- 一\n", version: 1, title: "网站" } }, { slow: 3000 });
      // what is read before the save lands is the file as it was
      const network = { ...s.network, [`GET ${URL}/api/files/read?*`]: { body: { path, content: "- 一\n", version: 1 } } } as unknown as typeof s.network;
      const app = await at({ network }, { width: 390, height: 844, platform: "ios" }, {});
      await app.press(`id:file-${path}`);
      await app.press("id:doc-edit");
      await app.type("id:doc-editor", "- 二\n");
      await app.press("id:doc-save");
      await app.back();
      await app.waitFor("id:unsaved");
      if (back) { await app.press(`id:unsaved-${path}`); await app.waitFor("id:doc-editor"); }
      await app.clock!.runFor(3500);
      if (back) { await app.waitFor("id:doc-text >> text:/二/"); await app.back(); }
      await app.waitUntil(() => !app.shows("id:unsaved"));
      expect(s.writes.length).toBe(1);
    });

  test("the rules lead to the permissions, and name no question as theirs", async () => {
    const s = server({ "policies/autonomy.md": { content: "# 自主\n\n先问。\n", version: 1, title: "自主" }, "policies/gates.md": { content: "# 门禁\n\n合并先问。\n", version: 1, title: "门禁" } },
      { status: { decisions: [{ id: "D-0001", kind: "decision", question: "周末的菜单用哪一个？", held: true }] } });
    const settings = { body: { current: {}, effective: { autonomy: "assisted", max_parallel: 2, routines: [] }, options: { clis: [], autonomy: ["assisted"] } } };
    const app = await at({ network: { ...s.network, [`GET ${URL}/api/settings`]: settings } as typeof s.network });
    await app.press("id:file-policies/gates.md");
    await app.waitFor("id:doc-text >> text:/合并先问/");
    expect(app.shows("id:doc-context")).toBe(false);
    await app.press("id:file-policies/autonomy.md");
    await app.press("id:doc-context >> text:权限");
    await app.waitFor("始终由你决定");
  });

  test("a task the status no longer holds is not marked as done", async () => {
    const s = server({ "knowledge/site.md": { content: "- 一\n", version: 1, title: "网站", used: ["T-0009", "T-0010", "T-0011"] } },
      { status: { active: [{ id: "T-0011", title: "在做的" }], recent: [{ id: "T-0010", title: "修好了", state: "done" }] } });
    const app = await at(s);
    await app.waitFor("id:doc-used");
    expect(["T-0009", "T-0010", "T-0011"].map((id) => app.shows(`id:used-${id} >> label:完成`))).toEqual([false, true, false]);
  });

  test("a phone's card about you follows the file, and is asked for again when it could not be read", async () => {
    const files: Record<string, Stored> = { "memory/owner.md": { content: "- 喜欢短句\n", version: 1, title: "关于我" } };
    const s = server(files), read = `GET ${URL}/api/files/read?*`, answer = s.network[read] as (r: { url: string }) => object;
    let down = true;
    const app = await at({ ...s, network: { ...s.network, [read]: (r: { url: string }) => (down ? { status: 503, body: {} } : answer(r)) } as typeof s.network }, { width: 390, height: 844, platform: "ios" });
    const again = async () => { await go(app, "today"); await enter(app); };
    await app.waitFor("id:file-memory/owner.md");
    down = false;
    await again();
    await app.waitFor("喜欢短句");
    files["memory/owner.md"] = { content: "- 喜欢长信\n", version: 2, title: "关于我" };
    await again();
    await app.waitFor("喜欢长信");
  });
});
