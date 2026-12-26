// Slack / Discord: outbound notifications + polling owner replies (no public webhook server needed).
import { existsSync } from "node:fs";
import { basename } from "node:path";
import { type Cfg, P, fileId, hostName, isPrimary, list } from "./core";
import type { Block } from "../app/blocks";
import type { Brief } from "./briefing";
import { appendEvent, type Event, forwardEvent, storeMedia, uploadMedia } from "./server";
import { NO_UNFURL } from "./slack";
import { SUPPRESS_EMBEDS } from "./discord";

export type NotifyOpts = { kind?: Event["kind"]; ref?: string; priority?: string; options?: string[]; items?: Event["items"]; attachments?: string[]; from?: string;
  /** Said inside this project, not in the main chat. */ channel?: string;
  /** Team channel only: no ntfy / Slack / Discord (agents' routine results). */ quiet?: boolean; brief?: Brief;
  /** Drawn under the text in the app; the other channels get the text alone. */ blocks?: (Block | null)[];
  /** Earlier owner-answered decisions like this one (at most 3). */ similar?: Event["similar"] };


async function slackUpload(n: Cfg, file: string, thread?: string) {
  const f = Bun.file(file);
  const h = { Authorization: `Bearer ${n.slack_bot_token}` };
  const u = await (await fetch(`https://slack.com/api/files.getUploadURLExternal?filename=${encodeURIComponent(basename(file))}&length=${f.size}`, { headers: h })).json() as any;
  if (!u.ok) return;
  await fetch(u.upload_url, { method: "POST", body: f });
  await fetch("https://slack.com/api/files.completeUploadExternal", { method: "POST", headers: { ...h, "Content-Type": "application/json" },
    body: JSON.stringify({ files: [{ id: u.file_id }], channel_id: n.slack_channel, thread_ts: thread }) });
}

async function post(url: string, body: unknown, headers: Record<string, string> = {}) {
  const r = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8", ...headers },
    body: JSON.stringify(body),
  });
  const t = await r.text();
  try { return JSON.parse(t || "{}"); } catch { return {}; }
}

const discordHeaders = (n: Cfg) => ({ Authorization: `Bot ${n.discord_bot_token}`, "User-Agent": "noob (1.0)" });

export async function notify(text: string, cfg: Cfg, o: NotifyOpts = {}): Promise<string[]> {
  const n = cfg.notify ?? {};
  const ids: string[] = [];
  const files = (o.attachments ?? []).filter((f) => existsSync(f)), hosted = (o.attachments ?? []).filter((f) => f.startsWith("/media/") && !existsSync(f));
  // 1) the hub's own chat timeline (primary-local; workers forward to the primary server)
  const ev = { from: o.from ?? `hub@${hostName(cfg)}`, kind: o.kind ?? "notice", text, ref: o.ref, ...(o.priority ? { priority: o.priority } : {}), options: o.options, ...(o.items?.length ? { items: o.items } : {}), ...(o.channel ? { channel: o.channel } : {}), ...(o.brief ? { brief: o.brief } : {}), ...(o.blocks?.length ? { blocks: o.blocks } : {}), ...(o.similar?.length ? { similar: o.similar } : {}) } as Omit<Event, "id" | "ts">;
  if (isPrimary(cfg)) { appendEvent({ ...ev, attachments: [...hosted, ...files.map(storeMedia)] }); ids.push("hub"); }
  else {
    const urls = (await Promise.all(files.map((f) => uploadMedia(f, cfg)))).filter(Boolean) as string[];
    if (await forwardEvent({ ...ev, attachments: [...hosted, ...urls] }, cfg)) ids.push("hub");
  }
  if (o.quiet) return ids;
  // 2) phone push via ntfy (self-hostable; tap opens the chat page)
  try {
    if (n.ntfy_url) await fetch(n.ntfy_url, { method: "POST", body: text.replace(/\*/g, "").slice(0, 3000),
      headers: { Title: "Noob", ...(cfg.server?.public_url ? { Click: cfg.server.public_url } : {}), ...(n.ntfy_token ? { Authorization: `Bearer ${n.ntfy_token}` } : {}) } });
  } catch (e) { console.error("ntfy failed", e); }
  try {
    if (n.slack_bot_token && n.slack_channel) {
      const r = await post("https://slack.com/api/chat.postMessage", { channel: n.slack_channel, text, ...NO_UNFURL },
        { Authorization: `Bearer ${n.slack_bot_token}` });
      if (r.ok) { ids.push(`slack:${r.ts}`); for (const f of files) await slackUpload(n, f, r.ts).catch(() => {}); }
      else console.error("slack:", r.error);
    } else if (n.slack_webhook) { await post(n.slack_webhook, { text, ...NO_UNFURL }); ids.push("slack:webhook"); }
  } catch (e) { console.error("slack notify failed", e); }
  try {
    const message = { content: text.replace(/\*/g, "**").slice(0, 1900), flags: SUPPRESS_EMBEDS };
    if (n.discord_bot_token && n.discord_channel) {
      const fd = new FormData();
      fd.append("payload_json", JSON.stringify(message));
      files.slice(0, 10).forEach((f, i) => fd.append(`files[${i}]`, Bun.file(f), basename(f)));
      const r = await (await fetch(`https://discord.com/api/v10/channels/${n.discord_channel}/messages`, { method: "POST", body: fd, headers: discordHeaders(n) })).json() as any;
      if (r.id) ids.push(`discord:${r.id}`); else console.error("discord:", r.message);
    } else if (n.discord_webhook) { await post(n.discord_webhook, message); ids.push("discord:webhook"); }
  } catch (e) { console.error("discord notify failed", e); }
  if (ids.length <= 1) console.log(`[notify]\n${text}`);
  return ids;
}

/** Owner replies look like `D-0012 A`, `D-0012 do B but keep tests`, or `D-0012 override: ...`. */
const ANSWER = /\b([DLP]-[A-Z]?\d{4,})\b[\s:：,，\-]*([\s\S]+)/;

export type Reply = { id: string; answer: string; source: string };

export async function pollReplies(cfg: Cfg, ids: Set<string>): Promise<Reply[]> {
  if (!ids.size) return [];
  const n = cfg.notify ?? {};
  const msgs: { text: string; source: string; ts: number }[] = [];
  try {
    if (n.slack_bot_token && n.slack_channel) {
      const r = await (await fetch(`https://slack.com/api/conversations.history?channel=${n.slack_channel}&limit=50`,
        { headers: { Authorization: `Bearer ${n.slack_bot_token}` } })).json() as any;
      for (const m of r.messages ?? []) {
        if (m.bot_id || (n.slack_owner_user_id && m.user !== n.slack_owner_user_id)) continue;
        msgs.push({ text: m.text ?? "", source: "slack", ts: parseFloat(m.ts) * 1000 });
      }
    }
  } catch (e) { console.error("slack poll failed", e); }
  try {
    if (n.discord_bot_token && n.discord_channel) {
      const r = await (await fetch(`https://discord.com/api/v10/channels/${n.discord_channel}/messages?limit=50`,
        { headers: discordHeaders(n) })).json() as any[];
      for (const m of Array.isArray(r) ? r : []) {
        if (m.author?.bot || (n.discord_owner_user_id && m.author?.id !== n.discord_owner_user_id)) continue;
        msgs.push({ text: m.content ?? "", source: "discord", ts: Date.parse(m.timestamp) });
      }
    }
  } catch (e) { console.error("discord poll failed", e); }
  const found = new Map<string, Reply>();
  for (const m of msgs.sort((a, b) => a.ts - b.ts)) {
    const mm = m.text.replace(/`/g, "").match(ANSWER);
    if (mm && ids.has(mm[1])) found.set(mm[1], { id: mm[1], answer: mm[2].trim(), source: m.source });
  }
  return [...found.values()];
}

/** IDs (not paths) of the cards waiting for the owner. `basename` so Windows' "\" separators don't leak into the set:
 * splitting on "/" returned the whole path there, so every chat reply to a D-card matched nothing and was dropped. */
export const openDecisionIds = () => new Set(list(P("decisions", "open")).map(fileId));
