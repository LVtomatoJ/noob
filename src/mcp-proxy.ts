// Claude and Codex read their MCP credentials once. Give them a private loopback endpoint for this run so
// a long task can keep using the Worker's rotating access token without exposing it in the CLI's config.
import { randomBytes, timingSafeEqual } from "node:crypto";

/** Keep MCP session, protocol, resume and custom headers. Each hop supplies its own transport and credentials. */
function forwardHeaders(source: Headers) {
  const connection = (source.get("connection") ?? "").toLowerCase().split(",").map((s) => s.trim());
  const out = new Headers();
  for (const [k, v] of source) {
    if (connection.includes(k) || /^(authorization|host|connection|keep-alive|content-length|transfer-encoding|te|trailer|upgrade|cookie|set-cookie|forwarded|origin|referer|location)$|^(proxy-|x-forwarded-)/i.test(k)) continue;
    out.set(k, v);
  }
  return out;
}

export function startMcpProxy(url: string, accessToken: (force: boolean) => Promise<string | undefined>) {
  const base = new URL(url);
  const bearer = randomBytes(24).toString("hex"), expected = Buffer.from(`Bearer ${bearer}`);
  const server = Bun.serve({
    hostname: "127.0.0.1", port: 0, development: false,
    maxRequestBodySize: 16 * 1024 * 1024, // buffer only bounded requests for the one possible retry
    async fetch(req, srv) {
      const auth = Buffer.from(req.headers.get("authorization") ?? "");
      if (srv.requestIP(req)?.address !== "127.0.0.1" || req.headers.get("host") !== `127.0.0.1:${srv.port}`
        || auth.length !== expected.length || !timingSafeEqual(auth, expected)) return new Response(null, { status: 401 });
      srv.timeout(req, 0); // an open SSE stream can be quiet for a long time
      const local = new URL(req.url), target = new URL(base);
      // Only append to the configured endpoint. A path, query or redirect must never select another origin.
      if (local.pathname !== "/") target.pathname = base.pathname.replace(/\/$/, "") + local.pathname;
      if (local.search) target.search += (base.search ? "&" : "?") + local.search.slice(1);
      const headers = forwardHeaders(req.headers);
      const body = req.body ? await req.arrayBuffer() : undefined;
      const send = (token: string) => {
        headers.set("authorization", `Bearer ${token}`);
        return fetch(target, { method: req.method, headers, body, signal: req.signal, redirect: "manual", decompress: false });
      };
      const token = await accessToken(false);
      if (!token) return new Response("MCP sign-in required", { status: 401 });
      let res = await send(token);
      if (res.status === 401) {
        const fresh = await accessToken(true);
        if (fresh && fresh !== token) {
          await res.body?.cancel();
          res = await send(fresh);
        }
      }
      return new Response(res.body, { status: res.status, headers: forwardHeaders(res.headers) });
    },
    error: () => new Response("MCP request failed", { status: 502 }),
  });
  return { url: server.url.href, bearer, close: () => server.stop(true) };
}
