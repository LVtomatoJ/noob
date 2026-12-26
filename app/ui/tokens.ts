// Noob's sizes: controls, corners, spacing and type. Colours and materials are in `theme.ts`; components read only these.
import type { TextStyle, ViewStyle } from "nsh";
import { context, platform, windowSize } from "nsh";
import { colors, float } from "./theme";

/** A touch screen: 44-point targets. */
export const touch = !(platform.idiom === "desktop" || platform.idiom === "mac");

/** From this width on the window has columns: the sidebar, a list, and what is picked in it. */
const WIDE = 860;
/** A touch screen roomy both ways (an iPad mini upright, a foldable's inner display) has them too. */
const ROOMY = 640;
export const isWide = () => {
  const { width, height } = windowSize();
  return width >= WIDE || (touch && width >= ROOMY && height >= ROOMY);
};
/** A small window of its own (the tray's): the desktop's sizes, however narrow the main window is, whose width `windowSize` tells. */
export const Small = context(false);
/** Columns and a pointer: the small sizes of a desktop. Everything else takes the phone's. */
export const dense = () => !touch && (Small() || isWide());

/** Sizes shared by every control: a `md` one is `control` high, a `sm` one `controlSm`, a `lg` one (the answers at the foot of a page) `controlLg`. */
export const size = {
  text: 17,
  line: 26,
  small: 15,
  tiny: 13,
  field: touch ? 50 : 34,
  control: touch ? 44 : 32,
  controlSm: touch ? 36 : 28,
  controlLg: touch ? 50 : 36,
  row: touch ? 44 : 32,
  /** The top bar of a column. */
  bar: 52,
  sidebar: 208,
  /** The sidebar folded to its icons. */
  rail: 64,
  /** The middle column. */
  list: 336,
  /** The reading width of the last column. */
  column: 680,
};

/** Type steps (points), each with its line height. */
export const font = touch
  ? ({ key: 12, badge: 12, xs: 13, sm: 15, md: 17, lg: 20 } as const)
  : ({ key: 11.5, badge: 12, xs: 12.5, sm: 13.5, md: 14, lg: 15 } as const);
export const leading = touch
  ? ({ key: 16, badge: 16, xs: 18, sm: 20, md: 22, lg: 25 } as const)
  : ({ key: 16, badge: 16, xs: 18, sm: 19, md: 21, lg: 21 } as const);

/** The text styles: size, line height, weight; first on a phone, then in a desktop's columns. */
const TYPE = {
  /** The one large thing of a screen: its state in words. */
  huge: [[42, 48, 700], [27, 34, 700]],
  large: [[34, 41, 700], [27, 34, 700]],
  title: [[28, 34, 700], [25, 32, 700]],
  title2: [[22, 28, 700], [20, 26, 700]],
  title3: [[20, 25, 600], [17, 24, 600]],
  head: [[17, 22, 600], [15, 21, 600]],
  body: [[17, 24, 400], [14, 21, 400]],
  /** The title of a row. */
  row: [[17, 22, 400], [13.5, 19, 500]],
  subh: [[15, 20, 400], [12.5, 18, 400]],
  foot: [[13, 18, 400], [12, 17, 400]],
  cap: [[12, 16, 400], [11.5, 16, 500]],
} as const satisfies Record<string, readonly (readonly [number, number, number])[]>;
export type TypeName = keyof typeof TYPE;
export const ty = (name: TypeName, weight?: number): TextStyle => {
  const [fontSize, lineHeight, fontWeight] = TYPE[name][dense() ? 1 : 0];
  return { fontSize, lineHeight, fontWeight: weight ?? fontWeight, ...(fontSize >= 25 ? { letterSpacing: fontSize >= 40 ? -1 : -0.4 } : {}) };
};

/** What moves with a control's size: its height, side padding, gaps, glyph and type. */
export type ControlSize = "sm" | "md" | "lg";
export const controlMetrics = (s: ControlSize = "md") =>
  s === "sm" ? { height: size.controlSm, padX: touch ? 14 : 12, gap: 5, icon: touch ? 16 : 14, font: touch ? 14 : 13, line: 18 }
    : s === "lg" ? { height: size.controlLg, padX: touch ? 22 : 16, gap: 7, icon: touch ? 20 : 16, font: touch ? 17 : 14, line: 20 }
      : { height: size.control, padX: touch ? 18 : 14, gap: 6, icon: touch ? 18 : 15, font: touch ? 16 : 13.5, line: 20 };

/** Corners. A button is a pill; what holds rows has the soft corners of the platform, larger on a phone. */
export const corner = {
  get card() { return dense() ? 16 : 26; },
  composer: touch ? 28 : 22,
  sheet: touch ? 38 : 22,
  dialog: 22,
  get group() { return dense() ? 16 : 26; },
  popup: touch ? 26 : 13,
  field: touch ? 20 : 10,
  control: touch ? 22 : 9,
  item: 10,
  icon: 9,
  badge: 9,
  key: 5,
};

/** The text of a field. A phone keeps it at 16 or more, under which iOS zooms a focused field. */
export const controlFont = touch ? 17 : 14;

export const space = { xs: 4, sm: 6, md: 8, lg: 12, xl: 16, xxl: 24 } as const;

/** Quiet fills as the text colour's opacity, for what is drawn over a surface of its own. */
export const fill = { rest: 0.06, hover: 0.1, press: 0.13, ghostHover: 0.06, ghostPress: 0.12, selected: 0.085, menuOpen: 0.05 } as const;

export const duration = { quick: 120, settle: 180, enter: 420 } as const;

/** A control gives a little under the finger; a row barely moves. */
export const press = { control: 0.97, row: 0.99 } as const;

/** The writing field: one white, soft-edged object that the page scrolls under. */
export const composerLook = (): ViewStyle => ({ ...float(true), ...(platform.os === "ios" ? {} : { backgroundColor: colors.field }), borderRadius: corner.composer, borderCurve: "circular" });

// shortcut: the names the pages not yet moved to the new look still use; gone once they are.
export const edge = { rest: 0.11, hover: 0.18 } as const;
export const glass = (_tint: string, cornerRadius: number): ViewStyle => ({ ...float(true), borderRadius: cornerRadius, borderCurve: "continuous" });
export const menuGlass = glass;
export const composerGlass = (_active = false): ViewStyle => composerLook();
export const seeThrough = (fill: string): string => fill;
