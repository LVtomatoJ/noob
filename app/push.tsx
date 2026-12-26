// Notifications on this device: asking for them, showing them, and their settings.
import { host, Notifications, Storage, platform, signal, untracked, View, Text, type ViewStyle } from "nsh";
import { hostCall, KEYS } from "./connect";
import { type SettingsView, NOTIFY_KINDS, QUIET_PRESETS, quietKey, notifyPrefsOf, type NotifyPrefs, notifyPatch } from "./hub";
import { L } from "./i18n";
import { type Hub } from "./look";
import { Push as phonePush, registerPhone } from "./native-push";
import { Group, Chip } from "./settings/parts";
import { tints, colors, cardEdge, Indicator, radius, Button, Switch } from "./ui";

// ---------------------------------------------------------------- notifications (Web Push through host.js; the system's in an installed app)

/** In an installed app (no page host) NSH shows the system's notifications; they appear while the app runs. The iPhone
 *  app also gets Apple's pushes (`remote` below). */
export const systemNotifications = () => !host.available();
/** The notifications this run showed, by id, to take them back. Ones without an event to open start with `noob:`. */
export const showing = new Set<string>();
export const closeNotification = (id: string) => {
  if (!showing.delete(id) && !phonePush) return; // a push has its card's id, and nobody told this run about it
  Notifications.close(id).catch(() => {});
};
export function clearNotification(ref: string) {
  if (systemNotifications()) closeNotification(ref);
  else hostCall("clearNotifications", { ref });
}
export function setBadge(count: number) {
  if (systemNotifications()) Notifications.setBadge(count).catch(() => {}); // iOS refuses it before the permission
  else hostCall("setBadge", { count });
}
const DEVICES: Record<string, string> = { macos: "Mac", ios: "iPhone", android: "Android", windows: "Windows", linux: "Linux" };

type PushInfo = { supported: boolean; ios: boolean; standalone: boolean; permission: string; subscribed: boolean; endpoint: string | null; device: string };

async function systemInfo(): Promise<PushInfo | null> {
  try {
    const permission = await Notifications.permission();
    if (permission === "unavailable") return null;
    const off = !!(await Storage.getItem(KEYS.notifyOff));
    return { supported: true, ios: false, standalone: true, permission, subscribed: permission === "granted" && !off, endpoint: null, device: DEVICES[platform.os] ?? L("This device", "本设备") };
  } catch {
    return null;
  }
}

/** This device's push state and the steps that change it (the permission prompt needs the press that calls `enable`). */
export function createPush(hub: Hub, success: (message: string) => void, native = phonePush) {
  const info = signal<PushInfo | null>(null);
  const busy = signal(false);
  const note = signal<string | null>(null);
  /** The iPhone app only: "on" when the server pushes here, "unset" when that is not set up yet, null until it is known. */
  const remote = signal<"on" | "unset" | null>(null);
  let endpoint: string | null = null, registering: Promise<void> | null = null;
  /** Once per run: Apple may have given the phone another token, and the server may have dropped it. */
  const register = () => (registering ??= (async () => {
    const r = await registerPhone(native!, hub.api);
    endpoint = r.endpoint;
    remote.set(r.state);
    if (!r.state) registering = null; // not reached: again when the app is next in front
    else if (await Storage.getItem(KEYS.notifyOff)) await unregister(); // turned off while Apple was asked
  })());
  /** Nothing on the phone stops Apple's pushes, so turning them off needs the server. */
  async function unregister() {
    if (endpoint) {
      const r = await hub.api("POST", "/api/push/unsubscribe", { endpoint });
      if (!r.ok) throw new Error(L(`Couldn’t turn off pushes (${r.status || "can’t reach the server"})`, `推送没有关掉（${r.status || "连不上服务器"}）`));
    }
    endpoint = registering = null;
    remote.set(null);
  }
  const refresh = async () => {
    info.set(systemNotifications() ? await systemInfo() : await hostCall<PushInfo>("pushState"));
    if (native && untracked(info)?.subscribed) register().catch(() => {});
  };
  refresh();

  async function run(work: () => Promise<string>) {
    busy.set(true);
    note.set(null);
    try {
      success(await work());
    } catch (e) {
      note.set(e instanceof Error ? e.message : String(e));
    } finally {
      busy.set(false);
      await refresh();
    }
  }
  const enable = () =>
    run(async () => {
      if (systemNotifications()) {
        const permission = await Notifications.requestPermission();
        if (permission === "denied") throw new Error(L("Notifications are blocked. Allow Noob in System Settings, then come back and turn them on.", "通知被拦截了：请在系统设置里允许 Noob 发通知，再回来开启"));
        if (permission !== "granted") throw new Error(L("Notifications aren’t on", "没有开启通知"));
        await Storage.removeItem(KEYS.notifyOff);
        if (native) await Promise.race([register(), new Promise((done) => setTimeout(done, 8000))]); // offline Apple does not answer
        if (untracked(remote) === "on") return L("On. Decisions that need you are pushed to this device.", "已开启：需要你决定的事会推送到这台设备");
        return L("On. Decisions that need you appear as system notifications.", "已开启：需要你决定的事会发到系统通知");
      }
      // Ask the browser first, while the press still counts as the user's gesture.
      const v = hub.api("GET", "/api/push/vapid");
      const key = (await v).data.publicKey;
      if (typeof key !== "string" || !key) throw new Error(L("The server hasn’t set up push yet, so it can’t be turned on", "服务器还没有配置推送，暂时无法开启"));
      const r = await hostCall<{ permission: string; subscription: unknown; device?: string }>("pushEnable", { publicKey: key });
      if (!r) throw new Error(L("Web push isn’t supported here", "这个环境不支持网页推送"));
      if (r.permission === "denied") throw new Error(L("Notifications are blocked. Allow Noob in your browser or system settings, then come back and turn them on.", "通知被拦截了：请在浏览器或系统设置里允许 Noob 发通知，再回来开启"));
      if (r.permission !== "granted" || !r.subscription) throw new Error(L("Notifications aren’t on", "没有开启通知"));
      const s = await hub.api("POST", "/api/push/subscribe", { subscription: r.subscription, device_label: r.device ?? untracked(info)?.device ?? L("Device", "设备") });
      if (!s.ok) throw new Error(L(`Subscription failed (${s.status || "can’t reach the server"})`, `订阅失败（${s.status || "连不上服务器"}）`));
      return L("On. Decisions that need you are pushed to this device.", "已开启：需要你决定的事会推送到这台设备");
    });
  const disable = () =>
    run(async () => {
      if (systemNotifications()) {
        await unregister();
        await Storage.setItem(KEYS.notifyOff, "1");
        for (const id of [...showing]) closeNotification(id);
        return L("Notifications are off on this device", "已关闭这台设备的通知");
      }
      const r = await hostCall<{ endpoint: string | null }>("pushDisable");
      if (r?.endpoint) await hub.api("POST", "/api/push/unsubscribe", { endpoint: r.endpoint });
      return L("Notifications are off on this device", "已关闭这台设备的通知");
    });
  const test = () =>
    run(async () => {
      if (systemNotifications() && untracked(remote) !== "on") {
        showing.add("noob:test");
        if (!(await Notifications.show({ id: "noob:test", title: "Noob", body: L("Test notification: system notifications are working.", "测试通知：系统通知已开通。"), silent: true }))) throw new Error(L("The system didn’t accept the notification", "系统没有接收这条通知"));
        return L("Test notification sent", "测试通知已发出");
      }
      const r = await hub.api("POST", "/api/push/test");
      if (!r.ok) throw new Error(L(`Couldn’t send the test notification (${r.status || "can’t reach the server"})`, `测试通知发送失败（${r.status || "连不上服务器"}）`));
      if (native && !r.data.sent) throw new Error(L(`The test notification wasn’t accepted (${r.data.error ?? "unknown"})`, `测试通知没有被接受（${r.data.error ?? "原因未知"}）`));
      return L("Test notification sent. It should arrive in a few seconds.", "测试通知已发出，几秒内会到");
    });
  /** iOS shows web push only to an app added to the home screen. */
  const needsHomeScreen = () => !!info()?.ios && !info()?.standalone;
  const canAsk = () => !!info()?.supported && !needsHomeScreen();
  return { info, remote, busy, note, refresh, enable, disable, test, needsHomeScreen, canAsk };
}
export type Push = ReturnType<typeof createPush>;

export function Steps(props: { steps: string[] }) {
  return (
    <View style={{ gap: 8 }}>
      <Each of={props.steps}>
        {(s, i) => (
          <View style={{ flexDirection: "row", gap: 10, alignItems: "flex-start" }}>
            <View style={{ width: 22, height: 22, borderRadius: 11, alignItems: "center", justifyContent: "center", backgroundColor: tints.accent }}>
              <Text style={{ fontSize: 12.5, fontWeight: "700", color: colors.accent }}>{String(i() + 1)}</Text>
            </View>
            <Text style={{ flex: 1, fontSize: 15, lineHeight: 22, color: colors.text }}>{s()}</Text>
          </View>
        )}
      </Each>
    </View>
  );
}

export function NotifySettings(props: { push: Push; view: SettingsView | null; save: (patch: Record<string, unknown>) => void; wide: boolean }) {
  const push = props.push;
  const { prefs, setPrefs, state } = notifyModel(push, () => props.view, props.save);
  const row = (): ViewStyle => ({ gap: 12, paddingHorizontal: 16, paddingVertical: 14, borderTopWidth: 0.5, borderTopColor: cardEdge() });
  return (
    <Group title={L("Notifications", "通知")} hint={systemNotifications() ? L("While Noob is running, decisions that need you appear as system notifications. Click one to jump to it.", "Noob 运行时，需要你拍板的事会发系统通知，点开直接到这一条。") : L("Decisions that need you are pushed to your phone. You can pick an option right from the notification.", "需要你拍板的事推送到手机；通知上可以直接选择选项。")}>
      <View style={{ gap: 12, paddingHorizontal: 16, paddingVertical: 14 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <Indicator status={push.info()?.subscribed ? "online" : push.info()?.permission === "denied" ? "error" : "idle"} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={{ fontSize: 15.5, fontWeight: "600", color: colors.text }}>{push.info()?.device ?? L("This device", "本设备")}</Text>
            <Text testID="push-state" style={{ fontSize: 13.5, color: colors.muted }}>{state()}</Text>
          </View>
        </View>
        <If when={push.needsHomeScreen()}>
          <View style={{ gap: 10, padding: 14, borderRadius: radius.inset, backgroundColor: colors.inset, borderWidth: 1, borderColor: colors.line }}>
            <Text style={{ fontSize: 15, fontWeight: "600", color: colors.text }}>{L("Turn on notifications on iPhone", "在 iPhone 上开启通知")}</Text>
            <Steps steps={[L("In Safari, tap the Share button at the bottom", "在 Safari 里点底部的「分享」按钮"), L("Choose “Add to Home Screen”, then tap “Add”", "选「添加到主屏幕」，再点「添加」"), L("Open Noob from the Home Screen, sign in, and tap “Turn on notifications” here", "从主屏幕打开 Noob，登录后回到这里点「开启通知」")]} />
          </View>
        </If>
        <If when={push.info()?.permission === "denied" && !push.needsHomeScreen()}>
          <Text style={{ fontSize: 14, lineHeight: 21, color: colors.muted }}>{systemNotifications() ? L("Allow Noob in System Settings → Notifications, then come back and turn them on.", "在系统设置 → 通知里允许 Noob，再回来开启。") : L("Allow Noob in the browser’s site settings (or System Settings → Notifications), then reload and turn them on.", "在浏览器的网站设置（或系统设置 → 通知）里允许 Noob，然后刷新页面再开启。")}</Text>
        </If>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          <If
            when={push.info()?.subscribed}
            else={<Button testID="push-enable" label={L("Turn on notifications", "开启通知")} icon="bell" variant="primary" loading={push.busy()} disabled={!push.canAsk()} onPress={push.enable} />}
          >
            <Button testID="push-test" label={L("Send test notification", "发送测试通知")} icon="bell" loading={push.busy()} onPress={push.test} />
            <Button testID="push-disable" label={L("Turn off on this device", "关闭本设备通知")} variant="ghost" onPress={push.disable} />
          </If>
        </View>
        <If when={push.note()}>
          <Text testID="push-note" style={{ fontSize: 14, lineHeight: 20, color: colors.danger }}>{push.note()}</Text>
        </If>
      </View>
      <If when={props.view}>
        <View style={row()}>
          <Text style={{ fontSize: 14, fontWeight: "600", color: colors.muted }}>{L("What to push", "推送哪些")}</Text>
          <Each of={NOTIFY_KINDS()}>
            {(k) => (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 36 }}>
                <Text style={{ flex: 1, fontSize: 15.5, color: colors.text }}>{k()[1]}</Text>
                <Switch
                  testID={`notify-${k()[0]}`}
                  label={k()[1]}
                  checked={prefs().kinds[k()[0]]}
                  onChange={(on) => setPrefs({ kinds: { ...prefs().kinds, [k()[0]]: on } })}
                />
              </View>
            )}
          </Each>
        </View>
        <View style={row()}>
          <View style={{ gap: 2 }}>
            <Text style={{ fontSize: 14, fontWeight: "600", color: colors.muted }}>{L("Quiet hours", "免打扰时段")}</Text>
            <Text style={{ fontSize: 13, color: colors.faint }}>{L(`Recorded but not pushed during these hours (time zone ${prefs().tz})`, `这段时间只记下，不推送（时区 ${prefs().tz}）`)}</Text>
          </View>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            <Each of={QUIET_PRESETS()}>
              {(q) => (
                <Chip
                  testID={`quiet-${quietKey(q().value)}`}
                  label={q().label}
                  on={quietKey(q().value) === quietKey(prefs().quiet_hours)}
                  onPress={() => setPrefs({ quiet_hours: q().value })}
                />
              )}
            </Each>
          </View>
        </View>
      </If>
    </Group>
  );
}

// ---------------------------------------------------------------- settings on phones (iOS / Android Settings)

/** What the notification settings show and change, for both layouts. */
export function notifyModel(push: Push, view: () => SettingsView | null, save: (patch: Record<string, unknown>) => void) {
  const tz = "Asia/Singapore";
  const prefs = () => notifyPrefsOf(view(), tz);
  const setPrefs = (change: Partial<NotifyPrefs>) => save(notifyPatch({ ...prefs(), ...change }));
  const state = () => {
    const i = push.info();
    if (!i) return systemNotifications() ? L("System notifications aren’t available here (open the hub’s web page in a phone browser to get push)", "这个环境还不能发系统通知（可以在手机浏览器打开 hub 的网页接收推送）") : L("Web push isn’t supported here (open the hub’s web page in a phone browser)", "这个环境不支持网页推送（请用手机浏览器打开 hub 的网页）");
    if (push.needsHomeScreen()) return L("On iPhone, add Noob to the Home Screen first", "iPhone 需要先把 Noob 添加到主屏幕");
    if (!i.supported) return L("This browser doesn’t support web push", "这个浏览器不支持网页推送");
    if (i.permission === "denied") return systemNotifications() ? L("Blocked by the system", "通知被系统拦截了") : L("Blocked by the browser", "通知被浏览器拦截了");
    if (i.subscribed && push.remote() === "unset") return L("On while Noob is open. Push isn’t set up yet.", "Noob 打开时可用，推送还没有设置好");
    return i.subscribed ? L("On", "已开启") : L("Off", "未开启");
  };
  /** The short form for a row's value. */
  const short = () => {
    const i = push.info();
    if (!i || !i.supported || push.needsHomeScreen()) return L("Unavailable", "不可用");
    if (i.permission === "denied") return L("Blocked", "已拦截");
    if (i.subscribed && push.remote() === "unset") return L("Push not set up yet", "推送还没设置好");
    return i.subscribed ? L("On", "已开启") : L("Off", "未开启");
  };
  return { prefs, setPrefs, state, short };
}
