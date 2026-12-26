// Who is signed in, to which server, and what this device shows: private words, appearance and language.
import { signal, Storage, View } from "nsh";
import { demoLabel, KEYS, parked, toggleDemo } from "../connect";
import { DEMO_EMAIL, isDemo } from "../demo";
import type { Desk } from "../desk";
import { L, lang, LANGS } from "../i18n";
import { LangChoices, pickLang, SegmentedControl, setTheme, THEME_PREFS, type ThemePref, themePref, themeTitle } from "../look";
import { showAlert } from "../parts";
import { Button, Cap, colors, dense, Group, H, Indicator, type IndicatorStatus, raise, Row, Segmented, T, V } from "../ui";
import { AllowIps } from "./access";
import { hostText, priv, PrivateSwitch } from "./parts";

/** What the connection to the server is doing. */
export const connLabel = (c: string) => c === "live" ? L("Server connected", "服务器已连接") : c === "unauthorized" ? L("Signed out", "登录已过期") : c === "blocked" ? L("This network is blocked", "这个网络被拦截了") : L("Reconnecting…", "重连中…");
export const connStatus = (c: string): IndicatorStatus => c === "live" ? "online" : c === "unauthorized" || c === "blocked" ? "error" : "queued";

const stored = signal("");
export const readEmail = () => void Storage.getItem(KEYS.email).then((v) => stored.set(v ?? ""));
/** The address signed in with, "" where this device does not know it. The demo has one of its own: the real one stays out of its pictures. */
export const email = (d: Desk) => (isDemo(d.hub.cfg.url) ? DEMO_EMAIL : stored() && priv(stored()));

const themes = () => THEME_PREFS.map((t) => ({ value: t, label: themeTitle(t), testID: `settings-appearance-${t}` }));
/** A page of its own on a phone. */
export function Appearance() {
  return (
    <>
      <V gap={7}>
        <T t="subh" w={600} c={colors.muted} header style={{ paddingHorizontal: 16 }}>{L("Appearance", "外观")}</T>
        {/* iOS draws its own (Liquid Glass) where the runtime has it. */}
        {SegmentedControl
          ? <SegmentedControl testID="settings-appearance" items={THEME_PREFS.map((t) => ({ title: themeTitle(t) }))} selectedIndex={THEME_PREFS.indexOf(themePref())} onChange={({ index }) => setTheme(THEME_PREFS[index] ?? "system")} />
          : <Segmented<ThemePref> label={L("Appearance", "外观")} options={themes()} value={themePref()} onChange={setTheme} />}
      </V>
      <Group title={L("Language", "语言")}><LangChoices /></Group>
    </>
  );
}

export function AccountSettings(props: { desk: Desk }) {
  const d = props.desk, conn = d.hub.conn;
  readEmail();
  const leaving = signal(false), back = signal(false);
  void parked().then((c) => back.set(!!c));
  /** Once what already reads as sent has left. When it could not, the note about it says so, and the next press leaves all the same. */
  const leave = async (go: () => unknown) => {
    if (leaving()) return;
    leaving.set(true);
    try { if (await d.sender.flush()) await go(); } finally { leaving.set(false); }
  };
  const signOut = async () => {
    const r = await showAlert({
      title: L("Sign out?", "退出登录？"),
      description: L("This device’s notifications are turned off, and opening Noob again takes a new sign-in. The machines keep working.", "这台设备会关闭通知，下次打开要重新登录。机器会继续干活。"),
      actions: [{ id: "cancel", label: L("Cancel", "取消"), role: "cancel" }, { id: "logout", label: L("Sign out", "退出登录"), role: "destructive" }],
    });
    if (r.action === "logout") await leave(d.signOut);
  };
  const host = () => hostText(d.hub.cfg.url);
  const said = (text: string, testID?: string) => <T testID={testID} t="subh" c={colors.muted} lines={1} style={{ flexShrink: 1, maxWidth: "76%" }}>{text}</T>;
  const shown = () => <Row title={L("Show addresses and emails", "显示地址和邮箱")} end={<PrivateSwitch />} sub={d.wide() ? L("Off, they show as ****, so a screenshot or a shared screen gives nothing away", "关着时显示为 ****，截图和共享屏幕时不会泄露") : undefined} />;
  const demo = () => <Row testID="switch-demo" title={demoLabel(d.hub.cfg, back())} go={d.wide()} disabled={leaving()}
    onPress={() => void leave(async () => (await toggleDemo(d.hub.cfg)) || d.signOut())} />;
  return (
    <If when={d.wide()} else={
      <>
        <Group foot={L("You stay signed in on this device and reconnect automatically next time.", "登录状态保存在这台设备上，下次打开自动连接。")}>
          <If when={email(d)}><Row title={L("Email", "邮箱")} end={said(email(d))} /></If>
          <Row title={L("Server", "服务器")} end={said(host(), "account-url")} />
          <Row title={L("Connection", "连接")} end={said(connLabel(conn()))} />
        </Group>
        <Group foot={L("While this is off, server addresses, emails and IPs show as ****, so screenshots and screen sharing stay safe.", "关闭时，服务器地址、邮箱和 IP 都显示为 ****，截图或共享屏幕时不会泄露。")}>{shown()}</Group>
        <AllowIps hub={d.hub} />
        <Group>
          {demo()}
          <Row testID="logout" title={L("Sign out", "退出登录")} disabled={leaving()} onPress={() => void signOut()} />
        </Group>
      </>
    }>
      <H gap={14}>
        <View style={{ width: 52, height: 52, borderRadius: 16, borderCurve: "continuous", alignItems: "center", justifyContent: "center", flexShrink: 0, ...raise() }}><Cap size={32} /></View>
        <V gap={1} style={{ flex: 1 }}>
          <T t="title" lines={1} header>{email(d) || host()}</T>
          <H gap={7}><Indicator size={7} status={connStatus(conn())} /><T testID="account-url" c={colors.muted} lines={1} style={{ flexShrink: 1 }}>{conn() === "live" ? L(`Connected to ${host()}`, `已连接到 ${host()}`) : `${connLabel(conn())} ${host()}`}</T></H>
        </V>
        <Button testID="logout" label={L("Sign out", "退出登录")} disabled={leaving()} onPress={() => void signOut()} />
      </H>
      <Group>
        {shown()}
        <If when={dense()}>
          <Row title={L("Language", "语言")} end={<Segmented label={L("Language", "语言")} options={LANGS.map((l) => ({ value: l.id, label: l.label, testID: `lang-${l.id}` }))} value={lang()} onChange={pickLang} />} />
          <Row title={L("Appearance", "外观")} end={<Segmented<ThemePref> label={L("Appearance", "外观")} options={themes()} value={themePref()} onChange={setTheme} />} />
        </If>
        {demo()}
      </Group>
      <If when={!dense()}><Appearance /></If>
      <AllowIps hub={d.hub} />
    </If>
  );
}
