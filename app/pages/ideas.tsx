// Ideas: the talks so far, the last one spoken in first, and the two ways into a new one.
import { cleanup, createAnimatedValue, effect, LayoutAnimation, reduceMotion, signal, untracked, View } from "nsh";
import type { Block } from "../blocks";
import type { Desk } from "../desk";
import { dayKey, dayLabel, timeOf } from "../hub";
import { L } from "../i18n";
import type { IdeaHead } from "../ideas";
import { Problem } from "../parts";
import { BigKey, colors, corner, focusRing, Group, H, Icon, IconButton, type IconName, isWide, key, motion, Note, Nothing, press, raise, Row, Screen, T, Tooltip, touch, V, well } from "../ui";
import { callIn } from "./idea";
import { callsHere } from "./idea-call";

/** What a card is, as a small sign and in words for those who do not see it. */
const SIGNS = (): Partial<Record<Block["type"], [IconName, string]>> => ({
  arch: ["groups", L("how it is built", "架构")], flow: ["merge", L("steps", "步骤")], code: ["terminal", L("code", "代码")], ideas: ["idea", L("ideas", "想法")],
  compare: ["copy", L("a comparison", "对比")], stats: ["sum", L("figures", "数字")], bars: ["chart", L("a chart", "图表")], trend: ["wave", L("a trend", "走势")],
  checks: ["check", L("checks", "检查")], timeline: ["clock", L("a timeline", "时间线")],
});
const signs = (x: IdeaHead) => x.kinds.flatMap((k) => { const s = SIGNS()[k]; return s ? [s] : []; });
const nameOf = (x: IdeaHead) => x.title || L("Untitled", "没有标题");
const when = (iso: string) => { const day = dayKey(iso); return day === dayKey(new Date().toISOString()) ? timeOf(iso) : dayLabel(day); };
const under = (x: IdeaHead) => [when(x.at), x.task ? L(`Handed over as ${x.task}`, `已交代：${x.task}`) : ""].filter(Boolean).join(" · ");
const spoken = (x: IdeaHead) => [nameOf(x), under(x), ...signs(x).map((s) => s[1])].join(", ");
const remove = (x: IdeaHead) => L(`Delete “${nameOf(x)}”`, `删掉「${nameOf(x)}」`);

/** Four are enough to tell one talk from another. */
const Signs = (props: { of: [IconName, string][] }) => <H gap={7} style={{ flexShrink: 0 }}><Each of={props.of.slice(0, 4)}>{(s) => <Icon name={s()[0]} size={15} tint={colors.muted} />}</Each></H>;

/** The bin behind a row's end, and how far a swipe moves the row off it. */
const BIN = 74, ROOM = BIN + 14;
/** Moved aside by a finger: the bin comes out from behind its end. `aside`: it stays there. */
function Swiped(props: { x: IdeaHead; aside: boolean; onAside: (aside: boolean) => void; onPress: () => void; onRemove: () => void }) {
  const x = createAnimatedValue(0), rest = () => (props.aside ? -ROOM : 0);
  const settle = () => { if (reduceMotion()) x.set(rest()); else void x.spring(rest(), motion.move); };
  effect(settle);
  // to the right it does not give, to the left only a little more than the bin needs
  const along = x.interpolate({ inputRange: [-3 * ROOM, -ROOM, 0], outputRange: [-ROOM - 26, -ROOM, 0], extrapolate: "clamp" });
  return (
    <View testID={`idea-row-${props.x.id}`} pan={{ x }} onPanEnd={(e) => {
      const was = props.aside, to = !e.cancelled && (was ? -ROOM : 0) + e.translation.x + e.velocity.x * 0.12 < -ROOM / 2;
      if (e.cancelled || to === was) settle(); else props.onAside(to);
    }} style={{ flexDirection: "row", gap: ROOM - BIN, transform: [{ translateX: along }] }}>
      <View role="button" testID={`idea-${props.x.id}`} accessibilityLabel={spoken(props.x)} onPress={props.onPress} activeStyle={{ transform: [{ scale: press.row }] }} focusStyle={focusRing()}
        accessibilityActions={[{ name: "delete", label: L("Delete", "删掉") }]} onAccessibilityAction={(e) => { if (e.actionName === "delete") props.onRemove(); }}
        style={{ width: "100%", flexShrink: 0, minHeight: 84, flexDirection: "row", alignItems: "center", gap: 14, paddingVertical: 14, paddingLeft: 16, paddingRight: 18, borderRadius: corner.card, borderCurve: "continuous", ...raise() }}>
        <View style={{ width: 52, height: 52, flexShrink: 0, borderRadius: 17, borderCurve: "continuous", alignItems: "center", justifyContent: "center", ...well(), boxShadow: "none" }}><Icon name={signs(props.x)[0]?.[0] ?? "chat"} size={25} tint={colors.text} /></View>
        <V gap={2} style={{ flex: 1 }}>
          <T t="head" lines={2}>{nameOf(props.x)}</T>
          <H gap={10}><T t="subh" c={colors.muted} num lines={1} style={{ flexShrink: 1 }}>{under(props.x)}</T>{/* a task's number needs the room */}<Signs of={props.x.task ? [] : signs(props.x).slice(1)} /></H>
        </V>
      </View>
      <View role="button" testID={`idea-delete-${props.x.id}`} accessibilityLabel={remove(props.x)} onPress={props.onRemove} onFocus={() => props.onAside(true)} activeStyle={{ opacity: 0.78 }} focusStyle={focusRing()}
        style={{ width: BIN, flexShrink: 0, borderRadius: corner.card, borderCurve: "continuous", alignItems: "center", justifyContent: "center", ...key(), opacity: x.interpolate({ inputRange: [-ROOM / 2, 0], outputRange: [1, 0], extrapolate: "clamp" }) }}>
        <Icon name="trash" size={24} weight={2} tint={colors.onAccent} />
      </View>
    </View>
  );
}
/** With a mouse the bin shows under the pointer, and when the keyboard gets to it. */
function Pointed(props: { x: IdeaHead; onPress: () => void; onRemove: () => void }) {
  const over = signal(false), focused = signal(false);
  return (
    <View testID={`idea-row-${props.x.id}`} onMouseEnter={() => over.set(true)} onMouseLeave={() => over.set(false)}>
      <Row testID={`idea-${props.x.id}`} icon={signs(props.x)[0]?.[0] ?? "chat"} label={spoken(props.x)} title={nameOf(props.x)} w={600} lines={2} sub={under(props.x)} end={<Signs of={signs(props.x).slice(1)} />} onPress={props.onPress}
        beside={<View onFocusIn={() => focused.set(true)} onFocusOut={() => focused.set(false)} tooltip={<Tooltip label={L("Delete", "删掉")} />} style={{ opacity: over() || focused() ? 1 : 0 }}>
          <IconButton testID={`idea-delete-${props.x.id}`} icon="trash" label={remove(props.x)} tooltip={false} onPress={props.onRemove} /></View>} />
    </View>
  );
}

export function IdeasPage(props: { desk: Desk }) {
  const d = props.desk, i = d.ideas, tries = signal(0), aside = signal<string | null>(null);
  effect(() => { tries(); untracked(i.load); });
  const calls = () => !!d.hub.status()?.ideas?.call && !!callsHere(d);
  const start = () => d.open({ name: "idea", id: i.fresh() });
  const tall = () => (isWide() && !touch ? { width: 68, height: 44, glyph: 21 } : { width: 93, height: 60 });
  const Starts = () => <H gap={12} style={{ justifyContent: "center" }}>
    <BigKey testID="idea-type" icon="keyboard" label={L("Type", "打字")} {...tall()} main={!calls()} onPress={start} />
    <If when={calls()}><BigKey testID="idea-call" icon="call" label={L("Call", "打电话")} {...tall()} main onPress={() => callIn(d, i.fresh())} /></If>
  </H>;
  const moves = () => { if (!reduceMotion()) LayoutAnimation.configureNext(LayoutAnimation.create(180, "easeInEaseOut")); };
  let gone = 0;
  /** The next row moves under the pointer: the second press of a double click is not meant for it. */
  const drop = (id: string) => { if (Date.now() - gone < 500) return; gone = Date.now(); moves(); aside.set(null); i.drop(id); };
  /** While a bin is out, a press puts it away: it was not meant for the talk. */
  const go = (id: string) => { if (untracked(aside)) aside.set(null); else d.open({ name: "idea", id }); };
  const rows = () => i.list() ?? [];
  return (
    <>
      <Screen testID="ideas" title={L("Ideas", "想法")} foot={d.wide() ? undefined : <Starts />} gap={d.wide() ? 18 : 16} onScroll={() => { if (untracked(aside)) aside.set(null); }}>
        <If when={d.wide()}><H gap={12} style={{ justifyContent: "space-between" }}><T t="huge" header style={{ fontSize: 40, lineHeight: 48, letterSpacing: -1 }}>{L("Ideas", "想法")}</T><Starts /></H></If>
        <If when={i.error()}><Problem testID="ideas-error" text={i.error()!} again={i.list() ? undefined : () => tries.update((n) => n + 1)} /></If>
        <If when={i.list()} else={<If when={!i.error()}><T t="subh" c={colors.muted}>{L("Loading…", "读取中…")}</T></If>}>
          <If when={rows().length} else={<Nothing testID="ideas-none" icon="idea" title={L("No ideas yet", "还没有想法")} />}>
            <If when={touch} else={<Group><Each of={rows()} key={(x) => x.id}>{(x) => <Pointed x={x()} onPress={() => go(x().id)} onRemove={() => drop(x().id)} />}</Each></Group>}>
              <V gap={12}><Each of={rows()} key={(x) => x.id}>{(x) => (
                <Swiped x={x()} aside={aside() === x().id} onAside={(on) => aside.set(on ? x().id : null)} onPress={() => go(x().id)} onRemove={() => drop(x().id)} />
              )}</Each></V>
            </If>
          </If>
        </If>
      </Screen>
      <If when={i.dropped()}>{(x) => <Note testID="idea-dropped" icon="trash" text={L(`Deleted “${nameOf(x())}”`, `删掉了「${nameOf(x())}」`)} action={{ label: L("Undo", "撤回"), onPress: () => { moves(); i.back(); } }} />}</If>
    </>
  );
}
