// The settings of a wide window: its list of pages, and the pages with nothing but plain choices.
import type { Route } from "../desk";
import { signal, View, Scroll, Text, type JSX } from "nsh";
import { demoLabel, toggleDemo } from "../connect";
import { autonomyLabel, patches, automationTitle } from "../hub";
import { L } from "../i18n";
import { type Hub, surfaceEdge, Mark, LangChoices } from "../look";
import { fadeTop, EDGE_FADE, AUTONOMY_DETAIL, SetRow } from "../parts";
import { type Push, NotifySettings } from "../push";
import { SECRETS_HINT, ALLOW_HINT, AllowIpRows } from "./access";
import { MCP_HINT, ACCOUNTS_HINT, AccountRows } from "./accounts";
import { CommandRows } from "./commands";
import { DiscordSettings } from "./discord";
import { McpRows } from "./mcp";
import { hostText, Group, MEDIA_HINT, MediaDaysChoices, PrivateSwitch, Choices } from "./parts";
import { SecretRows } from "./secrets";
import { SlackSettings } from "./slack";
import { type Settings } from "./store";
import { VersionRows } from "./version";
import { type TileColor, type IndicatorStatus, SearchField, hovered, corner, alpha, colors, fill, Indicator, SettingsTile, Button, SettingsItem } from "../ui";

/** The sections of the wide settings page, in its sidebar's order. */
export const SETTINGS_TABS = () => [
  ["notify", L("Notifications", "通知"), "bell"],
  ["permissions", L("Permissions", "权限"), "shield"],
  ["commands", L("Commands", "常用指令"), "terminal"],
  ["mcp", "MCP", "plug"],
  ["claude", L("AI accounts", "AI 账号"), "lock"],
  ["slack", "Slack", "reply"],
  ["discord", "Discord", "chat"],
  ["storage", L("Storage", "存储"), "photos"],
  ["version", L("Version", "版本"), "github"],
  ["account", L("Account", "账号与连接"), "lock"],
] as const;
export type SettingsTab = ReturnType<typeof SETTINGS_TABS>[number][0];

/** Each section's icon tile color, as the system's Settings colors its sections. */
export const TAB_TILE: Record<SettingsTab | "general", TileColor> = {
  notify: "red", permissions: "purple", commands: "gray", mcp: "indigo",
  claude: "clay", slack: "blue", discord: "indigo", storage: "pink", version: "green", account: "blue", general: "blue",
};

/** The sidebar's groups of sections (the account sits above them, as the connection card). */
const SETTINGS_GROUPS: SettingsTab[][] = [["notify", "permissions"], ["commands", "mcp", "claude", "slack", "discord"], ["storage", "version"]];

/** Words that find a section in the settings search besides its name (what is on its page), in both languages. */
const TAB_WORDS: Record<SettingsTab, string> = {
  notify: "push quiet hours alerts 推送 免打扰 提醒",
  permissions: "autonomy approval policy rules gates 自主 审批 规则 边界",
  commands: "slash prompts 指令 斜杠",
  mcp: "servers tools keys secrets oauth 服务 工具 密钥",
  claude: "token api key subscription account 令牌 订阅 账号",
  slack: "messages reply mentions dm token workspace 消息 回复 提及 私信 令牌 工作区",
  discord: "community server bot channels forum digest questions 社区 服务器 机器人 频道 论坛 汇总 问题",
  storage: "images media retention 图片 保留 媒体",
  version: "update upgrade machines code 更新 升级 代码",
  account: "sign out logout server connection language ip allow privacy hide show email 退出 登录 服务器 连接 语言 白名单 隐私 隐藏 显示 邮箱",
};

/** The settings sections whose name or contents match the sidebar's search. */
const matchTabs = (q: string): Set<SettingsTab> => {
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return new Set(SETTINGS_TABS().filter(([k, label]) => {
    const hay = `${label} ${k} ${TAB_WORDS[k]}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  }).map((t) => t[0]));
};

/** What the connection to the server is doing, for the settings' account card. */
export const connLabel = (c: string) => c === "live" ? L("Connected", "已连接") : c === "unauthorized" ? L("Signed out", "登录已过期") : c === "blocked" ? L("Blocked", "已拦截") : L("Reconnecting…", "重连中…");
export const connStatus = (c: string): IndicatorStatus => c === "live" ? "online" : c === "unauthorized" || c === "blocked" ? "error" : "waiting";

/** The wide (desktop, tablet, wide browser) settings page. */
export function TeamSettings(props: { hub: Hub; push: Push; settings: Settings; wide: boolean; onOpen: (r: Route) => void; onConnection: () => void; onDisconnect: () => void }) {
  const { view, error, save } = props.settings;
  props.settings.load();

  const tab = props.settings.tab;
  const on = (k: SettingsTab) => tab() === k;
  const query = signal("");
  const found = () => query().trim() ? matchTabs(query()) : new Set(SETTINGS_TABS().map((t) => t[0]));
  return (
    <View style={{ flex: 1, flexDirection: "row" }}>
      <View testID="settings-nav" role="tablist" style={{ width: 232, gap: 10, paddingHorizontal: 10, paddingTop: 14, paddingBottom: 16, borderRightWidth: 0.5, borderRightColor: surfaceEdge() }}>
        <SearchField
          testID="settings-search"
          value={query()}
          onChange={query.set}
          onSubmit={() => { const first = SETTINGS_TABS().find((t) => found().has(t[0])); if (first) tab.set(first[0]); }}
          onClear={() => query.set("")}
          placeholder={L("Search settings", "搜索设置")}
          clearLabel={L("Clear search", "清除搜索")}
        />
        {/* Under the search field, with no hairline between them: the tabs fade out under it. */}
        <Scroll style={{ flex: 1, maskImage: fadeTop() }}>
          <View style={{ gap: 14, paddingTop: EDGE_FADE }}>
            <If when={found().has("account")}>
              <View
                role="tab"
                testID="settings-tab-account"
                accessibilityLabel={`${SETTINGS_TABS().find((t) => t[0] === "account")![1]}，${connLabel(props.hub.conn())}`}
                accessibilityState={{ selected: on("account") }}
                onPress={() => tab.set("account")}
                hoverStyle={on("account") ? undefined : hovered()}
                style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 8, paddingVertical: 8, borderRadius: corner.item + 2, borderCurve: "continuous", backgroundColor: on("account") ? alpha(colors.text, fill.selected) : undefined }}
              >
                <Mark size={34} />
                <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
                  <Text testID="settings-host" style={{ fontSize: 14, fontWeight: "600", color: colors.text, numberOfLines: 1 }}>{hostText(props.hub.cfg.url)}</Text>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
                    <Indicator status={connStatus(props.hub.conn())} />
                    <Text testID="settings-conn" style={{ fontSize: 12, color: colors.muted, numberOfLines: 1 }}>{connLabel(props.hub.conn())}</Text>
                  </View>
                </View>
              </View>
            </If>
            <Each of={SETTINGS_GROUPS.map((g) => g.filter((k) => found().has(k))).filter((g) => g.length > 0)}>
              {(group) => (
                <View style={{ gap: 1 }}>
                  <Each of={group()}>
                    {(k) => (
                      <View
                        role="tab"
                        testID={`settings-tab-${k()}`}
                        accessibilityLabel={SETTINGS_TABS().find((t) => t[0] === k())![1]}
                        accessibilityState={{ selected: on(k()) }}
                        onPress={() => tab.set(k())}
                        hoverStyle={on(k()) ? undefined : hovered()}
                        style={{ flexDirection: "row", alignItems: "center", gap: 10, height: 34, paddingHorizontal: 8, borderRadius: corner.item + 2, borderCurve: "continuous", backgroundColor: on(k()) ? alpha(colors.text, fill.selected) : undefined }}
                      >
                        <SettingsTile icon={SETTINGS_TABS().find((t) => t[0] === k())![2]} color={TAB_TILE[k()]} />
                        <Text style={{ fontSize: 13.5, fontWeight: on(k()) ? "600" : "400", color: colors.text, numberOfLines: 1 }}>{SETTINGS_TABS().find((t) => t[0] === k())![1]}</Text>
                      </View>
                    )}
                  </Each>
                </View>
              )}
            </Each>
            <If when={found().size === 0}>
              <Text testID="settings-search-empty" style={{ paddingHorizontal: 8, fontSize: 13, color: colors.faint }}>{L("No settings match", "没有匹配的设置")}</Text>
            </If>
          </View>
        </Scroll>
      </View>
    <Scroll style={{ flex: 1 }}>
      <View style={{ width: "100%", maxWidth: 720, alignSelf: "center", gap: 28, paddingHorizontal: props.wide ? 36 : 16, paddingTop: props.wide ? 28 : 18, paddingBottom: 48 }}>
        <If when={error()}>
          <Text testID="settings-note" style={{ alignSelf: "flex-end", fontSize: 13.5, color: error() ? colors.danger : colors.up }}>{error()}</Text>
        </If>
        <If when={on("notify")}>
          <NotifySettings push={props.push} view={view()} save={save} wide={props.wide} />
        </If>
        <If when={on("permissions")}>
          <PermissionSettings settings={props.settings} onOpen={props.onOpen} Wrap={Group} />
        </If>
        <If when={on("commands")}>
        <Group title={L("Commands", "常用指令")} hint={L("Type / in the message box to use one. Built-in commands perform an action; ones you add send a message to Noob.", "在输入框里输入 / 选用。内置指令执行操作，你添加的指令把一段话发给 Noob。")}>
          <CommandRows settings={props.settings} />
        </Group>
        </If>
        <If when={on("mcp")}>
        <Group title={L("MCP servers", "MCP 服务")} hint={MCP_HINT()}>
          <McpRows settings={props.settings} />
        </Group>
        </If>
        <If when={on("claude")}>
        <Group title={L("AI accounts", "AI 账号")} hint={ACCOUNTS_HINT()}>
          <AccountRows settings={props.settings} />
        </Group>
        </If>
        <If when={on("slack")}>
          <SlackSettings hub={props.hub} settings={props.settings} Wrap={Group} />
        </If>
        <If when={on("discord")}>
          <DiscordSettings settings={props.settings} Wrap={Group} />
        </If>
        <If when={on("mcp")}>
        <Group title={L("Keys", "密钥")} hint={SECRETS_HINT()}>
          <SecretRows settings={props.settings} />
        </Group>
        </If>
        <If when={on("storage")}>
        <Group title={L("Image retention", "图片保留")} hint={MEDIA_HINT()}>
          <MediaDaysChoices settings={props.settings} />
        </Group>
        </If>
        <If when={on("version")}>
        <Group title={L("Version", "版本")} hint={L("The code each machine runs. Updating makes every machine pull the latest code, and the primary also redeploys the server.", "每台机器运行的代码。更新会让所有机器拉取最新代码，主控机同时重新发布线上。")}>
          <VersionRows hub={props.hub} onMachine={(host) => props.onOpen({ name: "host", host })} />
        </Group>
        </If>
        <If when={on("account")}>
        <Group title={L("Language", "语言")}>
          <LangChoices />
        </Group>
        <Group title={L("Account", "账号与连接")} hint={L("You stay signed in on this device and reconnect automatically next time.", "登录状态保存在这台设备上，下次打开自动连接。")}>
          <View style={{ flexDirection: props.wide ? "row" : "column", alignItems: props.wide ? "center" : "stretch", gap: 10, paddingHorizontal: 14, paddingVertical: 11 }}>
            <View style={{ flex: props.wide ? 1 : undefined, flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Indicator status={props.hub.conn() === "live" ? "online" : props.hub.conn() === "unauthorized" || props.hub.conn() === "blocked" ? "error" : "waiting"} />
              <Text testID="account-url" style={{ flex: 1, fontSize: 14, color: colors.text, numberOfLines: 1 }}>{hostText(props.hub.cfg.url)}</Text>
            </View>
            <View style={{ flexDirection: "row", gap: 8 }}>
              <Button label={demoLabel(props.hub.cfg)} variant="outline" onPress={() => void toggleDemo(props.hub.cfg)} testID="switch-demo" />
              <Button label={L("Sign out", "退出登录")} variant="danger" onPress={props.onDisconnect} testID="logout" />
            </View>
          </View>
        </Group>
        <Group title={L("IP allow-list", "IP 白名单")} hint={ALLOW_HINT()}>
          <AllowIpRows hub={props.hub} />
        </Group>
        <Group title={L("Privacy", "隐私")} hint={L("Server addresses, emails and IPs show as **** while this is off, so screenshots and screen sharing stay safe.", "关闭时，服务器地址、邮箱和 IP 都显示为 ****，截图或共享屏幕时不会泄露。")}>
          <SettingsItem first style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
            <Text style={{ flex: 1, fontSize: 14.5, color: colors.text }}>{L("Show addresses and emails", "显示地址和邮箱")}</Text>
            <PrivateSwitch />
          </SettingsItem>
        </Group>
        </If>
      </View>
    </Scroll>
    </View>
  );
}

type Choice = { id: string; label: string; detail?: string; testID: string };

// ---------------------------------------------------------------- permissions

/** 权限: how far Noob goes on its own, the kinds of work that differ, and what stays the owner's whatever is set here. */
export function PermissionSettings(props: { settings: Settings; onOpen: (r: Route) => void; Wrap: (p: { title: string; hint?: string; children: JSX.Element }) => JSX.Element }) {
  const { view, error, save } = props.settings;
  const Wrap = props.Wrap;
  const levels = () => (view()?.options.autonomy ?? []).map((l) => ({ id: l, label: autonomyLabel(l), detail: AUTONOMY_DETAIL()[l] }));
  /** The automations whose level is their own; a project's own level is on the project's page. */
  const own = () => (view()?.effective.routines ?? []).filter((r) => r.autonomy_own);
  return (
    <If when={view()} else={<Text style={{ paddingHorizontal: 32, fontSize: 14, color: colors.faint }}>{error() ? L("Couldn’t load settings", "设置读取失败") : L("Loading…", "读取中…")}</Text>}>
      <Wrap title={L("How far Noob goes by itself", "Noob 自己能做到哪一步")} hint={L("Applies to all work. An automation or a project can have its own level on its page.", "对所有工作生效。自动化和项目可以在各自的页面里单独设置。")}>
        <Choices
          label={L("Autonomy", "自主程度")}
          choices={levels().map((l) => ({ id: l.id, label: l.label, detail: l.detail, testID: `autonomy-${l.id}` }))}
          selected={view()!.effective.autonomy}
          onPick={(l) => save(patches.level(l))}
        />
      </Wrap>
      <If when={own().length}>
        <Wrap title={L("Automations with their own level", "单独设置过的自动化")}>
          <Each of={own()} key={(r) => r.name}>
            {(r, i) => <SetRow first={i() === 0} label={automationTitle(r())} value={autonomyLabel(r().autonomy ?? "")} chevron onPress={() => props.onOpen({ name: "automation", id: r().name })} testID={`own-level-${r().name}`} />}
          </Each>
        </Wrap>
      </If>
      <Wrap title={L("Always yours to decide", "始终由你决定")} hint={L("Noob cannot change these by learning: skills and memory say how to work, only this page, the policy file and your answers say what is allowed.", "Noob 不能靠学习改变这些：Skill 和记忆只说明怎么做事，能不能做只看这一页、规则文件和你的答复。")}>
        <SetRow first label={L("Merges, releases, money, secrets, production", "合并、发布、付款、密钥、生产环境")} detail={L("Noob asks with a decision card and waits for your answer, at every level above.", "无论上面选哪一档，Noob 都会先发决策卡，等你答复后再做。")} />
        <SetRow label={L("The full policy", "规则全文")} chevron onPress={() => props.onOpen({ name: "doc", path: "policies/autonomy.md" })} testID="open-policy" />
      </Wrap>
    </If>
  );
}
