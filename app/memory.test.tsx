// The shared files: rules, memory, precedents.
import { describe, expect, open, test } from "nsh/test";
import { URL, STORAGE, hub } from "./testing";

describe("rules and memory", () => {
  const enc = encodeURIComponent;
  const day = "2026-10-30T08:00:00.000Z";
  const files: Record<string, unknown[]> = {
    "policies/": [{ path: "policies/fleet.md", size: 10, updated: day }, { path: "policies/projects/app.md", size: 10, updated: day }],
    "memory/": [{ path: "memory/owner.md", size: 10, updated: day }, { path: "memory/archive/taste-2026-11-27.md", size: 10, updated: day }, { path: "memory/principles-archive.md", size: 10, updated: day }],
    "agents/": [{ path: "agents/dev/profile.md", size: 1, updated: day }, { path: "agents/dev/memory.md", size: 1, updated: day }, { path: "agents/dev/notes.txt", size: 1, updated: day }],
    "decisions/closed/": [],
  };
  // 22 precedents, D-0001 oldest … D-0022 newest; a P- batch answered last must sort first, not by name
  const precedentList = [
    ...Array.from({ length: 21 }, (_, i) => ({ path: `decisions/closed/D-${String(i + 1).padStart(4, "0")}.md`, size: 1, updated: `2026-10-${String(i + 1).padStart(2, "0")}T08:00:00.000Z` })),
    { path: "decisions/closed/P-0001.md", size: 1, updated: "2026-10-29T08:00:00.000Z" },
  ];
  const docs: Record<string, string> = {
    "policies/fleet.md": "---\nid: fleet\n---\n# 全队规则\n\n- 先写测试再改代码",
    "agents/dev/profile.md": "# dev 的档案\n\n负责前端",
  };
  function rulesServer(reads: string[]) {
    const routes: Record<string, any> = { ...hub([]) };
    for (const [pre, list] of Object.entries(files)) routes[`GET ${URL}/api/files/list?prefix=${enc(pre)}`] = { body: { files: list } };
    for (const [p, content] of Object.entries(docs)) {
      routes[`GET ${URL}/api/files/read?path=${enc(p)}`] = () => {
        reads.push(p);
        return { body: { path: p, content, size: content.length, updated: day, version: 1 } };
      };
    }
    return routes;
  }

  test("desktop: the account menu opens the grouped list; an item renders its markdown", async () => {
    const reads: string[] = [];
    const app = await open("./App.tsx", { storage: STORAGE, width: 1200, height: 800, platform: "macos", network: rulesServer(reads) });
    await app.waitFor("id:composer");
    await app.press("id:user-menu");
    await app.press("id:menu-memory");
    await app.waitFor("id:rules-policies");
    for (const t of ["Rules", "My preferences", "Agents", "Precedents", "fleet", "projects/app", "owner", "dev · Profile", "dev · Memory", "Nothing yet"]) expect(app.shows(`id:rules >> text:${t}`)).toBe(true);
    expect(app.shows("text:notes")).toBe(false);
    await app.press("id:rule-policies/fleet.md");
    await app.waitFor("全队规则");
    expect(app.shows("text:先写测试再改代码")).toBe(true);
    expect(app.shows("text:id: fleet")).toBe(false);
    expect(reads).toEqual(["policies/fleet.md"]);
    await app.press("label:Back to Memory");
    await app.waitFor("id:rules");
  });

  test("archived memory and older precedents stay folded until asked for", async () => {
    const app = await open("./App.tsx", {
      storage: STORAGE, width: 1200, height: 800, platform: "macos",
      network: { ...rulesServer([]), [`GET ${URL}/api/files/list?prefix=${enc("decisions/closed/")}`]: { body: { files: precedentList } } },
    });
    await app.waitFor("id:composer");
    await app.press("id:user-menu");
    await app.press("id:menu-memory");
    await app.waitFor("id:rules-decisions");
    expect(app.shows("id:rule-memory/owner.md")).toBe(true);
    expect(app.shows("id:rule-memory/archive/taste-2026-11-27.md")).toBe(false);
    expect(app.shows("id:rule-memory/principles-archive.md")).toBe(false);
    expect(app.shows("id:rules-more-memory >> text:Archived (2)")).toBe(true);
    expect(app.shows("id:rules-more-policies")).toBe(false);
    // newest 20 shown, newest first; the 2 oldest folded
    expect(app.shows("id:rule-decisions/closed/P-0001.md")).toBe(true);
    expect(app.shows("id:rule-decisions/closed/D-0003.md")).toBe(true);
    expect(app.shows("id:rule-decisions/closed/D-0002.md")).toBe(false);
    expect(app.shows("id:rule-decisions/closed/D-0001.md")).toBe(false);
    expect(app.shows("id:rules-more-decisions >> text:2 older")).toBe(true);
    await app.press("id:rules-more-memory");
    await app.waitFor("id:rule-memory/archive/taste-2026-11-27.md");
    expect(app.shows("id:rule-memory/principles-archive.md")).toBe(true);
    expect(app.shows("id:rule-decisions/closed/D-0001.md")).toBe(false);
    await app.press("id:rules-more-decisions");
    await app.waitFor("id:rule-decisions/closed/D-0001.md");
    await app.press("id:rules-more-memory");
    await app.waitUntil(() => !app.shows("id:rule-memory/archive/taste-2026-11-27.md"));
  });

  test("phone: settings opens the list; an agent's profile pushes a page; back walks down", async () => {
    const reads: string[] = [];
    const view = { current: {}, effective: { agents: [], autonomy: "onboarding", routines: [], max_parallel: 2 }, options: { clis: [], autonomy: [] } };
    const app = await open("./App.tsx", {
      storage: { ...STORAGE, "hub.notifyAsked": "1" }, width: 390, height: 844, platform: "ios",
      network: { ...rulesServer(reads), [`GET ${URL}/api/settings`]: { body: view } },
    });
    await app.waitFor("id:composer");
    await app.press("id:settings-top");
    await app.waitFor("id:phone-settings");
    await app.press("id:settings-rules");
    await app.waitFor("id:rules-agents");
    await app.press("id:rule-agents/dev/profile.md");
    await app.waitFor("负责前端");
    await app.back();
    await app.waitUntil(() => !app.shows("id:rule-doc"));
    expect(app.shows("id:rules")).toBe(true);
    await app.back();
    await app.waitFor("id:phone-settings");
  });
});
