// 执行节点: the machines work runs on, what each does and still has in quota, and how work is spread over them.
import { cleanup, signal, Text, View } from "nsh";
import type { JSX, Signal } from "nsh";
import { Input } from "nsh/base";
import { type Desk, keepsWriting } from "../desk";
import { cliName, type HostInfo, loadOf, osOf, patches, updateLine } from "../hub";
import { L } from "../i18n";
import { ago, Block, clock, Empty, fieldHover, fieldLook, Head, Line, linkColor, Page, PrimaryBadge, RunnerPick, since } from "../parts";
import { Badge, Button, colors, controlFont, fieldFocus, Icon, Indicator, NumberField, SettingsGroup, SettingsItem, size, Spinner, touch } from "../ui";

/** The programs that do the work, in the order they are listed everywhere. */
const RUNNERS = ["claude", "codex", "agy"];
const OS: Record<string, string> = { macos: "macOS", linux: "Linux", windows: "Windows" };
/** A machine as the settings know it, online or not. */
type HostRow = { host: string; priority: number; primary?: boolean; tags?: string[]; caps?: string[] };
/** `worker_disabled`: its heartbeat says it schedules and judges but takes no tasks. */
type Machine = HostInfo & { worker_disabled?: boolean };
/** Part of a line; quiet unless it has a colour. */
type Words = { text: string; color?: string };
type Account = NonNullable<HostInfo["accounts"]>[number];

/** What a machine can do besides its OS and CLIs: every tag it reported, detected or the owner's. */
const abilities = (h: { caps?: string[] }) => (h.caps ?? []).filter((c) => !/^(host|arch|cli|os):/.test(c));
const osName = (h: { caps?: string[] }) => { const os = osOf({ caps: h.caps ?? [] } as HostInfo); return OS[os] ?? os; };
/** An account's name as Settings › AI accounts shows it (`accountTitle` in App.tsx). */
const accountTitle = (a: Account) => a.label || (a.name !== "default" && a.name !== "api" ? a.name
  : a.cli === "claude" ? (a.name === "api" ? "claude-api" : "claude") : a.cli === "agy" ? "antigravity" : a.cli);
/** Heartbeats lag: a cooldown that is over by the clock is over. */
const stateOf = (a: Account, now: number) => (a.state === "cooldown" && a.until && Date.parse(a.until) <= now ? "ok" : a.state);
const backAt = (until?: string) => (until ? L(`, back at ${clock(until)}`, `，${clock(until)} 恢复`) : "");
const accountState = (a: Account, now: number): Words => ({
  ok: { text: L("usable", "可用") }, cooldown: { text: L("out of quota", "额度用完") + backAt(a.until), color: colors.warn },
  login: { text: L("needs signing in", "需要登录"), color: colors.danger }, off: { text: L("paused", "已暂停"), color: colors.faint },
} as Record<string, Words>)[stateOf(a, now)] ?? { text: a.state };

/** One runner's accounts over all machines in a line, each counted once: by its email, a shared Claude account by its
 *  name, any other login by its machine. One that works on some machine works; paused ones are left out. */
function quota(hosts: HostInfo[], cli: string, now: number): Words[] {
  const best = new Map<string, { state: string; until?: string }>();
  const rank = ["ok", "cooldown", "login"];
  for (const h of hosts) for (const a of h.accounts ?? []) {
    const state = stateOf(a, now), key = a.identity?.includes("@") ? a.identity : cli === "claude" ? a.name : `${h.host}/${a.name}`, was = best.get(key);
    if (a.cli !== cli || state === "off") continue;
    if (!was || rank.indexOf(state) < rank.indexOf(was.state) || (state === was.state && (a.until ?? "") < (was.until ?? ""))) best.set(key, { state, until: a.until });
  }
  const of = (state: string) => [...best.values()].filter((a) => a.state === state);
  const ok = of("ok").length, cooling = of("cooldown").length, login = of("login").length;
  const next = of("cooldown").map((a) => a.until ?? "").filter(Boolean).sort()[0];
  const out: Words[] = [];
  if (ok) out.push({ text: L(`${ok} ${ok === 1 ? "account" : "accounts"} usable`, `${ok} 个账号可用`), color: colors.text });
  if (cooling) out.push({ text: L(`${cooling} out of quota`, `${cooling} 个额度用完`) + (next && cooling > 1 ? L(`, the first back at ${clock(next)}`, `，最早 ${clock(next)} 恢复`) : backAt(next)), color: ok ? colors.muted : colors.warn });
  if (login) out.push({ text: L(`${login} ${login === 1 ? "needs" : "need"} signing in`, `${login} 个需要登录`), color: colors.danger });
  if (!out.length) out.push({ text: hosts.some((h) => h.clis?.includes(cli) || h.accounts?.some((a) => a.cli === cli)) ? L("No account in use", "没有启用的账号") : L("Not on any machine that is online", "在线的机器都没装"), color: colors.faint });
  return out;
}
/** The code most machines run; the primary's when it is a draw. Hashes only: which one is newer cannot be told from here. */
function usualRev(hosts: HostInfo[]): string | undefined {
  const count = (h: HostInfo) => hosts.filter((x) => x.rev === h.rev).length;
  return hosts.filter((h) => h.rev).sort((a, b) => count(b) - count(a) || Number(!!b.primary) - Number(!!a.primary))[0]?.rev;
}

/** One fact about a machine or a runner: its name, then what there is to say, wrapping under itself. */
function Fact(props: { label: string; testID?: string; say?: Words[]; children?: JSX.Element }) {
  return (
    <View testID={props.testID} style={{ flexDirection: "row", gap: 12 }}>
      <Text style={{ width: 76, flexShrink: 0, fontSize: 13, lineHeight: 20, color: colors.faint }}>{props.label}</Text>
      <View style={{ flex: 1, minWidth: 0, gap: touch ? 12 : 0 }}>
        <If when={props.say}>
          <Text style={{ fontSize: 13, lineHeight: 20, color: colors.faint }}>
            <Each of={props.say ?? []}>{(w, i) => <Text style={{ color: w().color ?? colors.muted }}>{(i() ? " · " : "") + w().text}</Text>}</Each>
          </Text>
        </If>
        {props.children}
      </View>
    </View>
  );
}

/** A machine that is online: its line opens its page; under it what it runs, its runners, and whatever is not as it should be. */
function MachineEntry(props: { desk: Desk; host: Machine; now: number; usual?: string }) {
  const d = props.desk, h = () => props.host;
  const update = () => updateLine(h(), d.hub.status()?.update?.at, props.now);
  const disk = () => h().stats?.diskFreeGB, memory = () => h().stats?.memFreePct;
  const tight = () => [
    loadOf(h()) >= 90 ? L(`Load ${loadOf(h())}%`, `负载 ${loadOf(h())}%`) : "",
    (memory() ?? 100) < 10 ? L(`${memory()}% memory free`, `内存只剩 ${memory()}%`) : "",
    (disk() ?? 100) < 10 ? L(`${disk()} GB disk free`, `磁盘只剩 ${disk()} GB`) : "",
  ].filter(Boolean);
  const runners = () => RUNNERS.filter((c) => h().accounts?.some((a) => a.cli === c) || h().clis?.includes(c));
  return (
    <View testID={`machine-${h().host}`} style={{ gap: 2 }}>
      <Line testID={`machine-open-${h().host}`} title={h().host} mark={<Indicator status="online" />} onPress={() => d.open({ name: "host", host: h().host })}
        detail={[osName(h()), L(`load ${loadOf(h())}%`, `负载 ${loadOf(h())}%`), disk() != null ? L(`${disk()} GB free`, `磁盘剩 ${disk()} GB`) : "", h().rev ? L(`version ${h().rev!.slice(0, 7)}`, `版本 ${h().rev!.slice(0, 7)}`) : ""].filter(Boolean).join(" · ")}
        aside={<View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}><If when={h().primary}><PrimaryBadge host={h().host} /></If><Icon name="chevron" size={15} tint={colors.faint} /></View>} />
      <View style={{ gap: 4, paddingLeft: 20 }}>
        <If when={tight().length}><Fact label={L("Resources", "资源")} testID={`machine-tight-${h().host}`} say={[{ text: tight().join(" · "), color: colors.warn }]} /></If>
        <If when={update()} else={
          <If when={h().rev && props.usual && h().rev !== props.usual}>
            <Fact label={L("Version", "版本")} testID={`machine-version-${h().host}`} say={[{ text: L("Runs other code than the rest; update all machines to match them", "和其他机器不一致，更新所有机器即可统一"), color: colors.warn }]} />
          </If>
        }>
          {(u) => <Fact label={L("Update", "更新")} testID={`machine-update-${h().host}`} say={[{ text: u().text, color: u().tone === "bad" ? colors.danger : colors.muted }]} />}
        </If>
        <Fact label={L("Now", "正在做")} say={h().running?.length ? undefined : [{ text: h().worker_disabled ? L("Schedules and judges only, takes no tasks", "只负责调度和判断，不接任务") : L("Idle", "空闲") }]}>
          <Each of={h().running ?? []} key={(t) => t.id}>
            {(t) => (
              <View role="link" testID={`machine-task-${t().id}`} accessibilityLabel={`${t().id} ${t().title}`} hitSlop={touch ? 6 : 2} onPress={() => d.open({ name: "task", id: t().id })}
                hoverStyle={{ opacity: 0.8 }} style={{ flexDirection: "row", alignItems: "baseline", gap: 8 }}>
                <Text style={{ flexShrink: 1, minWidth: 0, fontSize: 13, lineHeight: 20, color: linkColor(), numberOfLines: 1 }}>{t().title}</Text>
                <Text style={{ flexShrink: 0, fontSize: 12.5, color: colors.faint, fontVariant: ["tabular-nums"] }}>{since(t().started)}</Text>
              </View>
            )}
          </Each>
        </Fact>
        <Each of={runners()} key={(c) => c}>
          {(c) => {
            const mine = () => (h().accounts ?? []).filter((a) => a.cli === c());
            const named = (a: Account) => (mine().length > 1 || a.label ? `${accountTitle(a)} ` : "");
            return <Fact label={cliName(c())} testID={`machine-${c()}-${h().host}`} say={mine().length ? mine().map((a) => { const w = accountState(a, props.now); return { ...w, text: named(a) + w.text }; }) : [{ text: L("installed", "已安装") }]} />;
          }}
        </Each>
        <If when={abilities(h()).length}><Fact label={L("Can do", "能力")} say={abilities(h()).map((text) => ({ text }))} /></If>
      </View>
    </View>
  );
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
  return { of: (host: string): T | undefined => draft()[host], set: (host: string, v: T) => draft.update((all) => ({ ...all, [host]: v })), changed: () => changed().length > 0, busy, failed, save, reset: () => { draft.set({}); failed.set(false); } };
}
function DraftBar(props: { id: string; problem?: string; draft: { changed: () => boolean; busy: () => boolean; failed: () => boolean; save: () => unknown; reset: () => void } }) {
  return (
    <If when={props.draft.changed() || props.problem}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 14, paddingVertical: 11 }}>
        <Text style={{ flex: 1, minWidth: 0, fontSize: 13, lineHeight: 18, color: colors.danger }}>{props.problem || (props.draft.failed() ? L("Not saved, try again", "没有保存，请重试") : "")}</Text>
        <Button testID={`${props.id}-reset`} label={L("Discard", "放弃")} variant="ghost" disabled={props.draft.busy()} onPress={props.draft.reset} />
        <Button testID={`${props.id}-save`} label={L("Save", "保存")} variant="primary" disabled={props.draft.busy() || !!props.problem} onPress={props.draft.save} />
      </View>
    </If>
  );
}

const PRIORITY_MAX = 99; // what the primary keeps either way of 0 (settingsPatch in src/server.ts)
/** Machine priority: higher takes tasks first, 0 is the default, negative only when others can't. */
function HostPriorityRows(props: { desk: Desk; hosts: HostRow[] }) {
  const draft = hostDraft(props.desk, "host_priority", drafts.host_priority, () => props.hosts, (host, v) => props.hosts.find((h) => h.host === host)?.priority !== v, (v) => v);
  return (
    <>
      <Each of={props.hosts} key={(h) => h.host}>
        {(h, i) => (
          <SettingsItem first={i() === 0} style={{ flexDirection: "row", alignItems: "center" }}>
            <Text style={{ flex: 1, minWidth: 0, fontSize: 14.5, color: colors.text, numberOfLines: 1 }}>{h().host}</Text>
            <NumberField testID={`priority-${h().host}`} accessibilityLabel={L(`Task priority of ${h().host}`, `${h().host} 的任务优先级`)} min={-PRIORITY_MAX} max={PRIORITY_MAX}
              value={draft.of(h().host) ?? h().priority} onChange={(v) => { if (Math.abs(v) <= PRIORITY_MAX) draft.set(h().host, v); }} />
          </SettingsItem>
        )}
      </Each>
      <DraftBar id="priority" draft={draft} />
    </>
  );
}
const tagsText = (tags: string[] | undefined) => (tags ?? []).join(", ");
const tagsList = (text: string) => [...new Set(text.split(/[\s,，]+/).map((t) => t.trim().toLowerCase()).filter(Boolean))];
/** The words the primary would drop or change without saying so (`ownerTags` in src/core.ts, settingsPatch in src/server.ts). */
const notTags = (text: string) => tagsList(text).filter((t) => !/^[a-z0-9:._|-]{1,32}$/.test(t) || /^-?(?:host|os|arch|cli):/.test(t));
const TAGS_MAX = 20;
/** Machine tags: what a machine can do that it cannot detect. Tasks name a tag in `requires`, so the scheduler only sends
 *  Android work to a machine tagged android. */
function HostTagRows(props: { desk: Desk; hosts: HostRow[] }) {
  const draft = hostDraft(props.desk, "host_tags", drafts.host_tags, () => props.hosts, (host, v) => tagsText(tagsList(v)) !== tagsText(props.hosts.find((h) => h.host === host)?.tags), tagsList);
  const problem = () => {
    for (const { host } of props.hosts) {
      const text = draft.of(host) ?? "", bad = notTags(text), n = tagsList(text).length;
      if (bad.length) return L(`${host}: “${bad[0]}” cannot be a tag. Use up to 32 of a-z, 0-9 and . _ -; a system or program is not one.`, `${host}：「${bad[0]}」不能当标签。只能用 a-z、0-9 和 . _ -，最多 32 个字符；系统和程序不用写。`);
      if (n > TAGS_MAX) return L(`${host}: at most ${TAGS_MAX} tags, there are ${n}`, `${host}：最多 ${TAGS_MAX} 个标签，现在有 ${n} 个`);
    }
    return "";
  };
  return (
    <>
      <Each of={props.hosts} key={(h) => h.host}>
        {(h, i) => (
          <SettingsItem first={i() === 0} testID={`tags-row-${h().host}`} style={{ gap: 8 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              <Text style={{ fontSize: 14.5, color: colors.text, marginRight: 4 }}>{h().host}</Text>
              <Each of={[osName(h()), ...abilities(h())].filter(Boolean)}>{(t) => <Badge label={t()} variant="neutral" size="sm" />}</Each>
            </View>
            <Input
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect={false}
              testID={`tags-${h().host}`}
              accessibilityLabel={L(`Tags of ${h().host}`, `${h().host} 的标签`)}
              value={draft.of(h().host) ?? tagsText(h().tags)}
              onChange={({ value }) => draft.set(h().host, value)}
              placeholder={L("e.g. android, bench, windows-vm", "例如：android, bench, windows-vm")}
              class="placeholder:text-faint"
              hoverStyle={fieldHover()}
              focusStyle={fieldFocus()}
              style={{ ...fieldLook(), height: size.field, fontSize: controlFont }}
            />
          </SettingsItem>
        )}
      </Each>
      <DraftBar id="tags" draft={draft} problem={problem()} />
    </>
  );
}
const TAGS_HINT = () => L(
  "The marks are what each machine reported. Add what it can't detect, separated by commas; \"-tag\" hides a wrong one. Work that needs a tag only goes to machines that have it.",
  "名字旁边是机器上报的能力。探测不到的在这里补，用逗号分隔；写 \"-标签\" 去掉误判的。需要某个标签的任务，只派给有它的机器。",
);
const PRIORITY_HINT = () => L(
  "The higher number takes work first; the others wait up to 10 minutes for it while it is online and has room. Work that names a machine goes there regardless.",
  "数字大的先接任务；它在线且有余力时，其他机器最多等它 10 分钟。指定了机器的任务不受影响。",
);

/** A setting with its control at the end, or under it where the line is too short. */
function Choice(props: { first?: boolean; label: string; detail?: string; children: JSX.Element }) {
  return (
    <SettingsItem first={props.first} style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center" }}>
      <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: 220, minWidth: 0, gap: 2 }}>
        <Text style={{ fontSize: 14.5, color: colors.text }}>{props.label}</Text>
        <If when={props.detail}><Text style={{ fontSize: 13, lineHeight: 18, color: colors.muted }}>{props.detail}</Text></If>
      </View>
      {props.children}
    </SettingsItem>
  );
}

export function MachinesPage(props: { desk: Desk }) {
  const d = props.desk, s = d.hub.status;
  d.settings.load();
  // quotas come back and updates fall silent by the clock alone: read it again every few seconds, nothing is fetched
  const now = signal(Date.now());
  const timer = setInterval(() => now.set(Date.now()), 5000);
  cleanup(() => clearInterval(timer));
  const e = () => d.settings.view()?.effective;
  // the primary sends this list, so once it is gone the list still calls it online
  const lost = () => s()?.hub?.online === false;
  const online = (): Machine[] => (s()?.hosts ?? []).filter((h) => !(lost() && h.primary));
  const offline = () => {
    const known = new Map([...(s()?.hosts ?? []), ...(e()?.hosts ?? [])].map((h) => [h.host, h] as const));
    for (const h of online()) known.delete(h.host);
    return [...known.values()];
  };
  const running = () => online().reduce((n, h) => n + (h.running?.length ?? 0), 0);
  const update = () => (now(), d.fleetUpdate.line());
  return (
    <Page testID="machines" wide={d.wide()}>
      <View style={{ gap: 12 }}>
        <Head title={L("Machines", "执行节点")}
          detail={s() ? [L(`${online().length} online`, `${online().length} 台在线`), offline().length ? L(`${offline().length} offline`, `${offline().length} 台离线`) : "", running() ? L(`${running()} ${running() === 1 ? "task" : "tasks"} running`, `${running()} 个任务在跑`) : ""].filter(Boolean).join(" · ") : L("Loading…", "读取中…")}
          aside={<Button testID="machines-update" label={update()?.busy ? L("Updating…", "正在更新…") : L("Update all machines", "更新所有机器")} loading={update()?.busy} disabled={update()?.busy || !s()} onPress={d.fleetUpdate.run} />} />
        <If when={update()}>
          {(u) => (
            <View testID="machines-update-line" style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <If when={u().busy}><Spinner size={12} tint={colors.muted} /></If>
              <Text style={{ flexShrink: 1, fontSize: 13, lineHeight: 18, color: u().tone === "bad" ? colors.danger : colors.muted }}>{u().text}</Text>
            </View>
          )}
        </If>
        <If when={lost()}>
          <Text testID="machines-lost" style={{ fontSize: 13.5, lineHeight: 20, color: colors.danger }}>{L(`The primary is offline${s()!.hub!.seen ? ` (last seen ${ago(new Date(s()!.hub!.seen!).toISOString())})` : ""}. This is what it last reported; automations and new work wait until it is back.`, `主控机离线${s()!.hub!.seen ? `（最后在线：${ago(new Date(s()!.hub!.seen!).toISOString())}）` : ""}。下面是它最后一次上报的情况，自动化和新任务要等它回来。`)}</Text>
        </If>
      </View>

      <If when={s()}>
        <View testID="machine-list" style={{ gap: 20 }}>
          <Each of={online()} key={(h) => h.host}>{(h) => <MachineEntry desk={d} host={h()} now={now()} usual={usualRev(online())} />}</Each>
          <If when={offline().length}>
            <View>
              <Each of={offline()} key={(h) => h.host}>
                {(h) => <Line testID={`machine-offline-${h().host}`} dim title={h().host} mark={<Indicator status="idle" />} detail={[L("Offline", "离线"), osName(h()), ...abilities(h())].filter(Boolean).join(" · ")} aside={<If when={h().primary}><PrimaryBadge host={h().host} /></If>} />}
              </Each>
            </View>
          </If>
          <If when={!online().length && !offline().length}><Empty text={L("No machine has reported yet. One shows here once its service is running.", "还没有机器上报。机器装好并启动服务后会出现在这里。")} /></If>
        </View>

        <Block testID="quota" title={L("Accounts and quota", "账号与额度")} aside={<Button size="sm" variant="ghost" testID="manage-accounts" label={L("Manage accounts", "管理账号")} onPress={() => d.openSettings("claude")} />}>
          <View style={{ gap: 6 }}><Each of={RUNNERS}>{(c) => <Fact label={cliName(c())} testID={`quota-${c()}`} say={quota(online(), c(), now())} />}</Each></View>
        </Block>
      </If>

      <Block testID="spread" title={L("How work is spread", "分配任务")}>
        <If when={d.settings.error()}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
            <Text testID="spread-error" style={{ flexShrink: 1, fontSize: 13, lineHeight: 18, color: colors.danger }}>{d.settings.error()}</Text>
            <If when={!e()}><Button size="sm" label={L("Try again", "重试")} onPress={() => d.settings.load()} /></If>
          </View>
        </If>
        <If when={d.settings.view()} else={<If when={!d.settings.error()}><Empty text={L("Loading…", "读取中…")} /></If>}>
          {(v) => (
            <View style={{ gap: 22 }}>
              <SettingsGroup title="">
                <Choice first label={L("Runner for all work", "所有工作用的运行器")} detail={L("A project or an automation can have an order of its own.", "项目和自动化可以另设自己的顺序。")}>
                  <RunnerPick view={v()} area="general" own={v().effective.clis ?? null} save={d.settings.save} />
                </Choice>
                <Choice label={L("Tasks each machine runs at once", "每台机器同时运行的任务数")} detail={v().effective.max_parallel == null ? L("Not set: each machine goes by its processor cores.", "还没设置：各机器按自己的 CPU 核数决定。") : undefined}>
                  <NumberField testID="parallel" accessibilityLabel={L("Tasks each machine runs at once", "每台机器同时运行的任务数")} value={v().effective.max_parallel ?? 2} min={1} max={32}
                    onChange={(n) => { if (n >= 1 && n <= 32 && n !== v().effective.max_parallel) d.settings.save(patches.maxParallel(n)); }} />
                </Choice>
              </SettingsGroup>
              <If when={(v().effective.hosts ?? []).length > 1}>
                <SettingsGroup title={L("Machine priority", "机器优先级")} hint={PRIORITY_HINT()}><HostPriorityRows desk={d} hosts={v().effective.hosts!} /></SettingsGroup>
              </If>
              <If when={(v().effective.hosts ?? []).length}>
                <SettingsGroup title={L("Machine tags", "机器标签")} hint={TAGS_HINT()}><HostTagRows desk={d} hosts={v().effective.hosts!} /></SettingsGroup>
              </If>
            </View>
          )}
        </If>
      </Block>
    </Page>
  );
}
