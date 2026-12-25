// The knowledge page's long lists; the rest of the page is in knowledge-page.test.tsx.
import { describe, expect, open, test } from "nsh/test";
import { URL, STORAGE, hub } from "./testing";

describe("rules and memory", () => {
  const day = "2026-10-30T08:00:00.000Z";
  const files: Record<string, { path: string; size: number; updated: string }[]> = {
    "policies/": [{ path: "policies/fleet.md", size: 10, updated: day }],
    "agents/": [{ path: "agents/dev/memory.md", size: 1, updated: day }, { path: "agents/dev/notes.txt", size: 1, updated: day }],
    // 22 precedents, D-0001 oldest … D-0021 newest; a P- batch answered last must sort first, not by name
    "decisions/closed/": [
      ...Array.from({ length: 21 }, (_, i) => ({ path: `decisions/closed/D-${String(i + 1).padStart(4, "0")}.md`, size: 1, updated: `2026-10-${String(i + 1).padStart(2, "0")}T08:00:00.000Z` })),
      { path: "decisions/closed/P-0001.md", size: 1, updated: "2026-10-29T08:00:00.000Z" },
    ],
  };
  const server = (reads: string[]) => ({
    ...hub([]),
    [`GET ${URL}/api/files/list?*`]: (r: { url: string }) => ({ body: { files: files[decodeURIComponent(r.url.split("prefix=")[1])] ?? [] } }),
    [`GET ${URL}/api/files/read?*`]: (r: { url: string }) => {
      const path = decodeURIComponent(r.url.split("path=")[1]);
      reads.push(path);
      return { body: { path, content: "# Fleet rules\n\n- Tests come first", version: 1, updated: day } };
    },
  });

  test("older precedents stay folded until asked for, newest first by date; only Markdown is listed, and read once opened", async () => {
    const reads: string[] = [];
    const app = await open("./App.tsx", { storage: STORAGE, width: 1200, height: 1500, platform: "macos", network: server(reads) });
    await app.press("id:nav-knowledge");
    await app.waitFor("id:group-decisions");
    expect(app.shows("id:group-owner >> text:Nothing yet.")).toBe(true);
    // the newest 20 shown, the 2 oldest folded
    expect(app.layout("id:file-decisions/closed/P-0001.md")!.y).toBeLessThan(app.layout("id:file-decisions/closed/D-0021.md")!.y);
    expect(app.shows("id:file-decisions/closed/D-0003.md")).toBe(true);
    expect(app.shows("id:file-decisions/closed/D-0002.md")).toBe(false);
    expect(app.shows("id:file-decisions/closed/D-0001.md")).toBe(false);
    expect(app.shows("id:older-decisions >> text:2 older")).toBe(true);
    expect(app.shows("id:older-policies")).toBe(false); // nothing older: nothing to unfold
    await app.press("id:older-decisions");
    await app.waitFor("id:file-decisions/closed/D-0001.md");
    expect(app.shows("id:file-agents/dev/memory.md")).toBe(false); // each group unfolds on its own
    await app.press("id:older-decisions");
    await app.waitUntil(() => !app.shows("id:file-decisions/closed/D-0001.md"));
    await app.press("id:older-roles");
    await app.waitFor("id:file-agents/dev/memory.md");
    expect(app.shows("id:file-agents/dev/notes.txt")).toBe(false);
    expect(reads).toEqual([]);
    await app.press("id:file-policies/fleet.md");
    await app.waitFor("Tests come first");
    expect(reads).toEqual(["policies/fleet.md"]);
  });
});
