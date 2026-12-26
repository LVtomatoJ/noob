// Parts the settings pages share: groups, choices, and values that stay hidden until asked for.
import { View, Text, signal, Storage, type JSX, platform, Scroll, safeArea } from "nsh";
import { isDemo } from "../demo";
import { MEDIA_DAYS, mediaDaysOf, patches } from "../hub";
import { L } from "../i18n";
import { surfaceEdge } from "../look";
import { Field, MONO } from "../parts";
import { type Settings } from "./store";
import { hovered, focusRing, touch, radius, alpha, colors, tints, SettingsGroup, Switch, IconButton, Button, Icon, SettingsChoices, isDark } from "../ui";

// ---------------------------------------------------------------- team settings

export function Chip(props: { label: string; on: boolean; onPress: () => void; testID?: string; accessibilityLabel?: string }) {
  return (
    <View
      role="button"
      testID={props.testID}
      accessibilityLabel={props.accessibilityLabel}
      accessibilityState={{ selected: props.on }}
      onPress={props.onPress}
      hoverStyle={props.on ? undefined : hovered()}
      focusStyle={focusRing()}
      style={{
        minHeight: touch ? 40 : 34,
        minWidth: 34,
        justifyContent: "center",
        alignItems: "center",
        paddingHorizontal: 12,
        borderRadius: radius.control,
        borderCurve: "continuous",
        borderWidth: 0.5,
        borderColor: props.on ? alpha(colors.text, 0.2) : surfaceEdge(),
        backgroundColor: props.on ? tints.accent : colors.surface,
        transitionProperty: "background-color, border-color",
        transitionDuration: 120,
      }}
    >
      <Text style={{ textAlign: "center", fontSize: 14, fontWeight: props.on ? "600" : "400", color: props.on ? colors.accent : colors.text }}>{props.label}</Text>
    </View>
  );
}

/** A settings section: the gallery's Card (a title above one flat surface). */
export const Group = SettingsGroup;

/**
 * The server address, the sign-in email, account emails and IP addresses show as `****` while private info is hidden, so a
 * screenshot or someone looking over the shoulder does not leak them. One switch on the Account page shows or hides all of
 * them; hidden is the default and the choice is kept on this device.
 */
export const PRIVATE_KEY = "hub.showPrivate";
export const revealed = signal(false);
const MASK = "****";
const setRevealed = (on: boolean) => { revealed.set(on); void Storage.setItem(PRIVATE_KEY, on ? "1" : "0"); };
/** `value` as it is while private info is shown, else `****`. */
export const priv = (value: string) => revealed() ? value : MASK;
/** An account by its name: only one that is an email or an address is private, a name the owner chose is not. */
export const privName = (value: string) => /@|:\/\//.test(value) ? priv(value) : value;
/** The server as a title: its host without the scheme, `****` while hidden (the public demo hub stays readable). */
export const hostText = (url: string) => revealed() || isDemo(url) ? url.replace(/^https?:\/\//, "") : MASK;
/** The one switch that shows or hides every private value in the app. */
export function PrivateSwitch() {
  return <Switch testID="show-private" label={L("Show addresses and emails", "显示地址和邮箱")} checked={revealed()} onChange={setRevealed} />;
}

/** A stored key with only its middle hidden, "sk-ant-api03-AbCd••••wxyz": the shared prefix (sk-ant-oat01-, sk-) plus
 *  four characters, then the last four, so keys that all start alike can still be told apart. At least half stays hidden. */
export const maskSecret = (v: string) => {
  const pre = v.match(/^sk-ant-[a-z]+\d*-|^sk-/i)?.[0].length ?? 0;
  const head = pre + 4, tail = 4;
  return head + tail > v.length / 2 ? "•".repeat(8) : `${v.slice(0, head)}••••${v.slice(-tail)}`;
};

/** One stored credential in the account editor. As a label it shows the value (a key masked, with a toggle to show it);
 *  Edit turns it into a field that starts with the old value. `value` is undefined while loading, null when unreadable. */
export function CredentialRow(props: { title: string; masked: boolean; value: string | null | undefined; at?: string; draft: string | undefined;
  onDraft: (v: string) => void; onDelete?: () => void; testID: string }) {
  const show = signal(false);
  const text = () => props.value === undefined ? L("Loading…", "读取中…")
    : props.value === null ? (props.at ? L(`saved ${props.at}`, `${props.at} 保存`) : L("saved", "已保存"))
    : props.masked && !show() ? maskSecret(props.value) : props.value;
  return (
    <If when={props.draft === undefined} else={
      <Field label={props.title} value={props.draft ?? ""} onChange={props.onDraft} autoFocus testID={`${props.testID}-input`}
        hint={L("Saved when you press Save; left empty, the stored value stays.", "点保存后生效；清空则保持原值。")} />
    }>
      <View testID={props.testID} style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 30 }}>
        <Text style={{ fontSize: 13.5, color: colors.text }}>{props.title}</Text>
        <Text testID={`${props.testID}-value`} style={{ flex: 1, minWidth: 0, fontFamily: MONO, fontSize: 12.5, color: colors.muted, numberOfLines: 1, userSelect: show() || !props.masked ? "text" : "none" }}>{text()}</Text>
        <If when={props.masked && typeof props.value === "string"}>
          <IconButton icon={show() ? "eye-off" : "eye"} size="sm" label={show() ? L(`Hide ${props.title}`, `隐藏 ${props.title}`) : L(`Show ${props.title}`, `显示 ${props.title}`)}
            onPress={() => show.update((x) => !x)} testID={`${props.testID}-show`} />
        </If>
        <Button size="sm" variant="ghost" label={L("Edit", "编辑")} disabled={props.value === undefined} onPress={() => props.onDraft(props.value ?? "")} testID={`${props.testID}-edit`} />
        <If when={props.onDelete}>
          <IconButton icon="close" size="sm" label={L(`Delete ${props.title}`, `删除 ${props.title}`)} onPress={() => props.onDelete?.()} testID={`${props.testID}-delete`} />
        </If>
      </View>
    </If>
  );
}

/** The end of a stored key's row: masked dots and a chevron, the whole row opening its editor. */
export function SetSecretMark() {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      <Text style={{ fontFamily: MONO, fontSize: 13, color: colors.faint }}>••••••</Text>
      <Icon name="chevron" size={14} tint={colors.faint} />
    </View>
  );
}

export const MEDIA_HINT = () => L("How long screenshots and images in the chat are kept. They’re deleted when they expire.", "聊天里的截图和图片保存多久，过期后自动删除。");

/** How long images are kept: 7, 14, 30 or 90 days. */
export function MediaDaysChoices(props: { settings: Settings }) {
  const { view, save } = props.settings;
  return (
    <Choices
      label={L("Image retention", "图片保留")}
      choices={MEDIA_DAYS.map((d) => ({ id: String(d), label: L(`${d} days`, `${d} 天`), testID: `media-days-${d}` }))}
      selected={view() ? String(mediaDaysOf(view())) : null}
      onPick={(id) => save(patches.mediaDays(Number(id)))}
    />
  );
}

/** Pick one of a few: a radio set of rows, the chosen one checked. */
export const Choices = SettingsChoices;

/** A page of sections on the grouped background. */
export function Grouped(props: { testID?: string; settings?: Settings; children: JSX.Element }) {
  return (
    <View style={{ flex: 1, backgroundColor: platform.os === "ios" ? (isDark() ? "#1c1c1e" : "#f2f2f2") : colors.background }}>
      <If when={props.settings}><SaveNote settings={props.settings!} /></If>
      <Scroll testID={props.testID} style={{ flex: 1 }}>
        <View style={{ width: "100%", maxWidth: 640, alignSelf: "center", gap: 24, paddingTop: 16, paddingBottom: Math.max(32, safeArea().bottom + 16) }}>{props.children}</View>
      </Scroll>
    </View>
  );
}

function SaveNote(props: { settings: Settings }) {
  return (
    <If when={props.settings.error()}>
      <Text testID="settings-note" style={{ paddingHorizontal: 32, paddingVertical: 8, fontSize: 13, color: props.settings.error() ? colors.danger : colors.up }}>
        {props.settings.error()}
      </Text>
    </If>
  );
}
