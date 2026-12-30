// Channels on the hub side: the files (channels/<slug>.md), what agents are told, and what their results assign.
import { existsSync, readFileSync } from "node:fs";
import { P, list, now, readDoc, writeDoc } from "./core";
import { routineOf } from "./work";
import { CHANNEL_SLUG, type ChannelEdit, type ChannelRow, isDate, parseChannel, projectPick, slugify } from "../cloud/src/tools";

export function channels(): ChannelRow[] {
  return list(P("channels")).map((f) => parseChannel(`channels/${f.split(/[\\/]/).pop()}`, readFileSync(f, "utf8"))).filter((c): c is ChannelRow => !!c);
}

const file = (slug: string) => P("channels", `${slug}.md`);

export function createChannel(name: string, goal = ""): ChannelRow {
  const slug = slugify(name.trim());
  if (!existsSync(file(slug))) writeDoc(file(slug), { name: name.trim(), goal: goal.trim(), status: "active", created: now() }, "");
  return parseChannel(`channels/${slug}.md`, readFileSync(file(slug), "utf8"))!;
}

/** The owner's edits: a new project, a new name, goal, notes or repositories, archive / unarchive. The slug never
 *  changes, so refs stay valid. */
export function updateChannel(slug: string, patch: Partial<Record<keyof ChannelEdit, unknown>>): ChannelRow | string {
  if (!CHANNEL_SLUG.test(slug)) return `channel ${slug} not found`;
  if (patch.create === true && typeof patch.name === "string" && !existsSync(file(slug))) createChannel(patch.name, String(patch.goal ?? ""));
  if (!existsSync(file(slug))) return `channel ${slug} not found`;
  let { meta, body } = readDoc(file(slug));
  if (patch.create === true && typeof patch.name === "string" && meta.name && meta.name !== patch.name.trim()) return `"${patch.name.trim()}" would use the file of the project "${meta.name}" (${slug}): choose another name`;
  if (typeof patch.goal === "string") meta.goal = patch.goal.trim().slice(0, 500);
  if (typeof patch.name === "string" && patch.name.trim()) meta.name = patch.name.trim().slice(0, 60);
  if (typeof patch.archived === "boolean") { meta.status = patch.archived ? "archived" : "active"; if (patch.archived) meta.archived = now(); else delete meta.archived; }
  if (Array.isArray(patch.repos)) { if (patch.repos.length) meta.repos = patch.repos.join(", "); else delete meta.repos; }
  if (typeof patch.notes === "string") { meta.goal ??= body.trim(); body = patch.notes; }
  if (patch.due !== undefined) {
    if (patch.due === "") delete meta.due;
    else if (typeof patch.due === "string" && isDate(patch.due)) meta.due = patch.due;
    else return "due must be YYYY-MM-DD";
  }
  writeDoc(file(slug), meta, body);
  return parseChannel(`channels/${slug}.md`, readFileSync(file(slug), "utf8"))!;
}

/** What the agent picked → slugs on the task: active channels by slug or name. Any other pick is dropped, because only the
 *  owner opens a project: runs that could made one per fix and per chore, until the list was nobody's.
 *  `open`: the owner asks for it in the chat, so an object with a name and a goal opens the project it names. */
export function resolveChannels(picks: unknown, open = false): string[] {
  if (!Array.isArray(picks)) return [];
  const all = channels();
  // a name with other than Latin letters loses them in its slug: "App 文档" must not land in "App 翻译" (both `app`)
  const find = (name: string) => all.find((c) => c.slug === name) ?? all.find((c) => c.name.toLowerCase() === name.toLowerCase())
    ?? (/^[\x20-\x7e]+$/.test(name) ? all.find((c) => c.slug === slugify(name)) : undefined);
  const out = new Set<string>();
  for (const p of picks.slice(0, 4)) {
    const name = typeof p === "string" ? p : p && typeof p === "object" && typeof (p as any).name === "string" ? (p as any).name : "";
    if (!name.trim()) continue;
    const made = open && typeof p === "object" ? projectPick(p) : null;
    const hit = find(name.trim()) ?? (made && updateChannel(made.slug, made));
    if (hit && typeof hit === "object" && hit.status === "active") out.add(hit.slug);
  }
  return [...out];
}

/** The standing Slack task (T-12667) carries whatever messages arrived, so its content says nothing about a work topic:
 *  neither the planner nor its result may tag it (T-12666 landed in own-prs-ci and nsh-releases and was cancelled). */
export const SLACK_SOURCE = "routine:slack-watch";
export function taskChannels(meta: { source?: string; channels?: string; gate_channels?: string }, picked: unknown): string {
  if (meta.source === SLACK_SOURCE) return "";
  const own = (meta.channels ?? "").split(",").filter(Boolean);
  // an automation reports to the project the owner gave it alone: a sweep over five projects is not news in each of them.
  // `gate_channels` is what the task had before its own runs named any (cli.ts), so one without a project can still choose
  const named = resolveChannels(picked);
  if (routineOf(meta.source)) return ((meta.gate_channels ?? meta.channels) || !named.length ? own : named).join(","); // its newest report, not all it ever named
  return [...new Set([...own, ...named])].join(",");
}
/** What the planner's pick adds: only a task nobody filed yet gets one. An automation's is filed by what its run reports, and
 *  a follow-up the planner knows no place for stays with the task it came from. */
export function plannedChannels(meta: { source?: string; channels?: string; gate_channels?: string }, picked: unknown): string {
  if (meta.channels || routineOf(meta.source)) return meta.channels ?? "";
  const from = resolveChannels((meta.gate_channels ?? "").split(","));
  return taskChannels(meta, picked) || (from.length === 1 && meta.source !== SLACK_SOURCE ? from[0] : "");
}

const goalWithDue = (c: { goal: string; due?: string }) => (c.due ? `${c.goal}${c.goal ? " " : ""}(due ${c.due})` : c.goal);

/** What a run is told about projects: its own in full, the others by name, which is enough to file the result. */
export function projectPrompt(slugs = ""): string {
  const act = channels().filter((c) => c.status === "active"), mine = slugs.split(",").map((s) => s.trim());
  const own = act.filter((c) => mine.includes(c.slug)).map((c) =>
    `${c.name} (\`${c.slug}\`): ${goalWithDue(c)}${c.repos.length ? `\nRepositories: ${c.repos.join(", ")}` : ""}${c.notes ? `\n${c.notes.slice(0, 3000)}` : ""}`);
  const rest = act.filter((c) => !mine.includes(c.slug)).map((c) => `\`${c.slug}\` (${c.name})`);
  return `# Projects
${own.length ? `This task belongs to:\n${own.join("\n\n")}\n` : ""}${rest.length ? `${own.length ? "Others" : "Known projects"}: ${rest.join(", ")}.\n` : ""}In the result, "channels" names the projects this work belongs to, by the slugs above. Only the owner opens a project: when none fits, name none. Zero to three; none for the fleet's own chores. Name one only when the result is news for it: the whole report shows up there, so a project you merely looked at and found fine is not named. A run that covers several projects writes one short summary line for each, starting with its name.`;
}

/** For the planner and the chat, which file work: every active channel with its goal. */
export function channelPrompt(): string {
  const act = channels().filter((c) => c.status === "active");
  const lines = act.map((c) => `- \`${c.slug}\` ${c.name}: ${goalWithDue(c)}`).join("\n");
  return `# Channels (the owner's projects)
${lines || "(none yet)"}
In the result JSON, set "channels" to the projects this task's work belongs to, by the goals above: slugs from the list and nothing else, because only the owner opens a project. Zero to three; [] when none fits. When a run covers several projects (PR review, CI sweeps), write the summary as one short line per project, each starting with the project name, so nothing is buried.`;
}

