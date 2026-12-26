// Skills: the library list (P-Skills on a phone, middle column of M-Skills in a window, switching to the version rail on M-SkillVersions).
import { cleanup, effect, signal, untracked, View } from "nsh";
import { Menu } from "nsh/base";
import type { Desk, Route } from "../desk";
import { L } from "../i18n";
import { ago, failure, Problem } from "../parts";
import { type Skill, type SkillLog, skillSummary } from "../skills";
import { Badge, BarButton, Button, colors, focusRing, Group, H, hovered, Icon, ListColumn, ListGroup, ListRow, menuBox, menuEnter, MenuPanel, MenuRow, Nothing, Row, Screen, SearchField, Segmented, T, V } from "../ui";
import {
  ACTION, isFreshOwner, noteWords, pendingCardBody, pendingListTitle, pendingSub, pendingTitle,
  projectName, sortSkills, times, who,
} from "./skills-common";
import { createdIds, NewSkillPanel, openNewSkill } from "./skills-edit";
import { SkillVersionsRail } from "./skills-versions";

export { editSkill, riskWords, skillParts } from "./skills-common";
export { SkillPage } from "./skills-detail";
export { SkillVersionsPage } from "./skills-versions";

const SHORT_LOG = 5;

function useSkillsModel(d: Desk) {
  d.skills.open();
  const q = signal("");
  const showUnused = signal(false), showArchived = signal(false), showLog = signal(false), allLog = signal(false);
  const wanted = signal<"review" | "auto" | null>(null), modeError = signal("");
  const log = signal<SkillLog[]>([]);

  // Fetch brief metadata (headline, note, ts) once per waiting change so the list can show what waits.
  effect(() => {
    const wait = (d.skills.list() ?? []).filter((s) => s.pending).slice(0, 8);
    for (const s of wait) d.skills.peek(s.id, s.pending!);
  });

  // Recent library changes (above all what went live by itself in auto mode); quietly absent on an older server.
  let logTurn = 0;
  const loadLog = async () => {
    const mine = ++logTurn, r = await d.skills.log();
    if (mine === logTurn && r.ok && Array.isArray(r.data.log)) log.set((r.data.log as SkillLog[]).filter((l) => l.action !== "seeded"));
  };
  effect(() => { if (d.skills.list()) untracked(() => void loadLog()); });
  cleanup(() => { logTurn++; });

  const all = () => d.skills.list() ?? [];
  const waiting = () => all().filter((s) => s.pending);
  const hit = (s: Skill) => {
    const needle = q().trim().toLowerCase();
    return !needle || `${s.name} ${s.description} ${skillSummary(s)} ${s.scope && projectName(d, s.scope)}`.toLowerCase().includes(needle);
  };
  const activeAll = () => all().filter((s) => s.status === "active");
  const totalUses = () => activeAll().reduce((sum, s) => sum + s.uses, 0);
  const anyUsed = () => activeAll().some((s) => s.uses > 0);
  const shownLive = () => sortSkills(activeAll().filter((s) => (!anyUsed() || s.uses > 0 || isFreshOwner(s, createdIds())) && hit(s)));
  const unusedLive = () => (anyUsed() ? sortSkills(activeAll().filter((s) => s.uses === 0 && !isFreshOwner(s, createdIds()) && hit(s))) : []);
  const archived = () => sortSkills(all().filter((s) => s.status === "archived" && hit(s)));
  const scopes = () => {
    const order = d.projects.list().map((c) => c.slug);
    const at = (x: string) => (x ? (order.indexOf(x) + 1 || order.length + 1) : 0);
    return [...new Set(shownLive().map((s) => s.scope))].sort((a, b) => at(a) - at(b));
  };
  const problem = () => { const e = d.skills.error(); return e ? failure({ status: e === "old" ? 404 : e === "offline" ? 0 : Number(e) }) : ""; };
  const mode = () => wanted() ?? d.skills.mode();
  const setMode = async (m: "review" | "auto") => {
    wanted.set(m); modeError.set("");
    const r = await d.skills.act("mode", { mode: m });
    if (!r.ok) modeError.set(failure(r));
    wanted.set(null);
  };
  const modeMeaning = () => mode() === "auto"
    ? L("Changes that touch nothing about approvals, permissions, programs or rules go live at once and are recorded. When results clearly get worse, Noob goes back to the version before by itself. Everything else still waits for you.", "不涉及审批、权限、程序和规矩的改动会马上生效，并留下记录；结果明显变差时，Noob 会自己退回上一版。其余的改动仍然等你确认。")
    : L("Every change waits here until you have looked at it. Only a learned one whose results clearly get worse is taken back without asking.", "每一条改动都在这里等你看过再生效。只有学来的改动让结果明显变差时，才会不问你就退回上一版。");

  const big = () => {
    if (!d.skills.list() && !problem()) return "Skills";
    const n = waiting().length;
    if (n) return L(`${n} ${n === 1 ? "change waits" : "changes wait"}`, `${n} 条改动等你`);
    return activeAll().length ? L("No changes waiting", "没有改动等你") : "Skills";
  };
  const subPhone = () => {
    if (!d.skills.list() && !problem()) return L("Loading…", "读取中…");
    const n = activeAll().length, u = totalUses();
    if (!n) return "";
    return u ? L(`${n} in use · ${u} ${u === 1 ? "use" : "uses"}`, `${n} 个 Skill 在用，一共用过 ${u} 次`) : L(`${n} in use`, `${n} 个 Skill 在用`);
  };
  const subDesktop = () => {
    if (!d.skills.list() && !problem()) return L("Loading…", "读取中…");
    const n = activeAll().length;
    return n ? L(`${n} in use`, `${n} 个在用`) : "";
  };
  const briefOf = (s: Skill) => { const b = d.skills.pendingBriefs()[s.id]; return b && b.version === s.pending ? b : undefined; };
  const did = (l: SkillLog) => ACTION()[l.action] ?? l.action;

  return {
    q, showUnused, showArchived, showLog, allLog, log, all, waiting, shownLive, unusedLive, archived, scopes,
    problem, mode, setMode, modeError, modeMeaning, big, subPhone, subDesktop, briefOf, did,
  };
}

// ---------------------------------------------------------------- phone: P-Skills
function TimesEnd(props: { skill: Skill }) {
  const s = () => props.skill;
  return (
    <If when={s().uses > 0} else={
      <If when={createdIds().has(s().id)} else={<T t="foot" c={colors.muted}>{L("unused", "没用过")}</T>}>
        <Badge label={L("New", "新")} size="sm" />
      </If>
    }>
      <H gap={2} style={{ alignItems: "baseline", flexShrink: 0 }}>
        <T w={600} num style={{ fontSize: 22, lineHeight: 28, letterSpacing: -0.4 }}>{String(s().uses)}</T>
        <T t="foot" c={colors.muted}>{L(s().uses === 1 ? "use" : "uses", "次")}</T>
      </H>
    </If>
  );
}

export function SkillsPage(props: { desk: Desk }) {
  const d = props.desk, m = useSkillsModel(d);
  const phoneSub = (s: Skill) => {
    const base = skillSummary(s) || L("Never published", "没有发布过");
    const tag = s.locked ? L("locked", "已锁定") : !s.uses && createdIds().has(s.id) ? L("written by you", "你写的") : "";
    return tag ? `${base.replace(/[。.]+$/, "")}${L(", ", "，")}${tag}` : base;
  };
  const phoneRow = (s: () => Skill, dim = false) => (
    <Row
      testID={`skill-${s().id}`}
      title={s().locked || s().origin === "learned"
        ? <H gap={6}><T t="row" c={dim ? colors.muted : undefined} lines={1} style={{ flexShrink: 1 }}>{s().name}</T><If when={s().locked}><Icon name="lock" size={14} tint={colors.muted} /></If><If when={!s().locked && s().origin === "learned"}><Badge label={L("Learned", "学来的")} size="sm" /></If></H>
        : s().name}
      label={[s().name, s().locked ? L("locked", "已锁定") : "", s().origin === "learned" ? L("learned", "学来的") : "", times(s().uses)].filter(Boolean).join(L(", ", "，"))}
      c={dim ? colors.muted : undefined}
      sub={phoneSub(s())}
      end={dim ? undefined : <TimesEnd skill={s()} />}
      trail={dim ? times(s().uses) : undefined}
      minHeight={60}
      onPress={() => d.pick({ name: "skill", id: s().id })}
    />
  );

  return (
    <Screen
      testID="skills-page"
      head="huge"
      title="Skills"
      heading={m.big()}
      sub={m.subPhone()}
      gap={18}
      actions={<If when={d.skills.error() !== "old"}><BarButton testID="new-skill" icon="plus" label={L("New skill", "新建 Skill")} onPress={openNewSkill} /></If>}
    >
      <Problem testID="skills-problem" text={m.problem()} again={() => void d.skills.load()} />
      <If when={d.skills.list()}>
        {/* Waiting changes first */}
        <If when={m.waiting().length}>
          <Group you testID="changes">
            <If when={m.waiting()[0]}>
              {(w) => {
                const brief = () => m.briefOf(w());
                const ts = () => brief()?.ts ?? w().updated;
                return (
                  <View style={{ padding: 16, gap: 12 }}>
                    <V gap={5}>
                      <T t="title2" c={colors.onYou}>{pendingTitle(w(), brief())}</T>
                      <T t="subh" c={colors.onYou} lines={3}>{pendingCardBody(w(), brief())}</T>
                    </V>
                    <H gap={12}>
                      <Button testID={`change-${w().id}`} size="lg" variant="onYou" grow label={L("See the change", "看改动")}
                        onPress={() => d.pick({ name: "change", id: w().id, version: w().pending })} />
                      <If when={ts()}><T t="subh" c={colors.onYou} style={{ paddingHorizontal: 6 }}>{ago(ts())}</T></If>
                    </H>
                  </View>
                );
              }}
            </If>
            <Each of={m.waiting().slice(1)} key={(w) => `${w.id}@${w.pending}`}>
              {(w) => {
                const brief = () => m.briefOf(w());
                return (
                  <Row you testID={`change-${w().id}`} icon="skill" title={pendingListTitle(w(), brief())} w={600} sub={pendingSub(w(), brief())}
                    trail={ago(brief()?.ts ?? w().updated)} minHeight={64} go
                    onPress={() => d.pick({ name: "change", id: w().id, version: w().pending })} />
                );
              }}
            </Each>
          </Group>
        </If>

        {/* Search */}
        <If when={m.all().length}>
          <SearchField testID="skill-search" value={m.q()} onChange={(x) => m.q.set(x)} onSubmit={() => {}} onClear={() => m.q.set("")}
            placeholder={L("Search names or descriptions", "搜索名称或描述")} clearLabel={L("Clear search", "清除搜索")} />
        </If>

        {/* Active skills by scope, ordered by use */}
        <Each of={m.scopes()}>
          {(scope) => (
            <Group testID={`group-${scope() || "shared"}`} title={scope() ? projectName(d, scope()) : L("For every project", "所有项目通用")}>
              <Each of={m.shownLive().filter((s) => s.scope === scope())} key={(s) => s.id}>{(s) => phoneRow(s)}</Each>
            </Group>
          )}
        </Each>

        <If when={!m.shownLive().length && !m.unusedLive().length && !m.archived().length}>
          <Nothing icon="skill" title={m.q().trim() ? L("Nothing matches", "没有匹配的 Skill") : L("No skills yet", "还没有 Skill")}
            text={m.q().trim() ? undefined : L("Noob proposes them from its work, and you can write one yourself.", "Noob 会从工作中总结并提议，你也可以自己写一个。")} />
        </If>

        {/* Learning mode, folded unused, folded archived, folded recent changes */}
        <Group testID="learning">
          <Menu align="end" offset={6} margin={8} popupStyle={menuBox()} popupStartingStyle={menuEnter()}
            trigger={
              <View>
                <Row
                  testID="learning-mode"
                  title={L("When it learns a better way", "学到更好的做法时")}
                  label={`${L("When it learns a better way", "学到更好的做法时")}${L(": ", "：")}${m.mode() === "auto" ? L("Low risk goes live", "低风险自动生效") : L("Ask me first", "先问我")}`}
                  end={
                    <H gap={5}>
                      <T t="subh" w={600}>{m.mode() === "auto" ? L("Low risk goes live", "低风险自动生效") : L("Ask me first", "先问我")}</T>
                      <Icon name="updown" size={15} weight={2.4} tint={colors.muted} />
                    </H>
                  }
                  onPress={() => {}}
                />
              </View>
            }>
            <MenuPanel style={{ minWidth: 260, maxWidth: 340 }}>
              <MenuRow testID="mode-review" label={L("Ask me first", "先问我")} detail={L("Every change waits until you have looked at it", "每一条改动都等你看过再生效")} checked={m.mode() === "review"} onSelect={() => void m.setMode("review")} />
              <MenuRow testID="mode-auto" label={L("Low risk goes live", "低风险自动生效")} detail={L("Changes that touch nothing about approvals, permissions, programs or rules go live at once and are recorded", "不涉及审批、权限、程序和规矩的改动马上生效，并留下记录")} checked={m.mode() === "auto"} onSelect={() => void m.setMode("auto")} />
            </MenuPanel>
          </Menu>
          <If when={m.unusedLive().length}>
            <Row testID="unused" title={L("Not used yet", "还没用过")} trail={String(m.unusedLive().length)}
              end={<Icon name={m.showUnused() || !!m.q().trim() ? "chevron-up" : "chevron-down"} size={16} weight={2.4} tint={colors.muted} />}
              onPress={() => m.showUnused.set(!m.showUnused())} />
            <If when={m.showUnused() || !!m.q().trim()}>
              <Each of={m.unusedLive()} key={(s) => s.id}>{(s) => phoneRow(s, true)}</Each>
            </If>
          </If>
          <If when={m.archived().length}>
            <Row testID="archived" title={L("Archived", "已归档")} trail={String(m.archived().length)}
              end={<Icon name={m.showArchived() || !!m.q().trim() ? "chevron-up" : "chevron-down"} size={16} weight={2.4} tint={colors.muted} />}
              onPress={() => m.showArchived.set(!m.showArchived())} />
            <If when={m.showArchived() || !!m.q().trim()}>
              <Each of={m.archived()} key={(s) => s.id}>{(s) => phoneRow(s, true)}</Each>
            </If>
          </If>
          <If when={m.log().length}>
            <Row testID="recent-changes" title={L("Recent changes", "最近的变更")} trail={String(m.log().length)}
              end={<Icon name={m.showLog() ? "chevron-up" : "chevron-down"} size={16} weight={2.4} tint={colors.muted} />}
              onPress={() => m.showLog.set(!m.showLog())} />
            <If when={m.showLog()}>
              <Each of={m.allLog() ? m.log() : m.log().slice(0, SHORT_LOG)}>
                {(l) => (
                  <Row
                    title={l().skill || m.did(l())}
                    label={`${l().skill} · ${m.did(l())}`}
                    sub={[l().skill ? m.did(l()) : "", l().version ? `v${l().version}` : "", who(l().by), noteWords(l().note)].filter(Boolean).join(" · ")}
                    trail={ago(l().ts)}
                    go={!!l().skill}
                    onPress={l().skill ? () => d.pick({ name: "skill", id: l().skill! }) : undefined}
                  />
                )}
              </Each>
              <If when={m.log().length > SHORT_LOG}>
                <Row testID="recent-all" title={m.allLog() ? L("Hide", "收起") : L(`Show all ${m.log().length}`, `全部 ${m.log().length} 条`)} c={colors.muted} onPress={() => m.allLog.set(!m.allLog())} />
              </If>
            </If>
          </If>
        </Group>
        <Problem text={m.modeError()} />
      </If>
      <NewSkillPanel desk={d} />
    </Screen>
  );
}

// ---------------------------------------------------------------- window: middle column of M-Skills
function FoldHeader(props: { testID: string; title: string; count: number; open: boolean; onToggle: () => void }) {
  return (
    <View
      role="button"
      testID={props.testID}
      accessibilityLabel={`${props.title} ${props.count}`}
      accessibilityState={{ expanded: props.open }}
      onPress={props.onToggle}
      hoverStyle={hovered()}
      focusStyle={focusRing(-2)}
      style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 10, height: 28, borderRadius: 8, cursor: "default" }}
    >
      <T t="subh" w={600} c={colors.muted} style={{ flex: 1 }}>{props.title}</T>
      <T t="subh" c={colors.muted} num>{String(props.count)}</T>
      <Icon name={props.open ? "chevron-up" : "chevron-down"} size={13} weight={2.4} tint={colors.muted} />
    </View>
  );
}

export function SkillsList(props: { desk: Desk }) {
  const d = props.desk;
  const top = () => d.top();
  return (
    <If when={top().name === "skill-versions"} else={<LibraryList desk={d} />}>
      <SkillVersionsRail desk={d} id={(top() as Extract<Route, { name: "skill-versions" }>).id} />
    </If>
  );
}

function LibraryList(props: { desk: Desk }) {
  const d = props.desk, m = useSkillsModel(d);
  const skillRow = (s: () => Skill, dim = false) => {
    const route = (): Route => ({ name: "skill", id: s().id });
    const trail = () => (!s().uses && createdIds().has(s().id) ? L("just now", "刚刚") : times(s().uses));
    return (
      <ListRow
        testID={`skill-${s().id}`}
        title={s().locked
          ? <H gap={5}><T t="row" w={600} c={dim ? colors.muted : undefined} lines={1} style={{ flexShrink: 1 }}>{s().name}</T><Icon name="lock" size={13} tint={colors.muted} /></H>
          : s().name}
        label={[s().name, s().locked ? L("locked", "已锁定") : "", trail()].filter(Boolean).join(L(", ", "，"))}
        c={dim ? colors.muted : undefined}
        sub={skillSummary(s()) || L("Never published", "没有发布过")}
        subLines={2}
        trail={trail()}
        selected={d.selected(route())}
        onPress={() => d.pick(route())}
      />
    );
  };

  return (
    <ListColumn
      testID="skills-list"
      title="Skills"
      big={m.big()}
      sub={m.subDesktop()}
      bar={<If when={d.skills.error() !== "old"}><BarButton testID="new-skill" icon="plus" label={L("New skill", "新建 Skill")} onPress={openNewSkill} /></If>}
      foot={
        <If when={d.skills.list()}>
          <V testID="learning" gap={8} style={{ paddingHorizontal: 20, paddingTop: 10, paddingBottom: 16 }}>
            <T t="subh" w={600} c={colors.muted}>{L("When Noob learns a better way", "Noob 学到更好的做法时")}</T>
            <Segmented
              label={L("When Noob learns a better way", "Noob 学到更好的做法时")}
              fill
              value={m.mode()}
              onChange={(v) => void m.setMode(v)}
              options={[{ value: "review", label: L("Ask me first", "先问我") }, { value: "auto", label: L("Low risk goes live", "低风险自动生效") }]}
            />
            <T testID="mode-meaning" t="subh" c={colors.muted}>{m.modeMeaning()}</T>
            <Problem text={m.modeError()} />
          </V>
        </If>
      }
    >
      <View style={{ paddingHorizontal: 10 }}>
        <Problem testID="skills-problem" text={m.problem()} again={() => void d.skills.load()} />
      </View>
      <If when={d.skills.list()}>
        <If when={m.waiting().length}>
          <ListGroup you testID="changes">
            <Each of={m.waiting()} key={(w) => `${w.id}@${w.pending}`}>
              {(w) => {
                const brief = () => m.briefOf(w());
                const route = (): Route => ({ name: "change", id: w().id, version: w().pending });
                return (
                  <ListRow
                    you
                    testID={`change-${w().id}`}
                    icon="skill"
                    title={pendingListTitle(w(), brief())}
                    sub={pendingSub(w(), brief())}
                    trail={ago(brief()?.ts ?? w().updated)}
                    selected={d.selected(route())}
                    onPress={() => d.pick(route())}
                  />
                );
              }}
            </Each>
          </ListGroup>
        </If>

        <If when={m.all().length}>
          <View style={{ paddingHorizontal: 4 }}>
            <SearchField testID="skill-search" value={m.q()} onChange={(x) => m.q.set(x)} onSubmit={() => {}} onClear={() => m.q.set("")}
              placeholder={L("Search names or descriptions", "搜索名称或描述")} clearLabel={L("Clear search", "清除搜索")} />
          </View>
        </If>

        <Each of={m.scopes()}>
          {(scope) => (
            <ListGroup testID={`group-${scope() || "shared"}`} title={scope() ? projectName(d, scope()) : L("For every project", "所有项目通用")}>
              <Each of={m.shownLive().filter((s) => s.scope === scope())} key={(s) => s.id}>{(s) => skillRow(s)}</Each>
            </ListGroup>
          )}
        </Each>

        <If when={!m.shownLive().length && !m.unusedLive().length && !m.archived().length}>
          <View style={{ paddingHorizontal: 10, paddingVertical: 12 }}>
            <T t="subh" c={colors.muted}>{m.q().trim() ? L("Nothing matches.", "没有匹配的 Skill。") : L("No skills yet.", "还没有 Skill。")}</T>
          </View>
        </If>

        <If when={m.unusedLive().length}>
          <V gap={4}>
            <FoldHeader testID="unused" title={L("Not used yet", "还没用过")} count={m.unusedLive().length} open={m.showUnused() || !!m.q().trim()} onToggle={() => m.showUnused.set(!m.showUnused())} />
            <If when={m.showUnused() || !!m.q().trim()}>
              <V gap={1}><Each of={m.unusedLive()} key={(s) => s.id}>{(s) => skillRow(s, true)}</Each></V>
            </If>
          </V>
        </If>

        <If when={m.archived().length}>
          <V gap={4}>
            <FoldHeader testID="archived" title={L("Archived", "已归档")} count={m.archived().length} open={m.showArchived() || !!m.q().trim()} onToggle={() => m.showArchived.set(!m.showArchived())} />
            <If when={m.showArchived() || !!m.q().trim()}>
              <V gap={1}><Each of={m.archived()} key={(s) => s.id}>{(s) => skillRow(s, true)}</Each></V>
            </If>
          </V>
        </If>

        <If when={m.log().length}>
          <V testID="recent-changes" gap={4}>
            <FoldHeader testID="recent-changes-toggle" title={L("Recent changes", "最近的变更")} count={m.log().length} open={m.showLog()} onToggle={() => m.showLog.set(!m.showLog())} />
            <If when={m.showLog()}>
              <V gap={1}>
                <Each of={m.allLog() ? m.log() : m.log().slice(0, SHORT_LOG)}>
                  {(l) => (
                    <ListRow
                      title={l().skill || m.did(l())}
                      w={500}
                      label={`${l().skill} · ${m.did(l())}`}
                      sub={[l().skill ? m.did(l()) : "", l().version ? `v${l().version}` : "", who(l().by), noteWords(l().note)].filter(Boolean).join(" · ")}
                      trail={ago(l().ts)}
                      onPress={l().skill ? () => d.pick({ name: "skill", id: l().skill! }) : undefined}
                    />
                  )}
                </Each>
                <If when={m.log().length > SHORT_LOG}>
                  <View style={{ paddingHorizontal: 10, paddingTop: 2 }}>
                    <Button testID="recent-all" size="sm" variant="ghost" label={m.allLog() ? L("Hide", "收起") : L(`Show all ${m.log().length}`, `全部 ${m.log().length} 条`)} onPress={() => m.allLog.set(!m.allLog())} />
                  </View>
                </If>
              </V>
            </If>
          </V>
        </If>
      </If>
      <NewSkillPanel desk={d} />
    </ListColumn>
  );
}

/** What the last column opens with in a window: the most-used active skill, else the first skill. */
export const firstSkill = (d: Desk): Route | null => {
  const list = d.skills.list();
  if (!list?.length) return null;
  const active = sortSkills(list.filter((s) => s.status === "active"));
  const pick = active[0] ?? list[0];
  return pick ? { name: "skill", id: pick.id } : null;
};

/** The last column in a window while nothing is picked (empty library, loading, or old server). */
export function SkillsNone(props: { desk: Desk }) {
  const d = props.desk;
  return (
    <View testID="skills-none" style={{ flex: 1, backgroundColor: colors.window, justifyContent: "center" }}>
      <If when={d.skills.list() && !d.skills.list()!.length}>
        <Nothing icon="skill" title={L("No skills yet", "还没有 Skill")}
          text={L("Noob proposes them from its work, and you can write one yourself.", "Noob 会从工作中总结并提议，你也可以自己写一个。")}>
          <Button testID="empty-new-skill" variant="primary" icon="plus" label={L("New skill", "新建 Skill")} onPress={openNewSkill} />
        </Nothing>
      </If>
    </View>
  );
}
