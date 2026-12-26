/**
 * Menus: the popup surface, a row and a separator, shared by every `Menu`, `ContextMenu` and `Submenu` in the app.
 * App code passes `menuPopup()` as `popupStyle` and fills it with `MenuRow` / `MenuSep`; it does not restyle them.
 */
import type { JSX, ViewStyle } from "nsh";
import { cleanup, Text, View } from "nsh";
import { MenuItem, MenuSeparator } from "nsh/base";
import { Icon, type IconName } from "./icons";
import { menus } from "./layers";
import type { PopupSide } from "./popup";
import { alpha, colors, float } from "./theme";
import { corner, duration, fill, font, leading, space, touch } from "./tokens";

/** The popup of a menu: it floats, with corners as soft as the platform's. */
export const menuPopup = (): ViewStyle => ({ minWidth: touch ? 240 : 190, padding: PAD, borderRadius: corner.popup, borderCurve: "continuous", ...float(true) });
const PAD = touch ? 8 : 5;

/** A row's corner inside the popup: concentric with the popup's corner across its padding. */
export const menuRowCorner = corner.popup - PAD;

/**
 * The popup box a `Menu` / `ContextMenu` gets (`popupStyle`, which its submenus take too): it carries the surface and
 * its shadow itself, since the menu scrolls its contents in a clipping view and a shadow drawn inside would be cut at
 * the box's edges. It comes in with `menuEnter` as `popupStartingStyle`.
 */
export const menuBox = (look: ViewStyle = menuPopup()): ViewStyle => ({
  ...look,
  transitionProperty: "opacity, transform",
  transitionDuration: 150,
  transitionTimingFunction: "ease-out",
});

/** The first frame of a menu's box (`popupStartingStyle`): `popIn`'s fade, grow and slide out of the trigger. */
export const menuEnter = (side: PopupSide = "bottom"): ViewStyle => {
  const away = side === "top" || side === "left" ? 4 : -4;
  const slide = side === "top" || side === "bottom" ? { translateY: away } : { translateX: away };
  return { opacity: 0, transform: [{ scale: 0.96 }, slide] };
};

/** A menu's contents, made on each opening; the surface is the popup box's (`menuBox`). */
export function MenuPanel(props: { style?: ViewStyle; children: JSX.Element }) {
  menus.update((n) => n + 1);
  cleanup(() => menus.update((n) => n - 1));
  return <View style={props.style}>{props.children}</View>;
}

/** A row's hover and press: the ghost control's fills. */
export const menuRowHover = (): ViewStyle => ({ backgroundColor: alpha(colors.text, fill.ghostHover) });
const menuRowPress = (): ViewStyle => ({ backgroundColor: alpha(colors.text, fill.ghostPress) });

/**
 * A menu row's measures, the one set every menu takes (`MenuRow`, `MenuLabel`, and a custom row that cannot be a
 * `MenuRow`): its height, padding and gap, the leading icon's size, the label's and the detail's type.
 */
export const menuRow = {
  height: touch ? 44 : 28,
  padX: touch ? 14 : 10,
  gap: 10,
  icon: touch ? 20 : 15,
  label: { fontSize: touch ? 17 : 13.5, lineHeight: touch ? 22 : 19 },
  detail: { fontSize: font.xs, lineHeight: leading.xs },
} as const;

/**
 * A menu row, the only one menus use: an optional leading icon (or `lead`, a mark of the caller's), a label with an
 * optional `detail` line under it, then `right` (a shortcut, a value) and, for a choice, a trailing check while
 * `checked`. `danger` marks a destructive row (it asks before it acts; ink like every action); `children` for a custom row in the same frame.
 */
export function MenuRow(props: {
  label?: string;
  detail?: string;
  icon?: IconName;
  lead?: JSX.Element;
  right?: JSX.Element;
  /** A choice: the row is a radio item, checked or not, and shows a trailing check while checked. */
  checked?: boolean;
  danger?: boolean;
  disabled?: boolean;
  closeOnSelect?: boolean;
  onSelect: () => void;
  testID?: string;
  children?: JSX.Element;
}) {
  
  const choice = () => props.checked !== undefined;
  return (
    <MenuItem
      testID={props.testID}
      role={choice() ? "menuitemradio" : undefined}
      checked={props.checked}
      closeOnSelect={props.closeOnSelect}
      disabled={props.disabled}
      onSelect={props.onSelect}
      hoverStyle={menuRowHover()}
      activeStyle={menuRowPress()}
      disabledStyle={{ opacity: 0.45 }}
      style={{
        minHeight: menuRow.height,
        flexDirection: "row",
        // a row with a detail line keeps its icon and check beside the label's first line
        alignItems: props.detail ? "flex-start" : "center",
        gap: menuRow.gap,
        paddingHorizontal: menuRow.padX,
        paddingVertical: props.detail ? space.sm : 0,
        borderRadius: menuRowCorner,
        borderCurve: "continuous",
        transitionProperty: "background-color",
        transitionDuration: duration.quick,
      }}
    >
      {props.lead ? <View style={{ width: menuRow.icon, height: menuRow.label.lineHeight, alignItems: "center", justifyContent: "center" }}>{props.lead}</View>
        : props.icon ? <View style={{ height: menuRow.label.lineHeight, justifyContent: "center" }}><Icon name={props.icon} size={menuRow.icon} tint={colors.text} /></View>
        : null}
      {props.label ? (
        <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
          <Text style={{ ...menuRow.label, numberOfLines: 1, color: colors.text }}>{props.label}</Text>
          {props.detail ? <Text style={{ ...menuRow.detail, color: colors.muted }}>{props.detail}</Text> : null}
        </View>
      ) : null}
      {props.children}
      {props.right}
      {choice() ? (
        <View style={{ width: 14, height: menuRow.label.lineHeight, alignItems: "center", justifyContent: "center" }}>
          {props.checked ? <Icon name="check" size={14} tint={colors.text} /> : null}
        </View>
      ) : null}
    </MenuItem>
  );
}

/** A group's title inside a menu: quiet, on the rows' inset. */
export function MenuLabel(props: { label: string }) {
  return (
    <Text style={{ ...menuRow.detail, fontWeight: "500", color: colors.faint, paddingHorizontal: menuRow.padX, paddingTop: space.xs, paddingBottom: 2 }}>
      {props.label}
    </Text>
  );
}

/** The line between groups of a menu. */
export function MenuSep() {
  return <MenuSeparator style={{ height: 1, marginVertical: space.xs, marginHorizontal: menuRow.padX, backgroundColor: colors.line }} />;
}
