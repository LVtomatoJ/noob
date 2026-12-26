// Skill versions: the desktop timeline rail + side-by-side comparison and rollback diff preview (M-SkillVersions),
// and the phone's Versions tab (P-Skill).
import { cleanup, effect, signal, untracked, View } from "nsh";
import type { Desk } from "../desk";
import { L } from "../i18n";
import { failure, Problem } from "../parts";
import type { SkillDetail, SkillVersion } from "../skills";
import { Badge, Button, colors, focusRing, Group, H, hovered, Icon, ListColumn, Note, Para, Row, Screen, T, V } from "../ui";
import {
  ask, beforeVersion, canRollback, Compare, Evidence, forPage, isRemoval, makeReader, noteWords,
  ORIGIN, outcomeCounts, results, SHIPPED, simpleSteps, SkillLogList, skillParts, STATE, versionByLine, versionTitle, type VersionReader,
} from "./skills-common";
import { requestEdit } from "./skills-edit";

// Shared between the middle-column version rail and the last-column version detail page in a window.
type RailData = { id: string; detail: SkillDetail | null; picked: number; error: string };
const railData = signal<RailData>({ id: "", detail: null, picked: 0, error: "" });
const railMounted = signal(false);

const pickDefaultVersion = (s: SkillDetail, want?: number): number => {
  if (want && s.versions.some((v) => v.version === want && v.state !== "proposed")) return want;
  if (s.version && s.versions.some((v) => v.version === s.version)) return s.version;
  return s.versions.find((v) => v.state !== "proposed")?.version ?? s.versions[0]?.version ?? 0;
};

const stateBadge = (s: SkillDetail, v: SkillVersion): { label: string; variant: "you" | "ok" | "neutral" } | null => {
  if (v.state === "proposed") return { label: L("Waits for you", "等你确认"), variant: "you" };
  if (v.version === s.version && s.status === "active") return { label: L("In use", "在用"), variant: "neutral" };
  if (isRemoval(v) && v.state === "superseded") return { label: L("Removal", "移除"), variant: "neutral" };
  if (v.state === "rejected" || v.state === "rolled_back") return { label: STATE()[v.state] ?? "", variant: "neutral" };
  return null;
};

/** Headline over a version's comparison page. */
const versionHeadline = (v: SkillVersion) =>
  v.headline || (v.note && !SHIPPED.test(v.note) ? noteWords(v.note) : v.version === 1 && v.origin === "builtin" ? L("First version shipped with Noob", "Noob 自带的第一版") : ORIGIN()[v.origin] || `v${v.version}`);

/** Two outcome figures side by side (e.g. v1 before vs v2 after). */
function OutcomeCompare(props: { left: SkillVersion; right: SkillVersion; leftLabel: string; rightLabel: string; highlight: "left" | "right" }) {
  const lc = () => outcomeCounts(props.left.outcomes), rc = () => outcomeCounts(props.right.outcomes);
  const mode = () => {
    const reopened = lc().reopened + rc().reopened, failed = lc().failed + rc().failed;
    if (reopened && !failed) return "reopened" as const;
    if (failed && !reopened) return "failed" as const;
    if (reopened || failed) return "bad" as const;
    return "done" as const;
  };
  const metric = (c: ReturnType<typeof outcomeCounts>) => {
    const m = mode();
    if (m === "reopened") return { n: c.reopened, unit: L(`of ${c.total} sent back`, `/ ${c.total} 次被你退回`) };
    if (m === "failed") return { n: c.failed, unit: L(`of ${c.total} failed`, `/ ${c.total} 次失败`) };
    if (m === "bad") return { n: c.bad, unit: L(`of ${c.total} failed or sent back`, `/ ${c.total} 次失败或被退回`) };
    return { n: c.done, unit: L(`of ${c.total} done first try`, `/ ${c.total} 次一遍做成`) };
  };
  const col = (label: string, c: ReturnType<typeof outcomeCounts>, on: boolean) => {
    const m = metric(c);
    return (
      <V style={{ flex: 1, minWidth: 160 }}>
        <T t="subh" c={colors.muted}>{label}</T>
        <If when={c.total} else={<T t="body" c={colors.muted}>{L("No runs yet", "还没有任务用过")}</T>}>
          <H gap={6} style={{ alignItems: "baseline", flexWrap: "wrap" }}>
            <T w={700} num c={on ? colors.text : colors.muted} style={{ fontSize: 40, lineHeight: 46, letterSpacing: -1 }}>{String(m.n)}</T>
            <T w={500} c={colors.muted} num style={{ fontSize: 17, lineHeight: 22 }}>{m.unit}</T>
          </H>
        </If>
      </V>
    );
  };
  return (
    <If when={lc().total > 0 || rc().total > 0}>
      <H gap={24} style={{ flexWrap: "wrap", alignItems: "flex-start" }}>
        {col(props.leftLabel, lc(), props.highlight === "left")}
        {col(props.rightLabel, rc(), props.highlight === "right")}
      </H>
    </If>
  );
}

/** Readable method preview of an older version (shown before its diff against the live version). */
function VersionMethodPreview(props: { desk: Desk; read: VersionReader; version: number }) {
  const got = signal<SkillDetail | string | null>(null);
  let turn = 0;
  effect(() => {
    const v = props.version, mine = ++turn;
    got.set(null);
    untracked(() => void props.read(v).then((r) => { if (mine === turn) got.set(r); }));
  });
  const detail = () => { const g = got(); return g && typeof g === "object" ? g : null; };
  const body = () => detail() ? skillParts(detail()!.files.find((f) => f.path === "SKILL.md")?.text ?? "").body.trim() : "";
  const steps = () => body() ? simpleSteps(body()) : null;
  const title = () => {
    const st = steps();
    if (st && st.length === 1) return L("One step in this version", "做法只有一条");
    return L("How this version works", "这一版的做法");
  };
  return (
    <If when={detail() && body()}>
      <Group title={title()}>
        <If when={steps()} else={<Para>{props.desk.rich(forPage(body()), true)}</Para>}>
          {(list) => (
            <If when={list().length === 1} else={
              <Each of={list()}>
                {(line, i) => <Row lead={<T t="row" w={600} c={colors.muted} num>{String(i() + 1)}</T>} title={line()} lines={0} />}
              </Each>
            }>
              <Para><T select>{list()[0]}</T></Para>
            </If>
          )}
        </If>
      </Group>
    </If>
  );
}

// ---------------------------------------------------------------- desktop middle column: timeline rail
export function SkillVersionsRail(props: { desk: Desk; id: string }) {
  const d = props.desk;
  railMounted.set(true);
  cleanup(() => railMounted.set(false));
  const s = () => (railData().id === props.id ? railData().detail : null);
  const picked = () => (railData().id === props.id ? railData().picked : 0);
  const big = () => {
    const x = s();
    if (!x) return L("Versions", "版本");
    if (x.status === "archived") return L("Archived", "已归档");
    return x.version ? L(`v${x.version} in use`, `v${x.version} 在用`) : L("Not published", "未发布");
  };
  const sub = () => {
    const x = s();
    if (!x) return L("Loading…", "读取中…");
    const edits = Math.max(0, x.versions.filter((v) => !isRemoval(v) && v.state !== "proposed" && v.state !== "rejected").length - 1);
    return [
      x.uses ? L(`used ${x.uses} ${x.uses === 1 ? "time" : "times"}`, `用过 ${x.uses} 次`) : L("not used yet", "还没用过"),
      edits ? L(`${edits} ${edits === 1 ? "edit" : "edits"}`, `改过 ${edits} 次`) : "",
      x.pending ? L("1 waiting for you", "还有 1 次等你") : "",
    ].filter(Boolean).join(L(", ", "，"));
  };
  return (
    <ListColumn testID="skill-versions-rail" title={s()?.name ?? props.id} back={d.back} big={big()} sub={sub()}>
      <If when={s()}>
        {(detail) => (
          <V gap={2}>
            <Each of={detail().versions} key={(v) => v.version}>
              {(v, i) => {
                const isFirst = () => i() === 0;
                const isLast = () => i() === detail().versions.length - 1;
                const isPending = () => v().state === "proposed";
                const isLive = () => v().version === detail().version && detail().status === "active";
                const selected = () => !isPending() && picked() === v().version;
                const badge = () => stateBadge(detail(), v());
                const press = () => {
                  if (isPending()) d.open({ name: "change", id: detail().id, version: v().version });
                  else railData.update((r) => ({ ...r, picked: v().version }));
                };
                return (
                  <View
                    role="button"
                    testID={`version-${v().version}`}
                    accessibilityLabel={`v${v().version} ${versionTitle(v())}`}
                    accessibilityState={{ selected: selected() }}
                    onPress={press}
                    hoverStyle={selected() ? undefined : hovered()}
                    focusStyle={focusRing(-2)}
                    style={{
                      flexDirection: "row", gap: 12, paddingHorizontal: 10, paddingTop: 10, paddingBottom: 12, borderRadius: 12, borderCurve: "continuous", cursor: "default",
                      backgroundColor: selected() ? colors.selected : "transparent",
                    }}
                  >
                    <View style={{ width: 14, flexShrink: 0 }}>
                      <If when={!isFirst()}><View style={{ position: "absolute", left: 6, top: -10, height: 8, width: 2, backgroundColor: colors.line }} /></If>
                      <If when={!isLast()}><View style={{ position: "absolute", left: 6, top: 24, bottom: -12, width: 2, backgroundColor: colors.line }} /></If>
                      <View style={{
                        marginTop: 4, width: 14, height: 14, borderRadius: 7,
                        ...(isPending() ? { backgroundColor: colors.you } : isLive() ? { backgroundColor: colors.text } : { borderWidth: 2, borderColor: colors.muted }),
                      }} />
                    </View>
                    <V gap={2} style={{ flex: 1 }}>
                      <H gap={8}>
                        <T t="head" num>{`v${v().version}`}</T>
                        <If when={badge()}>{(b) => <Badge label={b().label} variant={b().variant} size="sm" />}</If>
                      </H>
                      <T t="row" lines={2}>{versionTitle(v())}</T>
                      <T t="subh" c={colors.muted}>{versionByLine(v())}</T>
                    </V>
                  </View>
                );
              }}
            </Each>
          </V>
        )}
      </If>
    </ListColumn>
  );
}

// ---------------------------------------------------------------- desktop last column (and standalone fallback): version detail
export function SkillVersionsPage(props: { desk: Desk; id: string; version?: number }) {
  const d = props.desk, id = untracked(() => props.id);
  d.skills.open();
  const detail = signal<SkillDetail | null>(null);
  const picked = signal(props.version ?? 0);
  const problem = signal(""), error = signal(""), busy = signal(false), logOpen = signal(false);
  const notice = signal<{ text: string; undo?: () => void } | null>(null);
  let noticeTimer: ReturnType<typeof setTimeout> | undefined;
  const say = (text: string, undo?: () => void) => {
    clearTimeout(noticeTimer);
    notice.set({ text, undo });
    noticeTimer = setTimeout(() => notice.set(null), 4000);
  };
  cleanup(() => clearTimeout(noticeTimer));
  const read = makeReader(d, id);
  let turn = 0;

  const load = async () => {
    const mine = ++turn;
    const r = await d.skills.detail(id);
    if (mine !== turn) return;
    if (!r.ok) {
      const msg = r.status === 404 && d.skills.list() ? L("This skill is not there any more.", "这个 Skill 已经不在了。") : failure(r);
      problem.set(msg);
      railData.set({ id, detail: null, picked: 0, error: msg });
      return;
    }
    const got = r.data as SkillDetail;
    d.skills.remember(got);
    problem.set("");
    detail.set(got);
    const curPick = untracked(picked);
    const next = curPick && got.versions.some((v) => v.version === curPick && v.state !== "proposed") ? curPick : pickDefaultVersion(got, props.version);
    picked.set(next);
    railData.set({ id, detail: got, picked: next, error: "" });
  };

  effect(() => { if (d.skills.list() || d.skills.error()) untracked(() => void load()); });
  // Follow version selection made in the middle-column rail.
  effect(() => { const r = railData(); if (r.id === id && r.picked && r.picked !== untracked(picked)) picked.set(r.picked); });

  const s = () => detail();
  const v = () => { const x = s(); return x ? x.versions.find((y) => y.version === picked()) ?? x.versions.find((y) => y.state !== "proposed") ?? x.versions[0] : undefined; };
  const activeVer = () => { const x = s(); return x ? x.versions.find((y) => y.version === x.version) : undefined; };
  const prevVer = () => { const x = s(), cur = v(); if (!x || !cur) return undefined; const p = beforeVersion(x, cur); return p ? x.versions.find((y) => y.version === p) : undefined; };
  const isLive = () => { const x = s(), cur = v(); return !!x && !!cur && cur.version === x.version && x.status === "active"; };
  const rollbackable = () => { const x = s(), cur = v(); return !!x && !!cur && canRollback(x, cur); };

  const goBackTo = async (ver: number) => {
    const x = s();
    if (!x || busy()) return;
    const was = x.version;
    if (!(await ask(L(`Go back to v${ver}?`, `回到 v${ver}？`), L(`From now on Noob works by v${ver} again. v${x.version} stays in the history.`, `Noob 以后按 v${ver} 来做，v${x.version} 会留在历史里。`), L("Go back", "回到这一版")))) return;
    busy.set(true); error.set("");
    const r = await d.skills.act("rollback", { id, version: ver });
    busy.set(false);
    if (!r.ok) return void error.set(failure(r));
    say(L(`Now using v${ver}`, `已回到 v${ver}`), () => void d.skills.act("rollback", { id, version: was }));
  };

  const foot = () => {
    const x = s(), cur = v();
    if (!x || !cur) return undefined;
    if (isLive()) {
      return (
        <H gap={8}>
          <Icon name="check" size={18} weight={2.4} tint={colors.text} />
          <T t="body" w={600} style={{ flex: 1 }}>{L("In use", "在用")}</T>
          <Button testID="versions-edit" size="md" label={L("Edit it", "去改它")} onPress={() => { requestEdit(x.id); d.back(); }} />
        </H>
      );
    }
    if (rollbackable()) {
      return (
        <H gap={8}>
          <T t="body" c={colors.muted} style={{ flex: 1 }}>{L(`Currently using v${x.version}`, `现在按 v${x.version} 做`)}</T>
          <Button testID={`rollback-${cur.version}`} size="md" variant="primary" loading={busy()} label={L("Go back to this version", "回到这一版")} onPress={() => void goBackTo(cur.version)} />
        </H>
      );
    }
    return (
      <H gap={8}>
        <T t="body" c={colors.muted} style={{ flex: 1 }}>{cur.state === "rejected" ? L("Turned down", "没采纳") : x.status === "archived" ? L("Archived", "已归档") : STATE()[cur.state] ?? ""}</T>
      </H>
    );
  };

  return (
    <Screen
      testID="skill-versions"
      head="small"
      title={v() ? `v${v()!.version}` : s()?.name ?? id}
      sub={v() ? versionByLine(v()!) : undefined}
      back={railMounted() ? null : d.back}
      gap={24}
      foot={foot()}
    >
      <Problem testID="skill-problem" text={problem()} again={() => void load()} />
      <Problem testID="skill-error" text={error()} />
      <If when={s() && v()} else={<If when={!problem()}><T c={colors.muted}>{L("Loading…", "读取中…")}</T></If>}>
        {() => {
          const x = () => s()!, cur = () => v()!;
          const compareOldToLive = () => !isLive() && !isRemoval(cur()) && cur().state !== "rejected" && x().status === "active" && x().version > 0;
          const pair = () => {
            if (isLive() && prevVer()) return { left: prevVer()!, right: cur(), leftLabel: L(`v${prevVer()!.version}, before`, `v${prevVer()!.version}，改之前`), rightLabel: L(`v${cur().version}, after`, `v${cur().version}，改之后`), highlight: "right" as const };
            if (!isLive() && activeVer() && activeVer()!.version !== cur().version) return { left: cur(), right: activeVer()!, leftLabel: `v${cur().version}`, rightLabel: `v${activeVer()!.version}`, highlight: "left" as const };
            return null;
          };
          return (
            <>
              {/* Standalone version switcher when opened outside the Skills middle column */}
              <If when={!railMounted()}>
                <Group title={L("Versions", "版本")}>
                  <Each of={x().versions} key={(ver) => ver.version}>
                    {(ver) => {
                      const b = () => stateBadge(x(), ver());
                      return (
                        <Row
                          testID={`version-${ver().version}`}
                          title={`v${ver().version} · ${versionTitle(ver())}`}
                          sub={versionByLine(ver())}
                          end={b() ? <Badge label={b()!.label} variant={b()!.variant} size="sm" /> : undefined}
                          go={ver().state === "proposed"}
                          onPress={() => {
                            if (ver().state === "proposed") d.open({ name: "change", id: x().id, version: ver().version });
                            else picked.set(ver().version);
                          }}
                        />
                      );
                    }}
                  </Each>
                </Group>
              </If>

              <V gap={16}>
                <T t="title" header>{versionHeadline(cur())}</T>
                <If when={cur().headline && cur().note && !SHIPPED.test(cur().note) && cur().note !== cur().headline}>
                  <T c={colors.muted} select>{noteWords(cur().note)}</T>
                </If>
                <Evidence desk={d} items={cur().evidence} />
                <If when={pair()}>
                  {(p) => <OutcomeCompare left={p().left} right={p().right} leftLabel={p().leftLabel} rightLabel={p().rightLabel} highlight={p().highlight} />}
                </If>
              </V>

              <If when={isRemoval(cur())} else={
                <If when={compareOldToLive()} else={
                  <V gap={10}>
                    <T t="row" w={600}>{beforeVersion(x(), cur()) ? L(`Changes since v${beforeVersion(x(), cur())}`, `和 v${beforeVersion(x(), cur())} 比，改了什么`) : L("Content of this version", "这一版的内容")}</T>
                    <Compare read={read} from={beforeVersion(x(), cur())} to={cur().version} />
                  </V>
                }>
                  <>
                    <VersionMethodPreview desk={d} read={read} version={cur().version} />
                    <V gap={10}>
                      <T t="row" w={600}>{L(`What changes compared to v${x().version}`, `和 v${x().version} 比，会有这些变化`)}</T>
                      <Compare read={read} from={x().version} to={cur().version} testID="rollback-diff" />
                      <T t="subh" c={colors.muted}>{L(`v${x().version} stays in the history and can be restored any time.`, `v${x().version} 会留在历史里，随时可以换回来。`)}</T>
                    </V>
                  </>
                </If>
              }>
                <Group><Para><T c={colors.muted}>{L("This version proposed removing the skill.", "这一版提议移除这个 Skill。")}</T></Para></Group>
              </If>

              <If when={x().log.length}>
                <V gap={10}>
                  <H>
                    <Button testID="skill-log-toggle" size="sm" variant="ghost" icon={logOpen() ? "chevron-down" : "chevron"} label={L("Everything that happened to it", "全部变更记录")} onPress={() => logOpen.set(!logOpen())} />
                  </H>
                  <If when={logOpen()}><SkillLogList log={x().log} /></If>
                </V>
              </If>
            </>
          );
        }}
      </If>
      <If when={notice()}>
        {(n) => <Note testID="version-note-toast" text={n().text} action={n().undo ? { label: L("Undo", "撤回"), onPress: () => { const u = n().undo!; notice.set(null); u(); } } : undefined} />}
      </If>
    </Screen>
  );
}

// ---------------------------------------------------------------- phone: Versions tab inside P-Skill
export function PhoneVersions(props: { desk: Desk; skill: SkillDetail; read: VersionReader; back: (version: number) => void; busy: boolean }) {
  const s = () => props.skill;
  const open = signal<number[]>([]), logOpen = signal(false);
  const toggle = (v: number) => open.update((o) => (o.includes(v) ? o.filter((x) => x !== v) : [...o, v]));
  const past = () => s().versions.filter((v) => v.state !== "proposed");
  return (
    <V testID="skill-versions" gap={14}>
      <Each of={past()} key={(v) => v.version}>
        {(v) => {
          const badge = () => stateBadge(s(), v());
          const rollback = () => canRollback(s(), v());
          const isOpen = () => open().includes(v().version);
          const fromVer = () => (rollback() ? s().version : beforeVersion(s(), v()));
          const diffTitle = () => (rollback() ? L(`What changes compared to v${s().version}`, `和 v${s().version} 比，会有这些变化`) : beforeVersion(s(), v()) ? L(`Changes since v${beforeVersion(s(), v())}`, `和 v${beforeVersion(s(), v())} 比`) : L("Content", "内容"));
          return (
            <Group testID={`version-${v().version}`}>
              <Row
                title={
                  <V gap={3}>
                    <H gap={8}>
                      <T t="row" w={600} num>{`v${v().version}`}</T>
                      <If when={badge()}>{(b) => <Badge label={b().label} variant={b().variant} size="sm" />}</If>
                    </H>
                    <T t="row" lines={4}>{versionTitle(v())}</T>
                  </V>
                }
                sub={versionByLine(v())}
                minHeight={64}
                onPress={isRemoval(v()) ? undefined : () => toggle(v().version)}
                beside={
                  !isRemoval(v()) ? (
                    <If when={rollback()} else={
                      <Button testID={`compare-${v().version}`} size="sm" label={isOpen() ? L("Hide", "收起") : L("Changes", "看改动")} onPress={() => toggle(v().version)} />
                    }>
                      <Button testID={`rollback-${v().version}`} size="sm" disabled={props.busy} label={L("Go back", "回到这一版")} onPress={() => props.back(v().version)} />
                    </If>
                  ) : undefined
                }
              />
              <If when={(!isRemoval(v()) && v().state !== "rejected" && results(v().outcomes)) || v().evidence.length > 0 || (rollback() && !isOpen())}>
                <View style={{ paddingHorizontal: 16, paddingBottom: 12, gap: 8 }}>
                  <If when={!isRemoval(v()) && v().state !== "rejected" && results(v().outcomes)}>
                    <T t="foot" c={colors.muted}>{L(`Runs on this version: ${results(v().outcomes)}`, `用过它的任务：${results(v().outcomes)}`)}</T>
                  </If>
                  <Evidence desk={props.desk} items={v().evidence} />
                  <If when={rollback()}>
                    <H>
                      <Button testID={`compare-${v().version}`} size="sm" variant="ghost" icon={isOpen() ? "chevron-down" : "chevron"}
                        label={isOpen() ? L("Hide changes", "收起改动") : L(`See what would change from v${s().version}`, `看会改掉什么（和 v${s().version} 比）`)} onPress={() => toggle(v().version)} />
                    </H>
                  </If>
                </View>
              </If>
              <If when={isOpen()}>
                <View style={{ paddingHorizontal: 12, paddingBottom: 12, gap: 8 }}>
                  <T t="foot" c={colors.muted} style={{ paddingHorizontal: 4 }}>{diffTitle()}</T>
                  <Compare read={props.read} from={fromVer()} to={v().version} />
                </View>
              </If>
            </Group>
          );
        }}
      </Each>
      <If when={s().log.length}>
        <Group>
          <Row testID="skill-log-toggle" title={L("Everything that happened to it", "全部变更记录")}
            end={<Icon name={logOpen() ? "chevron-up" : "chevron-down"} size={16} weight={2.4} tint={colors.muted} />}
            onPress={() => logOpen.set(!logOpen())} />
          <If when={logOpen()}>
            <View style={{ paddingHorizontal: 16, paddingBottom: 14, paddingTop: 4 }}><SkillLogList log={s().log} /></View>
          </If>
        </Group>
      </If>
    </V>
  );
}
