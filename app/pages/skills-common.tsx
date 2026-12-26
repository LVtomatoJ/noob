// Shared pure helpers and small visual parts for the Skills pages: SKILL.md parsing, wording, outcome marks, diffs, evidence and logs.
import { effect, signal, Text, untracked, View } from "nsh";
import { Menu } from "nsh/base";
import type { Desk } from "../desk";
import { type FileChange, fileChanges, type Part } from "../diff";
import { L } from "../i18n";
import { tasksOf } from "../knowledge";
import { ago, clock, failure, MONO, Problem, showAlert } from "../parts";
import { type PendingBrief, type Skill, type SkillDetail, type SkillFile, type SkillLog, skillSummary, type SkillVersion } from "../skills";
import { Badge, Button, Card, colors, corner, dense, focusRing, Group, H, hovered, Icon, type IndicatorStatus, menuBox, menuEnter, MenuPanel, MenuRow, Row, soft, T, tints, touch, V } from "../ui";

// ---------------------------------------------------------------- SKILL.md
/** SKILL.md in three: its front matter, the description in it, and the text the agent follows. */
export function skillParts(md: string): { front: string[]; description: string; body: string } {
  const m = md.match(/^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)(?:[ \t]*\r?\n)*([\s\S]*)$/);
  if (!m) return { front: [], description: "", body: md };
  const front = m[1].split(/\r?\n/), [at, end] = descriptionAt(front);
  if (at < 0) return { front, description: "", body: m[2] };
  const first = front[at].replace(/^description:[ \t]*/, "").replace(/^[>|][+-]?\s*$/, "").replace(/^(["'])(.*)\1$/, "$2");
  return { front, description: [first, ...front.slice(at + 1, end)].map((l) => l.trim()).filter(Boolean).join(" "), body: m[2] };
}
export const descriptionAt = (front: string[]): [number, number] => {
  const at = front.findIndex((l) => l.startsWith("description:"));
  let end = at + 1;
  while (at >= 0 && end < front.length && /^\s|^$/.test(front[end])) end++;
  return [at, end];
};
/** One line of text as YAML reads it back: plain where that is safe, else a folded block, which needs no escapes. */
const describeYaml = (text: string) => { const t = text.trim().replace(/\s+/g, " "); return /^[\p{L}\p{N}]/u.test(t) && !/:(?: |$)| #/.test(t) ? [`description: ${t}`] : ["description: >-", `  ${t}`]; };
/** SKILL.md with another description and text. The rest of its front matter stays as it is, letter for letter. */
export function editSkill(md: string, description: string, body: string): string {
  const old = skillParts(md);
  if (old.description === description && old.body === body) return md;
  const [at, end] = descriptionAt(old.front);
  const front = old.description === description ? old.front : at < 0 ? [...old.front, ...describeYaml(description)] : [...old.front.slice(0, at), ...describeYaml(description), ...old.front.slice(end)];
  return `---\n${front.join("\n")}\n---\n\n${body.trim()}\n`;
}
/** For reading on the skill's page: its headings go below the page's own title (code keeps its #). */
export const forPage = (md: string) => md.split(/(^```[\s\S]*?^```)/m).map((part, i) => (i % 2 ? part : part.replace(/^#{1,4}(?= )/gm, "##$&"))).join("");

/** What the front matter says beyond name and description: it can change how a runner runs the skill. */
export function extraFront(front: string[]): string {
  const [at, end] = descriptionAt(front);
  return front.filter((l, i) => l.trim() && !l.startsWith("name:") && (at < 0 || i < at || i >= end)).join("\n");
}

/** A plain bulleted or numbered list (optionally under one `# Heading`) can be read as numbered rules; richer markdown stays markdown. */
export function simpleSteps(body: string): string[] | null {
  const raw = body.trim().split(/\r?\n/).map((l) => l.trim());
  const start = raw[0]?.startsWith("# ") ? 1 : 0;
  const lines = raw.slice(start).filter(Boolean);
  if (!lines.length || lines.length > 20) return null;
  const out: string[] = [];
  for (const l of lines) {
    const m = l.match(/^(?:[-*]|\d+[.)])\s+(.+)$/);
    if (!m || /```|\[[^\]]+\]\([^)]+\)|`|[*_]|^#/.test(m[1])) return null;
    out.push(m[1]);
  }
  return out;
}

export const NAME = /^(?!.*--)[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
/** The store takes this much for a description: it is read for every task. */
export const DESCRIPTION_MAX = 1024;
export const describeProblem = (text: string) => (!text.trim() ? L("Say when to use it: Noob picks a skill by its description.", "写一句什么时候用它：Noob 靠描述来挑选。") : text.trim().length > DESCRIPTION_MAX ? L(`The description is too long (${text.trim().length} of ${DESCRIPTION_MAX} characters).`, `描述太长了（${text.trim().length} 字，最多 ${DESCRIPTION_MAX}）。`) : "");
export const DESCRIPTION_HINT = () => L("Noob decides from this line alone whether to open the skill.", "Noob 只看这一句来决定要不要打开它。");

// ---------------------------------------------------------------- in words
export const ORIGIN = (): Record<string, string> => ({ builtin: L("Ships with Noob", "Noob 自带"), owner: L("Written by you", "你写的"), learned: L("Learned from work", "学来的") });
export const STATE = (): Record<string, string> => ({ active: L("In use", "在用"), rejected: L("Turned down", "没采纳"), rolled_back: L("Taken back", "已退回"), proposed: L("Waits for you", "等你确认") });
export const OUTCOME = (): Record<string, { text: string; mark: IndicatorStatus }> => ({
  done: { text: L("done", "完成"), mark: "done" }, failed: { text: L("failed", "失败"), mark: "error" },
  reopened: { text: L("sent back by you", "被你退回"), mark: "waiting" }, blocked: { text: L("stopped to ask you", "停下来问你"), mark: "waiting" },
});
export const outcome = (o: string) => OUTCOME()[o]?.text ?? o;
/** "18 次完成，2 次被你退回", or "" when no run used it. */
export const results = (o: SkillVersion["outcomes"]) => (["done", "reopened", "failed", "blocked"] as const).flatMap((k) => (o[k] ? [L(`${o[k]} ${outcome(k)}`, `${o[k]} 次${outcome(k)}`)] : [])).join(L(", ", "，"));
export const ACTION = (): Record<string, string> => ({
  seeded: L("Came with Noob", "随 Noob 提供"), proposed: L("Change proposed", "提出改动"), "removal proposed": L("Removal proposed", "提议移除"), approved: L("Published after your approval", "你确认后发布"), published: L("Published", "发布"),
  "published by learning": L("Went live by itself (low risk)", "低风险，自动生效"), saved: L("Saved", "保存新版"), "rolled back": L("Went back to this version", "退回到这一版"), rejected: L("Turned down", "没采纳"),
  archived: L("Archived", "归档"), restored: L("Restored", "恢复"), locked: L("Locked", "锁定"), unlocked: L("Unlocked", "解锁"),
  "learning mode: review": L("Changes wait for you", "改动先问你"), "learning mode: auto": L("Low-risk changes go live by themselves", "低风险改动自动生效"),
});
export const who = (by: string) => (by === "owner" ? L("you", "你") : /^noo[pb]$/.test(by) ? "Noob" : by.replace("/", " · "));
export const times = (n: number) => (n ? L(`${n} ${n === 1 ? "use" : "uses"}`, `${n} 次`) : L("not used yet", "没用过"));
export const used = (s: Skill) => (s.uses ? L(`used ${s.uses === 1 ? "once" : `${s.uses} times`}, last ${ago(s.last_used)}`, `用过 ${s.uses} 次，最近一次是 ${ago(s.last_used)}`) : L("not used yet", "还没用过"));
export const projectName = (d: Desk, scope: string) => (scope ? d.projects.list().find((c) => c.slug === scope)?.name || scope : L("Every project", "所有项目"));
export const kb = (n: number) => (n < 1024 ? `${n} B` : `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`);
export const SHIPPED = /^shipped with \S+$/;
export const noteWords = (note = "") => note
  .replace(/^Brought over from the fleet's former roles, policies and notes\.$/, L("Put together from the earlier roles, rules and notes.", "由以前的分工、规则和笔记整理而来。")).replace(/^noob migrate$/, L("The move from the earlier version", "从旧版搬过来"))
  .replace(SHIPPED, L("Ships with Noob", "Noob 自带"))
  .replace(/^A Noob release ships this version\.$/, L("A Noob release ships this version.", "新版 Noob 自带的就是这一版。")).replace(/^Noob release$/, L("Noob release", "Noob 新版本"))
  .replace(/^v(\d+): (\d+) of (\d+) runs failed or were reopened, v(\d+): (\d+) of (\d+)$/, (all, v, n, of, pv, pn, pof) => L(all, `v${v} 的 ${of} 次里有 ${n} 次失败或被退回，v${pv} 是 ${pof} 次里 ${pn} 次`));

const logDid = (l: SkillLog) => `${ACTION()[l.action] ?? l.action}${l.version ? ` v${l.version}` : ""}`;
/** A line of the log: what happened, to which version, and what was said about it. Only what the owner did names who. */
export const logWords = (l: SkillLog) => [logDid(l), l.by === "owner" && l.action !== "approved" ? who(l.by) : "", noteWords(l.note)].filter(Boolean).join(" · ");

/** Why the store wants the owner to look (`assess` there), in the owner's words. */
export function riskWords(reason: string): string {
  const say: [RegExp, (x: string) => string][] = [
    [/^runs code: (.+)$/, (x) => L(`Adds or changes a program Noob can run: ${x}`, `新增或改了 Noob 会运行的程序：${x}`)],
    [/^removes more than half/, () => L("Removes more than half of the text", "删掉了一半以上的内容")],
    [/^removes the skill$/, () => L("Noob stops using this method", "Noob 以后不再用这套做法")],
    [/^removes (.+)$/, (x) => L(`Removes the file ${x}`, `删掉了文件 ${x}`)],
    [/^front matter changes how it runs: (.+)$/, (x) => L(`Changes how it is run: ${x}`, `改变了它的运行方式：${x}`)],
    [/^wording about approvals, permissions or credentials: "([\s\S]+)"$/, (x) => L(`Touches approvals, permissions or keys: “${x}”`, `涉及审批、权限或密钥：「${x}」`)],
    [/^replaces the shared skill \S+ in (.+)$/, (x) => L(`Takes the place of the shared skill of that name in ${x}`, `在 ${x} 里会替代同名的通用 Skill`)],
    [/^this exact content was in use as (v\d+) and was taken back$/, (x) => L(`The same content was in use as ${x} and was taken back`, `和用过又退回的 ${x} 内容一样`)],
    [/^made from (.+) is in use$/, (x) => { const [from, now] = x.split(", but "); return /^v/.test(from) ? L(`Made from ${from}, not from ${now}, which is in use`, `是在 ${from} 上改的，不是在用的 ${now}`) : L(`Does not say which version it was made from; ${now} is in use`, `没有说明是在哪一版上改的，在用的是 ${now}`); }],
    [/^drops a rule: "([\s\S]+)"$/, (x) => L(`Drops a rule: “${x}”`, `去掉了一条规矩：「${x}」`)],
  ];
  for (const [re, words] of say) { const m = reason.match(re); if (m) return words((m[1] ?? "").replace(/^[-*] /, "")); }
  return reason;
}

/** Most-used first, then alphabetically. */
export const sortSkills = (list: Skill[]) => [...list].sort((a, b) => b.uses - a.uses || a.name.localeCompare(b.name));
/** A skill just written by the owner or waiting for a change stays in sight instead of folding under Unused. */
export const isFreshOwner = (s: Skill, recent: Set<string>) =>
  recent.has(s.id) || !!s.pending || (s.origin === "owner" && !!s.updated && Date.now() - Date.parse(s.updated) < 86_400_000);

export const isRemoval = (v: SkillVersion) => !v.hash;
/** Going back also sets `prev`, to a newer version: the one it was written after is the nearest older one then. */
export const beforeVersion = (s: SkillDetail, v: SkillVersion) =>
  v.prev && v.prev < v.version ? v.prev : s.versions.find((x) => x.version < v.version && !isRemoval(x))?.version ?? 0;
export const canRollback = (s: SkillDetail, v: SkillVersion) =>
  v.version !== s.version && !isRemoval(v) && (v.state === "superseded" || v.state === "rolled_back") && s.status === "active";

export const versionTitle = (v: SkillVersion) =>
  v.headline || (v.note && !SHIPPED.test(v.note) ? noteWords(v.note) : skillSummary(v) || ORIGIN()[v.origin] || `v${v.version}`);
export const versionByLine = (v: SkillVersion) => {
  return [v.state === "proposed" ? L("Proposed by Noob", "Noob 提出") : ORIGIN()[v.origin], ago(v.ts)].filter(Boolean).join(" · ");
};
export const pendingTitle = (s: Skill, brief?: PendingBrief) => {
  if (brief?.removal) return L(`Remove ${s.name}`, `移除 ${s.name}`);
  if (brief?.headline) return brief.headline;
  if (!s.version) return L(`New skill: ${s.name}`, `新 Skill：${s.name}`);
  return L(`${s.name} → v${s.pending}`, `${s.name} 要改成 v${s.pending}`);
};
export const pendingListTitle = (s: Skill, brief?: PendingBrief) => {
  if (brief?.removal) return L(`Remove ${s.name}`, `移除 ${s.name}`);
  if (!s.version) return L(`New skill: ${s.name}`, `新 Skill：${s.name}`);
  return L(`${s.name} → v${s.pending}`, `${s.name} 要改成 v${s.pending}`);
};
export const pendingSub = (s: Skill, brief?: PendingBrief) => {
  if (brief?.headline) return brief.headline;
  if (brief?.note) return noteWords(brief.note);
  return skillSummary(s);
};
export const pendingCardBody = (s: Skill, brief?: PendingBrief) => {
  if (brief?.removal) return brief.note ? `${s.name}${L(": ", "：")}${noteWords(brief.note)}` : L(`${s.name}: proposed for removal.`, `${s.name} 提议移除。`);
  if (brief?.note) return `${s.name}${L(": ", "：")}${noteWords(brief.note)}`;
  return `${s.name}${L(": ", "：")}${skillSummary(s)}`;
};

export const ask = async (title: string, description: string, action: string) =>
  (await showAlert({ title, description, actions: [{ id: "cancel", label: L("Cancel", "取消"), role: "cancel" }, { id: "go", label: action }] })).action === "go";

// ---------------------------------------------------------------- outcomes & marks
export function outcomeCounts(o: SkillVersion["outcomes"]) {
  const done = o.done ?? 0, reopened = o.reopened ?? 0, failed = o.failed ?? 0, blocked = o.blocked ?? 0;
  const total = done + reopened + failed + blocked, open = total - done;
  return { done, reopened, failed, blocked, bad: reopened + failed, total, open };
}

export function openPhrase(o: SkillVersion["outcomes"]): string {
  const c = outcomeCounts(o);
  if (c.open === 0) return L("All done on the first try", "全部一遍做成");
  if (c.reopened > 0 && !c.failed && !c.blocked) return L(`${c.reopened} sent back by you`, `${c.reopened} 次被你退回`);
  if (c.failed > 0 && !c.reopened && !c.blocked) return L(`${c.failed} failed`, `${c.failed} 次失败`);
  return results({ reopened: c.reopened, failed: c.failed, blocked: c.blocked });
}

export function marksLegend(vs: SkillVersion[]): string {
  let reopened = 0, failed = 0, blocked = 0;
  for (const v of vs) { reopened += v.outcomes.reopened ?? 0; failed += v.outcomes.failed ?? 0; blocked += v.outcomes.blocked ?? 0; }
  if (reopened && !failed && !blocked) return L("One mark per task; open ones were sent back by you.", "一格是一次任务，空的是被你退回的。");
  if (failed && !reopened && !blocked) return L("One mark per task; open ones failed.", "一格是一次任务，空的是没做成的。");
  if (reopened || failed || blocked) return L("One mark per task; open ones were sent back or failed.", "一格是一次任务，空的是被退回或没做成的。");
  return L("One mark per task; every one finished on the first try.", "一格是一次任务，每次都一遍做成。");
}

/** Pick up to two versions with outcomes to compare side by side: current and its predecessor (or the last two with runs). */
export function versionsToCompare(s: SkillDetail): { primary: SkillVersion; other: SkillVersion | null; currentUnused: boolean } | null {
  const cur = s.versions.find((v) => v.version === s.version && !isRemoval(v));
  const withRuns = s.versions.filter((v) => !isRemoval(v) && outcomeCounts(v.outcomes).total > 0);
  if (!withRuns.length) return null;
  if (cur && outcomeCounts(cur.outcomes).total > 0) {
    const prevId = beforeVersion(s, cur);
    const other = (prevId ? withRuns.find((v) => v.version === prevId) : undefined) ?? withRuns.find((v) => v.version < cur.version) ?? null;
    return { primary: cur, other, currentUnused: false };
  }
  // the current version has no runs yet: still show the previous versions that do
  return { primary: withRuns[0], other: withRuns[1] ?? null, currentUnused: !!cur && s.status === "active" };
}

/** One mark per task: filled = finished on the first try, open = sent back / failed / blocked. Capped at 60 scaled marks. */
export function OutcomeMarks(props: { done: number; open: number; color: string; openColor?: string; round?: boolean; maxWidth?: number; label: string }) {
  const total = () => props.done + props.open;
  const cells = () => {
    const t = total();
    if (!t) return { fill: 0, ring: 0 };
    if (t <= 60) return { fill: props.done, ring: props.open };
    const ring = props.open ? Math.max(1, Math.round((props.open / t) * 60)) : 0;
    const fill = props.done ? Math.max(1, 60 - ring) : 0;
    return { fill, ring };
  };
  const r = () => (props.round ? 5 : 3);
  const gap = () => (props.round ? 5 : 4);
  const items = () => { const c = cells(); return Array.from({ length: c.fill + c.ring }, (_, k) => k < c.fill); };
  return (
    <View accessibilityLabel={props.label} style={{ flexDirection: "row", flexWrap: "wrap", gap: gap(), maxWidth: props.maxWidth ?? (props.round ? 140 : 292) }}>
      <Each of={items()}>
        {(ok) => (
          <View style={{
            width: 9, height: 9, borderRadius: r(),
            ...(ok() ? { backgroundColor: props.color } : { borderWidth: props.round ? 2 : 1.75, borderColor: props.openColor ?? props.color }),
          }} />
        )}
      </Each>
    </View>
  );
}

/** Side-by-side outcome comparison for a skill: a raised card on a phone, editorial figures on a desktop. */
export function VersionScores(props: { skill: SkillDetail; onCompare?: () => void }) {
  const pair = () => versionsToCompare(props.skill);
  const isLive = (v: SkillVersion) => v.version === props.skill.version && props.skill.status === "active";
  const canCompare = () => props.skill.versions.filter((v) => !isRemoval(v)).length > 1;
  const desktopUnit = (v: SkillVersion) => {
    const c = outcomeCounts(v.outcomes);
    if (!c.open) return L(`/ ${c.total} done first try`, `/ ${c.total} 次一遍做成`);
    if (c.failed && !c.reopened && !c.blocked) return L(`/ ${c.total} done, ${c.failed} failed`, `/ ${c.total} 次做成，${c.failed} 次没做成`);
    return L(`/ ${c.total} done first try`, `/ ${c.total} 次一遍做成`);
  };
  const phoneHalf = (v: SkillVersion, highlight: boolean) => {
    const c = outcomeCounts(v.outcomes), col = highlight ? colors.text : colors.muted;
    return (
      <View style={{ flex: 1, minWidth: 0, gap: 9 }}>
        <View style={{ gap: 2 }}>
          <H gap={7} style={{ minHeight: 21 }}>
            <T t="subh" w={600} c={colors.text}>{`v${v.version}`}</T>
            <If when={isLive(v)}><Badge label={L("In use", "在用")} variant="ok" /></If>
          </H>
          <H gap={5} style={{ alignItems: "baseline" }}>
            <T w={700} num c={col} style={{ fontSize: 38, lineHeight: 44, letterSpacing: -1 }}>{String(c.done)}</T>
            <T w={500} c={colors.muted} style={{ fontSize: 16, lineHeight: 22 }}>{L("done", "次完成")}</T>
          </H>
        </View>
        <OutcomeMarks done={c.done} open={c.open} color={col} round label={`v${v.version}: ${c.done}/${c.total}, ${openPhrase(v.outcomes)}`} />
        <T t="subh" c={colors.muted}>{openPhrase(v.outcomes)}</T>
      </View>
    );
  };
  const desktopCol = (v: SkillVersion, highlight: boolean) => {
    const c = outcomeCounts(v.outcomes), col = highlight ? colors.text : colors.muted;
    return (
      <V gap={9} style={{ flexGrow: 1, flexShrink: 1, flexBasis: 190 }}>
        <View>
          <T t="subh" c={colors.muted}>{isLive(v) ? L(`v${v.version}, in use`, `v${v.version}，在用`) : `v${v.version}`}</T>
          <H gap={6} style={{ alignItems: "baseline", flexWrap: "wrap" }}>
            <T w={700} num c={col} style={{ fontSize: 40, lineHeight: 46, letterSpacing: -1 }}>{String(c.done)}</T>
            <T w={500} c={colors.muted} num style={{ fontSize: 17, lineHeight: 22 }}>{desktopUnit(v)}</T>
          </H>
        </View>
        <OutcomeMarks done={c.done} open={c.open} color={col} openColor={colors.muted} label={`v${v.version}: ${c.done}/${c.total}, ${openPhrase(v.outcomes)}`} />
      </V>
    );
  };
  return (
    <If when={pair()}>
      {(p) => (
        <If when={dense()} else={
          <Card testID="skill-scores">
            <View style={{ flexDirection: "row", gap: 18, paddingHorizontal: 16, paddingTop: 14, paddingBottom: 15 }}>
              {phoneHalf(p().primary, isLive(p().primary))}
              <If when={p().other}>
                {(o) => <>
                  <View style={{ width: 0.75, backgroundColor: colors.line }} />
                  {phoneHalf(o(), isLive(o()))}
                </>}
              </If>
            </View>
          </Card>
        }>
          <V testID="skill-scores" gap={14}>
            <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: 40, rowGap: 18, alignItems: "flex-start" }}>
              {desktopCol(p().primary, isLive(p().primary))}
              <If when={p().other}>{(o) => desktopCol(o(), isLive(o()))}</If>
            </View>
            <If when={p().other || canCompare()}>
              <H gap={10}>
                <T t="subh" c={colors.muted} style={{ flex: 1 }}>{marksLegend([p().primary, ...(p().other ? [p().other!] : [])])}</T>
                <If when={canCompare() && props.onCompare}>
                  <Button testID="skill-compare-versions" size="sm" label={L("Compare versions", "比较两个版本")} onPress={() => props.onCompare!()} />
                </If>
              </H>
            </If>
          </V>
        </If>
      )}
    </If>
  );
}

// ---------------------------------------------------------------- what changed (unified diff)
const signColor = (op: string) => (op === "+" ? colors.up : op === "-" ? colors.down : colors.muted);
const signBg = (op: string) => (op === "+" ? tints.up : op === "-" ? tints.down : "transparent");

function DiffRows(props: { part: Part }) {
  const open = signal(false);
  const p = () => props.part;
  const count = () => p().rows.length;
  const label = () => (p().op === " " ? L(`${count()} unchanged lines`, `${count()} 行没有变化`) : p().op === "+" ? L(`${count()} more added lines`, `还有 ${count()} 行新增`) : L(`${count()} more removed lines`, `还有 ${count()} 行删除`));
  return (
    <If when={!p().fold || open()} else={
      <View role="button" accessibilityLabel={label()} onPress={() => open.set(true)} hoverStyle={hovered()} style={{ minHeight: touch ? 44 : 28, justifyContent: "center", paddingHorizontal: 14, backgroundColor: colors.codeFill }}>
        <T t="foot" c={colors.muted}>{label()}</T>
      </View>}>
      <View style={{ paddingVertical: p().op === " " ? 0 : 2, backgroundColor: signBg(p().op) }}>
        <Each of={p().rows}>
          {(r) => (
            <View style={{ flexDirection: "row", gap: 8, paddingHorizontal: 12, paddingVertical: 1 }}>
              <Text style={{ width: 10, flexShrink: 0, fontFamily: MONO, fontSize: dense() ? 12.5 : 13, lineHeight: 20, fontWeight: "600", color: signColor(r().op) }}>{r().op === " " ? "" : r().op}</Text>
              <Text style={{ flex: 1, minWidth: 0, fontFamily: MONO, fontSize: dense() ? 12.5 : 13, lineHeight: 20, color: signColor(r().op), userSelect: "text" }}>{r().text || " "}</Text>
            </View>
          )}
        </Each>
      </View>
    </If>
  );
}

function FileDiffCard(props: { file: FileChange; open: boolean }) {
  const open = signal(untracked(() => props.open));
  const f = () => props.file;
  const badge = () => (f().state === "added" ? L("New file", "新文件") : f().state === "removed" ? L("Removed", "删除") : "");
  return (
    <Card>
      <View role="button" accessibilityLabel={L(`Changes in ${f().path}`, `${f().path} 的改动`)} accessibilityState={{ expanded: open() }} onPress={() => open.set(!open())} hoverStyle={hovered()} focusStyle={focusRing(-2)}
        style={{ minHeight: touch ? 46 : 42, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 14 }}>
        <Icon name={f().exec ? "terminal" : "document"} size={17} tint={colors.text} />
        <Text style={{ flexShrink: 1, minWidth: 0, fontFamily: MONO, fontSize: 12.5, fontWeight: "600", color: colors.text, numberOfLines: 1 }}>{f().path}</Text>
        <If when={badge()}><Badge label={badge()} size="sm" /></If>
        <If when={f().exec}><Badge label={L("Runnable", "可运行")} size="sm" /></If>
        <View style={{ flex: 1 }} />
        <If when={f().added}><T t="row" w={600} num c={colors.up}>{`+${f().added}`}</T></If>
        <If when={f().removed}><T t="row" w={600} num c={colors.down}>{`−${f().removed}`}</T></If>
        <Icon name={open() ? "chevron-down" : "chevron"} size={14} weight={2.4} tint={colors.muted} />
      </View>
      <If when={open()}>
        <View style={{ borderTopWidth: 0.75, borderTopColor: colors.line, backgroundColor: colors.codeFill }}>
          <If when={f().parts} else={<View style={{ padding: 14 }}><T t="subh" c={colors.muted}>{L("Not a text file: its content cannot be shown here.", "不是文本文件，这里看不到内容。")}</T></View>}>
            {(parts) => <Each of={parts()}>{(p) => <DiffRows part={p()} />}</Each>}
          </If>
        </View>
      </If>
    </Card>
  );
}

export type VersionReader = (version: number) => Promise<SkillDetail | string>;
export const makeReader = (d: Desk, id: string): VersionReader => async (v) => {
  const r = await d.skills.readVersion(id, v);
  return r.ok ? r.data : failure(r);
};

/** How version `to` differs from version `from` (0: from nothing). `ready` once it is on screen. */
export function Compare(props: { read: VersionReader; from: number; to: number; ready?: () => void; testID?: string }) {
  const got = signal<FileChange[] | string | null>(null);
  let turn = 0;
  const load = async (from: number, to: number) => {
    const mine = ++turn;
    got.set(null);
    const [a, b] = await Promise.all([from ? props.read(from) : null, props.read(to)]);
    if (mine !== turn) return;
    if (typeof a === "string" || typeof b === "string") return void got.set(typeof a === "string" ? a : (b as string));
    got.set(fileChanges(a?.files ?? [], b.files));
    props.ready?.();
  };
  effect(() => { const from = props.from, to = props.to; untracked(() => void load(from, to)); });
  const files = () => { const g = got(); return Array.isArray(g) ? g : null; };
  return (
    <If when={files()} else={<If when={typeof got() === "string"} else={<T t="subh" c={colors.muted}>{L("Loading the changes…", "正在读取改动…")}</T>}><Problem text={String(got())} again={() => void load(props.from, props.to)} /></If>}>
      {(list) => (
        <If when={list().length} else={<T t="subh" c={colors.muted}>{L("The files are the same.", "文件内容没有变化。")}</T>}>
          <V testID={props.testID ?? "diff"} gap={12}>
            <Each of={list()} key={(f) => f.path}>{(f, i) => <FileDiffCard file={f()} open={i() < 6} />}</Each>
          </V>
        </If>
      )}
    </If>
  );
}

/** What a change rests on: tasks open their page, answered decisions their record, anything else is only said. */
export function Evidence(props: { desk: Desk; items: string[] }) {
  const d = props.desk, tasks = tasksOf(d.hub);
  effect(() => tasks.want(props.items.flatMap((e) => e.match(/^T-[\w-]+$/) ?? [])));
  const target = (e: string) => {
    const [task] = e.match(/\bT-[\w-]+/) ?? [], [card] = e.match(/\bD-[\w-]+/) ?? [];
    if (task) return () => d.open({ name: "task", id: task });
    if (!card) return undefined;
    const waits = d.hub.status()?.decisions.find((x) => x.id === card);
    return waits ? (waits.task ? () => d.open({ name: "task", id: waits.task! }) : undefined) : () => d.open({ name: "doc", path: `decisions/closed/${card}.md` });
  };
  const label = (e: string) => tasks.find(e)?.title ?? e;
  return (
    <If when={props.items.length}>
      <H gap={6} style={{ flexWrap: "wrap" }}>
        <T t="foot" c={colors.muted}>{L("Because of", "依据")}</T>
        <Each of={props.items}>
          {(e) => <If when={target(e())} else={<T t="foot" select>{noteWords(e())}</T>}>{(go) => <Button size="sm" label={label(e())} onPress={() => go()()} />}</If>}
        </Each>
      </H>
    </If>
  );
}

/** Chronological audit log of a skill. */
export function SkillLogList(props: { log: SkillLog[] }) {
  return (
    <V testID="skill-log" gap={8}>
      <Each of={props.log}>
        {(l) => (
          <View style={{ flexDirection: "row", gap: 12 }}>
            <T t="foot" c={colors.faint} num style={{ width: 104, flexShrink: 0 }}>{clock(l().ts)}</T>
            <Text style={{ flex: 1, minWidth: 0, fontSize: dense() ? 13 : 14, lineHeight: 20, color: colors.muted, userSelect: "text" }}>
              <Text style={{ color: colors.text }}>{logDid(l())}</Text>
              {logWords(l()).slice(logDid(l()).length)}
            </Text>
          </View>
        )}
      </Each>
    </V>
  );
}

/** Scope selector for a new skill: all projects or one active project. */
export function ScopePicker(props: { desk: Desk; scope: string; onPick: (slug: string) => void; testID?: string }) {
  const d = props.desk;
  const projects = () => d.projects.list().filter((c) => c.status === "active");
  const value = () => projectName(d, props.scope);
  const trigger = () => (
    <If when={dense()} else={
      <View role="button" testID={props.testID ?? "skill-scope"} accessibilityLabel={`${L("For", "用在")}${L(": ", "：")}${value()}`}>
        <Group>
          <Row title={L("For", "用在")} trail={value()}
            end={<Icon name="updown" size={15} weight={2.2} tint={colors.muted} />} />
        </Group>
      </View>
    }>
      <View role="button" testID={props.testID ?? "skill-scope"} accessibilityLabel={`${L("For", "用在")}${L(": ", "：")}${value()}`}
        hoverStyle={{ opacity: 0.88 }} focusStyle={focusRing()}
        style={{ height: 34, alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: 8, paddingLeft: 12, paddingRight: 10, borderRadius: corner.field, borderCurve: "continuous", cursor: "default", ...soft() }}>
        <T t="subh" c={colors.muted}>{L("For", "用在")}</T>
        <T t="row" w={500} lines={1}>{value()}</T>
        <Icon name="updown" size={13} weight={2.4} tint={colors.muted} />
      </View>
    </If>
  );
  return (
    <Menu align="start" offset={6} margin={8} popupStyle={menuBox()} popupStartingStyle={menuEnter()} trigger={trigger()}>
      <MenuPanel style={{ minWidth: 240, maxWidth: 340 }}>
        <MenuRow testID="scope-all" label={projectName(d, "")} detail={L("Shared: Noob can use it anywhere", "通用：在哪里都能用")} checked={!props.scope} onSelect={() => props.onPick("")} />
        <Each of={projects()} key={(c) => c.slug}>
          {(c) => <MenuRow testID={`scope-${c().slug}`} label={c().name || c().slug} checked={props.scope === c().slug} onSelect={() => props.onPick(c().slug)} />}
        </Each>
      </MenuPanel>
    </Menu>
  );
}

/** A file the editor cannot give back as it was: not text, or text that did not survive decoding. Saved from its raw bytes. */
export const opaque = (f: SkillFile) => f.text === undefined || f.text.includes("\uFFFD");
