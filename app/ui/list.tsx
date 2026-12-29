// Text, groups and rows. A page is written once with these: in a desktop's columns they take its small sizes, elsewhere the phone's.
import type { JSX, TextStyle, ViewStyle } from "nsh";
import { signal, Text, View } from "nsh";
import { ContextMenu } from "nsh/base";
import { Icon, type IconName } from "./icons";
import { MenuPanel, menuBox, menuEnter } from "./menu";
import { alpha, colors, focusRing, isDark, mono, raise, slab } from "./theme";
import { corner, dense, duration, ty, type TypeName } from "./tokens";

/** Text in one of the text styles. `num`: figures of one width. `select`: it can be selected and copied. `fit`: it gets smaller until its lines fit. `grow`: at most this many times its size, however large the system's text is. */
export function T(props: { t?: TypeName; w?: number; c?: string; lines?: number; num?: boolean; mono?: boolean; select?: boolean; fit?: boolean; grow?: number; align?: "center" | "right"; header?: boolean; style?: TextStyle; testID?: string; label?: string; children?: JSX.Element }) {
  return (
    <Text testID={props.testID} class={props.lines === 1 ? undefined : "text-pretty" /* never one lone character on the last line */} accessibilityLabel={props.label} role={props.header ? "header" : undefined} adjustsFontSizeToFit={props.fit} maxFontSizeMultiplier={props.grow}
      style={{ ...ty(props.t ?? "body", props.w), color: props.c ?? colors.text, ...(props.lines ? { numberOfLines: props.lines, minWidth: 0 } : {}), ...(props.num ? { fontVariant: ["tabular-nums"] } : {}),
        ...(props.mono ? { fontFamily: mono } : {}), ...(props.select ? { userSelect: "text" as const } : {}), ...(props.align ? { textAlign: props.align } : {}), ...props.style }}>
      {props.children}
    </Text>
  );
}
/** A column and a row with a gap. */
export const V = (props: { gap?: number; style?: ViewStyle; testID?: string; children?: JSX.Element }) => <View testID={props.testID} style={{ gap: props.gap, minWidth: 0, ...props.style }}>{props.children}</View>;
export const H = (props: { gap?: number; style?: ViewStyle; testID?: string; children?: JSX.Element }) => <View testID={props.testID} style={{ flexDirection: "row", alignItems: "center", gap: props.gap, minWidth: 0, ...props.style }}>{props.children}</View>;

/** The heading over a group, and what stands at its end (a count, a quiet action). */
export function GroupHead(props: { title: string; trailing?: JSX.Element; testID?: string }) {
  return (
    <View testID={props.testID} style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, minHeight: 20, paddingHorizontal: dense() ? 0 : 16 }}>
      <T t="subh" w={600} c={dense() ? colors.text : colors.muted} header style={dense() ? { fontSize: 13.5, lineHeight: 20 } : undefined}>{props.title}</T>
      {typeof props.trailing === "string" ? <T t="subh" c={colors.muted} num>{props.trailing}</T> : props.trailing}
    </View>
  );
}

/**
 * Rows on one card, with a heading above and a note below. `you`: the red slab, only for what waits for the owner.
 * Every row draws its line on its own top edge, and the card cuts the first one off: a row needs to know nothing of its place.
 */
export function Group(props: { title?: string; trailing?: JSX.Element; foot?: string; you?: boolean; style?: ViewStyle; testID?: string; children?: JSX.Element }) {
  return (
    <View testID={props.testID} style={{ gap: 7, ...props.style }}>
      <If when={props.title}><GroupHead title={props.title!} trailing={props.trailing} /></If>
      <Card you={props.you}>{props.children}</Card>
      <If when={props.foot}><T t="foot" c={colors.muted} style={{ paddingHorizontal: dense() ? 0 : 16 }}>{props.foot}</T></If>
    </View>
  );
}
/** The card itself. */
export function Card(props: { you?: boolean; style?: ViewStyle; testID?: string; children?: JSX.Element }) {
  return (
    <View testID={props.testID} style={{ borderRadius: corner.card, borderCurve: "continuous", ...(props.you ? slab() : raise()), ...props.style }}>
      <View style={{ borderRadius: corner.card, borderCurve: "continuous", overflow: "hidden" }}>{props.children}</View>
    </View>
  );
}
/** The line between two parts of a card, on the top edge of the lower one. On red it is cut in: a dark line with a light edge under it. */
export const RowLine = (props: { inset?: number; you?: boolean }) => (
  <View style={{ position: "absolute", top: -0.75, left: props.inset ?? 0, right: 0, height: 0.75, pointerEvents: "none", backgroundColor: props.you ? colors.youLine : colors.line, boxShadow: props.you ? "0 0.75px 0 rgba(255,255,255,0.16)" : undefined }} />
);

type RowProps = {
  title: JSX.Element;
  /** The accessible name, where the row's own words, which are its name otherwise, are not the right ones. */
  label?: string;
  sub?: JSX.Element;
  icon?: IconName;
  iconTint?: string;
  /** In the icon's place: a mark of the caller's (a spinner, a switch's picture). */
  lead?: JSX.Element;
  /** Grey words at the end. */
  trail?: string;
  /** At the end: more words, a mark; a control only in a row that is not pressed itself. */
  end?: JSX.Element;
  /** A control at the end of a row that is pressed. It stands beside the part that is: VoiceOver does not enter a button. */
  beside?: JSX.Element;
  /** It opens something: a chevron at the end. */
  go?: boolean;
  you?: boolean;
  /** The title's weight and colour. */
  w?: number;
  c?: string;
  /** How many lines the title and the second line may take (one each by default; 0: all). */
  lines?: number;
  subLines?: number;
  /** Under the row's words (a meter). */
  below?: JSX.Element;
  /** Full-width content beneath the row's top line (spans past `end` and chevron, inside the same press target). */
  under?: JSX.Element;
  minHeight?: number;
  disabled?: boolean;
  selected?: boolean;
  /** For a row that reveals content inline. */
  expanded?: boolean;
  onPress?: () => void;
  /** Its context menu, `MenuRow`s. */
  menu?: JSX.Element;
  testID?: string;
};

/** One row of a `Group`. */
export function Row(props: RowProps) {
  const lead = () => props.lead ?? (props.icon ? <Icon name={props.icon} size={dense() ? 18 : 23} tint={props.you ? colors.onYou : props.iconTint ?? colors.text} /> : null);
  const pad = () => (dense() ? 14 : 16);
  const gap = () => (dense() ? 11 : 12);
  const inset = () => (props.lead || props.icon ? pad() + (dense() ? 20 : 28) + gap() : pad());
  const second = () => (props.you ? colors.onYou : colors.muted);
  const split = "beside" in props;
  const hover = () => (props.onPress && !props.disabled && !props.selected ? { backgroundColor: props.you ? "rgba(74,10,0,0.14)" : colors.codeFill } : undefined);
  const row = (open: () => boolean) => (
    <View
      testID={props.testID}
      role={props.onPress ? "button" : undefined}
      accessibilityLabel={props.onPress ? props.label : undefined}
      accessibilityState={props.onPress && props.disabled ? { disabled: true }
        : props.selected !== undefined || props.expanded !== undefined ? { selected: props.selected, expanded: props.expanded } : undefined}
      onPress={props.onPress && (() => { if (!props.disabled) props.onPress!(); })}
      hoverStyle={split ? undefined : hover()}
      activeStyle={props.onPress && !props.disabled ? { backgroundColor: props.you ? colors.youFill : colors.wash } : undefined}
      focusStyle={props.onPress ? focusRing(-3) : undefined}
      style={{ minHeight: props.minHeight ?? (props.sub || (split && !dense()) ? (dense() ? 54 : 60) : dense() ? 42 : 50), flexDirection: props.under ? "column" : "row", alignItems: props.under ? "stretch" : "center", gap: props.under ? 0 : gap(), paddingLeft: pad(), paddingRight: split ? 0 : 14, paddingVertical: dense() ? 8 : 9, borderRadius: 0, ...(split ? { flex: 1, minWidth: 0 } : {}),
        backgroundColor: props.selected ? colors.selected : open() ? colors.wash : "transparent", opacity: props.disabled ? 0.45 : 1, transitionProperty: "background-color", transitionDuration: duration.quick }}
    >
      <If when={!split}><RowLine inset={inset()} you={props.you} /></If>
      {props.under ? (
        <>
          <View style={{ flexDirection: "row", alignItems: "center", gap: gap(), minWidth: 0 }}>
            <If when={props.lead || props.icon}><View style={{ width: dense() ? 20 : 28, alignItems: "center", flexShrink: 0 }}>{lead()}</View></If>
            <View style={{ flex: 1, minWidth: 0, gap: dense() ? 0 : 1 }}>
              {typeof props.title === "string" ? <T t="row" w={props.w} c={props.c ?? (props.you ? colors.onYou : colors.text)} lines={props.lines ?? 1}>{props.title}</T> : props.title}
              {typeof props.sub === "string" ? <If when={props.sub}><T t="subh" c={second()} lines={props.subLines ?? 1}>{props.sub}</T></If> : props.sub}
              {props.below}
            </View>
            <If when={props.trail}><T t="subh" c={second()} num style={{ flexShrink: 0 }}>{props.trail}</T></If>
            {props.end}
            <If when={props.go}><View style={{ marginRight: -4, opacity: 0.7 }}><Icon name="chevron" size={dense() ? 14 : 16} weight={2.4} tint={second()} /></View></If>
          </View>
          <View style={{ paddingLeft: dense() && (props.lead || props.icon) ? 20 + gap() : 0 }}>{props.under}</View>
        </>
      ) : (
        <>
          <If when={props.lead || props.icon}><View style={{ width: dense() ? 20 : 28, alignItems: "center", flexShrink: 0 }}>{lead()}</View></If>
          <View style={{ flex: 1, minWidth: 0, gap: dense() ? 0 : 1 }}>
            {typeof props.title === "string" ? <T t="row" w={props.w} c={props.c ?? (props.you ? colors.onYou : colors.text)} lines={props.lines ?? 1}>{props.title}</T> : props.title}
            {typeof props.sub === "string" ? <If when={props.sub}><T t="subh" c={second()} lines={props.subLines ?? 1}>{props.sub}</T></If> : props.sub}
            {props.below}
          </View>
          <If when={props.trail}><T t="subh" c={second()} num style={{ flexShrink: 0 }}>{props.trail}</T></If>
          {props.end}
          <If when={props.go}><View style={{ marginRight: -4, opacity: 0.7 }}><Icon name="chevron" size={dense() ? 14 : 16} weight={2.4} tint={second()} /></View></If>
        </>
      )}
    </View>
  );
  return withMenu(props.menu, (open) => (split ? <View hoverStyle={hover()} style={{ flexDirection: "row", alignItems: "center", gap: gap(), paddingRight: 14 }}><RowLine inset={inset()} you={props.you} />{row(open)}{props.beside}</View> : row(open)));
}

/** Plain words inside a card. */
export function Para(props: { children: JSX.Element; line?: boolean; testID?: string }) {
  return (
    <View testID={props.testID} style={{ paddingHorizontal: dense() ? 14 : 16, paddingVertical: dense() ? 11 : 13 }}>
      <If when={props.line !== false}><RowLine /></If>
      {typeof props.children === "string" ? <T select>{props.children}</T> : props.children}
    </View>
  );
}

// ---------------------------------------------------------------- the middle column of a desktop window

/** A run of rows under a quiet heading. `you`: the red block of what waits for the owner. */
export function ListGroup(props: { title?: string; trailing?: string; you?: boolean; testID?: string; children?: JSX.Element }) {
  return (
    <View testID={props.testID} style={{ gap: 4 }}>
      <If when={props.title}>
        <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8, paddingHorizontal: 10 }}>
          <T t="subh" w={600} c={colors.muted} header>{props.title}</T>
          <If when={props.trailing}><T t="subh" c={colors.muted} num>{props.trailing}</T></If>
        </View>
      </If>
      <View style={{ gap: 1, ...(props.you ? { ...slab(), borderRadius: 16, borderCurve: "continuous", padding: 4 } : {}) }}>{props.children}</View>
    </View>
  );
}
/** One row of it. `selected`: it is what the last column shows. */
export function ListRow(props: RowProps) {
  const lead = () => props.lead ?? (props.icon ? <Icon name={props.icon} size={dense() ? 18 : 21} tint={props.you ? colors.onYou : props.iconTint ?? colors.text} /> : null);
  const second = () => (props.you ? colors.onYou : colors.muted);
  const split = "beside" in props;
  const hover = () => (props.selected || !props.onPress ? undefined : { backgroundColor: props.you ? "rgba(74,10,0,0.14)" : colors.codeFill });
  const shape = (open: () => boolean): ViewStyle => ({ borderRadius: props.you ? 12 : corner.item, borderCurve: "continuous",
    backgroundColor: props.selected ? (props.you ? colors.youFill : colors.selected) : open() ? colors.codeFill : "transparent", boxShadow: props.selected && props.you ? "inset 0 1px 2px rgba(60,6,0,0.45)" : undefined });
  const row = (open: () => boolean) => (
    <View
      testID={props.testID}
      role={props.onPress ? "button" : undefined}
      accessibilityLabel={props.label}
      accessibilityState={{ selected: !!props.selected }}
      onPress={props.onPress}
      hoverStyle={split ? undefined : hover()}
      activeStyle={props.onPress ? { backgroundColor: props.you ? colors.youFill : colors.selected } : undefined}
      focusStyle={focusRing(-2)}
      style={{ minHeight: props.sub ? (dense() ? 50 : 58) : dense() ? 34 : 46, paddingVertical: 6, paddingLeft: 10, paddingRight: split ? 0 : 10, flexDirection: "row", alignItems: "center", gap: 10, cursor: "default",
        ...shape(open), ...(split ? { flex: 1, minWidth: 0, backgroundColor: "transparent", boxShadow: undefined } : {}),
        opacity: props.disabled ? 0.45 : 1, transitionProperty: "background-color", transitionDuration: duration.quick }}
    >
      <If when={props.lead || props.icon}><View style={{ width: dense() ? 20 : 24, alignItems: "center", flexShrink: 0 }}>{lead()}</View></If>
      <View style={{ flex: 1, minWidth: 0 }}>
        {typeof props.title === "string" ? <T t="row" w={props.w ?? 600} c={props.c ?? (props.you ? colors.onYou : colors.text)} lines={props.lines ?? 1}>{props.title}</T> : props.title}
        {typeof props.sub === "string" ? <T t="subh" c={second()} lines={props.subLines ?? 1}>{props.sub}</T> : props.sub}
      </View>
      <If when={props.trail}><T t="subh" c={second()} num style={{ flexShrink: 0 }}>{props.trail}</T></If>
      {props.end}
    </View>
  );
  return withMenu(props.menu, (open) => (split ? <View hoverStyle={hover()} style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingRight: 10, ...shape(open), transitionProperty: "background-color", transitionDuration: duration.quick }}>{row(open)}{props.beside}</View> : row(open)));
}

/** `row` with a context menu around it; the row keeps a light fill while the menu is open. */
function withMenu(menu: JSX.Element | undefined, row: (open: () => boolean) => JSX.Element) {
  const open = signal(false);
  const trigger = row(open);
  if (!menu) return trigger;
  return <ContextMenu margin={8} popupStyle={menuBox()} popupStartingStyle={menuEnter()} onOpenChange={(e) => open.set(e.open)} trigger={trigger}><MenuPanel>{menu}</MenuPanel></ContextMenu>;
}

/** A step that is happening now: a slow light passes over the words. */
export function Live(props: { children: string; mono?: boolean; t?: TypeName; c?: string; lines?: number; testID?: string }) {
  // shortcut: the toolkit cannot clip a gradient to text, so the words breathe instead of being swept; change it when it can.
  return (
    <View testID={props.testID} style={{ flexShrink: 1, minWidth: 0, animationName: "pulse", animationDuration: 2600, animationIterationCount: "infinite", animationTimingFunction: "ease-in-out", animationFrameRate: 30 }}>
      <T t={props.t ?? "subh"} mono={props.mono} c={props.c ?? alpha(colors.text, isDark() ? 0.86 : 0.8)} lines={props.lines ?? 1}>{props.children}</T>
    </View>
  );
}

/** Nothing here yet: one quiet line, or a drawing's worth of room with a title. */
export function Nothing(props: { icon?: IconName; title: string; text?: string; children?: JSX.Element; testID?: string }) {
  return (
    <View testID={props.testID} style={{ alignItems: "center", gap: 6, paddingVertical: dense() ? 48 : 64, paddingHorizontal: 24 }}>
      <If when={props.icon}><View style={{ marginBottom: 8 }}><Icon name={props.icon!} size={34} tint={colors.faint} weight={1.5} /></View></If>
      <T t="title3" align="center">{props.title}</T>
      <If when={props.text}><T t="subh" c={colors.muted} align="center" style={{ maxWidth: 340 }}>{props.text}</T></If>
      <If when={props.children}><View style={{ marginTop: 14 }}>{props.children}</View></If>
    </View>
  );
}
