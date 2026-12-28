/** Channels: work topics the AI opens (like Slack channels in a company), read-only drill-downs of the main chat. */
export type ChannelItem = { id: string; kind: "task" | "decision" | "report"; title: string; state: string; updated: string; task?: string };
export type Channel = { slug: string; name: string; goal: string; status: "active" | "archived"; created: string; last_activity: string; stale: boolean; count: number; refs?: string[]; items: ChannelItem[]; repos?: string[]; notes?: string; /** The day the goal is meant for, "2026-12-31". */ due?: string };

/** The file a new project gets (mirrors cloud/src/tools.ts slugify): two names with one slug would be one project. */
export function slugify(name: string): string {
  const ascii = name.toLowerCase().normalize("NFKD").replace(/[^\x00-\x7f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48).replace(/-+$/, "");
  if (ascii) return ascii === "general" ? "general-project" : ascii;
  let h = 0; for (const c of name) h = (h * 31 + c.codePointAt(0)!) >>> 0;
  return `ch-${h.toString(36)}`;
}

/** Sidebar order: active first, the most recently busy on top; archived last. */
export function sortChannels(cs: readonly Channel[]): Channel[] {
  return [...cs].sort((a, b) => (a.status === b.status ? b.last_activity.localeCompare(a.last_activity) : a.status === "active" ? -1 : 1));
}

/** A channel's digest (mirrors cloud/src/tools.ts channelDigest): main-chat messages about its tasks and cards, newest
 *  last; task-thread chatter and the hub's acks stay on the task page. */
export function channelDigest<E extends { ref?: string; from: string; thread?: boolean; kind?: string; channel?: string }>(events: readonly E[], refs: readonly string[], slug?: string, limit = 80): E[] {
  const want = new Set(refs);
  // what was said in the channel itself (the owner, the team's replies) plus the main chat's results and cards about its work
  return events.filter((e) => !e.thread && (e.channel ? e.channel === slug : !!e.ref && want.has(e.ref) && !/^hub/.test(e.from))).slice(-limit);
}

/** A title without the project's own name in front, where every row beside it would begin the same. */
export const bare = (title: string, name: string) => (title.toLowerCase().startsWith(name.toLowerCase()) && title.slice(name.length).match(/^\s*[:：]\s*(\S.*)$/s)?.[1]) || title;
