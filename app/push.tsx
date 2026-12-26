// Notifications on this device: asking for them, showing them, and their settings.
import { cleanup, host, Notifications, Storage, platform, signal, untracked, View } from "nsh";
import { Menu } from "nsh/base";
import { hostCall, KEYS } from "./connect";
import type { Desk } from "./desk";
import { type SettingsView, NOTIFY_KINDS, type NotifyKind, QUIET_PRESETS, type QuietHours, quietKey, notifyPrefsOf, type NotifyPrefs, timeOf, weekday } from "./hub";
import { L, lang } from "./i18n";
import { type Hub } from "./look";
import { Push as phonePush, registerPhone } from "./native-push";
import { clockIn, notificationFor } from "./notify";
import { Problem } from "./parts";
import { NotRead } from "./settings/parts";
import { Button, Cap, colors, dense, float, Group, H, Icon, key, menuBox, menuEnter, MenuPanel, MenuRow, Row, Segmented, soft, Switch, T, V, well } from "./ui";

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
export const DEVICES: Record<string, string> = { macos: "Mac", ios: platform.idiom === "pad" ? "iPad" : "iPhone", android: "Android", windows: "Windows", linux: "Linux" };

type PushInfo = { supported: boolean; ios: boolean; standalone: boolean; permission: string; subscribed: boolean; endpoint: string | null; device: string; /** A browser that shows buttons on a notification. */ answers?: boolean };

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

// ---------------------------------------------------------------- settings: what is sent, and when

/** What the notification settings show and change, for both layouts. */
export function notifyModel(push: Push, view: () => SettingsView | null, save: (patch: Record<string, unknown>) => void) {
  /** Quiet hours are the owner's: in the time zone of the device they were set on. */
  const tz = new Intl.DateTimeFormat().resolvedOptions().timeZone;
  const prefs = () => notifyPrefsOf(view(), tz);
  /** Only what changed: the server keeps the rest, which another device may have changed since. */
  const setKind = (kind: NotifyKind, on: boolean) => save({ notify_prefs: { kinds: { [kind]: on } } });
  const setQuiet = (quiet_hours: QuietHours) => save({ notify_prefs: { quiet_hours, tz } });
  const state = () => {
    const i = push.info();
    if (!i) return systemNotifications() ? L("System notifications aren’t available here (open Noob’s web page in a phone browser to get push)", "这个环境还不能发系统通知（可以在手机浏览器打开 Noob 的网页接收推送）") : L("Web push isn’t supported here (open Noob’s web page in a phone browser)", "这个环境不支持网页推送（请用手机浏览器打开 Noob 的网页）");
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
  return { prefs, setKind, setQuiet, state, short };
}

const KIND_DETAIL = (): Record<NotifyKind, string> => ({
  decision: L("What needs your call", "需要你拍板的事"), menu: L("What could follow a finished job", "做完一件事后可以接着做什么"), proposals: L("What Noob would like to do", "Noob 自己想做的事"),
  login: L("An account needs signing in again", "某个账号要重新登录"), result: L("A task is done, or could not be done", "任务做完了，或者没做成"),
});

/** A notification as it arrives. `answers`: some browsers show buttons; the iPhone's come with a long press. */
function Arrives(props: { answers: boolean }) {
  const n = () => notificationFor({ kind: "decision", text: dense() ? L("Merge PR #42 (fix for the flaky login test)?", "合并 PR #42（登录测试修复）吗？") : L("Merge PR #42 (fix for the flaky login test)? A small change, CI is green. Recommended: merge", "合并 PR #42（登录测试修复）吗？改动很小，CI 全绿。建议：合并") }, { lang: lang() })!;
  const mark = () => (dense() ? 38 : 40);
  return (
    <View testID="notify-preview" accessibilityLabel={L("An example of a notification", "通知的样子")} style={{ gap: 11, padding: 12, width: "100%", maxWidth: dense() ? 372 : undefined, borderRadius: dense() ? 20 : 24, borderCurve: "continuous", ...float() }}>
      <H gap={11} style={{ alignItems: "flex-start" }}>
        <View style={{ width: mark(), height: mark(), borderRadius: 11, borderCurve: "continuous", flexShrink: 0, alignItems: "center", justifyContent: "center", ...soft() }}><Cap size={25} /></View>
        <V style={{ flex: 1 }}>
          <H gap={8}><T t={dense() ? "row" : "subh"} w={600} lines={1} style={{ flex: 1 }}>{n().title}</T><T t="foot" c={colors.muted}>{L("now", "现在")}</T></H>
          <T t={dense() ? "row" : "subh"} w={400}>{n().body}</T>
        </V>
      </H>
      <If when={props.answers}>
        <H gap={8}>
          {[L("Merge", "合并"), L("Wait for a review", "等再审一次")].map((x) => <View style={{ flex: 1, height: dense() ? 28 : 40, borderRadius: dense() ? 9 : 20, borderCurve: "continuous", alignItems: "center", justifyContent: "center", ...soft() }}><T t={dense() ? "row" : "subh"} w={600} lines={1}>{x}</T></View>)}
        </H>
      </If>
    </View>
  );
}

const minutes = (hm: string) => { const [h, m] = hm.split(":").map(Number); return h * 60 + m; };
/** The parts of a day, 0..1, the quiet hours cover: two where they pass midnight. */
export const quietParts = (q: QuietHours): [number, number][] => {
  if (!q) return [];
  const a = minutes(q.start) / 1440, b = minutes(q.end) / 1440;
  return a < b ? [[a, b]] : [[0, b], [a, 1]].filter(([x, y]) => y > x) as [number, number][];
};
/** A day in one groove, its quiet hours filled in; in a window with where the day is `now`. */
function DayStrip(props: { quiet: QuietHours; tz: string; now: number }) {
  const h = () => (dense() ? 28 : 8), ink = () => { const { boxShadow: _, ...rest } = key(); return rest; };
  const now = () => minutes(clockIn(props.tz, new Date(props.now))) / 1440;
  return (
    <V gap={4}>
      <View testID="quiet-strip" style={{ height: h(), borderRadius: dense() ? 9 : 4, borderCurve: "continuous", overflow: "hidden", ...well() }}>
        <Each of={quietParts(props.quiet)}>{(p) => <View style={{ position: "absolute", top: 0, bottom: 0, left: `${p()[0] * 100}%`, width: `${(p()[1] - p()[0]) * 100}%`, ...ink() }} />}</Each>
        <If when={dense()}><View style={{ position: "absolute", top: 0, bottom: 0, left: `${now() * 100}%`, width: 2, backgroundColor: colors.text, boxShadow: `0 0 0 1px ${colors.surface}` }} /></If>
      </View>
      <H style={{ justifyContent: "space-between" }}>{(dense() ? ["00:00", "06:00", "12:00", "18:00", "24:00"] : ["0", "6", "12", "18", "24"]).map((x) => <T t="cap" c={colors.muted} num>{x}</T>)}</H>
    </V>
  );
}

/** Notifications: what they look like on this device, which are sent, and when none are. */
export function NotifySettings(props: { desk: Desk }) {
  const d = props.desk, push = d.push, view = d.settings.view;
  const { prefs, setKind, setQuiet, state } = notifyModel(push, view, d.settings.save);
  const now = signal(Date.now()), timer = setInterval(() => now.set(Date.now()), 5000);
  cleanup(() => clearInterval(timer));
  void push.refresh(); // allowed or blocked in the system's settings meanwhile
  const on = () => !!push.info()?.subscribed;
  const device = () => push.info()?.device ?? L("This device", "本设备");
  const count = () => Object.values(prefs().kinds).filter(Boolean).length;
  const web = !systemNotifications(), answers = () => !!push.info()?.answers;
  const blocked = () => push.info()?.permission === "denied" && !push.needsHomeScreen();
  /** Why nothing arrives, where the reason is not simply that it is off. */
  const off = () => (push.info()?.supported && !blocked() && !push.needsHomeScreen() ? L(`${device()} gets no notifications.`, `这台设备（${device()}）收不到推送。`) : state());
  const quiet = () => quietKey(prefs().quiet_hours), pickQuiet = (id: string) => setQuiet(QUIET_PRESETS().find((q) => quietKey(q.value) === id)!.value);
  const quietLabel = () => QUIET_PRESETS().find((q) => quietKey(q.value) === quiet())?.label ?? `${prefs().quiet_hours?.start}–${prefs().quiet_hours?.end}`;
  const how = () => (web ? (answers() ? L("A press opens the card it is about. You can also answer right on the notification.", "点开直接到这一条，也可以在通知上直接选。") : L("A press opens the card it is about.", "点开直接到这一条。"))
    : push.remote() === "on" ? L("They arrive with the app closed, too. Press and hold one with two or three options to answer it there.", "App 关着也会推送。有两三个选项的，长按通知就能直接答复。")
    : L("While Noob is running, what needs your call appears as a system notification. A press opens it.", "Noob 运行时，需要你拍板的事会发系统通知，点开直接到这一条。"));
  const night = () => L("Sign-ins and urgent decisions are sent all the same.", "登录提醒和紧急决定照样推送。")
    + (prefs().tz === new Intl.DateTimeFormat().resolvedOptions().timeZone ? "" : L(` Time zone: ${prefs().tz}.`, `按 ${prefs().tz} 的时间。`)); // only where it is not this device's
  const enable = (ink?: boolean) => <Button testID="push-enable" label={L("Turn on notifications", "开启通知")} icon="bell" variant={ink && push.canAsk() && !blocked() ? "primary" : undefined} size={ink ? "lg" : "md"} loading={push.busy()} disabled={!push.canAsk()} onPress={push.enable} />;
  const kinds = () => NOTIFY_KINDS().map(([k, title]) => (
    <Row title={title} sub={KIND_DETAIL()[k]} end={<Switch testID={`notify-${k}`} label={title} checked={prefs().kinds[k]} onChange={(v) => setKind(k, v)} />} />
  ));
  /** What stands in the way, and what to do about it. */
  const Help = () => (
    <>
      <Problem testID="push-note" text={push.note() ?? ""} />
      <If when={on() && push.remote() === "unset"}><T testID="push-unset" t="subh" c={colors.muted}>{state()}</T></If>
      <If when={blocked() && !push.note()}><T t="subh" c={colors.muted}>{web ? L("Allow Noob in the browser’s site settings (or System Settings → Notifications), then reload and turn them on.", "在浏览器的网站设置（或系统设置 → 通知）里允许 Noob，然后刷新页面再开启。") : L("Allow Noob in System Settings → Notifications, then come back and turn them on.", "在系统设置 → 通知里允许 Noob，再回来开启。")}</T></If>
      <If when={push.needsHomeScreen()}>
        <Group title={L("Turn on notifications on iPhone", "在 iPhone 上开启通知")}>
          {[L("In Safari, tap the Share button at the bottom", "在 Safari 里点底部的「分享」按钮"), L("Choose “Add to Home Screen”, then tap “Add”", "选「添加到主屏幕」，再点「添加」"), L("Open Noob from the Home Screen, sign in, and tap “Turn on notifications” here", "从主屏幕打开 Noob，登录后回到这里点「开启通知」")]
            .map((s, i) => <Row lead={<T t="head" num>{String(i + 1)}</T>} title={s} lines={0} />)}
        </Group>
      </If>
    </>
  );
  return (
    <If when={d.wide()} else={
      <>
        <View testID="phone-notify" style={{ minHeight: 247, justifyContent: "space-between", gap: 8, paddingTop: 11, paddingHorizontal: 10, paddingBottom: 10, borderRadius: 34, borderCurve: "continuous", ...well() }}>
          <V style={{ alignItems: "center" }}>
            <T w={700} num style={{ fontSize: 58, lineHeight: 58, letterSpacing: -2 }}>{timeOf(new Date(now()).toISOString())}</T>
            <T t="subh" c={colors.muted} align="center">{on() && prefs().quiet_hours ? L(`${quietLabel()} noted, not sent`, `${quietLabel()} 只记下，不推送`) : weekday(new Date(now()))}</T>
          </V>
          <If when={on() && prefs().kinds.decision} else={
            <T testID="push-state" t="subh" c={colors.muted} align="center" style={{ paddingHorizontal: 20, paddingBottom: 46 }}>{on() ? L("Decisions are not sent. They wait for you in Today.", "决定不推送，只在「今天」里等你。") : off()}</T>
          }><Arrives answers={answers()} /></If>
        </View>
        <Help />
        <If when={!on()}>{enable(true)}</If>
        <If when={view()} else={<NotRead settings={d.settings} />}>
          <Group title={L("What is sent", "推送哪些")} foot={on() ? how() : undefined}>{kinds()}</Group>
          <Group foot={prefs().quiet_hours ? night() : undefined}>
            <Menu align="end" offset={6} margin={8} popupStyle={menuBox()} popupStartingStyle={menuEnter()} trigger={
              <View role="button" testID="quiet-menu" accessibilityLabel={[L("Quiet hours", "免打扰时段"), quietLabel()].join(L(", ", "，"))}>
                <Row title={L("Quiet hours", "免打扰时段")} trail={quietLabel()} end={<Icon name="updown" size={16} weight={2.2} tint={colors.muted} />} />
              </View>
            }>
              <MenuPanel>{QUIET_PRESETS().map((q) => <MenuRow testID={`quiet-${quietKey(q.value)}`} label={q.label} checked={quietKey(q.value) === quiet()} onSelect={() => pickQuiet(quietKey(q.value))} />)}</MenuPanel>
            </Menu>
            <If when={prefs().quiet_hours}><View style={{ paddingHorizontal: 16, paddingBottom: 12, paddingTop: 2 }}><DayStrip quiet={prefs().quiet_hours} tz={prefs().tz} now={now()} /></View></If>
          </Group>
        </If>
        <If when={on()}>
          <H gap={10} style={{ flexWrap: "wrap" }}>
            <Button testID="push-test" size="lg" grow label={L("Send a test", "发送测试通知")} loading={push.busy()} onPress={push.test} />
            <Button testID="push-disable" size="lg" grow label={L("Turn off here", "关闭本设备通知")} disabled={push.busy()} onPress={push.disable} />
          </H>
        </If>
      </>
    }>
      <H gap={20} style={{ flexWrap: "wrap", rowGap: 14 }}>
        <V gap={2} style={{ flexGrow: 1, flexShrink: 1, flexBasis: 210 }}>
          <T t="subh" c={colors.muted}>{device()}</T>
          <T testID="push-state" t="huge" header style={dense() ? { fontSize: 34, lineHeight: 42 } : undefined}>{!on() ? (blocked() ? L("Blocked", "通知被拦截了") : L("Nothing is sent here", "不会收到通知")) : !view() ? L("On", "已开启") : count() === 5 ? L("All five kinds are sent", "五种都会推送") : count() ? L(`${count()} of 5 kinds are sent`, `推送其中 ${count()} 种`) : L("No kind is sent", "哪种都不推送")}</T>
          <If when={!on() && !blocked() && !push.canAsk()}><T c={colors.muted}>{state()}</T></If>
        </V>
        <If when={on()} else={enable()}><Arrives answers={answers()} /></If>
      </H>
      <Help />
      <If when={view()} else={<NotRead settings={d.settings} />}>
        <Group title={L("What is sent", "推送哪些")} foot={on() ? how() : undefined} trailing={on() ? <H gap={2}>
          <Button testID="push-disable" size="sm" variant="ghost" label={L("Turn off on this device", "关闭本设备通知")} disabled={push.busy()} onPress={push.disable} />
          <Button testID="push-test" size="sm" label={L("Send test notification", "发送测试通知")} loading={push.busy()} onPress={push.test} />
        </H> : undefined}>{kinds()}</Group>
        <Group title={L("Quiet hours", "免打扰时段")} foot={L("Noted but not sent during these hours. ", "这段时间只记下，不推送；") + night()}>
          <V gap={14} style={{ padding: 14 }}>
            <Segmented fill label={L("Quiet hours", "免打扰时段")} options={QUIET_PRESETS().map((q) => ({ value: quietKey(q.value), label: q.label, testID: `quiet-${quietKey(q.value)}` }))} value={quiet()} onChange={pickQuiet} />
            <DayStrip quiet={prefs().quiet_hours} tz={prefs().tz} now={now()} />
          </V>
        </Group>
      </If>
    </If>
  );
}
