/**
 * Noob's base controls. App code composes these and does not restyle them: a new look goes here, once.
 *
 * Every button is a pill. `primary` is the black key, the one main action of a screen; `you` the red one, only where the
 * owner's answer is what Noob waits for. Under the pointer a control brightens a little, pressed it gives, disabled it is
 * half strength, and the keyboard's focus is a ring.
 */
import type { JSX, ViewStyle } from "nsh";
import { Text, View } from "nsh";
import { Input as BaseInput, NumberInput as BaseNumberInput, OtpInput, type OtpInputRef, Switch as BaseSwitch } from "nsh/base";
import { Icon, type IconName } from "./icons";
import { follow, Spinner } from "./motion";
import { alpha, colors, fieldFocus, float, focusRing, hovered, iosGlass, isDark, key, motion, raise, slab, soft, tints, well } from "./theme";
import { controlFont, controlMetrics, type ControlSize, corner, dense, duration, font, leading, press as give, size, touch } from "./tokens";
import { Tooltip } from "./tooltip";

/** `outline` is `secondary`, `danger` too: a deletion is asked about in words, not in colour. `onYou` and `youLine` lie on the red slab. */
export type ButtonVariant = "primary" | "secondary" | "outline" | "ghost" | "danger" | "you" | "onYou" | "youLine";
export type ButtonSize = ControlSize;

/** How strong a disabled control is drawn. */
const DISABLED = 0.4;

const ON_YOU = "#a92a10";
const face = (variant: ButtonVariant): ViewStyle => {
  switch (variant) {
    case "primary": return key();
    case "you": return slab();
    case "onYou": return { backgroundColor: "rgba(255,255,255,0.95)", boxShadow: "inset 0 1px 0 #ffffff, 0 1px 2px rgba(80,10,0,0.35)" };
    case "youLine": return { backgroundColor: "rgba(74,10,0,0.26)", boxShadow: "inset 0 0 0 0.75px rgba(255,255,255,0.26)" };
    case "ghost": return { backgroundColor: "transparent" };
    default: return soft();
  }
};
const ink = (variant: ButtonVariant) => (variant === "primary" ? colors.onAccent : variant === "you" || variant === "youLine" ? colors.onYou : variant === "onYou" ? ON_YOU : colors.text);

export function Button(props: {
  label: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: IconName;
  /** A key shown before the label (a number to press). */
  kbd?: string;
  /** A short quieter note below the label. */
  note?: string;
  /** Work it started is going on: a spinner in the icon's place, no presses. */
  loading?: boolean;
  disabled?: boolean;
  /** The option the owner picked: a check at the end, not dimmed. */
  checked?: boolean;
  /** Shares a row equally with its siblings. */
  grow?: boolean;
  onPress: () => void;
  testID?: string;
  accessibilityLabel?: string;
}) {
  const variant = () => props.variant ?? "secondary";
  const m = () => controlMetrics(props.size);
  const idle = () => props.disabled || props.loading;
  const fg = () => ink(variant());
  return (
    <View
      role="button"
      testID={props.testID}
      accessibilityLabel={props.accessibilityLabel}
      accessibilityState={{ disabled: !!props.disabled, ...(props.checked ? { checked: true } : {}) }}
      onPress={() => !idle() && props.onPress()}
      hoverStyle={idle() || props.checked ? undefined : variant() === "ghost" ? hovered() : { opacity: 0.86 }}
      activeStyle={idle() || props.checked ? undefined : { ...(variant() === "ghost" ? { backgroundColor: colors.press } : { opacity: 0.78 }), transform: [{ scale: give.control }] }}
      focusStyle={focusRing()}
      hitSlop={touch && props.size === "sm" ? { top: 4, bottom: 4 } : undefined}
      style={{
        minHeight: m().height,
        maxWidth: "100%",
        flexShrink: 1,
        ...(props.grow ? { flexGrow: 1, flexBasis: 0 } : { flexGrow: 0 }),
        flexDirection: "row",
        // An icon lines up with the first line. Plain answers centre even if a neighbour wraps.
        alignItems: props.icon || props.loading || props.kbd || props.checked ? "flex-start" : "center",
        justifyContent: "center",
        gap: m().gap,
        paddingHorizontal: props.grow ? 12 : m().padX, // one that shares a row has room beside its words already
        paddingVertical: (m().height - m().line) / 2,
        borderRadius: m().height / 2,
        borderCurve: "continuous",
        opacity: props.disabled && !props.checked ? DISABLED : 1,
        cursor: "default",
        transitionProperty: "opacity, transform",
        transitionDuration: duration.settle,
        transitionTimingFunction: "ease-out",
        ...face(variant()),
      }}
    >
      <If when={props.kbd}><Kbd keys={props.kbd!} inverted={["primary", "you", "youLine"].includes(variant())} /></If>
      <If when={props.loading}>
        <View style={{ marginTop: (m().line - m().icon) / 2 + 1 }}><Spinner size={m().icon - 2} tint={fg()} /></View>
      </If>
      <If when={!props.loading && !props.checked && props.icon}>
        <View style={{ marginTop: (m().line - m().icon) / 2 }}><Icon name={props.icon!} size={m().icon} tint={fg()} weight={2} /></View>
      </If>
      <View style={{ flexShrink: 1, minWidth: 0, gap: 1 }}>
        <Text class="text-pretty" style={{ textAlign: "center", fontSize: m().font, lineHeight: m().line, fontWeight: props.size === "sm" && !touch ? "500" : "600", color: fg() }}>{props.label}</Text>
        <If when={props.note}><Text style={{ textAlign: "center", fontSize: font.xs, lineHeight: leading.xs, color: alpha(fg(), 0.72) }}>{props.note}</Text></If>
      </View>
      <If when={props.checked}>
        <View style={{ marginTop: (m().line - m().icon) / 2 }}><Icon name="check" size={m().icon} tint={fg()} weight={2.4} /></View>
      </If>
    </View>
  );
}

/**
 * An icon-only button; `label` is its accessible name and its tooltip. `ghost` (default) is the square quiet one of bars
 * and rows, `float` the round one on glass over a phone's page, `primary` the round black key.
 */
export function IconButton(props: {
  icon: IconName;
  label: string;
  variant?: "ghost" | "float" | "primary";
  size?: "sm" | "md";
  shortcut?: string;
  /** Shows as on (an open panel, a toggled mode). */
  selected?: boolean;
  disabled?: boolean;
  /** Show `label` as a tooltip on hover (default on with a pointer). */
  tooltip?: boolean;
  tint?: string;
  onPress: () => void;
  testID?: string;
}) {
  const round = () => props.variant === "float" || props.variant === "primary";
  const box = () => (touch ? (props.size === "sm" ? 36 : 44) : round() ? 32 : 28);
  const look = (): ViewStyle => (props.variant === "primary" ? key() : props.variant === "float" ? float(false, true) : { backgroundColor: props.selected ? colors.selected : "transparent" });
  return (
    <View
      role="button"
      testID={props.testID}
      accessibilityLabel={props.label}
      accessibilityState={props.disabled ? { disabled: true } : props.selected === undefined ? undefined : { selected: props.selected }}
      onPress={() => !props.disabled && props.onPress()}
      tooltip={!touch && props.tooltip !== false ? <Tooltip label={props.label} shortcut={props.shortcut} /> : undefined}
      hoverStyle={props.disabled ? undefined : round() ? { opacity: 0.86 } : hovered()}
      activeStyle={props.disabled || (iosGlass && props.variant === "float") ? undefined : { ...(round() ? { opacity: 0.78 } : { backgroundColor: colors.press }), transform: [{ scale: give.control }] }}
      focusStyle={focusRing()}
      hitSlop={touch && box() < 44 ? 4 : undefined}
      style={{
        width: box(), height: box(), flexShrink: 0, alignItems: "center", justifyContent: "center",
        borderRadius: round() || touch ? box() / 2 : corner.icon, borderCurve: "continuous",
        opacity: props.disabled ? DISABLED : 1, cursor: "default",
        transitionProperty: "background-color, opacity, transform", transitionDuration: duration.settle, transitionTimingFunction: "ease-out",
        ...look(),
      }}
    >
      <Icon name={props.icon} size={touch ? 21 : props.size === "sm" ? 16 : 18} weight={touch ? 2 : 1.8} tint={props.tint ?? (props.variant === "primary" ? colors.onAccent : colors.text)} />
    </View>
  );
}

/** A way to talk: a picture without words, large enough to hit without looking. `main` is the black key; `off`: pressed in. */
export function BigKey(props: { icon: IconName; label: string; width: number; /** 64 unless said. */ height?: number; glyph?: number; main?: boolean; off?: boolean; disabled?: boolean; onPress: () => void; testID: string }) {
  const height = () => props.height ?? 64;
  return (
    <View role="button" testID={props.testID} accessibilityLabel={props.label} accessibilityState={props.disabled ? { disabled: true } : undefined} tooltip={touch ? undefined : <Tooltip label={props.label} />}
      onPress={() => !props.disabled && props.onPress()} hoverStyle={props.disabled ? undefined : { opacity: 0.86 }} activeStyle={props.disabled ? undefined : { opacity: 0.78, transform: [{ scale: give.control }] }} focusStyle={focusRing()}
      style={{ width: props.width, height: height(), borderRadius: height() / 2, borderCurve: "continuous", flexShrink: 0, alignItems: "center", justifyContent: "center", cursor: "default", opacity: props.disabled ? DISABLED : 1, ...(props.main ? key() : props.off ? { backgroundColor: colors.wash } : soft()) }}>
      <Icon name={props.icon} size={props.glyph ?? 26} weight={2} tint={props.main ? colors.onAccent : props.off ? colors.muted : colors.text} />
    </View>
  );
}

export type BadgeVariant = "neutral" | "accent" | "info" | "warn" | "danger" | "ok" | "you";

/** A short tag. Most stay neutral; `you` only on what waits for the owner. */
export function Badge(props: { label: string; variant?: BadgeVariant; size?: "sm"; testID?: string }) {
  const v = () => props.variant ?? "neutral";
  const fg = () => (v() === "you" ? colors.onYou : v() === "ok" ? colors.up : v() === "warn" || v() === "danger" ? colors.warn : v() === "neutral" ? colors.muted : colors.text);
  const bg = () => (v() === "you" ? colors.you : v() === "ok" ? tints.up : v() === "warn" || v() === "danger" ? tints.warn : colors.wash);
  return (
    <View testID={props.testID} style={{ flexShrink: 0, paddingHorizontal: 8, paddingVertical: props.size === "sm" && !touch ? 1 : 2, borderRadius: corner.badge, borderCurve: "continuous", backgroundColor: bg() }}>
      <Text style={{ fontSize: dense() ? 11.5 : 12, lineHeight: 16, fontWeight: "600", color: fg(), numberOfLines: 1 }}>{props.label}</Text>
    </View>
  );
}

/** A count: red where it is what waits for the owner (`accent`), a quiet number otherwise. Over 99 it reads `99+`. */
export function Count(props: { value: number | string; variant?: "accent" | "neutral"; size?: number; testID?: string; accessibilityLabel?: string }) {
  const you = () => props.variant !== "neutral";
  const s = () => props.size ?? (touch ? 20 : 18);
  return (
    <View testID={props.testID} accessibilityLabel={props.accessibilityLabel}
      style={{ minWidth: s(), height: s(), paddingHorizontal: 5, alignItems: "center", justifyContent: "center", borderRadius: s() / 2, flexShrink: 0,
        ...(you() ? { backgroundColor: colors.you, backgroundImage: "linear-gradient(180deg, #d9452a, #bf3015)", boxShadow: "inset 0 1px 0 rgba(255,255,255,0.35), 0 1px 2px rgba(120,24,4,0.35)" } : { backgroundColor: colors.wash }) }}>
      <Text style={{ fontSize: 11.5, lineHeight: 16, fontWeight: "700", color: you() ? colors.onYou : colors.text, fontVariant: ["tabular-nums"] }}>
        {typeof props.value === "number" && props.value > 99 ? "99+" : String(props.value)}
      </Text>
    </View>
  );
}

export type IndicatorStatus = "online" | "running" | "queued" | "waiting" | "done" | "idle" | "error";

/** The color of a status. Red is only for `waiting`: that is the owner's turn. */
export const statusColor = (status: IndicatorStatus): string =>
  ({ online: colors.up, running: colors.text, queued: colors.muted, waiting: colors.youText, done: colors.up, idle: colors.faint, error: colors.warn })[status];

/** A status dot. */
export function Indicator(props: { status: IndicatorStatus; size?: number }) {
  const s = () => props.size ?? 8;
  return <View accessibilityLabel={props.status} style={{ width: s(), height: s(), borderRadius: s() / 2, flexShrink: 0, backgroundColor: statusColor(props.status) }} />;
}

/** A task's state as an icon, told apart by shape: running a turning ring, waiting to run a clock, done a check, failed a warning, cancelled a cross; what waits for the owner is the logo. */
export function TaskMark(props: { state?: string; /** The state in words, for a screen reader. */ label: string; size?: number }) {
  const s = () => props.size ?? (dense() ? 18 : 21);
  const mark = (): [IconName, string] =>
    ({ failed: ["warning", colors.warn], done: ["check", colors.muted], cancelled: ["close", colors.faint], blocked: ["noob", colors.youText], proposed: ["noob", colors.youText] } as Record<string, [IconName, string]>)[props.state ?? ""] ?? ["clock", colors.muted];
  return (
    <View accessibilityLabel={props.label} style={{ width: s(), height: s(), alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
      <If when={props.state === "active"} else={<Icon name={mark()[0]} size={s()} tint={mark()[1]} weight={2} />}><Spinner size={s() - 2} tint={colors.text} /></If>
    </View>
  );
}

/** A key, or keys: `1`, `Enter`, `⌘K`. `inverted` sits on a filled button. */
export function Kbd(props: { keys: string; inverted?: boolean }) {
  return (
    <View style={{ minWidth: 18, height: 18, paddingHorizontal: 5, marginTop: 1, alignItems: "center", justifyContent: "center", borderRadius: corner.key, borderCurve: "continuous", flexShrink: 0,
      ...(props.inverted ? { backgroundColor: "rgba(140,140,150,0.28)" } : soft()) }}>
      <Text style={{ fontSize: 11.5, lineHeight: 16, fontWeight: "500", color: props.inverted ? "#ffffff" : colors.muted, fontVariant: ["tabular-nums"] }}>{props.keys}</Text>
    </View>
  );
}

/** An on / off switch: the track fills with ink, and the wide knob moves to the end. */
export function Switch(props: { checked: boolean; onChange: (checked: boolean) => void; label?: string; disabled?: boolean; testID?: string }) {
  const [width, height, slop] = touch ? [51, 31, 7] : [38, 22, 4];
  const inset = 2, k = height - 2 * inset, knob = Math.round(k * 1.25);
  const t = follow(() => (props.checked ? 1 : 0), motion.move);
  return (
    <BaseSwitch
      testID={props.testID}
      checked={props.checked}
      disabled={props.disabled}
      onChange={({ checked }) => props.onChange(checked)}
      accessibilityLabel={props.label}
      hoverStyle={{ opacity: 0.88 }}
      activeStyle={{ opacity: 0.75 }}
      disabledStyle={{ opacity: DISABLED }}
      // The ring lies around the track, inside the room to press.
      focusStyle={focusRing(-slop)}
      style={{ margin: -slop, padding: slop, borderRadius: height / 2 + slop, cursor: "default", flexShrink: 0 }}
      trackStyle={{ width, height, padding: inset, borderRadius: height / 2, backgroundColor: t.interpolate({ inputRange: [0, 1], outputRange: [colors.track, colors.switchOn] }), boxShadow: isDark() ? "inset 0 1px 1.5px rgba(0,0,0,0.4)" : "inset 0 1px 1.5px rgba(24,24,36,0.12)" }}
      thumbStyle={{
        width: knob, height: k, borderRadius: k / 2, backgroundColor: colors.knob, backgroundImage: "linear-gradient(180deg, #ffffff, #f1f1f4)",
        boxShadow: "inset 0 1px 0 #ffffff, 0 0 0 0.5px rgba(0,0,0,0.10), 0 2px 5px rgba(0,0,0,0.28)",
        // The checked position comes from layout: a leading margin puts the knob at the end.
        marginLeft: props.checked ? width - 2 * inset - knob : 0,
      }}
    />
  );
}

/** The look of every text field: sunken in a desktop's columns, a white capsule on a phone. */
export const fieldBox = (): ViewStyle => ({ borderRadius: touch ? size.field / 2 : corner.field, borderCurve: "continuous", ...(touch ? raise() : well()) });

/** A one-line text field. */
export function Input(props: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  /** Hides what is typed (a password, a code). */
  masked?: boolean;
  readonly?: boolean;
  onSubmit?: () => void;
  /** The system corrects misspelled words, for a field of prose. Off by default: fields hold names, addresses and keys. */
  autoCorrect?: boolean;
  /** Takes the keyboard focus once shown. */
  autoFocus?: boolean;
  /** What the browser may fill in: nothing unless said. */
  autoComplete?: "off" | "email" | "one-time-code" | "url";
  testID?: string;
  accessibilityLabel?: string;
  /** Layout only (`flex`, a width): the look is the field's. */
  style?: ViewStyle;
}): JSX.Element {
  return (
    <BaseInput
      testID={props.testID}
      value={props.value}
      placeholder={props.placeholder}
      masked={props.masked}
      readonly={props.readonly}
      autoFocus={props.autoFocus}
      autoComplete={props.autoComplete ?? "off"}
      autoCorrect={props.autoCorrect ?? false}
      accessibilityLabel={props.accessibilityLabel ?? props.placeholder}
      class="placeholder:text-faint"
      onChange={({ value }) => props.onChange(value)}
      onSubmit={() => props.onSubmit?.()}
      focusStyle={fieldFocus()}
      style={{ minHeight: size.field, paddingHorizontal: touch ? 18 : 12, color: colors.text, fontSize: controlFont, ...fieldBox(), ...props.style }}
    />
  );
}

/**
 * A search box: a magnifier, the query, and at the end a spinner while results load, else a clear button once there is
 * text. Return searches; `hint` names that key while the typed query has not been searched yet. On a phone it floats like
 * the buttons beside it, and the caret alone says where the words go.
 */
export function SearchField(props: {
  value: string;
  onChange: (value: string) => void;
  onSubmit?: () => void;
  /** Empties the field; also what the clear button does. */
  onClear: () => void;
  placeholder?: string;
  /** The clear button's accessible name, in the app's language. */
  clearLabel?: string;
  loading?: boolean;
  hint?: boolean;
  autoFocus?: boolean;
  testID?: string;
  /** Layout only. */
  style?: ViewStyle;
}): JSX.Element {
  const h = touch ? 44 : 30;
  return (
    <View focusWithinStyle={touch ? undefined : fieldFocus()} style={{ height: h, flexDirection: "row", alignItems: "center", gap: touch ? 9 : 6, paddingLeft: touch ? 15 : 10, paddingRight: touch ? 2 : 3, borderRadius: h / 2, borderCurve: "continuous", ...(touch ? float() : well()), ...props.style }}>
      <Icon name="search" size={touch ? 18 : 15} weight={touch ? 2.2 : 2} tint={touch ? colors.text : colors.muted} />
      <BaseInput
        testID={props.testID}
        value={props.value}
        placeholder={props.placeholder}
        accessibilityLabel={props.placeholder}
        returnKeyType="search"
        submitBehavior="submit"
        autoComplete="off"
        autoCapitalize="none"
        autoCorrect={false}
        autoFocus={props.autoFocus}
        class="placeholder:text-faint"
        onChange={({ value }) => props.onChange(value)}
        onSubmit={() => props.onSubmit?.()}
        style={{ flex: 1, alignSelf: "stretch", color: colors.text, fontSize: touch ? 17 : 13.5, backgroundColor: "transparent", borderWidth: 0 }}
      />
      {props.loading ? <View style={{ width: 24, alignItems: "center" }}><Spinner size={14} tint={colors.faint} /></View> : (
        <>
          {!touch && props.hint && props.value.trim() ? <Kbd keys="↵" /> : null}
          {props.value ? (
            <View role="button" accessibilityLabel={props.clearLabel ?? "Clear"} testID={props.testID ? `${props.testID}-clear` : undefined} onPress={() => props.onClear()} hoverStyle={hovered()} focusStyle={focusRing()}
              style={{ width: touch ? 40 : 24, height: touch ? 40 : 24, alignItems: "center", justifyContent: "center", borderRadius: touch ? 20 : 12 }}>
              {touch ? <View style={{ width: 19, height: 19, borderRadius: 10, alignItems: "center", justifyContent: "center", backgroundColor: colors.faint }}><Icon name="close" size={11} weight={3} tint={colors.popover} /></View>
                : <Icon name="close" size={13} weight={2.2} tint={colors.muted} />}
            </View>
          ) : null}
        </>
      )}
    </View>
  );
}

/** A number typed or stepped: a minus and a plus at the ends of a field. */
export function NumberField(props: {
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
  testID?: string;
  accessibilityLabel?: string;
}) {
  const h = touch ? 44 : 30;
  const stepStyle: ViewStyle = { width: touch ? 44 : 30, alignItems: "center", justifyContent: "center", transitionProperty: "background-color", transitionDuration: duration.quick };
  const steps = "hover:bg-foreground/8 active:bg-foreground/14 disabled:opacity-35";
  return (
    <BaseNumberInput
      testID={props.testID}
      accessibilityLabel={props.accessibilityLabel}
      value={props.value}
      min={props.min}
      max={props.max}
      step={props.step}
      disabled={props.disabled}
      onChange={({ value }) => value != null && props.onChange(value)}
      focusStyle={fieldFocus()}
      style={{ flexDirection: "row", alignItems: "stretch", height: h, overflow: "hidden", borderRadius: touch ? h / 2 : corner.field, borderCurve: "continuous", ...well(), opacity: props.disabled ? DISABLED : 1 }}
      inputStyle={{ width: 44, textAlign: "center", fontSize: controlFont, fontWeight: "600", color: colors.text, fontVariant: ["tabular-nums"] }}
      decrementButtonClass={steps}
      incrementButtonClass={steps}
      decrementButtonStyle={stepStyle}
      incrementButtonStyle={stepStyle}
      decrementButton={<View testID={props.testID && `${props.testID}-dec`}><Icon name="minus" size={14} tint={colors.text} /></View>}
      incrementButton={<View testID={props.testID && `${props.testID}-inc`}><Icon name="plus" size={14} tint={colors.text} /></View>}
    />
  );
}

/**
 * A one-time code (`nsh/base`'s `OtpInput`): a cell per character. One native field over the cells brings paste, the
 * keyboard for the code and the system's autofill; `onChange` gets the code typed so far, letters upper-cased.
 */
export function CodeField(props: {
  length: number;
  value: string;
  onChange: (value: string) => void;
  accessibilityLabel: string;
  validationType?: "numeric" | "alphanumeric";
  groups?: number;
  autoFocus?: boolean;
  disabled?: boolean;
  testID?: string;
}) {
  let input: OtpInputRef | undefined;
  if (props.autoFocus) setTimeout(() => input?.focus(), 0); // after mount, as `Input`'s autoFocus
  return (
    <OtpInput
      ref={(r) => (input = r)}
      testID={props.testID}
      length={props.length}
      validationType={props.validationType}
      groups={props.groups ?? 1}
      value={props.value}
      disabled={props.disabled}
      accessibilityLabel={props.accessibilityLabel}
      onChange={({ value }) => props.onChange(value)}
      class="w-full flex-row gap-3"
      groupClass="flex-1 flex-row gap-2"
      cellClass="flex-1 items-center justify-center disabled:opacity-45 focus:outline-2 focus:outline-ring"
      cellStyle={{ height: touch ? 60 : 50, borderRadius: touch ? 18 : 12, borderCurve: "continuous", ...(touch ? raise() : well()), color: colors.text, fontSize: touch ? 26 : 22, fontWeight: "700", fontVariant: ["tabular-nums"] }}
      caretClass="w-0.5 h-6 rounded-full bg-foreground"
    />
  );
}
