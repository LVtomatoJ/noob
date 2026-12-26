import { computed, createAnimatedValue, effect, fontScale, reduceMotion, signal, View, type ViewRef } from "nsh";
import { Icon } from "./icons";
import { T } from "./list";
import { colors, focusRing, hovered, motion, well } from "./theme";
import { corner } from "./tokens";

type Stop = { id: string; time: string; badge: string; day: string; label: string };

/** The first stop (now) stays put. The others share the remaining space in whole finger-sized steps. */
export function TimeRuler(props: { stops: Stop[]; index: number; pick: (index: number) => void }) {
  let ruler: ViewRef | undefined;
  const width = signal(360);
  const browse = () => props.stops.length > 1;
  const columns = computed(() => {
    const min = Math.max(72, 60 * Math.min(1.4, fontScale()));
    return Math.min(props.stops.length, 5, Math.max(2, Math.floor(width() / min)));
  });
  const step = computed(() => width() / columns());
  const ticks = computed(() => {
    const side = Math.floor(step() / 22);
    return Array.from({ length: 2 * side + 1 }, (_, i) => i - side);
  });
  const overflow = computed(() => props.stops.length - columns());
  const offset = computed(() => Math.min(overflow(), Math.max(0, props.index - Math.floor(columns() / 2))));
  const target = computed(() => -step() * offset());
  const x = createAnimatedValue(target());
  // Let the track give a little under the finger at either end, even when all starts fit.
  const track = computed(() => {
    const end = -overflow() * step(), room = step() / 3;
    if (!end) return x.interpolate({ inputRange: [-step(), step()], outputRange: [-room, room] });
    return x.interpolate({ inputRange: [end - step(), end, 0, step()], outputRange: [end - room, end, 0, room] });
  });
  const settle = () => {
    if (reduceMotion()) x.set(target());
    else void x.spring(target(), motion.move);
  };
  effect(settle);
  const choose = (i: number) => props.pick(Math.max(0, Math.min(i, props.stops.length - 1)));
  const press = (i: number) => { ruler?.focus(); choose(i); };
  const edge = (back: boolean) => {
    const index = () => offset() + (back ? 0 : columns());
    return (
      <If when={back ? offset() > 0 : offset() < overflow()}>
        <View testID={back ? "time-earlier" : "time-later"} role="button" focusable={false} accessibilityLabel={props.stops[index()]?.label}
          onPress={() => press(index())} hoverStyle={hovered()} activeStyle={{ backgroundColor: colors.press }}
          style={{ position: "absolute", top: 0, [back ? "left" : "right"]: 0, width: 22, height: 36, alignItems: "center", justifyContent: "center", borderRadius: corner.item }}>
          <Icon name={back ? "back" : "chevron"} size={14} tint={colors.muted} />
        </View>
      </If>
    );
  };
  const mark = (s: () => Stop, index: () => number) => {
    const on = () => index() === props.index;
    const hidden = () => index() && (index() <= offset() || index() >= offset() + columns());
    return (
      <View role={browse() ? "button" : undefined} testID={`time-${s().id}`} accessibilityState={{ selected: on() }} accessibilityLabel={s().label}
        accessibilityElementsHidden={!!hidden()} focusable={false} onPress={browse() ? () => press(index()) : undefined}
        hoverStyle={on() ? undefined : hovered()} activeStyle={{ backgroundColor: colors.press }}
        style={{ width: step(), flexShrink: 0, alignItems: "center", borderRadius: corner.item, paddingVertical: 4 }}>
        <View style={{ borderRadius: corner.control, paddingHorizontal: 9, paddingVertical: 3, ...(on() ? { backgroundColor: colors.accent } : well()) }}>
          <T t="foot" w={600} num grow={1.3} c={on() ? colors.onAccent : colors.muted}>{s().badge}</T>
        </View>
        <View style={{ flexDirection: "row", alignItems: "flex-end", width: "100%", height: 24 }}>
          <Each of={ticks()}>{(tick) =>
            <View style={{ flex: 1, alignItems: "center" }}>
              <View style={{ width: tick() ? 1.5 : 2, height: tick() ? 8 : on() ? 24 : 14, borderRadius: 1,
                backgroundColor: !tick() && on() ? colors.text : colors.faint, opacity: tick() ? 0.4 : 1 }} />
            </View>}
          </Each>
        </View>
        <T t="subh" num lines={1} fit w={on() ? 700 : 500} grow={1.4} c={on() ? colors.text : colors.muted} style={{ marginTop: 3 }}>{s().time}</T>
        <If when={s().day}><T t="cap" lines={1} fit c={colors.muted}>{s().day}</T></If>
      </View>
    );
  };
  return (
    <View testID="time-ruler" ref={(v) => (ruler = v)} focusable={browse()} focusVisibleStyle={focusRing(-2)}
      onLayout={({ bounds }) => { if (bounds.size.width) width.set(bounds.size.width); }}
      pan={browse() ? { x } : undefined} onPanEnd={(e) => {
        const before = target(), dx = e.translation.x;
        if (!e.cancelled && Math.abs(dx) >= 32) choose(props.index - Math.sign(dx) * Math.max(1, Math.round(Math.abs(dx) / step())));
        if (target() === before) settle(); // A short drag, or a new selection in the same window.
      }}
      captureKeys={["left", "right", "home", "end"]} onKeyDown={({ key }) => {
        if (key === "ArrowLeft") choose(props.index - 1);
        if (key === "ArrowRight") choose(props.index + 1);
        if (key === "Home") choose(0);
        if (key === "End") choose(props.stops.length - 1);
      }}
      style={{ flexDirection: "row", cursor: browse() ? "grab" : "default", paddingVertical: 8 }}>
      {mark(() => props.stops[0], () => 0)}
      <View style={{ flex: 1, overflow: "hidden" }}>
        <View style={{ flexDirection: "row", alignSelf: "flex-start", transform: [{ translateX: track() }] }}>
          <Each of={props.stops.slice(1)} key={(s) => s.id}>{(s, i) => mark(s, () => i() + 1)}</Each>
        </View>
        {edge(true)}{edge(false)}
      </View>
    </View>
  );
}
