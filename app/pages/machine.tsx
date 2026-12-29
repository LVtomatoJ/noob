// A machine reports the account it will use. A change made here can be ahead of that report until the next sync.
import { Clipboard, effect, openUrl, signal, windowSize } from "nsh";
import type { Desk } from "../desk";
import { cliName, updateLine } from "../hub";
import { L } from "../i18n";
import { ago, PrimaryBadge, stateText } from "../parts";
import { QuotaCompact } from "../quota-view";
import { accountTitle, withCli } from "../settings/accounts";
import { priv, privName, revealed } from "../settings/parts";
import { Badge, Button, Card, Code, colors, dense, Group, H, IconButton, Row, Screen, T, V } from "../ui";
import { changeHint, MachineCapacity } from "./capacity";
import { type Account, accountState, Assignment, fleet, load, localClock, lowDisk, lowMemory, type Machine, offlineSince, ResourceBar, runners, Running, SettingsError, Slots, stateOf, system, tools, used } from "./machines";

function Resources(props: { h: Machine }) {
  const narrow = () => windowSize().width < 365;
  const stats = () => props.h.stats, memory = () => used(stats()?.memFreePct), disk = () => used(stats()?.diskFreePct);
  const cells = () => [
    { label: L("Load", "负载"), pct: load(props.h), n: load(props.h), unit: "%", sub: stats()?.cores ? L(`${stats()!.cores} cores`, `${stats()!.cores} 核`) : "" },
    { label: L("Memory", "内存"), warn: lowMemory(props.h), pct: memory(), n: memory(), unit: "%", sub: memory() != null ? L("Used", "已用") : "" },
    { label: L("Disk free", "磁盘剩余"), warn: lowDisk(props.h), pct: disk(), n: stats()?.diskFreeGB, unit: " GB", sub: disk() != null ? L(`${disk()}% used`, `已用 ${disk()}%`) : "" },
  ];
  return (
    <Card testID="resources">
      <H style={{ paddingVertical: 15, alignItems: "stretch" }}>
        <Each of={cells()} key={(c) => c.label}>{(c, i) => (
          <V gap={8} style={{ flex: i() === 2 ? 1.16 : 1, paddingHorizontal: narrow() ? 9 : 14, borderLeftWidth: i() ? 1 : 0, borderColor: colors.line }}>
            <T t="subh" c={colors.muted}>{c().label}</T>
            <T t="large" num c={c().warn ? colors.warn : undefined} style={{ lineHeight: 40, letterSpacing: -1, fontSize: String(c().n ?? "").length > 3 ? 22 : narrow() ? 26 : 34 }}>{c().n ?? "—"}<T t="head">{c().n == null ? "" : c().unit}</T></T>
            <ResourceBar pct={c().pct} warn={c().warn} label={`${c().label} ${c().n ?? "—"}${c().n == null ? "" : c().unit}`} />
            <T t="foot" c={colors.muted}>{c().sub}</T>
          </V>
        )}</Each>
      </H>
    </Card>
  );
}

const pinOf = (a: Account) => a.name === "default" || a.name === "api" ? (a.auth ?? "oauth") : a.name;
/** The accounts of one AI program on this machine, as rows of the group they share. */
function Login(props: { desk: Desk; h: Machine; cli: string; now: number }) {
  const cli = () => props.cli, list = () => (props.h.accounts ?? []).filter((a) => a.cli === cli());
  const wanted = signal<string | null>(null), failed = signal(false), old = signal(false);
  const reported = () => list()[0]?.mode ?? "auto";
  effect(() => { if (wanted() && wanted() === reported()) wanted.set(null); });
  const mode = () => wanted() ?? reported();
  const pinned = (a: Account) => mode() !== "auto" && a.state !== "off" && mode() === pinOf(a);
  const stuck = () => mode() !== "auto" && !wanted() && !list().some((a) => a.active);
  const choose = async (next: string) => {
    if (wanted() || old() || reported() === next) return;
    wanted.set(next);
    failed.set(false);
    const r = await props.desk.hub.api("POST", "/api/fleet/auth", { host: props.h.host, cli: cli(), mode: next });
    if (!r.ok && wanted() === next) {
      wanted.set(null);
      if (r.status === 404) old.set(true);
      else failed.set(true);
    }
  };
  const details = (a: Account) => [a.auth === "api" ? "API Key" : L("Subscription", "订阅"), revealed() && a.identity].filter(Boolean).join(" · ");
  return (
    <V testID={`auth-${cli()}`}>
      <If when={!list().length}><Row title={cliName(cli())} trail={L("Installed", "已安装")} /></If>
      <Each of={list()} key={(a) => a.name}>{(a) => (
        <Row testID={`auth-row-${cli()}-${a().name}`} title={withCli(cli(), privName(accountTitle(a())))} c={a().state === "off" ? colors.muted : colors.text}
          sub={details(a())} subLines={2}
          below={<If when={stateOf(a(), props.now) !== "ok"}><T t="foot" c={a().state === "off" ? colors.muted : colors.warn}>{accountState(a(), props.now)}</T></If>}
          under={a().state !== "off" && a().quota?.windows.length
            ? <QuotaCompact quota={a().quota} now={props.now} testID={`machine-quota-${cli()}-${a().name}`} />
            : undefined}
          end={<If when={pinned(a()) || (a().active && !wanted())} else={<If when={!old() && list().length > 1 && a().state !== "off"}>
            <Button size={dense() ? "sm" : "md"} label={L("Use", "使用")} disabled={!!wanted()} onPress={() => void choose(pinOf(a()))} testID={`auth-use-${cli()}-${a().name}`} />
          </If>}>
            <Badge testID={`auth-badge-${cli()}-${a().name}`} label={pinned(a()) ? L("Pinned", "已固定") : L("In use", "使用中")} />
          </If>} />
      )}</Each>
      <If when={wanted()}><Row title={L("Switching… the machine picks it up with its next sync.", "切换中…机器下次同步时生效。")} c={colors.muted} lines={0} /></If>
      <If when={failed()}><Row testID={`auth-error-${cli()}`} title={L("Couldn’t switch accounts. Try again.", "切换账号失败，请重试。")} c={colors.warn} lines={0} /></If>
      <If when={stuck()}><Row testID={`auth-stuck-${cli()}`} c={colors.warn} lines={0}
        title={L("The pinned account can’t run right now. Switch automatically or use another account.", "已固定的账号现在用不了。可以改回自动切换，或换一个账号。")} /></If>
      <If when={!old() && mode() !== "auto"}><Row testID={`auth-auto-${cli()}`} title={L(`Let ${cliName(cli())} switch accounts automatically`, `${cliName(cli())} 改回自动切换账号`)} lines={0} disabled={!!wanted()} onPress={() => void choose("auto")} /></If>
    </V>
  );
}

/** What it can do and what it runs. */
function About(props: { desk: Desk; h: Machine; now: number }) {
  const h = () => props.h, update = () => updateLine(h(), props.desk.hub.status()?.update?.at, props.now);
  const oldSlots = () => !props.desk.settings.view()?.effective.execution && !h().worker_disabled && h().slots;
  const copy = async () => {
    if (!revealed() || !h().lan) return;
    const ok = await Clipboard.writeText(h().lan!).then(() => true, () => false);
    props.desk.settings.toast.show(ok ? L("Copied", "已复制") : L("Couldn’t copy the address", "没能复制地址"), ok ? "success" : "danger");
  };
  return (
    <If when={oldSlots() || tools(h()).length || h().rev || h().lan || update()}>
      <Group title={L("About this machine", "关于这台机器")}>
        <If when={oldSlots()}><V style={{ paddingHorizontal: dense() ? 14 : 16 }}><Slots h={h()} /></V></If>
        <If when={tools(h()).length}><Row title={L("Tools", "工具")} sub={tools(h()).join(L(", ", "、"))} subLines={0} /></If>
        <If when={h().rev}><Row testID={`rev-${h().host}`} title={L("Version", "版本")} end={<T t="subh" mono c={colors.muted}>{h().rev!.slice(0, 7)}</T>}
          go={!!h().rev_url} onPress={h().rev_url ? () => void openUrl(h().rev_url!).catch(() => {}) : undefined} /></If>
        <If when={update()}>{(u) => <Row title={u().text} lines={0} c={u().tone === "bad" ? colors.warn : colors.muted} />}</If>
        <If when={h().lan}>
          <Row title={L("LAN IP", "局域网 IP")} end={<H gap={8}>
            <T testID={`lan-${h().host}`} select num t="subh" c={colors.muted}>{priv(h().lan!)}</T>
            <If when={revealed()}><IconButton icon="copy" label={L("Copy LAN IP", "复制局域网 IP")} testID="copy-lan" onPress={copy} /></If>
          </H>} />
        </If>
      </Group>
    </If>
  );
}

export function MachineDetail(props: { desk: Desk; host: string }) {
  const d = props.desk, f = fleet(d), now = localClock();
  if (!d.settings.view() && !d.settings.error()) d.settings.load();
  const machine = () => f.online().find((x) => x.host === props.host);
  const known = () => f.assignable().filter((x) => x.host === props.host);
  const away = () => f.offline().find((x) => x.host === props.host);
  const sub = () => {
    const h = machine(), off = away();
    if (!d.hub.status()) return L("Loading…", "读取中…");
    return [(h ?? off)?.primary ? L("Primary", "主控机") : "", h ? L("Online", "在线") : offlineSince(off?.seen), h || off ? system((h ?? off)!) : ""].filter(Boolean).join(L(", ", "，"));
  };
  const update = () => (now(), d.fleetUpdate.line());
  const tasks = () => [...(machine()?.recent ?? [])].sort((a, b) => (b.finished ?? "").localeCompare(a.finished ?? ""));
  return (
    <Screen title={props.host} sub={sub()} testID="machine-detail" gap={18} back={d.wide() ? d.back : undefined}>
      <If when={d.wide()}><H gap={10}><T t="large" header>{props.host}</T><If when={(machine() ?? away())?.primary}><PrimaryBadge host={props.host} /></If></H></If>
      <If when={machine()} else={<If when={d.hub.status()}><T c={colors.muted}>{L(`${props.host} is offline.`, `${props.host} 现在不在线。`)}</T></If>}>
        {(h) => <>
          <Card testID="machine-running"><Running desk={d} h={h()} detail now={now()} /></Card>
          <If when={h().stats}><Resources h={h()} /></If>
          <If when={d.settings.view()?.effective.execution}>
            <Group title={L("Machine limit", "单机并发")} foot={changeHint()}>
              <V style={{ paddingHorizontal: dense() ? 14 : 16 }}>
                <If when={!h().worker_disabled}><Slots h={h()} /></If>
                <MachineCapacity desk={d} name={props.host} h={h()} one />
              </V>
            </Group>
          </If>
          <If when={runners(h()).length}>
            <Group title={L("AI accounts", "AI 账号")} trailing={h().accounts?.length && h().accounts!.every((a) => !a.mode || a.mode === "auto") ? L("Auto switching", "自动切换中") : undefined}>
              <Each of={runners(h())} key={(cli) => cli}>{(cli) => <Login desk={d} h={h()} cli={cli()} now={now()} />}</Each>
              <Row testID="manage-accounts" title={L("Manage accounts", "管理账号")} go onPress={() => d.openSettings("claude")} />
            </Group>
          </If>
          <If when={tasks().length || !h().worker_disabled}><Group title={L("Recent", "最近")}>
            <If when={!tasks().length}><Row title={L("No finished tasks yet", "还没有完成的任务")} c={colors.muted} /></If>
            <Each of={tasks()} key={(t) => t.id}>{(t) => (
              <Row testID={`recent-${t().id}`} title={t().title} trail={ago(t().finished)}
                sub={t().state && t().state !== "done" ? stateText(t().state) : undefined}
                onPress={() => d.open({ name: "task", id: t().id })} />
            )}</Each>
          </Group></If>
          <About desk={d} h={h()} now={now()} />
        </>}
      </If>
      <SettingsError desk={d} />
      <If when={!machine() && away() && d.settings.view()?.effective.execution}>
        <Group title={L("Machine limit", "单机并发")}><MachineCapacity desk={d} name={props.host} row one /></Group>
      </If>
      <Assignment desk={d} rows={known()} one />
      <Group title={L("Updates", "更新")}>
        <Row icon="refresh" title={L("Update all machines", "更新所有机器")} testID="machines-update" disabled={!d.hub.status() || update()?.busy} onPress={d.fleetUpdate.run} />
        <If when={update()}>{(u) => <Row title={u().text} lines={0} c={u().tone === "bad" ? colors.warn : colors.muted} />}</If>
        <Row title={L(`To update only ${props.host}, run this on it`, `只更新 ${props.host}，在这台机器上运行`)} lines={0} below={<Code>noob update</Code>} />
      </Group>
    </Screen>
  );
}
