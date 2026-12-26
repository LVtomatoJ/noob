// Settings › Commands, MCP and keys, Slack and Discord.
import { describe, expect, open, test } from "nsh/test";
import { STORAGE, URL, go, hub } from "./testing";

const wide = { storage: STORAGE, width: 1200, height: 800, platform: "macos" as const };
describe("integrations", () => {
  const view = (commands: unknown[]) => ({
    current: { commands },
    effective: { autonomy: "onboarding", routines: [], max_parallel: 2 },
    options: { clis: [], autonomy: [] },
  });
  function server(puts: unknown[]) {
    let v = view([{ name: "日报", text: "把今天各项目的进展整理成日报发给我" }]);
    return {
      ...hub([]),
      [`GET ${URL}/api/secrets`]: { body: { secrets: [] } },
      [`GET ${URL}/api/settings`]: () => ({ body: v }),
      [`PUT ${URL}/api/settings`]: (r: { body?: string | null }) => {
        const patch = JSON.parse(r.body!);
        puts.push(patch);
        v = { ...v, current: { ...v.current, ...patch } };
        return { body: v };
      },
    };
  }

  test("settings adds, edits and deletes saved commands in an editor", async () => {
    const puts: unknown[] = [];
    const app = await open("./App.tsx", { ...wide, network: server(puts) });
    await go(app, "settings");
    await app.press("id:settings-tab-commands");
    await app.waitFor("id:command-row-日报");
    // new: a name taken by another command is refused
    await app.press("id:command-new");
    await app.waitFor("id:command-editor");
    await app.type("id:command-name", "/日报");
    await app.type("id:command-text", "整理本周进展\n按项目分段");
    await app.press("id:command-save");
    await app.waitFor("id:command-note");
    expect(puts.length).toBe(0);
    await app.clear("id:command-name");
    await app.type("id:command-name", "周报");
    await app.press("id:command-save");
    await app.waitUntil(() => puts.length === 1);
    expect(puts[0]).toEqual({ commands: [{ name: "日报", text: "把今天各项目的进展整理成日报发给我" }, { name: "周报", text: "整理本周进展\n按项目分段" }] });
    await app.waitUntil(() => !app.shows("id:command-editor"));
    // edit: renaming keeps its place
    await app.press("id:command-row-日报");
    expect(app.value("id:command-name")).toBe("日报");
    await app.clear("id:command-name");
    await app.type("id:command-name", "今日");
    await app.press("id:command-save");
    await app.waitUntil(() => puts.length === 2);
    expect(puts[1]).toEqual({ commands: [{ name: "今日", text: "把今天各项目的进展整理成日报发给我" }, { name: "周报", text: "整理本周进展\n按项目分段" }] });
    // delete
    await app.waitFor("id:command-row-周报");
    await app.press("id:command-row-周报");
    app.onDialog(() => "Cancel");
    await app.press("id:command-delete");
    await app.waitUntil(() => app.dialogs().length === 1);
    expect(puts.length).toBe(2);
    app.onDialog(() => "Delete");
    await app.press("id:command-delete");
    await app.waitUntil(() => puts.length === 3);
    expect(puts[2]).toEqual({ commands: [{ name: "今日", text: "把今天各项目的进展整理成日报发给我" }] });
  });

  test("a failed command save leaves the name and multiline text ready to retry", async () => {
    const puts: unknown[] = [];
    const app = await open("./App.tsx", { ...wide, network: {
      ...server(puts),
      [`PUT ${URL}/api/settings`]: (r: { body?: string | null }) => {
        const patch = JSON.parse(r.body!);
        puts.push(patch);
        return puts.length === 1 ? { status: 500 } : { body: view(patch.commands) };
      },
    } });
    await go(app, "settings");
    await app.press("id:settings-tab-commands");
    await app.press("id:command-new");
    await app.type("id:command-name", "/Update all machines");
    await app.type("id:command-text", "one\ntwo");
    await app.press("id:command-save");
    await app.waitFor("id:command-note");
    expect(puts.length).toBe(0);
    await app.clear("id:command-name");
    await app.type("id:command-name", "report");
    await app.press("id:command-save");
    await app.waitFor("id:command-note");
    expect(app.value("id:command-name")).toBe("report");
    expect(app.value("id:command-text")).toBe("one\ntwo");
    await app.press("id:command-save");
    await app.waitUntil(() => !app.shows("id:command-editor"));
    expect(puts.length).toBe(2);
    expect(puts[1]).toEqual(puts[0]);
  });
});
