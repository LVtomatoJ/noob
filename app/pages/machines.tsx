// The same machines in three places: at a glance on Noob, side by side here, and one at a time on their own pages.
import { cleanup, computed, fontScale, signal, View, windowSize, type JSX, type Signal } from "nsh";
import { Input } from "nsh/base";
import { capacityReason, GlobalCapacity, MachineCapacity, MachineLimits } from "./capacity";
import { type Desk, keepsWriting } from "../desk";
import { activityLine, cliName, doing, type HostInfo, loadOf, type SettingsView, updateLine } from "../hub";
import { L } from "../i18n";
import { ago, clock, fieldLook, PrimaryBadge, RunnerPick, since } from "../parts";
import { type AccountQuota, nextResetAt, pickBestQuota, tightestRemainingPct } from "../quota";
import { QuotaCompact, resetCountdown } from "../quota-view";
import { accountTitle } from "../settings/accounts";
import { privName } from "../settings/parts";
import { ModelIcon } from "../ui/model-picker";
import { BarButton, Button, Card, Code, colors, controlFont, corner, dense, duration, fieldFocus, focusRing, Group, H, hovered, Icon, Live, Meter, NumberField, Panel, Ring, Row, RowLine, Screen, T, V, well } from "../ui";

export const RUNNERS = ["claude", "codex", "agy"];
type HostRow = NonNullable<SettingsView["effective"]["hosts"]>[number] & { seen?: string };
export type Machine = HostInfo & { worker_disabled?: boolean };
export type Account = NonNullable<HostInfo["accounts"]>[number];
const OS: Record<string, string> = { macos: "macOS", linux: "Linux", windows: "Windows" };
export const abilities = (h: { caps?: string[] }) => (h.caps ?? []).filter((c) => !/^(host|arch|cli|os):/.test(c));
export const tools = (h: Machine) => [...abilities(h), ...(h.clis ?? []).filter((c) => !RUNNERS.includes(c))];
export function system(h: HostRow | Machine, full = true) {
  const cap = (name: string) => h.caps?.find((c) => c.startsWith(name + ":"))?.slice(name.length + 1);
  const os = ("os" in h && h.os) || cap("os") || "";
  return [OS[os] ?? os, full && (("arch" in h && h.arch) || cap("arch"))].filter(Boolean).join(" ");
}
const cores = (n?: number) => n ? L(`${n} cores`, `${n} 核`) : "";
const join = (xs: string[]) => xs.filter(Boolean).join(L(", ", "，"));
const loading = () => L("Loading…", "读取中…");
export const runners = (h: Machine) => RUNNERS.filter((cli) => h.clis?.includes(cli) || h.accounts?.some((a) => a.cli === cli));
export const busy = (h: Machine) => h.running?.length || h.busy || 0;
export const idle = (h: Machine) => h.worker_disabled && h.capacity
  ? (busy(h) ? L(`Paused · ${busy(h)} finishing`, `暂停接单 · 等 ${busy(h)} 件做完`) : L("New tasks paused", "已暂停接单"))
  : h.worker_disabled ? L("Schedules and judges only, takes no tasks", "只负责调度和判断，不接任务") : busy(h) ? L(`${busy(h)} running`, `${busy(h)} 个运行中`) : L("Idle", "空闲");

/** Quotas and updates age without another heartbeat. The clock never fetches anything. */
export function localClock() {
  const now = signal(Date.now()), timer = setInterval(() => now.set(Date.now()), 5000);
  cleanup(() => clearInterval(timer));
  return now;
}

export function fleet(d: Desk) {
  const s = d.hub.status, lost = () => s()?.hub?.online === false;
  const known = () => d.settings.view()?.effective.hosts ?? [];
  const row = (host: string) => known().find((h) => h.host === host);
  // The list is pushed by the primary. If it goes away its last push still calls it online.
  const online = computed((): Machine[] => (s()?.hosts ?? []).filter((h) => !(lost() && h.primary)).sort((a: Machine, b: Machine) => Number(!!a.worker_disabled) - Number(!!b.worker_disabled)));
  const offline = computed(() => {
    if (!s()) return [];
    const all = new Map<string, HostRow>(known().map((h) => [h.host, h]));
    for (const h of s()?.hosts ?? []) {
      if (lost() && h.primary) all.set(h.host, { priority: 0, ...all.get(h.host), ...h });
      else all.delete(h.host);
    }
    return [...all.values()].map((h) => lost() && h.primary ? { ...h, seen: s()?.hub?.seen ?? h.seen } : h);
  });
  const workers = () => online().filter((h) => !h.worker_disabled);
  const free = () => !lost() && workers().length && workers().every((h) => h.free != null) ? workers().reduce((n, h) => n + h.free!, 0) : undefined;
  // Pins and task requirements can override priority. Never break a tie or guess a missing capacity.
  const first = () => {
    if (!free() || workers().length < 2 || d.settings.view()?.effective.execution?.fleet.prefer_wait_minutes === 0) return;
    const available = workers().filter((h) => h.free! > 0).map((h) => row(h.host));
    if (!available.every((h) => h != null)) return;
    const [a, b] = available.sort((a, b) => b.priority - a.priority);
    return a && a.priority !== b?.priority ? a.host : undefined;
  };
  /** Whose priority and tags mean something: not a machine that takes no tasks. */
  const assignable = () => known().filter((r) => !online().find((h) => h.host === r.host)?.worker_disabled);
  return { lost, online, offline, known, row, free, first, assignable, running: () => online().reduce((n, h) => n + busy(h), 0) };
}

export const stateOf = (a: Account, now: number) => a.state === "cooldown" && a.until && Date.parse(a.until) <= now ? "ok" : a.state;
const backAt = (until?: string) => (until ? L(`, back at ${clock(until)}`, `，${clock(until)} 恢复`) : "");
export const accountState = (a: Account, now: number) => ({
  ok: L("Usable", "可用"), cooldown: L("Out of quota", "额度用完") + backAt(a.until),
  login: L("Sign-in needed", "需要登录"), off: L("Paused", "已暂停"),
})[stateOf(a, now)] ?? a.state;

/** The accounts a run may use on a machine, as `applyMode` in src/accounts.ts: a pin leaves only its own, unless that one is switched off or gone. */
const inReach = (h: Machine, cli: string) => {
  const on = (h.accounts ?? []).filter((a) => a.cli === cli && a.state !== "off"), pinned = on.filter((a) => !a.mode || a.mode === "auto" || [a.name, a.auth ?? "oauth"].includes(a.mode));
  return pinned.length ? pinned : on;
};
/** Count a shared login once, at its best state on any of these machines. A local login belongs to its own machine. */
export function quota(hosts: Machine[], cli: string, now: number) {
  const best = new Map<string, Account>(), rank = ["ok", "cooldown", "login"];
  for (const h of hosts) for (const a of inReach(h, cli)) {
    const key = a.identity?.includes("@") ? a.identity : cli === "claude" ? a.name : `${h.host}/${a.name}`, was = best.get(key);
    const order = (x: Account) => rank.indexOf(stateOf(x, now));
    if (!was || order(a) < order(was) || (order(a) === order(was) && (a.until || "~") < (was.until || "~"))) best.set(key, a);
  }
  const of = (state: string) => [...best.values()].filter((a) => stateOf(a, now) === state);
  const ok = of("ok").length, cooling = of("cooldown").length, login = of("login").length;
  const next = of("cooldown").map((a) => a.until ?? "").filter(Boolean).sort()[0];
  const installed = hosts.some((h) => runners(h).includes(cli));
  const paused = !best.size && hosts.some((h) => h.accounts?.some((a) => a.cli === cli && a.state === "off"));
  const ready = hosts.some((h) => !h.worker_disabled && inReach(h, cli).some((a) => stateOf(a, now) === "ok"));
  const note = [
    ok ? L(`${ok} ${ok === 1 ? "account" : "accounts"} usable`, `${ok} 个账号可用`) : "",
    cooling ? L(`${cooling} out of quota`, `${cooling} 个额度用完`) + (next && cooling > 1 ? L(`, the first back at ${clock(next)}`, `，最早 ${clock(next)} 恢复`) : backAt(next)) : "",
    login ? L(`${login} ${login === 1 ? "needs" : "need"} signing in`, `${login} 个需要登录`) : "",
  ].filter(Boolean).join(" · ") || (installed ? L("No account in use", "没有启用的账号") : L("Not on any machine that is online", "在线的机器都没装"));
  const warning = next ? L(`Back at ${clock(next)}`, `${clock(next)} 恢复`) : cooling ? L("Out of quota", "额度用完") : login ? L("Sign-in needed", "需要登录") : "";
  const short = ok ? L("Usable", "可用") : paused ? L("Paused", "已暂停") : installed ? L("Installed", "已安装") : L("Not installed", "没装");
  const quotas = [...best.values()].map((a) => a.quota).filter((q): q is AccountQuota => !!q?.windows.length);
  const lefts = quotas.map((q) => tightestRemainingPct(q, now)).filter((n): n is number => n !== null);
  const bestLeft = lefts.length ? Math.round(Math.max(...lefts)) : null;
  const reset = quotas.map((q) => nextResetAt(q, now)).filter((t): t is string => !!t).sort((a, b) => Date.parse(a) - Date.parse(b))[0];
  return { ok, ready, cooling, login, note, warning, short, next: next && clock(next), bestLeft, resetIn: reset ? resetCountdown(reset, now) : "" };
}

/** The code most machines run; the primary's when it is a draw. Hashes only: which one is newer cannot be told from here. */
function usualRev(hosts: HostInfo[]): string | undefined {
  const count = (h: HostInfo) => hosts.filter((x) => x.rev === h.rev).length;
  return hosts.filter((h) => h.rev).sort((a, b) => count(b) - count(a) || Number(!!b.primary) - Number(!!a.primary))[0]?.rev;
}

/** What was typed per machine and not saved yet: leaving the page does not lose it. */
const drafts = { host_priority: signal<Record<string, number>>({}), host_tags: signal<Record<string, string>>({}) };
keepsWriting(() => { drafts.host_priority.set({}); drafts.host_tags.set({}); });
/** Edits of one setting per machine, kept as a draft until Save sends them in one write; a failed save keeps them. */
function hostDraft<T>(d: Desk, field: "host_priority" | "host_tags", draft: Signal<Record<string, T>>, hosts: () => HostRow[], differs: (host: string, value: T) => boolean, stored: (value: T) => unknown) {
  const busy = signal(false), failed = signal(false);
  const changed = () => Object.entries(draft()).filter(([host, v]) => hosts().some((h) => h.host === host) && differs(host, v));
  const save = async () => {
    const sent = changed();
    if (!sent.length || busy()) return;
    busy.set(true);
    await d.settings.save({ fleet: { [field]: Object.fromEntries(sent.map(([host, v]) => [host, stored(v)])) } });
    failed.set(!!d.settings.error());
    // what was typed while it was being saved stays
    if (!failed()) draft.update((all) => Object.fromEntries(Object.entries(all).filter(([host, v]) => !sent.some(([h, x]) => h === host && x === v))));
    busy.set(false);
  };
  return { of: (host: string): T | undefined => draft()[host], set: (host: string, v: T) => draft.update((all) => ({ ...all, [host]: v })), changed: () => changed().length > 0, busy, failed, save, reset: () => { draft.update((all) => Object.fromEntries(Object.entries(all).filter(([host]) => !hosts().some((h) => h.host === host)))); failed.set(false); } };
}
function DraftBar(props: { id: string; problem?: string; draft: { changed: () => boolean; busy: () => boolean; failed: () => boolean; save: () => unknown; reset: () => void } }) {
  return (
    <If when={props.draft.changed() || props.problem}>
      <View style={{ gap: 8, paddingHorizontal: 14, paddingVertical: 11 }}>
        <If when={props.problem || props.draft.failed()}><T t="subh" c={colors.warn}>{props.problem || L("Not saved, try again", "没有保存，请重试")}</T></If>
        <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
          <T t="subh" c={colors.muted} style={{ flex: 1 }}>{props.id === "tags" ? L("Tags", "标签") : L("Priority", "优先级")}</T>
          <Button testID={`${props.id}-reset`} label={L("Discard", "放弃")} accessibilityLabel={props.id === "tags" ? L("Discard tag changes", "放弃标签改动") : L("Discard priority changes", "放弃优先级改动")} variant="ghost" disabled={props.draft.busy()} onPress={props.draft.reset} />
          <Button testID={`${props.id}-save`} label={L("Save", "保存")} accessibilityLabel={props.id === "tags" ? L("Save tags", "保存标签") : L("Save priority", "保存优先级")} variant="secondary" disabled={props.draft.busy() || !!props.problem} onPress={props.draft.save} />
        </View>
      </View>
    </If>
  );
}

const tagsText = (tags: string[] | undefined) => (tags ?? []).join(", ");
const tagsList = (text: string) => [...new Set(text.split(/[\s,，]+/).map((t) => t.trim().toLowerCase()).filter(Boolean))];
/** The words the primary would drop or change without saying so (`ownerTags` in src/core.ts, settingsPatch in src/server.ts). */
const notTags = (text: string) => tagsList(text).filter((t) => !/^[a-z0-9:._|-]{1,32}$/.test(t) || /^-?(?:host|os|arch|cli):/.test(t));
const TAGS_MAX = 20;
function edits(d: Desk, hosts: () => HostRow[]) {
  const priority = hostDraft(d, "host_priority", drafts.host_priority, hosts, (host, v) => hosts().find((h) => h.host === host)?.priority !== v, (v) => v);
  const tags = hostDraft(d, "host_tags", drafts.host_tags, hosts, (host, v) => tagsText(tagsList(v)) !== tagsText(hosts().find((h) => h.host === host)?.tags), tagsList);
  const problem = () => {
    for (const { host } of hosts()) {
      const text = tags.of(host) ?? "", bad = notTags(text), n = tagsList(text).length;
      if (bad.length) return L(`${host}: “${bad[0]}” cannot be a tag. Use up to 32 of a-z, 0-9 and . _ -; a system or program is not one.`, `${host}：「${bad[0]}」不能当标签。只能用 a-z、0-9 和 . _ -，最多 32 个字符；系统和程序不用写。`);
      if (n > TAGS_MAX) return L(`${host}: at most ${TAGS_MAX} tags, there are ${n}`, `${host}：最多 ${TAGS_MAX} 个标签，现在有 ${n} 个`);
    }
    return "";
  };
  return { priority, tags, problem };
}
type Edits = ReturnType<typeof edits>;
const priorityHint = (d: Desk) => {
  const wait = d.settings.view()?.effective.execution?.fleet.prefer_wait_minutes ?? 10;
  if (!wait) return L("Machines take work as soon as they can. Pinned tasks stay on their machine.", "有空位就接任务，不等优先机器。指定机器的任务仍按指定执行。");
  return L(`Higher numbers go first. Other machines wait up to ${wait} min only if the preferred machine has room. Pinned tasks stay on their machine.`, `优先级高的机器有空位时先接，其他机器最多等 ${wait} 分钟。指定机器的任务仍按指定执行。`);
};
const tagsHint = () => L("Add missing capabilities with commas between them. Use “-tag” to remove one. Only machines with a required tag get the task.", "用逗号分隔标签。没认出来的在这里补，认错的写「-标签」去掉。需要某个标签的任务只派给有它的机器。");

function Priority(props: { row: HostRow; edit: Edits }) {
  const draft = props.edit.priority, host = () => props.row.host;
  return <NumberField testID={`priority-${host()}`} accessibilityLabel={L(`Task priority of ${host()}`, `${host()} 的任务优先级`)} min={-99} max={99}
    value={draft.of(host()) ?? props.row.priority} onChange={(v) => { if (Math.abs(v) <= 99) draft.set(host(), v); }} />;
}

function Tags(props: { row: HostRow; edit: Edits; name?: boolean }) {
  const draft = props.edit.tags, host = () => props.row.host;
  return (
    <H gap={8} testID={`tags-row-${host()}`} style={{ minHeight: dense() ? 36 : 60 }}>
      <RowLine />
      <T t="row" lines={2} style={{ maxWidth: "40%" }}>{props.name ? host() : L("Tags", "标签")}</T>
      <Input testID={`tags-${host()}`} accessibilityLabel={L(`Tags of ${host()}`, `${host()} 的标签`)} value={draft.of(host()) ?? tagsText(props.row.tags)}
        onChange={({ value }) => draft.set(host(), value)} autoComplete="off" autoCapitalize="none" autoCorrect={false}
        placeholder={L("Add tags", "添加标签")} class="placeholder:text-faint" focusStyle={fieldFocus()}
        style={{ ...fieldLook(), flex: 1, minWidth: 0, height: dense() ? 28 : 44, fontSize: controlFont, textAlign: "right" }} />
    </H>
  );
}

function Saves(props: { edit: Edits }) {
  return <>
    <DraftBar id="priority" draft={props.edit.priority} />
    <DraftBar id="tags" draft={props.edit.tags} problem={props.edit.problem()} />
  </>;
}

/** Detail and the phone's distribution sheet share the same unsaved changes. Only save the hosts on this page. `one`: the page is about that machine, so the rows need not name it. */
export function Assignment(props: { desk: Desk; rows: HostRow[]; one?: boolean }) {
  const edit = edits(props.desk, () => props.rows);
  return (
    <If when={props.rows.length}>
      <Group title={props.one ? spreadTitle() : L("Machine priority", "机器优先级")} foot={priorityHint(props.desk)}>
        <Each of={props.rows} key={(r) => r.host}>{(r) => <Row title={props.one ? L("Priority", "优先级") : r().host} lines={2} end={<Priority row={r()} edit={edit} />} />}</Each>
        <DraftBar id="priority" draft={edit.priority} />
      </Group>
      <Group title={props.one ? undefined : L("Machine tags", "机器标签")} foot={tagsHint()}>
        <Each of={props.rows} key={(r) => r.host}>{(r) => (
          <V style={{ paddingHorizontal: 16 }}>
            <Tags row={r()} edit={edit} name={!props.one} />
            <If when={abilities(r()).length}><T t="foot" c={colors.muted} style={{ paddingBottom: 8 }}>{L("Found: ", "已认出：") + abilities(r()).join(L(", ", "、"))}</T></If>
          </V>
        )}</Each>
        <DraftBar id="tags" draft={edit.tags} problem={edit.problem()} />
      </Group>
    </If>
  );
}

const spreadTitle = () => L("Assign tasks", "分配任务");
export function SettingsError(props: { desk: Desk }) {
  const st = props.desk.settings;
  return <If when={st.error() && !st.error().includes("404")}>
    <H testID="spread-error" gap={8}><T t="subh" c={colors.warn} style={{ flex: 1 }}>{st.error()}</T>
      <If when={!st.view()}><Button label={L("Try again", "重试")} onPress={st.load} /></If>
    </H>
  </If>;
}
function Defaults(props: { desk: Desk; close?: () => void }) {
  const st = props.desk.settings;
  return (
    <If when={st.view()} else={<If when={!st.error()}><T c={colors.muted}>{loading()}</T></If>}>
      {(v) => (
        <Group testID="spread" title={props.desk.wide() ? spreadTitle() : undefined} foot={props.desk.wide() ? priorityHint(props.desk) : undefined}>
          <If when={v().options.clis.length}>
            <Row title={v().effective.models ? L("Task models", "任务模型") : L("Runners", "运行器")} end={<View style={{ maxWidth: "72%" }}><RunnerPick hideLabel view={v()} area="general" own={v().effective.clis ?? null} save={st.save} /></View>} />
          </If>
          <GlobalCapacity desk={props.desk} />
          <If when={v().effective.execution}>
            <Row testID="advanced-from-machines" title={L("Advanced settings", "高级设置")} go onPress={() => { props.close?.(); props.desk.openSettings("advanced"); }} />
          </If>
        </Group>
      )}
    </If>
  );
}

function Segments(props: { n: number; pct: number; small?: boolean }) {
  const count = () => Math.max(1, Math.min(props.small ? 12 : 32, props.n));
  return (
    <H gap={3} style={{ flex: 1 }}>
      <Each of={Array.from({ length: count() }, (_, i) => i)} key={(i) => i}>{(i) => (
        <View style={{ flex: 1, height: props.small ? 8 : 12, ...well(), borderRadius: 3, overflow: "hidden" }}>
          <View style={{ height: "100%", width: `${Math.max(0, Math.min(100, props.pct * count() - 100 * i()))}%`, backgroundColor: props.pct >= 90 && !props.small ? colors.warn : colors.text }} />
        </View>
      )}</Each>
    </H>
  );
}

export function ResourceBar(props: { pct?: number; label: string; warn?: boolean }) {
  return <If when={props.pct != null} else={<View style={{ height: 6 }} />}><Meter pct={props.pct!} label={props.label} tone={props.warn || props.pct! >= 90 ? "warn" : undefined} /></If>;
}
export const used = (free?: number) => free == null ? undefined : 100 - free;
const percent = (n?: number) => n == null ? "—" : `${n}%`;
function Gauge(props: { title: string; pct?: number; value: string; warn?: boolean }) {
  return (
    <H gap={12} style={{ minHeight: 22 }}>
      <T t="subh" c={colors.muted} style={{ width: (dense() ? 56 : 70) * Math.max(1, fontScale()) }}>{props.title}</T>
      <V style={{ flex: 1 }}><ResourceBar pct={props.pct} warn={props.warn} label={`${props.title} ${percent(props.pct)}`} /></V>
      <T t="subh" num w={500} c={props.warn ? colors.warn : undefined} align="right" style={{ minWidth: 84 }}>{props.value}</T>
    </H>
  );
}

export const load = (h: Machine) => h.stats?.loadRatio == null && h.stats?.cpuBusyPct == null ? undefined : loadOf(h);
const freeDisk = (n?: number) => n == null ? "—" : L(`${n} GB free`, `剩 ${n} GB`);
const loadText = (h: Machine) => L(`Load ${percent(load(h))}`, `负载 ${percent(load(h))}`);
export const lowMemory = (h: Machine) => (h.stats?.memFreePct ?? 100) < 10;
export const lowDisk = (h: Machine) => (h.stats?.diskFreeGB ?? 100) < 10;
const diskLeft = (h: Machine) => lowDisk(h) ? L(`Only ${h.stats!.diskFreeGB} GB free`, `磁盘只剩 ${h.stats!.diskFreeGB} GB`) : L(`${h.stats?.diskFreeGB} GB free`, `磁盘剩 ${h.stats?.diskFreeGB} GB`);
/** What runs short and has no figure on the card: a phone's shows load and disk, or neither on a machine that takes no tasks. */
const tight = (h: Machine) => [
  h.worker_disabled && (load(h) ?? 0) >= 90 ? loadText(h) : "",
  lowMemory(h) ? L(`Only ${h.stats!.memFreePct}% memory free`, `内存只剩 ${h.stats!.memFreePct}%`) : "",
  h.worker_disabled && lowDisk(h) ? diskLeft(h) : "",
].filter(Boolean).join(L(", ", "，"));

export function Press(props: { testID: string; label: string; onPress: () => void; children: JSX.Element }) {
  return <View role="button" testID={props.testID} accessibilityLabel={props.label} onPress={props.onPress} hoverStyle={hovered()} activeStyle={{ backgroundColor: colors.wash }}
    focusStyle={focusRing(-3)} style={{ transitionProperty: "background-color", transitionDuration: duration.quick }}>{props.children}</View>;
}
function Overview(props: { desk: Desk; h: Machine; first: boolean }) {
  const h = () => props.h, wide = props.desk.wide, mem = () => used(h().stats?.memFreePct), disk = () => h().stats?.diskFreeGB;
  const hardware = () => [system(h()), cores(h().stats?.cores)].filter(Boolean).join(" · ");
  const open = () => props.desk.open({ name: "host", host: h().host });
  return (
    <If when={wide() || !h().worker_disabled} else={
      <Row testID={`machine-open-${h().host}`} minHeight={72} go onPress={open} label={[h().host, h().primary && L("Primary", "主控机"), idle(h())].filter(Boolean).join(L(", ", "，"))}
        title={<H gap={8}><T t="title3" w={700} style={{ flexShrink: 1 }} lines={1}>{h().host}</T><If when={h().primary}><PrimaryBadge host={h().host} /></If></H>} sub={idle(h())} />
    }>
    <Press testID={`machine-open-${h().host}`} label={`${h().host}, ${hardware()}, ${loadText(h())}`} onPress={open}>
      <V gap={wide() ? 0 : 10} style={{ paddingHorizontal: wide() ? 18 : 16, paddingTop: wide() ? 16 : 14, paddingBottom: wide() ? 10 : 16 }}>
        <H gap={8}>
          <T t={dense() ? "title2" : "title3"} w={700} style={{ flexShrink: 1 }} lines={1}>{h().host}</T>
          <If when={h().primary}><PrimaryBadge host={h().host} /></If>
          <If when={wide()} else={<><View style={{ flex: 1 }} /><View style={{ marginRight: -4, opacity: 0.7 }}><Icon name="chevron" size={16} weight={2.4} tint={colors.muted} /></View></>}>
            <If when={props.first}><T t="subh" c={colors.muted} align="right" style={{ flex: 1 }}>{L("First in line", "先接任务")}</T></If>
          </If>
        </H>
        <If when={wide()}><T t="subh" lines={1} c={colors.muted}>{hardware() || L("Online", "在线")}</T></If>
        <H gap={6} style={{ alignItems: "baseline", marginTop: wide() ? 8 : 0, flexWrap: "wrap" }}>
          <T num w={700} style={{ fontSize: wide() ? 34 : 38, lineHeight: 42, letterSpacing: -1 }}>{load(h()) ?? "—"}<T t="title3" w={600}>{load(h()) != null ? "%" : ""}</T></T>
          <T t="subh" c={colors.muted}>{join([L("load", "负载"), wide() ? "" : cores(h().stats?.cores)])}</T>
          <If when={!wide() && disk() != null}><T t="subh" num c={lowDisk(h()) ? colors.warn : colors.muted} align="right" style={{ flexGrow: 1 }}>{diskLeft(h())}</T></If>
        </H>
        <If when={wide()} else={<If when={load(h()) != null}><H style={{ height: 12 }}><Segments n={h().stats?.cores ?? 1} pct={load(h())!} /></H></If>}>
          <V style={{ paddingTop: 6, paddingBottom: 10 }}><ResourceBar pct={load(h())} label={loadText(h())} /></V>
          <Gauge title={L("Memory", "内存")} pct={mem()} warn={lowMemory(h())} value={mem() == null ? "—" : L(`${mem()}% used`, `已用 ${mem()}%`)} />
          <Gauge title={L("Disk", "磁盘")} pct={used(h().stats?.diskFreePct)} warn={lowDisk(h())} value={freeDisk(disk())} />
        </If>
      </V>
    </Press>
    </If>
  );
}

export function Running(props: { desk: Desk; h: Machine; detail?: boolean; now: number }) {
  const wide = props.desk.wide, mine = () => props.h.running ?? [];
  const large = () => props.detail && !dense();
  return (
    <V style={wide() && !props.detail ? { ...well(), borderRadius: corner.item, marginHorizontal: 10, marginBottom: 8, overflow: "hidden" } : undefined}>
      <If when={!mine().length}><Row title={idle(props.h)} lines={0} minHeight={48} /></If>
      <Each of={mine()} key={(t) => t.id}>{(t) => {
        const a = () => t().activity, line = () => activityLine(a(), props.now), quiet = () => line()?.quiet;
        const step = () => quiet() && props.detail ? line()!.text : doing(a(), props.now);
        return (
          <Row testID={`machine-task-${t().id}`} minHeight={large() ? 76 : wide() ? 48 : 62} onPress={() => props.desk.open({ name: "task", id: t().id })}
            lead={<Ring size={large() ? 26 : dense() ? 16 : 20} />}
            title={<T t={large() ? "title3" : "row"} w={props.detail || wide() ? 600 : 500} lines={props.detail ? undefined : 2}>{t().title}</T>}
            sub={(!wide() || props.detail) && step() ? <Live testID={`machine-step-${t().id}`} lines={props.detail ? 0 : 1} c={quiet() ? colors.warn : colors.muted}>{step()}</Live> : undefined}
            trail={since(t().started, new Date(props.now).toISOString())} />
        );
      }}</Each>
    </V>
  );
}

const factHeight = () => dense() ? 32 : 52;
function Fact(props: { title: string; testID?: string; children: JSX.Element }) {
  return <H testID={props.testID} gap={8} style={{ minHeight: factHeight() }}>
    <RowLine /><T t="row" style={{ flexGrow: 1 }}>{props.title}</T>{props.children}
  </H>;
}

const hasCapacity = (h: Machine) => h.slots != null || h.free != null;
export function Slots(props: { h: Machine; align?: boolean }) {
  const h = () => props.h;
  return (
    <If when={hasCapacity(h())} else={<If when={props.align}><View style={{ height: factHeight() }} /></If>}>
      <Fact title={L("Running", "同时在做")} testID={`slots-${h().host}`}>
        <If when={h().free != null}><T t="subh" c={colors.muted} num>{L(`${h().free} free`, `还能接 ${h().free} 件`)}</T></If>
        <If when={h().slots}>
          <V style={{ width: Math.min(60, h().slots! * 15) }}><Segments small n={h().slots!} pct={100 * busy(h()) / h().slots!} /></V>
          <T t="row" num>{`${busy(h())} / ${h().slots}`}</T>
        </If>
      </Fact>
      <If when={capacityReason(h()) && h().capacity?.reason !== "full" && !h().worker_disabled}>
        <T t="subh" c={colors.muted} style={{ paddingBottom: 6 }}>{capacityReason(h())}</T>
      </If>
    </If>
  );
}
function Runner(props: { h: Machine; cli: string; now: number }) {
  const q = computed(() => quota([props.h], props.cli, props.now));
  return (
    <Fact title={cliName(props.cli)} testID={`machine-${props.cli}-${props.h.host}`}>
      <If when={q().warning && !q().ok}><T t="subh" num c={colors.warn} style={{ flexShrink: 1 }} lines={1}>{q().warning}</T></If>
      <If when={q().ok}><Icon name="check" size={14} weight={2.5} tint={colors.text} /></If>
      <If when={q().ok || !q().warning}><T t="row" c={q().ok ? colors.text : colors.muted}>{q().short}</T></If>
    </Fact>
  );
}
function Entry(props: { desk: Desk; h: Machine; now: number; edit: Edits; fleet: ReturnType<typeof fleet>; usual?: string }) {
  const h = () => props.h, d = props.desk, f = props.fleet;
  const update = () => updateLine(h(), d.hub.status()?.update?.at, props.now), short = () => d.wide() ? "" : tight(h());
  return (
    <Card testID={`machine-${h().host}`} style={d.wide() ? column : undefined}>
      <Overview desk={d} h={h()} first={f.first() === h().host} />
      <If when={d.wide() || !h().worker_disabled || busy(h())}><Running desk={d} h={h()} now={props.now} /></If>
      <If when={!d.wide() && h().capacity && !h().worker_disabled}><V style={{ paddingHorizontal: 16 }}><Slots h={h()} /></V></If>
      <If when={d.wide()}>
        <V style={{ paddingHorizontal: 18, paddingBottom: 6 }}>
          <If when={!h().worker_disabled}><Slots h={h()} align={f.online().some(hasCapacity)} /></If>
          <MachineCapacity desk={d} name={h().host} h={h()} />
          <Each of={RUNNERS} key={(c) => c}>{(c) => <Runner cli={c()} h={h()} now={props.now} />}</Each>
          <If when={h().worker_disabled ? undefined : f.row(h().host)}>{(r) => <>
            <Tags row={r()} edit={props.edit} />
            <Fact title={L("Priority", "优先级")}><Priority row={r()} edit={props.edit} /></Fact>
          </>}</If>
        </V>
      </If>
      <If when={short() || update() || (props.usual && h().rev && h().rev !== props.usual)}>
        <V gap={6} style={{ paddingHorizontal: 16, paddingBottom: 12 }}>
          <If when={short()}><T t="subh" c={colors.warn} testID={`machine-tight-${h().host}`}>{short()}</T></If>
          <If when={update()} else={<If when={props.usual && h().rev && h().rev !== props.usual}>
            <T t="subh" c={colors.warn} testID={`machine-version-${h().host}`}>{L("Runs different code. Update all machines to match.", "版本和其他机器不一致，更新所有机器即可统一。")}</T>
          </If>}>
            {(u) => <T t="subh" testID={`machine-update-${h().host}`} c={u().tone === "bad" ? colors.warn : colors.muted}>{u().text}</T>}
          </If>
        </V>
      </If>
    </Card>
  );
}

const column = { flexBasis: 264, flexGrow: 1, flexShrink: 1, minWidth: 0 };
export const offlineSince = (seen?: string) => seen ? L(`Last seen ${ago(new Date(seen).toISOString())}`, `最后在线 ${ago(new Date(seen).toISOString())}`) : L("Offline", "离线");
function Away(props: { r: HostRow; desk: Desk; edit: Edits; editable: boolean }) {
  const r = () => props.r;
  return (
    <V testID={`machine-offline-${r().host}`} style={{ borderRadius: corner.card, overflow: "hidden", ...(props.desk.wide() ? { borderWidth: 1, borderColor: colors.line } : well()) }}>
      <If when={props.desk.wide()} else={
        <Row icon="offline" iconTint={colors.muted} c={colors.muted} w={600} title={r().host} sub={r().seen ? offlineSince(r().seen) : undefined} trail={join([L("Offline", "离线"), system(r(), false)])} end={r().primary ? <PrimaryBadge host={r().host} /> : undefined} />
      }>
        <V style={{ paddingHorizontal: 18, paddingTop: 16, paddingBottom: 6 }}>
          <H gap={8}><T t="title2" c={colors.muted} lines={1} style={{ flexShrink: 1 }}>{r().host}</T><If when={r().primary}><PrimaryBadge host={r().host} /></If></H>
          <T t="subh" c={colors.muted}>{system(r())}</T>
          <T t="large" c={colors.muted} style={{ marginTop: 8 }}>{L("Offline", "离线")}</T>
          <T t="row" c={colors.muted} style={{ paddingBottom: 12 }}>{r().seen ? offlineSince(r().seen) : L("No new tasks until it’s back", "回来之前不会派任务给它")}</T>
          <If when={props.editable}>
            <MachineCapacity desk={props.desk} name={r().host} />
            <Tags row={r()} edit={props.edit} />
            <Fact title={L("Priority", "优先级")}><Priority row={r()} edit={props.edit} /></Fact>
          </If>
        </V>
      </If>
    </V>
  );
}

const quotaTitle = () => L("Accounts and quota", "账号与额度");
function Quota(props: { hosts: Machine[]; now: number; onPress: () => void; testID: string }) {
  const list = () => RUNNERS.map((cli) => ({ cli, ...quota(props.hosts, cli, props.now) }));
  return (
    <Group title={quotaTitle()} testID="quota">
      <Press label={list().map((x) => `${cliName(x.cli)} ${x.note}`).join(", ")} testID={props.testID} onPress={props.onPress}>
        <H style={{ paddingVertical: 13, alignItems: "stretch" }}>
          <Each of={list()} key={(x) => x.cli}>{(x, i) => (
            <V testID={`quota-${x().cli}`} gap={4} style={{ flex: x().cli === "claude" ? 1.25 : x().cli === "agy" ? 1.15 : 1, paddingLeft: windowSize().width < 360 ? 8 : 12, paddingRight: 6, borderLeftWidth: i() ? 1 : 0, borderColor: colors.line }}>
              <T t="subh" w={600}>{cliName(x().cli)}</T>
              <T t="foot" num c={colors.muted}>{x().ok ? L(`${x().ok} usable`, `${x().ok} 个可用`) : x().warning ? L("None usable", "暂无可用") : x().short}</T>
              <If when={x().bestLeft !== null && !x().warning}>
                <T t="cap" num c={x().bestLeft! <= 20 ? colors.warn : colors.muted}>
                  {`${L(`${x().bestLeft}% left`, `剩 ${x().bestLeft}%`)}${x().resetIn ? ` · ${x().resetIn}` : ""}`}
                </T>
              </If>
              <If when={x().warning}><T t="foot" num c={colors.warn}>{x().warning}</T></If>
            </V>
          )}</Each>
          <View style={{ justifyContent: "center", paddingRight: 10, opacity: 0.7 }}><Icon name="chevron" size={16} weight={2.4} tint={colors.muted} /></View>
        </H>
      </Press>
    </Group>
  );
}

function Accounts(props: { desk: Desk; hosts: Machine[]; now: number }) {
  const manage = () => props.desk.openSettings("claude");
  // Keep conflicting reports separate, even when machines share a login.
  const rows = computed(() => {
    const result = new Map<string, { cli: string; account: string; hosts: string[]; state: string; warn: boolean; quotas: { quota?: AccountQuota }[] }>();
    for (const cli of RUNNERS) for (const h of props.hosts) for (const a of h.accounts ?? []) {
      if (a.cli !== cli) continue;
      const state = stateOf(a, props.now);
      const key = JSON.stringify([cli, a.name, a.identity, a.label, state, a.until, !!a.active]);
      const row = result.get(key) ?? { cli, hosts: [], quotas: [], account: a.name === "default" && !a.label ? cli === "claude" ? L("Default", "默认") : L("Local login", "各机器自己的登录") : privName(accountTitle(a)),
        state: a.active && state === "ok" ? L("In use", "使用中") : accountState(a, props.now), warn: state === "cooldown" || state === "login" };
      row.hosts.push(h.host);
      if (a.quota && state !== "off") row.quotas.push({ quota: a.quota });
      result.set(key, row);
    }
    return [...result.entries()];
  });
  return (
    <If when={props.desk.wide()} else={<Quota hosts={props.hosts} now={props.now} testID="manage-accounts" onPress={manage} />}>
      <V gap={8} testID="quota">
        <H style={{ justifyContent: "space-between", alignItems: "center" }}>
          <T t="subh" w={600} header style={{ fontSize: 13.5, lineHeight: 20 }}>{quotaTitle()}</T>
          <Button variant="ghost" size={dense() ? "sm" : "md"} testID="manage-accounts" label={L("Manage accounts", "管理账号")} onPress={manage} />
        </H>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
          <Each of={rows()} key={([key]) => key}>{(item) => {
            const x = () => item()[1];
            const best = () => pickBestQuota(x().quotas);
            return (
              <Card style={{ flexBasis: 340, flexGrow: 1, flexShrink: 1, minWidth: 0 }}>
                <V gap={2} style={{ paddingHorizontal: 16, paddingVertical: 13 }}>
                  <H gap={8} style={{ justifyContent: "space-between", alignItems: "center" }}>
                    <H gap={8} style={{ flexShrink: 1, minWidth: 0 }}>
                      <ModelIcon cli={x().cli} size={18} />
                      <T t="row" w={600} lines={1}>{cliName(x().cli)}</T>
                      <T t="subh" c={colors.muted} lines={1} style={{ flexShrink: 1 }}>{x().account}</T>
                    </H>
                    <T t="subh" num c={x().warn ? colors.warn : colors.muted} align="right" lines={1} style={{ flexShrink: 0 }}>{x().state}</T>
                  </H>
                  <T t="cap" c={colors.muted} lines={1} style={{ paddingLeft: 26 }}>{x().hosts.join(L(", ", "、"))}</T>
                  <If when={best()?.windows.length}>
                    <QuotaCompact quota={best()} now={props.now} />
                  </If>
                </V>
              </Card>
            );
          }}</Each>
        </View>
        <If when={RUNNERS.some((cli) => !rows().some(([, x]) => x.cli === cli))}>
          <Group>
            <Each of={RUNNERS.filter((cli) => !rows().some(([, x]) => x.cli === cli))} key={(cli) => cli}>{(cli) => (
              <Row title={cliName(cli())} testID={`quota-${cli()}`} sub={quota(props.hosts, cli(), props.now).note} subLines={0} />
            )}</Each>
          </Group>
        </If>
      </V>
    </If>
  );
}

function Join() {
  const open = signal(false), title = () => L("Add a machine", "添加机器");
  return <>
    <Group><Row testID="join-machine" icon="plus" title={title()} go onPress={() => open.set(true)} /></Group>
    <Panel testID="join" open={open()} title={title()} onClose={() => open.set(false)}>
      <T>{L("Run the command on the new machine. Enter your Noob address and sign in.", "在新机器上运行对应的命令，输入你的 Noob 地址并登录。")}</T>
      <V gap={8}><T t="head">{L("macOS or Linux", "macOS 或 Linux")}</T><Code>curl -fsSL https://raw.githubusercontent.com/LVtomatoJ/noob/main/install.sh | bash</Code></V>
      <V gap={8}><T t="head">Windows PowerShell</T><Code>irm https://raw.githubusercontent.com/LVtomatoJ/noob/main/install.ps1 | iex</Code></V>
      <V gap={8}><T t="head">{L("Already installed", "已安装 Noob")}</T><Code>noob init</Code></V>
    </Panel>
  </>;
}

export function MachinesPage(props: { desk: Desk }) {
  const d = props.desk, s = d.hub.status, f = fleet(d), edit = edits(d, f.known);
  const now = localClock(), panel = signal(false);
  d.settings.load();
  const update = () => (now(), d.fleetUpdate.line());
  const updateTitle = () => update()?.busy ? L("Updating…", "正在更新…") : L("Update all machines", "更新所有机器");
  const off = () => f.offline().length ? L(`${f.offline().length} offline`, `${f.offline().length} 台离线`) : "";
  const heading = () => s() ? join([L(`${f.online().length} online`, `${f.online().length} 台在线`), d.wide() ? off() : ""]) : loading();
  const next = () => f.first() ? L(`${f.first()} takes new tasks first`, `新任务先给 ${f.first()}`) : "";
  const room = () => f.free() == null ? "" : L(`room for ${f.free()} more`, `还能再接 ${f.free()} 件`);
  const running = () => f.running() ? L(`${f.running()} ${f.running() === 1 ? "task" : "tasks"} running`, `${f.running()} 件在做`) : "";
  const usual = computed(() => usualRev(f.online()));
  const last = () => s()?.hub?.seen ? ago(new Date(s()!.hub!.seen!).toISOString()) : "";
  return (
    <Screen testID="machines" title={L("Machines", "执行节点")} head="huge" heading={heading()} sub={!d.wide() ? join([off(), running(), room()]) : undefined} width={1160} gap={d.wide() ? 18 : 14}
      actions={<>
        <If when={!d.wide() && (d.settings.view() || !d.settings.error().includes("404"))}><BarButton icon="sliders" label={spreadTitle()} testID="assign" onPress={() => panel.set(true)} /></If>
        <BarButton icon="refresh" text={d.wide() ? updateTitle() : undefined} label={updateTitle()} testID="machines-update" disabled={!s() || update()?.busy} onPress={d.fleetUpdate.run} />
        <If when={d.wide()}><BarButton icon="compose" primary text={L("Hand over a job", "交代一件事")} label={L("Hand over a job", "交代一件事")} onPress={() => d.ask()} /></If>
      </>}>
      <If when={d.wide()}>
        <V gap={2}>
          <T t="huge" header style={{ fontSize: 40, lineHeight: 48, letterSpacing: -1 }}>{heading()}</T>
          <If when={s()}><T c={colors.muted} num>{join([running(), room(), next()])}</T></If>
        </V>
      </If>
      <If when={update()}>{(u) => <H gap={8} testID="machines-update-line">
        <If when={u().busy}><Ring size={16} /></If><T t="subh" style={{ flex: 1 }} c={u().tone === "bad" ? colors.warn : colors.muted}>{u().text}</T>
      </H>}</If>
      <If when={f.lost()}>
        <T testID="machines-lost" t="subh" c={colors.warn}>{L(`The primary is offline${last() ? ` (last seen ${last()})` : ""}. This is what it last reported. New work and automations wait until it’s back.`, `主控机离线${last() ? `（最后在线：${last()}）` : ""}。下面是它最后一次上报的情况，自动化和新任务要等它回来。`)}</T>
      </If>
      <SettingsError desk={d} />
      <If when={s() && !f.online().length && !f.offline().length}>
        <T c={colors.muted}>{L("No machine has reported yet. One shows here once its service is running.", "还没有机器上报。机器装好并启动服务后会出现在这里。")}</T>
      </If>
      <V testID="machine-list" gap={14} style={d.wide() ? { flexDirection: "row", alignItems: "flex-start", flexWrap: "wrap" } : undefined}>
        <Each of={f.online()} key={(h) => h.host}>{(h) => <Entry desk={d} h={h()} fleet={f} now={now()} edit={edit} usual={usual()} />}</Each>
        <If when={d.wide() || f.offline().length}><V gap={18} style={d.wide() ? column : undefined}>
          <Each of={f.offline()} key={(r) => r.host}>{(r) => <Away r={r()} desk={d} edit={edit} editable={!!f.row(r().host)} />}</Each>
          <If when={d.wide()}><Defaults desk={d} /></If>
        </V></If>
      </V>
      <If when={d.wide()}><Saves edit={edit} /></If>
      <If when={f.online().length}><Accounts desk={d} hosts={f.online()} now={now()} /></If>
      <If when={!d.wide()}>
        <Panel testID="assign-panel" fields open={panel()} title={spreadTitle()} onClose={() => panel.set(false)}>
          <SettingsError desk={d} /><Defaults desk={d} close={() => panel.set(false)} />
          <MachineLimits desk={d} names={f.known().map((r) => r.host)} online={f.online()} />
          <Assignment desk={d} rows={f.assignable()} />
        </Panel>
      </If>
      <Join />
    </Screen>
  );
}
