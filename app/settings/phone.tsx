// The settings on a phone: one page per part.
import { platform, View, Text,  } from "nsh";
import { demoLabel, toggleDemo } from "../connect";
import { autonomyLabel, mediaDaysOf, NOTIFY_KINDS, QUIET_PRESETS, quietKey } from "../hub";
import { L, LANGS, lang } from "../i18n";
import { type Hub, type Route, Mark, SegmentedControl, THEME_PREFS, themeTitle, themePref, setTheme, type ThemePref, LangChoices } from "../look";
import { SetRow, Section, showAlert } from "../parts";
import { type Push, notifyModel, Steps } from "../push";
import { SECRETS_HINT, ALLOW_HINT, AllowIpRows } from "./access";
import { MCP_HINT, ACCOUNTS_HINT, AccountRows } from "./accounts";
import { CommandRows } from "./commands";
import { DiscordSettings } from "./discord";
import { type SettingsTab, SETTINGS_TABS, TAB_TILE, connLabel, connStatus, PermissionSettings } from "./index";
import { McpRows } from "./mcp";
import { Grouped, hostText, Choices, MEDIA_HINT, MediaDaysChoices, PrivateSwitch } from "./parts";
import { SecretRows } from "./secrets";
import { slackShort, SlackSettings } from "./slack";
import { type Settings } from "./store";
import { VersionRows } from "./version";
import { type IconName, SettingsTile, colors, Indicator, Icon, Switch } from "../ui";

/** The pages the phone's settings index pushes: the wide page's tabs, plus 通用 (appearance and language). */
export type PhoneSection = SettingsTab | "general";
export const phoneSectionTitle = (s: PhoneSection) => s === "general" ? (platform.os === "ios" ? L("Appearance & language", "外观与语言") : L("Language", "语言")) : SETTINGS_TABS().find((t) => t[0] === s)?.[1] ?? s;
const phoneSectionIcon = (s: PhoneSection): IconName => s === "general" ? "globe" : SETTINGS_TABS().find((t) => t[0] === s)?.[2] ?? "settings";

/**
 * 设置 on a phone: an index in the style of the system's Settings, one row per section. Each row pushes the section's
 * page on the navigation stack (notifications push their own page directly).
 */
export function PhoneSettings(props: { hub: Hub; push: Push; settings: Settings; onOpen: (r: Route) => void; onDisconnect: () => void }) {
  const { view } = props.settings;
  props.settings.load();
  const notify = notifyModel(props.push, view, props.settings.save);
  const eff = () => view()?.effective;
  const row = (s: PhoneSection, first: boolean, value?: () => string | undefined) => (
    <SetRow
      first={first}
      leading={<SettingsTile icon={phoneSectionIcon(s)} color={TAB_TILE[s]} size={29} />}
      inset={57}
      label={phoneSectionTitle(s)}
      value={value?.()}
      chevron
      onPress={() => props.onOpen(s === "notify" ? { name: "notify" } : { name: "settings", section: s })}
      testID={s === "notify" ? "settings-notify" : `settings-section-${s}`}
    />
  );
  return (
    <Grouped testID="phone-settings" settings={props.settings}>
      <Section>
        {/* The connection, as the system's Settings opens with the account: the server, how it is connected. */}
        <View
          role="button"
          testID="settings-section-account"
          accessibilityLabel={`${phoneSectionTitle("account")}，${hostText(props.hub.cfg.url)}，${connLabel(props.hub.conn())}`}
          onPress={() => props.onOpen({ name: "settings", section: "account" })}
          class="active:bg-raised"
          style={{ flexDirection: "row", alignItems: "center", gap: 14, paddingLeft: 16, paddingRight: 14, paddingVertical: 12 }}
        >
          <Mark size={52} />
          <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
            <Text style={{ fontSize: 19, fontWeight: "600", color: colors.text, numberOfLines: 1 }}>{hostText(props.hub.cfg.url)}</Text>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Indicator status={connStatus(props.hub.conn())} />
              <Text testID="settings-conn" style={{ fontSize: 14, color: colors.muted, numberOfLines: 1 }}>{connLabel(props.hub.conn())}{L(" · Account & connection", " · 账号与连接")}</Text>
            </View>
          </View>
          <Icon name="chevron" size={16} tint={colors.faint} />
        </View>
      </Section>
      <Section>
        {row("notify", true, notify.short)}
        {row("permissions", false, () => eff() ? autonomyLabel(eff()!.autonomy ?? "") : undefined)}
        {row("general", false, () => LANGS.find((l) => l.id === lang())?.label)}
      </Section>
      <Section title={L("Tools", "工具")}>
        {row("commands", true)}
        {row("mcp", false)}
        {row("claude", false)}
        {row("slack", false, () => slackShort(eff()?.slack))}
        {row("discord", false)}
      </Section>
      <Section title={L("System", "系统")}>
        {row("storage", true, () => view() ? L(`${mediaDaysOf(view())} days`, `${mediaDaysOf(view())} 天`) : undefined)}
        {row("version", false)}
      </Section>
    </Grouped>
  );
}

/** One section of 设置 on a phone, pushed from the index. */
export function PhoneSettingsSection(props: { section: PhoneSection; hub: Hub; push: Push; settings: Settings; onOpen: (r: Route) => void; onDisconnect: () => void }) {
  props.settings.load();
  const is = (s: PhoneSection) => props.section === s;
  async function logout() {
    const r = await showAlert({
      title: L("Sign out?", "退出登录？"),
      description: L("Notifications will be turned off on this device, and you’ll need to sign in again next time.", "这台设备会关闭通知，下次打开需要重新登录。"),
      actions: [
        { id: "cancel", label: L("Cancel", "取消"), role: "cancel" },
        { id: "logout", label: L("Sign out", "退出登录"), role: "destructive" },
      ],
    });
    if (r.action === "logout") props.onDisconnect();
  }
  return (
    <Grouped testID={`phone-settings-${props.section}`} settings={props.settings}>
      <If when={is("general")}>
        <If when={platform.os === "ios"}>
          {/* iOS: the system's segmented control (Liquid Glass on iOS 26); the account menu has the same choice as checks. */}
          <Section title={L("Appearance", "外观")}>
            {SegmentedControl
              ? <View style={{ paddingHorizontal: 16, paddingVertical: 12 }}>
                  <SegmentedControl testID="settings-appearance"
                    items={THEME_PREFS.map((t) => ({ title: themeTitle(t) }))}
                    selectedIndex={THEME_PREFS.indexOf(themePref())}
                    onChange={({ index }) => setTheme(THEME_PREFS[index] ?? "system")} />
                </View>
              // A runtime without the native control: the same choice as rows, like the language below.
              : <Choices label={L("Appearance", "外观")}
                  choices={THEME_PREFS.map((t) => ({ id: t, label: themeTitle(t), testID: `settings-appearance-${t}` }))}
                  selected={themePref()}
                  onPick={(id) => setTheme(id as ThemePref)} />}
          </Section>
        </If>
        <Section title={L("Language", "语言")}>
          <LangChoices />
        </Section>
      </If>
      <If when={is("permissions")}>
        <PermissionSettings settings={props.settings} onOpen={props.onOpen} Wrap={Section} />
      </If>
      <If when={is("commands")}>
        <Section hint={L("Type / in the message box to use one. Built-in commands perform an action; ones you add send a message to Noob.", "在输入框里输入 / 选用。内置指令执行操作，你添加的指令把一段话发给 Noob。")}>
          <CommandRows settings={props.settings} />
        </Section>
      </If>
      <If when={is("mcp")}>
        <Section title={L("MCP servers", "MCP 服务")} hint={MCP_HINT()}>
          <McpRows settings={props.settings} />
        </Section>
        <Section title={L("Keys", "密钥")} hint={SECRETS_HINT()}>
          <SecretRows settings={props.settings} />
        </Section>
      </If>
      <If when={is("claude")}>
        <Section hint={ACCOUNTS_HINT()}>
          <AccountRows settings={props.settings} />
        </Section>
      </If>
      <If when={is("slack")}>
        <SlackSettings hub={props.hub} settings={props.settings} Wrap={Section} />
      </If>
      <If when={is("discord")}>
        <DiscordSettings settings={props.settings} Wrap={Section} />
      </If>
      <If when={is("storage")}>
        <Section title={L("Image retention", "图片保留")} hint={MEDIA_HINT()}>
          <MediaDaysChoices settings={props.settings} />
        </Section>
      </If>
      <If when={is("version")}>
        <Section hint={L("The code each machine runs. Updating makes every machine pull the latest code, and the primary also redeploys the server.", "每台机器运行的代码。更新会让所有机器拉取最新代码，主控机同时重新发布线上。")}>
          <VersionRows hub={props.hub} onMachine={(host) => props.onOpen({ name: "host", host })} />
        </Section>
      </If>
      <If when={is("account")}>
        <Section hint={L("You stay signed in on this device and reconnect automatically next time.", "登录状态保存在这台设备上，下次打开自动连接。")}>
          <SetRow
            first
            leading={<Indicator status={props.hub.conn() === "live" ? "online" : props.hub.conn() === "unauthorized" || props.hub.conn() === "blocked" ? "error" : "waiting"} />}
            label={hostText(props.hub.cfg.url)}
          />
          <SetRow label={demoLabel(props.hub.cfg)} onPress={() => void toggleDemo(props.hub.cfg)} testID="switch-demo" inset={0} />
        </Section>
        <Section title={L("IP allow-list", "IP 白名单")} hint={ALLOW_HINT()}>
          <AllowIpRows hub={props.hub} />
        </Section>
        <Section title={L("Privacy", "隐私")} hint={L("Server addresses, emails and IPs show as **** while this is off, so screenshots and screen sharing stay safe.", "关闭时，服务器地址、邮箱和 IP 都显示为 ****，截图或共享屏幕时不会泄露。")}>
          <SetRow first label={L("Show addresses and emails", "显示地址和邮箱")} trailing={<PrivateSwitch />} />
        </Section>
        <Section>
          <SetRow first label={L("Sign out", "退出登录")} tone="danger" onPress={() => void logout()} testID="logout" />
        </Section>
      </If>
    </Grouped>
  );
}

/** 通知 on a phone: this device, what is pushed, and the quiet hours. */
export function PhoneNotify(props: { push: Push; settings: Settings }) {
  const push = props.push;
  const { view, save } = props.settings;
  const notify = notifyModel(push, view, save);
  return (
    <Grouped testID="phone-notify" settings={props.settings}>
      <Section title={L("This device", "本设备")} hint={L("When on, important messages are pushed to this device.", "开启后，重要消息会推送到这台设备。")}>
        <SetRow first label={push.info()?.device ?? L("This device", "本设备")} trailing={<Text testID="push-state" style={{ fontSize: 16, color: colors.muted }}>{notify.short()}</Text>} />
        <If
          when={push.info()?.subscribed}
          else={<SetRow label={L("Turn on notifications", "开启通知")} tone="accent" disabled={!push.canAsk() || push.busy()} onPress={push.enable} testID="push-enable" />}
        >
          <SetRow label={L("Send test notification", "发送测试通知")} tone="accent" disabled={push.busy()} onPress={push.test} testID="push-test" />
          <SetRow label={L("Turn off on this device", "关闭本设备通知")} tone="danger" onPress={push.disable} testID="push-disable" />
        </If>
      </Section>
      <If when={push.note()}>
        <Text testID="push-note" style={{ marginTop: -20, paddingHorizontal: 32, fontSize: 13, color: colors.danger }}>{push.note()}</Text>
      </If>
      <If when={push.needsHomeScreen()}>
        <Section title={L("Turn on notifications on iPhone", "在 iPhone 上开启通知")}>
          <View style={{ padding: 16 }}>
            <Steps steps={[L("In Safari, tap the Share button at the bottom", "在 Safari 里点底部的「分享」按钮"), L("Choose “Add to Home Screen”, then tap “Add”", "选「添加到主屏幕」，再点「添加」"), L("Open Noob from the Home Screen, sign in, and tap “Turn on notifications” here", "从主屏幕打开 Noob，登录后回到这里点「开启通知」")]} />
          </View>
        </Section>
      </If>
      <If when={push.info()?.permission === "denied" && !push.needsHomeScreen()}>
        <Text style={{ paddingHorizontal: 32, fontSize: 13, lineHeight: 18, color: colors.muted }}>{L(`${notify.state()}: allow Noob in the browser’s site settings (or System Settings → Notifications), then reload and turn it on.`, `${notify.state()}：在浏览器的网站设置（或系统设置 → 通知）里允许 Noob，然后刷新页面再开启。`)}</Text>
      </If>
      <If when={view()}>
        <Section title={L("What to push", "推送哪些")}>
          <Each of={NOTIFY_KINDS()}>
            {(k, i) => (
              <SetRow
                first={i() === 0}
                label={k()[1]}
                trailing={
                  <Switch
                    testID={`notify-${k()[0]}`}
                    label={k()[1]}
                    checked={notify.prefs().kinds[k()[0]]}
                    onChange={(on) => notify.setPrefs({ kinds: { ...notify.prefs().kinds, [k()[0]]: on } })}
                  />
                }
              />
            )}
          </Each>
        </Section>
        <Section title={L("Quiet hours", "免打扰时段")} hint={L(`Recorded but not pushed during these hours (time zone ${notify.prefs().tz}).`, `这段时间只记下，不推送（时区 ${notify.prefs().tz}）。`)}>
          <Choices
            label={L("Quiet hours", "免打扰时段")}
            choices={QUIET_PRESETS().map((q) => ({ id: quietKey(q.value), label: q.label, testID: `quiet-${quietKey(q.value)}` }))}
            selected={quietKey(notify.prefs().quiet_hours)}
            onPick={(id) => notify.setPrefs({ quiet_hours: QUIET_PRESETS().find((q) => quietKey(q.value) === id)!.value })}
          />
        </Section>
      </If>
    </Grouped>
  );
}
