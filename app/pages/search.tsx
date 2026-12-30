// 搜索: everything by its words, from anywhere (⌘K). What the app already has is found at once; the server adds older tasks,
// reports, what was said and the pages of the knowledge base a moment later.
import type { ViewRef } from "nsh";
import { cleanup, computed, effect, keyboardFrame, keymap, safeArea, Scroll, signal, Storage, untracked, View, windowSize } from "nsh";
import { Dialog, Input } from "nsh/base";
import { Blocks } from "../blocks-view";
import { searchKey } from "../connect";
import { type Desk, type Place, PLACES, placeName, type Route, type Section } from "../desk";
import { automationOf, automationTitle, cliName, commandItems, doing, everyLabel, groupRules, type HubEvent, ideasOn, isQueued, RULE_PREFIXES, type TaskInfo, whyFailed } from "../hub";
import { L } from "../i18n";
import { toggleTheme } from "../look";
import { askLine, shortGitHubRefs } from "../message";
import { ago, since, stateText } from "../parts";
import { skillSummary } from "../skills";
import { alpha, Button, colors, corner, dialogLayer, focusRing, Group, ground, H, hovered, Icon, IconButton, type IconName, isWide, Kbd, Live, Ring, Row, RowLine, SearchField, sheet, showAlert, Spinner, T, touch, type TypeName, V, words as uiWords } from "../ui";
import { asks } from "./today";

const open = signal(false), query = signal("");
/** Opens it, empty; the same key again closes it. */
export const openSearch = () => { if (!untracked(open)) query.set(""); open.update((o) => !o); };
export const closeSearch = () => open.set(false);

type Kind = "wait" | "task" | "report" | "project" | "automation" | "skill" | "doc" | "talk" | "app";
/** The groups in their order: the heading, and what one of them is. */
const KINDS = (): [Kind, string, string][] => [
  ["wait", L("Waiting for you", "等你决定"), L("Waiting for you", "等你决定")], ["task", L("Tasks", "任务"), L("Task", "任务")], ["report", L("Reports", "报告"), L("Report", "报告")],
  ["project", L("Projects", "项目"), L("Project", "项目")], ["automation", L("Automations", "自动化"), L("Automation", "自动化")], ["skill", "Skills", "Skill"], ["doc", L("Knowledge", "知识库"), L("Knowledge", "知识库")],
  ["talk", L("What was said", "说过的话"), L("Message", "说过的话")], ["app", L("Pages and commands", "页面和指令"), L("Page", "页面")],
];
type To = Route | { name: "report"; path: string };
/** One thing found. */
type Hit = {
  id: string; kind: Kind; icon: IconName | "ring"; title: string; sub?: string; when?: string;
  /** Where it leads; `run` is a command instead. `stay`: the panel stays open. */
  to?: To; run?: () => unknown; stay?: boolean;
  /** In a window, at the end of its row and on its button, where the kind's own words do not fit. */
  what?: string; verb?: string;
  /** Beside the list in a window: more of it, what an agent had drawn, figures. */
  text?: string; event?: HubEvent; live?: string; facts?: [string, string | undefined][];
  /** One of several that say the same: a run of this automation, a report sent again. The others are under "more". */
  same?: string;
  /** Takes it out of what was looked for and opened lately. */
  forget?: () => void;
};

/** Two letters count at the start of a word: "ci" is no part of "principles". */
const pattern = (w: string) => (/^[a-z]{2}$/.test(w) ? "(?<![a-z])" : "") + w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const has = (words: string[], ...of: (string | undefined)[]) => { const hay = of.join("\n"); return words.every((w) => new RegExp(pattern(w), "i").test(hay)); };
/** One line of Markdown as plain text. */
const plain = (line: string) => shortGitHubRefs(askLine(line.replace(/^\s*(?:#+|[-*>]|\d+\.)\s+/, "")));
/** The line that has the words, from a little before the first of them, so a long one still shows it. */
export function near(text: string, words: string[]): string {
  const lines = text.split("\n").map(plain).filter(Boolean), at = (l: string) => Math.min(...words.map((w) => l.search(new RegExp(pattern(w), "i"))).filter((i) => i >= 0));
  const line = lines.find((l) => Number.isFinite(at(l))) ?? lines[0] ?? "", i = at(line);
  return Number.isFinite(i) && i > 28 ? `…${line.slice(i - 12)}` : line;
}

// ---------------------------------------------------------------- what the app has

const project = (d: Desk, slug?: string) => (slug ? d.projects.list().find((c) => c.slug === slug)?.name ?? slug : undefined);
function taskHit(d: Desk, t: TaskInfo, words: string[]): Hit {
  const s = d.hub.status(), on = t.state === "active" || !!s?.active?.some((a) => a.id === t.id), a = on ? doing(t.activity) : "";
  const state = on ? L("In progress", "进行中") : stateText(t.state), said = t.summary || t.runs?.at(-1)?.summary || "", whole = t.state === "failed" ? whyFailed(said).text : said, result = near(whole, words);
  const named = words.some((w) => w.length > 2 && t.id.toLowerCase().includes(w));
  return {
    id: t.id, kind: "task", to: { name: "task", id: t.id }, title: t.title, icon: on ? "ring" : t.state === "done" ? "check" : t.state === "failed" ? "warning" : t.state === "cancelled" ? "close" : "clock",
    same: automationOf(t),
    sub: [named ? t.id : "", t.state === "done" && result ? "" : state, on ? "" : result, on || !result ? project(d, t.channels?.[0]) : ""].filter(Boolean).join(" · "), when: on ? since(t.started) : isQueued(t.state) ? "" : ago(t.updated),
    text: on ? undefined : shortGitHubRefs(whole), live: a || undefined,
    event: d.hub.events().filter((e) => e.ref === t.id && e.blocks).at(-1),
    facts: [[L("Task", "任务"), t.id], [L("State", "状态"), state], [on ? L("Running for", "已运行") : L("Updated", "更新"), on ? since(t.started) : ago(t.updated)], [L("Project", "项目"), project(d, t.channels?.[0])], [L("Machine", "机器"), [t.host, t.cli && cliName(t.cli)].filter(Boolean).join(" · ")]],
  };
}
function saidHit(d: Desk, e: { id: string; ts: string; from: string; text: string; ref?: string; channel?: string; thread?: boolean }, words: string[]): Hit {
  const mine = e.from === "owner", all = d.hub.events().find((x) => x.id === e.id), s = d.hub.status();
  const task = /^T-/.test(e.ref ?? "") ? [...(s?.active ?? []), ...(s?.recent ?? [])].find((t) => t.id === e.ref) : undefined, where = project(d, e.channel) ?? task?.title;
  return {
    id: e.id, kind: "talk", icon: "bubble", title: near(e.text, words), text: all?.text ?? e.text,
    // the chat holds only the newest: an older word about a task stands in that task's own conversation
    to: e.channel ? { name: "project", slug: e.channel } : e.ref && (all ? all.thread : e.thread || /^T-/.test(e.ref)) ? { name: "task", id: e.ref } : { name: "chat", at: e.id },
    sub: (where ? (mine ? L(`You, in “${where}”`, `你在「${where}」里说的`) : L(`Noob, in “${where}”`, `Noob 在「${where}」里说的`)) : mine ? L("You", "你说的") : L("Noob", "Noob 说的")) + L(", ", "，") + ago(e.ts),
  };
}
/** The settings' sections, by the ids `openSettings` takes, with other words they are looked for by. */
const SETTINGS = (): [Section, string, string][] => [
  ["notify", L("Notifications", "通知"), "push quiet hours 推送 免打扰 提醒"], ["permissions", L("How far Noob goes by itself", "Noob 能自己做到哪一步"), "permissions autonomy approval 权限 自主 审批"], ["commands", L("Commands", "常用指令"), "slash 斜杠"],
  ["mcp", "MCP", "servers tools secrets keys 服务 工具 密钥"], ["claude", L("Models & accounts", "模型与账号"), "model order fallback 模型 顺序 候补 claude codex antigravity token quota 令牌 订阅 额度"], ["slack", "Slack", ""], ["discord", "Discord", "community 社区"],
  ["general", L("Appearance and language", "外观与语言"), "theme dark light 主题 深色 浅色 english 中文"], ["storage", L("Storage", "存储"), "images disk 图片 磁盘"], ["version", L("Version", "版本"), "update upgrade 更新 升级"],
  ["account", L("Account and connection", "账号与连接"), "server sign out logout ip privacy 服务器 退出 登录 白名单 隐私"],
];
const page = (id: string, icon: IconName, title: string, to: Route, sub?: string): Hit => ({ id: `page:${id}`, kind: "app", icon, title, to, sub });
const PAGES = (d: Desk): (Hit & { more?: string })[] => [
  ...PLACES().filter(([p]) => p !== "ideas" || ideasOn(d.hub.status())).map(([p, name, icon]) => page(p, icon, name, { name: p })),
  page("tasks", "layers", L("All tasks", "全部任务"), { name: "tasks" }), page("reports", "document", L("Reports", "报告"), { name: "reports" }), page("settings", "settings", placeName("settings"), { name: "settings" }),
];
const command = (id: string, icon: IconName, title: string, sub: string, run: () => unknown): Hit => ({ id: `run:${id}`, kind: "app", icon, title, sub, text: sub, run, what: L("Command", "指令"), verb: L("Run", "执行") });
const COMMANDS = (d: Desk): Hit[] => [
  ...commandItems(d.settings.view()).map((c) => command(c.id, c.action ? "machine" : "terminal", `/${c.name}`, c.detail, () => (c.action ? d.fleetUpdate.run() : d.ask({ text: c.text })))),
  command("theme", "moon", L("Switch light / dark", "切换浅色 / 深色"), keymap.label("mod+shift+l"), toggleTheme),
  ...(touch ? [] : [command("keys", "cmd", L("Keyboard shortcuts", "键盘快捷键"), "?", d.help)]),
];
const handOver = (d: Desk): Hit => ({ ...command("ask", "compose", L("Hand over a job", "交代一件事"), L("Write what Noob should do", "写下要 Noob 做的"), () => d.ask({ text: untracked(query).trim() })), text: L("Not what you were looking for? Let Noob do it.", "没找到想要的？直接让 Noob 去做。"), verb: L("Write it", "去写") });

/** What the words find in what the app holds. No words: all of it. */
function here(d: Desk, words: string[]): Hit[] {
  const s = d.hub.status(), out: Hit[] = [];
  for (const w of d.waiting()) {
    const a = asks(w), sub = a.sub || L("Waiting for your word", "等你决定");
    if (has(words, a.title, a.sub, w.id, w.event?.text)) out.push({ id: w.id, kind: "wait", icon: a.icon, title: a.title, sub, when: ago(w.event?.ts), to: { name: "card", id: w.id }, text: a.sub, facts: [[L("Asked", "提出"), ago(w.event?.ts)], [L("Task", "任务"), w.task]] });
  }
  const skills = d.skills.list() ?? [];
  for (const k of skills) if (k.pending && has(words, k.name, k.description, skillSummary(k)))
    out.push({ id: `change:${k.id}`, kind: "wait", icon: "skill", title: L(`A change to ${k.name} waits for your word`, `${k.name} 的改动等你确认`), sub: skillSummary(k), to: { name: "change", id: k.id, version: k.pending }, text: skillSummary(k) });
  const seen = new Set<string>();
  for (const t of [...(s?.active ?? []), ...(s?.recent ?? [])]) if (!seen.has(t.id) && seen.add(t.id) && has(words, t.id, t.title, t.summary, t.runs?.at(-1)?.summary, project(d, t.channels?.[0]))) out.push(taskHit(d, t, words));
  for (const c of d.projects.list()) if (has(words, c.name, c.goal, c.slug, c.repos?.join(" "))) {
    const on = (s?.active ?? []).filter((t) => t.channels?.includes(c.slug)), next = (s?.recent ?? []).filter((t) => isQueued(t.state) && t.channels?.includes(c.slug));
    out.push({ id: `project:${c.slug}`, kind: "project", icon: "project", title: c.name, sub: [c.status === "archived" ? L("Archived", "已归档") : "", c.goal].filter(Boolean).join(" · "), to: { name: "project", slug: c.slug }, text: [c.goal, c.notes].filter(Boolean).join("\n\n"),
      facts: [[L("Repository", "仓库"), c.repos?.join(L(", ", "、"))], [L("Running", "在做"), on.map((t) => t.title).join(L(", ", "、"))], [L("In line", "排队"), next.map((t) => t.title).join(L(", ", "、"))]] });
  }
  for (const a of d.settings.view()?.effective.routines ?? []) if (has(words, automationTitle(a), a.name, a.desc, a.prompt)) {
    const off = a.enabled ? "" : L("Off", "已关闭"), told = near([a.desc, a.prompt].filter(Boolean).join("\n"), words);
    out.push({ id: `automation:${a.name}`, kind: "automation", icon: "automation", title: automationTitle(a), sub: [off, !has(words, automationTitle(a)) && has(words, told) ? told : everyLabel(a.every)].filter(Boolean).join(" · "), to: { name: "automation", id: a.name }, text: a.prompt || a.desc,
      facts: [[L("When", "时间"), everyLabel(a.every)], [L("Project", "项目"), project(d, a.project)], [L("State", "状态"), off || L("On", "已开启")], [L("Last run", "上次"), ago(a.last)]] });
  }
  const from: Record<string, string> = { builtin: L("shipped with Noob", "Noob 自带"), owner: L("yours", "你写的"), learned: L("learned", "学来的") };
  for (const k of skills) if (has(words, k.name, k.description, skillSummary(k)))
    out.push({ id: `skill:${k.id}`, kind: "skill", icon: "skill", title: k.name, sub: [k.status === "archived" ? L("Archived", "已归档") : "", skillSummary(k)].filter(Boolean).join(" · "), to: { name: "skill", id: k.id }, text: skillSummary(k),
      facts: [[L("Used in", "用在"), project(d, k.scope) ?? L("Every project", "所有项目")], [L("Used", "用过"), L(`${k.uses} ${k.uses === 1 ? "time" : "times"}`, `${k.uses} 次`)], [L("Version", "版本"), [`v${k.version}`, from[k.origin]].filter(Boolean).join(" · ")]] });
  if (words.length) for (const e of d.hub.events().toReversed()) if (!["system", "login", "daemon"].includes(e.kind) && has(words, e.text)) out.push(saidHit(d, e, words));
  for (const p of PAGES(d)) if (has(words, p.title, p.id)) out.push(p);
  if (words.length) {
    for (const [id, name, more] of SETTINGS()) if (has(words, name, id, more, placeName("settings"))) out.push(page(id, "settings", name, { name: "setting", section: id }, placeName("settings")));
    for (const h of s?.hosts ?? []) if (has(words, h.host)) out.push(page(h.host, "machine", h.host, { name: "host", host: h.host }, placeName("machines")));
  }
  for (const c of COMMANDS(d)) if (has(words, c.title, c.sub)) out.push(c);
  return out;
}

// ---------------------------------------------------------------- what the server adds

/** The most it answers with, of each kind. */
const MOST = 20;
type Far = { q: string; tasks?: { tasks?: TaskInfo[]; total?: number }; said?: { messages?: { id: string; ts: string; from: string; text: string; ref?: string; channel?: string }[]; reports?: { path: string; title: string; line: string; ts: string }[] }; files?: { files?: { path: string; title?: string; updated?: string; lines: string[] }[] } };
const ASKS = { tasks: `/api/tasks?limit=${MOST}&q=`, said: "/api/search?q=", files: "/api/files/search?q=" } as const;
function there(d: Desk, far: Far, words: string[]): Hit[] {
  const doc = (f: { path: string; title?: string; updated?: string; lines: string[] }): Hit => {
    const pre = RULE_PREFIXES.find((p) => f.path.startsWith(p)), g = pre && groupRules({ [pre]: [{ path: f.path, size: 0 }] }).find((x) => x.items.length || x.older.length);
    // a server from before the titles: the file's own name
    const title = f.title ?? (g ? [...g.items, ...g.older][0]!.title : f.path), lines = f.lines.map(plain).filter((l) => l !== title);
    return { id: `doc:${f.path}`, kind: "doc", icon: "knowledge", title, sub: near(lines.join("\n"), words) || g?.title, when: ago(f.updated), to: { name: "doc", path: f.path }, text: lines.join("\n"), facts: [[L("File", "文件"), f.path], [L("Updated", "更新"), ago(f.updated)]] };
  };
  return [
    ...(far.tasks?.tasks ?? []).map((t) => taskHit(d, t, words)),
    ...(far.said?.reports ?? []).map((r): Hit => ({ id: `report:${r.path}`, kind: "report", same: `${r.title}\n${r.line}`, icon: "document", title: r.title, sub: plain(r.line) === r.title ? undefined : near(r.line, words), when: ago(r.ts), to: { name: "report", path: r.path }, text: plain(r.line), facts: [[L("Uploaded", "上传"), ago(r.ts)]] })),
    ...(far.files?.files ?? []).map(doc),
    ...(far.said?.messages ?? []).map((m) => saidHit(d, m, words)),
  ];
}

// ---------------------------------------------------------------- the panel

/** Shown of each kind before "more" is asked for, and kept of what was looked for and opened. */
const FOLD = 5, KEEP = 6;
type Old = { words: string[]; opened: Pick<Hit, "id" | "kind" | "icon" | "title" | "to">[] };

function model(d: Desk) {
  const words = computed(() => query().toLowerCase().split(/\s+/).filter(Boolean));
  const far = signal<Far>({ q: "" }), busy = signal(0), failed = signal(false), more = signal<Kind[]>([]), old = signal<Old>({ words: [], opened: [] }), picked = signal("");
  const store = searchKey(d.hub.cfg.url);
  void Storage.getItem(store).then((s) => { const o = JSON.parse(s ?? "null") as Old | null; if (Array.isArray(o?.words) && Array.isArray(o.opened)) old.set(o); }).catch(() => { /* unreadable: as if nothing was looked for yet */ });
  const keep = (next: Partial<Old>) => { old.update((o) => ({ ...o, ...next })); Storage.setItem(store, JSON.stringify(untracked(old))).catch(() => { /* the device is full */ }); };

  // Each answer is kept while the panel is open: going back a letter asks nothing.
  const answers = new Map<string, ReturnType<typeof d.hub.api>>();
  let turn = 0;
  const ask = (q: string) => {
    const mine = ++turn;
    failed.set(false);
    busy.set(3);
    far.set({ q });
    for (const [key, path] of Object.entries(ASKS)) {
      const url = path + encodeURIComponent(q), got = answers.get(url) ?? d.hub.api("GET", url);
      answers.set(url, got);
      void got.then((r) => {
        if (!r.ok) answers.delete(url);
        if (mine !== turn) return; // more was typed meanwhile
        busy.update((n) => n - 1);
        if (r.ok) far.update((f) => ({ ...f, [key]: r.data }));
        else if (r.status !== 404 && r.status !== 403) failed.set(true); // an older server has no such search: that group stays away
      });
    }
  };
  effect(() => {
    const q = query().trim();
    if (!open()) return void untracked(() => { turn++; busy.set(0); answers.clear(); });
    untracked(() => { picked.set(""); more.set([]); failed.set(false); });
    // one letter finds half of everything; one Chinese character is a word
    if ([...q].length < 2 && !/\p{Script=Han}/u.test(q)) { turn++; busy.set(0); return; }
    if (d.hub.offline()) { turn++; busy.set(0); failed.set(true); return; }
    busy.set(3);
    const timer = setTimeout(() => ask(q), 300);
    cleanup(() => clearTimeout(timer));
  });
  effect(() => { if (open()) untracked(() => { d.skills.open(); if (!d.settings.view()) d.settings.load(); if (d.projects.error() !== "") d.projects.load(); }); });

  /** Out of the kept lists: one, or without a name all of that list. */
  const forget = (list: keyof Old, one?: string) => { const o = untracked(old); keep(list === "words" ? { words: one === undefined ? [] : o.words.filter((w) => w !== one) } : { opened: one === undefined ? [] : o.opened.filter((x) => x.id !== one) }); };

  /** What was found, by kind; before anything is typed, what was opened last. */
  const groups = computed(() => {
    const w = words(), f = far(), current = f.q === query().trim();
    if (!open() || !w.length) return [];
    const all = new Map<string, Hit>(), asking = new Set(d.waiting().map((x) => x.event?.id));
    // answers to what stood there before still count where they have the new words too
    for (const h of [...here(d, w), ...there(d, f, w).filter((x) => current || has(w, x.title, x.sub, x.text))]) if (!all.has(h.id) && !asking.has(h.id)) all.set(h.id, h); // a card that waits is there already
    // what is called by its number or its name comes before what mentions it
    const bare = (id: string) => id.toLowerCase().replace(/^t-[a-z]?0*/, ""), rank = (h: Hit) => (h.kind === "task" && w.length === 1 && bare(h.id) === bare(w[0]) ? 0 : has(w, h.title) ? 1 : has(w, h.sub, h.text) ? 2 : 3), hits = [...all.values()];
    const list = KINDS().map(([kind, title]) => {
      const found = hits.filter((h) => h.kind === kind).sort((a, b) => rank(a) - rank(b));
      // the runs of an automation all have one name: the latest that has come to something stands for them, the others are under "more"
      const run = (same: string) => found.find((h) => h.same === same && h.icon !== "clock") ?? found.find((h) => h.same === same), first = found.filter((h) => !h.same || run(h.same) === h), mine = [...first, ...found.filter((h) => !first.includes(h))];
      const cut = current && (kind === "task" ? (f.tasks?.total ?? 0) > MOST : kind === "report" ? f.said?.reports?.length === MOST : kind === "talk" && f.said?.messages?.length === MOST);
      return { kind, title, n: mine.length, cut, named: mine.some((h) => rank(h) < 2), hits: more().includes(kind) || first.length === mine.length && mine.length <= FOLD + 1 ? mine : first.slice(0, FOLD) };
    }).filter((g) => g.n);
    // what is called so comes before what only mentions it, a page of the app by the start of its name first
    const app = (g: { kind: Kind; hits: Hit[] }) => g.kind === "app" && g.hits.some((h) => h.title.toLowerCase().replace(/^\//, "").startsWith(w.join(" ")));
    const place = (g: (typeof list)[number]) => (g.kind === "wait" ? 0 : app(g) ? 1 : g.named ? 2 : 3);
    return list.sort((a, b) => place(a) - place(b));
  });
  const count = () => groups().reduce((n, g) => n + g.n, 0), cut = () => groups().some((g) => g.cut);
  const unfold = (g: { kind: Kind; n: number; hits: Hit[]; title: string }): Hit[] => (g.hits.length < g.n ? [{ id: `more:${g.kind}`, kind: g.kind, icon: "more", title: L(`${g.n - g.hits.length} more`, `还有 ${g.n - g.hits.length} 个`), run: () => more.update((m) => [...m, g.kind]), stay: true, verb: L("Show", "展开") }] : []);
  const opened = computed((): Hit[] => { if (!open() || words().length) return []; const now = here(d, []); return old().opened.map((o) => now.find((h) => h.id === o.id) ?? { ...o, sub: KINDS().find((k) => k[0] === o.kind)?.[2] }).map((h) => ({ ...h, forget: () => forget("opened", h.id) })); });
  const again = (): Hit[] => old().words.map((w) => ({ id: `word:${w}`, kind: "app", icon: "clock", title: w, what: L("Searched", "找过"), verb: L("Search again", "再找一次"), run: () => query.set(w), stay: true, forget: () => forget("words", w) }));
  /** The rows in the order the keys go through them. */
  const rows = computed((): Hit[] => (!open() ? [] : words().length ? [...groups().flatMap((g) => [...g.hits, ...unfold(g)]), ...(isWide() ? [handOver(d)] : [])] : [...opened(), ...again(), ...(isWide() ? [...PAGES(d), ...COMMANDS(d), handOver(d)] : [])]));
  const at = () => rows().find((h) => h.id === picked()) ?? rows()[0];
  const lines = new Map<string, ViewRef>();
  const step = (by: number) => {
    const list = untracked(rows), i = list.findIndex((h) => h.id === untracked(at)?.id), next = list[(i + by + list.length) % list.length];
    if (next) { picked.set(next.id); lines.get(next.id)?.reveal({ vertical: "nearest", animated: false }); }
  };
  const remember = () => { const q = untracked(query).trim(); if (q) keep({ words: [q, ...untracked(old).words.filter((w) => w !== q)].slice(0, KEEP) }); };
  const go = (h: Hit | undefined) => {
    if (!h) return;
    if (h.stay) return h.run!();
    remember();
    const { to: at } = h;
    if (at?.name === "chat" && at.at && !untracked(d.hub.events).some((e) => e.id === at.at))
      return void showAlert({ title: h.sub, description: `${h.text ?? h.title}\n\n${L("The chat does not go back that far, so it shows here only.", "对话里已经翻不到这么早的消息，只能在这里看。")}`, actions: [{ id: "ok", label: L("OK", "好"), role: "cancel" }] });
    open.set(false);
    if (h.run) return h.run();
    const { id, kind, icon, title, to } = h;
    keep({ opened: [{ id, kind, icon: icon === "ring" ? "clock" as const : icon, title, to }, ...untracked(old).opened.filter((o) => o.id !== id)].slice(0, KEEP) });
    lead(d, to!, title);
  };
  return { words, groups, count, cut, unfold, opened, again, forget, rows, at, picked, lines, step, go, remember, busy: () => busy() > 0, failed, retry: () => ask(untracked(query).trim()) };
}
type Model = ReturnType<typeof model>;

/** To the page: in a window its place comes along, so the list beside it shows it too; on a phone it opens on top, and back returns. */
function lead(d: Desk, to: To, title: string) {
  if (to.name === "report") return d.read({ src: d.hub.cfg.url + to.path, name: title });
  if (to.name === "project") return d.openProject(to.slug);
  if (to.name === "chat") return d.openChat(to.at);
  if (to.name === "setting") return d.openSettings(to.section);
  const home = ({ card: "today", change: "skills", automation: "automations", skill: "skills", doc: "knowledge", host: "machines" } as Partial<Record<Route["name"], Place>>)[to.name];
  if (home) { if (d.wide()) d.openPlace(home); return d.pick(to); }
  if (to.name === "task" || to.name === "tasks" || to.name === "reports") return d.open(to);
  d.openPlace(to.name as Place);
}

/** Words with what was searched marked in them: bold, and underlined in a window. */
function Marked(props: { text: string; words: string[]; t: TypeName; w?: number; c?: string; lines?: number; you?: boolean; under?: boolean }) {
  // split on a group: every second part is a match
  const parts = () => (props.words.length ? props.text.split(new RegExp(`(${props.words.map(pattern).join("|")})`, "gi")) : [props.text]);
  const mark = () => (props.under ? { fontWeight: "700" as const, textDecorationLine: "underline" as const, textDecorationColor: alpha(colors.text, 0.42), textDecorationThickness: 2 } : { fontWeight: "700" as const, color: props.you ? colors.onYou : colors.text });
  return <T t={props.t} w={props.w} c={props.c} lines={props.lines ?? 1}><Each of={parts()}>{(p, i) => (i() % 2 ? <T t={props.t} w={props.w} c={props.c} style={mark()}>{p()}</T> : p())}</Each></T>;
}
const picture = (h: Hit, size: number) => (h.icon === "ring" ? <Ring size={size - 1} /> : <Icon name={h.icon} size={size} tint={h.icon === "warning" ? colors.warn : h.icon === "more" ? colors.muted : colors.text} />);

export function SearchPanel(props: { desk: Desk }) {
  const d = props.desk, m = model(d), composing = signal(false);
  const close = () => open.set(false);
  dialogLayer(open, close, true);
  // The field keeps the arrows for its caret, and an input method for its candidates: they are taken only while neither needs them.
  effect(() => { if (open() && !composing()) cleanup(keymap.bind({ up: () => m.step(-1), down: () => m.step(1), "ctrl+p": () => m.step(-1), "ctrl+n": () => m.step(1) }, { when: "always", repeat: true })); });
  return (
    <Dialog testID="search-panel" open={open()} animation="fade" closeOnEscape={false} onCancel={close} onOpenChange={({ open: o }) => { if (!o) close(); }} backdropClass="bg-scrim"
      style={isWide() ? { flex: 1, alignItems: "center", paddingTop: Math.max(24, Math.min(84, (windowSize().height - 542) / 2)), paddingHorizontal: 24, paddingBottom: 24 + keyboardFrame().height, pointerEvents: "box-none" } : { flex: 1 }}>
      <If when={isWide()} else={<Small desk={d} m={m} close={close} />}><Large desk={d} m={m} close={close} composing={composing.set} /></If>
    </Dialog>
  );
}
/** The server gave no answer, or gave only its newest. */
const Notes = (props: { m: Model }) => <>
  <If when={props.m.failed()}>
    <H gap={8} testID="search-failed"><T t="subh" c={colors.warn} style={{ flexShrink: 1 }}>{L("The server did not answer. This is only what is on this device.", "服务器没有回答，这里只有这台设备上的内容。")}</T><Button size="sm" variant="ghost" testID="search-retry" label={L("Try again", "重试")} onPress={props.m.retry} /></H>
  </If>
  <If when={props.m.cut()}><T t="subh" c={colors.muted}>{L("Older ones are not listed. More words find them.", "更早的没有列出来，多写几个字就能找到。")}</T></If>
</>;

// ---------------------------------------------------------------- a window

function Large(props: { desk: Desk; m: Model; close: () => void; composing: (on: boolean) => void }) {
  const m = props.m;
  const typed = () => m.words().length > 0;
  const kind = (h: Hit) => h.what ?? KINDS().find((k) => k[0] === h.kind)?.[2];
  return (
    <View style={{ width: "100%", maxWidth: 820, flexShrink: 1, borderRadius: corner.dialog, borderCurve: "continuous", ...sheet() }}>
      <View style={{ flexShrink: 1, borderRadius: corner.dialog, borderCurve: "continuous", overflow: "hidden" }}>
        <H gap={13} style={{ height: 64, flexShrink: 0, paddingLeft: 22, paddingRight: 16, borderBottomWidth: 1, borderBottomColor: colors.line }}>
          <Icon name="search" size={22} weight={2.1} tint={colors.text} />
          <Input testID="search-field" value={query()} onChange={({ value }) => query.set(value)} onCompositionChange={({ composing }) => props.composing(composing)} onSubmit={() => m.go(untracked(m.at))} autoFocus
            placeholder={L("Tasks, projects, skills, knowledge, commands", "搜索任务、项目、Skills、知识和指令")} accessibilityLabel={L("Search", "搜索")} class="placeholder:text-faint" submitBehavior="submit" autoComplete="off" autoCapitalize="none" autoCorrect={false}
            style={{ flex: 1, minWidth: 0, alignSelf: "stretch", color: colors.text, fontSize: 25, fontWeight: "600", backgroundColor: "transparent", borderWidth: 0 }} />
          <If when={m.busy()}><Spinner size={16} tint={colors.faint} /></If>
          <IconButton testID="search-close" icon="close" label={uiWords.close()} shortcut="Esc" onPress={props.close} />
        </H>
        <View style={{ height: 436, flexShrink: 1, flexDirection: "row" }}>
          <Scroll testID="search-results" style={{ flex: 1, minWidth: 0 }} keyboardShouldPersistTaps="handled">
            <View role="listbox" style={{ padding: 8, gap: 2 }}>
              <Each of={m.rows()} key={(h) => h.id}>
                {(h) => {
                  const on = () => m.at()?.id === h().id;
                  return (
                    <View ref={(r) => { if (r) m.lines.set(h().id, r); }} testID={`hit-${h().id}`} role="option" accessibilityLabel={[h().title, h().sub, kind(h())].filter(Boolean).join(L(", ", "，"))} accessibilityState={{ selected: on() }}
                      onPress={() => (on() || h().stay ? m.go(h()) : m.picked.set(h().id))} hoverStyle={on() ? undefined : { backgroundColor: colors.codeFill }} focusStyle={focusRing(-2)}
                      style={{ minHeight: h().sub ? 50 : 40, flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 6, paddingLeft: 12, paddingRight: 14, borderRadius: 12, borderCurve: "continuous", cursor: "default", backgroundColor: on() ? colors.selected : "transparent" }}>
                      <View style={{ width: 22, alignItems: "center", flexShrink: 0 }}>{picture(h(), 18)}</View>
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Marked text={h().title} words={m.words()} t="body" w={500} under c={h().icon === "more" ? colors.muted : undefined} />
                        <If when={h().sub}><T t="subh" c={colors.muted} lines={1}>{[h().sub, h().when].filter(Boolean).join(" · ")}</T></If>
                      </View>
                      <If when={h().icon !== "more"}><T t="subh" c={h().kind === "wait" ? colors.youText : colors.muted} style={{ flexShrink: 0 }}>{kind(h())}</T></If>
                    </View>
                  );
                }}
              </Each>
              <View style={{ paddingHorizontal: 12, paddingTop: 4, gap: 4 }}><Notes m={m} /></View>
            </View>
          </Scroll>
          <View style={{ width: 336, flexShrink: 0, borderLeftWidth: 1, borderLeftColor: colors.line, backgroundColor: colors.list }}>
            <Each of={m.at() ? [m.at()!] : []} key={(h) => h.id}>{(h) => <Beside desk={props.desk} h={h()} words={m.words()} onOpen={() => m.go(h())} close={props.close} />}</Each>
          </View>
        </View>
        <H gap={6} style={{ height: 40, flexShrink: 0, paddingHorizontal: 20, borderTopWidth: 1, borderTopColor: colors.line }}>
          <Kbd keys="↑" /><Kbd keys="↓" /><T t="subh" c={colors.muted} style={{ marginRight: 10 }}>{L("Move", "选择")}</T>
          <Kbd keys="↵" /><T t="subh" c={colors.muted} style={{ marginRight: 10 }}>{L("Open", "打开")}</T>
          <Kbd keys="Esc" /><T t="subh" c={colors.muted} style={{ marginRight: 4 }}>{L("Close", "关闭")}</T>
          <View role="button" testID="search-keys" accessibilityLabel={L("All shortcuts", "全部快捷键")} onPress={() => { props.close(); props.desk.help(); }} hoverStyle={hovered()} focusStyle={focusRing()} style={{ height: 26, justifyContent: "center", paddingHorizontal: 6, borderRadius: 13 }}>
            <T t="subh" c={colors.muted} style={{ textDecorationLine: "underline" }}>{L("All shortcuts", "全部快捷键")}</T>
          </View>
          <View style={{ flex: 1 }} />
          <If when={typed()}><T testID="search-count" t="subh" c={colors.muted} num>{m.count() ? L(`${m.count()} ${m.count() === 1 ? "result" : "results"}`, `${m.count()} 个结果`) : m.busy() ? L("Searching…", "正在找…") : L("Nothing matches", "没有匹配的结果")}</T></If>
        </H>
      </View>
    </View>
  );
}

/** What is picked in the list: enough of it to know whether it is the one. */
function Beside(props: { desk: Desk; h: Hit; words: string[]; onOpen: () => void; close: () => void }) {
  const h = () => props.h;
  const body = () => { const t = h().kind === "talk" ? h().text ?? "" : (h().text ?? "").split("\n").map(plain).join("\n"); return t.length > 700 ? `${t.slice(0, 700)}…` : t; };
  return (
    <View testID="search-beside" style={{ flex: 1, paddingTop: 20, paddingHorizontal: 20, paddingBottom: 18, gap: 14 }}>
      <Scroll style={{ flex: 1 }}>
        <V gap={14}>
          <T t="title2" lines={4} select>{h().kind === "talk" ? h().sub! : h().title}</T>
          <If when={h().live}>{(l) => <H gap={11}><Ring size={20} /><Live t="head">{l()}</Live></H>}</If>
          <If when={h().kind === "talk"} else={<If when={body()}><Marked text={body()} words={props.words} t="body" lines={0} /></If>}>{props.desk.rich(body())}</If>
          <If when={h().event}>{(e) => <Blocks event={e()} ask={false} onTask={(id) => { props.close(); props.desk.open({ name: "task", id }); }} />}</If>
        </V>
      </Scroll>
      <If when={h().forget}>{(forget) => <H><Button testID="search-forget" variant="ghost" size="sm" label={L("Take it off this list", "从最近记录里删掉")} onPress={() => forget()()} /></H>}</If>
      <View>
        <Each of={(h().facts ?? []).filter((f) => f[1])}>
          {(f) => <H gap={12} style={{ height: 28, justifyContent: "space-between", borderTopWidth: 1, borderTopColor: colors.line }}><T t="subh" c={colors.muted}>{f()[0]}</T><T t="subh" w={500} num lines={1} style={{ flexShrink: 1 }}>{f()[1]!}</T></H>}
        </Each>
      </View>
      <Button testID="search-open" variant="primary" size="lg" accessibilityLabel={h().verb ?? L("Open", "打开")} label={`${h().verb ?? L("Open", "打开")}  ↵`} onPress={props.onOpen} />
    </View>
  );
}

// ---------------------------------------------------------------- a phone

function Small(props: { desk: Desk; m: Model; close: () => void }) {
  const d = props.desk, m = props.m;
  const typed = () => m.words().length > 0, zero = () => typed() && !m.count();
  /** With a keyboard (a narrow window) the row Return opens is marked. */
  const row = (h: () => Hit) => (
    <View ref={(r) => { if (r) m.lines.set(h().id, r); }} style={{ backgroundColor: !touch && m.at()?.id === h().id ? colors.selected : "transparent" }}>
      <Row testID={`hit-${h().id}`} label={[h().title, h().sub].filter(Boolean).join(L(", ", "，"))} lead={picture(h(), 21)} title={<Marked text={h().title} words={m.words()} t="row" lines={2} c={h().icon === "more" ? colors.muted : undefined} />}
        sub={h().sub ? <Marked text={h().sub!} words={m.words()} t="subh" c={colors.muted} /> : undefined} trail={typed() ? h().when : undefined} onPress={() => m.go(h())}
        {...(h().forget ? { beside: <View style={{ marginRight: -10 }}><IconButton testID={`forget-${h().id}`} icon="close" size="sm" tint={colors.faint} label={L(`Remove “${h().title}”`, `删掉「${h().title}」`)} onPress={() => h().forget?.()} /></View> } : {})} />
    </View>
  );
  /** Empties one of the two lists, at the end of its heading. */
  const clear = (list: "words" | "opened") => (
    <View role="button" testID={`clear-${list}`} accessibilityLabel={list === "words" ? L("Clear what was searched", "清空最近找过") : L("Clear what was opened", "清空最近打开")} onPress={() => m.forget(list)} hitSlop={12} activeStyle={{ opacity: 0.6 }} focusStyle={focusRing()} style={{ borderRadius: 10 }}><T t="subh" c={colors.muted}>{L("Clear", "清空")}</T></View>
  );
  return (
    <View style={{ flex: 1, ...ground() }}>
      <H gap={10} style={{ paddingTop: safeArea().top + 6, paddingHorizontal: 16, flexShrink: 0 }}>
        <SearchField testID="search-field" value={query()} onChange={query.set} onClear={() => query.set("")} onSubmit={() => (touch ? m.remember() : m.go(untracked(m.at)))} autoFocus loading={m.busy()} style={{ flex: 1 }}
          placeholder={L("Search", "搜索")} clearLabel={L("Clear search", "清除搜索")} />
        <IconButton testID="search-close" icon="close" variant="float" label={uiWords.close()} onPress={props.close} />
      </H>
      <Scroll testID="search-results" style={{ flex: 1 }} contentStyle={{ overflow: "hidden" }} keyboardShouldPersistTaps="handled">
        <View style={{ paddingTop: 26, paddingHorizontal: 16, paddingBottom: Math.max(safeArea().bottom, keyboardFrame().height) + 24, gap: typed() ? 18 : 22 }}>
          <If when={typed()} else={
            <>
              <T t="large" header>{L("What are you looking for?", "找什么？")}</T>
              <If when={!m.opened().length && !m.again().length}><T c={colors.muted}>{L("Tasks, projects, skills, knowledge, automations, reports, what was said, and Noob’s own pages and commands.", "任务、项目、Skills、知识库、自动化、报告、说过的话，还有 Noob 自己的页面和指令。")}</T></If>
              <If when={m.again().length}><Group testID="searched" title={L("Searched lately", "最近找过")} trailing={clear("words")}><Each of={m.again()} key={(h) => h.id}>{(h) => row(h)}</Each></Group></If>
              <If when={m.opened().length}><Group testID="opened" title={L("Opened lately", "最近打开")} trailing={clear("opened")}><Each of={m.opened()} key={(h) => h.id}>{(h) => row(h)}</Each></Group></If>
            </>
          }>
            <If when={!zero()} else={
              <If when={!m.busy()} else={<T t="large" header>{L("Searching…", "正在找…")}</T>}>
                <V gap={14} testID="search-nothing" style={{ paddingTop: 8, alignItems: "flex-start" }}>
                  <T t="large" header>{L(`Nothing for “${query().trim()}”`, `没有找到「${query().trim()}」`)}</T>
                  <T c={colors.muted}>{L("Try other words, or hand it over to Noob.", "换个词试试，或者直接交代给 Noob。")}</T>
                  <Button testID="search-ask" variant="primary" size="lg" icon="compose" label={L("Hand over a job", "交代一件事")} onPress={() => m.go(handOver(d))} />
                </V>
              </If>
            }>
              <T t="large" header num testID="search-count">{L(`${m.count()} found`, `找到 ${m.count()} 处`)}</T>
            </If>
            <Each of={m.groups()} key={(g) => g.kind}>
              {(g) => (
                <If when={g().kind === "wait"} else={<Group testID={`found-${g().kind}`} title={g().title}><Each of={[...g().hits, ...m.unfold(g())]} key={(h) => h.id}>{(h) => row(h)}</Each></Group>}>
                  <Group you testID="found-wait">
                    <Each of={[...g().hits, ...m.unfold(g())]} key={(h) => h.id}>
                      {(h) => (
                        <View ref={(r) => { if (r) m.lines.set(h().id, r); }} testID={`hit-${h().id}`} role="button" accessibilityLabel={[h().title, h().sub].filter(Boolean).join(L(", ", "，"))} onPress={() => m.go(h())} activeStyle={{ backgroundColor: colors.youFill }} focusStyle={focusRing(-3)}
                          style={{ gap: 6, paddingTop: 15, paddingBottom: 14, paddingHorizontal: 16, backgroundColor: !touch && m.at()?.id === h().id ? colors.youFill : "transparent" }}>
                          <RowLine you />
                          <Marked you text={h().title} words={m.words()} t="title2" c={colors.onYou} lines={3} />
                          <If when={h().sub}><H gap={10}><View style={{ flex: 1, minWidth: 0 }}><Marked you text={h().sub!} words={m.words()} t="subh" c={colors.onYou} /></View><T t="subh" c={colors.onYou} num>{h().when}</T></H></If>
                        </View>
                      )}
                    </Each>
                  </Group>
                </If>
              )}
            </Each>
            <Notes m={m} />
          </If>
        </View>
      </Scroll>
    </View>
  );
}
