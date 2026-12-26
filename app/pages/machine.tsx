// One machine: what runs on it, its accounts, and its state.
import { signal, Text, View, type JSX, Scroll } from "nsh";
import { loadOf, osOf, dateTimeOf, activityLine } from "../hub";
import { L } from "../i18n";
import { type Hub } from "../look";
import { Meter, MONO, PrimaryBadge, ago, since } from "../parts";
import { accountTitle, ACCOUNT_STATE } from "../settings/accounts";
import { priv } from "../settings/parts";
import { RevLink } from "../settings/version";
import { colors, radius, hovered, size, Indicator, Badge, Button, TaskMark } from "../ui";

export function MachineDetail(props: { hub: Hub; host: string; wide: boolean; onTask: (id: string) => void }) {
  const h = () => props.hub.status()?.hosts.find((x) => x.host === props.host);
  const clisWithAccounts = () => [...new Set((h()?.accounts ?? []).map((a) => a.cli))];
  // The owner pins how this machine signs in; "auto" fails over between subscription and API key by itself.
  const wanted = signal<{ cli: string; mode: string } | null>(null);
  const pending = () => { const w = wanted(); return w && (h()?.accounts ?? []).some((a) => a.cli === w.cli && (a.mode ?? "auto") !== w.mode) ? w.cli : ""; };
  const switchAuth = async (cli: string, mode: string) => {
    wanted.set({ cli, mode });
    await props.hub.api("POST", "/api/fleet/auth", { host: props.host, cli, mode }).catch(() => {});
  };
  const section = (title: string) => (
    <Text role="header" style={{ fontSize: 13, fontWeight: "600", color: colors.muted, marginTop: 24, marginBottom: 8 }}>{title}</Text>
  );
  const stat = (label: string, value: string, pct: number, tone: "up" | "warn" | "danger") => (
    <View style={{ flex: 1, minWidth: 140, gap: 6, padding: 12, borderRadius: radius.control, borderWidth: 1, borderColor: colors.line }}>
      <Text style={{ fontSize: 13, color: colors.muted }}>{label}</Text>
      <Text style={{ fontSize: 17, fontWeight: "600", color: colors.text, fontVariant: ["tabular-nums"] }}>{value}</Text>
      <Meter pct={pct} tone={tone} />
    </View>
  );
  const load = () => loadOf(h()!);
  const memUsed = () => 100 - (h()!.stats?.memFreePct ?? 100);
  const diskUsed = () => 100 - (h()!.stats?.diskFreePct ?? 100);
  const toneOf = (pct: number): "up" | "warn" | "danger" => (pct >= 90 ? "danger" : pct >= 70 ? "warn" : "up");
  const row = (id: string, title: string, right: string, mark?: JSX.Element) => (
    <View
      role="button"
      accessibilityLabel={`${id} ${title}`}
      onPress={() => props.onTask(id)}
      hoverStyle={hovered()}
      style={{ minHeight: size.row, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 10, marginHorizontal: -10, borderRadius: 7 }}
    >
      {mark}
      <Text style={{ fontFamily: MONO, fontSize: 12.5, color: colors.faint }}>{id}</Text>
      <Text style={{ flex: 1, minWidth: 0, fontSize: 14.5, color: colors.text, numberOfLines: 1 }}>{title}</Text>
      <Text style={{ maxWidth: "50%", minWidth: 0, flexShrink: 1, numberOfLines: 1, fontSize: 12.5, color: colors.faint, fontVariant: ["tabular-nums"] }}>{right}</Text>
    </View>
  );
  return (
    <Scroll style={{ flex: 1 }}>
      <View style={{ width: "100%", maxWidth: size.column, alignSelf: "center", paddingHorizontal: props.wide ? 32 : 16, paddingVertical: 24 }}>
        <If when={h()} else={<Text style={{ fontSize: 15, color: colors.muted }}>{L(`${props.host} is offline.`, `${props.host} 现在不在线。`)}</Text>}>
          <View style={{ gap: 8 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Indicator status="online" />
              <Text style={{ userSelect: "text", fontSize: 20, fontWeight: "600", color: colors.text }}>{h()!.host}</Text>
              <If when={h()!.primary}><PrimaryBadge host={h()!.host} /></If>
            </View>
            <Text style={{ fontSize: 14, color: colors.muted }}>
              {[L("Online", "在线"), [h()!.os ?? osOf(h()!), h()!.arch].filter(Boolean).join(" "), h()!.seen ? L(`Seen ${ago(h()!.seen)}`, `心跳 ${ago(h()!.seen)}`) : "", L(`${h()!.busy ?? 0} running`, `${h()!.busy ?? 0} 个运行中`)].filter(Boolean).join(" · ")}
            </Text>
            <If when={h()!.rev}>
              <RevLink host={h()!} />
            </If>
            <If when={h()!.lan}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <Text style={{ fontSize: 14, color: colors.muted }}>{L("LAN IP", "局域网 IP")}</Text>
                <Text testID={`lan-${h()!.host}`} style={{ userSelect: "text", fontFamily: MONO, fontSize: 13, color: colors.text }}>{priv(h()!.lan!)}</Text>
              </View>
            </If>
          </View>
          {section(L("Resources", "资源"))}
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {stat(L("Load", "负载"), `${load()}%${h()!.stats?.cores ? L(` · ${h()!.stats!.cores} cores`, ` · ${h()!.stats!.cores} 核`) : ""}`, load(), toneOf(load()))}
            {stat(L("Memory", "内存"), h()!.stats?.memFreePct != null ? L(`${memUsed()}% used`, `已用 ${memUsed()}%`) : L("Unknown", "未知"), memUsed(), toneOf(memUsed()))}
            {stat(L("Disk", "磁盘"), L(`${h()!.stats?.diskFreeGB ?? "?"} GB free`, `剩余 ${h()!.stats?.diskFreeGB ?? "?"} GB`), diskUsed(), toneOf(diskUsed()))}
          </View>
          <If when={h()!.clis?.length || h()!.accounts?.length}>
            {section(L("Tools & accounts", "工具与账号"))}
            <View style={{ gap: 8 }}>
              <If when={h()!.clis?.length}>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                  <Each of={h()!.clis ?? []}>{(c) => <Badge label={c()} />}</Each>
                </View>
              </If>
              <Each of={clisWithAccounts()} key={(c) => c}>
                {(c) => {
                  const list = () => (h()!.accounts ?? []).filter((a) => a.cli === c());
                  // show the owner's click at once: until the machine reports it, the pin they asked for is the one shown
                  const mode = () => (pending() === c() ? wanted()!.mode : list()[0]?.mode) ?? "auto";
                  // the built-in pair is pinned by kind (subscription login / settings.json key), named accounts by name
                  const pinOf = (a: { name: string; auth?: string }) => a.name === "default" || a.name === "api" ? (a.auth ?? "oauth") : a.name;
                  // a switched-off account is skipped even when pinned (the machine falls back to the others), so it never shows as pinned
                  const pinned = (a: { name: string; auth?: string; state?: string }) => mode() !== "auto" && a.state !== "off" && pinOf(a) === mode();
                  // a pin on an account that cannot run leaves the machine without this CLI: say so instead of looking idle
                  const stuck = () => mode() !== "auto" && pending() !== c() && !list().some((a) => a.active);
                  return (
                    <View testID={`auth-${c()}`} style={{ gap: 6, marginTop: 4 }}>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                        <Text style={{ flex: 1, fontSize: 14.5, fontWeight: "600", color: colors.text }}>{c() === "claude" ? "Claude" : c() === "codex" ? "Codex" : c() === "agy" ? "Antigravity" : c()}</Text>
                        <If when={list().length > 1}>
                          <Button size="sm" variant={mode() === "auto" ? "secondary" : "ghost"} disabled={mode() === "auto"}
                            label={mode() === "auto" ? L("Auto switching", "自动切换中") : L("Switch automatically", "改回自动切换")}
                            onPress={() => void switchAuth(c(), "auto")} testID={`auth-auto-${c()}`} />
                        </If>
                      </View>
                      <Each of={list()}>
                        {(a) => (
                          <View testID={`auth-row-${c()}-${a().name}`} style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 40 }}>
                            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                              <Text style={{ fontSize: 14, color: a().state === "off" ? colors.muted : colors.text, numberOfLines: 1 }}>{accountTitle(a())}</Text>
                              <Text style={{ userSelect: "text", fontSize: 12.5, color: colors.faint, numberOfLines: 1 }}>
                                {[a().auth === "api" ? "API Key" : L("Subscription", "订阅"), a().identity ? (a().identity!.includes("@") ? priv(a().identity!) : a().identity) : "", a().model].filter(Boolean).join(" · ")}
                              </Text>
                            </View>
                            <If when={a().state !== "ok"}>
                              <Badge label={`${ACCOUNT_STATE()[a().state]?.[0] ?? a().state}${a().until ? L(` until ${dateTimeOf(a().until!)}`, ` 至 ${dateTimeOf(a().until!)}`) : ""}`} variant={ACCOUNT_STATE()[a().state]?.[1] ?? "neutral"} />
                            </If>
                            <If when={a().active || pinned(a())} else={<If when={list().length > 1 && a().state !== "off"}>
                              <Button size="sm" variant="secondary" label={L("Use", "使用")} disabled={pending() === c()} onPress={() => void switchAuth(c(), pinOf(a()))} testID={`auth-use-${c()}-${a().name}`} />
                            </If>}><View testID={`auth-badge-${c()}-${a().name}`}><Badge label={pinned(a()) ? L("Pinned", "已固定") : L("In use", "使用中")} variant="info" /></View></If>
                          </View>
                        )}
                      </Each>
                      <If when={pending() === c()}>
                        <Text style={{ fontSize: 12.5, color: colors.muted }}>{L("Switching… the machine picks it up with its next sync.", "切换中…机器下次同步时生效。")}</Text>
                      </If>
                      <If when={stuck()}>
                        <Text testID={`auth-stuck-${c()}`} style={{ fontSize: 12.5, color: colors.danger }}>{L("The pinned account can't run right now, so this machine runs no tasks on it. Switch automatically or use another account.", "已固定的账号现在用不了，这台机器不会用它跑任务。可以改回自动切换，或换一个账号。")}</Text>
                      </If>
                    </View>
                  );
                }}
              </Each>
            </View>
          </If>
          {section(L("Running", "运行中"))}
          <If when={h()!.running?.length} else={<Text style={{ fontSize: 14, color: colors.faint }}>{L("Idle", "空闲")}</Text>}>
            <View>
              <Each of={h()!.running ?? []} key={(t) => t.id}>
                {(t) => row(t().id, t().title, [t().activity?.model, since(t().started), activityLine(t().activity)?.text].filter(Boolean).join(" · "), <Indicator status="running" />)}
              </Each>
            </View>
          </If>
          {section(L("Recent", "最近"))}
          <If when={h()!.recent?.length} else={<Text style={{ fontSize: 14, color: colors.faint }}>{L("No finished tasks yet", "还没有完成的任务")}</Text>}>
            <View>
              <Each of={h()!.recent ?? []} key={(t) => t.id}>
                {(t) => row(t().id, t().title, t().finished ? ago(t().finished) : "",
                  <TaskMark state={t().state} />)}
              </Each>
            </View>
          </If>
        </If>
      </View>
    </Scroll>
  );
}
