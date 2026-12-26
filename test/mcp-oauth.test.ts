import { describe, expect, test } from "bun:test";
import { type OAuthState, REFRESH_EARLY_MS, authorizeUrl, discover, freshTokens, pkceChallenge, register, resourceMetadataUrl, revoke, tokenRequest } from "../cloud/src/mcp-oauth";
import { type McpServer, claudeMcpConfig, oauthVar, usableMcp, withOAuth } from "../app/mcp-servers";

/** A fake MCP server + authorization server. */
function fakeNet(opts: { resourceScopes?: unknown; serverScopes?: string[]; revocation?: string } = {}) {
  const calls: { url: string; body?: string }[] = [];
  const f = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, body: init?.body ? String(init.body) : undefined });
    const j = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json" } });
    if (url === "https://mcp.example.com/mcp") return new Response("", { status: 401, headers: { "WWW-Authenticate": 'Bearer resource_metadata="https://mcp.example.com/.well-known/oauth-protected-resource/mcp"' } });
    if (url === "https://mcp.example.com/.well-known/oauth-protected-resource/mcp") return j({ resource: "https://mcp.example.com/mcp", authorization_servers: ["https://auth.example.com"], scopes_supported: opts.resourceScopes });
    if (url === "https://auth.example.com/.well-known/oauth-authorization-server") return j({ authorization_endpoint: "https://auth.example.com/authorize", token_endpoint: "https://auth.example.com/token", registration_endpoint: "https://auth.example.com/register", scopes_supported: opts.serverScopes ?? ["read"], revocation_endpoint: opts.revocation });
    if (url === "https://auth.example.com/register") return j({ client_id: "cid-1" }, 201);
    if (url === "https://auth.example.com/token") {
      const b = new URLSearchParams(String(init?.body));
      if (b.get("grant_type") === "authorization_code") return j({ access_token: "at-1", refresh_token: "rt-1", expires_in: 3600 });
      if (b.get("grant_type") === "refresh_token" && b.get("refresh_token") === "rt-1") return j({ access_token: "at-2", expires_in: 3600 });
      return j({ error: "invalid_grant" }, 400);
    }
    return new Response("", { status: 404 });
  }) as typeof fetch;
  return { f, calls };
}

describe("MCP OAuth", () => {
  test("revocation authenticates confidential clients and cancels even an error response body", async () => {
    let form: Record<string, string> = {}, cancelled = false;
    const f = async (_url: string, init: RequestInit) => {
      form = Object.fromEntries(new URLSearchParams(String(init.body)));
      return new Response(new ReadableStream({ cancel() { cancelled = true; } }), { status: 503 });
    };
    await revoke(f, {
      meta: { authorization_endpoint: "https://a/authorize", token_endpoint: "https://a/token", revocation_endpoint: "https://a/revoke" },
      client: { client_id: "client", client_secret: "secret+&" }, resource: "https://r/mcp",
      tokens: { access_token: "access", refresh_token: "refresh" },
    });
    expect(form).toEqual({ client_id: "client", client_secret: "secret+&", token: "refresh", token_type_hint: "refresh_token" });
    expect(cancelled).toBe(true);
  });

  test("requests only this resource's scopes when the issuer serves both desk and strategy", async () => {
    const revocation = "https://auth.example.com/revoke";
    const { f } = fakeNet({ resourceScopes: ["strategy"], serverScopes: ["desk", "strategy"], revocation });
    const found = (await discover(f, "https://mcp.example.com/mcp"))!;
    const url = authorizeUrl({ ...found, client: { client_id: "c" } }, "https://hub.example.com/callback", "state", "challenge");
    expect(new URL(url).searchParams.get("scope")).toBe("strategy");
    expect(found.meta.revocation_endpoint).toBe(revocation);
  });

  test("falls back to the issuer for empty or malformed resource scopes and ignores insecure revocation", async () => {
    for (const resourceScopes of [[], ["desk", 1], "desk"]) {
      const { f } = fakeNet({ resourceScopes, revocation: "http://auth.example.com/revoke" });
      const found = (await discover(f, "https://mcp.example.com/mcp"))!;
      expect(found.meta.scopes_supported).toEqual(["read"]);
      expect(found.meta.revocation_endpoint).toBeUndefined();
    }
  });

  test("discovers, registers, authorizes with PKCE and resource, exchanges and refreshes", async () => {
    const { f, calls } = fakeNet();
    const found = (await discover(f, "https://mcp.example.com/mcp"))!;
    expect(found.resource).toBe("https://mcp.example.com/mcp");
    expect(found.meta.token_endpoint).toBe("https://auth.example.com/token");
    const client = (await register(f, found.meta, "https://hub.example.com/api/mcp-oauth/callback"))!;
    expect(client.client_id).toBe("cid-1");
    const s: OAuthState = { ...found, client };
    const u = new URL(authorizeUrl(s, "https://hub.example.com/api/mcp-oauth/callback", "st", await pkceChallenge("v")));
    expect(u.searchParams.get("code_challenge_method")).toBe("S256");
    expect(u.searchParams.get("resource")).toBe("https://mcp.example.com/mcp");
    expect(u.searchParams.get("scope")).toBe("read");
    const now = 1_000_000;
    const t = (await tokenRequest(f, s, { grant_type: "authorization_code", code: "c", code_verifier: "v", redirect_uri: "x" }, now))!;
    expect(t).toEqual({ access_token: "at-1", refresh_token: "rt-1", expires_at: now + 3600_000, ttl_ms: 3600_000 });
    // fresh enough: handed out as is
    expect((await freshTokens(f, { ...s, tokens: t }, now)).changed).toBe(false);
    // ending soon: refreshed, refresh token kept when not rotated
    const soon = await freshTokens(f, { ...s, tokens: t }, t.expires_at! - REFRESH_EARLY_MS + 1);
    expect(soon.changed).toBe(true);
    expect(soon.tokens).toMatchObject({ access_token: "at-2", refresh_token: "rt-1" });
    expect(calls.some((c) => c.url.endsWith("/token") && c.body?.includes("resource="))).toBe(true);
  });

  test("a ten-minute token waits 400 seconds before refreshing and follows rotations", async () => {
    const s: OAuthState = { meta: { authorization_endpoint: "https://a/x", token_endpoint: "https://a/token" }, client: { client_id: "c" }, resource: "r" };
    let calls = 0;
    const f = async () => Response.json({ access_token: `at-${++calls}`, refresh_token: `rt-${calls}`, expires_in: 600 });
    s.tokens = (await tokenRequest(f, s, { grant_type: "authorization_code", code: "c" }, 0))!;
    expect(s.tokens).toMatchObject({ ttl_ms: 600_000, expires_at: 600_000 });
    for (const now of [0, 60_000, 399_999]) expect(await freshTokens(f, s, now)).toEqual({ tokens: s.tokens, changed: false });
    expect(calls).toBe(1);
    const fresh = await freshTokens(f, s, 400_000);
    expect(fresh).toEqual({ tokens: { access_token: "at-2", refresh_token: "rt-2", expires_at: 1_000_000, ttl_ms: 600_000 }, changed: true });
    expect(calls).toBe(2);
    // An older Worker did not save a lifetime. Its first refresh populates one.
    delete s.tokens.ttl_ms;
    expect((await freshTokens(f, s, 0)).tokens?.ttl_ms).toBe(600_000);
  });

  test("a new sign-in cannot borrow a previous grant's refresh token or store an invalid lifetime", async () => {
    const s: OAuthState = { meta: { authorization_endpoint: "https://a/x", token_endpoint: "https://a/token" }, client: { client_id: "c" }, resource: "r",
      tokens: { access_token: "previous", refresh_token: "old" } };
    for (const expires_in of [undefined, "600", 0, -1, Number.MAX_VALUE]) {
      const f = async () => Response.json({ access_token: "new", expires_in });
      const tokens = await tokenRequest(f, s, { grant_type: "authorization_code", code: "c" });
      expect(tokens?.access_token).toBe("new");
      expect(tokens?.refresh_token).toBeUndefined();
      expect(tokens?.ttl_ms).toBeUndefined();
    }
  });

  test("a rejected refresh grant is terminal, even if the access token has time left", async () => {
    const { f } = fakeNet();
    const s = { meta: { authorization_endpoint: "https://a/x", token_endpoint: "https://auth.example.com/token" }, client: { client_id: "c" }, resource: "r", tokens: { access_token: "old", refresh_token: "bad", expires_at: 10 } };
    expect(await freshTokens(f, s, 5)).toEqual({ tokens: undefined, changed: true, revoked: true });
    expect(await freshTokens(f, s, 20)).toEqual({ tokens: undefined, changed: true, revoked: true });
  });

  test("temporary failures preserve the grant but never hand out an expired access token", async () => {
    const s = { meta: { authorization_endpoint: "https://a/x", token_endpoint: "https://a/token" }, client: { client_id: "c" }, resource: "r", tokens: { access_token: "old", refresh_token: "rt", expires_at: 10 } };
    for (const reply of [
      () => Response.json({ error: "invalid_grant" }, { status: 503 }),
      () => Response.json({ error: "temporarily_unavailable" }, { status: 400 }),
      () => new Response("bad response", { status: 400 }),
      () => { throw new Error("network"); },
    ]) {
      const f = async () => reply();
      expect(await freshTokens(f, s, 5)).toEqual({ tokens: s.tokens, changed: false });
      expect(await freshTokens(f, s, 20)).toEqual({ tokens: null, changed: false });
    }
  });

  test("a server without OAuth metadata is not signed in to", async () => {
    const f = (async () => new Response("", { status: 404 })) as unknown as typeof fetch;
    expect(await discover(f, "https://plain.example.com/mcp")).toBeNull();
  });

  test("reads resource_metadata from WWW-Authenticate", () => {
    expect(resourceMetadataUrl('Bearer realm="x", resource_metadata="https://a/b"')).toBe("https://a/b");
    expect(resourceMetadataUrl(null)).toBeNull();
  });

  test("machines use the shared sign-in for remote servers without their own Authorization", () => {
    const list: McpServer[] = [
      { name: "linear", type: "http" as const, url: "https://mcp.linear.app/mcp", headers: {} },
      { name: "own", type: "http" as const, url: "https://x/mcp", headers: { Authorization: "Bearer ${OWN}" } },
    ];
    // not signed in: left as is (a server that needs sign-in then fails on its own, as before)
    expect(withOAuth(list, {})[0]!.headers).toEqual({});
    const env = { [oauthVar("linear")]: "tok", OWN: "o" };
    const used = usableMcp(withOAuth(list, env), env).use;
    expect(used[0]!.headers).toEqual({ Authorization: "Bearer ${NOOP_OAUTH_LINEAR}" });
    expect(used[1]!.headers).toEqual({ Authorization: "Bearer ${OWN}" });
    expect(JSON.parse(claudeMcpConfig(used, env)).mcpServers.linear.headers.Authorization).toBe("Bearer tok");
  });
});
