// One skill's page: P-Skill on a phone (with Method / Recent use / Versions tabs) and the last column of M-Skills in a window.
import { cleanup, computed, effect, signal, untracked, View } from "nsh";
import { Menu } from "nsh/base";
import type { Desk } from "../desk";
import { cliName } from "../hub";
import { L } from "../i18n";
import { tasksOf } from "../knowledge";
import { ago, failure, FieldHint, Problem } from "../parts";
import { type Skill, type SkillDetail, skillSummary } from "../skills";
import { Badge, BarButton, Button, Code, colors, dense, float, focusRing, Frame, Group, H, Icon, menuBox, menuEnter, MenuPanel, MenuRow, MenuSep, Note, Para, Row, Screen, Segmented, T, V } from "../ui";
import {
  ask, extraFront, forPage, kb, makeReader, noteWords, ORIGIN, outcome, outcomeCounts,
  projectName, simpleSteps, skillParts, used, VersionScores, versionsToCompare,
} from "./skills-common";
import { consumeEditRequest, EditSkill, hasEdit, NewSkillScreen } from "./skills-edit";
import { PhoneVersions } from "./skills-versions";

export function SkillPage(props: { desk: Desk; id: string }) {
  return <If when={props.id} else={<NewSkillScreen desk={props.desk} />}>{(id) => <OneSkill desk={props.desk} id={id()} />}</If>;
}

const SHOWN = 20_000;

function AttachedFiles(props: { desk: Desk; skill: SkillDetail; inline?: boolean }) {
  const open = signal<string[]>([]);
  const others = () => props.skill.files.filter((f) => f.path !== "SKILL.md");
  const toggle = (path: string) => open.update((s) => (s.includes(path) ? s.filter((x) => x !== path) : [...s, path]));
  const rows = () => (
    <Each of={others()} key={(f) => f.path}>
      {(f) => {
        const isOpen = () => open().includes(f().path);
        return (
          <View>
            <Row
              testID={`file-${f().path}`}
              icon={f().exec ? "terminal" : "document"}
              iconTint={colors.text}
              title={<T t="row" mono lines={1} style={{ fontSize: dense() ? 12.5 : 15 }}>{f().path}</T>}
              label={f().path}
              sub={f().exec ? L("A program Noob can run", "Noob 会运行的程序") : undefined}
              trail={dense() ? undefined : kb(f().size)}
              end={<Icon name={dense() ? (isOpen() ? "chevron-down" : "chevron") : (isOpen() ? "chevron-up" : "chevron-down")} size={dense() ? 14 : 16} weight={2.4} tint={colors.muted} />}
              onPress={() => toggle(f().path)}
            />
            <If when={isOpen()}>
              <View style={{ paddingHorizontal: dense() ? 14 : 16, paddingBottom: 14 }}>
                <If when={f().text !== undefined} else={<T t="subh" c={colors.muted}>{L("Not a text file: its content cannot be shown here.", "不是文本文件，这里看不到内容。")}</T>}>
                  <If when={/\.md$/i.test(f().path)} else={<Code>{f().text!.slice(0, SHOWN).trimEnd()}</Code>}>
                    <View style={{ paddingHorizontal: 14, paddingVertical: 10, borderRadius: dense() ? 10 : 16, borderCurve: "continuous", backgroundColor: colors.codeFill }}>
                      {props.desk.rich(forPage(f().text!.slice(0, SHOWN)), true)}
                    </View>
                  </If>
                  <If when={f().text!.length > SHOWN}><FieldHint text={L("Only the beginning is shown.", "只显示了开头部分。")} /></If>
                </If>
              </View>
            </If>
          </View>
        );
      }}
    </Each>
  );
  return (
    <If when={others().length}>
      <If when={props.inline} else={<Group>{rows()}</Group>}>{rows()}</If>
    </If>
  );
}

function SkillMethod(props: { desk: Desk; skill: SkillDetail }) {
  const md = computed(() => skillParts(props.skill.files.find((f) => f.path === "SKILL.md")?.text ?? ""));
  const steps = computed(() => simpleSteps(md().body));
  const extra = computed(() => extraFront(md().front));
  return (
    <V testID="skill-content" gap={16}>
      <Group title={dense() ? L("Method", "做法") : undefined}>
        <If when={md().body.trim()} else={<Para><T c={colors.muted}>{L("Nothing is written in it.", "里面还没有内容。")}</T></Para>}>
          <If when={steps()} else={<Para>{props.desk.rich(forPage(md().body), true)}</Para>}>
            {(list) => (
              <Each of={list()}>
                {(line, i) => <Row lead={<T t="head" c={colors.muted} num>{String(i() + 1)}</T>} title={line()} lines={0} />}
              </Each>
            )}
          </If>
        </If>
        <If when={dense()}><AttachedFiles desk={props.desk} skill={props.skill} inline /></If>
      </Group>
      <If when={!dense()}><AttachedFiles desk={props.desk} skill={props.skill} /></If>
      <If when={extra()}>
        <Group title={L("Settings for the runner", "给运行器的设置")}>
          <View style={{ padding: dense() ? 12 : 14 }}><Code>{extra()}</Code></View>
        </Group>
      </If>
    </V>
  );
}

function SkillUses(props: { desk: Desk; skill: SkillDetail }) {
  const d = props.desk, tasks = tasksOf(d.hub);
  effect(() => tasks.want(props.skill.recent.map((u) => u.task)));
  const taskTitle = (id: string) => tasks.find(id)?.title ?? id;
  const leadOf = (o: string) => o === "failed"
    ? <Icon name="warning" size={dense() ? 18 : 22} weight={2} tint={colors.warn} />
    : <Icon name={o === "done" ? "check" : "clock"} size={dense() ? 17 : 21} weight={2.2} tint={colors.muted} />;
  const subOf = (u: SkillDetail["recent"][number]) => [
    !dense() || u.outcome !== "done" ? outcome(u.outcome) : "",
    u.version !== props.skill.version ? `v${u.version}` : "",
    u.host,
    u.cli && cliName(u.cli),
  ].filter(Boolean).join(" · ");
  return (
    <Group testID="skill-uses" title={dense() ? L("Recent use", "最近使用") : undefined}>
      <If when={props.skill.recent.length} else={
        <Para>
          <T t="row" c={colors.muted}>{props.skill.status === "archived"
            ? L("Not used while archived.", "归档后不再使用。")
            : L("No recent task used it. Noob opens it by itself when the description fits the work.", "最近没有任务用过它。遇到符合描述的工作时，Noob 会自己打开它。")}</T>
        </Para>
      }>
        <Each of={props.skill.recent} key={(u) => `${u.task}@${u.version}`}>
          {(u) => (
            <Row
              testID={`use-${u().task}`}
              lead={leadOf(u().outcome)}
              title={taskTitle(u().task)}
              sub={subOf(u())}
              trail={ago(u().ts)}
              minHeight={dense() ? 54 : 64}
              go
              onPress={() => d.open({ name: "task", id: u().task })}
            />
          )}
        </Each>
      </If>
    </Group>
  );
}

/** What it is for, large; what it says after its first sentence stands smaller below. */
function Summary(props: { skill: Skill }) {
  const parts = () => { const all = skillSummary(props.skill), at = all.indexOf("。") + 1; return at && at < all.length ? [all.slice(0, at), all.slice(at)] : [all, ""]; };
  return <V gap={6}><T t="title" header select>{parts()[0]}</T><If when={parts()[1]}><T c={colors.muted} select>{parts()[1]}</T></If></V>;
}

function OneSkill(props: { desk: Desk; id: string }) {
  const d = props.desk, frame = Frame(), id = untracked(() => props.id);
  d.skills.open();
  const detail = signal<SkillDetail | null>(d.skills.seen(id) ?? null);
  /** What the list says of it already: the page has its head while the rest is read. */
  const listed = () => d.skills.list()?.find((x) => x.id === id);
  /** What is shown was read just now. An older copy is there to read, not to change: another version may be in use. */
  const sure = signal(false);
  const problem = signal(""), error = signal(""), busy = signal(""), editing = signal(hasEdit(id));
  const notice = signal<{ text: string; undo?: () => void } | null>(null);
  let noticeTimer: ReturnType<typeof setTimeout> | undefined;
  const say = (text: string, undo?: () => void) => {
    clearTimeout(noticeTimer);
    notice.set({ text, undo });
    noticeTimer = setTimeout(() => notice.set(null), 4000);
  };
  cleanup(() => clearTimeout(noticeTimer));
  const tab = signal<"content" | "uses" | "versions">("content");
  const read = makeReader(d, id);
  let turn = 0;

  const load = async () => {
    const mine = ++turn;
    const r = await d.skills.detail(id);
    if (mine !== turn) return;
    if (!r.ok) return void problem.set(r.status === 404 && d.skills.list() ? L("This skill is not there any more.", "这个 Skill 已经不在了。") : failure(r));
    const got = r.data as SkillDetail;
    d.skills.remember(got);
    problem.set("");
    detail.set(got);
    sure.set(true);
  };
  // Every fresh list (after an action here, or a pushed revision) means this skill may have moved too.
  effect(() => { if (d.skills.list() || d.skills.error()) untracked(() => { if (listed() && listed()!.version !== detail()?.version) sure.set(false); void load(); }); });
  // When returning from Versions via "Edit it", open the editor once detail is ready.
  effect(() => { if (frame.top() && detail() && sure() && consumeEditRequest(id)) editing.set(true); });

  const act = async (name: string, body: Record<string, unknown> = {}, toast?: string, undo?: () => void) => {
    if (busy()) return;
    busy.set(name); error.set("");
    const r = await d.skills.act(name, { id, ...body });
    busy.set("");
    if (!r.ok) return void error.set(failure(r));
    if (toast) say(toast, undo);
  };
  const lost = () => (detail()?.pending ? L(" The change that waits for you is closed with it.", "等你确认的那条改动也会作废。") : "");
  const toggleLock = () => {
    const was = detail()!.locked, next = !was;
    return act("lock", { locked: next }, next ? L("Locked", "已锁定") : L("Unlocked", "已解锁"), () => void act("lock", { locked: was }));
  };
  const archive = async () => {
    const s = detail()!;
    if (await ask(L(`Archive ${s.name}?`, `归档 ${s.name}？`), L("Noob stops using it. Its content and history stay, and you can restore it.", "Noob 不再使用它，内容和历史都保留，以后可以恢复。") + lost(), L("Archive", "归档")))
      await act("archive", {}, L(`Archived ${s.name}`, `已归档 ${s.name}`), () => void act("restore"));
  };
  const restore = async () => {
    const s = detail()!;
    if (await ask(L(`Restore ${s.name}?`, `恢复 ${s.name}？`), L(`Noob uses it again, as it was in v${s.version}.`, `Noob 重新使用它，内容是 v${s.version}。`) + lost(), L("Restore", "恢复")))
      await act("restore", {}, L(`Restored ${s.name}`, `已恢复 ${s.name}`));
  };
  const back = async (v: number) => {
    const s = detail()!, was = s.version;
    if (await ask(L(`Go back to v${v}?`, `回到 v${v}？`), L(`From now on Noob works by v${v} again. v${s.version} stays in the history.`, `Noob 以后按 v${v} 来做，v${s.version} 会留在历史里。`), L("Go back", "回到这一版")))
      await act("rollback", { version: v }, L(`Now using v${v}`, `已回到 v${v}`), () => void act("rollback", { version: was }));
  };

  const s = () => detail();
  const factsDesktop = () => {
    const x = s() ?? listed();
    if (!x) return undefined;
    const cur = s()?.versions.find((v) => v.version === x.version);
    return [x.version ? `v${x.version}` : "", ORIGIN()[x.origin], x.scope ? projectName(d, x.scope) : "", ago(cur?.ts ?? x.updated)].filter(Boolean).join(" · ");
  };
  const factsPhone = () => {
    const x = s() ?? listed();
    if (!x) return "";
    return [x.version ? `v${x.version}` : "", ORIGIN()[x.origin], x.scope ? projectName(d, x.scope) : "", x.version ? used(x) : ""].filter(Boolean).join(" · ");
  };
  const pendingVer = () => s()?.versions.find((v) => v.version === s()?.pending);
  const pendingBannerSub = () => {
    const p = pendingVer();
    if (!p) return L("See what changed", "看看改了什么");
    if (!p.hash) return L("Removal proposed", "提议移除");
    if (p.headline) return L(`Change: ${p.headline}`, `改动：${p.headline}`);
    return noteWords(p.note) || L("See what changed", "看看改了什么");
  };
  const showPendingBanner = () => !!s()?.pending && !editing() && (!d.wide() || !!frame.back());

  const phoneActions = () => (
    <If when={s() && s()!.version && s()!.status !== "archived" && !editing()}>
      <Menu align="end" offset={6} margin={8} popupStyle={menuBox()} popupStartingStyle={menuEnter()}
        trigger={
          <View role="button" testID="skill-menu" accessibilityLabel={L("More", "更多")} activeStyle={{ opacity: 0.78 }} focusStyle={focusRing()}
            style={{ width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center", ...float() }}>
            <Icon name="more" size={21} weight={2} tint={colors.text} />
          </View>
        }>
        <MenuPanel style={{ minWidth: 240 }}>
          <MenuRow testID="skill-edit-open" disabled={!sure()} label={L("Edit", "编辑")} onSelect={() => editing.set(true)} />
          <MenuRow testID="skill-lock" disabled={!sure()} label={s()!.locked ? L("Unlock", "解锁") : L("Lock", "锁定")}
            detail={s()!.locked ? undefined : L("Learned changes always wait for you", "学来的改动都先等你确认")}
            onSelect={() => void toggleLock()} />
          <MenuSep />
          <MenuRow testID="skill-archive" disabled={!sure()} label={L("Archive", "归档")} onSelect={() => void archive()} />
        </MenuPanel>
      </Menu>
    </If>
  );

  const desktopActions = () => (
    <If when={s() && !editing()}>
      <H gap={8}>
        <If when={s()!.version && s()!.status !== "archived"}>
          <Button testID="skill-lock" size="sm" disabled={!sure()} loading={busy() === "lock"} label={s()!.locked ? L("Unlock", "解锁") : L("Lock", "锁定")} onPress={() => void toggleLock()} />
          <Button testID="skill-edit-open" size="sm" icon="pencil" disabled={!sure()} label={L("Edit", "编辑")} onPress={() => editing.set(true)} />
        </If>
        <BarButton testID="skill-ask" primary icon="compose" text={L("Hand over a job", "交代一件事")} label={L("Hand over a job", "交代一件事")} onPress={() => d.ask(s()!.scope ? { project: s()!.scope } : undefined)} />
      </H>
    </If>
  );

  const currentUnusedNote = () => {
    const x = s();
    if (!x || x.status !== "active" || !x.version) return false;
    const cur = x.versions.find((v) => v.version === x.version);
    const cmp = versionsToCompare(x);
    return !!cur && outcomeCounts(cur.outcomes).total === 0 && !!cmp?.currentUnused;
  };

  return (
    <Screen
      testID="skill-page"
      head={d.wide() ? "small" : "large"}
      title={(s() ?? listed())?.name ?? id}
      sub={d.wide() ? factsDesktop() : s() || listed() ? skillSummary((s() ?? listed())!) : undefined}
      gap={d.wide() ? 24 : 16}
      actions={d.wide() ? desktopActions() : phoneActions()}
    >
      <Problem testID="skill-problem" text={problem()} again={() => void load()} />
      <If when={s()} else={
        <>
          <If when={listed()}>{(x) => <If when={d.wide()} else={<T t="foot" c={colors.muted} style={{ paddingHorizontal: 4 }}>{factsPhone()}</T>}><Summary skill={x()} /></If>}</If>
          <If when={!problem()}><T c={colors.muted}>{L("Loading…", "读取中…")}</T></If>
        </>
      }>
        {(x) => (
          <>
            {/* Desktop editorial headline & status notes */}
            <If when={d.wide()}>
              <V gap={6}>
                <Summary skill={x()} />
                <If when={x().locked}>
                  <H gap={6}>
                    <Icon name="lock" size={14} tint={colors.muted} />
                    <T t="subh" c={colors.muted}>{L("Locked: what Noob learns never changes it without you.", "已锁定：学来的改动不会自动生效，都先等你确认。")}</T>
                  </H>
                </If>
                <If when={x().status === "archived"}>
                  <H gap={8}>
                    <Badge label={L("Archived", "已归档")} />
                    <T t="subh" c={colors.muted}>{L("Noob no longer uses it. Its content and history stay.", "Noob 不再使用它，内容和历史都保留。")}</T>
                  </H>
                </If>
                <If when={!x().version}>
                  <H gap={8}><Badge label={L("Not published", "未发布")} /></H>
                </If>
              </V>
            </If>

            {/* Phone archived & locked & fresh-version banners */}
            <If when={!d.wide()}>
              <If when={x().status === "archived"}>
                <Group>
                  <Row icon="archive" title={L("Archived", "已归档")} w={600} sub={L("Its content and history stay", "内容和历史都还在")} minHeight={64}
                    end={x().version ? <Button testID="skill-restore" size="sm" disabled={!sure()} loading={busy() === "restore"} label={L("Restore", "恢复")} onPress={() => void restore()} /> : undefined} />
                </Group>
              </If>
              <If when={x().locked}>
                <H gap={6} style={{ paddingHorizontal: 4 }}>
                  <Icon name="lock" size={14} tint={colors.muted} />
                  <T t="subh" c={colors.muted}>{L("Locked: what Noob learns never changes it without you.", "已锁定：学来的改动不会自动生效，都先等你确认。")}</T>
                </H>
              </If>
              <If when={currentUnusedNote()}>
                <Group>
                  <Row icon="pencil" title={L(`v${x().version} in use`, `v${x().version} 在用`)} w={600} sub={L("No task has used this version yet", "还没有任务用过这一版")} minHeight={64} />
                </Group>
              </If>
            </If>

            <Problem testID="skill-error" text={error()} />

            {/* Waiting change banner (always on phone, and in a window when opened outside the Skills list) */}
            <If when={showPendingBanner()}>
              <Group you testID={`change-${x().id}`}>
                <Row you testID="see-change" icon="skill" title={L(`v${x().pending} waits for you`, `v${x().pending} 等你确认`)} w={600} sub={pendingBannerSub()} minHeight={64} go
                  onPress={() => d.open({ name: "change", id: x().id, version: x().pending })} />
              </Group>
            </If>

            {/* Side-by-side version outcome comparison */}
            <VersionScores skill={x()} onCompare={d.wide() ? () => d.open({ name: "skill-versions", id: x().id }) : undefined} />

            {/* Phone: quiet facts + 3-tab segmented view + sheet editor */}
            <If when={!d.wide()}>
              <If when={factsPhone()}><T testID="skill-facts" t="foot" c={colors.muted} style={{ paddingHorizontal: 4 }}>{factsPhone()}</T></If>
              <Segmented label={L("Content", "内容")} value={tab()} onChange={(t) => tab.set(t)} fill
                options={[{ value: "content", label: L("Method", "做法") }, { value: "uses", label: L("Recent use", "最近使用") }, { value: "versions", label: L("Versions", "版本") }]} />
              <If when={tab() === "content"}><SkillMethod desk={d} skill={x()} /></If>
              <If when={tab() === "uses"}><SkillUses desk={d} skill={x()} /></If>
              <If when={tab() === "versions"}><PhoneVersions desk={d} skill={x()} read={read} back={(v) => void back(v)} busy={!!busy() || !sure()} /></If>
              <If when={editing()}><EditSkill desk={d} skill={x()} done={(saved) => { editing.set(false); if (saved) say(L("Saved, next run uses the new version", "已保存，下一次就按新的做")); }} /></If>
            </If>

            {/* Desktop: inline editor or Method + Recent use + Versions/Archive footer buttons */}
            <If when={d.wide()}>
              <If when={editing()} else={<SkillMethod desk={d} skill={x()} />}>
                <EditSkill desk={d} skill={x()} done={(saved) => { editing.set(false); if (saved) say(L("Saved, next run uses the new version", "已保存，下一次就按新的做")); }} />
              </If>
              <SkillUses desk={d} skill={x()} />
              <If when={!editing()}>
                <H gap={8} style={{ flexWrap: "wrap" }}>
                  <If when={x().versions.length}>
                    <Button testID="skill-versions-open" size="sm" label={L("All versions", "全部版本")} onPress={() => d.open({ name: "skill-versions", id: x().id })} />
                  </If>
                  <If when={x().version}>
                    <Button testID={x().status === "archived" ? "skill-restore" : "skill-archive"} size="sm" icon="archive" disabled={!sure()} loading={busy() === "archive" || busy() === "restore"}
                      label={x().status === "archived" ? L("Restore", "恢复使用") : L("Archive", "归档")} onPress={() => void (x().status === "archived" ? restore() : archive())} />
                  </If>
                </H>
              </If>
            </If>
            <If when={frame.top() ? notice() : null}>
              {(n) => <Note testID="skill-note-toast" text={n().text} action={n().undo ? { label: L("Undo", "撤回"), onPress: () => { const u = n().undo!; notice.set(null); u(); } } : undefined} />}
            </If>
          </>
        )}
      </If>
    </Screen>
  );
}
