// The sidebar of a wide window, and the account menu at its foot.
import logoDark from "./logo-dark.png";
import logoLight from "./logo-light.png";
import { type Signal, View, Text, Image, Scroll, safeArea, signal, Storage, platform, type ViewStyle, Keyboard, keymap } from "nsh";
import { MenuItem, Dialog, Menu, Submenu } from "nsh/base";
import { isAvailable as hasWindow, titleBar } from "nsh/desktop";
import { KEYS } from "./connect";
import { isDemo, DEMO_EMAIL } from "./demo";
import { type Place, PLACES } from "./desk";
import { L, LANGS, lang } from "./i18n";
import { type Hub, desktopChrome, type ThemePref, themeTitle, themePref, setTheme, SegmentedControl, THEME_PREFS, pickLang } from "./look";
import { confirmEndTask } from "./pages/task";
import { fadeTop, fadeBottom, EDGE_FADE, since, dialogLayer, Section, SetRow } from "./parts";
import { type Channels, type MessageReads } from "./reads";
import { priv, Choices, revealed } from "./settings/parts";
import {
  colors, Icon, Count, MenuRow, size, isDark, IconButton, SidebarRow, Indicator, touch, menuRow, font, corner, glass,
  alpha, type IconName, MenuSep, hovered, menuRowHover, radius, menuBox, menuEnter, PopIn,
} from "./ui";
import { UpdateRow } from "./updates-view";

// ---------------------------------------------------------------- sidebar

/** A section heading; pass `open` to make the section collapsible by clicking the heading. */
function SideHeading(props: { title: string; count?: number | string; accent?: boolean; open?: Signal<boolean>; testID?: string }) {
  const o = props.open;
  return (
    <View testID={props.testID} onPress={o ? () => o.set(!o()) : undefined} role={o ? "button" : undefined} style={{ flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 20, paddingTop: 18, paddingBottom: 6, cursor: o ? "pointer" : undefined }}>
      <Text style={{ flexShrink: 1, fontSize: 12, fontWeight: "600", color: colors.muted, letterSpacing: 0.4 }}>{props.title}</Text>
      <If when={o}><Icon name={o?.() ? "chevron-up" : "chevron-down"} size={12} tint={colors.faint} /></If>
      <View style={{ flex: 1 }} />
      <If when={props.count}>
        <If when={props.accent} else={<Text style={{ fontSize: 12.5, color: colors.faint, fontVariant: ["tabular-nums"] }}>{String(props.count)}</Text>}>
          <Count value={props.count!} />
        </If>
      </If>
    </View>
  );
}

function SideEmpty(props: { text: string }) {
  return <Text style={{ fontSize: 13.5, color: colors.faint, paddingHorizontal: 20, paddingVertical: 6 }}>{props.text}</Text>;
}

/** How far the wide layout's floating sidebar sits from the window's edges. */
export const sidebarInset = 8;

/** How many projects the sidebar lists: the most recently active ones, and every one with something unread. */
const PROJECTS_SHOWN = 5;

export function Sidebar(props: {
  hub: Hub;
  /** The place shown, or the one the shown page was opened from. */
  place: () => Place | null;
  onPlace: (p: Place) => void;
  /** What waits for the owner on a page: decisions, proposed skill changes. */
  waits: () => number;
  proposals: () => number;
  task: () => string | null;
  onTask: (id: string) => void;
  onSettings: () => void;
  channels: Channels;
  channel: () => string | null;
  onChannel: (slug: string) => void;
  onClose?: () => void;
  chrome?: boolean;
  onCollapse?: () => void;
  /** Unread messages in the conversation on this device, and reading them all. */
  unread: () => number;
  onReadAll: () => void;
  onRestart: () => void;
}) {
  const s = () => props.hub.status();
  // the right-click menu: end a task that can't go on without opening it
  const endTask = async (id: string, done: boolean) => {
    const running = (s()?.active ?? []).some((a) => a.id === id);
    if (await confirmEndTask(id, done, running)) await props.hub.api("POST", "/api/tasks/cancel", done ? { id, done: true } : { id }).catch(() => {});
  };
  const taskItems = (id: string) => [
    <MenuRow testID={`side-done-${id}`} icon="check" label={L("Mark as done", "标记完成")} onSelect={() => void endTask(id, true)} />,
    <MenuRow testID={`side-cancel-${id}`} icon="close" danger label={L("Cancel task", "取消任务")} onSelect={() => void endTask(id, false)} />,
  ];
  const projects = () => props.channels.list().filter((c) => c.status !== "archived" || c.slug === props.channel());
  const shownProjects = () => projects().filter((c, i) => i < PROJECTS_SHOWN || c.slug === props.channel() || props.channels.unread(c) > 0);
  const rowText = () => ({ flex: 1, minWidth: 0, fontSize: 14.5, color: colors.text, numberOfLines: 1 }) as const;
  return (
    <View style={{ flex: 1, minWidth: 0 }}>
      <View
        desktop={{ windowDrag: true }}
        // the floating panel starts below the window's top: its row stays centered on the title bar, level with the window controls
        style={{ height: props.chrome ? size.bar - sidebarInset : size.bar, paddingBottom: props.chrome ? sidebarInset : 0, flexDirection: "row", alignItems: "center", gap: 10, paddingLeft: (props.chrome && hasWindow ? Math.max(0, titleBar().left - sidebarInset) : 0) + 18, paddingRight: 10 }}
      >
        {/* The app icon's cap without its tile: white on a dark appearance, ink on a light one. It sits in the rows' icon
            column, and the name starts where their labels do. */}
        <Image src={isDark() ? logoDark : logoLight} accessibilityLabel="" style={{ width: 18, height: 18, marginLeft: 2, marginRight: -2 }} />
        <Text style={{ flex: 1, fontSize: props.chrome && desktopChrome ? 14 : 16, fontWeight: "600", color: colors.text }}>Noob</Text>
        <If when={props.onClose}>
          <IconButton icon="close" label={L("Close menu", "收起菜单")} onPress={() => props.onClose?.()} />
        </If>
        <If when={props.onCollapse}>
          <IconButton icon="sidebar" size={props.chrome && desktopChrome ? "sm" : undefined} label={L("Hide sidebar", "隐藏侧栏")} tooltip={false} onPress={() => props.onCollapse?.()} />
        </If>
      </View>
      {/* The list fades out under the header and above the account row (`EDGE_FADE`), neither parted from it by a
          hairline, rather than being cut off at its edges; its ends clear the fades, so its first and last rows read in
          full at rest. The top fade is on a view around the scroll: a view takes one mask. */}
      <View style={{ flex: 1, minWidth: 0, maskImage: fadeTop() }}>
      <Scroll testID="sidebar-scroll" style={{ flex: 1, minWidth: 0, maskImage: fadeBottom() }}>
        {/* Keep intrinsic text widths from expanding the scrollable content. */}
        <View style={{ width: "100%", minWidth: 0, overflow: "hidden", paddingBottom: 16 }}>
          <View testID="side-nav" style={{ paddingTop: EDGE_FADE }}>
            <Each of={PLACES()} key={(p) => p[0]}>
              {(p) => {
                const id = p()[0], here = () => props.place() === id;
                const waits = () => (id === "workbench" ? props.waits() : id === "skills" ? props.proposals() : 0);
                return (
                  <SidebarRow onPress={() => props.onPlace(id)} selected={here()} title={p()[1]} menu={id === "workbench" ? (
                    <MenuRow testID="read-all" disabled={!props.unread()} label={L("Mark all as read", "全部标为已读")} onSelect={props.onReadAll} />
                  ) : undefined}>
                    <Icon name={p()[2]} size={17} tint={here() ? colors.text : colors.muted} />
                    <Text testID={`nav-${id}`} style={{ ...rowText(), fontWeight: here() ? "600" : "400" }}>{p()[1]}</Text>
                    <If when={id === "workbench" && !here() && props.unread()}>
                      <Text testID="nav-unread" accessibilityLabel={L(`${props.unread()} unread`, `${props.unread()} 条未读`)} style={{ fontSize: 12.5, fontWeight: "600", color: colors.accent, fontVariant: ["tabular-nums"] }}>{String(props.unread())}</Text>
                    </If>
                    <If when={waits()}>
                      <Count testID={`nav-${id}-count`} accessibilityLabel={L(`${waits()} waiting for you`, `${waits()} 项等你处理`)} value={waits()} />
                    </If>
                  </SidebarRow>
                );
              }}
            </Each>
          </View>

          <SideHeading title={L("In progress", "进行中")} count={s()?.active.length || undefined} />
          <Each of={s()?.active ?? []} key={(a) => a.id}>
            {(a) => (
              <SidebarRow onPress={() => props.onTask(a().id)} selected={props.task() === a().id} title={`${a().id} · ${a().title}${a().host ? ` @ ${a().host}` : ""}`} menu={taskItems(a().id)}>
                <Indicator status="running" />
                <Text style={rowText()}>{a().title}</Text>
                <Text style={{ fontSize: 12.5, color: colors.faint, fontVariant: ["tabular-nums"] }}>{since(a().started)}</Text>
              </SidebarRow>
            )}
          </Each>
          <If when={!s()?.active.length}>
            <SideEmpty text={L("Idle", "空闲")} />
          </If>

          <If when={shownProjects().length}>
            <SideHeading testID="side-projects" title={L("Recent projects", "最近项目")} />
            <Each of={shownProjects()} key={(c) => c.slug}>
              {(c) => {
                const unread = () => props.channels.unread(c());
                return (
                  <SidebarRow onPress={() => props.onChannel(c().slug)} selected={props.channel() === c().slug} title={c().goal || c().name}>
                    <Text testID={`side-project-${c().slug}`} style={{ ...rowText(), color: unread() || props.channel() === c().slug ? colors.text : colors.muted, fontWeight: unread() ? "600" : "400" }}>{c().name}</Text>
                    <If when={unread()}>
                      <Text testID={`side-project-unread-${c().slug}`} accessibilityLabel={L(`${unread()} unread`, `${unread()} 条未读`)} style={{ fontSize: 12.5, fontWeight: "600", color: colors.accent, fontVariant: ["tabular-nums"] }}>{String(unread())}</Text>
                    </If>
                  </SidebarRow>
                );
              }}
            </Each>
          </If>
        </View>
      </Scroll>
      </View>
      <UpdateRow onRestart={props.onRestart} />
      {/* The account row follows the list's fade with no gap above it: the list fades straight into it. */}
      <View
        style={{
          minHeight: touch ? 56 : undefined,
          flexDirection: "row",
          alignItems: "center",
          gap: 4,
          paddingHorizontal: 10,
          paddingBottom: touch ? safeArea().bottom : 8,
        }}
      >
        <View style={{ flex: 1, minWidth: 0 }}>
          <UserMenu hub={props.hub} onSettings={props.onSettings} reads={props.channels.reads} />
        </View>
      </View>
    </View>
  );
}

/** The sidebar account, opening the user menu (settings, appearance, language). */
function UserMenu(props: { hub: Hub; onSettings: () => void; reads: MessageReads }) {
  /** The signed-in account: its email, shown as the local part; the server address stays out of the UI. */
  const email = signal("");
  void Storage.getItem(KEYS.email).then((e) => email.set(isDemo(props.hub.cfg.url) ? DEMO_EMAIL : e ?? ""));
  const account = () => email().split("@")[0] ?? "";
  // A pointer gets a compact popup at the trigger; a finger gets the sheet at the bottom with rows it can hit.
  const touch = platform.os === "ios" || platform.os === "android";
  /** iOS shows the system's own pull-down menu (`MenuButton`'s UIMenu) instead of the drawn one below. */
  const ios = platform.os === "ios";
  const m = touch
    ? { row: 52, padX: 16, gap: 12, icon: 20, label: 16, value: 14, avatar: 44, name: 20, mail: 14, seg: 44, segH: 44, sepX: 12 }
    // desktops: the shared menu row's measures (`menuRow`)
    : { row: menuRow.height, padX: menuRow.padX, gap: menuRow.gap, icon: menuRow.icon, label: menuRow.label.fontSize, value: font.xs, avatar: 30, name: font.sm, mail: font.xs, seg: 28, segH: 22, sepX: menuRow.padX };
  const sheet = (): ViewStyle => ({ left: 12, right: 12, bottom: Math.max(12, safeArea().bottom), padding: 12 });
  const surface = (): ViewStyle => touch
    // Android: opaque, as the sheet sits over the sidebar's own rows.
    ? { backgroundColor: colors.raised, borderRadius: corner.sheet, borderCurve: "continuous", boxShadow: "0 10px 40px rgba(0,0,0,0.18)", ...sheet() }
    // No minWidth here: the language submenu takes this same style and should fit its rows; the menu gets its width from its header.
    // Windows: a popup's layer does not see the window under it, so its blur has nothing to blur; it stays all but opaque.
    : { ...glass(colors.surface, 12), ...(platform.os === "windows" ? { backgroundColor: alpha(colors.surface, 0.96) } : {}), padding: 5 };
  const row = (): ViewStyle => ({ flexDirection: "row", alignItems: "center", gap: m.gap, ...(touch ? { minHeight: m.row, paddingVertical: 12 } : { height: m.row }), paddingHorizontal: m.padX, borderRadius: touch ? 12 : 7, borderCurve: "continuous" });
  const label = (text: string) => <Text style={{ flex: 1, minWidth: 0, fontSize: m.label, color: colors.text, ...(touch ? {} : { numberOfLines: 1 }) }}>{text}</Text>;
  const lead = (name: IconName) => <Icon name={name} size={m.icon} tint={colors.muted} />;
  const sep = () => <MenuSep />;
  /** A group of rows on Android's sheet. */
  const group = () => colors.surface;
  /** The current appearance's segment: a raised field (iOS shows the system menu's checks instead). */
  const selectedSegment = (): ViewStyle => ({ backgroundColor: colors.field, boxShadow: "0 1px 2px rgba(0,0,0,0.14)" });
  /** One of the two appearances, as a segment whose raised thumb marks the current one. */
  /** One appearance of the account menu's segments: Auto (the system's, as it switches), Light or Dark. */
  const appearance = (pref: ThemePref, icon: IconName) => (
    <MenuItem testID={`theme-${pref}`} accessibilityLabel={themeTitle(pref)}
      role="menuitemradio" checked={themePref() === pref} closeOnSelect={false}
      onSelect={() => { if (themePref() !== pref) setTheme(pref); }}
      activeStyle={hovered()}
      style={{ ...(touch ? { flex: 1, minHeight: m.segH, flexDirection: "row", gap: 8, padding: 8 } : { width: m.seg, height: m.segH }), alignItems: "center", justifyContent: "center", borderRadius: touch ? 8 : 6, borderCurve: "continuous",
        ...(themePref() === pref ? selectedSegment() : {}) }}>
      <Icon name={icon} size={touch ? 20 : 14} tint={themePref() === pref ? colors.text : colors.muted} />
      <If when={touch}><Text style={{ fontSize: 16, color: themePref() === pref ? colors.text : colors.muted }}>{themeTitle(pref)}</Text></If>
    </MenuItem>
  );
  const radio = (text: string, on: () => boolean, pick: () => void, testID: string) => (
    <MenuItem testID={testID} role="menuitemradio" checked={on()} onSelect={() => !on() && pick()} hoverStyle={menuRowHover()} activeStyle={menuRowHover()} style={{ ...row(), ...(touch ? { backgroundColor: group(), marginTop: 4 } : { minWidth: 136 }) }}>
      {label(text)}
      <View style={{ width: m.icon }}>
        <If when={on()}>
          <Icon name="check" size={m.icon - 2} tint={colors.text} />
        </If>
      </View>
    </MenuItem>
  );
  const menuLabel = () => L("Account menu", "用户菜单");
  /** The menu is open: its trigger keeps its hover fill meanwhile, so the bar reads as the one the menu belongs to. */
  const menuShown = signal(false);
  const triggerStyle = (): ViewStyle => ({ ...(menuShown() ? hovered() : {}), width: "100%", flexDirection: "row", alignItems: "center", gap: 8, minHeight: touch ? 44 : 36, paddingLeft: 10, paddingRight: 10, borderRadius: radius.control, borderCurve: "continuous" });
  const triggerContent = () => <>
    <Text testID="user-account" style={{ flex: 1, fontSize: 13, fontWeight: "500", color: colors.text, numberOfLines: 1 }}>{account() || L("Account", "账户")}</Text>
    <Icon name="chevron-up" size={12} tint={colors.faint} />
  </>;
  if (ios) {
    /** iOS: the system sheet, its rows in the grouped-list style of Settings. */
    const open = signal(false);
    /** The sheet's rows' height, which it rests at (an estimate until they are laid out). */
    const height = signal(360);
    /** Closes the sheet, then does what the row is for. */
    const then = (work: () => void) => () => { open.set(false); work(); };
    dialogLayer(open, () => open.set(false));
    const icon = (name: IconName) => <Icon name={name} size={20} tint={colors.muted} />;
    return (
      <>
        <View role="button" testID="user-menu" accessibilityLabel={menuLabel()} onPress={() => { Keyboard.dismiss(); open.set(true); }} activeStyle={hovered()} style={triggerStyle()}>
          {triggerContent()}
        </View>
        {/* The system's own sheet (UIKit): as tall as its rows, with the grabber, and on iOS 26 its floating glass. */}
        <Dialog
          open={open()}
          onOpenChange={({ open: o }) => open.set(o)}
          presentation="pageSheet"
          detents={[{ height: height() }]}
          grabber
          accessibilityLabel={menuLabel()}
        >
          <View onLayout={({ bounds }) => height.set(Math.ceil(bounds.size.height))} style={{ gap: 22, paddingTop: 28, paddingBottom: 4 }}>
            <View testID="user-sheet" style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 20, paddingTop: 4 }}>
              <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                <Text style={{ fontSize: 20, fontWeight: "600", color: colors.text, numberOfLines: 1 }}>{account() || L("Account", "账户")}</Text>
                <If when={email()}>
                  <Text style={{ fontSize: 14, color: colors.muted, numberOfLines: 1 }}>{priv(email())}</Text>
                </If>
              </View>
            </View>
            <Section title={L("Appearance", "外观")} glass>
              {SegmentedControl
                ? <View style={{ paddingHorizontal: 16, paddingVertical: 12 }}>
                    <SegmentedControl testID="menu-appearance"
                      items={THEME_PREFS.map((t) => ({ title: themeTitle(t) }))}
                      selectedIndex={THEME_PREFS.indexOf(themePref())}
                      onChange={({ index }) => setTheme(THEME_PREFS[index] ?? "system")} />
                  </View>
                // A runtime without the native control: the same choice as rows.
                : <Choices label={L("Appearance", "外观")}
                    choices={THEME_PREFS.map((t) => ({ id: t, label: themeTitle(t), testID: `theme-${t}` }))}
                    selected={themePref()}
                    onPick={(id) => setTheme(id as ThemePref)} />}
            </Section>
            <Section title={L("Language", "语言")} glass>
              {SegmentedControl
                ? <View style={{ paddingHorizontal: 16, paddingVertical: 12 }}>
                    <SegmentedControl testID="menu-language"
                      items={LANGS.map((l) => ({ title: l.label }))}
                      selectedIndex={Math.max(0, LANGS.findIndex((l) => l.id === lang()))}
                      onChange={({ index }) => { const l = LANGS[index]; if (l && l.id !== lang()) pickLang(l.id); }} />
                  </View>
                : <Choices label={L("Language", "语言")}
                    choices={LANGS.map((l) => ({ id: l.id, label: l.label, testID: `menu-lang-${l.id}` }))}
                    selected={lang()}
                    onPick={(id) => pickLang(id)} />}
            </Section>
            <Section glass>
              <SetRow first label={L("Settings", "设置")} leading={icon("settings")} inset={48} chevron onPress={then(props.onSettings)} testID="settings" />
              <SetRow label={L("Mark all as read", "全部已读")} leading={icon("check")} inset={48} disabled={!props.reads.main().length} onPress={then(props.reads.all)} testID="mark-all-read" />
            </Section>
          </View>
        </Dialog>
      </>
    );
  }
  return (
    <Menu
      // The trigger sits at the foot of the sidebar: the menu always opens above it.
      placement="top"
      align="start"
      // Opening the account menu (settings, theme, language) on a phone hides the keyboard first.
      onOpenChange={(e) => { menuShown.set(e.open); if (e.open) Keyboard.dismiss(); }}
      offset={6}
      margin={8}
      // On a desktop the popup box carries the glass and its shadow, which a surface inside it would have clipped.
      popupStyle={touch ? surface() : menuBox(surface())}
      popupStartingStyle={touch ? undefined : menuEnter("top")}
      backdropClass="bg-scrim"
      trigger={
        <View role="button" testID="user-menu" accessibilityLabel={menuLabel()} hoverStyle={hovered()} style={triggerStyle()}>
          {triggerContent()}
        </View>
      }
    >
      <View>
      <View style={{ ...(touch ? {} : { minWidth: 254 }), flexDirection: "row", alignItems: "center", gap: touch ? 12 : 10, paddingHorizontal: m.padX, paddingTop: touch ? 12 : 6, paddingBottom: touch ? 24 : 7 }}>
        <View style={{ flex: 1, minWidth: 0, gap: touch ? 4 : 1 }}>
          <Text style={{ fontSize: m.name, fontWeight: "600", color: colors.text, numberOfLines: 1 }}>{account() || L("Account", "账户")}</Text>
          <If when={revealed() && email()}>
            <Text style={{ fontSize: m.mail, color: colors.muted, numberOfLines: 1 }}>{email()}</Text>
          </If>
        </View>
      </View>
      <If when={!touch}>{sep()}</If>
      <View style={touch ? { backgroundColor: group(), borderRadius: 12, borderCurve: "continuous" } : {}}>
        <MenuItem testID="mark-all-read" disabled={!props.reads.main().length} onSelect={props.reads.all} hoverStyle={menuRowHover()} activeStyle={menuRowHover()} disabledStyle={{ opacity: 0.4 }} style={row()}>
          {lead("check")}{label(L("Mark all as read", "全部已读"))}
        </MenuItem>
        <MenuItem testID="settings" onSelect={props.onSettings} hoverStyle={menuRowHover()} activeStyle={menuRowHover()} style={row()}>
          {lead("settings")}
          {label(L("Settings…", "设置…"))}
          <If when={touch} else={<Text style={{ fontSize: 12, color: colors.faint }}>{keymap.label("mod+,")}</Text>}><Icon name="chevron" size={14} tint={colors.faint} /></If>
        </MenuItem>
        <Submenu offset={4}
          trigger={<View testID="menu-language" hoverStyle={menuRowHover()} activeStyle={menuRowHover()} style={row()}>
            {lead("globe")}
            {label(L("Language", "语言"))}
            <Text style={{ fontSize: m.value, color: colors.muted }}>{LANGS.find((l) => l.id === lang())?.label ?? "English"}</Text>
            <Icon name="chevron" size={touch ? 14 : 12} tint={colors.faint} />
          </View>}
          back={<View testID="menu-language-back" activeStyle={hovered()} style={row()}><Icon name="back" size={m.icon} tint={colors.muted} />{label(L("Back", "返回"))}</View>}>
          <PopIn side="right">
            <Each of={LANGS}>{(l) => radio(l().label, () => lang() === l().id, () => pickLang(l().id), `menu-lang-${l().id}`)}</Each>
          </PopIn>
        </Submenu>
      </View>
      <View style={touch ? { gap: 8, paddingTop: 16, paddingHorizontal: 4 } : { ...row(), height: 34 }}>
        <If when={!touch}>{lead(isDark() ? "moon" : "sun")}</If>
        <Text style={{ ...(touch ? { paddingHorizontal: 12 } : { flex: 1 }), fontSize: touch ? 14 : m.label, color: touch ? colors.muted : colors.text }}>{L("Appearance", "外观")}</Text>
        <View style={{ flexDirection: "row", gap: touch ? 4 : 2, padding: touch ? 4 : 2, borderRadius: touch ? 12 : 8, borderCurve: "continuous", backgroundColor: alpha(colors.text, 0.07) }}>
          {appearance("system", "sun-moon")}
          {appearance("light", "sun")}
          {appearance("dark", "moon")}
        </View>
      </View>
      </View>
    </Menu>
  );
}
