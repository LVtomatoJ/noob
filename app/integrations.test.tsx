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

  test("settings adds and toggles shared MCP servers, refusing literal keys", async () => {
    const puts: any[] = [];
    const app = await open("./App.tsx", { ...wide, network: server(puts) });
    await go(app, "settings");
    await app.press("id:settings-tab-mcp");
    await app.press("id:mcp-new");
    await app.waitFor("id:mcp-editor");
    await app.type("id:mcp-name", "github");
    await app.type("id:mcp-command", "npx -y @modelcontextprotocol/server-github");
    await app.type("id:mcp-env", "GITHUB_PERSONAL_ACCESS_TOKEN=ghp_abcdefghijklmnopqrstuvwxyz0123");
    await app.press("id:mcp-save");
    await app.waitFor("id:mcp-note");
    expect(puts.length).toBe(0);
    await app.clear("id:mcp-env");
    await app.type("id:mcp-env", "GITHUB_PERSONAL_ACCESS_TOKEN=${GITHUB_TOKEN}");
    await app.press("id:mcp-save");
    await app.waitUntil(() => puts.length === 1);
    expect(puts[0]).toEqual({ mcp_servers: [{ name: "github", type: "stdio", enabled: true, command: "npx", args: ["-y", "@modelcontextprotocol/server-github"], env: { GITHUB_PERSONAL_ACCESS_TOKEN: "${GITHUB_TOKEN}" } }] });
    await app.waitFor("id:mcp-row-github");
    await app.waitFor("id:mcp-missing-github");
    expect(app.shows("text:/GITHUB_TOKEN/")).toBe(true);
    await app.press("id:mcp-enabled-github");
    await app.waitUntil(() => puts.length === 2);
    expect(puts[1].mcp_servers[0].enabled).toBe(false);
  });

  test("settings signs a remote MCP server in once and out again", async () => {
    const puts: any[] = [];
    let servers: { name: string; signed_in: boolean; renewable: boolean }[] = [];
    const starts: any[] = [];
    const app = await open("./App.tsx", { ...wide, network: {
      ...server(puts),
      [`GET ${URL}/api/mcp-oauth`]: () => ({ body: { servers } }),
      [`POST ${URL}/api/mcp-oauth/start`]: (r: { body?: string | null }) => {
        starts.push(JSON.parse(r.body!));
        servers = [{ name: "linear", signed_in: true, renewable: true }]; // as if the browser finished at once
        return { body: { url: "https://auth.example.com/authorize?state=x" } };
      },
      [`DELETE ${URL}/api/mcp-oauth?name=linear`]: () => { servers = []; return { body: { servers } }; },
    } });
    await go(app, "settings");
    await app.press("id:settings-tab-mcp");
    await app.press("id:mcp-new");
    await app.waitFor("id:mcp-editor");
    await app.type("id:mcp-name", "linear");
    await app.press("text:Remote (HTTP)");
    await app.type("id:mcp-url", "https://mcp.linear.app/mcp");
    await app.press("id:mcp-save");
    await app.waitUntil(() => puts.length === 1);
    await app.press("id:mcp-signin-linear");
    await app.waitUntil(() => starts.length === 1);
    expect(starts[0]).toEqual({ name: "linear" });
    await app.waitFor("id:mcp-signout-linear");
    await app.press("id:mcp-signout-linear");
    await app.waitFor("id:mcp-signin-linear");
  });

  test("editing a signed-in MCP address offers sign-in again without reopening settings", async () => {
    const puts: any[] = [];
    const app = await open("./App.tsx", { ...wide, network: {
      ...server(puts),
      [`GET ${URL}/api/settings`]: () => ({ body: { ...view([]), current: { mcp_servers: [{ name: "tape", type: "http", url: "https://strategy.example/mcp" }] } } }),
      [`GET ${URL}/api/mcp-oauth`]: () => ({ body: { servers: puts.length ? [] : [{ name: "tape", signed_in: true, renewable: true }] } }),
    } });
    await go(app, "settings");
    await app.press("id:settings-tab-mcp");
    await app.waitFor("id:mcp-signout-tape");
    await app.press("id:mcp-edit-tape");
    await app.waitFor("id:mcp-editor");
    await app.clear("id:mcp-url");
    await app.type("id:mcp-url", "https://desk.example/mcp");
    await app.press("id:mcp-save");
    await app.waitUntil(() => puts.length === 1);
    await app.waitFor("id:mcp-signin-tape");
    expect(app.shows("id:mcp-signout-tape")).toBe(false);
  });

  test("settings adds, replaces and deletes shared keys without ever showing a value", async () => {
    const puts: any[] = [];
    const sent: any[] = [];
    let keys: { name: string; updated: string }[] = [];
    const app = await open("./App.tsx", { ...wide, network: {
      ...server(puts),
      [`GET ${URL}/api/secrets`]: () => ({ body: { secrets: keys } }),
      [`PUT ${URL}/api/secrets`]: (r: { body?: string | null }) => {
        const b = JSON.parse(r.body!); sent.push(b);
        keys = keys.filter((k) => k.name !== b.name);
        if (b.value) keys.push({ name: b.name, updated: "2026-11-17T00:00:00Z" });
        return { body: { secrets: keys } };
      },
    } });
    await go(app, "settings");
    await app.press("id:settings-tab-mcp");
    await app.press("id:secret-new");
    await app.waitFor("id:secret-editor");
    await app.type("id:secret-name", "GITHUB_TOKEN");
    await app.type("id:secret-value", "ghp_live_value");
    await app.press("id:secret-save");
    await app.waitUntil(() => sent.length === 1);
    expect(sent[0]).toEqual({ name: "GITHUB_TOKEN", value: "ghp_live_value" });
    await app.waitFor("id:secret-row-GITHUB_TOKEN");
    expect(app.shows("text:ghp_live_value")).toBe(false);
    await app.press("id:secret-row-GITHUB_TOKEN"); // the whole row opens the editor
    expect(app.value("id:secret-value")).toBe("");
    await app.type("id:secret-value", "replacement");
    app.onDialog(() => "Cancel");
    await app.press("id:secret-save");
    await app.waitUntil(() => app.dialogs().length === 1);
    expect(sent.length).toBe(1);
    app.onDialog(() => "Replace");
    await app.press("id:secret-save");
    await app.waitUntil(() => sent.length === 2 && !app.shows("id:secret-editor"));
    expect(sent[1]).toEqual({ name: "GITHUB_TOKEN", value: "replacement" });
    expect(app.shows("text:replacement")).toBe(false);
    await app.press("id:secret-row-GITHUB_TOKEN");
    expect(app.value("id:secret-value")).toBe("");
    app.onDialog(() => "Delete");
    await app.press("id:secret-delete");
    await app.waitUntil(() => sent.length === 3);
    expect(sent[2]).toEqual({ name: "GITHUB_TOKEN", value: null });
    // AI accounts live in their own tab, not under MCP
    await app.press("id:settings-tab-claude");
    expect(app.count("id:secret-row-GITHUB_TOKEN")).toBe(0);
    // no fixed Claude login / API Key / Base URL rows: an account is added like any other, Codex sits beside it
    expect(app.count("id:account-api")).toBe(0);
    await app.waitFor("id:account-codex.default");
    await app.press("id:account-new");
    await app.waitFor("id:account-editor");
    await app.type("id:account-name", "gateway");
    await app.press("text:Claude API Key");
    await app.type("id:account-key", "sk-ant-live");
    await app.type("id:account-base", "https://gw.example.com");
    await app.press("id:account-save");
    await app.waitUntil(() => sent.length === 5);
    expect(sent.slice(3)).toEqual([{ name: "CLAUDE_ACCOUNT_GATEWAY_API_KEY", value: "sk-ant-live" }, { name: "CLAUDE_ACCOUNT_GATEWAY_BASE_URL", value: "https://gw.example.com" }]);
    await app.waitFor("id:account-gateway");
    expect(app.count("id:secret-row-CLAUDE_ACCOUNT_GATEWAY_API_KEY")).toBe(0);
  });

  test("a short literal authorization header is refused, and an HTTP save never includes the command draft", async () => {
    const puts: unknown[] = [];
    const app = await open("./App.tsx", { ...wide, network: server(puts) });
    await go(app, "settings");
    await app.press("id:settings-tab-mcp");
    await app.press("id:mcp-new");
    await app.type("id:mcp-name", "docs");
    await app.type("id:mcp-command", "local-only");
    await app.type("id:mcp-env", "API_KEY=local-only");
    await app.press("text:Remote (HTTP)");
    await app.type("id:mcp-url", "https://docs.example.com/mcp");
    await app.type("id:mcp-headers", "Authorization: Bearer short");
    await app.press("id:mcp-save");
    await app.waitFor("id:mcp-note");
    expect(puts.length).toBe(0);
    await app.clear("id:mcp-headers");
    await app.type("id:mcp-headers", "Authorization: Bearer ${DOCS_TOKEN}");
    await app.press("id:mcp-save");
    await app.waitFor("id:mcp-missing-docs");
    expect(puts).toEqual([{ mcp_servers: [{ name: "docs", enabled: true, type: "http", url: "https://docs.example.com/mcp", headers: { Authorization: "Bearer ${DOCS_TOKEN}" } }] }]);
    expect(app.shows("id:mcp-signin-docs")).toBe(false);
    await app.press("id:mcp-edit-docs");
    app.onDialog(() => "Delete");
    await app.press("id:mcp-delete");
    await app.waitUntil(() => puts.length === 2);
    expect(puts[1]).toEqual({ mcp_servers: [] });
  });
});
