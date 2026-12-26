// The Noob tab: what is waiting, which machines are working and the latest lesson from a task.
import { cleanup, computed, effect, signal, untracked, windowSize, type JSX } from "nsh";
import type { Desk } from "../desk";
import { cliName, type DataFile, groupRules, stripFrontMatter } from "../hub";
import { L } from "../i18n";
import { since } from "../parts";
import type { Skill, SkillVersion } from "../skills";
import { BarButton, Cap, Card, colors, Group, H, Icon, Live, Meter, Ring, Row, Screen, T, V } from "../ui";
import { busy, fleet, idle, localClock, Press, quota, RUNNERS } from "./machines";

type Lesson = { text: string; task?: string };
type Revision = { content?: string; task?: string; by?: string; deleted?: boolean };
const loading = () => L("Loading…", "读取中…");
const narrow = () => windowSize().width < 360;

/** The last line added to an experience log. The tasks that read a file (used) are not the task that wrote it. */
function learned(history: Revision[]): Lesson | undefined {
  const [last, before] = history;
  if (!last?.content || last.deleted || last.by === "owner") return;
  const lines = (encoded: string) => stripFrontMatter(new TextDecoder().decode(Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0)))).split(/\r?\n/).map((s) => s.trim());
  try {
    const previous = new Set(before?.content ? lines(before.content) : []);
    const line = lines(last.content).reverse().find((s) => s && !s.startsWith("#") && !previous.has(s));
    if (!line) return;
    // remember() in src/recall.ts appends the originating task and date even on a server without history.task.
    const source = line.match(/\s+_\((T-[A-Z]?\d+), \d{4}-\d{2}-\d{2}\)_$/);
    const task = last.task?.match(/^T-[A-Z]?\d+$/)?.[0] ?? source?.[1];
    const text = (source ? line.slice(0, source.index) : line).replace(/^[-*+]\s+/, "").replace(/[*`]/g, "").slice(0, 180);
    return { text: task ? text.replace(new RegExp(`\\s*[（(]${task}[)）]([。.])?$`), "$1") : text, task };
  } catch { return; }
}

function library(d: Desk) {
  const pages = signal<number | null>(null), lesson = signal<Lesson | undefined>(undefined), error = signal(false);
  // The tab stays under the pages it opens. Read on entry, never for a status frame or a clock tick.
  const visible = computed(() => d.top().name === "noob");
  effect(() => {
    if (!visible()) return;
    let here = true;
    cleanup(() => { here = false; });
    untracked(() => { d.skills.open(); if (!d.settings.view()) d.settings.load(); });
    const prefixes = ["memory/", "knowledge/", "policies/", "decisions/closed/"];
    void Promise.all(prefixes.map((pre) => d.hub.api("GET", `/api/files/list?prefix=${encodeURIComponent(pre)}`))).then(async (all) => {
      if (!here) return;
      if (all.some((r) => !r.ok || !Array.isArray(r.data.files))) {
        error.set(all.some((r) => !r.ok && r.status !== 404 && r.status !== 403));
        return;
      }
      const lists = Object.fromEntries(prefixes.map((p, i) => [p, all[i]!.data.files as DataFile[]]));
      const groups = groupRules(lists);
      pages.set(groups.reduce((n, g) => n + g.items.length, 0));
      error.set(false);
      const file = lists["memory/"]?.filter((f) => /^memory\/(lessons|experience\/[\p{L}\p{N}._-]+)\.md$/u.test(f.path) && f.by !== "owner")
        .sort((a, b) => (b.updated ?? "").localeCompare(a.updated ?? ""))[0];
      if (!file) { lesson.set(undefined); return; }
      const r = await d.hub.api("GET", `/api/files/history?path=${encodeURIComponent(file.path)}&limit=2&content=1`);
      if (here) lesson.set(r.ok && Array.isArray(r.data.history) ? learned(r.data.history) : undefined);
    });
  });
  return { pages, lesson, error };
}

function Pending(props: { desk: Desk; skill?: Skill }) {
  const d = props.desk, n = d.skills.pending, headline = signal("");
  const s = props.skill;
  let opened = false;
  effect(() => {
    if (d.top().name !== "noob" || !s?.pending || opened) return;
    opened = true;
    void d.skills.detail(s.id, s.pending).then((r) => {
      if (r.ok && Array.isArray(r.data.versions)) headline.set((r.data.versions as SkillVersion[]).find((v) => v.version === s.pending)?.headline?.slice(0, 160) ?? "");
    });
  });
  return (
    <Group you><Row you testID="noob-change" icon="skill" title={L(`${n()} skill ${n() === 1 ? "change needs" : "changes need"} your review`, `${n()} 条 Skill 改动等你确认`)}
      w={600} minHeight={66} lines={2} subLines={2} sub={[s?.name, headline()].filter(Boolean).join(L(": ", "："))}
      onPress={() => s?.pending ? d.open({ name: "change", id: s.id, version: s.pending }) : d.openPlace("skills")} /></Group>
  );
}

function Machines(props: { desk: Desk; fleet: ReturnType<typeof fleet> }) {
  const d = props.desk, f = props.fleet, now = localClock();
  const off = () => {
    const rows = f.offline();
    if (f.lost()) return L("Primary offline", "主控机离线");
    if (rows.length === 1 && rows[0]!.host.length <= 14) return L(`${rows[0]!.host} offline`, `${rows[0]!.host} 离线`);
    return rows.length ? L(`${rows.length} offline`, `${rows.length} 台离线`) : undefined;
  };
  const summary = computed(() => {
    const order = d.settings.view()?.effective.clis ?? RUNNERS;
    const runners = order.map((cli) => ({ cli, ...quota(f.online(), cli, now()) }));
    const ready = runners.filter((q) => q.ready).map((q) => cliName(q.cli)).join(L(", ", "、"));
    const warn = runners.find((q) => q.warning);
    const name = warn && cliName(warn.cli);
    return {
      title: ready ? L(`${ready} available`, `${ready} 可用`) : L("Machines and quota", "执行节点与额度"),
      sub: !warn ? "" : warn.cooling && warn.next ? L(warn.cooling === 1 ? `One ${name} account is out of quota, back at ${warn.next}` : `${warn.cooling} ${name} accounts are out of quota, the first back at ${warn.next}`, `${name} 有账号额度用完，${warn.next} 恢复`) : `${name} · ${warn.warning}`,
    };
  });
  return (
    <Group title={L("Machines", "执行节点")} trailing={off()}>
      <Each of={f.online().slice(0, 3)} key={(h) => h.host}>{(h) => {
        const task = () => h().running?.[0];
        return <Row testID={`noob-machine-${h().host}`} lead={task() ? <Ring /> : <Icon name="machine" size={20} tint={colors.muted} />}
          title={h().host} sub={task() ? <Live>{task()!.title}</Live> : idle(h())} minHeight={62}
          trail={busy(h()) > 1 ? L(`${busy(h())} running`, `${busy(h())} 件在做`) : since(task()?.started, new Date(now()).toISOString())}
          onPress={() => d.open({ name: "host", host: h().host })} go />;
      }}</Each>
      <Row testID="nav-machines" icon="gauge" title={f.online().length ? summary().title : L("All machines", "全部机器")} lines={2}
        sub={summary().sub ? <T t="subh" c={colors.warn} lines={2}>{summary().sub}</T> : undefined}
        go onPress={() => d.openPlace("machines")} />
    </Group>
  );
}

function Tile(props: { title: string; testID: string; onPress: () => void; children: JSX.Element }) {
  return (
    <Card style={{ flex: 1, minWidth: 0 }}>
      <Press testID={props.testID} label={props.title} onPress={props.onPress}>
        <V gap={10} style={{ paddingHorizontal: narrow() ? 10 : 16, paddingVertical: 14, minHeight: 200 }}>
          <H gap={6}><T t="head" style={{ flex: 1 }}>{props.title}</T><Icon name="chevron" size={16} weight={2.4} tint={colors.muted} /></H>
          {props.children}
        </V>
      </Press>
    </Card>
  );
}

export function NoobPage(props: { desk: Desk }) {
  const d = props.desk, f = fleet(d), books = library(d);
  const active = computed(() => d.skills.list()?.filter((s) => s.status === "active").sort((a, b) => b.uses - a.uses));
  const changes = () => d.skills.list()?.find((s) => s.pending);
  const most = () => Math.max(1, active()?.[0]?.uses ?? 0);
  const heading = () => {
    const count = active()?.length, n = books.pages();
    return [
      count == null ? "" : L(`${count} ${count === 1 ? "skill" : "skills"}`, `${count} 个 Skill`),
      n == null ? "" : L(`${n} ${n === 1 ? "page" : "pages"}`, `${n} 篇知识`),
    ].filter(Boolean).join(L(", ", "，"));
  };
  const working = () => {
    if (!d.hub.status()) return loading();
    if (f.lost()) return L("Primary offline", "主控机离线");
    const n = f.online().filter((h) => busy(h)).length;
    if (n) return L(`${n} ${n === 1 ? "machine" : "machines"} at work`, `${n} 台机器在干活`);
    return f.online().length ? L("All machines idle", "在线机器都空闲") : L("No machines online", "没有机器在线");
  };
  const unread = () => d.reads.main().length;
  return (
    <Screen testID="noob" root head="small" title="" gap={18} actions={<BarButton testID="nav-settings" icon="settings" label={L("Settings", "设置")} onPress={() => d.openSettings()} />}>
      <V gap={10} style={{ marginTop: -56 }}>
        <Cap size={40} />
        <V>
          <If when={heading()}><T t={narrow() ? "title" : "large"} header num>{heading() + L(",", "，")}</T></If>
          <T t={narrow() ? "title" : "large"} header num>{working()}</T>
        </V>
      </V>
      <If when={d.skills.pending()}>
        <Each of={[changes()]} key={(s) => `${s?.id}-${s?.pending}`}>{(s) => <Pending desk={d} skill={s()} />}</Each>
      </If>
      <Machines desk={d} fleet={f} />
      <H gap={12} style={{ alignItems: "stretch" }}>
        <Tile title="Skills" testID="nav-skills" onPress={() => d.openPlace("skills")}>
          <If when={active()?.length} else={<T t="subh" c={colors.muted}>{d.skills.error() ? L("Open skills", "查看 Skills") : active() ? L("No skills in use", "还没有在用的 Skill") : loading()}</T>}>
            <Each of={active()?.slice(0, 4) ?? []} key={(s) => s.id}>{(s) => (
              <V gap={4}>
                <H gap={6}><T t="foot" lines={1} style={{ flex: 1 }}>{s().name}</T><T t="foot" c={colors.muted} num>{String(s().uses)}</T></H>
                <Meter pct={100 * s().uses / most()} label={L(`${s().uses} ${s().uses === 1 ? "use" : "uses"}`, `用过 ${s().uses} 次`)} />
              </V>
            )}</Each>
          </If>
        </Tile>
        <Tile title={L("Knowledge", "知识库")} testID="nav-knowledge" onPress={() => d.openPlace("knowledge")}>
          <If when={books.lesson()} else={<T t="subh" c={colors.muted}>{books.error() ? L("Couldn’t load pages", "读取失败") : books.pages() === 0 ? L("No pages yet", "还没有内容") : L("Open library", "查看知识库")}</T>}>
            {(x) => <>
              <T t="head" lines={5}>{x().text}</T>
              <T t="foot" c={colors.muted} style={{ marginTop: "auto" }}>{x().task ? L(`From ${x().task}`, `来自 ${x().task}`) : L("Latest lesson", "最近学到")}</T>
            </>}
          </If>
        </Tile>
      </H>
      <Group>
        <Row testID="nav-chat" icon="chat" title={L("Chat", "对话")} trail={unread() ? L(`${unread()} unread`, `${unread()} 条未读`) : L("All read", "已读")} go onPress={() => d.openChat()} />
      </Group>
    </Screen>
  );
}
