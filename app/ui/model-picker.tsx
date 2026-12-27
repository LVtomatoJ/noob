// The picker and the routing list share these marks. Only the artwork has colour of its own.
import { cleanup, effect, keymap, platform, reduceMotion, Scroll, signal, View, type JSX, type ScrollRef, type TextStyle, type ViewRef, type ViewStyle } from "nsh";
import { Input, Menu } from "nsh/base";
import { Icon as Glyph } from "nsh-icon";
import { Badge, Button, IconButton, Kbd, SearchField } from "./controls";
import { Icon } from "./icons";
import { H, T } from "./list";
import { menuBox, menuEnter, MenuPanel, MenuRow } from "./menu";
import { colors, fieldFocus, focusRing, hovered, soft, well } from "./theme";
import { corner, dense, duration, press, touch } from "./tokens";
import { Tooltip } from "./tooltip";

const svg = (body: string) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">${body}</svg>`)}`;
const wheel = (count: number, path: string) => Array.from({ length: count }, (_, i) => `<path transform="rotate(${i * 360 / count} 12 12)" d="${path}"/>`).join("");
const marks: Record<string, string> = {
  claude: svg(`<g fill="#d88052">${wheel(12, "M11.1 12 10.4 2.1Q10.5 1 11.5 1L12.5 1.1Q13.1 1.3 13 2.2L12.6 12Z")}<circle cx="12" cy="12" r="2.3"/></g>`),
  codex: svg(`<g fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round">${wheel(6, "M8.1 14.25V6.7A5.35 5.35 0 0 1 18.64 5.41")}</g>`),
  agy: svg(`<defs><linearGradient id="a" x1="0.1" x2="0.9" y1="0.8" y2="0.1"><stop stop-color="#579cff"/><stop offset=".38" stop-color="#8197f7"/><stop offset=".62" stop-color="#ed9390"/><stop offset=".81" stop-color="#eebe69"/><stop offset="1" stop-color="#5db89d"/></linearGradient></defs><path fill="url(#a)" d="M1 20C5 16 6.15 1.5 12 1.5S19 16 23 20Q24.6 22.8 21.2 22C17.1 20.6 16.1 14.2 12 14.2S6.9 20.6 2.8 22Q-.6 22.8 1 20"/> `),
};
const star = (on: boolean) => svg(`<path fill="${on ? "currentColor" : "none"}" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" d="m12 2 3 6.7 7.2.8-5.4 5 1.4 7.1-6.2-3.7-6.2 3.7 1.4-7.1-5.4-5 7.2-.8z"/>`);
const outline = star(false), filled = star(true);

const ink = (color: string): TextStyle => ({ color, pointerEvents: "none" });

export function ModelIcon(props: { cli: string; size?: number }) {
  return (
    <If when={marks[props.cli]} else={<Icon name="terminal" size={props.size} tint={colors.muted} />}>
      <Glyph icon={marks[props.cli]} size={props.size ?? 20} style={ink(colors.text)} />
    </If>
  );
}

const active = (scale: number): ViewStyle => ({ backgroundColor: colors.press, ...(reduceMotion() ? {} : { transform: [{ scale }] }) });
const feedback = (): ViewStyle => ({ cursor: "default", transitionProperty: "background-color, transform", transitionDuration: reduceMotion() ? 0 : duration.quick, transitionTimingFunction: "ease-out" });
const square = touch ? (platform.os === "android" ? 48 : 44) : 34;
const hover = (selected = false) => touch || selected ? undefined : hovered();

export function ModelTrigger(props: { testID: string; label: string; name: string; cli: string; open: boolean; compact?: boolean; prominent?: boolean; onPress: () => void }) {
  return (
    <View role="button" testID={props.testID} accessibilityLabel={props.label} accessibilityState={{ expanded: props.open }} onPress={props.onPress}
      hoverStyle={hover(props.open)} activeStyle={active(press.control)} focusVisibleStyle={focusRing()}
      style={{ ...feedback(), flexDirection: "row", alignItems: "center", flexShrink: 1, minWidth: touch ? square : 0, height: touch ? square : 28,
        paddingHorizontal: props.compact ? 4 : 9, gap: props.compact ? 4 : 6, borderRadius: 22, backgroundColor: props.open ? colors.selected : "transparent" }}>
      <If when={!props.compact && props.cli}><ModelIcon cli={props.cli} size={touch ? 18 : 15} /></If>
      <T t={props.prominent ? "head" : props.compact ? "foot" : "subh"} w={600} c={props.compact && !props.prominent ? colors.muted : colors.text} lines={1} fit={props.name.length <= 15}
        style={{ flexShrink: 1, textOverflow: "ellipsis-middle" }}>{props.name}</T>
      <Icon name="chevron-down" size={dense() ? 12 : 14} weight={2.4} tint={colors.muted} />
    </View>
  );
}

type Filter = { id: string; label: string; cli?: string; favorite?: boolean };

/** A separate value for the model in use. Long option lists scroll in the native menu. */
export function ModelEffort(props: {
  testID: string; title: string; model: string; value: string; selected: string; compact?: boolean;
  options: { id: string; label: string }[]; onChange: (level: string) => void;
}) {
  return <Menu align="end" offset={5} margin={8} popupStyle={reduceMotion() ? { ...menuBox(), transitionDuration: 0 } : menuBox()}
    popupStartingStyle={reduceMotion() ? {} : menuEnter("top")}
    trigger={<View role="button" testID={props.testID} accessibilityLabel={`${props.model} · ${props.title} · ${props.value}`}
      hoverStyle={hover()} activeStyle={active(press.control)} focusVisibleStyle={focusRing(-2)}
      style={{ ...feedback(), ...(props.compact ? {} : soft()), minHeight: square, flexDirection: "row", alignItems: "center",
        borderRadius: corner.item, gap: 6, paddingHorizontal: props.compact ? 4 : 12, paddingVertical: props.compact ? 0 : 5 }}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <T t={props.compact ? "foot" : "row"} c={props.compact ? colors.muted : colors.text} lines={1}>{props.title}</T>
        <If when={!props.compact}><T t="cap" c={colors.muted} lines={1}>{props.model}</T></If>
      </View>
      <T t={props.compact ? "foot" : "subh"} c={colors.muted} lines={1} style={{ maxWidth: "53%" }}>{props.value}</T>
      <Icon name="updown" size={dense() ? 13 : 15} weight={2.4} tint={colors.muted} />
    </View>}>
    <MenuPanel>
      <Each of={props.options} key={(o) => o.id}>{(o) =>
        <MenuRow testID={`${props.testID}-${o().id}`} label={o().label} checked={o().id === props.selected}
          onSelect={() => { if (o().id !== props.selected) props.onChange(o().id); }} />
      }</Each>
    </MenuPanel>
  </Menu>;
}

/** A fixed rail and a list that can each scroll, including with a phone keyboard on screen. */
export function ModelList(props: {
  filters: Filter[]; active: string; onFilter: (id: string) => void; heading: string; count: number; testID: string;
  height: number; listRef: (v: ScrollRef) => void; children: JSX.Element;
  editLabel?: string; editTitle: string; onEdit: () => void;
}) {
  return (
    <View style={{ flexShrink: 1, minHeight: 0, height: props.height, flexDirection: "row", paddingHorizontal: touch ? 9 : 12, paddingBottom: 6 }}>
      <View style={{ width: square + 9, borderRightWidth: 1, borderRightColor: colors.line }}>
        <Scroll keyboardShouldPersistTaps="handled" style={{ flex: 1 }} contentStyle={{ gap: 5 }}>
          <Each of={props.filters} key={(item) => item.id}>{(f) => {
            const on = () => f().id === props.active;
            return (
              <View role="button" testID={`${props.testID}-filter-${f().id}`} accessibilityLabel={f().label} accessibilityState={{ selected: on() }} onPress={() => props.onFilter(f().id)}
                tooltip={touch ? undefined : <Tooltip label={f().label} />} hoverStyle={hover(on())} activeStyle={active(press.control)} focusVisibleStyle={focusRing(-2)}
                style={{ ...feedback(), width: square, height: square, flexShrink: 0, alignItems: "center", justifyContent: "center", borderRadius: corner.item, backgroundColor: on() ? colors.selected : "transparent" }}>
                {f().favorite ? <Glyph icon={filled} size={touch ? 20 : 17} style={ink(on() ? colors.text : colors.muted)} />
                  : f().cli ? <ModelIcon cli={f().cli!} size={touch ? 24 : 20} /> : <Icon name="layers" size={touch ? 22 : 18} tint={on() ? colors.text : colors.muted} />}
              </View>
            );
          }}</Each>
        </Scroll>
      </View>
      <View style={{ flex: 1, minWidth: 0, marginLeft: 8 }}>
        <H gap={6} style={{ minHeight: touch ? 32 : 26, paddingLeft: 10, paddingRight: props.editLabel ? 0 : 10 }}>
          <T t="foot" c={colors.muted} w={600} lines={1} header style={{ flex: 1 }}>{props.editLabel ? `${props.heading} · ${props.count}` : props.heading}</T>
          <If when={!props.editLabel}><T t="cap" num c={colors.muted}>{props.count}</T></If>
          <If when={props.editLabel}>
            <Button size={touch ? "md" : "sm"} variant="ghost" testID={`${props.testID}-edit`} label={props.editLabel!} accessibilityLabel={props.editTitle} onPress={props.onEdit} />
          </If>
        </H>
        <Scroll ref={props.listRef} keyboardShouldPersistTaps="handled" style={{ flex: 1 }} contentStyle={{ gap: 2, paddingRight: touch ? 0 : 6 }}>
          {props.children}
        </Scroll>
      </View>
    </View>
  );
}

/** In edit mode only the arrows act. Moving a favorite cannot accidentally select it. */
export function FavoriteRow(props: {
  testID: string; name: string; cli: string; first: boolean; last: boolean; up: string; down: string;
  onMove: (by: number) => void; rowRef: (v: ViewRef) => void;
}) {
  return (
    <View ref={props.rowRef} testID={props.testID} style={{ flexDirection: "row", alignItems: "center", minHeight: square + 6, paddingLeft: 10, paddingVertical: 3 }}>
      <ModelIcon cli={props.cli} size={touch ? 21 : 18} />
      <T t="row" w={500} lines={2} style={{ flex: 1, marginLeft: 8, marginRight: 3 }}>{props.name}</T>
      <IconButton testID={`${props.testID}-up`} icon="arrow-up" label={props.up} disabled={props.first} onPress={() => props.onMove(-1)} />
      <IconButton testID={`${props.testID}-down`} icon="arrow-down" label={props.down} disabled={props.last} onPress={() => props.onMove(1)} />
    </View>
  );
}

/** The star has a separate hit area so marking a favorite never picks a model or closes the panel. */
export function ModelRow(props: {
  testID: string; cli?: string; name: string; detail?: string; badge?: string; checked: boolean; highlighted?: boolean;
  onPress: () => void; starred?: boolean; starLabel?: string; onStar?: () => void; rowRef?: (v: ViewRef) => void;
}) {
  return (
    <View ref={props.rowRef} style={{ flexDirection: "row", alignItems: "center", borderRadius: corner.item, borderCurve: "continuous",
      backgroundColor: props.checked ? colors.selected : "transparent", ...(props.highlighted ? focusRing(-2) : {}) }}>
      <View role="button" testID={props.testID} accessibilityState={{ selected: props.checked }} accessibilityLabel={[props.name, props.badge, props.detail].filter(Boolean).join(", ")}
        onPress={props.onPress} hoverStyle={hover(props.checked)} activeStyle={active(press.row)} focusVisibleStyle={focusRing(-2)}
        style={{ ...feedback(), flex: 1, minWidth: 0, minHeight: square, flexDirection: "row", alignItems: "center", gap: touch ? 9 : 8,
          borderRadius: corner.item, paddingLeft: 10, paddingRight: props.onStar ? 2 : 12, paddingVertical: touch ? 8 : 6 }}>
        {props.cli ? <ModelIcon cli={props.cli} size={touch ? 21 : 18} /> : <Icon name="restore" tint={colors.muted} size={touch ? 20 : 17} />}
        <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
          <T t="row" w={props.checked ? 600 : 500} lines={2}>{props.name}</T>
          <If when={props.detail || props.badge}>
            <H gap={6}>
              <If when={props.badge}><Badge label={props.badge!} size="sm" /></If>
              <If when={props.detail}><T t="cap" c={colors.muted} lines={2} style={{ flexShrink: 1 }}>{props.detail}</T></If>
            </H>
          </If>
        </View>
        <If when={props.checked}><Icon name="check" size={touch ? 21 : 17} weight={2.6} tint={colors.text} /></If>
      </View>
      <If when={props.onStar}>
        <View role="button" testID={`${props.testID}-star`} accessibilityLabel={props.starLabel} accessibilityState={{ selected: props.starred }} onPress={() => props.onStar?.()}
          tooltip={touch ? undefined : <Tooltip label={props.starLabel!} />} hoverStyle={hover()} activeStyle={active(press.control)} focusVisibleStyle={focusRing(-2)}
          style={{ ...feedback(), width: square, height: square, flexShrink: 0, alignItems: "center", justifyContent: "center", borderRadius: square / 2 }}>
          <Glyph icon={props.starred ? filled : outline} size={touch ? 18 : 16} style={ink(props.starred ? colors.text : colors.muted)} />
        </View>
      </If>
    </View>
  );
}

/** Keep arrow keys for a Chinese input method until it has committed a word. */
export function ModelSearch(props: {
  testID: string; value: string; placeholder: string; clearLabel: string; onChange: (s: string) => void; onSubmit: () => void; step: (by: number) => void;
}) {
  const clear = () => props.onChange("");
  if (touch) return <SearchField {...props} onClear={clear} />;
  const focused = signal(false), composing = signal(false);
  effect(() => {
    if (focused() && !composing()) cleanup(keymap.bind({ up: () => props.step(-1), down: () => props.step(1) }, { when: "always", repeat: true }));
  });
  return (
    <View focusWithinStyle={fieldFocus()} style={{ ...well(), height: 34, flexDirection: "row", alignItems: "center", gap: 7, paddingLeft: 11, paddingRight: 4, borderRadius: 17 }}>
      <Icon name="search" size={16} tint={colors.muted} />
      <Input testID={props.testID} value={props.value} placeholder={props.placeholder} accessibilityLabel={props.placeholder} autoFocus autoCorrect={false} autoComplete="off" autoCapitalize="none"
        onFocus={() => focused.set(true)} onBlur={() => focused.set(false)} onCompositionChange={({ composing: on }) => composing.set(on)}
        onChange={({ value }) => props.onChange(value)} onSubmit={props.onSubmit} submitBehavior="submit" class="placeholder:text-faint"
        style={{ flex: 1, minWidth: 0, alignSelf: "stretch", color: colors.text, fontSize: 14, backgroundColor: "transparent", borderWidth: 0 }} />
      <If when={props.value}><Kbd keys="↵" /><IconButton icon="close" testID={`${props.testID}-clear`} label={props.clearLabel} onPress={clear} /></If>
    </View>
  );
}
