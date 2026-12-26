// A task's page: its state and plan, the conversation about it, what it made and what was decided.
import { signal, computed, effect, cleanup, type InputRef, untracked, reduceMotion, type ListRef, type JSX, View, Text, List, Image } from "nsh";
import { Input } from "nsh/base";
import { createAttachments } from "../composer";
import { isImage, attachmentName, isDoc } from "../files";
import {
  type TaskInfo, type HubEvent, merge, isHub, isVideo, asksOf, answerOf, choiceLabel, taskConversation, rows,
  answeredIds, sentAt, needsLabel, skillsOf, activityLine, dayLabel, mediaUrl,
} from "../hub";
import { L } from "../i18n";
import { type Hub } from "../look";
import { FileAttachment } from "../media";
import { IGNORE, optionText, askLine, answerText, displayName, OwnerBubble, Message, under } from "../message";
import { type TaskRow } from "./history";
import { failure, STATE_OF, clock, since, showAlert } from "../parts";
import { releaseKeyboard, PastedDoc, DocAttachment } from "../reader";
import { type Folded, type TaskActs } from "../reads";
import { firstLine } from "../rich";
import { colors, PageHeader, Button, radius, tints, size, touch, Tooltip, Icon, composerGlass, IconButton, alpha, Spinner } from "../ui";

const TASK_HEAD = 72;
const AT_TASK_END = 24;

export function TaskDetail(props: { hub: Hub; id: string; wide: boolean; onSkill: (id: string) => void; onFold?: (folded: Folded | null) => void; onActions?: (acts: TaskActs | null) => void }) {
  // a task past the status snapshot's newest few is read on its own
  const older = signal<(TaskInfo & { decisions?: string[]; events?: HubEvent[] }) | null>(null);
  const missing = signal(false);
  const t = () => {
    const s = props.hub.status();
    return [...(s?.active ?? []), ...(s?.recent ?? [])].find((x) => x.id === props.id) ?? older() ?? undefined;
  };
  // always read: the page shows the task's whole conversation, and the app only holds the newest events
  const read = () => void props.hub.api("GET", `/api/tasks/get?id=${encodeURIComponent(props.id)}`).then((r) => {
    if (r.ok) older.set(r.data as TaskInfo); else missing.set(true);
  });
  read();
  // a task that was cancelled, or ended with nothing to report, leaves the status: read once more how it ended. The status can be ahead of the task's file.
  const listed = computed(() => { const s = props.hub.status(); return [...(s?.active ?? []), ...(s?.recent ?? [])].some((x) => x.id === props.id); });
  let wasListed = false, again: ReturnType<typeof setTimeout> | undefined;
  effect(() => { const now = listed(); clearTimeout(again); if (wasListed && !now) again = setTimeout(read, 2000); wasListed = now; });
  cleanup(() => clearTimeout(again));
  const cancellable = () => ["active", "inbox", "nohost", "waiting", "parked", "blocked", "proposed", "failed"].includes(t()?.state ?? "");
  const cancelling = signal(false);
  async function end(body: { id: string; done?: true }) {
    cancelling.set(true); note.set("");
    const r = await props.hub.api("POST", "/api/tasks/cancel", body);
    if (!r.ok) { cancelling.set(false); note.set(failure(r)); }
  }
  async function cancel() {
    if (await confirmEndTask(props.id, false, t()?.state === "active")) await end({ id: props.id });
  }
  // the owner already finished it himself (merged by hand, …): end it as done, not cancelled
  async function finish() {
    if (await confirmEndTask(props.id, true, t()?.state === "active")) await end({ id: props.id, done: true });
  }
  // the task is its own conversation: what the owner and the team said about it, and a box to keep talking
  const saying = signal<HubEvent[]>([]);
  const talk = computed(() => {
    const refs = new Set([props.id, ...(older()?.decisions ?? []), ...(t()?.decision ? [t()!.decision!] : [])]);
    return merge(merge(older()?.events ?? [], props.hub.events()), saying()).filter((e) => !!e.ref && refs.has(e.ref) && (e.thread || !(isHub(e.from) && e.kind === "system")));
  });
  /** What the task produced: the reports and files the team attached to it, newest first, each name once: a rewritten report is uploaded anew and only its newest copy lists (images stay in
   *  the conversation). The head lists them so a finished task's result is one press away, not a scroll down. */
  const outputs = computed(() => {
    const seen = new Set<string>(), out: string[] = [];
    for (const e of [...talk()].reverse()) {
      if (e.from === "owner") continue;
      for (const p of [...(e.attachments ?? [])].reverse()) if (!isImage(p) && !isVideo(p) && !seen.has(attachmentName(p))) { seen.add(attachmentName(p)); out.push(p); }
    }
    return out;
  });
  /** The questions this task put to the owner, oldest first, each with its answer (or that it still waits), and the last run's
   *  result: the head sums up what was decided and where it ended, so the owner need not read the whole conversation. */
  const decisions = computed(() => {
    const all = talk(), out: { ref: string; ts: string; question: string; answer: string | null; ignored: boolean }[] = [];
    for (const e of asksOf(all)) {
      const a = answerOf(merge(props.hub.events(), all), e.ref!);
      const opt = a && a !== IGNORE ? optionText(e, a.split(/[\s,，]/)[0]) : "";
      out.push({ ref: e.ref!, ts: e.ts, question: askLine(e.text) || e.ref!, answer: a === null ? null : a === IGNORE ? L("Ignored", "忽略") : opt && opt !== choiceLabel(a) ? opt : answerText(`${e.ref} ${a}`), ignored: a === IGNORE });
    }
    return out;
  });
  const lastRun = computed(() => { const r = older()?.runs ?? t()?.runs ?? []; const x = r[r.length - 1]; return x && t()?.state !== "active" && x.summary ? x : null; });
  const conversation = computed(() => taskConversation({ ...older(), ...t(), id: props.id, title: t()?.title ?? "", agent: t()?.agent ?? "", request: older()?.request ?? t()?.request, runs: older()?.runs ?? t()?.runs }, talk()));
  const timeline = computed(() => rows(conversation()));
  const settled = computed(() => answeredIds(merge(props.hub.events(), talk())));
  const text = signal("");
  let taskComposer: InputRef | undefined;
  let taskCaret: { start: number; end: number } | null = null;
  const note = signal("");
  const hint = signal("");
  let said = 0;
  // images pasted or dropped on the box go with the message, as in the main chat
  const files = createAttachments();
  async function say() {
    const v = text().trim();
    const sent = files.list();
    if (!v && !sent.length) return;
    // reads as sent at once; only a failure brings the words back to the box, with the reason
    const id = `local:${++said}`;
    saying.update((l) => [...l, { id, ts: sentAt(untracked(conversation)), from: "owner", kind: "owner", ref: props.id, thread: true, text: v, ...(sent.length ? { attachments: sent.map((f) => f.preview) } : {}) }]);
    text.set("");
    note.set("");
    files.note.set(null);
    files.list.set([]);
    // what the owner just said is at the end of the page: go there, as the main chat does
    setTimeout(() => page?.scrollToEnd({ animated: !reduceMotion() }), 40);
    try {
      await props.hub.send(v, props.id, sent, true);
    } catch (e) {
      text.update((now) => (now.trim() ? `${v}\n${now}` : v));
      files.list.update((now) => [...sent, ...now]);
      note.set(String((e as Error)?.message ?? e));
    }
    saying.update((l) => l.filter((x) => x.id !== id));
  }
  const composerHeight = signal(0);
  const showActivity = signal(false);
  const stateLabel = () => (t()!.state === "nohost" ? L(`Waiting for ${needsLabel(t()!.needs)}`, `等 ${needsLabel(t()!.needs)}`) : STATE_OF()[t()!.state ?? ""]?.[0] ?? t()!.state ?? "");
  // Once the title has scrolled under the page's bar, the bar carries it; back at the top, the head shows it again.
  let page: ListRef | undefined;
  const headPassed = signal(false);
  // Following the end, as the main chat does: the whole conversation arrives after the page opens.
  const atEnd = signal(true);
  const foldTitle = computed(() => (headPassed() && t() ? t()!.title : null));
  const foldDetail = computed(() => (headPassed() && t() ? `${props.id} · ${stateLabel()}` : ""));
  effect(() => {
    const title = foldTitle(), detail = foldDetail();
    untracked(() => props.onFold?.(title === null ? null : { title, detail, reveal: () => page?.scrollToIndex({ index: 0, animated: !reduceMotion() }) }));
  });
  cleanup(() => props.onFold?.(null));
  // Done and Cancel sit in the page's bar, with its other buttons; the state reads in the head, under the title.
  const acts = computed(() => (!cancellable() ? null : cancelling() ? "busy" : "open"));
  effect(() => {
    const a = acts();
    untracked(() => props.onActions?.(a === null ? null : { busy: a === "busy", finish: () => void finish(), cancel: () => void cancel() }));
  });
  cleanup(() => props.onActions?.(null));
  const stateTint = () => (t()!.state === "failed" ? colors.danger : t()!.state === "blocked" ? colors.warn : colors.muted);
  // Like the main chat: one list aligned to its bottom, so a short conversation sits on the composer and the page
  // opens on the latest message; the head and the activity log are its first and last rows.
  const list = computed((): TaskRow[] => (t() ? [{ key: "head", head: true }, ...(timeline().length ? [{ key: "talk", section: true as const }] : []), ...timeline(), ...(t()!.steps?.length ? [{ key: "activity", activity: true as const }] : [])] : []));
  const rowCount = computed(() => list().length);
  effect(() => { rowCount(); if (untracked(atEnd)) setTimeout(() => page?.scrollToEnd({ animated: false }), 40); });
  const taskRow = (row: TaskRow): JSX.Element => {
    if ("head" in row) return (
      <View style={{ paddingBottom: 10 }}>
        <PageHeader testID="task-head">
          <Text testID="task-title" style={{ userSelect: "text", fontSize: 20, fontWeight: "600", color: colors.text }}>{t()!.title}</Text>
          <View style={{ flexDirection: "row", alignItems: "baseline", gap: 4 }}>
          <Text testID="task-state" style={{ flexShrink: 0, fontSize: 14, color: stateTint() }}>{stateLabel()}</Text>
          <Text style={{ flexShrink: 1, minWidth: 0, fontSize: 14, color: colors.muted }}>
            {"· " + [displayName(t()!.agent), t()!.host, t()!.activity?.model ?? t()!.model ?? t()!.cli,
              t()!.started ? L(`Started ${clock(t()!.started!)}`, `${clock(t()!.started!)} 开始`) : "",
              t()!.state === "active" ? L(`Running for ${since(t()!.started)}`, `已运行 ${since(t()!.started)}`) : t()!.finished ? L(`Took ${since(t()!.started, t()!.finished)}`, `用时 ${since(t()!.started, t()!.finished)}`) : "",
              Number(t()!.attempt ?? 1) > 1 ? L(`Attempt ${t()!.attempt}`, `第 ${t()!.attempt} 次`) : ""].filter(Boolean).join(" · ")}
          </Text>
          </View>
        </PageHeader>
        <If when={skillsOf(t()!).length ? skillsOf(t()!) : null}>
          {(used) => (
            <View testID="task-skills" style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6, marginTop: 10 }}>
              <Text style={{ fontSize: 13.5, color: colors.muted }}>{L("Skills used", "用到的 Skill")}</Text>
              <Each of={used()}>{(k) => <Button size="sm" label={`${k().id} v${k().version}`} onPress={() => props.onSkill(k().id)} />}</Each>
            </View>
          )}
        </If>
        <If when={t()!.state === "active" ? activityLine(t()!.activity) : null}>
          {(a) => (
            <Text testID="task-activity" style={{ marginTop: 10, fontSize: 13.5, lineHeight: 19, color: a().quiet ? colors.warn : colors.muted }}>{a().text}</Text>
          )}
        </If>
        <If when={t()!.state === "active" && t()!.activity?.plan?.length ? t()!.activity!.plan! : null}>
          {(plan) => <PlanList items={plan()} />}
        </If>
        <If when={decisions().length ? decisions() : null}>
          {(items) => <TaskDecisions items={items()} result={lastRun()} pending={(ref) => !settled().has(ref)} />}
        </If>
        <If when={outputs().length ? outputs() : null}>
          {(paths) => <TaskOutputs hub={props.hub} paths={paths()} />}
        </If>
        <If when={t()!.state === "nohost"}>
          <View testID="task-nohost" style={{ marginTop: 16, paddingHorizontal: 14, paddingVertical: 11, borderRadius: radius.inset, backgroundColor: tints.warn }}>
            <Text style={{ fontSize: 14, lineHeight: 21, color: colors.text }}>
              {L(`No ${needsLabel(t()!.needs)} is online, and other idle machines can’t take it. It starts automatically once one comes online; cancel it if you no longer need it.`, `现在没有在线的 ${needsLabel(t()!.needs)}，其他机器闲着也接不了它。有 ${needsLabel(t()!.needs)} 上线后会自动开始；用不上的话可以取消。`)}
            </Text>
          </View>
        </If>
      </View>
    );
    if ("activity" in row) return (
      <View style={{ marginTop: 28, gap: 8 }}>
        <SectionHead testID="task-activity-toggle" label={L("Activity", "运行记录")} count={t()!.steps?.length ?? 0} open={showActivity()} onPress={() => { const open = !showActivity(); showActivity.set(open); if (open) setTimeout(() => page?.scrollToEnd({ animated: !reduceMotion() }), 40); }} />
        <If when={showActivity()}>
          <View style={{ gap: 2, paddingLeft: 2 }}>
            <Each of={t()!.steps ?? []}>{(st) => (
              <View style={{ flexDirection: "row", gap: 10 }}>
                <Text style={{ flexShrink: 0, width: 92, fontSize: 12.5, lineHeight: 20, color: colors.faint, fontVariant: ["tabular-nums"] }}>{`${st().day ?? ""} ${st().time ?? ""}`.trim()}</Text>
                <Text style={{ flexShrink: 1, minWidth: 0, fontSize: 13, lineHeight: 20, color: colors.muted }}>{st().text}</Text>
              </View>
            )}</Each>
          </View>
        </If>
      </View>
    );
    if ("section" in row) return <View style={{ marginTop: 18 }}><SectionHead testID="task-talk-head" label={L("Conversation", "对话")} /></View>;
    if ("day" in row) return <Text style={{ alignSelf: "center", fontSize: 13, color: colors.faint, marginTop: 22, marginBottom: 8 }}>{dayLabel(row.day)}</Text>;
    const e = row.event;
    if (e.from === "owner") return <OwnerBubble hub={props.hub} event={e} />;
    return <Message hub={props.hub} event={e} answered={settled} target={() => null} among={conversation}
      onAnswer={(ref, choice) => void props.hub.send(`${ref} ${choice}`, ref, [], true).catch((err) => note.set(String((err as Error)?.message ?? err)))}
      onReply={() => hint.set(L("Write your instructions in the box below.", "在下面的输入框继续说。"))}
      onSay={(_, line) => { text.update((now) => under(now, line)); taskComposer?.focus(); }} />;
  };
  return (
    <View style={{ flex: 1 }}>
    <List
      testID="task-page"
      each={list()}
      keyExtractor={(row) => row.key}
      alignment="bottom"
      maintainVisibleContentPosition={{ autoscrollToBottomThreshold: AT_TASK_END }}
      estimatedItemSize={120}
      ref={(r) => { page = r; }}
      scrollEventThrottle={100}
      onScroll={(ev) => {
        const passed = ev.offset.y > TASK_HEAD;
        if (passed !== untracked(headPassed)) headPassed.set(passed);
        const end = ev.contentSize.height - ev.offset.y - ev.size.height <= AT_TASK_END;
        if (end !== untracked(atEnd)) atEnd.set(end);
      }}
      onTouchStartCapture={releaseKeyboard}
      keyboardShouldPersistTaps="handled"
      style={{ flex: 1 }}
      contentStyle={{ paddingTop: 24, paddingBottom: composerHeight() + 24 }}
      empty={() => (
        <View style={{ width: "100%", maxWidth: size.column, alignSelf: "center", paddingHorizontal: props.wide ? 32 : 16, paddingTop: 24 }}>
          <Text style={{ fontSize: 15, color: colors.muted }}>{missing() ? L(`Can’t find ${props.id}.`, `找不到 ${props.id}。`) : L("Loading…", "读取中…")}</Text>
        </View>
      )}
    >
      {(item) => (
        <View selectable style={{ width: "100%", maxWidth: size.column, alignSelf: "center", paddingHorizontal: props.wide ? 32 : 16, paddingTop: "event" in item()! ? 14 : 0 }}>
          <Each of={[item()!]} key={(r) => r.key}>{(r) => taskRow(r()!)}</Each>
        </View>
      )}
    </List>
    <If when={t()}>
      <View
        onLayout={({ bounds }) => composerHeight.set(bounds.size.height)}
        style={{ position: "absolute", bottom: 0, width: "100%", maxWidth: size.column, alignSelf: "center", gap: 6, paddingHorizontal: props.wide ? 32 : 10, paddingTop: 4, paddingBottom: 12, pointerEvents: "box-none" }}
      >
        <If when={note()}>
          <Text style={{ fontSize: 13, color: colors.danger }}>{note()}</Text>
        </If>
        <If when={hint() && !note()}>
          <Text style={{ fontSize: 13, color: colors.muted }}>{hint()}</Text>
        </If>
        <If when={files.note()}>
          <Text testID="task-attach-note" style={{ fontSize: 13, color: colors.danger }}>{files.note()}</Text>
        </If>
        <If when={files.list().length}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, paddingHorizontal: 4 }}>
            <Each of={files.list()} key={(a) => a.id}>
              {(a) => (
                <View testID="task-attachment" style={{ width: 56, height: 56 }}>
                  <If when={a().type === "text/markdown"} else={<Image src={a().preview} style={{ width: 56, height: 56, borderRadius: radius.inset, backgroundColor: colors.inset, objectFit: "cover" }} />}>
                    <PastedDoc name={a().name} size={56} />
                  </If>
                  <View
                    role="button"
                    accessibilityLabel={L(`Remove ${a().name}`, `移除 ${a().name}`)}
                    tooltip={touch ? undefined : <Tooltip label={L("Remove", "移除")} />}
                    onPress={() => files.unattach(a().id)}
                    hoverStyle={{ opacity: 0.85 }}
                    style={{ position: "absolute", top: -6, right: -6, width: 22, height: 22, borderRadius: 11, alignItems: "center", justifyContent: "center", backgroundColor: colors.text }}
                  >
                    <Icon name="close" size={10} tint={colors.background} />
                  </View>
                </View>
              )}
            </Each>
          </View>
        </If>
        <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 8, paddingLeft: 16, paddingRight: 8, paddingVertical: 8, ...composerGlass() }}>
          <Input
            autoComplete="off"
            testID="task-composer"
            ref={(r) => (taskComposer = r)}
            onSelectionChange={({ start, end }) => (taskCaret = { start, end })}
            multiline
            value={text()}
            onChange={({ value }) => text.set(value)}
            pasteBehavior="report"
            onPaste={(e) => files.paste(e, text(), taskCaret, (v, at) => {
              text.set(v);
              taskCaret = { start: at, end: at };
              taskComposer?.setSelection(at);
            })}
            submitBehavior={touch ? "newline" : "submit"}
            onSubmit={() => void say()}
            placeholder={L(`Continue in ${props.id}…`, `在 ${props.id} 里继续说…`)}
            class="placeholder:text-faint"
            style={{ flex: 1, minHeight: 36, maxHeight: 160, paddingVertical: 8, fontSize: 15, lineHeight: 21, color: colors.text, borderWidth: 0, backgroundColor: "transparent" }}
          />
          <IconButton variant="primary" icon="arrow-up" label={L("Send", "发送")} shortcut="Enter" testID="task-send" disabled={!text().trim() && !files.list().length} onPress={() => void say()} />
        </View>
      </View>
    </If>
    </View>
  );
}

/** Ask before ending a task: cancel it, or mark it done when the owner finished it himself. */
export async function confirmEndTask(id: string, done: boolean, running: boolean): Promise<boolean> {
  const r = done
    ? await showAlert({
      title: L(`Mark ${id} as done?`, `把 ${id} 标记为完成？`),
      description: running ? L("The running agent will be stopped and the task marked done.", "正在运行的 agent 会被停下，任务记为完成。") : L("The task will be marked done and won’t run again.", "任务记为完成，不再执行。"),
      actions: [
        { id: "keep", label: L("Back", "返回"), role: "cancel" },
        { id: "end", label: L("Mark as done", "标记完成") },
      ],
    })
    : await showAlert({
      title: L(`Cancel ${id}?`, `取消 ${id}？`),
      description: running ? L("The running agent will be stopped. Changes it already made stay in the repository.", "正在运行的 agent 会被停下，已经做了的改动保留在仓库里。") : L("This task won’t run again.", "这个任务不会再执行。"),
      actions: [
        { id: "keep", label: L("Keep", "不取消"), role: "cancel" },
        { id: "end", label: L("Cancel task", "取消任务"), role: "destructive" },
      ],
    });
  return r.action === "end";
}

/** A small section label on the task page: a quiet uppercase-weight title, an optional count or detail, and, when it
 * folds a section, a chevron that turns with it. The whole row is the hit target. */
function SectionHead(props: { label: string; detail?: string; count?: number; open?: boolean; onPress?: () => void; testID?: string }) {
  const foldable = () => props.onPress !== undefined;
  return (
    <View testID={props.testID} role={foldable() ? "button" : undefined} accessibilityState={foldable() ? { expanded: !!props.open } : undefined}
      onPress={props.onPress} hoverStyle={foldable() ? { opacity: 0.8 } : undefined}
      style={{ flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start", paddingVertical: 2, cursor: foldable() ? "pointer" : undefined }}>
      <Text style={{ fontSize: 12, fontWeight: "600", letterSpacing: 0.3, color: colors.muted }}>{props.label}</Text>
      <If when={props.count}><Text style={{ fontSize: 12, color: colors.faint, fontVariant: ["tabular-nums"] }}>{String(props.count)}</Text></If>
      <If when={props.detail}><Text style={{ fontSize: 12, color: colors.faint }}>{"· " + props.detail}</Text></If>
      <If when={foldable()}>
        <View style={{ transform: [{ rotate: props.open ? "0deg" : "-90deg" }] }}><Icon name="chevron-down" size={11} tint={colors.faint} /></View>
      </If>
    </View>
  );
}

/** A task's reports and files under a small head, hung off a thin rail on the left like a task's own outputs; a report
 * opens in the reader, a file opens itself. Three at most, the rest behind "Show all". */
/** The head's "Decisions & updates": each question the task asked, a time, and what the owner chose (or that it waits),
 *  then where the last run ended. A small mark tells answered, waiting and ignored apart by shape, not only by color. */
function TaskDecisions(props: { items: { ref: string; ts: string; question: string; answer: string | null; ignored: boolean }[]; result: { ts: string; status: string; summary: string } | null; pending: (ref: string) => boolean }) {
  const row = (mark: JSX.Element, time: string, title: string, detail: string, tint: string, testID: string) => (
    <View testID={testID} style={{ flexDirection: "row", alignItems: "flex-start", gap: 9 }}>
      <View style={{ width: 16, height: 20, alignItems: "center", justifyContent: "center" }}>{mark}</View>
      <View style={{ flexShrink: 1, minWidth: 0, flexGrow: 1, gap: 1 }}>
        <View style={{ flexDirection: "row", alignItems: "baseline", gap: 8 }}>
          <Text style={{ flexShrink: 1, minWidth: 0, flexGrow: 1, fontSize: 13.5, lineHeight: 20, color: colors.text }}>{title}</Text>
          <Text style={{ flexShrink: 0, fontSize: 12, color: colors.faint, fontVariant: ["tabular-nums"] }}>{time}</Text>
        </View>
        <Text style={{ fontSize: 13, lineHeight: 19, color: tint }}>{detail}</Text>
      </View>
    </View>
  );
  const ring = (c: string) => <View style={{ width: 13, height: 13, borderRadius: 7, borderWidth: 1.5, borderColor: c }} />;
  const check = (c: string) => <View style={{ width: 14, height: 14, borderRadius: 7, backgroundColor: c, alignItems: "center", justifyContent: "center" }}><Icon name="check" size={9} tint="#ffffff" weight={3} /></View>;
  const failed = () => props.result && /fail|error/i.test(props.result.status);
  return (
    <View testID="task-decisions" style={{ marginTop: 18, gap: 8 }}>
      <SectionHead label={L("Decisions & updates", "决定与更新")} count={props.items.length} />
      <View style={{ gap: 10 }}>
        <Each of={props.items}>
          {(d) => d().answer === null
            ? row(ring(colors.warn), clock(d().ts), d().question, props.pending(d().ref) ? L(`${d().ref} · Needs your decision`, `${d().ref} · 等你决定`) : d().ref, colors.warn, "task-decision")
            : row(d().ignored ? ring(colors.faint) : check(colors.up), clock(d().ts), d().question, `${d().ref} · ${d().answer}`, colors.muted, "task-decision")}
        </Each>
        <If when={props.result}>
          {(r) => row(failed() ? <Icon name="close" size={12} tint={colors.danger} weight={2.5} /> : check(colors.muted), clock(r().ts), L("Result", "结果"), firstLine(r().summary), failed() ? colors.danger : colors.muted, "task-result")}
        </If>
      </View>
    </View>
  );
}

function TaskOutputs(props: { hub: Hub; paths: string[] }) {
  const all = signal(false);
  const shown = () => (all() ? props.paths : props.paths.slice(0, 3));
  return (
    <View testID="task-outputs" style={{ marginTop: 18, gap: 8 }}>
      <SectionHead label={L("Outputs", "产物")} count={props.paths.length} />
      <View style={{ gap: 6, paddingLeft: 12, borderLeftWidth: 1.5, borderLeftColor: alpha(colors.text, 0.1), marginLeft: 4 }}>
        <Each of={shown()}>
          {(p) => {
            const src = mediaUrl(props.hub.cfg.url, props.hub.cfg.token, p());
            return isDoc(p()) ? <DocAttachment testID="task-output" src={src} name={attachmentName(p())} /> : <FileAttachment testID="task-output" src={src} name={attachmentName(p())} />;
          }}
        </Each>
        <If when={props.paths.length > 3 && !all()}>
          <View testID="task-outputs-more" role="button" onPress={() => all.set(true)} hoverStyle={{ opacity: 0.8 }} style={{ alignSelf: "flex-start", paddingVertical: 2, cursor: "pointer" }}>
            <Text style={{ fontSize: 12.5, color: colors.muted }}>{L(`Show all ${props.paths.length}`, `显示全部 ${props.paths.length} 个`)}</Text>
          </View>
        </If>
      </View>
    </View>
  );
}

/** The running agent's plan as a checklist: a filled check when done, a spinner on the step in progress, an empty ring
 * for what is still ahead. A count above it says how far along the run is. */
function PlanList(props: { items: { text: string; state: "done" | "active" | "todo" }[] }) {
  const done = () => props.items.filter((i) => i.state === "done").length;
  return (
    <View testID="task-plan" style={{ marginTop: 14, paddingHorizontal: 14, paddingVertical: 12, gap: 8, borderRadius: radius.inset, backgroundColor: colors.inset }}>
      <SectionHead label={L("Plan", "计划")} detail={L(`${done()} of ${props.items.length} done`, `已完成 ${done()}/${props.items.length}`)} />
      <Each of={props.items}>
        {(it) => (
          <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 9 }}>
            <View style={{ width: 16, height: 20, alignItems: "center", justifyContent: "center" }}>
              <If when={it().state === "active"} else={
                <If when={it().state === "done"} else={<View style={{ width: 13, height: 13, borderRadius: 7, borderWidth: 1.5, borderColor: colors.faint }} />}>
                  <View style={{ width: 14, height: 14, borderRadius: 7, backgroundColor: colors.up, alignItems: "center", justifyContent: "center" }}><Icon name="check" size={9} tint="#ffffff" weight={3} /></View>
                </If>
              }>
                <Spinner size={13} tint={colors.accent} />
              </If>
            </View>
            <Text style={{ flexShrink: 1, minWidth: 0, fontSize: 13.5, lineHeight: 20,
              color: it().state === "active" ? colors.text : colors.muted, fontWeight: it().state === "active" ? "500" : "400" }}>{it().text}</Text>
          </View>
        )}
      </Each>
    </View>
  );
}
