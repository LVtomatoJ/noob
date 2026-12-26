// The connection is gone: until when what is shown was current, what goes on without it, and the way to connect now.
import { Clipboard, type JSX, safeArea, signal, View } from "nsh";
import type { Desk } from "./desk";
import { activityLine } from "./hub";
import { L } from "./i18n";
import { asks } from "./pages/today";
import { clock, since } from "./parts";
import { headline, problems } from "./today";
import { BarButton, Button, colors, corner, float, focusRing, Group, H, Icon, isWide, Ring, Row, Screen, standsBelow, T, V } from "./ui";

/** What is shown is old, and the page should say so. */
export const isStopped = (d: Desk) => d.hub.asOf() !== null;
/** "Stopped at 09:27". */
export const until = (d: Desk) => { const at = d.hub.asOf(); return at ? L(`As of ${clock(at)}`, `停在 ${clock(at)}`) : L("No connection", "连不上"); };
const why = (d: Desk) => {
  const c = d.hub.conn();
  return c === "blocked" ? L("The server turns this device away", "服务器不让这台设备连接")
    : c === "offline" ? L("Lost connection. Reconnecting…", "连接断开了，正在自动重连…") : L("Connecting…", "正在连接…");
};
const blocked = (d: Desk) => L(
  `This device's public IP ${d.hub.blockedIp()} isn't on the Worker's allow-list (HUB_ALLOW_IPS). Add it under Settings › Account & connection › IP allow-list on a device that can connect (or on the host); Noob reconnects by itself.`,
  `这台设备的出口 IP ${d.hub.blockedIp()} 不在允许名单（HUB_ALLOW_IPS）里。在能连上的设备的 设置 › 账号与连接 › IP 白名单 里把它加进去（或在主机上加），Noob 会自动重连。`);
const again = () => L("Connect now", "现在重连");
const copyIp = (d: Desk) => <Button testID="copy-ip" size="sm" label={L("Copy IP", "复制 IP")} onPress={() => void Clipboard.writeText(d.hub.blockedIp())} />;

/** A phone's Today without a connection: nothing on it moves, and nothing on it can be answered. */
export function OfflineToday(props: { desk: Desk }) {
  const d = props.desk, s = d.hub.status, at = () => d.hub.asOf() ?? undefined;
  const wrong = () => problems(s(), Date.parse(at() || "") || undefined);
  /** The running ring, standing still: nobody knows what it does now. */
  const held = () => <View style={{ width: 17, height: 17, borderRadius: 9, borderWidth: 2.2, borderColor: colors.press }} />;
  return (
    <Screen testID="offline-today" root head="huge" gap={20} title={L("Today", "今天")} heading={until(d)}
      actions={<BarButton testID="reconnect" text={d.hub.trying() ? L("Connecting…", "正在重连…") : again()} label={again()} disabled={d.hub.trying()} onPress={d.hub.reconnect} />}>
      <H gap={8} style={{ marginTop: -12, marginBottom: 2 }}>
        <If when={d.hub.conn() === "blocked"} else={<Ring size={15} tint={colors.warn} />}><Icon name="warning" size={18} weight={2} tint={colors.warn} /></If>
        <T t="subh" w={500} c={colors.warn} style={{ flexShrink: 1 }}>{why(d)}</T>
      </H>
      <If when={d.hub.conn() === "blocked"}><V gap={12}><T t="subh" c={colors.muted} select>{blocked(d)}</T><View style={{ flexDirection: "row" }}>{copyIp(d)}</View></V></If>
      <Group>
        <Row icon="machine" title={L("The machines go on working", "机器照常干活")} sub={L("What they did shows here once connected", "连上后，这里自动补齐")} minHeight={62} />
        <If when={d.hub.offline()}><Row icon="offline" title={L("No answers can leave now", "现在发不出答复")} sub={L("What you are writing stays; send it once connected", "写到一半的话会留着，连上后再发")} minHeight={62} /></If>
      </Group>
      <If when={d.waits()}>
        <Still title={headline(d.waits(), 0)}>
          <Each of={d.waiting()} key={(w) => w.id}>{(w) => <Row testID={`waits-${w().id}`} icon={asks(w()).icon} iconTint={colors.muted} c={colors.muted} title={asks(w()).title} sub={asks(w()).sub} go onPress={() => d.pick({ name: "card", id: w().id })} />}</Each>
          <If when={d.skills.pending()}><Row icon="skill" iconTint={colors.muted} c={colors.muted} title={L(`${d.skills.pending()} skill ${d.skills.pending() === 1 ? "change waits" : "changes wait"} for your word`, `${d.skills.pending()} 条 Skill 改动等你确认`)} /></If>
        </Still>
      </If>
      <If when={wrong().length}>
        <Still title={L("Went wrong", "出了问题")}><Each of={wrong()} key={(p) => p.id}>{(p) => <Row icon="warning" iconTint={colors.muted} c={colors.muted} title={p().title} sub={p().detail} />}</Each></Still>
      </If>
      <If when={s()?.active?.length}>
        <Still title={at() ? L(`Under way at ${clock(at()!)}`, `${clock(at()!)} 时在做`) : L("Under way", "进行中")}>
          <Each of={s()?.active ?? []} key={(t) => t.id}>{(t) => <Row lead={held()} c={colors.muted} title={t().title} sub={t().activity?.command ?? activityLine(t().activity)?.text ?? t().host} trail={since(t().started, at())} />}</Each>
        </Still>
      </If>
    </Screen>
  );
}
/** A card with the lamp off: no light on it, no shadow. */
function Still(props: { title: string; children: JSX.Element }) {
  return (
    <V gap={7}>
      <T t="subh" w={600} c={colors.muted} header style={{ paddingHorizontal: 16 }}>{props.title}</T>
      <View style={{ borderRadius: corner.card, borderCurve: "continuous", overflow: "hidden", backgroundColor: colors.wash }}>{props.children}</View>
    </V>
  );
}

/** Everywhere else: a line under a window's page; on a phone a capsule in the place of the bar's title. A press connects now. */
export function OfflineBar(props: { desk: Desk }) {
  const d = props.desk, today = () => !isWide() && d.top().name === "today";
  const height = signal(0);
  standsBelow(() => (isWide() && isStopped(d) ? height() : 0));
  const phone = () => (
    <View style={{ position: "absolute", top: safeArea().top + 6, left: 0, right: 0, height: 44, alignItems: "center", pointerEvents: "box-none" }}>
      <View testID="offline-bar" role="button" accessibilityLabel={`${until(d)}, ${why(d)} ${again()}`} onPress={d.hub.reconnect} activeStyle={{ opacity: 0.8 }} focusStyle={focusRing()}
        style={{ height: 44, maxWidth: "62%", flexDirection: "row", alignItems: "center", gap: 7, paddingHorizontal: 15, borderRadius: 22, ...float(true) }}>
        <If when={d.hub.trying()} else={<Icon name="offline" size={18} weight={2} tint={colors.warn} />}><Ring size={16} tint={colors.warn} /></If>
        <T t="subh" w={600} lines={1} num>{until(d)}</T>
        <Icon name="refresh" size={16} weight={2.2} tint={colors.text} />
      </View>
    </View>
  );
  return (
    <If when={isStopped(d) && !today()}>
      <If when={isWide()} else={phone()}>
        <View testID="offline-bar" role="status" onLayout={({ bounds }) => height.set(bounds.size.height)} style={{ flexShrink: 0, minHeight: 44, flexDirection: "row", alignItems: "center", gap: 10, paddingLeft: 18, paddingRight: 10, paddingVertical: 6, borderTopWidth: 1, borderTopColor: colors.line, backgroundColor: colors.list }}>
          <Icon name="offline" size={17} weight={2} tint={colors.warn} />
          <V style={{ flex: 1 }}>
            <T t="row" w={500} num><T t="row" w={600} c={colors.warn}>{until(d)}</T>{`\u2002${why(d)}`}</T>
            <If when={d.hub.conn() === "blocked"} else={<If when={d.hub.offline()}><T t="subh" c={colors.muted}>{L("No answers can leave now. What you are writing stays.", "现在发不出答复，写到一半的话会留着。")}</T></If>}><T t="subh" c={colors.muted} select>{blocked(d)}</T></If>
          </V>
          <If when={d.hub.conn() === "blocked"}>{copyIp(d)}</If>
          <Button testID="reconnect" size="sm" label={again()} loading={d.hub.trying()} onPress={d.hub.reconnect} />
        </View>
      </If>
    </If>
  );
}
