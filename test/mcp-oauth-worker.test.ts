import { afterEach, expect, test } from "bun:test";
import type { OAuthState } from "../cloud/src/mcp-oauth";
import { localHub } from "./hub-local";

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

const grant: OAuthState = {
  meta: { authorization_endpoint: "https://auth.example/authorize", token_endpoint: "https://auth.example/token", revocation_endpoint: "https://auth.example/revoke" },
  resource: "https://strategy.example/mcp", client: { client_id: "client" },
  tokens: { access_token: "old-access", refresh_token: "old-refresh", expires_at: 1 },
};

const strategy = { name: "strategy", type: "http", url: grant.resource };
const signOutPath = "/api/mcp-oauth?name=strategy";

/** Run the real discovery and browser flow, with a controlled token and revocation endpoint. */
function issuer(token: (params: URLSearchParams) => Response | Promise<Response>, revoke = async (_params: URLSearchParams) => new Response(null)) {
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    if (url === grant.resource) return new Response(null, { status: 401 });
    if (url.includes("oauth-protected-resource")) return Response.json({ resource: grant.resource, authorization_servers: ["https://auth.example"] });
    if (url.includes("oauth-authorization-server")) return Response.json({ ...grant.meta, registration_endpoint: "https://auth.example/register" });
    if (url === "https://auth.example/register") return Response.json(grant.client);
    const body = new URLSearchParams(String(init.body));
    if (url === grant.meta.token_endpoint) return token(body);
    if (url === grant.meta.revocation_endpoint) return revoke(body);
    return new Response(null, { status: 404 });
  }) as typeof fetch;
}

async function startSignIn({ owner, hub }: Awaited<ReturnType<typeof localHub>>) {
  const start = await owner("/api/mcp-oauth/start", { body: { name: strategy.name } });
  expect(start.status).toBe(200);
  const auth = new URL(start.json.url);
  const url = new URL(auth.searchParams.get("redirect_uri")!);
  url.searchParams.set("state", auth.searchParams.get("state")!);
  return (code: string): Promise<Response> => {
    url.searchParams.set("code", code);
    return hub.fetch(new Request(url.href));
  };
}

test("concurrent machine reads exchange a rotating refresh token once and share the result", async () => {
  const { hub, machine } = await localHub();
  await hub.mcpOAuthWrite("tape-strategy", grant);
  const refreshes: string[] = [];
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    refreshes.push(`${url} ${new URLSearchParams(String(init.body)).get("refresh_token")}`);
    await Bun.sleep(10);
    return Response.json({ access_token: "live", refresh_token: "rotated", expires_in: 600 });
  }) as typeof fetch;
  const reads = await Promise.all(Array.from({ length: 8 }, () => machine("/api/secrets/values")));
  for (const r of [...reads, await machine("/api/secrets/values")]) expect(r.json.values).toEqual({ NOOP_OAUTH_TAPE_STRATEGY: "live" });
  expect(refreshes).toEqual(["https://auth.example/token old-refresh"]);
  expect((await hub.mcpOAuthRead("tape-strategy")).tokens).toMatchObject({ refresh_token: "rotated", ttl_ms: 600_000 });
});

test("refreshes are scoped to a server and a transient failure releases the lock", async () => {
  const { hub, machine } = await localHub();
  await hub.mcpOAuthWrite("strategy", grant);
  await hub.mcpOAuthWrite("desk", { ...grant, resource: "https://desk.example/mcp", tokens: { ...grant.tokens!, refresh_token: "desk-refresh" } });
  const calls: string[] = [];
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    const refresh = new URLSearchParams(String(init.body)).get("refresh_token")!;
    calls.push(refresh);
    if (refresh === "old-refresh" && calls.filter((t) => t === refresh).length === 1) return new Response(null, { status: 503 });
    return Response.json({ access_token: refresh === "desk-refresh" ? "desk-token" : "strategy-token", expires_in: 600 });
  }) as typeof fetch;
  const get = (name: string) => hub.mcpOAuthToken(name);
  expect(await Promise.all([get("strategy"), get("desk"), get("strategy")])).toEqual([null, "desk-token", null]);
  expect((await machine("/api/secrets/values")).json.values).toEqual({ NOOP_OAUTH_STRATEGY: "strategy-token", NOOP_OAUTH_DESK: "desk-token" });
  expect(calls.sort()).toEqual(["desk-refresh", "old-refresh", "old-refresh"]);
});

test("invalid_grant clears the sealed tokens, signs out the server and notifies the owner once", async () => {
  const { hub, machine, owner } = await localHub(":memory:", { HUB_LANG: "en" });
  await hub.mcpOAuthWrite("tape-strategy", grant);
  let calls = 0;
  globalThis.fetch = (async (_url: string) => {
    calls++;
    return Response.json({ error: "invalid_grant", error_description: "sensitive detail" }, { status: 400 });
  }) as typeof fetch;
  expect((await owner("/api/mcp-oauth")).json.servers[0].signed_in).toBe(true);
  for (let i = 0; i < 2; i++) expect((await machine("/api/secrets/values")).json.values).toEqual({});
  expect(calls).toBe(1);
  expect((await hub.mcpOAuthRead("tape-strategy")).tokens).toBeUndefined();
  expect((await owner("/api/mcp-oauth")).json.servers[0]).toMatchObject({ signed_in: false, renewable: false });
  const events = (await owner("/api/feed")).json.events;
  expect(events).toHaveLength(1);
  expect(events[0]).toMatchObject({ from: "hub", kind: "notice" });
  expect(events[0].text).toMatch(/tape-strategy.*sign in/i);
  expect(JSON.stringify(events)).not.toMatch(/old-access|old-refresh|sensitive detail/);
});

test("the sign-in list exposes only the three display claims in a JWT and tolerates opaque tokens", async () => {
  const { hub, owner } = await localHub();
  const claims = { sub: "交易员/🛰️", scope: "strategy", client_id: "jwt-client" };
  const jwt = (data: object) => `e30.${Buffer.from(JSON.stringify(data)).toString("base64url")}.signature`;
  const access = jwt({ ...claims, email: "private@example.com", extra: "sensitive detail" });
  const list = async (access_token: string) => {
    await hub.mcpOAuthWrite("strategy", { ...grant, tokens: { access_token, refresh_token: "private-refresh" } });
    return (await owner("/api/mcp-oauth")).json.servers[0];
  };
  const info = await list(access);
  expect(info).toEqual({ name: "strategy", signed_in: true, renewable: true, updated: expect.any(String), ...claims });
  expect(JSON.stringify(info)).not.toContain(access);
  for (const token of ["opaque", "x.%.y", "x.YQ.y", jwt({ sub: { hidden: "no" }, scope: [], client_id: 2 })]) {
    expect(await list(token)).toEqual({ name: "strategy", signed_in: true, renewable: true, updated: expect.any(String) });
  }
});

test("only the owner can sign out, and local sign-out succeeds even when revocation is offline", async () => {
  const { hub, owner, machine } = await localHub();
  const requests: Request[] = [];
  globalThis.fetch = (async (url: string, init: RequestInit): Promise<Response> => {
    requests.push(new Request(url, init));
    throw new Error("offline");
  }) as typeof fetch;
  await hub.mcpOAuthWrite("strategy", grant);
  const path = "/api/mcp-oauth?name=strategy";
  expect((await machine(path, { method: "DELETE" })).status).toBe(403);
  expect(requests).toHaveLength(0);
  expect((await owner(path, { method: "DELETE" })).json.servers).toEqual([]);
  expect(requests).toHaveLength(1);
  const [r] = requests;
  expect(r.url).toBe(grant.meta.revocation_endpoint!);
  expect(r.method).toBe("POST");
  expect(r.headers.get("content-type")).toContain("application/x-www-form-urlencoded");
  expect(Object.fromEntries(new URLSearchParams(await r.text()))).toEqual({ client_id: "client", token: "old-refresh", token_type_hint: "refresh_token" });
  expect(r.redirect).toBe("manual");
  expect((await machine("/api/secrets/values")).json.values).toEqual({});
  // Older rows, non-HTTPS endpoints and access-only grants offer no way to revoke a refresh token.
  for (const state of [
    { ...grant, meta: { ...grant.meta, revocation_endpoint: undefined } },
    { ...grant, meta: { ...grant.meta, revocation_endpoint: "http://auth.example/revoke" } },
    { ...grant, tokens: { access_token: "only" } },
  ]) {
    await hub.mcpOAuthWrite("strategy", state);
    expect((await owner(path, { method: "DELETE" })).json.servers).toEqual([]);
  }
  expect(requests).toHaveLength(1);
});

for (const status of [200, 400, 503]) test(`a refresh finishing with ${status} during revocation returns no token or notice`, async () => {
  const { hub, owner, machine } = await localHub();
  // The old access token still works, so a transient failure would normally fall back to it.
  await hub.mcpOAuthWrite("strategy", { ...grant, tokens: { ...grant.tokens!, expires_at: Date.now() + 120_000 } });
  const refreshing = Promise.withResolvers<void>(), finish = Promise.withResolvers<Response>();
  const revoking = Promise.withResolvers<void>(), release = Promise.withResolvers<Response>();
  const revoked: string[] = [];
  issuer(() => { refreshing.resolve(); return finish.promise; }, (body) => {
    revoked.push(body.get("token")!);
    revoking.resolve();
    return release.promise;
  });
  const read = machine("/api/secrets/values");
  await refreshing.promise;
  const signOut = owner(signOutPath, { method: "DELETE" });
  await revoking.promise;
  try {
    finish.resolve(Response.json(status === 200 ? { access_token: "late", refresh_token: "rotated", expires_in: 600 } : { error: "invalid_grant" }, { status }));
    expect((await read).json.values).toEqual({});
    expect(revoked).toEqual(status === 200 ? ["old-refresh", "rotated"] : ["old-refresh"]);
    expect((await owner("/api/feed")).json.events).toHaveLength(0);
    expect((await owner("/api/mcp-oauth")).json.servers).toEqual([]);
  } finally {
    release.resolve(new Response(null));
    await signOut;
  }
});

test("slow revocation cancels pending and in-flight callbacks and leaves a rapid new sign-in intact", async () => {
  const ctx = await localHub();
  const { hub, owner, machine } = ctx;
  hub.set("settings", { current: { mcp_servers: [strategy] } });
  await hub.mcpOAuthWrite("strategy", grant);
  const exchanging = Promise.withResolvers<void>(), finish = Promise.withResolvers<Response>();
  const revoking = Promise.withResolvers<void>(), release = Promise.withResolvers<Response>();
  const codes: string[] = [], revoked: string[] = [];
  issuer((body) => {
    const code = body.get("code")!;
    codes.push(code);
    if (code === "old") { exchanging.resolve(); return finish.promise; }
    return Response.json({ access_token: code, refresh_token: "new-refresh", expires_in: 600 });
  }, (body) => { revoked.push(body.get("token")!); revoking.resolve(); return release.promise; });
  const old = await startSignIn(ctx), pending = await startSignIn(ctx);
  const callback = old("old");
  await exchanging.promise;
  const signOut = owner(signOutPath, { method: "DELETE" });
  await revoking.promise;
  try {
    finish.resolve(Response.json({ access_token: "late", refresh_token: "late-refresh" }));
    expect((await callback).status).toBe(400);
    const current = await startSignIn(ctx);
    expect((await pending("stale")).status).toBe(400);
    expect((await current("new")).status).toBe(200);
    expect(codes).toEqual(["old", "new"]);
    expect(revoked).toEqual(["old-refresh", "late-refresh"]);
  } finally {
    release.resolve(new Response(null));
    await signOut;
  }
  expect((await machine("/api/secrets/values")).json.values).toEqual({ NOOP_OAUTH_STRATEGY: "new" });
});

test("an old refresh finishing after a new sign-in cannot revoke it or release its refresh lock", async () => {
  const ctx = await localHub();
  const { hub, owner } = ctx;
  hub.set("settings", { current: { mcp_servers: [strategy] } });
  await hub.mcpOAuthWrite("strategy", grant);
  const oldStarted = Promise.withResolvers<void>(), old = Promise.withResolvers<Response>();
  const newStarted = Promise.withResolvers<void>(), current = Promise.withResolvers<Response>();
  const refreshes: string[] = [], revoked: string[] = [];
  issuer((body) => {
    if (body.get("grant_type") === "authorization_code") return Response.json({ access_token: "new", refresh_token: "new-refresh", expires_in: 0 });
    const token = body.get("refresh_token")!;
    refreshes.push(token);
    if (token === "old-refresh") { oldStarted.resolve(); return old.promise; }
    newStarted.resolve();
    return current.promise;
  }, async (body) => { revoked.push(body.get("token")!); return new Response(null); });
  const first = hub.mcpOAuthToken("strategy");
  await oldStarted.promise;
  await owner(signOutPath, { method: "DELETE" });
  const callback = await startSignIn(ctx);
  expect((await callback("new")).status).toBe(200);
  const second = hub.mcpOAuthToken("strategy");
  await newStarted.promise;
  old.resolve(Response.json({ access_token: "late", refresh_token: "late-refresh" }));
  expect(await first).toBeNull();
  const third = hub.mcpOAuthToken("strategy");
  current.resolve(Response.json({ access_token: "live", refresh_token: "rotated", expires_in: 600 }));
  expect(await Promise.all([second, third])).toEqual(["live", "live"]);
  expect(refreshes).toEqual(["old-refresh", "new-refresh"]);
  expect(revoked).toEqual(["old-refresh"]);
});

test("starting sign-in during a rotation keeps the successor grant if the browser never finishes", async () => {
  const ctx = await localHub();
  const { hub, machine } = ctx;
  hub.set("settings", { current: { mcp_servers: [strategy] } });
  await hub.mcpOAuthWrite("strategy", grant);
  const refreshing = Promise.withResolvers<void>(), finish = Promise.withResolvers<Response>();
  const refreshes: string[] = [];
  issuer((body) => {
    refreshes.push(body.get("refresh_token")!);
    refreshing.resolve();
    return finish.promise;
  });
  const read = machine("/api/secrets/values");
  await refreshing.promise;
  const start = startSignIn(ctx);
  // Give discovery a chance to finish while the old token is still at the issuer.
  await Bun.sleep(10);
  finish.resolve(Response.json({ access_token: "live", refresh_token: "rotated", expires_in: 600 }));
  await start;
  expect((await read).json.values).toEqual({ NOOP_OAUTH_STRATEGY: "live" });
  expect((await hub.mcpOAuthRead("strategy")).tokens.refresh_token).toBe("rotated");
  expect((await machine("/api/secrets/values")).json.values).toEqual({ NOOP_OAUTH_STRATEGY: "live" });
  expect(refreshes).toEqual(["old-refresh"]);
});

for (const change of ["an address edit", "a rotation"]) test(`${change} during registration prevents a stale sign-in write`, async () => {
  const { hub, owner, machine } = await localHub();
  hub.set("settings", { current: { mcp_servers: [strategy] } });
  const oldEndpoint = "https://auth.example/previous-token";
  if (change === "a rotation") await hub.mcpOAuthWrite("strategy", { ...grant, meta: { ...grant.meta, token_endpoint: oldEndpoint } });
  const registering = Promise.withResolvers<void>(), finish = Promise.withResolvers<Response>();
  issuer(() => new Response(null, { status: 400 }));
  const discover = globalThis.fetch;
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    if (url === "https://auth.example/register") { registering.resolve(); return finish.promise; }
    if (url === oldEndpoint) return Response.json({ access_token: "live", refresh_token: "rotated", expires_in: 600 });
    return discover(url, init);
  }) as typeof fetch;
  const start = owner("/api/mcp-oauth/start", { body: { name: "strategy" } });
  await registering.promise;
  if (change === "a rotation") expect((await machine("/api/secrets/values")).json.values).toEqual({ NOOP_OAUTH_STRATEGY: "live" });
  else await owner("/api/settings", { method: "PUT", body: { mcp_servers: [{ ...strategy, url: "https://desk.example/mcp" }] } });
  finish.resolve(Response.json(grant.client));
  expect((await start).status).toBe(409);
  if (change === "a rotation") expect((await hub.mcpOAuthRead("strategy")).tokens.refresh_token).toBe("rotated");
  else expect((await owner("/api/mcp-oauth")).json.servers).toEqual([]);
});

test("settings invalidate only changed endpoints, removed servers and entries that switch authentication", async () => {
  const keep = { ...strategy, name: "keep", url: "https://keep.example/mcp" };
  for (const replacement of [
    [{ ...strategy, url: "https://desk.example/mcp" }], [],
    [{ ...strategy, headers: { aUthorization: "Bearer ${OWN}" } }],
    [{ name: strategy.name, type: "stdio", command: "local" }],
  ]) {
    const ctx = await localHub();
    const { hub, machine, owner } = ctx;
    hub.set("settings", { current: { mcp_servers: [strategy, keep] } });
    await hub.mcpOAuthWrite("strategy", grant);
    await hub.mcpOAuthWrite("keep", { ...grant, resource: keep.url, tokens: { access_token: "keep-access", refresh_token: "keep-refresh" } });
    const revoked: string[] = [];
    issuer(() => Response.json({ access_token: "unexpected" }), async (body) => {
      revoked.push(body.get("token")!);
      throw new Error("offline");
    });
    const callback = await startSignIn(ctx);
    const put = (body: object) => owner("/api/settings", { method: "PUT", body });
    await put({ media_days: 14 });
    expect(revoked).toEqual([]);
    expect((await put({ mcp_servers: [...replacement, { ...keep, enabled: false, headers: { "X-Team": "a" } }] })).status).toBe(200);
    expect(revoked).toEqual(["old-refresh"]);
    expect((await callback("stale")).status).toBe(400);
    expect((await machine("/api/secrets/values")).json.values).toEqual({ NOOP_OAUTH_KEEP: "keep-access" });
    expect((await owner("/api/mcp-oauth")).json.servers).toEqual([expect.objectContaining({ name: "keep", signed_in: true })]);
  }
});

test("a new resource on the same issuer never inherits the old grant, even during sign-in", async () => {
  const { hub, owner } = await localHub();
  const resource = "https://desk.example/mcp";
  hub.set("settings", { current: { mcp_servers: [{ name: "tape", type: "http", url: resource }] } });
  await hub.mcpOAuthWrite("tape", grant);
  const exchangeStarted = Promise.withResolvers<void>(), finish = Promise.withResolvers<Response>();
  globalThis.fetch = (async (url: string) => {
    if (url === resource) return new Response(null, { status: 401 });
    if (url.includes("oauth-protected-resource")) return Response.json({ resource, authorization_servers: ["https://auth.example"], scopes_supported: ["desk"] });
    if (url.includes("oauth-authorization-server")) return Response.json({ ...grant.meta, scopes_supported: ["desk", "strategy"] });
    if (url === grant.meta.token_endpoint) { exchangeStarted.resolve(); return finish.promise; }
    return new Response(null, { status: 404 });
  }) as typeof fetch;
  const start = await owner("/api/mcp-oauth/start", { body: { name: "tape" } });
  const auth = new URL(start.json.url);
  expect(auth.searchParams.get("scope")).toBe("desk");
  expect((await hub.mcpOAuthRead("tape")).tokens).toBeUndefined();
  const url = new URL(auth.searchParams.get("redirect_uri")!);
  url.searchParams.set("state", auth.searchParams.get("state")!);
  url.searchParams.set("code", "temporary");
  const callback = hub.fetch(new Request(url.href));
  await exchangeStarted.promise;
  expect((await owner("/api/mcp-oauth?name=tape", { method: "DELETE" })).json.servers).toEqual([]);
  finish.resolve(Response.json({ access_token: "late", refresh_token: "new", expires_in: 600 }));
  expect((await callback).status).toBe(400);
  expect((await owner("/api/mcp-oauth")).json.servers).toEqual([]);
});
