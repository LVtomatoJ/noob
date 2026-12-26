// The language and the theme.
// SegmentedControl through the namespace: a runtime before NSH's native iOS controls lacks the export, and a missing named
// import would fail to link. Without it iOS keeps the drawn choices.
import * as nshMobile from "nsh/mobile";
import { type JSX, Storage, signal, setColorScheme, colorScheme, View } from "nsh";
import { createHub, KEYS } from "./connect";
import { lang, LANG_KEY, L, LANGS } from "./i18n";
import { Choices } from "./settings/parts";
import { colors } from "./ui";

type SegmentedControlProps = { testID?: string; items: { title: string }[]; selectedIndex: number; onChange: (event: { index: number }) => void };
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
