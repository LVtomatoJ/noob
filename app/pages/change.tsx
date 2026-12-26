// A pending skill version, compared with the version in use. Only the owner can publish it.
import { cleanup, effect, signal, untracked, View } from "nsh";
import type { Desk } from "../desk";
import { fileChanges, type FileChange, type Part } from "../diff";
import { L } from "../i18n";
import { ago, failure, showAlert, TextArea } from "../parts";
import { type SkillDetail, skillSummary, type SkillVersion } from "../skills";
import { BarButton, Big, Button, Card, colors, dense, Group, H, Icon, Panel, Para, Row, RowLine, Screen, T, tints, V } from "../ui";
import { parsePrecedent } from "../knowledge";
import { noteWords, riskWords } from "./skills-common";
import { nextToday, WaitingGroup } from "./today";

const title = () => L("Skill change", "Skill 改动");
const moved = () => L("This version is no longer waiting for approval.", "这一版已经不等你确认了。");
const versionLine = (s: SkillDetail) => s.version ? `v${s.version} → v${s.shown}` : `v${s.shown}`;

function Lines(props: { part: Part; start: number }) {
  const { part: p } = props, expanded = signal(!p.fold), n = p.rows.length;
  const label = () => p.op === " " ? L(`${n} unchanged lines`, `${n} 行没有变化`) : p.op === "+" ? L(`${n} more added lines`, `还有 ${n} 行新增`) : L(`${n} more removed lines`, `还有 ${n} 行删除`);
  const color = () => p.op === "+" ? colors.up : p.op === "-" ? colors.down : colors.muted;
  return (
    <If when={expanded()} else={<View style={{ alignItems: "flex-start", paddingHorizontal: 12 }}>
      <Button testID="expand-diff" variant="ghost" icon="chevron" size={dense() ? "sm" : "md"} label={label()} onPress={() => expanded.set(true)} />
    </View>}>
      <V style={{ backgroundColor: p.op === "+" ? tints.up : p.op === "-" ? tints.down : undefined, paddingVertical: p.op === " " ? 0 : 6 }}>
        <Each of={p.rows}>{(line, i) =>
          <H gap={10} style={{ paddingHorizontal: 16, paddingVertical: dense() ? 3 : 5, alignItems: "baseline" }}>
            <If when={dense()}><T t="cap" num align="right" c={color()} style={{ width: 28 }}>{p.op === "-" ? "" : String(props.start + i())}</T></If>
            <T t="row" w={600} mono c={color()} style={{ width: 12 }}>{p.op === " " ? "" : p.op}</T>
            <T t={p.op === " " ? "subh" : "body"} w={p.op === " " ? 400 : 600} select c={p.op === " " || !dense() ? color() : colors.text}
              style={{ flex: 1, minWidth: 0 }}>{line().text || " "}</T>
          </H>}</Each>
      </V>
    </If>
  );
}

function File(props: { file: FileChange; version: string }) {
  const f = props.file;
  let start = 1;
  const parts = (f.parts ?? []).map((part) => { const at = start; if (part.op !== "-") start += part.rows.length; return { part, at }; });
  const kind = () => f.state === "removed" ? L("Removed", "删除文件") : f.state === "added" ? L("New file", "新增文件") : "";
  return <Card testID="file-diff">
    <View style={{ paddingHorizontal: 16, paddingVertical: 12 }}>
      <H gap={8}>
        <Icon name="document" size={16} tint={colors.text} />
        <T t="row" select style={{ flex: 1, minWidth: 0 }}>{f.path}</T>
        <If when={f.added}><T t="row" w={600} c={colors.up} num>{`+${f.added}`}</T></If>
        <If when={f.removed}><T t="row" w={600} c={colors.down} num>{`−${f.removed}`}</T></If>
        <If when={dense()}><T t="subh" c={colors.muted}>{props.version}</T></If>
      </H>
      <If when={kind() || f.exec}><T t="subh" c={f.exec ? colors.warn : colors.muted}>{[kind(), f.exec && L("Executable file", "可执行文件")].filter(Boolean).join(" · ")}</T></If>
    </View>
    <V style={{ paddingVertical: 8 }}><RowLine />
      <If when={f.parts} else={<Para line={false}>{L("Binary file. No text to compare.", "二进制文件，没有文字可对照。")}</Para>}>
        <Each of={parts}>{(x) => <Lines part={x().part} start={x().at} />}</Each>
      </If>
    </V>
  </Card>;
}

type Source = { title: string; at?: string; answer?: string };
function SourceRow(props: { d: Desk; text: string }) {
  const { d, text } = props, id = text.match(/\b[TD]-[A-Z]?\d{4,}\b/)?.[0];
  if (!id) return <Para>{noteWords(text)}</Para>;
  const task = id.startsWith("T-"), path = `decisions/closed/${id}.md`;
  const waiting = () => d.hub.status()?.decisions.find((x) => x.id === id);
  const known = (): Source | undefined => {
    if (task) {
      const t = [...(d.hub.status()?.active ?? []), ...(d.hub.status()?.recent ?? [])].find((x) => x.id === id);
      if (t) return { title: t.title, at: t.updated };
    } else {
      if (waiting()) return { title: waiting()!.question || id };
      const s = d.hub.events().flatMap((e) => e.similar ?? []).find((x) => x.id === id);
      if (s) return { title: s.question, answer: s.answer, at: s.at };
    }
  };
  const read = signal<Source | null>(null);
  if (!untracked(known)) {
    void d.hub.api("GET", task ? `/api/tasks/get?id=${id}` : `/api/files/read?path=${encodeURIComponent(path)}`).then((r) => {
      if (!r.ok) return;
      if (task && r.data.id === id && typeof r.data.title === "string") read.set({ title: r.data.title, at: typeof r.data.updated === "string" ? r.data.updated : undefined });
      if (!task && typeof r.data.content === "string") {
        const p = parsePrecedent(r.data.content);
        if (p) read.set({ title: p.question, answer: p.answer.trim(), at: typeof r.data.updated === "string" ? r.data.updated : undefined });
      }
    });
  }
  const source = () => known() ?? read(), name = () => source()?.title || text;
  const sub = () => {
    const a = source()?.answer?.replace(/^[A-Z]\s*[:：.、)]\s*/, "");
    return a ? L(`Answer: ${a}`, `当时答的是：${a}`) : text !== id && source() ? text : undefined;
  };
  return <Row icon={task ? "today" : "knowledge"} testID={`evidence-${id}`} title={name()} sub={sub()} lines={0} subLines={0}
    trail={ago(source()?.at)} go
    onPress={() => d.open(task ? { name: "task", id } : waiting() ? { name: "card", id } : { name: "doc", path })} />;
}

function Why(props: { d: Desk; v: SkillVersion; previous?: SkillVersion }) {
  const { d, v, previous } = props, o = previous?.outcomes;
  const total = Object.values(o ?? {}).reduce((n, x) => n + x, 0);
  const evidence = [...new Set(v.evidence ?? [])];
  const shown = signal(3);
  const note = () => noteWords(v.note);
  const why = () => <H gap={16}>
    <If when={o?.reopened}>
      <Big label={L(`Sent back on v${previous?.version}`, `v${previous?.version} 被退回`)} n={String(o?.reopened)} unit={`/ ${total}`} />
    </If>
    <T select style={{ flex: 1, minWidth: 0 }}>{note()}</T>
  </H>;
  return <>
    <If when={d.wide() && note()}>{why()}</If>
    <If when={evidence.length || !d.wide() && note()}>
      <Group title={d.wide() ? L("Evidence", "依据") : L("Why", "为什么")}>
        <If when={!d.wide() && note()}><Para>{why()}</Para></If>
        <Each of={evidence.slice(0, shown())} key={(e) => e}>{(e) => <SourceRow d={d} text={e()} />}</Each>
        <If when={shown() < evidence.length}>
          <Row testID="more-evidence" title={L("More evidence", "更多依据")} trail={String(evidence.length - shown())} onPress={() => shown.update((n) => n + 3)} />
        </If>
      </Group>
    </If>
  </>;
}

type Loaded = { s: SkillDetail; v: SkillVersion; files: FileChange[] };
export function ChangePage(props: { desk: Desk; id: string; version?: number }) {
  const d = props.desk, id = props.id;
  const data = signal<Loaded | null>(null), error = signal("");
  const listed = () => d.skills.list()?.find((s) => s.id === id);
  const load = async (version: number) => {
    error.set(""); data.set(null);
    // both at once: each takes seconds on a slow way to the server
    const asked = d.skills.detail(id, version), used = untracked(listed)?.version, guess = used ? d.skills.detail(id, used) : null;
    const r = await asked;
    if (!r.ok) return error.set(r.status === 404 ? moved() : failure(r));
    const s = r.data as SkillDetail, v = s.versions?.find((x) => x.version === version);
    if (!v || v.state !== "proposed" || s.id !== id || s.shown !== version || !Array.isArray(s.files)) return error.set(moved());
    const base = s.version ? await (s.version === used ? guess! : d.skills.detail(id, s.version)) : null;
    if (base && !base.ok) return error.set(base.status === 404 ? moved() : failure(base));
    if (base && (base.data.id !== id || base.data.shown !== s.version || base.data.version !== s.version || !Array.isArray(base.data.files))) return error.set(moved());
    data.set({ s, v, files: fileChanges(base?.data.files ?? [], s.files) });
  };
  const version = () => props.version ?? listed()?.pending;
  let started = false;
  effect(() => {
    const n = version();
    if (started) return;
    if (n) { started = true; void load(n); }
    else if (!d.skills.list() && !d.skills.error()) d.skills.open();
    else error.set(moved());
  });
  const headline = () => { const b = d.skills.pendingBriefs()[id]; return b && b.version === version() ? b.headline : ""; };
  return <If when={data()} else={<Screen testID="loading-change" title={title()} sub={listed()?.name ?? id} head="small">
    <If when={headline() && !error()}><T t={d.wide() ? "large" : "huge"} header>{headline()}</T></If>
    <T c={error() && error() !== moved() ? colors.warn : colors.muted}>{error() || L("Reading the change…", "正在读取改动…")}</T>
    <If when={error() && error() !== moved() && version()}><Button label={L("Try again", "重试")} onPress={() => void load(version()!)} /></If>
    <If when={error() === moved() ? listed() : undefined}>{(s) => <Group><Row testID="moved-skill" icon="skill" title={s().name} sub={L("The skill as it is now", "看现在的做法")} go onPress={() => d.open({ name: "skill", id })} /></Group>}</If>
  </Screen>}>{(x) => <Review d={d} data={x()} />}</If>;
}

function Review(props: { d: Desk; data: Loaded }) {
  const { d, data: { s, v, files } } = props;
  const { id, shown: version } = s, removal = !s.files.length;
  const previous = s.versions.find((x) => x.version === s.version);
  const busy = signal(""), error = signal(""), refusing = signal(false), result = signal("");
  const undo = signal(false), rejectedFor = signal(""), reason = d.boxes.of(`change:${id}@${version}`).text;
  const current = () => d.skills.list()?.find((x) => x.id === id);
  const stale = () => !!d.skills.list() && (current()?.pending !== version || current()?.version !== s.version);
  const open = () => !result() && (!stale() || !!busy());
  const skill = () => d.open({ name: "skill", id });
  const action = () => removal ? L("Remove skill", "同意移除") : L("Publish", "发布");
  const message = () => {
    switch (result()) {
      case "publish": return removal ? L("Archived. Noob will stop using this skill.", "已经归档，Noob 不再使用这个 Skill。") : L(`Published v${version}. New tasks can use it.`, `已发布 v${version}，新任务可以用这一版。`);
      case "reject": return s.status === "archived" ? L("Turned down. The skill stays archived.", "没有采纳，仍保留在归档里。") : s.version ? L(`Turned down. v${s.version} stays in use.`, `没有采纳，仍用 v${s.version}。`) : L("Turned down. This skill wasn’t published.", "没有采纳，这个 Skill 没有发布。");
      case "rollback": return L(`Back to v${s.version}`, `已回到 v${s.version}`);
      default: return moved();
    }
  };
  const act = async (kind: "publish" | "reject" | "reopen" | "rollback") => {
    if (busy() || (kind === "reopen" ? !undo() : kind === "rollback" ? current()?.version !== version || current()?.pending : !open())) return;
    busy.set(kind); error.set("");
    const note = kind === "reject" ? reason().trim() : "";
    const r = await d.skills.act(kind, { id, version: kind === "rollback" ? s.version : version, ...(note ? { note } : {}) });
    if (r.ok) {
      result.set(kind === "reopen" ? "" : kind);
      rejectedFor.set(note);
      refusing.set(false); undo.set(kind === "reject");
      if (kind === "reject" || kind === "publish") reason.set("");
    } else if (r.status === 409 || r.status === 404) {
      undo.set(false); refusing.set(false);
      if (kind !== "reopen" || r.status !== 404) result.set("moved");
    } else error.set(failure(r));
    busy.set("");
  };
  const back = async () => {
    const label = L(`Go back to v${s.version}`, `回到 v${s.version}`);
    if ((await showAlert({ title: `${label}${L("?", "？")}`, description: L(`New tasks will use v${s.version} again. v${version} stays in the history.`, `新任务会再用 v${s.version}，v${version} 留在历史里。`),
      actions: [{ id: "cancel", label: L("Cancel", "取消"), role: "cancel" }, { id: "go", label }] })).action === "go") await act("rollback");
  };
  effect(() => {
    const done = result();
    if (!done || done === "moved" || busy() || error()) return;
    const timer = setTimeout(() => {
      undo.set(false);
      const top = d.top();
      if (top.name === "change" && top.id === id && d.selected(top)) nextToday(d, id);
    }, 5000);
    cleanup(() => clearTimeout(timer));
  });
  const publish = () => <Button testID="publish" size="lg" grow={!d.wide()} label={action()} variant="you" disabled={!!busy()} loading={busy() === "publish"} onPress={() => void act("publish")} />;
  const reject = () => <Button testID="refuse" size="lg" label={L("Turn down", "不采纳")} disabled={!!busy()} onPress={() => refusing.set(true)} />;
  const versions = () => <Button testID="versions" variant="ghost" label={L("Previous versions", "以前的版本")} onPress={skill} />;
  const foot = () => <V gap={8}>
    <If when={error() && !refusing()}><T c={colors.warn}>{error()}</T></If>
    <If when={open()} else={<H gap={10} testID="change-result" style={{ flexWrap: "wrap" }}>
      <T w={600} style={{ flex: 1 }}>{message()}</T>
      <If when={undo()}><Button testID="undo-reject" label={L("Undo", "撤回")} disabled={!!busy()} onPress={() => void act("reopen")} /></If>
      <If when={result() === "publish" && !removal && s.version && current()?.version === version && !current()?.pending}>
        <Button testID="undo-publish" label={L(`Go back to v${s.version}`, `回到 v${s.version}`)} disabled={!!busy()} onPress={() => void back()} />
      </If>
    </H>}>
      <H gap={10} style={{ flexWrap: "wrap" }}>
        <If when={d.wide()} else={<>{reject()}{publish()}</>}>
          <View style={{ minWidth: 120 }}>{publish()}</View>{reject()}<View style={{ flex: 1 }} />{versions()}
          <Button variant="ghost" testID="later" label={L("Later", "以后再说")} onPress={() => nextToday(d, id)} />
        </If>
      </H>
    </If>
  </V>;
  const heading = () => removal ? L(`Stop using ${s.name}?`, `不再使用 ${s.name}？`) : v.headline || (s.version ? L(`Change ${s.name}`, `修改 ${s.name}`) : L(`New skill: ${s.name}`, `新建 Skill：${s.name}`));
  const why = () => <Why d={d} v={v} previous={previous} />;
  const answered = () => !!result() && result() !== "moved";
  return <>
    <Screen testID={`change-${id}`} title={title()} head="small" sub={[s.name, ago(v.ts)].filter(Boolean).join(" · ")}
      actions={<If when={d.wide()}><BarButton icon="compose" label={L("Hand over a job", "交代一件事")} onPress={() => d.ask()} /></If>} foot={foot()}>
      <If when={answered()}>
        <V gap={6}>
          <T t="subh" c={colors.muted}>{heading()}</T>
          <T t="large" header>{result() === "reject" ? L(`Turned down v${version}`, `不采纳 v${version}`) : result() === "rollback" ? message() : removal ? L("Archived", "已归档") : L(`Published v${version}`, `已发布 v${version}`)}</T>
        </V>
        <If when={rejectedFor()}><Group title={L("Your reason", "你的理由")}><Para>{rejectedFor()}</Para></Group></If>
        <If when={!d.wide()}><WaitingGroup desk={d} more /></If>
      </If>
      <If when={!answered()}><V gap={6}>
        <T t={d.wide() ? "large" : "huge"} header>{heading()}</T>
        <T c={colors.muted}>{[s.name, versionLine(s), d.wide() || !s.version ? skillSummary(s) : ""].filter(Boolean).join(" · ")}</T>
        <If when={removal}><T c={colors.warn}>{L("Its files and history stay in the archive. You can restore it.", "内容和历史会留在归档里，以后可以恢复。")}</T></If>
        <If when={!removal && s.status === "archived" && s.version}><T c={colors.warn}>{L("Publishing puts this archived skill back in use.", "发布后会重新启用这个已归档的 Skill。")}</T></If>
      </V></If>
      <If when={v.risk?.reasons?.length}><V testID="risk" gap={6}><Each of={v.risk?.reasons ?? []}>{(r) =>
        <H gap={8}><Icon name="warning" size={18} tint={colors.warn} /><T select style={{ flex: 1 }}>{riskWords(r())}</T></H>}</Each></V></If>
      <If when={!d.wide()}>{why()}</If>
      <V testID="diff" gap={10}>
        <Each of={files} key={(f) => f.path}>{(f) => <File file={f()} version={versionLine(s)} />}</Each>
        <If when={!files.length}><T c={colors.muted}>{L("No files changed.", "文件没有变化。")}</T></If>
      </V>
      <If when={d.wide()} else={versions()}>{why()}</If>
    </Screen>
    <Panel testID="turn-down" fields open={refusing() && open()} title={L("Why turn it down?", "为什么不采纳？")} onClose={() => { if (!busy()) { refusing.set(false); error.set(""); } }}
      foot={<Button testID="refuse-confirm" size="lg" variant="primary" label={L("Turn it down", "确定不采纳")} loading={!!busy()} onPress={() => void act("reject")} />}>
      <TextArea testID="refuse-reason" name={L("Reason", "理由")} value={reason()} onChange={reason.set} placeholder={L("Optional. Noob can learn from your reason.", "可以不填，Noob 会从中学习。")} disabled={!!busy()} />
      <If when={error()}><T c={colors.warn}>{error()}</T></If>
    </Panel>
  </>;
}
