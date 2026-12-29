import type { ViewStyle } from "nsh";
import { reduceMotion, Text } from "nsh";
import { Tooltip as BaseTooltip } from "nsh/base";
import { origins, type PopupSide } from "./popup";
import { colors, float } from "./theme";
import { corner, font, leading, space } from "./tokens";

/** The bubble: the popup surface at the badge's tighter radius. */
const bubble = (): ViewStyle => ({
  flexDirection: "row",
  alignItems: "center",
  gap: space.md,
  paddingHorizontal: space.md,
  paddingVertical: space.xs,
  borderRadius: corner.icon,
  borderCurve: "continuous",
  ...float(true),
});

const startLook = (side: PopupSide): ViewStyle => {
  const away = side === "top" || side === "left" ? 3 : -3;
  return { opacity: 0, transform: [{ scale: 0.96 }, side === "top" || side === "bottom" ? { translateY: away } : { translateX: away }] };
};

/**
 * A short text as an element's `tooltip`, then the keys of a `shortcut`, faint. The first one fades in from its side
 * (`placement`, default above); moving on to a neighbour's shows that one at once, because NSH skips `startingStyle` then.
 */
export function Tooltip(props: { label: string; shortcut?: string; placement?: PopupSide; delay?: number }) {
  const side = () => props.placement ?? "top";
  return (
    <BaseTooltip
      placement={props.placement} delay={props.delay}
      style={{ ...bubble(), transformOrigin: origins[side()], transitionProperty: "opacity, transform", transitionDuration: 150, transitionTimingFunction: "ease-out" }}
      startingStyle={reduceMotion() ? undefined : startLook(side())}
    >
      <Text style={{ fontSize: font.badge, lineHeight: leading.badge, color: colors.popoverText }}>{props.label}</Text>
      <If when={props.shortcut}>
        <Text style={{ fontSize: font.badge, lineHeight: leading.badge, color: colors.faint, fontVariant: ["tabular-nums"] }}>{props.shortcut}</Text>
      </If>
    </BaseTooltip>
  );
}
