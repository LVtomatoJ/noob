// Pushes to the owner's iPhone app through Apple (APNs), with a token-based key: the secrets APNS_KEY (the .p8 file's
// text), APNS_KEY_ID and APNS_TEAM_ID. docs/ios-push.md says how the owner makes them. No secrets, no pushes.
// Apple speaks HTTP/2 only. A deployed Worker's fetch is reported to agree on it, though Cloudflare's documentation does
// not say so; `wrangler dev` cannot. POST /api/push/test shows what Apple answers.
import { b64u, hmac } from "./push";

export interface Apns { key: string; keyId: string; team: string }
/** The iPhone app (scripts/prepare-client-release.py --channel testflight). TestFlight builds use Apple's production host. */
export const TOPIC = "com.lvtomatoj.noop";
/** Apple's device tokens share `push_subs` with web subscriptions, so whatever ends a session drops them too. */
export const IPHONE = "apns:";
const CARD_MS = 3 * 86_400_000;
const te = new TextEncoder();

/** ES256 JWT naming the team and the key; good for an hour. */
export async function providerToken(a: Apns, now = Date.now()) {
  const der = Uint8Array.from(atob(a.key.replace(/-----[^-]+-----|\\n|\s/g, "")), (c) => c.charCodeAt(0)); // pasted in one line, a key has "\n" in it
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const enc = (o: unknown) => b64u(te.encode(JSON.stringify(o)));
  const unsigned = `${enc({ alg: "ES256", kid: a.keyId })}.${enc({ iss: a.team, iat: Math.floor(now / 1000) })}`;
  return `${unsigned}.${b64u(new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, te.encode(unsigned))))}`;
}

/** The letters a notification can answer with: two or three options, A, B and C in order. iOS fixes the buttons' words
 *  when the app starts, so they show the letter and the options stand in the text. */
export const letters = (options: string[]) =>
  (options.length === 2 || options.length === 3) && options.every((o, i) => new RegExp(`^\\s*${"ABC"[i]}\\s*[:：.]`).test(o)) ? "ABC".slice(0, options.length) : "";

/** Answers one card with one of its letters, for three days, while that login still has its iPhone here. Signed with
 *  APNS_KEY and not HUB_TOKEN, because the machines hold that one and an answer is the owner's word. */
export async function cardToken(key: string, session: string, ref: string, answers: string, until = Date.now() + CARD_MS) {
  return `${until}.${answers}.${session}.${b64u(await hmac(te.encode(`noob-card:v1:${key}`), te.encode(JSON.stringify([until, answers, session, ref]))))}`;
}
/** What a card token claims, to be trusted only when `cardToken` makes the same one again. */
export function readCardToken(token: string) {
  const [until, answers = "", session = ""] = token.split(".");
  return { until: Number(until), answers, session };
}

/** Returns Apple's status and, for a refusal, its reason. */
export async function sendApns(device: string, jwt: string, payload: unknown, o: { urgency: "normal" | "high"; tag?: string }) {
  const id = (o.tag ?? "").replace(/[^\x21-\x7e]/g, "").slice(0, 64);
  const r = await fetch(`https://api.push.apple.com/3/device/${device}`, {
    method: "POST", body: JSON.stringify(payload), signal: AbortSignal.timeout(15_000),
    headers: {
      authorization: `bearer ${jwt}`, "apns-topic": TOPIC, "apns-push-type": "alert", "apns-priority": o.urgency === "high" ? "10" : "5",
      "apns-expiration": String(Math.floor(Date.now() / 1000) + 86400), ...(id ? { "apns-collapse-id": id } : {}),
    },
  });
  const said = r.ok ? null : ((await r.json().catch(() => null)) as { reason?: unknown } | null);
  return { status: r.status, reason: String(said?.reason ?? "") };
}
