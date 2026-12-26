// The language, the theme and the window's material, and how wide the window is.
// MenuButton and SegmentedControl through the namespaces: runtimes before NSH's native iOS controls (longbridge/nsh#1736)
// lack these exports, and a missing named import would fail to link. Without them iOS keeps the drawn menu and choices.
import * as nshBase from "nsh/base";
import * as nshMobile from "nsh/mobile";
import { type ViewStyle, type JSX, Storage, signal, setColorScheme, colorScheme, platform, View, windowSize } from "nsh";
import { isAvailable as hasWindow } from "nsh/desktop";
import { createHub, KEYS } from "./connect";
import { type PageRoute } from "./desk";
import { lang, LANG_KEY, L, LANGS } from "./i18n";
import { Choices } from "./settings/parts";
import { type PhoneSection } from "./settings/phone";
import { sidebarInset } from "./sidebar";
import { colors, alpha, isDark, touch } from "./ui";

/** One row of the system menu `MenuButton` shows: an action, a submenu (`items`) or an inline group (`inline`). */
type MenuButtonItem = { id: string; label: string; icon?: string; disabled?: boolean; checked?: boolean; inline?: boolean; items?: MenuButtonItem[] };
type MenuButtonProps = { testID?: string; accessibilityLabel?: string; title?: string; items: MenuButtonItem[]; onSelect: (event: { id: string }) => void; style?: ViewStyle; children?: JSX.Element };
type SegmentedControlProps = { testID?: string; items: { title: string }[]; selectedIndex: number; onChange: (event: { index: number }) => void };
const MenuButton = (nshBase as { MenuButton?: (props: MenuButtonProps) => JSX.Element }).MenuButton;
export const SegmentedControl = (nshMobile as { SegmentedControl?: (props: SegmentedControlProps) => JSX.Element }).SegmentedControl;
export type Hub = ReturnType<typeof createHub>;

export function pickLang(id: string) {
  if (id !== "en" && id !== "zh") return;
  lang.set(id);
  Storage.setItem(LANG_KEY, id);
}

/** English or Chinese; the app speaks English until the owner picks. */
export function LangChoices() {
  return (
    <Choices
      label={L("Language", "语言")}
      choices={LANGS.map((l) => ({ id: l.id, label: l.label, testID: `lang-${l.id}` }))}
      selected={lang()}
      onPick={pickLang}
    />
  );
}

/** The appearance the user chose: the system's (the default), or one of its own. */
export type ThemePref = "system" | "light" | "dark";
export const themePref = signal<ThemePref>("system");
export function setTheme(pref: ThemePref) {
  themePref.set(pref);
  setColorScheme(pref);
  if (pref === "system") Storage.removeItem(KEYS.theme);
  else Storage.setItem(KEYS.theme, pref);
}
export function toggleTheme() {
  setTheme(colorScheme() === "dark" ? "light" : "dark");
}
/** The three appearances, for the iOS segmented controls (Auto first, as the system's own). */
export const THEME_PREFS: ThemePref[] = ["system", "light", "dark"];
export const themeTitle = (pref: ThemePref) => pref === "system" ? L("Auto", "自动") : pref === "light" ? L("Light", "浅色") : L("Dark", "深色");

// ---------------------------------------------------------------- small pieces (the gallery's idioms)

/** Shared edge for controls and grouped settings surfaces. */
export const surfaceEdge = () => colors.line;
/** The desktops whose window has a system material behind it (`nsh.json` `window.backdrop`): macOS's sidebar material,
 * Windows 11's Acrylic. */
export const windowMaterial = hasWindow && (platform.os === "macos" || platform.os === "windows");
/**
 * The chat as a floating pane on the window's glass (macOS, wide): inset from the window's top, right and bottom
 * edges (and its left with the sidebar folded) as far as the sidebar's header is from the top, with corners nested in the window's. Its fill is
 * none: the card is a pane of clear Liquid Glass, so the window's material (the desktop blurred through it) shows
 * through as it does under the sidebar; a faint hairline rim marks its edge.
 */
export const paneGlass = (): ViewStyle => {
  const glass = platform.os === "macos";
  // Without glass the card needs a firmer rim to read as raised over the window's base; its shadow stays a faint
  // contact line, as a wide dark drop shadow reads as a heavy smudge around the card.
  const rim = alpha(colors.text, glass ? (isDark() ? 0.07 : 0.04) : (isDark() ? 0.12 : 0.08));
  return {
    marginTop: sidebarInset, marginRight: sidebarInset, marginBottom: sidebarInset,
    borderRadius: 12, borderTopLeftRadius: 12, borderBottomLeftRadius: 12, borderTopRightRadius: 12, borderBottomRightRadius: 12,
    borderWidth: 1, borderLeftWidth: 1, borderColor: rim, borderLeftColor: rim,
    // Windows draws no glass: the card lies on the window's tint (over its Acrylic), so it adds only a thin layer of the
    // app's background, enough to set it apart while the pane reads as see-through as the sidebar.
    // Linux has no material: the card is the app's background on the window's sidebar color.
    ...(glass ? { backgroundColor: "transparent", glassEffect: "clear" }
      : windowMaterial ? { backgroundColor: alpha(colors.background, isDark() ? 0.25 : 0.3) }
      : { backgroundColor: colors.background }),
    // No shadow under a see-through card: it would show through the card as a smudge.
    boxShadow: glass || windowMaterial ? undefined : isDark()
      ? "0 1px 3px rgba(0, 0, 0, 0.2)"
      : "0 1px 3px rgba(0, 0, 0, 0.05)",
  };
};
/** The report reader's width when it first opens. */
export const READER_WIDTH = 760;

/** The app's mark: a dark square with a live dot (the hub). */
export function Mark(props: { size?: number }) {
  const s = props.size ?? 24;
  return (
    <View style={{ width: s, height: s, borderRadius: s * 0.28, backgroundColor: colors.text, alignItems: "center", justifyContent: "center" }}>
      <View style={{ width: s * 0.38, height: s * 0.38, borderRadius: s, backgroundColor: colors.surface }} />
    </View>
  );
}

/** Each agent's own color and mark, the same everywhere it appears (stable by its id). */
/** From this window width on, the app lays out for a desktop or tablet rather than a phone. */
const WIDE = 860;
/**
 * A touch screen roomy both ways (iOS's regular width and height: iPhone Duo's inner display, an iPad mini upright)
 * gets the sidebar beside the chat too, as Apple asks; a phone, or iPhone Duo's outer display, stays a phone.
 */
const ROOMY = 640;
/** Whether the window lays out wide (the sidebar beside the pages) rather than as a phone. */
export const isWide = () => {
  const { width, height } = windowSize();
  return width >= WIDE || (touch && width >= ROOMY && height >= ROOMY);
};
/**
 * A desktop window (macOS, Windows, Linux): the sidebar and a floating chat card on the window's base, with the compact
 * header row, the same layout on all three. macOS draws the base as its sidebar material and the card as Liquid Glass;
 * Windows and Linux draw both as solid fills.
 */
export const desktopChrome = hasWindow && (platform.os === "macos" || platform.os === "windows" || platform.os === "linux");

// ---------------------------------------------------------------- chat

/** The pages of the stack: the channel, what the sidebar opens, and settings with the pages it pushes on phones. */
export type Route =
  | PageRoute
  | { name: "channel" }
  | { name: "team" }
  | { name: "notify" }
  | { name: "settings"; section: PhoneSection };
