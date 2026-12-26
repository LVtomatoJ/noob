// A machine reports the account it will use. A change made here can be ahead of that report until the next sync.
import { Clipboard, effect, signal, windowSize } from "nsh";
import type { Desk } from "../desk";
import { activityLine, cliName, updateLine } from "../hub";
import { L } from "../i18n";
import { ago, PrimaryBadge, STATE_OF } from "../parts";
import { accountTitle } from "../settings/accounts";
import { priv, privName, revealed } from "../settings/parts";
import { RevLink } from "../settings/version";
import { Badge, Button, Card, Code, colors, dense, Group, H, IconButton, Row, Screen, T, V } from "../ui";
import { abilities, type Account, accountState, Assignment, busy, fleet, load, localClock, type Machine, offlineSince, Quota, ResourceBar, runners, Running, SettingsError, Slots, stateOf, system, used } from "./machines";

function Resources(props: { h: Machine }) {
  const narrow = () => windowSize().width < 365;
  const stats = () => props.h.stats, memory = () => used(stats()?.memFreePct), disk = () => used(stats()?.diskFreePct);
  const cells = () => [
    { label: L("Load", "负载"), pct: load(props.h), n: load(props.h), unit: "%", sub: stats()?.cores ? L(`${stats()!.cores} cores`, `${stats()!.cores} 核`) : "" },
    { label: L("Memory", "内存"), pct: memory(), n: memory(), unit: "%", sub: memory() != null ? L("Used", "已用") : "" },
    { label: L("Disk free", "磁盘剩余"), pct: disk(), n: stats()?.diskFreeGB, unit: " GB", sub: disk() != null ? L(`${disk()}% used`, `已用 ${disk()}%`) : "" },
  ];
  return (
    <Card testID="resources">
      <H style={{ paddingVertical: 15, alignItems: "stretch" }}>
        <Each of={cells()} key={(c) => c.label}>{(c, i) => (
          <V gap={8} style={{ flex: i() === 2 ? 1.16 : 1, paddingHorizontal: narrow() ? 9 : 14, borderLeftWidth: i() ? 1 : 0, borderColor: colors.line }}>
            <T t="subh" c={colors.muted}>{c().label}</T>
            <T t="large" num style={{ lineHeight: 40, letterSpacing: -1, fontSize: String(c().n ?? "").length > 3 ? 22 : narrow() ? 26 : 34 }}>{c().n ?? "—"}<T t="head">{c().n == null ? "" : c().unit}</T></T>
            <ResourceBar pct={c().pct} label={`${c().label} ${c().n ?? "—"}${c().n == null ? "" : c().unit}`} />
            <T t="foot" c={colors.muted}>{c().sub}</T>
          </V>
        )}</Each>
      </H>
    </Card>
  );
}

const pinOf = (a: Account) => a.name === "default" || a.name === "api" ? (a.auth ?? "oauth") : a.name;
const auto = () => L("Auto switching", "自动切换中");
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
  const details = (a: Account) => [a.auth === "api" ? "API Key" : L("Subscription", "订阅"), a.identity ? priv(a.identity) : "", a.model].filter(Boolean).join(" · ");
  return (
    <Group testID={`auth-${cli()}`} title={cliName(cli())}
      trailing={<If when={!old() && (list().length > 1 || mode() !== "auto")}>
        <Button size={dense() ? "sm" : "md"} variant="ghost" disabled={!!wanted() || mode() === "auto"} testID={`auth-auto-${cli()}`}
          label={mode() === "auto" ? auto() : L("Switch automatically", "改回自动切换")} onPress={() => void choose("auto")} />
      </If>}>
      <If when={!list().length}><Row title={L("Installed", "已安装")} /></If>
      <Each of={list()} key={(a) => a.name}>{(a) => (
        <Row testID={`auth-row-${cli()}-${a().name}`} title={privName(accountTitle(a()))} c={a().state === "off" ? colors.muted : colors.text}
          sub={details(a())} subLines={2}
          below={<If when={stateOf(a(), props.now) !== "ok"}><T t="foot" c={a().state === "off" ? colors.muted : colors.warn}>{accountState(a(), props.now)}</T></If>}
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
    </Group>
  );
}

function Version(props: { desk: Desk; h: Machine; now: number }) {
  const h = () => props.h, update = () => updateLine(h(), props.desk.hub.status()?.update?.at, props.now);
  const copy = async () => {
    if (!revealed() || !h().lan) return;
    const ok = await Clipboard.writeText(h().lan!).then(() => true, () => false);
    props.desk.settings.toast.show(ok ? L("Copied", "已拷贝") : L("Couldn’t copy the address", "没能拷贝地址"));
  };
  return (
    <If when={h().rev || h().lan || update()}>
      <Card>
        <H style={{ flexWrap: "wrap" }}>
          <If when={h().rev}><H style={{ paddingHorizontal: 16, flexGrow: 1, minHeight: 50 }}><RevLink host={h()} /></H></If>
          <If when={h().lan}>
            <H gap={12} style={{ paddingHorizontal: 16, minHeight: 50, flexGrow: 1, borderLeftWidth: h().rev ? 1 : 0, borderColor: colors.line }}>
              <T t="subh" c={colors.muted}>IP</T>
              <T testID={`lan-${h().host}`} select num t="subh">{priv(h().lan!)}</T>
              <If when={revealed()}><IconButton icon="copy" label={L("Copy LAN IP", "拷贝局域网 IP")} testID="copy-lan" onPress={copy} /></If>
            </H>
          </If>
        </H>
        <If when={update()}>{(u) => <Row title={u().text} lines={0} c={u().tone === "bad" ? colors.warn : colors.muted} />}</If>
      </Card>
    </If>
  );
}

export function MachineDetail(props: { desk: Desk; host: string }) {
  const d = props.desk, f = fleet(d), now = localClock();
  if (!d.settings.view() && !d.settings.error()) d.settings.load();
  const machine = () => f.online().find((x) => x.host === props.host);
  const known = () => f.known().filter((x) => x.host === props.host);
  const away = () => f.offline().find((x) => x.host === props.host);
  const sub = () => {
    const h = machine(), off = away();
    if (!d.hub.status()) return L("Loading…", "读取中…");
    return [(h ?? off)?.primary ? L("Primary", "主控机") : "", h ? L("Online", "在线") : offlineSince(off?.seen), h || off ? system((h ?? off)!) : ""].filter(Boolean).join(L(", ", "，"));
  };
  const update = () => (now(), d.fleetUpdate.line());
  const tasks = () => [...(machine()?.recent ?? [])].sort((a, b) => (b.finished ?? "").localeCompare(a.finished ?? ""));
  const tools = () => L("Tools and accounts", "工具与账号");
  return (
    <Screen title={props.host} sub={sub()} testID="machine-detail" gap={18} back={d.wide() ? d.back : undefined}>
      <If when={d.wide()}><T t="large" header>{props.host}</T></If>
      <If when={machine()} else={<If when={d.hub.status()}><T c={colors.muted}>{L(`${props.host} is offline.`, `${props.host} 现在不在线。`)}</T></If>}>
        {(h) => <>
          <Card testID="machine-running"><Running desk={d} h={h()} detail now={now()} /></Card>
          <If when={h().stats}><Resources h={h()} /></If>
          <If when={runners(h()).length}>
            <Quota hosts={[h()]} now={now()} testID="manage-accounts" title={tools()}
              trailing={h().accounts?.length && h().accounts!.every((a) => !a.mode || a.mode === "auto") ? auto() : undefined} onPress={() => d.openSettings("claude")} />
          </If>
          <Group title={L("Recent", "最近")}>
            <If when={!tasks().length}><Row title={L("No finished tasks yet", "还没有完成的任务")} c={colors.muted} /></If>
            <Each of={tasks()} key={(t) => t.id}>{(t) => (
              <Row testID={`recent-${t().id}`} label={`${t().id} ${t().title}`} title={t().title} trail={ago(t().finished)}
                sub={t().state && t().state !== "done" ? STATE_OF()[t().state!]?.[0] ?? t().state : undefined}
                onPress={() => d.open({ name: "task", id: t().id })} />
            )}</Each>
          </Group>
          <Version desk={d} h={h()} now={now()} />
          <Card>
            <Row title={L("Online", "在线")} sub={h().seen ? L(`Last seen ${ago(h().seen)}`, `最后在线 ${ago(h().seen)}`) : undefined}
              trail={L(`${busy(h())} running`, `${busy(h())} 个运行中`)} end={h().primary ? <PrimaryBadge host={h().host} /> : undefined} />
            <V style={{ paddingHorizontal: 16 }}><Slots h={h()} /></V>
            <If when={abilities(h()).length}><Row title={L("Capabilities", "能力")} sub={abilities(h()).join(" · ")} subLines={0} /></If>
            <Each of={h().running ?? []} key={(t) => t.id}>{(t) => (
              <If when={t().activity}><Row title={[t().id, t().activity?.model].filter(Boolean).join(" · ")} sub={activityLine(t().activity, now())?.text.slice(0, 320)} subLines={0} /></If>
            )}</Each>
          </Card>
          <Each of={runners(h())} key={(cli) => cli}>{(cli) => <Login desk={d} h={h()} cli={cli()} now={now()} />}</Each>
        </>}
      </If>
      <SettingsError desk={d} />
      <Assignment desk={d} rows={known()} />
      <Group title={L("Updates", "更新")}>
        <Row icon="refresh" title={L("Update all machines", "更新所有机器")} testID="machines-update" disabled={!d.hub.status() || update()?.busy} onPress={d.fleetUpdate.run} />
        <If when={update()}>{(u) => <Row title={u().text} lines={0} c={u().tone === "bad" ? colors.warn : colors.muted} />}</If>
        <Row title={L(`To update only ${props.host}, run this on it`, `只更新 ${props.host}，在这台机器上运行`)} lines={0} below={<Code>noob update</Code>} />
      </Group>
    </Screen>
  );
}
