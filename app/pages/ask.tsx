// 交代一件事: the panel a job is handed over in, from anywhere; then what became of it.
import { cleanup, computed, effect, Image, type JSX, keymap, signal, untracked, View } from "nsh";
import { Menu } from "nsh/base";
import { Composer, composerNow, written } from "../composer";
import type { Desk } from "../desk";
import { type Attachment, doing, isQueued, notifyPrefsOf, type TaskInfo, updateLine } from "../hub";
import { L } from "../i18n";
import { jobModel, JobModelPick } from "../job-model";
import { roomOf, under } from "../message";
import { ago, since, stateText } from "../parts";
import { PastedDoc } from "../reader";
import { Button, colors, corner, dense, focusRing, Group, H, hovered, Icon, type IconName, Live, MenuPanel, menuBox, menuEnter, MenuRow, MenuSep, Panel, Para, Ring, Row, soft, T, TaskMark, V } from "../ui";

const open = signal(false);
/** The project it goes to, "" for none. */
const project = signal("");
/** What was sent from here last, until another job is written or the panel opens again. */
type Sent = { id: string; text: string; files: Attachment[]; project?: string };
const sent = signal<Sent | null>(null);
/** "Update all machines" was picked here: what its line said before, so a "no" to the question changes nothing. */
const asked = signal<{ before?: string } | null>(null);
/** What is half written stays, with its project; new words go on a line of their own. */
export function openAsk(d: Desk, start?: { text?: string; project?: string }) {
  const box = d.boxes.of("ask");
  sent.set(null);
  asked.set(null);
  if (start?.project !== undefined || !untracked(() => written(box))) project.set(start?.project ?? "");
  if (start?.text) box.text.update((now) => (now.trim() === start.text!.trim() ? now : under(now, start.text!)));
  open.set(true);
}
export const closeAsk = () => open.set(false);

/** The jobs handed over last, each once: one press writes it again. A word or two was talk, not a job. */
const RECENT = 3, JOB = 14;
const IDEAS = (): [IconName, string][] => [
  ["merge", L("Review the open pull requests", "审查一遍待处理的 PR")],
  ["document", L("Go through this week’s issues and tell me which ones need me", "汇总本周 issue，说清楚哪些要我处理")],
  ["refresh", L("Check the dependencies and open a PR for each safe upgrade", "检查一遍依赖，安全的升级直接开 PR")],
];

export function AskPanel(props: { desk: Desk }) {
  const d = props.desk, box = d.boxes.of("ask");
  const projects = () => d.projects.list().filter((c) => c.status !== "archived");
  const picked = () => projects().find((c) => c.slug === project());
  const job = jobModel(d.hub.status, box.runModel, () => picked()?.slug);
  effect(() => { if (!open() && !written(box)) job.clear(); });

  const out = () => d.sender.outbox().find((o) => o.id === sent()?.id);
  const event = () => { const id = sent()?.id; return id ? d.hub.events().find((e) => e.client_id === id) : undefined; };
  /** The tasks it became, the first one first. */
  const tasks = computed(() => {
    const id = event()?.id, s = d.hub.status();
    return id ? [...(s?.active ?? []), ...(s?.recent ?? [])].filter((t) => t.message === id).sort((a, b) => a.id.localeCompare(b.id)) : [];
  });
  /** What Noob said to it, when it is no task's news. */
  const reply = () => {
    const e = event(), all = d.hub.events();
    return e && !tasks().length ? all.slice(all.indexOf(e) + 1).find((x) => x.kind === "notice" && !x.ref && x.channel === e.channel) : undefined;
  };

  const now = signal(Date.now());
  const line = () => (now(), d.fleetUpdate.line());
  const updating = () => { const a = asked(); return !!a && (!!line()?.busy || line()?.text !== a.before); };
  const at = (): "write" | "update" | "sent" => (updating() ? "update" : sent() ? "sent" : "write");
  // its machines fall silent by the clock alone
  effect(() => { if (!open() || at() !== "update") return; const t = setInterval(() => now.set(Date.now()), 5000); cleanup(() => clearInterval(t)); });

  const show = (go: () => void) => { closeAsk(); go(); };
  // a window has room for it beside the list: the task opens by itself as soon as there is one
  effect(() => { const t = tasks()[0]; if (t && open() && d.wide() && at() === "sent") untracked(() => show(() => d.pick({ name: "task", id: t.id }))); });
  const again = () => { job.clear(); sent.set(null); asked.set(null); };
  const back = () => { const id = sent()!.id; if (d.sender.undo(id)) sent.set(null); };

  let filled = "";
  /** Words of the owner's own are never replaced. */
  const fill = (text: string, slug?: string) => {
    const own = untracked(() => !!box.text().trim() && box.text() !== filled), to = untracked(projects).find((c) => c.slug === slug)?.slug;
    box.text.update((v) => (own ? `${v}\n${text}` : text));
    filled = text;
    if (to || (slug !== undefined && !own)) project.set(to ?? "");
    composerNow()?.focus();
  };
  const recent = computed(() => {
    const seen = new Set<string>();
    return d.hub.events().filter((e) => e.kind === "owner" && !e.ref && !e.thread && roomOf(e.text.trim()) >= JOB && !/^[DLPT]-[A-Z]?\d{4,}\b/.test(e.text)).reverse()
      .filter((e) => { const k = e.text.trim(); return !seen.has(k) && seen.add(k); }).slice(0, RECENT);
  });
  const Lines = () => (
    <H gap={12} style={{ alignItems: "flex-start" }}>
      <Column title={L("Things to hand over", "可以交代的")}>
        <Each of={IDEAS()} key={(i) => i[1]}>{(i) => <Idea icon={i()[0]} text={i()[1]} onPress={() => fill(i()[1])} />}</Each>
      </Column>
      <If when={recent().length}>
        <Column testID="ask-recent" title={L("Handed over lately", "最近交代过")}>
          <Each of={recent()} key={(e) => e.id}>{(e) => <Idea icon="history" text={first(e().text)} trail={ago(e().ts)} onPress={() => fill(e().text.trim(), e().channel ?? "")} />}</Each>
        </Column>
      </If>
    </H>
  );
  const Write = () => (
    <>
      <Composer desk={d} box="ask" large autoFocus commands channel={picked()?.slug} runModel={job.value()}
        placeholder={dense() ? L("For example: review the open pull requests", "例如：审查一遍待处理的 PR") : L("For example:\nreview the open pull requests", "例如：\n审查一遍待处理的 PR")}
        onSent={(id) => { const o = untracked(d.sender.outbox).find((x) => x.id === id); asked.set(null); sent.set({ id, text: o?.text ?? "", files: o?.files ?? [], project: untracked(picked)?.name }); }}
        onAction={() => asked.set({ before: untracked(line)?.text })}
        between={Lines()}
        tools={<H gap={4} style={{ flexShrink: 1, ...(!dense() ? { width: "100%" } : {}) }}>
          <Menu margin={6} style={{ flexShrink: 1, minWidth: 0, maxWidth: job.choices().length ? "55%" : "100%" }} popupStyle={menuBox()} popupStartingStyle={menuEnter()} trigger={
            <View role="button" testID="ask-project" accessibilityLabel={L(`Project: ${picked()?.name ?? "none"}`, `项目：${picked()?.name ?? "不放进项目"}`)} hoverStyle={dense() ? { opacity: 0.86 } : undefined} activeStyle={{ opacity: 0.6 }} focusStyle={focusRing()}
              style={{ flexDirection: "row", alignItems: "center", gap: 7, minWidth: 0, flexShrink: 1, ...(dense() ? { height: 28, borderRadius: 14, paddingHorizontal: 11, ...soft() } : { height: 44, borderRadius: 22, paddingHorizontal: 9 }) }}>
              <Icon name="project" size={dense() ? 14 : 19} weight={2} tint={colors.text} />
              <T t={dense() ? "row" : "subh"} w={dense() ? 500 : 600} lines={1} style={{ flexShrink: 1 }}>{picked()?.name ?? L("No project", "不放进项目")}</T>
              <Icon name="updown" size={dense() ? 13 : 14} weight={2.4} tint={colors.muted} />
            </View>
          }>
            <MenuPanel>
              <MenuRow testID="ask-project-none" label={L("No project", "不放进项目")} checked={!picked()} onSelect={() => project.set("")} />
              <Each of={projects()} key={(c) => c.slug}>{(c) => <MenuRow testID={`ask-project-${c().slug}`} label={c().name} checked={project() === c().slug} onSelect={() => project.set(c().slug)} />}</Each>
              <MenuSep />
              <MenuRow label={L("All projects", "看所有项目")} onSelect={() => show(() => d.openPlace("projects"))} />
            </MenuPanel>
          </Menu>
          <JobModelPick job={job} testID="ask-model" />
        </H>} />
      <If when={!dense()}>
        <If when={recent().length} else={
          <Group testID="ask-ideas" title={L("Things to hand over", "可以交代的")}>
            <Each of={IDEAS()} key={(i) => i[1]}>{(i) => <Row icon={i()[0]} title={i()[1]} lines={2} minHeight={54} onPress={() => fill(i()[1])} />}</Each>
          </Group>
        }>
          <Group testID="ask-recent" title={L("Handed over lately", "最近交代过")}>
            <Each of={recent()} key={(e) => e.id}>{(e) => <Row title={first(e().text)} trail={ago(e().ts)} minHeight={54} onPress={() => fill(e().text.trim(), e().channel ?? "")} />}</Each>
          </Group>
        </If>
      </If>
    </>
  );

  // ---------------------------------------------------------------- it was sent
  const failed = () => out()?.state === "failed";
  const away = () => d.hub.status()?.hub?.online === false;
  const others = () => (d.hub.status()?.active ?? []).filter((t) => !tasks().some((x) => x.id === t.id)).slice(0, 3);
  const line2 = () => (d.hub.status()?.recent ?? []).filter((t) => isQueued(t.state) && !tasks().some((x) => x.id === t.id)).slice(0, 2);
  /** Only when a notification would really come. */
  const notified = () => {
    const i = d.push.info(), k = notifyPrefsOf(d.settings.view(), "UTC").kinds;
    return !!i?.supported && i.permission === "granted" && i.subscribed && !d.push.needsHomeScreen() && d.push.remote() !== "unset" && k.result && k.decision;
  };
  const task = (t: TaskInfo) => ({ go: true, onPress: () => show(() => d.pick({ name: "task", id: t.id })) });
  const Sent = () => (
    <>
      <V gap={2} testID="ask-sent">
        <If when={tasks()[0]} else={
          <>
            <T t="huge" header>{failed() ? L("Not sent", "没有发出去") : L("Handed over", "已交代")}</T>
            <T t="subh" c={failed() ? colors.warn : colors.muted} testID="ask-state">{failed() ? L("The server could not be reached. Nothing is lost.", "连不上服务器。写的都还在。")
              : away() ? L("The primary machine is offline. Noob starts on it once it is back.", "主控机离线，等它回来 Noob 就开始。")
              : event() ? L("Delivered. Noob makes a task of it, or answers you.", "已经送到。Noob 会建一个任务，或者直接回答你。")
              : L("Noob makes a task of it, or answers you.", "Noob 会建一个任务，或者直接回答你。")}</T>
          </>
        }>
          {(t) => <>
            <T t="subh" c={colors.muted}>{tasks().length > 1 ? L(`Got it: ${tasks().length} tasks`, `收到，已建 ${tasks().length} 个任务`) : L("Got it, there is a task", "收到，已建任务")}</T>
            <T header num w={700} testID="ask-task" style={dense() ? { fontSize: 40, lineHeight: 46, letterSpacing: -1 } : { fontSize: 56, lineHeight: 62, letterSpacing: -1.5 }}>{t().id}</T>
          </>}
        </If>
        <If when={sent()?.text}><T t="title3" lines={6} style={{ marginTop: 6 }}>{sent()!.text}</T></If>
        <If when={sent()?.files.length}>
          <H gap={8} style={{ marginTop: 10, marginBottom: 4, flexWrap: "wrap" }}>
            <Each of={sent()?.files ?? []} key={(f) => f.id}>{(f) => (f().type === "text/markdown" ? <PastedDoc name={f().name} size={54} /> : <Image src={f().preview} accessibilityLabel={f().name} style={{ width: 54, height: 72, borderRadius: 12, backgroundColor: colors.inset, objectFit: "cover" }} />)}</Each>
          </H>
        </If>
        <If when={sent()?.project}><H gap={6} style={{ marginTop: 4 }}><Icon name="project" size={dense() ? 14 : 17} weight={2} tint={colors.muted} /><T t="subh" c={colors.muted}>{sent()!.project!}</T></H></If>
      </V>
      <If when={reply()}>{(e) => <Group testID="ask-reply" title={L("Noob answered", "Noob 回答了")}><Para>{d.rich(e().text)}</Para></Group>}</If>
      <If when={tasks().length || (!failed() && (others().length || line2().length))}>
        <Group testID="ask-running" title={L("Under way", "进行中")} foot={!tasks().length ? undefined : notified() ? L("You get a notification when it is done or needs a decision.", "做完了，或者要你决定时，会通知你。") : L("It shows in Today when it is done or needs a decision.", "做完了，或者要你决定时，会出现在「今天」。")}>
          <Each of={tasks()} key={(t) => t.id}>
            {(t) => <Row testID={`ask-task-${t().id}`} minHeight={64} lead={t().state === "active" ? <Ring size={dense() ? 17 : 20} /> : isQueued(t().state) ? <Icon name="clock" size={dense() ? 17 : 21} tint={colors.muted} /> : <TaskMark state={t().state} label={stateText(t().state)} />} title={t().title} w={600}
              sub={t().state === "active" ? <Live>{t().host ? L(`Started on ${t().host}`, `在 ${t().host} 开始了`) : L("Started", "开始了")}</Live> : isQueued(t().state) ? L("In line", "排队") : stateText(t().state)} {...task(t())} />}
          </Each>
          <Each of={others()} key={(t) => t.id}>
            {(t) => <Row lead={<Ring size={dense() ? 17 : 20} />} title={t().title} sub={doing(t().activity) ? <Live>{doing(t().activity)}</Live> : t().host} trail={since(t().started)} {...task(t())} />}
          </Each>
          <Each of={line2()} key={(t) => t.id}>{(t) => <Row lead={<Icon name="clock" size={dense() ? 17 : 21} tint={colors.muted} />} title={t().title} trail={L("in line", "排队")} {...task(t())} />}</Each>
        </Group>
      </If>
    </>
  );
  const held = () => out()?.state === "held";
  effect(() => { if (open() && at() === "sent" && held()) cleanup(keymap.bind("mod+z", back)); });
  const size = () => (dense() ? "md" : "lg");
  const toChat = () => show(() => { const e = event()!; e.channel ? d.openProject(e.channel) : d.openChat(e.id); });
  const SentFoot = () => (
    <View style={{ gap: 6 }}>
      <If when={!dense() && held()}><Button testID="ask-undo" variant="ghost" label={L("Undo", "撤回")} onPress={back} /></If>
      <H gap={dense() ? 8 : 10}>
        <If when={dense()}><If when={held()}><Button testID="ask-undo" variant="ghost" label={L("Undo", "撤回")} onPress={back} /></If><View style={{ flex: 1 }} /></If>
        <If when={failed()} else={<>
          <Button testID="ask-again" size={size()} grow={!dense()} label={L("Another job", "再交代一件")} onPress={again} />
          <If when={!tasks().length && event()} else={<Button testID="ask-open" size={size()} grow={!dense()} variant="primary" disabled={!tasks().length} label={L("Watch it work", "看它怎么做")} onPress={() => { const t = tasks()[0]; if (t) task(t).onPress(); }} />}>
            <Button testID="ask-chat" size={size()} grow={!dense()} variant="primary" label={L("Go to the chat", "去对话里看")} onPress={toChat} />
          </If>
        </>}>
          <Button testID="ask-undo" size={size()} grow={!dense()} label={L("Edit it", "改一改")} onPress={back} />
          <Button testID="ask-retry" size={size()} grow={!dense()} variant="primary" label={L("Try again", "重试")} onPress={() => d.sender.resend(sent()!.id)} />
        </If>
      </H>
    </View>
  );

  // ---------------------------------------------------------------- every machine updates
  const machines = () => {
    const s = d.hub.status(), here = (s?.hosts ?? []).map((h) => ({ h, u: updateLine(h, s?.update?.at, now()), job: h.running?.[0] }));
    return here.map(({ h, u, job }) => ({ id: h.host, u, job: h.update?.at === s?.update?.at && h.update?.state === "waiting" ? job : undefined }));
  };
  const gone = () => (d.settings.view()?.effective?.hosts ?? []).map((h) => h.host).filter((h) => !machines().some((m) => m.id === h));
  const waiting = () => machines().filter((m) => m.job).length;
  const Update = () => (
    <>
      <V gap={2} testID="ask-update">
        <If when={waiting()} else={<T t="subh" c={colors.muted}>{L("Update all machines", "更新所有机器")}</T>}><Live>{L("Updating all machines", "正在更新所有机器")}</Live></If>
        <T t={waiting() || !line()?.text ? "huge" : "title"} header>{waiting() ? L(`${waiting()} update${waiting() === 1 ? "s" : ""} after ${waiting() === 1 ? "its" : "their"} tasks`, `${waiting()} 台跑完就更新`) : line()?.text ?? L("Update finished", "更新结束")}</T>
      </V>
      <Group title={L("Machines", "执行节点")}>
        <Each of={machines()} key={(m) => m.id}>
          {(m) => <Row testID={`ask-machine-${m().id}`} title={m().id} subLines={3}
            lead={m().job ? <Icon name="clock" size={dense() ? 17 : 21} tint={colors.muted} /> : m().u?.busy ? <Ring size={dense() ? 17 : 20} /> : <Icon name={m().u?.tone === "bad" ? "warning" : m().u ? "check" : "machine"} size={dense() ? 17 : 21} tint={m().u?.tone === "bad" ? colors.warn : colors.muted} />}
            sub={m().job ? L(`After “${m().job!.title}”`, `等「${m().job!.title}」跑完`) : m().u?.text ?? (line()?.busy ? L("Waiting for a reply…", "等待响应…") : L("Up to date", "已是最新"))}
            trail={m().job?.started ? L(`${since(m().job!.started)} so far`, `已跑 ${since(m().job!.started)}`) : undefined} />}
        </Each>
        <Each of={gone()}>{(h) => <Row lead={<Icon name="offline" size={dense() ? 17 : 21} tint={colors.muted} />} title={h()} sub={L("Offline, updates once it is connected again", "离线，连上后再更新")} />}</Each>
      </Group>
    </>
  );

  return (
    <Panel testID="ask" open={open()} title={L("Hand over a job", "交代一件事")} fields tall bare={dense() && at() === "write"} width={680} gap={dense() ? 18 : at() === "write" ? 22 : 24} onClose={closeAsk}
      foot={at() === "sent" ? SentFoot() : at() === "update" ? <H style={dense() ? { justifyContent: "flex-end" } : undefined}><Button testID="ask-again" size={size()} grow={!dense()} label={L("Another job", "再交代一件")} onPress={again} /></H> : undefined}>
      <If when={at() === "write"} else={<View style={{ gap: 24, paddingTop: dense() ? 0 : 14 }}><If when={at() === "update"} else={Sent()}>{Update()}</If></View>}>{Write()}</If>
    </Panel>
  );
}
const first = (text: string) => text.trim().split("\n")[0];

/** In a window: a heading and its lines, side by side with another. */
const Column = (props: { title: string; testID?: string; children?: JSX.Element }) => (
  <V testID={props.testID} style={{ flex: 1 }}><T t="subh" w={600} c={colors.muted} header style={{ paddingHorizontal: 12, paddingBottom: 4 }}>{props.title}</T>{props.children}</V>
);
const Idea = (props: { icon: IconName; text: string; trail?: string; onPress: () => void }) => (
  <View role="button" accessibilityLabel={props.text} onPress={props.onPress} hoverStyle={hovered()} activeStyle={{ backgroundColor: colors.press }} focusStyle={focusRing(-2)}
    style={{ height: 38, paddingHorizontal: 12, borderRadius: corner.item, flexDirection: "row", alignItems: "center", gap: 11 }}>
    <Icon name={props.icon} size={17} tint={colors.muted} />
    <T w={400} lines={1} style={{ flex: 1 }}>{props.text}</T>
    <If when={props.trail}><T t="subh" c={colors.muted} num>{props.trail!}</T></If>
  </View>
);
