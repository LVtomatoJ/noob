// Noob's colours and materials. The colours live in `theme.json`; what is made of light (gradients, shadows) is here.
//
// Ink (the cap) is every control. Red (the propeller) means one thing: it is the owner's turn. An error is amber, a
// deletion is ink: neither is ever red.
import type { Tokens, ViewStyle } from "nsh";
import { colorScheme, Easing, platform, token } from "nsh";

/** Whether the dark palette shows (reactive: reading it subscribes). */
export const isDark = () => colorScheme() !== "light";

/** An object whose getters read the theme's tokens, so what reads them follows the appearance. */
function tokens<K extends string>(names: Record<K, keyof Tokens>): Record<K, string> {
  const out = {} as Record<K, string>;
  for (const key of Object.keys(names) as K[]) Object.defineProperty(out, key, { enumerable: true, get: () => token(names[key]) });
  return out;
}

export const colors = tokens({
  /** The page behind the cards; `window` and `list` are the columns of a desktop window. */
  background: "background", window: "window", list: "list", sidebar: "sidebar",
  /** A card, and a surface inside one. */
  surface: "card", inset: "inset", raised: "raised",
  field: "field", fieldBorder: "input", border: "border", line: "line",
  text: "foreground", muted: "muted-foreground", faint: "faint",
  /** The main action (`key()`) and what is written on it. */
  accent: "brand", accentFill: "brand-fill", onAccent: "on-brand",
  popover: "popover", popoverText: "popover-foreground",
  track: "track", knob: "knob", switchOn: "switch-on",
  /** Quiet fills: a tag, a pressed row, the selected row. */
  wash: "wash", press: "press", selected: "selected",
  /** What waits for the owner: the fill (`slab()`), what is written on it, red as text, and on red a line and a sunken fill. */
  you: "you", onYou: "on-you", youText: "you-text", youLine: "you-line", youFill: "you-fill",
  code: "code", codeFill: "code-fill", info: "info", warn: "warn", pending: "pending", danger: "destructive", up: "up",
  /** Taken away, in a diff. */
  down: "down",
  propeller: "propeller",
});

/** `color` at opacity `a`. */
export const alpha = (color: string, a: number) => `color-mix(in srgb, ${color} ${a * 100}%, transparent)`;

/** Tints of the tones, for fills behind text. */
export const tints = tokens({ accent: "brand-tint", info: "info-tint", warn: "warn-tint", danger: "destructive-tint", up: "up-tint", down: "down-tint" });

export type Tone = "neutral" | "accent" | "info" | "warn" | "danger" | "up" | "down";
export const toneColor = (tone: Tone) => (tone === "neutral" ? colors.muted : colors[tone]);

/** The monospaced family, for code (commands, identifiers). Figures use the app's font with tabular numbers instead. */
export const mono = "monospace";

export const radius = {
  get card() { return token("radius-card"); },
  get inset() { return token("radius"); },
  get control() { return token("radius-control"); },
};

// ---------------------------------------------------------------- materials
// One light, from above. What is raised catches it on its top edge and drops a shadow pulled in under it; what is sunken
// is the reverse. Surfaces stay calm; the red slab is the one glazed object of a screen.

const pick = (light: ViewStyle, dark: ViewStyle) => (isDark() ? dark : light);

/** A card. */
export const raise = (): ViewStyle => pick(
  { backgroundColor: "#ffffff", boxShadow: "0 0 0 0.75px rgba(24,24,36,0.07), 0 1px 1.5px rgba(24,24,36,0.05), 0 14px 26px -18px rgba(24,24,36,0.20)" },
  { backgroundColor: colors.surface, boxShadow: "inset 0 1px 0 rgba(255,255,255,0.07), inset 0 0 0 0.75px rgba(255,255,255,0.055), 0 16px 32px -20px #000000" });
/** Red: what waits for the owner. */
export const slab = (): ViewStyle => ({
  backgroundColor: colors.you, backgroundImage: "linear-gradient(176deg, #cf3a1e 0%, #c7341a 46%, #b32b12 100%)",
  boxShadow: `inset 0 1px 0 rgba(255,255,255,0.30), inset 0 0 0 0.75px rgba(255,255,255,0.08), inset 0 -1px 0 rgba(80,10,0,0.32), ${isDark()
    ? "0 0 54px -12px rgba(236,74,47,0.46), 0 18px 34px -18px rgba(236,74,47,0.34)" : "0 1px 2px rgba(120,24,4,0.28), 0 20px 32px -18px rgba(190,46,20,0.55)"}`,
});
/** The black key (white in the dark): the one main action. */
export const key = (): ViewStyle => pick(
  { backgroundColor: "#1b1b1f", backgroundImage: "linear-gradient(180deg, #303035 0%, #1b1b1f 50%, #141417 100%)", boxShadow: "inset 0 1px 0 rgba(255,255,255,0.22), 0 0 0 0.75px rgba(0,0,0,0.55), 0 1px 2px rgba(16,16,24,0.30), 0 10px 18px -12px rgba(16,16,24,0.55)" },
  { backgroundColor: "#f4f4f6", backgroundImage: "linear-gradient(180deg, #ffffff, #e3e3e7)", boxShadow: "inset 0 1px 0 #ffffff, 0 1px 2px rgba(0,0,0,0.6)" });
/** A soft key: every other action. */
export const soft = (): ViewStyle => pick(
  { backgroundColor: "#ffffff", backgroundImage: "linear-gradient(180deg, #ffffff, #f6f6f9)", boxShadow: "inset 0 1px 0 #ffffff, 0 0 0 0.75px rgba(24,24,36,0.12), 0 1px 1.5px rgba(24,24,36,0.06)" },
  { backgroundColor: "rgba(255,255,255,0.09)", backgroundImage: "none", boxShadow: "inset 0 1px 0 rgba(255,255,255,0.10), inset 0 0 0 0.75px rgba(255,255,255,0.05)" });
/** Sunken: fields, tracks, the selected tab. */
export const well = (): ViewStyle => pick(
  { backgroundColor: "rgba(24,24,36,0.055)", boxShadow: "inset 0 1px 1.5px rgba(24,24,36,0.08)" },
  { backgroundColor: "rgba(255,255,255,0.06)", boxShadow: "inset 0 1px 1.5px rgba(0,0,0,0.5)" });
/** The thumb of a segmented control and of a wheel: raised out of a `well()`. */
export const thumb = (): ViewStyle => pick(soft(),
  { backgroundColor: "#434348", backgroundImage: "linear-gradient(180deg, #4a4a4f, #3d3d42)", boxShadow: "inset 0 1px 0 rgba(255,255,255,0.16), 0 1px 3px rgba(0,0,0,0.5)" });

/** Nothing behind a view can be blurred there, so what floats is opaque. */
const flat = platform.os === "linux" || (platform.os === "android" && Number(platform.version) < 31);
/** iOS 26 and later draw Liquid Glass, which brings its own edge and light. */
export const iosGlass = platform.os === "ios" && Number.parseFloat(platform.version) >= 26;
/** What floats over content: bars, bar buttons, the tab bar, a note. `solid`: with rows of text on it (a menu), nearly opaque. */
export const float = (solid = false): ViewStyle => iosGlass
  ? { backgroundColor: solid ? alpha(colors.popover, isDark() ? 0.5 : 0.6) : "transparent", glassEffect: "regular", backdropFilter: "blur(24px)", boxShadow: "none" }
  : { ...(flat ? {} : { backdropFilter: "blur(24px) saturate(160%)" }), ...pick(
    { backgroundColor: flat ? "#fdfdfe" : `rgba(253,253,254,${solid ? 0.97 : 0.86})`, boxShadow: `inset 0 1px 0 #ffffff, 0 0 0 0.75px rgba(24,24,36,0.12), 0 1px 2px rgba(24,24,36,0.05), 0 14px 26px -18px rgba(24,24,36,${solid ? 0.42 : 0.26})` },
    { backgroundColor: flat ? "#26262a" : `rgba(38,38,42,${solid ? 0.96 : 0.8})`, boxShadow: "inset 0 1px 0 rgba(255,255,255,0.14), inset 0 0 0 0.75px rgba(255,255,255,0.08), 0 12px 28px -12px rgba(0,0,0,0.9)" }) };
/** The ground a phone's screen stands on. */
export const ground = (): ViewStyle => pick(
  { backgroundColor: "#f3f3f6", backgroundImage: "linear-gradient(180deg, #f6f6f8 0%, #eeeef2 100%)" },
  { backgroundColor: "#060607", backgroundImage: "linear-gradient(180deg, #0e0e10 0%, #060607 44%, #050506 100%)" });
/** A sheet, a dialog. */
export const sheet = (): ViewStyle => pick(
  { backgroundColor: "#f4f4f7", backgroundImage: "linear-gradient(180deg, #f8f8fa, #ededf1)", boxShadow: "inset 0 1px 0 #ffffff, 0 0 0 0.75px rgba(24,24,36,0.13), 0 2px 6px rgba(24,24,36,0.08), 0 44px 90px -30px rgba(24,24,36,0.45)" },
  { backgroundColor: "#161618", backgroundImage: "linear-gradient(180deg, #1e1e21, #131315)", boxShadow: "inset 0 1px 0 rgba(255,255,255,0.16), 0 0 0 0.75px rgba(255,255,255,0.14), 0 40px 90px -20px #000000" });

// ---------------------------------------------------------------- motion and states

/** Quick, slightly springy: `control` for a mark or a fill coming and going, `move` for a thumb traveling. */
export const motion = {
  control: { stiffness: 1218, damping: 70 },
  move: { stiffness: 504, damping: 38 },
  enter: { duration: 420, easing: Easing.out(Easing.cubic) },
} as const;

/** Under the pointer: a whisper of the text colour. Leave it off a disabled or a selected control. */
export const hovered = (): ViewStyle => ({ backgroundColor: colors.wash });

/** A text field's focus: a ring of the text colour, no glow. */
export const fieldFocus = (): ViewStyle => ({ outlineStyle: "solid", outlineWidth: 1.5, outlineColor: alpha(colors.text, isDark() ? 0.5 : 0.42), outlineOffset: 0 });
/** The keyboard's focus on a button, a switch, a row. */
export const focusRing = (offset = 1): ViewStyle => ({ outlineStyle: "solid", outlineWidth: 2, outlineColor: token("ring"), outlineOffset: offset });
