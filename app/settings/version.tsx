// The code each machine and this app run, and updating them.
// shellInfo through the namespace: runtimes older than it lack the export, and a missing named import would fail to link
import * as nshUpdater from "nsh/updater";
import { View, Text, openUrl, signal, cleanup, platform } from "nsh";
import { runningPackage } from "nsh/updater";
import type { Desk } from "../desk";
import { type HostInfo, type FleetRequest, type UpdateLine, osOf, requestLine, updateSummary, updateLine } from "../hub";
import { L } from "../i18n";
import { type Hub } from "../look";
import { MONO, linkColor, showAlert } from "../parts";
import { DEVICES } from "../push";
import { ShellUpdate } from "../shell-update";
import { Button, Cap, colors, dense, Group, H, Row, Spinner, T, V } from "../ui";
import { type ShellInfo, shellLine } from "../update";
import { updates, appUpdate, shellUpdate, promptForUpdate, askForUpdate } from "../updates-view";
import { CLIENT_VERSION } from "../version";

/** The code a machine runs: the short commit, a link to it on GitHub. */
export function RevLink(props: { host: HostInfo }) {
  const short = () => (props.host.rev ?? "").slice(0, 7);
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
      <Text style={{ fontSize: 14, color: colors.muted }}>{L("Version", "版本")}</Text>
      <Text
        role={props.host.rev_url ? "link" : undefined}
        testID={`rev-${props.host.host}`}
        accessibilityLabel={L(`Version ${short()}`, `版本 ${short()}`)}
        onPress={props.host.rev_url ? () => void openUrl(props.host.rev_url!).catch(() => {}) : undefined}
        style={{ fontFamily: MONO, fontSize: 13, color: props.host.rev_url ? linkColor() : colors.muted }}
      >
        {short()}
      </Text>
    </View>
  );
}

const revsOf = (hosts: HostInfo[] | undefined) => new Set((hosts ?? []).flatMap((h) => (h.rev ? [h.rev.slice(0, 7)] : [])));
/** The commit the machines run, or how many different ones; nothing until one has reported. */
export const revLine = (hosts: HostInfo[] | undefined) => {
  const revs = revsOf(hosts);
  return revs.size > 1 ? L(`${revs.size} versions`, `${revs.size} 个版本`) : [...revs][0];
};

/** The owner's last update request, shared by Settings and the / command so a second click can't send another one. */
const fleetRequest = signal<FleetRequest | null>(null);
/** The 更新所有机器 line: our own request until the hub reports it, then the machines' progress. */
export const fleetLine = (hub: Hub, now = Date.now()): { text: string; busy: boolean; tone?: UpdateLine["tone"] } | null => requestLine(fleetRequest(), hub.status(), now) ?? updateSummary(hub.status(), now);

/** What pressing it does, said beside the button and in its question. */
const UPDATE_HINT = () => L("Idle machines update and restart at once; busy ones finish their tasks first. The primary also updates Noob’s server.", "空闲的机器马上更新并重启，有任务在跑的等跑完再更新。主控机还会更新 Noob 的服务器。");

/** Ask every machine to update to the latest code; the primary also redeploys the web app and the Worker. */
export async function updateAllMachines(hub: Hub) {
  if (fleetLine(hub)?.busy) return;
  const r = await showAlert({
    title: L("Update all machines?", "更新所有机器？"),
    description: UPDATE_HINT(),
    actions: [
      { id: "cancel", label: L("Cancel", "取消"), role: "cancel" },
      { id: "update", label: L("Update", "更新") },
    ],
  });
  if (r.action !== "update" || fleetLine(hub)?.busy) return;
  fleetRequest.set({ since: Date.now(), prev: hub.status()?.update?.at });
  const res = await hub.api("POST", "/api/fleet/update");
  if (!res.ok) fleetRequest.set({ since: Date.now(), error: res.status ? L(`the server answered ${res.status}`, `服务器返回 ${res.status}`) : L("couldn't reach the server", "连不上服务器") });
}

export function VersionSettings(props: { desk: Desk }) {
  const d = props.desk;
  const hosts = () => d.hub.status()?.hosts ?? [];
  /** Known to the primary and not reporting: they take the new code when they are back. */
  const away = () => (d.settings.view()?.effective.hosts ?? []).filter((h) => !hosts().some((x) => x.host === h.host));
  // the lines age (waiting → not responding, finished → hidden): re-read the clock every few seconds
  const clock = signal(Date.now());
  const timer = setInterval(() => clock.set(Date.now()), 5000);
  cleanup(() => clearInterval(timer));
  const request = () => d.hub.status()?.update?.at;
  const summary = () => fleetLine(d.hub, clock());
  const state = () => {
    const all = hosts().length, mute = hosts().filter((h) => !h.rev).length;
    if (!all) return L("No machine has reported yet", "还没有机器上报");
    return [
      revsOf(hosts()).size > 1 ? L("The machines run different code", "机器的版本不一样") : mute ? "" : away().length ? L("Every machine online runs the same code", "在线的机器都在同一版") : L("Every machine runs the same code", "所有机器在同一版"),
      mute ? L(`${mute} of ${all} machines ${mute === 1 ? "has" : "have"} not reported a version`, `${all} 台机器里有 ${mute} 台没有上报版本`) : "",
    ].filter(Boolean).join(L(". ", "，"));
  };
  return (
    <>
      <H gap={16} style={{ flexWrap: "wrap", alignItems: "flex-end", rowGap: 12 }}>
        <V gap={2} style={{ flexGrow: 1, flexShrink: 1, flexBasis: 230 }}>
          <T t="subh" c={colors.muted}>{state()}</T>
          <If when={revLine(hosts())}>{(r) => <T w={700} num testID="fleet-rev" style={{ fontSize: dense() ? 34 : 38, lineHeight: 44, letterSpacing: -1 }}>{r()}</T>}</If>
          <If when={summary() && summary()!.tone !== "bad"}><T c={colors.muted} testID="update-fleet-line">{summary()!.text}</T></If>
          <If when={summary()?.tone === "bad"}><T testID="update-fleet-error" c={colors.warn}>{summary()!.text}</T></If>
        </V>
        <View style={{ flexGrow: d.wide() ? 0 : 1, flexShrink: 0 }}><Button testID="update-fleet" icon="refresh" size={d.wide() ? "md" : "lg"} label={summary()?.busy ? L("Updating…", "正在更新…") : L("Update all machines", "更新所有机器")} loading={summary()?.busy} disabled={!!summary()?.busy} onPress={() => void updateAllMachines(d.hub)} /></View>
      </H>
      <If when={hosts().length || away().length}>
        <Group title={L("Machines", "机器")} foot={UPDATE_HINT()}>
          <Each of={hosts()} key={(h) => h.host}>
            {(h) => {
              const line = () => updateLine(h(), request(), clock());
              return <Row testID={`version-${h().host}`} icon={h().primary ? "laptop" : "machine"} title={h().host} sub={[h().primary ? L("Primary", "主控机") : "", OS[osOf(h())] ?? osOf(h())].filter(Boolean).join(" · ")} label={[h().host, h().rev?.slice(0, 7), line()?.text].filter(Boolean).join(L(", ", "，"))}
                end={<T t="subh" mono c={colors.muted}>{h().rev?.slice(0, 7) ?? L("Unknown", "未知")}</T>} go onPress={() => d.open({ name: "host", host: h().host })}
                below={<If when={line()}>{(l) => <H gap={6} testID={`update-${h().host}`} style={{ paddingTop: 2 }}><If when={l().busy}><Spinner size={12} tint={colors.muted} /></If><T t="subh" c={l().tone === "bad" ? colors.warn : l().tone === "ok" ? colors.text : colors.muted} style={{ flexShrink: 1 }}>{l().text}</T></H>}</If>} />;
            }}
          </Each>
          <Each of={away()} key={(h) => h.host}>{(h) => <Row testID={`version-${h().host}`} icon="machine" iconTint={colors.muted} title={h().host} c={colors.muted} sub={L("Offline, updates when it is back", "离线，回来后再更新")} />}</Each>
        </Group>
      </If>
      <ThisApp desk={d} />
    </>
  );
}
const OS: Record<string, string> = { macos: "macOS", linux: "Linux", windows: "Windows" };

/** The app in the owner's hand: its version, who updates it, and the check. */
function ThisApp(props: { desk: Desk }) {
  // Its own code: the release it was built for, or the OTA package it runs (nsh/updater).
  const ota = runningPackage();
  const client = ota ? L(`${ota.version} · OTA build ${ota.build}`, `${ota.version} · OTA 构建 ${ota.build}`) : CLIENT_VERSION;
  // The installed app around that code (on iOS its CFBundleShortVersionString / CFBundleVersion) and its NSH runtime.
  const info = (nshUpdater as { shellInfo?: () => ShellInfo }).shellInfo?.();
  const shell = shellLine(info, platform.os);
  const shellText = shell?.text === "no-packages" ? L(`${info!.version ?? "?"} (${info!.build ?? "?"}) takes no over-the-air updates: install the app again`, `${info!.version ?? "?"}（${info!.build ?? "?"}）收不到自动更新：请重新安装 App`) : shell?.text;
  // Built without "updater" (release.yml's TestFlight app): no check here can find anything.
  const testflight = platform.os === "ios" && info?.version === null, web = platform.os === "web";
  const phone = platform.os === "ios" || platform.os === "android";
  // The manual check: the same OTA flow as the hourly one, with an answer either way.
  const checking = signal(false);
  const checked = signal<"" | "ready" | "shell" | "latest" | "failed">("");
  const checkNow = async () => {
    if (checking()) return;
    checking.set(true);
    checked.set("");
    checked.set(await updates.checkNow());
    checking.set(false);
  };
  const ready = () => { const u = appUpdate(); return u.kind === "ready" || u.kind === "staged" ? u.version : ""; };
  const says = () => {
    const u = appUpdate();
    if (testflight) return L("Updated by TestFlight", "由 TestFlight 更新");
    if (web) return L("A new version comes with the server: reload the page to use it", "新版本随服务器更新，刷新页面就能用上");
    if (u.kind === "link") return L(`${u.version} is available.`, `新版本 ${u.version} 可以下载了。`);
    if (u.kind === "installing") return L("Updating…", "正在更新…");
    if (u.kind === "failed") return L(`The update failed: ${u.message}`, `更新失败：${u.message}`);
    if (ready()) return phone ? L(`${ready()} is downloaded. Reopen Noob to use it.`, `${ready()} 已下载，重新打开 Noob 即可使用。`) : L(`${ready()} is downloaded. Restart to use it.`, `${ready()} 已下载，重启后使用。`);
    switch (checked()) {
      case "shell": { const v = shellUpdate()?.version ?? ""; return L(`The code is up to date. A new app shell ${v} is available below.`, `代码已是最新；有新外壳 ${v}，可在下方更新。`); }
      case "latest": return L("You’re up to date.", "已是最新版本。");
      case "failed": return L("Couldn’t check for updates. Check your network and try again.", "检查更新失败，请检查网络后重试。");
      default: return L("New versions are looked for every hour", "每小时自动检查一次");
    }
  };
  /** The one thing to do about this app now. */
  const action = () => {
    const u = appUpdate();
    if (u.kind === "link") return <Button testID="download-update" size="sm" label={L("Download", "下载")} onPress={() => void openUrl(u.url).catch(() => {})} />;
    if (u.kind === "ready" || u.kind === "failed" || u.kind === "installing") return <Button testID="restart-update" size="sm" label={u.kind === "failed" ? L("Try again", "重试") : L("Restart", "重启")} loading={u.kind === "installing"} onPress={() => void props.desk.restart()} />;
    return <Button testID="check-update" size="sm" label={checking() ? L("Checking…", "检查中…") : L("Check for updates", "检查更新")} loading={checking()} disabled={checking()} onPress={() => void checkNow()} />;
  };
  const name = () => {
    if (platform.os === "web") return L("This web page", "这个网页");
    const device = DEVICES[platform.os];
    return device ? L(`Noob on this ${device}`, `这台 ${device} 上的 Noob`) : L("This app", "这个 App");
  };
  return (
    <Group title={name()}>
      <Row testID="version-client" lead={<Cap size={dense() ? 20 : 25} />} title={client} sub={<T testID="check-update-result" t="subh" lines={3} c={checked() === "failed" || appUpdate().kind === "failed" ? colors.warn : colors.muted}>{says()}</T>}
        end={testflight || web ? undefined : action()} />
      <If when={shell}>
        <Row testID="version-shell" icon="layers" title={L("App shell", "外壳")} trail={shell?.tone === "ok" ? shellText : undefined} sub={shell?.tone === "bad" ? <T t="subh" c={colors.warn}>{shellText}</T> : undefined}
          below={<ShellUpdate state={shellUpdate()} onUpdate={() => void (promptForUpdate ? askForUpdate(false) : updates.installShell())} />} />
      </If>
    </Group>
  );
}
