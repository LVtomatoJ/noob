// Settings: a titled group of items, and a set of choices as rows.
import type { JSX, ViewStyle } from "nsh";
import { View } from "nsh";
import { Radio, RadioGroup } from "nsh/base";
import { Icon, type IconName } from "./icons";
import { Group, RowLine, T } from "./list";
import { colors, focusRing } from "./theme";
import { dense, duration } from "./tokens";

/** The line between two rows of a card. */
export const cardEdge = () => colors.line;

/**
 * A titled group of settings items on one card. `hint` is the note under it, `aside` sits at the title's end (a count, a
 * quiet action); an empty `title` leaves the card under the page's own heading.
 */
export function SettingsGroup(props: { title: string; hint?: string; aside?: JSX.Element; testID?: string; children: JSX.Element }) {
  return <Group testID={props.testID} title={props.title} trailing={props.aside} foot={props.hint}>{props.children}</Group>;
}

/** The colors of the settings sections' icon tiles (the system's Settings palette). */
export const tileColors = {
  red: "#ff453a",
  orange: "#ff9f0a",
  yellow: "#e5a50a",
  green: "#30d158",
  teal: "#30b0c7",
  blue: "#0a84ff",
  indigo: "#5e5ce6",
  purple: "#bf5af2",
  pink: "#ff375f",
  brown: "#ac8e68",
  gray: "#8e8e93",
  clay: "#d97757",
} as const;
export type TileColor = keyof typeof tileColors;

/** A section's icon: a white glyph on a rounded colored square, as in the system's Settings. */
export function SettingsTile(props: { icon: IconName; color: TileColor; size?: number }) {
  const s = () => props.size ?? 22;
  return (
    <View style={{ width: s(), height: s(), borderRadius: s() * 0.27, borderCurve: "continuous", backgroundColor: tileColors[props.color], alignItems: "center", justifyContent: "center" }}>
      <Icon name={props.icon} size={Math.round(s() * 0.62)} tint="#ffffff" weight={2.2} />
    </View>
  );
}

/** One item of a `SettingsGroup`. */
export function SettingsItem(props: { first?: boolean; testID?: string; style?: ViewStyle; onPress?: () => void; children: JSX.Element }) {
  return (
    <View
      testID={props.testID}
      onPress={props.onPress}
      role={props.onPress ? "button" : undefined}
      hoverStyle={props.onPress ? { backgroundColor: colors.codeFill } : undefined}
      style={{
        gap: 12,
        paddingHorizontal: dense() ? 14 : 16,
        paddingVertical: dense() ? 11 : 13,
        transitionProperty: "background-color",
        transitionDuration: duration.quick,
        ...props.style,
      }}
    >
      <RowLine />
      {props.children}
    </View>
  );
}

/** One choice of a `SettingsChoices` group. */
export type SettingsChoice = { id: string; label: string; detail?: string; testID?: string };

/**
 * A group of exclusive choices (a language, a mode) as rows of a `SettingsGroup`: the picked one checked, each row
 * taking the ghost hover fill.
 */
export function SettingsChoices(props: { label: string; choices: SettingsChoice[]; selected: string | null; onPick: (id: string) => void }) {
  return (
    <RadioGroup>
      <Each of={props.choices} key={(c) => c.id}>
        {(c) => (
          <Radio
            testID={c().testID}
            checked={c().id === props.selected}
            onChange={() => props.onPick(c().id)}
            accessibilityLabel={c().label}
            hoverStyle={{ backgroundColor: colors.codeFill }}
            activeStyle={{ backgroundColor: colors.wash }}
            focusStyle={focusRing(-3)}
            style={{
              minHeight: c().detail ? (dense() ? 54 : 60) : dense() ? 42 : 50, flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: dense() ? 14 : 16, paddingVertical: 8,
              transitionProperty: "background-color", transitionDuration: duration.quick,
            }}
          >
            <RowLine />
            <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
              <T t="row">{c().label}</T>
              <If when={c().detail}><T t="subh" c={colors.muted}>{c().detail!}</T></If>
            </View>
            <View style={{ width: 20, alignItems: "center" }}>
              <If when={c().id === props.selected}>
                <View testID={`choice-check-${c().testID}`}><Icon name="check" size={dense() ? 15 : 19} weight={2.2} tint={colors.text} /></View>
              </If>
            </View>
          </Radio>
        )}
      </Each>
    </RadioGroup>
  );
}
