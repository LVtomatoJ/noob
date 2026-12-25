// Skills: the methods Noob works by. First the changes that wait for the owner, then the library; a skill's own page has
// its method, how the runs that used it went, and every version it had.
import { cleanup, computed, effect, signal, Text, untracked, View } from "nsh";
import { AlertDialog } from "nsh/base";
import { type Desk, keepsWriting } from "../desk";
import { type FileChange, fileChanges, type Part } from "../diff";
import { cliName } from "../hub";
import { L } from "../i18n";
import { ago, Block, clock, Dropdown, Empty, failure, Field, FieldHint, Head, Line, MONO, Page, TextArea } from "../parts";
import type { Skill, SkillDetail, SkillFile, SkillLog, SkillVersion } from "../skills";
import { alpha, Badge, Button, colors, hovered, Icon, Indicator, type IndicatorStatus, radius, SearchField, Segmented, touch } from "../ui";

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
const descriptionAt = (front: string[]): [number, number] => {
  const at = front.findIndex((l) => l.startsWith("description:"));
  let end = at + 1;
  while (at >= 0 && end < front.length && /^\s|^$/.test(front[end])) end++;
  return [at, end];
};
/** One line of text as YAML reads it back: plain where that is safe, else a folded block, which needs no escapes. */
const describe = (text: string) => { const t = text.trim().replace(/\s+/g, " "); return /^[\p{L}\p{N}]/u.test(t) && !/:(?: |$)| #/.test(t) ? [`description: ${t}`] : ["description: >-", `  ${t}`]; };
/** SKILL.md with another description and text. The rest of its front matter stays as it is, letter for letter. */
export function editSkill(md: string, description: string, body: string): string {
  const old = skillParts(md);
  if (old.description === description && old.body === body) return md;
  const [at, end] = descriptionAt(old.front);
  const front = old.description === description ? old.front : at < 0 ? [...old.front, ...describe(description)] : [...old.front.slice(0, at), ...describe(description), ...old.front.slice(end)];
  return `---\n${front.join("\n")}\n---\n\n${body.trim()}\n`;
}

/** For reading on the skill's page: its headings go below the page's own title (code keeps its #). */
const forPage = (md: string) => md.split(/(^```[\s\S]*?^```)/m).map((part, i) => (i % 2 ? part : part.replace(/^#{1,4}(?= )/gm, "##$&"))).join("");

// ---------------------------------------------------------------- in words
const ORIGIN = (): Record<string, string> => ({ builtin: L("Ships with Noob", "Noob 自带"), owner: L("Written by you", "你写的"), learned: L("Learned from work", "学来的") });
const STATE = (): Record<string, string> => ({ active: L("In use", "在用"), rejected: L("Turned down", "没采纳"), rolled_back: L("Taken back", "已退回") });
const OUTCOME = (): Record<string, { text: string; mark: IndicatorStatus }> => ({
  done: { text: L("done", "完成"), mark: "done" }, failed: { text: L("failed", "失败"), mark: "error" },
  reopened: { text: L("sent back by you", "被你退回"), mark: "waiting" }, blocked: { text: L("stopped to ask you", "停下来问你"), mark: "waiting" },
});
const outcome = (o: string) => OUTCOME()[o]?.text ?? o;
/** "18 次完成，2 次被你退回", or "" when no run used it. */
const results = (o: SkillVersion["outcomes"]) => (["done", "reopened", "failed", "blocked"] as const).flatMap((k) => (o[k] ? [L(`${o[k]} ${outcome(k)}`, `${o[k]} 次${outcome(k)}`)] : [])).join(L(", ", "，"));
const ACTION = (): Record<string, string> => ({
  seeded: L("Came with Noob", "随 Noob 提供"), proposed: L("Change proposed", "提出改动"), "removal proposed": L("Removal proposed", "提议移除"), approved: L("Published after your approval", "你确认后发布"), published: L("Published", "发布"),
  "published by learning": L("Went live by itself (low risk)", "低风险，自动生效"), saved: L("Saved", "保存新版"), "rolled back": L("Went back to this version", "退回到这一版"), rejected: L("Turned down", "没采纳"),
  archived: L("Archived", "归档"), restored: L("Restored", "恢复"), locked: L("Locked", "锁定"), unlocked: L("Unlocked", "解锁"),
  "learning mode: review": L("Changes wait for you", "改动先问你"), "learning mode: auto": L("Low-risk changes go live by themselves", "低风险改动自动生效"),
});
const who = (by: string) => (by === "owner" ? L("you", "你") : /^noo[pb]$/.test(by) ? "Noob" : by.replace("/", " · "));
const times = (n: number) => (n ? L(`${n} ${n === 1 ? "use" : "uses"}`, `${n} 次`) : L("not used yet", "没用过"));
const used = (s: Skill) => (s.uses ? L(`used ${s.uses === 1 ? "once" : `${s.uses} times`}, last ${ago(s.last_used)}`, `用过 ${s.uses} 次，最近一次是 ${ago(s.last_used)}`) : L("not used yet", "还没用过"));
const projectName = (d: Desk, scope: string) => (scope ? d.projects.list().find((c) => c.slug === scope)?.name || scope : L("Every project", "所有项目"));
/** The store and the primary write notes of their own in English (cloud/src/skills.ts, offerShipped in src/skills.ts). */
const SHIPPED = /^shipped with \S+$/;
const noteWords = (note = "") => note
  .replace(SHIPPED, L("Ships with Noob", "Noob 自带"))
  .replace(/^A Noob release ships this version\.$/, L("A Noob release ships this version.", "新版 Noob 自带的就是这一版。")).replace(/^Noob release$/, L("Noob release", "Noob 新版本"))
  .replace(/^v(\d+): (\d+) of (\d+) runs failed or were reopened, v(\d+): (\d+) of (\d+)$/, (all, v, n, of, pv, pn, pof) => L(all, `v${v} 的 ${of} 次里有 ${n} 次失败或被退回，v${pv} 是 ${pof} 次里 ${pn} 次`));
/** Why the store wants the owner to look (`assess` there), in the owner's words. */
function riskWords(reason: string): string {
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

// ---------------------------------------------------------------- reading versions
/** One version in full, or why it could not be read. Versions never change, so each is asked for once. */
type Read = (version: number) => Promise<SkillDetail | string>;
type Kept = Map<number, Promise<SkillDetail | string>>;
const reader = (d: Desk, id: string, kept: Kept = new Map()): Read => (v) => {
  const known = kept.get(v);
  if (known) return known;
  const asked = d.skills.detail(id, v).then((r) => { if (r.ok) return r.data as SkillDetail; kept.delete(v); return failure(r); });
  kept.set(v, asked);
  return asked;
};

function Problem(props: { text: string; again?: () => void; testID?: string }) {
  return (
    <If when={props.text}>
      <View testID={props.testID} role="alert" style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
        <Text style={{ flexShrink: 1, fontSize: 14, lineHeight: 20, color: colors.danger, userSelect: "text" }}>{props.text}</Text>
        <If when={props.again}><Button size="sm" label={L("Try again", "重试")} onPress={() => props.again!()} /></If>
      </View>
    </If>
  );
}

const ask = async (title: string, description: string, action: string, destructive = false) =>
  (await AlertDialog.show({ title, description, actions: [{ id: "cancel", label: L("Cancel", "取消"), role: "cancel" }, { id: "go", label: action, ...(destructive ? { role: "destructive" as const } : {}) }] })).action === "go";

// ---------------------------------------------------------------- what changed
const signColor = (op: string) => (op === "+" ? colors.up : op === "-" ? colors.danger : colors.faint);

function Rows(props: { part: Part }) {
  const open = signal(false);
  const p = () => props.part;
  const count = () => p().rows.length;
  const label = () => (p().op === " " ? L(`${count()} unchanged lines`, `${count()} 行没有变化`) : p().op === "+" ? L(`${count()} more added lines`, `还有 ${count()} 行新增`) : L(`${count()} more removed lines`, `还有 ${count()} 行删除`));
  return (
    <If when={!p().fold || open()} else={
      <View role="button" accessibilityLabel={label()} onPress={() => open.set(true)} hoverStyle={hovered()} style={{ minHeight: touch ? 40 : 26, justifyContent: "center", paddingHorizontal: 12, backgroundColor: alpha(colors.text, 0.03) }}>
        <Text style={{ fontSize: 12.5, color: colors.muted }}>{label()}</Text>
      </View>}>
      <View style={{ paddingVertical: p().op === " " ? 0 : 2, backgroundColor: p().op === " " ? undefined : alpha(signColor(p().op), 0.09) }}>
        <Each of={p().rows}>
          {(r) => (
            <View style={{ flexDirection: "row", gap: 8, paddingHorizontal: 12 }}>
              <Text style={{ width: 9, flexShrink: 0, fontFamily: MONO, fontSize: 12.5, lineHeight: 20, fontWeight: "600", color: signColor(r().op) }}>{r().op}</Text>
              <Text style={{ flex: 1, minWidth: 0, fontFamily: MONO, fontSize: 12.5, lineHeight: 20, color: r().op === " " ? colors.muted : colors.text, userSelect: "text" }}>{r().text || " "}</Text>
            </View>
          )}
        </Each>
      </View>
    </If>
  );
}

function FileDiff(props: { file: FileChange; first: boolean; open: boolean }) {
  const open = signal(untracked(() => props.open));
  const f = () => props.file;
  const kind = () => (f().state === "added" ? L("new file", "新文件") : f().state === "removed" ? L("removed", "删除") : "");
  return (
    <View style={{ borderTopWidth: props.first ? 0 : 0.5, borderTopColor: colors.border }}>
      <View role="button" accessibilityLabel={L(`Changes in ${f().path}`, `${f().path} 的改动`)} accessibilityState={{ expanded: open() }} onPress={() => open.set(!open())} hoverStyle={hovered()}
        style={{ minHeight: touch ? 44 : 34, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, backgroundColor: alpha(colors.text, 0.04) }}>
        <Icon name={open() ? "chevron-down" : "chevron"} size={13} tint={colors.faint} />
        <Text style={{ flexShrink: 1, minWidth: 0, fontFamily: MONO, fontSize: 12.5, color: colors.text, numberOfLines: 1 }}>{f().path}</Text>
        <Text style={{ flexShrink: 0, fontSize: 12.5, color: colors.muted }}>{[kind(), f().exec ? L("can be run", "可运行") : ""].filter(Boolean).join(" · ")}</Text>
        <View style={{ flex: 1 }} />
        <If when={f().added}><Text style={{ fontFamily: MONO, fontSize: 12.5, color: colors.up }}>{`+${f().added}`}</Text></If>
        <If when={f().removed}><Text style={{ fontFamily: MONO, fontSize: 12.5, color: colors.danger }}>{`-${f().removed}`}</Text></If>
      </View>
      <If when={open()}>
        <If when={f().parts} else={<View style={{ padding: 12 }}><Empty text={L("Not a text file: its content cannot be shown here.", "不是文本文件，这里看不到内容。")} /></View>}>
          {(parts) => <Each of={parts()}>{(p) => <Rows part={p()} />}</Each>}
        </If>
      </If>
    </View>
  );
}

/** How version `to` differs from version `from` (0: from nothing). `ready` once it is on screen. */
function Compare(props: { read: Read; from: number; to: number; ready?: () => void }) {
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
    <If when={files()} else={<If when={typeof got() === "string"} else={<Empty text={L("Loading the changes…", "正在读取改动…")} />}><Problem text={String(got())} again={() => void load(props.from, props.to)} /></If>}>
      {(list) => (
        <If when={list().length} else={<Empty text={L("The files are the same.", "文件内容没有变化。")} />}>
          <View testID="diff" style={{ borderWidth: 0.5, borderColor: colors.border, borderRadius: 10, borderCurve: "continuous", overflow: "hidden", backgroundColor: colors.surface }}>
            <Each of={list()} key={(f) => f.path}>{(f, i) => <FileDiff file={f()} first={!i()} open={i() < 6} />}</Each>
          </View>
        </If>
      )}
    </If>
  );
}

/** What a change rests on: tasks open their page, answered decisions their record, anything else is only said. */
function Evidence(props: { desk: Desk; items: string[] }) {
  const d = props.desk;
  const target = (e: string) => {
    const [task] = e.match(/\bT-[\w-]+/) ?? [], [card] = e.match(/\bD-[\w-]+/) ?? [];
    if (task) return () => d.open({ name: "task", id: task });
    if (!card) return undefined;
    const waits = d.hub.status()?.decisions.find((x) => x.id === card);
    return waits ? (waits.task ? () => d.open({ name: "task", id: waits.task! }) : undefined) : () => d.open({ name: "doc", path: `decisions/closed/${card}.md` });
  };
  const label = (e: string) => { const s = d.hub.status(), t = [...(s?.active ?? []), ...(s?.recent ?? [])].find((x) => x.id === e); return t ? `${e} ${t.title}` : e; };
  return (
    <If when={props.items.length}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
        <Text style={{ fontSize: 13, color: colors.muted }}>{L("Because of", "依据")}</Text>
        <Each of={props.items}>
          {(e) => <If when={target(e())} else={<Text style={{ flexShrink: 1, fontSize: 13, lineHeight: 18, color: colors.text, userSelect: "text" }}>{noteWords(e())}</Text>}>{(go) => <Button size="sm" variant="outline" label={label(e())} onPress={() => go()()} />}</If>}
        </Each>
      </View>
    </If>
  );
}

/** A change that waits for the owner: what, why, what to look at, and publishing or turning it down once it was read. */
function Change(props: { desk: Desk; skill: Skill; version: number; read: Read; /** On the skill's own page: open, without its name. */ here?: boolean }) {
  const d = props.desk;
  const about = signal<SkillDetail | string | null>(null);
  const open = signal(!!untracked(() => props.here)), seen = signal(false), refusing = signal(false);
  const reason = signal(""), busy = signal(""), error = signal("");
  const load = async () => { about.set(null); about.set(await props.read(props.version)); };
  untracked(() => void load());
  const full = () => { const a = about(); return a && typeof a === "object" ? a : null; };
  const v = () => full()?.versions.find((x) => x.version === props.version);
  const kind = () => (full() && !full()!.files.length ? "removal" : props.skill.version ? "change" : "new");
  const risks = () => (kind() === "removal" ? [] : v()?.risk?.reasons ?? []);
  const act = async (action: "publish" | "reject") => {
    if (busy()) return;
    busy.set(action); error.set("");
    const r = await d.skills.act(action, { id: props.skill.id, version: props.version, ...(action === "reject" && reason().trim() ? { note: reason().trim() } : {}) });
    if (!r.ok) error.set(failure(r));
    busy.set(""); // the card leaves with the new list, unless that could not be read
  };
  return (
    <View testID={`change-${props.skill.id}`} style={{ gap: 10, padding: 14, borderRadius: radius.card, borderCurve: "continuous", borderWidth: 0.5, borderColor: colors.border, backgroundColor: colors.surface }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 8, rowGap: 4 }}>
        <If when={!props.here}>
          <View role="link" accessibilityLabel={L(`Open ${props.skill.name}`, `打开 ${props.skill.name}`)} onPress={() => d.open({ name: "skill", id: props.skill.id })} hitSlop={10} hoverStyle={{ opacity: 0.7 }} style={{ flexShrink: 1, minWidth: 0 }}>
            <Text style={{ fontSize: 15, lineHeight: 21, fontWeight: "600", color: colors.text }}>{props.skill.name}</Text>
          </View>
        </If>
        <If when={full()}><Badge label={{ new: L("New skill", "新 Skill"), change: L("Change", "改动"), removal: L("Removal", "移除") }[kind()]} variant={kind() === "removal" ? "warn" : "neutral"} /></If>
        <Text style={{ fontSize: 13, color: colors.muted }}>{[props.here ? "" : projectName(d, props.skill.scope), v() ? who(v()!.by) : "", ago(v()?.ts)].filter(Boolean).join(" · ")}</Text>
      </View>
      <If when={typeof about() === "string"}><Problem text={String(about())} again={() => void load()} /></If>
      <If when={kind() === "new" && props.skill.description}><Text style={{ fontSize: 13.5, lineHeight: 19, color: colors.muted }}>{props.skill.description}</Text></If>
      <If when={v()?.note}><Text style={{ fontSize: 14.5, lineHeight: 21, color: colors.text, userSelect: "text" }}>{noteWords(v()!.note)}</Text></If>
      <Evidence desk={d} items={v()?.evidence ?? []} />
      <If when={props.skill.status === "archived" && kind() === "change"}><Text style={{ fontSize: 13.5, lineHeight: 19, color: colors.muted }}>{L("This skill is archived. Publishing puts it back to use.", "这个 Skill 已经归档，发布后会重新启用。")}</Text></If>
      <If when={risks().length}>
        <View testID="risk" style={{ gap: 4 }}>
          <Each of={risks()}>
            {(r) => (
              <View style={{ flexDirection: "row", gap: 8 }}>
                <View style={{ height: 20, justifyContent: "center" }}><Icon name="warning" size={14} tint={colors.warn} /></View>
                <Text style={{ flex: 1, minWidth: 0, fontSize: 14, lineHeight: 20, color: colors.text, userSelect: "text" }}>{riskWords(r())}</Text>
              </View>
            )}
          </Each>
        </View>
      </If>
      <If when={open()}><Compare read={props.read} from={props.skill.version} to={props.version} ready={() => seen.set(true)} /></If>
      <If when={refusing()}>
        <Field testID="refuse-reason" label={L("Why not? (optional, Noob learns from it)", "为什么不采纳？（可以不填，Noob 会从中学习）")} value={reason()} onChange={(x) => reason.set(x)} onSubmit={() => void act("reject")} autoFocus />
      </If>
      <Problem text={error()} />
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        <If when={open()} else={<Button testID="see-change" label={L("See the change", "看改动")} onPress={() => open.set(true)} />}>
          <If when={refusing()} else={<>
            <Button testID="publish" variant="primary" disabled={!seen() || !!busy()} loading={busy() === "publish"} label={kind() === "removal" ? L("Remove the skill", "同意移除") : L("Publish", "发布")} onPress={() => void act("publish")} />
            <Button testID="refuse" disabled={!seen() || !!busy()} label={L("Turn down", "不采纳")} onPress={() => refusing.set(true)} />
            <If when={!props.here}><Button variant="ghost" label={L("Close", "收起")} onPress={() => open.set(false)} /></If>
          </>}>
            <Button testID="refuse-confirm" tone="danger" variant="outline" loading={busy() === "reject"} label={L("Turn it down", "确定不采纳")} onPress={() => void act("reject")} />
            <Button variant="ghost" label={L("Back", "返回")} onPress={() => refusing.set(false)} />
          </If>
        </If>
      </View>
      <If when={open() && kind() === "removal"}><FieldHint text={L("Its content and history stay in the archive, and you can restore it.", "内容和历史会留在归档里，以后可以恢复。")} /></If>
    </View>
  );
}

/** What changed in the library lately, above all what went live without asking. Read again with every fresh list; not there on an older server. */
function Recent(props: { desk: Desk }) {
  const d = props.desk, SHORT = 5;
  const log = signal<SkillLog[]>([]), all = signal(false);
  let turn = 0;
  const load = async () => {
    const mine = ++turn, r = await d.skills.log();
    // what came with an install is no news
    if (mine === turn && r.ok && Array.isArray(r.data.log)) log.set((r.data.log as SkillLog[]).filter((l) => l.action !== "seeded"));
  };
  effect(() => { if (d.skills.list()) untracked(() => void load()); });
  cleanup(() => { turn++; });
  return (
    <If when={log().length}>
      <Block testID="recent-changes" title={L("Recent changes", "最近的变更")}>
        <View>
          <Each of={all() ? log() : log().slice(0, SHORT)}>
            {(l) => (
              <Line title={[l().skill, ACTION()[l().action] ?? l().action].filter(Boolean).join(" · ")} end={ago(l().ts)}
                detail={[l().version ? `v${l().version}` : "", who(l().by), noteWords(l().note)].filter(Boolean).join(" · ")} onPress={l().skill ? () => d.open({ name: "skill", id: l().skill! }) : undefined} />
            )}
          </Each>
          <If when={log().length > SHORT}><View style={{ flexDirection: "row", marginLeft: -8 }}><Button testID="recent-all" size="sm" variant="ghost" icon={all() ? "chevron-down" : "chevron"} label={all() ? L("Show fewer", "收起") : L(`Show all ${log().length}`, `全部 ${log().length} 条`)} onPress={() => all.set(!all())} /></View></If>
        </View>
      </Block>
    </If>
  );
}

// ---------------------------------------------------------------- the library
export function SkillsPage(props: { desk: Desk }) {
  const d = props.desk;
  d.skills.open();
  const q = signal("");
  const archive = signal(false);
  const shown = signal(8); // each change is read with a request of its own
  const wanted = signal<"review" | "auto" | null>(null), modeError = signal("");
  const all = () => d.skills.list() ?? [];
  const waiting = () => all().filter((s) => s.pending);
  const hit = (s: Skill) => `${s.name} ${s.description} ${s.scope && projectName(d, s.scope)}`.toLowerCase().includes(q().trim().toLowerCase());
  const live = () => all().filter((s) => s.status === "active" && hit(s));
  const archived = () => all().filter((s) => s.status === "archived" && hit(s));
  const scopes = () => { const order = d.projects.list().map((c) => c.slug), at = (x: string) => (x ? (order.indexOf(x) + 1 || order.length + 1) : 0); return [...new Set(live().map((s) => s.scope))].sort((a, b) => at(a) - at(b)); };
  const problem = () => { const e = d.skills.error(); return e ? failure({ status: e === "old" ? 404 : e === "offline" ? 0 : Number(e) }) : ""; };
  const mode = () => wanted() ?? d.skills.mode();
  const setMode = async (m: "review" | "auto") => {
    wanted.set(m); modeError.set("");
    const r = await d.skills.act("mode", { mode: m });
    if (!r.ok) modeError.set(failure(r));
    wanted.set(null);
  };
  /** At a line's end: what is out of the ordinary, then its use. A phone has room for three of them. */
  const facts = (s: Skill, all = false) => [s.pending && L("change waits", "有改动"), s.locked && L("locked", "已锁定"), s.origin === "owner" ? L("yours", "你写的") : s.origin === "learned" && L("learned", "学来的"), times(s.uses), ago(s.last_used)].filter(Boolean).slice(0, all || d.wide() ? 5 : 3).join(" · ");
  const line = (s: () => Skill) => (
    <Line testID={`skill-${s().id}`} title={s().name} detail={s().description || L("Never published", "没有发布过")} end={s().version ? facts(s()) : ""} dim={s().status === "archived"}
      label={[s().name, facts(s(), true)].join(L(", ", "，"))} onPress={() => d.open({ name: "skill", id: s().id })} />
  );
  return (
    <Page testID="skills-page" wide={d.wide()}>
      <Head title="Skills" detail={L("The methods Noob works by. It picks one by its description, and proposes changes from what it learns.", "Noob 做事的方法。它按描述挑合适的来用，也会从经验里提出改进。")}
        aside={<Button testID="new-skill" icon="plus" label={L("New skill", "新建 Skill")} onPress={() => d.open({ name: "skill", id: "" })} />} />
      <Problem testID="skills-problem" text={problem()} again={() => void d.skills.load()} />
      <If when={d.skills.list()} else={<If when={!problem()}><Empty text={L("Loading…", "读取中…")} /></If>}>
        <If when={waiting().length}>
          <Block testID="changes" title={L("Waiting for you", "等你确认的改动")} count={waiting().length}>
            <View style={{ gap: 12 }}>
              <Each of={waiting().slice(0, shown())} key={(s) => `${s.id}@${s.pending}`}>
                {(s) => { const read = reader(d, untracked(() => s().id)); return <Change desk={d} skill={s()} version={untracked(() => s().pending!)} read={read} />; }}
              </Each>
              <If when={waiting().length > shown()}><View style={{ flexDirection: "row" }}><Button testID="more-changes" label={L(`Show ${waiting().length - shown()} more`, `还有 ${waiting().length - shown()} 条`)} onPress={() => shown.update((n) => n + 8)} /></View></If>
            </View>
          </Block>
        </If>

        <Block testID="learning" title={L("When Noob learns a better way", "Noob 学到更好的做法时")}>
          <View style={{ gap: 8 }}>
            <Segmented value={mode()} onChange={(m) => void setMode(m)} options={[{ value: "review", label: L("Ask me first", "先问我") }, { value: "auto", label: L("Low risk goes live", "低风险自动生效") }]} />
            <Text testID="mode-meaning" style={{ fontSize: 13.5, lineHeight: 20, color: colors.muted }}>{mode() === "auto"
              ? L("Changes that touch nothing about approvals, permissions, programs or rules go live at once and are recorded. When results clearly get worse, Noob goes back to the version before by itself. Everything else still waits for you.", "不涉及审批、权限、程序和规矩的改动会马上生效，并留下记录；结果明显变差时，Noob 会自己退回上一版。其余的改动仍然等你确认。")
              : L("Every change waits here until you have looked at it. Only a learned one whose results clearly get worse is taken back without asking.", "每一条改动都在这里等你看过再生效。只有学来的改动让结果明显变差时，才会不问你就退回上一版。")}</Text>
            <Problem text={modeError()} />
          </View>
        </Block>

        <Recent desk={d} />

        <View style={{ gap: 20 }}>
          <SearchField testID="skill-search" value={q()} onChange={(x) => q.set(x)} onSubmit={() => {}} onClear={() => q.set("")} placeholder={L("Search by name or description", "按名称或描述搜索")} clearLabel={L("Clear", "清空")} />
          <Each of={scopes()}>
            {(scope) => (
              <Block testID={`group-${scope() || "shared"}`} title={scope() ? projectName(d, scope()) : L("For every project", "所有项目通用")} count={live().filter((s) => s.scope === scope()).length}>
                <View><Each of={live().filter((s) => s.scope === scope())} key={(s) => s.id}>{(s) => line(s)}</Each></View>
              </Block>
            )}
          </Each>
          <If when={!live().length}>
            <Empty text={q().trim() ? L("Nothing matches.", "没有匹配的 Skill。") : L("No skills yet. Noob proposes them from its work, and you can write one yourself.", "还没有 Skill。Noob 会从工作中总结并提议，你也可以自己写一个。")} />
          </If>
          <If when={archived().length}>
            <View style={{ gap: 6, alignItems: "stretch" }}>
              <View style={{ flexDirection: "row", marginLeft: -8 }}><Button testID="archived" size="sm" variant="ghost" icon={archive() ? "chevron-down" : "chevron"} label={L(`Archived (${archived().length})`, `已归档（${archived().length}）`)} onPress={() => archive.set(!archive())} /></View>
              <If when={archive()}><View><Each of={archived()} key={(s) => s.id}>{(s) => line(s)}</Each></View></If>
            </View>
          </If>
        </View>
      </If>
    </Page>
  );
}

// ---------------------------------------------------------------- one skill
export function SkillPage(props: { desk: Desk; id: string }) {
  return <If when={props.id} else={<NewSkill desk={props.desk} />}>{(id) => <OneSkill desk={props.desk} id={id()} />}</If>;
}

const NAME = /^(?!.*--)[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
/** The store takes this much for a description: it is read for every task. */
const DESCRIPTION_MAX = 1024;
const describeProblem = (text: string) => (!text.trim() ? L("Say when to use it: Noob picks a skill by its description.", "写一句什么时候用它：Noob 靠描述来挑选。") : text.trim().length > DESCRIPTION_MAX ? L(`The description is too long (${text.trim().length} of ${DESCRIPTION_MAX} characters).`, `描述太长了（${text.trim().length} 字，最多 ${DESCRIPTION_MAX}）。`) : "");
const DESCRIPTION_HINT = () => L("Noob decides from this line alone whether to open the skill.", "Noob 只看这一句来决定要不要打开它。");

/** What a cancel would throw away is asked about first. */
const giveUp = () => ask(L("Discard what you typed?", "放弃你写的内容？"), L("Nothing of it is saved.", "这些内容都还没有保存。"), L("Discard", "放弃"), true);
/** The new skill being written: leaving the page does not lose it. */
const fresh = { name: signal(""), scope: signal(""), description: signal(""), body: signal("") };
const startOver = () => { for (const field of Object.values(fresh)) field.set(""); };
keepsWriting(startOver);

function NewSkill(props: { desk: Desk }) {
  const d = props.desk;
  d.skills.open();
  const { name, scope, description, body } = fresh;
  const busy = signal(false), error = signal("");
  const projects = () => d.projects.list().filter((c) => c.status === "active");
  const taken = () => L(`There is already a skill called ${name()} there.`, `那里已经有叫 ${name()} 的 Skill 了。`);
  const save = async () => {
    const id = scope() ? `${scope()}/${name()}` : name();
    const wrong = !NAME.test(name()) ? L("The name may have a-z, 0-9 and single dashes between them, up to 64.", "名称只能用小写字母、数字和中间的单个短横线，最多 64 个字符。")
      : d.skills.list()?.some((s) => s.id === id && (s.version || s.pending)) ? taken() : describeProblem(description()) || (!body().trim() ? L("Write the method itself.", "还没写做法。") : "");
    error.set(wrong);
    if (wrong || busy()) return;
    busy.set(true);
    const r = await d.skills.act("save", { scope: scope(), name: name(), base: 0, files: [{ path: "SKILL.md", text: editSkill(`---\nname: ${name()}\n---\n`, description().trim(), body()) }] });
    busy.set(false);
    if (!r.ok) return void error.set(r.status === 409 && r.data?.version !== undefined ? taken() : failure(r));
    startOver();
    d.back();
    d.open({ name: "skill", id });
  };
  const cancel = async () => {
    if ((name() || description().trim() || body().trim()) && !(await giveUp())) return;
    startOver();
    d.back();
  };
  return (
    <Page testID="new-skill-page" wide={d.wide()}>
      <Head title={L("New skill", "新建 Skill")} detail={L("Write down once how something is done. It is in use as soon as you save it.", "把一件事的做法写一次，保存后马上可用。")} />
      <View style={{ gap: 18 }}>
        <Field testID="skill-name" label={L("Name", "名称")} value={name()} onChange={(x) => name.set(x.trim())} placeholder="release-notes" maxLength={64} hint={L("Lowercase letters, digits and dashes. It cannot be changed later.", "小写字母、数字和短横线，以后不能改。")} />
        <View style={{ flexDirection: "row" }}>
          <Dropdown testID="skill-scope" label={L("For", "用在")} value={projectName(d, scope())} selected={scope()} onPick={(x) => scope.set(x)}
            options={[{ id: "", label: projectName(d, ""), detail: L("Shared: Noob can use it anywhere", "通用：在哪里都能用") }, ...projects().map((c) => ({ id: c.slug, label: c.name || c.slug, testID: `scope-${c.slug}` }))]} />
        </View>
        <TextArea testID="skill-description" label={L("When to use it", "什么时候用")} value={description()} onChange={(x) => description.set(x)} minHeight={64} hint={DESCRIPTION_HINT()} placeholder={L("Use when writing the release notes of a version.", "写某个版本的更新说明时用。")} />
        <TextArea testID="skill-body" mono label={L("How it is done (Markdown)", "做法（Markdown）")} value={body()} onChange={(x) => body.set(x)} minHeight={260} placeholder={L("Steps, how to tell it is right, what to avoid.", "步骤、怎样算做对、要避开什么。")} />
        <Problem testID="skill-error" text={error()} />
        <View style={{ flexDirection: "row", gap: 8 }}>
          <Button testID="skill-create" variant="primary" loading={busy()} label={L("Save", "保存")} onPress={() => void save()} />
          <Button testID="new-skill-cancel" variant="ghost" label={L("Cancel", "取消")} disabled={busy()} onPress={() => void cancel()} />
        </View>
      </View>
    </Page>
  );
}

/** A file the page cannot give back as it was: not text, or text that did not survive decoding. Saved from its raw bytes. */
const opaque = (f: SkillFile) => f.text === undefined || f.text.includes("\uFFFD");

/** An edit of a skill. It stays one of the version it was opened from, whatever arrives meanwhile, and outlives its page:
 *  leaving with unsaved text loses nothing. */
const newEdit = (from: SkillDetail) => {
  const was = skillParts(from.files.find((f) => f.path === "SKILL.md")?.text ?? "");
  return { from, was, description: signal(was.description), body: signal(was.body), note: signal(""), text: signal<Record<string, string>>({}), base: signal(from.version), newer: signal(0) };
};
const edits = new Map<string, ReturnType<typeof newEdit>>();
keepsWriting(() => edits.clear());

function EditSkill(props: { desk: Desk; skill: SkillDetail; done: () => void }) {
  const d = props.desk, id = untracked(() => props.skill.id);
  if (!edits.has(id)) edits.set(id, newEdit(untracked(() => props.skill)));
  const { from, was, description, body, note, text, base, newer } = edits.get(id)!;
  const md = from.files.find((f) => f.path === "SKILL.md")?.text ?? "";
  const others = from.files.filter((f) => f.path !== "SKILL.md");
  const shown = signal<string[]>([]), busy = signal(false), error = signal("");
  const dirty = () => description() !== was.description || body() !== was.body || others.some((f) => f.path in text() && text()[f.path] !== f.text);
  const leave = () => { edits.delete(id); props.done(); };
  const cancel = async () => { if (!dirty() || (await giveUp())) leave(); };
  cleanup(() => { if (!untracked(dirty)) edits.delete(id); });
  const save = async () => {
    const wrong = describeProblem(description());
    error.set(wrong);
    if (wrong || busy() || !dirty()) return;
    busy.set(true); newer.set(0);
    let raw: { path: string; content: string }[] = [];
    if (from.files.some(opaque)) {
      const r = await d.hub.api("POST", "/api/skills/fetch", { want: [{ id: from.id, version: from.version }] });
      raw = r.data?.skills?.[0]?.files ?? [];
      if (!r.ok || from.files.some((f) => opaque(f) && !raw.some((x) => x.path === f.path))) { busy.set(false); return void error.set(`${L("Not saved: the skill’s other files could not be read.", "没有保存：读不到这个 Skill 的其他文件。")} ${r.ok ? "" : failure(r)}`.trim()); }
    }
    const files = from.files.map((f) => ({ path: f.path, ...(f.exec ? { exec: true } : {}),
      ...(opaque(f) ? { content: raw.find((x) => x.path === f.path)!.content } : { text: f.path === "SKILL.md" ? editSkill(md, description().trim(), body()) : text()[f.path] ?? f.text }) }));
    const r = await d.skills.act("save", { scope: from.scope, name: from.name, base: base(), note: note().trim(), files });
    busy.set(false);
    if (r.ok) return leave();
    if (r.status === 409 && r.data?.version !== undefined) { newer.set(Number(r.data.version)); return; }
    error.set(failure(r));
  };
  return (
    <View testID="skill-edit" style={{ gap: 18 }}>
      <TextArea testID="skill-description" label={L("When to use it", "什么时候用")} value={description()} onChange={(x) => description.set(x)} minHeight={64} hint={DESCRIPTION_HINT()} />
      <TextArea testID="skill-body" mono label={L("How it is done (SKILL.md)", "做法（SKILL.md）")} value={body()} onChange={(x) => body.set(x)} minHeight={280} />
      <If when={others.length}>
        <View>
          <Each of={others} key={(f) => f.path}>
            {(f) => (
              <View>
                <Line testID={`edit-file-${f().path}`} title={f().path} detail={opaque(f()) ? L("Not a text file: kept as it is.", "不是文本文件，会原样保留。") : f().exec ? L("A program Noob can run", "Noob 会运行的程序") : undefined}
                  mark={<Icon name={f().exec ? "terminal" : "document"} size={15} tint={colors.muted} />} aside={opaque(f()) ? undefined : <Icon name={shown().includes(f().path) ? "chevron-down" : "chevron"} size={14} tint={colors.faint} />}
                  onPress={opaque(f()) ? undefined : () => shown.update((s) => (s.includes(f().path) ? s.filter((x) => x !== f().path) : [...s, f().path]))} />
                <If when={shown().includes(f().path)}><TextArea testID={`edit-text-${f().path}`} name={f().path} mono value={text()[f().path] ?? f().text ?? ""} onChange={(x) => text.update((t) => ({ ...t, [f().path]: x }))} minHeight={160} /></If>
              </View>
            )}
          </Each>
        </View>
      </If>
      <Field testID="skill-note" label={L("What did you change, and why? (optional)", "改了什么，为什么？（可以不填）")} value={note()} onChange={(x) => note.set(x)} hint={props.skill.pending ? L("Saving also closes the change that waits for you: it was made for the old text.", "保存后，等你确认的那条改动会作废，因为它是照旧内容写的。") : undefined} />
      <Problem testID="skill-error" text={error()} />
      <If when={newer()}>
        <View testID="skill-conflict" role="alert" style={{ gap: 8 }}>
          <Text style={{ fontSize: 14, lineHeight: 20, color: colors.warn }}>{L(`Not saved: it was changed while you were editing (now v${newer()}). Your text is still here.`, `没有保存：你编辑时它被改过了（现在是 v${newer()}）。你写的内容还在。`)}</Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}><Button testID="skill-save-mine" label={L("Save mine as the newest", "以我的为准保存")} onPress={() => { base.set(newer()); void save(); }} /></View>
          <FieldHint text={L("The other version stays in the history.", "另一版会留在历史里。")} />
        </View>
      </If>
      <View style={{ flexDirection: "row", gap: 8 }}>
        <Button testID="skill-save" variant="primary" loading={busy()} disabled={!dirty() || !!newer()} label={L("Save", "保存")} onPress={() => void save()} />
        <Button testID="skill-cancel" variant="ghost" label={L("Cancel", "取消")} disabled={busy()} onPress={() => void cancel()} />
      </View>
    </View>
  );
}

const SHOWN = 20_000;
function Files(props: { desk: Desk; skill: SkillDetail }) {
  const open = signal<string[]>([]);
  const md = computed(() => skillParts(props.skill.files.find((f) => f.path === "SKILL.md")?.text ?? ""));
  /** What the front matter says beyond name and description: it can change how a runner runs the skill. */
  const extra = () => { const [at, end] = descriptionAt(md().front); return md().front.filter((l, i) => l.trim() && !l.startsWith("name:") && (at < 0 || i < at || i >= end)).join("\n"); };
  const others = () => props.skill.files.filter((f) => f.path !== "SKILL.md");
  const kb = (n: number) => (n < 1024 ? `${n} B` : `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`);
  const code = (text: string) => <Text style={{ fontFamily: MONO, fontSize: 12.5, lineHeight: 20, color: colors.text, userSelect: "text" }}>{text}</Text>;
  return (
    <View testID="skill-content" style={{ gap: 18 }}>
      <If when={md().body.trim()} else={<Empty text={L("Nothing is written in it.", "里面还没有内容。")} />}>{props.desk.rich(forPage(md().body), true)}</If>
      <If when={extra()}>
        <Block title={L("Settings for the runner", "给运行器的设置")}><View style={{ padding: 12, borderRadius: 10, backgroundColor: alpha(colors.text, 0.04) }}>{code(extra())}</View></Block>
      </If>
      <If when={others().length}>
        <Block title={L("Files that come with it", "附带的文件")} count={others().length}>
          <View>
            <Each of={others()} key={(f) => f.path}>
              {(f) => (
                <View>
                  <Line testID={`file-${f().path}`} title={f().path} end={kb(f().size)} detail={f().exec ? L("A program Noob can run", "Noob 会运行的程序") : undefined} mark={<Icon name={f().exec ? "terminal" : "document"} size={15} tint={colors.muted} />}
                    aside={<Icon name={open().includes(f().path) ? "chevron-down" : "chevron"} size={14} tint={colors.faint} />} onPress={() => open.update((s) => (s.includes(f().path) ? s.filter((x) => x !== f().path) : [...s, f().path]))} />
                  <If when={open().includes(f().path)}>
                    <View style={{ padding: 12, marginBottom: 8, borderRadius: 10, backgroundColor: alpha(colors.text, 0.04) }}>
                      <If when={f().text !== undefined} else={<Empty text={L("Not a text file: its content cannot be shown here.", "不是文本文件，这里看不到内容。")} />}>
                        <If when={/\.md$/i.test(f().path)} else={code(f().text!.slice(0, SHOWN).trimEnd())}>{props.desk.rich(forPage(f().text!.slice(0, SHOWN)), true)}</If>
                        <If when={f().text!.length > SHOWN}><FieldHint text={L("Only the beginning is shown.", "只显示了开头部分。")} /></If>
                      </If>
                    </View>
                  </If>
                </View>
              )}
            </Each>
          </View>
        </Block>
      </If>
    </View>
  );
}

function Uses(props: { desk: Desk; skill: SkillDetail }) {
  const d = props.desk;
  const title = (id: string) => { const s = d.hub.status(), t = [...(s?.active ?? []), ...(s?.recent ?? [])].find((x) => x.id === id); return t ? `${id} ${t.title}` : id; };
  return (
    <View testID="skill-uses">
      <Each of={props.skill.recent} key={(u) => `${u.task}@${u.version}`}>
        {(u) => (
          <Line testID={`use-${u().task}`} title={title(u().task)} detail={[outcome(u().outcome), `v${u().version}`, u().host, u().cli && cliName(u().cli!)].filter(Boolean).join(" · ")} end={ago(u().ts)}
            mark={<Indicator status={OUTCOME()[u().outcome]?.mark ?? "idle"} />} onPress={() => d.open({ name: "task", id: u().task })} />
        )}
      </Each>
      <If when={!props.skill.recent.length}><Empty text={L("No recent task used it. Noob opens it by itself when the description fits the work.", "最近没有任务用过它。遇到符合描述的工作时，Noob 会自己打开它。")} /></If>
    </View>
  );
}

function Versions(props: { desk: Desk; skill: SkillDetail; read: Read; back: (version: number) => void; busy: boolean }) {
  const s = () => props.skill;
  const open = signal<number[]>([]), log = signal(false);
  // a removal has no files (and no hash): nothing to compare or go back to
  const removal = (v: SkillVersion) => !v.hash;
  // going back also sets `prev`, to a newer version: the one it was written after is the nearest older one then
  const before = (v: SkillVersion) => (v.prev && v.prev < v.version ? v.prev : s().versions.find((x) => x.version < v.version && !removal(x))?.version ?? 0);
  const state = (v: SkillVersion) => (v.version === s().version && s().status === "archived" ? "" : removal(v) && v.state === "superseded" ? L("Removal", "移除") : STATE()[v.state] ?? "");
  // the one that waits stands above, with its change
  const past = () => s().versions.filter((v) => v.state !== "proposed");
  const was = (v: SkillVersion) => v.version !== s().version && !removal(v) && (v.state === "superseded" || v.state === "rolled_back") && s().status === "active";
  return (
    <View testID="skill-versions">
      <Each of={past()} key={(v) => v.version}>
        {(v, i) => (
          <View testID={`version-${v().version}`} style={{ gap: 6, paddingTop: i() ? 14 : 0, paddingBottom: 14, borderTopWidth: i() ? 0.5 : 0, borderTopColor: colors.border }}>
            <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 8, rowGap: 4 }}>
              <Text style={{ fontSize: 15, lineHeight: 21, fontWeight: "600", color: colors.text, fontVariant: ["tabular-nums"] }}>{`v${v().version}`}</Text>
              <If when={state(v())}><Badge label={state(v())} /></If>
              <Text style={{ fontSize: 13, color: colors.muted }}>{[ORIGIN()[v().origin], v().origin === "learned" ? who(v().by) : "", ago(v().ts)].filter(Boolean).join(" · ")}</Text>
            </View>
            <If when={v().note && !SHIPPED.test(v().note)}><Text style={{ fontSize: 14, lineHeight: 20, color: colors.text, userSelect: "text" }}>{noteWords(v().note)}</Text></If>
            <Evidence desk={props.desk} items={v().evidence} />
            <If when={!removal(v()) && v().state !== "rejected"}><Text style={{ fontSize: 13.5, lineHeight: 19, color: colors.muted }}>{results(v().outcomes) ? L(`Runs that used it: ${results(v().outcomes)}`, `用过它的任务：${results(v().outcomes)}`) : L("No run used it", "没有任务用过它")}</Text></If>
            <If when={!removal(v())}>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginLeft: -8 }}>
                <Button size="sm" variant="ghost" testID={`compare-${v().version}`} icon={open().includes(v().version) ? "chevron-down" : "chevron"} label={before(v()) ? L(`Changes since v${before(v())}`, `看改动（和 v${before(v())} 比）`) : L("See its content", "看内容")}
                  onPress={() => open.update((o) => (o.includes(v().version) ? o.filter((x) => x !== v().version) : [...o, v().version]))} />
                <If when={was(v())}><Button size="sm" variant="ghost" icon="restore" testID={`rollback-${v().version}`} disabled={props.busy} label={L("Go back to this version", "回到这一版")} onPress={() => props.back(v().version)} /></If>
              </View>
            </If>
            <If when={open().includes(v().version)}><Compare read={props.read} from={before(v())} to={v().version} /></If>
          </View>
        )}
      </Each>
      <View style={{ paddingTop: 8, gap: 8, borderTopWidth: 0.5, borderTopColor: colors.border }}>
        <View style={{ flexDirection: "row", marginLeft: -8 }}><Button testID="skill-log-toggle" size="sm" variant="ghost" icon={log() ? "chevron-down" : "chevron"} label={L("Everything that happened to it", "全部变更记录")} onPress={() => log.set(!log())} /></View>
        <If when={log()}>
          <View testID="skill-log" style={{ gap: 8 }}>
            <Each of={s().log}>
              {(l) => (
                <View style={{ flexDirection: "row", gap: 12 }}>
                  <Text style={{ width: 82, flexShrink: 0, fontSize: 12.5, lineHeight: 20, color: colors.faint, fontVariant: ["tabular-nums"] }}>{clock(l().ts)}</Text>
                  <Text style={{ flex: 1, minWidth: 0, fontSize: 13.5, lineHeight: 20, color: colors.muted, userSelect: "text" }}>
                    <Text style={{ color: colors.text }}>{`${ACTION()[l().action] ?? l().action} v${l().version}`}</Text>{` · ${who(l().by)}${l().note ? ` · ${noteWords(l().note)}` : ""}`}
                  </Text>
                </View>
              )}
            </Each>
          </View>
        </If>
      </View>
    </View>
  );
}

function OneSkill(props: { desk: Desk; id: string }) {
  const d = props.desk, id = untracked(() => props.id);
  d.skills.open();
  const detail = signal<SkillDetail | null>(null);
  const problem = signal(""), error = signal(""), busy = signal(""), editing = signal(edits.has(id));
  const tab = signal<"content" | "uses" | "versions">("content");
  const kept: Kept = new Map();
  const read = reader(d, id, kept);
  let turn = 0;
  const load = async () => {
    const mine = ++turn;
    const r = await d.skills.detail(id);
    if (mine !== turn) return;
    if (!r.ok) return void problem.set(r.status === 404 && d.skills.list() ? L("This skill is not there any more.", "这个 Skill 已经不在了。") : failure(r));
    const got = r.data as SkillDetail;
    kept.set(got.shown, Promise.resolve(got));
    problem.set("");
    detail.set(got);
  };
  // every fresh list (after an action here, or a pushed revision) means this skill may have moved too
  effect(() => { if (d.skills.list() || d.skills.error()) untracked(() => void load()); });
  const act = async (name: string, body: Record<string, unknown> = {}) => {
    if (busy()) return;
    busy.set(name); error.set("");
    const r = await d.skills.act(name, { id, ...body });
    if (!r.ok) error.set(failure(r));
    busy.set("");
  };
  const lost = () => (detail()?.pending ? L(" The change that waits for you is closed with it.", "等你确认的那条改动也会作废。") : "");
  const archive = async () => { if (await ask(L(`Archive ${detail()!.name}?`, `归档 ${detail()!.name}？`), L("Noob stops using it. Its content and history stay, and you can restore it.", "Noob 不再使用它，内容和历史都保留，以后可以恢复。") + lost(), L("Archive", "归档"), true)) await act("archive"); };
  const restore = async () => { if (await ask(L(`Restore ${detail()!.name}?`, `恢复 ${detail()!.name}？`), L(`Noob uses it again, as it was in v${detail()!.version}.`, `Noob 重新使用它，内容是 v${detail()!.version}。`) + lost(), L("Restore", "恢复"))) await act("restore"); };
  const back = async (v: number) => { if (await ask(L(`Go back to v${v}?`, `回到 v${v}？`), L(`From now on Noob works by v${v} again. v${detail()!.version} stays in the history.`, `Noob 以后按 v${v} 来做，v${detail()!.version} 会留在历史里。`), L("Go back", "回到这一版"))) await act("rollback", { version: v }); };
  const current = (s: SkillDetail) => s.versions.find((v) => v.version === s.version);
  return (
    <Page testID="skill-page" wide={d.wide()}>
      <Problem testID="skill-problem" text={problem()} again={() => void load()} />
      <If when={detail()} else={<If when={!problem()}><Empty text={L("Loading…", "读取中…")} /></If>}>
        {(s) => (
          <>
            <View style={{ gap: 10 }}>
              <Head title={s().name} detail={s().description} badge={s().status === "archived" ? <Badge label={L("Archived", "已归档")} /> : s().version ? undefined : <Badge label={L("Not published", "未发布")} />}
                aside={!s().version || editing() ? undefined : s().status === "archived" ? <Button testID="skill-restore" icon="restore" loading={busy() === "restore"} label={L("Restore", "恢复")} onPress={() => void restore()} /> : <>
                  <Button testID="skill-edit-open" icon="pencil" label={L("Edit", "编辑")} onPress={() => editing.set(true)} />
                  <Button testID="skill-lock" variant="ghost" icon="lock" loading={busy() === "lock"} label={s().locked ? L("Unlock", "解锁") : L("Lock", "锁定")} onPress={() => void act("lock", { locked: !s().locked })} />
                  <Button testID="skill-archive" variant="ghost" icon="archive" loading={busy() === "archive"} label={L("Archive", "归档")} onPress={() => void archive()} />
                </>} />
              <View style={{ gap: 4 }}>
                <Text testID="skill-facts" style={{ fontSize: 13.5, lineHeight: 20, color: colors.muted }}>{[s().version ? `v${s().version}` : "", ORIGIN()[s().origin], projectName(d, s().scope), s().version ? used(s()) : ""].filter(Boolean).join(" · ")}</Text>
                <If when={current(s()) && results(current(s())!.outcomes)}><Text testID="skill-results" style={{ fontSize: 13.5, lineHeight: 20, color: colors.muted }}>{L(`Runs on this version: ${results(current(s())!.outcomes)}`, `这一版的结果：${results(current(s())!.outcomes)}`)}</Text></If>
                <If when={s().locked}><Text style={{ fontSize: 13.5, lineHeight: 20, color: colors.text }}>{L("Locked: what Noob learns never changes it without you.", "已锁定：学来的改动不会自动生效，都先等你确认。")}</Text></If>
              </View>
              <Problem testID="skill-error" text={error()} />
            </View>
            <If when={editing()} else={<>
              <Each of={s().pending ? [s().pending!] : []}>
                {(v) => <Block title={L("A change waits for you", "等你确认的改动")}><Change here desk={d} skill={s()} version={untracked(v)} read={read} /></Block>}
              </Each>
              <View style={{ gap: 18 }}>
                <Segmented value={tab()} onChange={(t) => tab.set(t)} options={[{ value: "content", label: L("Method", "做法") }, { value: "uses", label: L("Recent use", "最近使用") }, { value: "versions", label: L("Versions", "版本") }]} />
                <If when={tab() === "content"}><Files desk={d} skill={s()} /></If>
                <If when={tab() === "uses"}><Uses desk={d} skill={s()} /></If>
                <If when={tab() === "versions"}><Versions desk={d} skill={s()} read={read} back={(v) => void back(v)} busy={!!busy()} /></If>
              </View>
            </>}>
              <EditSkill desk={d} skill={s()} done={() => editing.set(false)} />
            </If>
          </>
        )}
      </If>
    </Page>
  );
}
