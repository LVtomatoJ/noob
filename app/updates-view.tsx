// New versions of this app: finding one, and offering to restart into it.
import * as nshUpdater from "nsh/updater";
import { signal, untracked, openUrl, platform, cleanup, View, Text } from "nsh";
import { checkForUpdate, downloadUpdate, installAndRestart, checkForPackage, downloadPackage, restartToPackage } from "nsh/updater";
import type { UpdateChannel } from "./hub";
import { L, lang } from "./i18n";
import { touch, alpha, colors, Spinner } from "./ui";
import { type UpdateState, type ShellUpdateState, createUpdates, CHECK_EVERY_MS } from "./update";

// ---------------------------------------------------------------- app updates

export const appUpdate = signal<UpdateState>({ kind: "none" });
export const shellUpdate = signal<ShellUpdateState | null>(null);
/** The fleet's channel, once its primary has reported one. This app takes its updates from there too. */
const channel = signal<UpdateChannel | null>(null);
/** `checkForPackage` takes an address and no channel's name: the one of `updater.channels` in nsh.json. */
export const NIGHTLY = "https://noop.lvtomatoj.stream/api/updates/nightly/latest.json";
/** On Nightly its source first. An app installed before it had one refuses to ask there, and there may be no Nightly yet:
 *  then stable, as before. Either offers only what is newer than this app. */
const fromChannel = <T,>(nightly: () => Promise<T>, stable: () => Promise<T>) => (untracked(channel) === "nightly" ? nightly().catch(() => stable()) : stable());
export const updates = createUpdates(
  {
    check: () => fromChannel(() => checkForUpdate({ channel: "nightly" }), () => checkForUpdate()),
    download: (progress) => downloadUpdate((p) => progress?.(p.total && p.total > 0 ? Math.min(100, p.received / p.total * 100) : null)),
    install: installAndRestart, open: async (url) => { if (!(await openUrl(url)).opened) throw new Error(L("Could not open the update link", "无法打开更新链接")); },
    // OTA: a signed package of the app's code. Phones cannot restart an app, so there it runs from the next launch.
    packages: { check: () => fromChannel(() => checkForPackage({ url: NIGHTLY }), () => checkForPackage()), download: () => downloadPackage(), restart: platform.os === "ios" || platform.os === "android" ? null : restartToPackage },
  },
  (state) => appUpdate.set(state),
  // iOS takes code by OTA only: its App Store build may still be in review when a release ships, so no shell offer.
  { onShell: (state) => shellUpdate.set(state), offerShell: platform.os !== "ios" },
);
/**
 * NSH's built-in update window (Sparkle-style): the new app version, its release notes, Skip This Version, Remind Me
 * Later and Install Update, then the download and Install and Relaunch. It keeps the owner's skip and "install
 * automatically" choices itself. Desktop only: phones get new code by OTA and never a store prompt. Shells built before
 * NSH had it still run this code (OTA), so it is looked up rather than imported, and they keep the Settings button.
 */
export const promptForUpdate = platform.os === "macos" || platform.os === "windows" || platform.os === "linux"
  ? (nshUpdater as { promptForUpdate?: (options?: { quiet?: boolean; locale?: string; channel?: string }) => Promise<void> }).promptForUpdate
  : undefined;
/** Remind Me Later waits a day, as Sparkle's default schedule does; the hourly OTA check stays silent. */
const PROMPT_EVERY_MS = 24 * 60 * 60 * 1000;
export async function askForUpdate(quiet: boolean) {
  // The window says "the check failed" where the app knows no Nightly, so it is asked beforehand
  const source = await fromChannel(() => checkForUpdate({ channel: "nightly" }).then(() => ({ channel: "nightly" })), async () => ({}));
  await Promise.resolve(promptForUpdate?.({ quiet, locale: lang() === "zh" ? "zh-CN" : "en", ...source })).catch(() => {});
}
/** Moved to another channel while the app is open: look there now, not at the next hour. */
export function followChannel(to: UpdateChannel) {
  const was = untracked(channel);
  channel.set(to);
  if (was && was !== to) void updates.check();
}

/** The first check waits for the app to settle; nsh/updater answers null where apps do not update (the web, a dev run). */
export function watchUpdates() {
  const first = setTimeout(() => void updates.check(), 5000);
  const timer = setInterval(() => void updates.check(), CHECK_EVERY_MS);
  // The window asks after the OTA check, so a release it covers is already downloaded behind it.
  const prompt = promptForUpdate ? setTimeout(() => void askForUpdate(true), 15000) : undefined;
  const daily = promptForUpdate ? setInterval(() => void askForUpdate(true), PROMPT_EVERY_MS) : undefined;
  cleanup(() => { clearTimeout(first); clearInterval(timer); clearTimeout(prompt); clearInterval(daily); });
}

/** Above the sidebar's footer, only when there is something to press. */
export function UpdateRow(props: { onRestart: () => void }) {
  const state = () => appUpdate();
  const version = () => { const u = state(); return u.kind === "none" ? "" : u.version; };
  const label = () => {
    const u = state();
    if (u.kind === "link") return L(`Download ${u.version}`, `下载新版本 ${u.version}`);
    if (u.kind === "installing") return L("Updating…", "正在更新…");
    if (u.kind === "failed") return L("Update failed. Click to retry.", "更新失败，点此重试");
    return L(`Restart to update to ${version()}`, `重启以更新到 ${version()}`);
  };
  const press = () => {
    const u = state();
    if (u.kind === "link") void openUrl(u.url).catch(() => {});
    else if (u.kind !== "installing") props.onRestart();
  };
  return (
    <If when={state().kind !== "none" && state().kind !== "staged"}>
      <View
        role="button"
        testID="app-update"
        accessibilityLabel={label()}
        onPress={press}
        class="active:bg-raised"
        style={{ minHeight: touch ? 44 : 36, justifyContent: "center", gap: 2, paddingHorizontal: 18, paddingVertical: 6, borderTopWidth: 1, borderTopColor: alpha(colors.text, 0.08) }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <If when={state().kind === "installing"}>
            <Spinner size={12} tint={colors.muted} />
          </If>
          <Text style={{ flexShrink: 1, fontSize: 13.5, color: state().kind === "installing" ? colors.muted : colors.info, numberOfLines: 1 }}>{label()}</Text>
        </View>
        <If when={state().kind === "failed"}>
          <Text style={{ fontSize: 12, lineHeight: 16, color: colors.muted, numberOfLines: 2 }}>{(state() as { message?: string }).message}</Text>
        </If>
      </View>
    </If>
  );
}
