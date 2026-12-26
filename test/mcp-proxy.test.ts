import { afterEach, expect, setSystemTime, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HOME_DIR } from "../src/core";
import { startMcpProxy } from "../src/mcp-proxy";
import { mcpLaunch, runAgent } from "../src/runner";
import { _resetSecretCache, sharedSecrets } from "../src/secrets";
import { localHub, MACHINE } from "./hub-local";

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => { while (cleanup.length) await cleanup.pop()!(); _resetSecretCache(); });

function listen(fetch: (r: Request) => Response | Promise<Response>) {
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch });
  cleanup.push(() => server.stop(true));
  return server.url.origin;
}

test("only this run's loopback bearer reaches the configured MCP endpoint", async () => {
  const requests: Pick<Request, "url" | "method" | "headers">[] = [];
  const remote = listen((req) => {
    requests.push({ url: req.url, method: req.method, headers: req.headers });
    return new Response("ok", { headers: { "Mcp-Session-Id": "s2", "Set-Cookie": "unsafe=1" } });
  });
  let token = "first";
  const proxy = startMcpProxy(`${remote}/api/mcp?tenant=a`, async () => token);
  cleanup.push(proxy.close);
  expect(new URL(proxy.url).hostname).toBe("127.0.0.1");
  expect(proxy.bearer).toMatch(/^[a-f0-9]{48}$/);
  const authorization = `Bearer ${proxy.bearer}`;
  const rejected: Record<string, string>[] = [{}, { authorization: "Bearer wrong" }, { authorization, host: "other.example" }];
  for (const headers of rejected) {
    expect((await fetch(proxy.url, { headers })).status).toBe(401);
  }
  expect(requests).toHaveLength(0);
  const r = await fetch(`${proxy.url}events?resume=one%2Btwo`, { headers: {
    authorization, "Mcp-Protocol-Version": "2025-06-18", "Mcp-Session-Id": "s1", "Last-Event-ID": "1",
    "X-Team": "tape", cookie: "local=1", "proxy-authorization": "private", "x-forwarded-host": "local",
  } });
  expect(await r.text()).toBe("ok");
  expect(r.headers.get("mcp-session-id")).toBe("s2");
  expect(r.headers.has("set-cookie")).toBe(false);
  expect(requests[0].url).toBe(`${remote}/api/mcp/events?tenant=a&resume=one%2Btwo`);
  expect(Object.fromEntries(requests[0].headers)).toMatchObject({
    authorization: "Bearer first", "mcp-protocol-version": "2025-06-18", "mcp-session-id": "s1", "last-event-id": "1", "x-team": "tape",
  });
  for (const k of ["cookie", "proxy-authorization", "x-forwarded-host"]) expect(requests[0].headers.has(k)).toBe(false);
  token = "second";
  await fetch(proxy.url, { method: "DELETE", headers: { authorization } });
  expect(requests[1].url).toBe(`${remote}/api/mcp?tenant=a`);
  expect(requests[1].method).toBe("DELETE");
  expect(requests[1].headers.get("authorization")).toBe("Bearer second");
  await proxy.close();
  await expect(fetch(proxy.url, { headers: { authorization } })).rejects.toThrow();
});

test("the proxy rejects bodies larger than 16 MiB before reading a token or contacting the upstream", async () => {
  let reads = 0, calls = 0;
  const remote = listen(() => { calls++; return new Response(null); });
  const proxy = startMcpProxy(remote, async () => { reads++; return "current"; });
  cleanup.push(proxy.close);
  const response = await fetch(proxy.url, {
    method: "POST", headers: { authorization: `Bearer ${proxy.bearer}` }, body: new Uint8Array(16 * 1024 * 1024 + 1),
  });
  expect(response.status).toBe(413);
  expect(reads).toBe(0);
  expect(calls).toBe(0);
});

test("the proxy never follows redirects or sends the client to a different origin", async () => {
  let followed = false;
  const other = listen(() => { followed = true; return new Response("unexpected"); });
  const remote = listen(() => Response.redirect(other, 307));
  const proxy = startMcpProxy(remote, async () => "current");
  cleanup.push(proxy.close);
  const r = await fetch(proxy.url, { headers: { authorization: `Bearer ${proxy.bearer}` }, redirect: "manual" });
  expect(r.status).toBe(307);
  expect(r.headers.has("location")).toBe(false);
  expect(followed).toBe(false);
});

test("a 401 retries a JSON-RPC POST once, only with a different bearer", async () => {
  const body = JSON.stringify({ jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "history" } });
  for (const [fresh, status] of [["renewed", 200], ["also-bad", 401], ["old", 401], [undefined, 401]] as const) {
    const requests: string[] = [], reads: boolean[] = [];
    const remote = listen(async (req) => {
      const auth = req.headers.get("authorization");
      requests.push(`${req.method} ${auth} ${await req.text()}`);
      return auth === "Bearer renewed" ? new Response("done") : new Response("token_expired", { status: 401 });
    });
    const proxy = startMcpProxy(remote, async (force) => { reads.push(force); return force ? fresh : "old"; });
    cleanup.push(proxy.close);
    const r = await fetch(proxy.url, { method: "POST", headers: { authorization: `Bearer ${proxy.bearer}`, "Content-Type": "application/json" }, body });
    expect(r.status).toBe(status);
    expect(await r.text()).toBe(status === 200 ? "done" : "token_expired");
    expect(reads).toEqual([false, true]);
    expect(requests).toEqual([`POST Bearer old ${body}`, ...(fresh && fresh !== "old" ? [`POST Bearer ${fresh} ${body}`] : [])]);
  }
});

test("SSE reaches the client before the upstream ends and close aborts an open stream", async () => {
  const aborted = Promise.withResolvers<void>();
  const remote = listen((req) => {
    req.signal.addEventListener("abort", () => aborted.resolve());
    const stream = new ReadableStream({
      start(controller) { controller.enqueue(new TextEncoder().encode("data: first\n\n")); },
    });
    return new Response(stream, { headers: { "content-type": "text/event-stream" } });
  });
  const proxy = startMcpProxy(remote, async () => "current");
  cleanup.push(proxy.close);
  const r = await fetch(proxy.url, { headers: { authorization: `Bearer ${proxy.bearer}`, accept: "text/event-stream" } });
  expect(r.headers.get("content-type")).toContain("text/event-stream");
  const reader = r.body!.getReader();
  expect(new TextDecoder().decode((await reader.read()).value)).toBe("data: first\n\n");
  await proxy.close();
  await aborted.promise;
}, 10_000);

test("Claude and Codex get private endpoints, share live Worker tokens and stop using a removed grant", async () => {
  const seen: string[] = [];
  let token: string | undefined = "cached-access", reads = 0;
  const cloud = listen((r) => {
    if (new URL(r.url).pathname !== "/api/secrets/values" || r.headers.get("authorization") !== "Bearer machine") return new Response(null, { status: 403 });
    reads++;
    return Response.json({ values: { NOOP_OAUTH_TAPE_DESK: token, NOOP_OAUTH_OWN: "unused", OWN: "own-key", PATH_ID: "desk" } });
  });
  const remote = listen((r) => {
    seen.push(`${new URL(r.url).pathname} ${r.headers.get("authorization")}`);
    return r.headers.get("authorization") === "Bearer live-access" ? new Response("done") : new Response(null, { status: 401 });
  });
  const cfg = { cloud: { url: cloud }, server: { token: "machine" }, mcp_servers: [
    { name: "tape-desk", type: "http", url: remote + "/${PATH_ID}" },
    { name: "own", type: "http", url: remote + "/own", headers: { authorization: "Bearer ${OWN}" } },
  ] };
  await sharedSecrets(cfg);
  token = "startup-access";
  const claude = await mcpLaunch("claude", cfg);
  cleanup.push(claude.close!);
  const file = readFileSync(claude.file!, "utf8");
  expect(file).not.toContain("startup-access");
  expect(file).not.toContain("cached-access");
  const servers = JSON.parse(file).mcpServers, desk = servers["tape-desk"];
  expect(servers.own).toMatchObject({ url: remote + "/own", headers: { authorization: "Bearer own-key" } });
  expect(desk.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/$/);
  token = "live-access";
  const r = await fetch(desk.url, { method: "POST", headers: desk.headers, body: "{}" });
  expect(await r.text()).toBe("done");
  expect(seen).toEqual(["/desk Bearer startup-access", "/desk Bearer live-access"]);
  expect(reads).toBe(3); // pre-warm, launch, one forced re-read
  const codex = await mcpLaunch("codex", cfg);
  cleanup.push(codex.close!);
  const args = codex.args.join(" ");
  const local = args.match(/tape-desk=\{url="([^"]+)",bearer_token_env_var="([^"]+)"/)!;
  const bearer = codex.env[local[2]];
  expect(bearer).toMatch(/^[a-f0-9]{48}$/);
  expect(JSON.stringify(codex)).not.toContain("live-access");
  expect(args).not.toContain(bearer);
  expect((await fetch(local[1], { headers: desk.headers })).status).toBe(401);
  expect(await (await fetch(local[1], { headers: { authorization: `Bearer ${bearer}` } })).text()).toBe("done");
  expect(reads).toBe(4);
  token = undefined;
  await sharedSecrets(cfg, fetch, 0);
  // A removed Worker grant must not fall back to an unrelated credential in the host environment.
  const prev = process.env.NOOP_OAUTH_TAPE_DESK;
  try {
    process.env.NOOP_OAUTH_TAPE_DESK = "ambient";
    expect((await fetch(desk.url, { headers: desk.headers })).status).toBe(401);
  } finally {
    if (prev === undefined) delete process.env.NOOP_OAUTH_TAPE_DESK;
    else process.env.NOOP_OAUTH_TAPE_DESK = prev;
  }
  expect(seen).toHaveLength(3);
  await claude.close!();
  expect(existsSync(claude.file!)).toBe(false);
});

test("stdio, disabled and explicitly authenticated servers do not force fresh Worker lookups", async () => {
  let reads = 0;
  const cloud = listen(() => {
    reads++;
    return Response.json({ values: { OWN: "static-key", NOOP_OAUTH_OWN: "unused", NOOP_OAUTH_OFF: "unused" } });
  });
  const cfg = { cloud: { url: cloud }, server: { token: "machine" }, mcp_servers: [
    { name: "local", type: "stdio", command: "example" },
    { name: "off", type: "http", url: "https://off.example/mcp", enabled: false },
    { name: "own", type: "http", url: "https://own.example/mcp", headers: { aUTHORIZATION: "Bearer ${OWN}" } },
  ] };
  await sharedSecrets(cfg);
  const launch = await mcpLaunch("codex", cfg);
  if (launch.close) cleanup.push(launch.close);
  expect(reads).toBe(1);
  expect(launch.args.join(" ")).toContain("https://own.example/mcp");
  expect(launch.args.join(" ")).not.toMatch(/127\.0\.0\.1|off.example/);
  expect(launch.env).toEqual({ OWN: "static-key" });
});

test("one run keeps its original MCP config for an hour across rotating ten-minute grants", async () => {
  const { hub } = await localHub();
  const start = Date.now(), rotations: number[] = [];
  let expires = start + 600_000, calls = 0;
  const issuer = listen(async (req) => {
    const body = new URLSearchParams(await req.text());
    if (body.get("refresh_token") !== `refresh-${rotations.length}`) return Response.json({ error: "invalid_grant" }, { status: 400 });
    rotations.push((Date.now() - start) / 60_000);
    expires = Date.now() + 600_000;
    return Response.json({ access_token: `access-${rotations.length}`, refresh_token: `refresh-${rotations.length}`, expires_in: 600 });
  });
  const remote = listen((req) => {
    calls++;
    const valid = Date.now() < expires && req.headers.get("authorization") === `Bearer access-${rotations.length}`;
    return new Response(null, { status: valid ? 204 : 401 });
  });
  const cloud = listen((req) => hub.fetch(req));
  const cfg = { cloud: { url: cloud }, server: { token: MACHINE }, mcp_servers: [{ name: "desk", type: "http", url: remote }] };
  try {
    setSystemTime(new Date(start));
    await hub.mcpOAuthWrite("desk", {
      meta: { authorization_endpoint: issuer + "/authorize", token_endpoint: issuer + "/token" }, resource: remote,
      client: { client_id: "noob" }, tokens: { access_token: "access-0", refresh_token: "refresh-0", expires_at: expires, ttl_ms: 600_000 },
    });
    const launch = await mcpLaunch("claude", cfg);
    cleanup.push(launch.close!);
    const { url, headers } = JSON.parse(readFileSync(launch.file!, "utf8")).mcpServers.desk;
    for (let minute = 0; minute <= 60; minute++) {
      setSystemTime(new Date(start + minute * 60_000));
      expect((await fetch(url, { method: "POST", headers, body: "{}" })).status).toBe(204);
    }
    expect(calls).toBe(61);
    expect(rotations).toEqual([7, 14, 21, 28, 35, 42, 49, 56]);
  } finally { setSystemTime(); }
});

test.skipIf(process.platform === "win32")("agent exit and spawn errors release the MCP config and listener", async () => {
  const bin = mkdtempSync(join(tmpdir(), "mcp-cli-"));
  const cli = join(bin, "claude"), log = join(bin, "run.log");
  const cloud = listen(() => Response.json({ values: { NOOP_OAUTH_DESK: "access" } }));
  const remote = listen((r) => new Response(r.headers.get("authorization") === "Bearer access" ? "ok" : "no"));
  const cfg = { cloud: { url: cloud }, server: { token: "machine" }, mcp_servers: [{ name: "desk", type: "http", url: remote }] };
  const run = () => runAgent("claude", "test", bin, cfg, log, false, { PATH: bin });
  const runFiles = () => readdirSync(join(HOME_DIR, "run")).filter((f) => /^(mcp-|prompt-)/.test(f)).sort();
  try {
    writeFileSync(cli, `#!${process.execPath}
const file = process.argv[process.argv.indexOf("--mcp-config") + 1];
const { url, headers } = (await Bun.file(file).json()).mcpServers.desk;
const reply = await (await fetch(url, { headers })).text();
console.log(JSON.stringify({ type: "result", result: JSON.stringify({ url, file, reply }) }));
`, { mode: 0o755 });
    const { url, file, reply } = JSON.parse(await run());
    expect(reply).toBe("ok");
    expect(existsSync(file)).toBe(false);
    await expect(fetch(url)).rejects.toThrow();
    rmSync(cli);
    const before = runFiles();
    await expect(run()).rejects.toThrow();
    expect(runFiles()).toEqual(before);
  } finally { rmSync(bin, { recursive: true, force: true }); }
});
