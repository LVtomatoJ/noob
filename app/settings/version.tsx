// The version of this app and of each machine, and updating them.
// shellInfo through the namespace: runtimes older than it lack the export, and a missing named import would fail to link
import * as nshUpdater from "nsh/updater";
import { View, Text, openUrl, signal, cleanup, platform } from "nsh";
import { runningPackage } from "nsh/updater";
import { type HostInfo, type FleetRequest, type UpdateLine, requestLine, updateSummary, updateLine } from "../hub";
import { L } from "../i18n";
import { type Hub } from "../look";
import { MONO, linkColor, showAlert, SetRow, PrimaryBadge } from "../parts";
import { ShellUpdate } from "../shell-update";
import { colors, Button, Spinner } from "../ui";
import { type ShellInfo, shellLine } from "../update";
import { updates, appUpdate, shellUpdate, promptForUpdate, askForUpdate } from "../updates-view";
import { CLIENT_VERSION } from "../version";

/** A row of a section, at least 48 pt tall: a label (and a line under it), then a value, a control or a chevron. */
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

/** The owner's last update request, shared by Settings and the / command so a second click can't send another one. */
const fleetRequest = signal<FleetRequest | null>(null);
/** The 更新所有机器 line: our own request until the hub reports it, then the machines' progress. */
export const fleetLine = (hub: Hub, now = Date.now()): { text: string; busy: boolean; tone?: UpdateLine["tone"] } | null => requestLine(fleetRequest(), hub.status(), now) ?? updateSummary(hub.status(), now);

/** Ask every machine to update to the latest code; the primary also redeploys the web app and the Worker. */
export async function updateAllMachines(hub: Hub) {
  if (fleetLine(hub)?.busy) return;
  const r = await showAlert({
    title: L("Update all machines?", "更新所有机器？"),
    description: L("Each machine pulls the latest code and restarts. Idle machines update now; busy ones restart when their tasks finish. The primary also redeploys the server.", "每台机器拉取最新代码后重启：空闲的马上更新，有任务在跑的等跑完再重启。主控机同时重新发布线上。"),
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

export function VersionRows(props: { hub: Hub; onMachine?: (host: string) => void }) {
  const hosts = () => props.hub.status()?.hosts ?? [];
  // the lines age (waiting → not responding, finished → hidden): re-read the clock every few seconds
  const clock = signal(Date.now());
  const timer = setInterval(() => clock.set(Date.now()), 5000);
  cleanup(() => clearInterval(timer));
  const request = () => props.hub.status()?.update?.at;
  const summary = () => fleetLine(props.hub, clock());
  const toneColor = (t: UpdateLine["tone"]) => (t === "ok" ? colors.up : t === "bad" ? colors.danger : colors.muted);
  // This app's own code: the release it was built for, or the OTA package it runs (nsh/updater).
  const ota = runningPackage();
  const client = ota ? L(`${ota.version} · OTA build ${ota.build}`, `${ota.version} · OTA 构建 ${ota.build}`) : CLIENT_VERSION;
  // The installed app around that code (on iOS its CFBundleShortVersionString / CFBundleVersion) and its NSH runtime.
  const info = (nshUpdater as { shellInfo?: () => ShellInfo }).shellInfo?.();
  const shell = shellLine(info, platform.os);
  // Built without "updater" (release.yml's TestFlight app): no check here can find anything.
  const testflight = platform.os === "ios" && info?.version === null;
  // Settings' manual check: the same OTA flow as the hourly one, with an answer either way.
  const checking = signal(false);
  const checked = signal<"" | "ready" | "shell" | "latest" | "failed">("");
  const checkNow = async () => {
    if (checking()) return;
    checking.set(true);
    checked.set("");
    checked.set(await updates.checkNow());
    checking.set(false);
  };
  const phone = platform.os === "ios" || platform.os === "android";
  const checkedText = () => {
    const u = appUpdate();
    const v = checked() === "shell" ? (u.kind === "link" ? u.version : shellUpdate()?.version ?? "") : u.kind === "none" ? "" : u.version;
    switch (checked()) {
      case "ready": return phone ? L(`${v} is downloaded. Reopen Noob to use it.`, `${v} 已下载，重新打开 Noob 即可使用。`) : L(`${v} is downloaded. Restart from the sidebar to use it.`, `${v} 已下载，在侧边栏点重启即可更新。`);
      case "shell": return L(`The code is up to date. A new app shell ${v} is available below.`, `代码已是最新；有新外壳 ${v}，可在下方更新。`);
      case "latest": return L("You’re up to date.", "已是最新版本。");
      case "failed": return L("Couldn’t check for updates. Check your network and try again.", "检查更新失败，请检查网络后重试。");
      default: return "";
    }
  };
  const shellText = shell?.text === "no-packages" ? L(`${info!.version ?? "?"} (${info!.build ?? "?"}) takes no over-the-air updates: install the app again`, `${info!.version ?? "?"}（${info!.build ?? "?"}）收不到自动更新：请重新安装 App`)
    : shell?.text;
  return (
    <>
      <SetRow first label={L("This app", "本机客户端")} value={client} testID="version-client"
        detail={testflight ? L("Updated by TestFlight", "由 TestFlight 更新") : undefined}
        trailing={testflight ? undefined : <Button label={checking() ? L("Checking…", "检查中…") : L("Check for updates", "检查更新")} size="sm" variant="secondary" loading={checking()} disabled={checking()} onPress={() => void checkNow()} testID="check-update" />}
        below={<If when={checked()}><Text testID="check-update-result" style={{ fontSize: 13, lineHeight: 18, color: checked() === "failed" ? colors.danger : colors.muted }}>{checkedText()}</Text></If>} />
      <If when={shell}>
        <SetRow label={L("App shell", "外壳")} value={shell?.tone === "ok" ? shellText : undefined} detail={shell?.tone === "bad" ? shellText : undefined} tone={shell?.tone === "bad" ? "danger" : undefined} testID="version-shell" below={<ShellUpdate state={shellUpdate()} onUpdate={() => void (promptForUpdate ? askForUpdate(false) : updates.installShell())} />} />
      </If>
      <Each of={hosts()} key={(h) => h.host}>
        {(h) => {
          const line = () => updateLine(h(), request(), clock());
          return (
            <SetRow
              label={h().host}
              badge={h().primary ? <PrimaryBadge host={h().host} /> : undefined}
              value={h().rev?.slice(0, 7) ?? L("Unknown", "未知")}
              chevron={!!props.onMachine}
              onPress={props.onMachine ? () => props.onMachine!(h().host) : undefined}
              testID={`version-${h().host}`}
              below={
                <If when={line()}>
                  <View testID={`update-${h().host}`} style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                    <If when={line()!.busy}>
                      <Spinner size={12} tint={colors.muted} />
                    </If>
                    <Text style={{ flexShrink: 1, fontSize: 13, lineHeight: 18, color: toneColor(line()!.tone) }}>{line()!.text}</Text>
                  </View>
                </If>
              }
            />
          );
        }}
      </Each>
      <SetRow
        first={!hosts().length}
        label={summary()?.busy ? L("Updating…", "正在更新…") : L("Update all machines", "更新所有机器")}
        detail={summary()?.tone === "bad" ? undefined : summary()?.text}
        below={<If when={summary()?.tone === "bad"}><Text testID="update-fleet-error" style={{ fontSize: 13, lineHeight: 18, color: colors.danger }}>{summary()!.text}</Text></If>}
        tone="accent"
        disabled={!!summary()?.busy}
        onPress={() => void updateAllMachines(props.hub)}
        testID="update-fleet"
      />
    </>
  );
}
