// The frame of a page. A page gives its title, its actions, its words and its answers once; here they become a phone's
// screen (a large title that scrolls away under a floating bar) or the last column of a desktop window.
import type { JSX, ScrollEvent, ViewStyle } from "nsh";
import { cleanup, context, createAnimatedValue, effect, keyboardFrame, platform, safeArea, Scroll, type ScrollRef, signal, untracked, View, windowSize } from "nsh";
import { isAvailable as hasWindow, titleBar } from "nsh/desktop";
import * as mobile from "nsh/mobile";
import { IconButton } from "./controls";
import type { IconName } from "./icons";
import { Icon, iconMarkup } from "./icons";
import { Cap } from "./figures";
import { T } from "./list";
import { alpha, colors, float, focusRing, ground, iosGlass, isDark, key, soft } from "./theme";
import { duration, isWide, press, size, touch } from "./tokens";

/** The words of the frame itself, in the app's language (`i18n` is above this layer). */
export const words = { back: () => "Back", close: () => "Close" };

/** In a browser on a phone the frame does not float, the browser's own bars do that: the tabs stand on the bottom edge, and a root page's bar is a plain one with the app's name. */
const docked = platform.os === "web";
const Plain = context(false);

/** A button of a page's bar: a round glass one on a phone, a small square one on a desktop. With `text`, a capsule with words in it. */
export function BarButton(props: { icon?: IconName; text?: string; label: string; primary?: boolean; selected?: boolean; disabled?: boolean; dot?: boolean; shortcut?: string; onPress: () => void; testID?: string }) {
  const plain = Plain();
  if (!props.text) return (
    <View>
      <IconButton testID={props.testID} icon={props.icon!} label={props.label} shortcut={props.shortcut} selected={props.selected} disabled={props.disabled} variant={isWide() || plain ? "ghost" : props.primary ? "primary" : "float"} onPress={props.onPress} />
      <If when={props.dot}><View style={{ position: "absolute", top: 8, right: 8, width: 9, height: 9, borderRadius: 5, backgroundColor: colors.you, pointerEvents: "none" }} /></If>
    </View>
  );
  const h = () => (isWide() && !touch ? 28 : 44), fg = () => (props.primary ? colors.onAccent : colors.text);
  return (
    <View role="button" testID={props.testID} accessibilityLabel={props.label} accessibilityState={props.disabled ? { disabled: true } : undefined} onPress={() => !props.disabled && props.onPress()}
      hoverStyle={props.disabled ? undefined : { opacity: 0.86 }} activeStyle={iosGlass && !props.primary && !isWide() ? undefined : { opacity: 0.78, transform: [{ scale: press.control }] }} focusStyle={focusRing()}
      style={{ height: h(), flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: h() / 2 - 6 + 4, borderRadius: h() / 2, borderCurve: "continuous", flexShrink: 0, opacity: props.disabled ? 0.4 : 1, cursor: "default",
        ...(props.primary ? key() : isWide() ? soft() : float(false, true)) }}>
      <If when={props.icon}><Icon name={props.icon!} size={h() === 28 ? 15 : 19} weight={2} tint={fg()} /></If>
      <T t={h() === 28 ? "row" : "head"} w={600} c={fg()} lines={1}>{props.text}</T>
    </View>
  );
}

/** The top bar of a column of a desktop window: the same height in every column. A press on its empty part moves the window. On an iPad it stands under the system's own line. */
export function ColumnBar(props: { title: string; sub?: string; back?: () => void; children?: JSX.Element; first?: boolean; testID?: string }) {
  return (
    <View testID={props.testID} desktop={{ windowDrag: true }} style={{ height: size.bar + safeArea().top, paddingTop: safeArea().top, flexShrink: 0, flexDirection: "row", alignItems: "center", gap: 6, paddingLeft: props.back ? 10 : 18, paddingRight: 10 + (hasWindow && !props.first ? titleBar().right : 0), borderBottomWidth: 1, borderBottomColor: colors.line }}>
      <If when={props.back}><IconButton testID="back" icon="back" label={words.back()} onPress={props.back!} /></If>
      <View style={{ flex: 1, minWidth: 0 }}>
        <T t="head" lines={1} header testID="page-title">{props.title}</T>
        <If when={props.sub}><T t="cap" w={400} c={colors.muted} lines={1} num>{props.sub}</T></If>
      </View>
      {props.children}
    </View>
  );
}

/** The middle column gives a little where the window is narrow. */
export const listWidth = () => Math.round(Math.min(size.list, Math.max(280, windowSize().width * 0.34)));
/** The middle column: a list, under a bar. `big`: the state in words, large, on top of the list. */
export function ListColumn(props: { initialY?: number; onScroll?: (y: number) => void; title: string; sub?: string; big?: string; back?: () => void; bar?: JSX.Element; foot?: JSX.Element; /** Narrower than the others, for short rows. */ width?: number; testID?: string; children?: JSX.Element }) {
  return (
    <View testID={props.testID} style={{ width: props.width ?? listWidth(), flexShrink: 0, backgroundColor: colors.list, borderRightWidth: 1, borderRightColor: colors.line }}>
      <ColumnBar title={props.title} sub={props.big ? undefined : props.sub} back={props.back} first>{props.bar}</ColumnBar>
      <Scroll style={{ flex: 1 }} keyboardShouldPersistTaps="handled" contentOffset={props.initialY ? { y: props.initialY } : undefined} scrollEventThrottle={props.onScroll ? 80 : undefined} onScroll={props.onScroll && ((e) => props.onScroll!(e.offset.y))}>
        <View style={{ padding: 10, paddingBottom: 20, gap: 14 }}>
          <If when={props.big}>
            <View style={{ paddingHorizontal: 10, paddingTop: 6 }}>
              <T t="huge" header>{props.big}</T>
              <If when={props.sub}><T t="subh" c={colors.muted} num>{props.sub}</T></If>
            </View>
          </If>
          {props.children}
        </View>
      </Scroll>
      <If when={props.foot}><View style={{ flexShrink: 0 }}>{props.foot}</View></If>
    </View>
  );
}

/** What the shell tells the page inside: the way back, where there is one, and whether the page is the one on top. */
export const Frame = context<{ back: () => (() => void) | undefined; top: () => boolean; /** It is a `Panel`, over the pages. */ over?: boolean }>({ back: () => undefined, top: () => true });

/** How much of a phone's root page its tab bar covers; set by the shell, 0 where there is none. */
export const tabRoom = signal(0);

const below = signal<(() => number)[]>([]);
/** Tells how high something at the bottom of the page on top is (0 while it is not there): a note stands over all of it. */
export function standsBelow(height: () => number) {
  below.update((l) => [...l, height]);
  cleanup(() => below.update((l) => l.filter((h) => h !== height)));
}
export const footRoom = () => below().reduce((sum, height) => sum + height(), 0);

export type ScreenProps = {
  testID?: string;
  /** What the bar says. */
  title: string;
  sub?: string;
  /** A phone's title at rest: `huge` says the state in words, `large` names the page, `small` leaves it to the bar. On a desktop the bar has it. */
  head?: "huge" | "large" | "small";
  /** The large words at rest, where they say more than the bar's title. */
  heading?: string;
  /** The way back, where it is not simply the page below. `null` hides it (e.g. a sibling column already carries it). */
  back?: (() => void) | null;
  /** Buttons at the end of the bar (`BarButton`s). */
  actions?: JSX.Element;
  /** What stays at the bottom: the answers, or the writing field. */
  foot?: JSX.Element;
  /** A root page: the tab bar covers its end. */
  root?: boolean;
  /** The reading width on a desktop. */
  width?: number;
  /** A desktop column that has made room for a detail on its right. */
  leading?: boolean;
  gap?: number;
  /** The content is a list of its own that scrolls (a long log): no scroll around it. `under` is what covers its top and bottom. */
  fill?: (under: { top: number; bottom: number }) => JSX.Element;
  /** A desktop page reopened at its last reading position. */
  initialY?: number;
  /** Told how far the page is scrolled. */
  onScroll?: (y: number, e: ScrollEvent) => void;
  children?: JSX.Element;
};

export function Screen(props: ScreenProps) {
  const frame = Frame();
  const back = () => (props.back === undefined ? frame.back() : props.back ?? undefined);
  return <If when={isWide()} else={<Phone {...props} back={back()} />}><Column {...props} back={back()} /></If>;
}

function Column(props: ScreenProps) {
  const w = () => props.width ?? size.column;
  const gutter = () => props.leading ? 16 : 32;
  const frame = Frame(), foot = signal(0);
  standsBelow(() => (props.foot && frame.top() ? foot() : 0));
  return (
    <View testID={props.testID} style={{ flex: 1, minWidth: 0, backgroundColor: colors.window }}>
      <ColumnBar title={props.title} sub={props.sub} back={props.back ?? undefined} first={props.leading}>{props.actions}</ColumnBar>
      {props.fill ? <View style={{ flex: 1, minHeight: 0 }}>{props.fill({ top: 0, bottom: 0 })}</View> : (
        <Scroll testID={props.testID && `${props.testID}-scroll`} style={{ flex: 1 }} contentOffset={props.initialY ? { y: props.initialY } : undefined} contentStyle={{ overflow: "hidden" }} keyboardShouldPersistTaps="handled" scrollEventThrottle={props.onScroll ? 100 : undefined} onScroll={props.onScroll && ((e) => props.onScroll!(e.offset.y, e))}>
          <View style={{ width: "100%", maxWidth: w() + 2 * gutter(), alignSelf: "center", paddingHorizontal: gutter(), paddingTop: 24, paddingBottom: 32, gap: props.gap ?? 22 }}>{props.children}</View>
        </Scroll>
      )}
      <If when={props.foot}>
        <View onLayout={({ bounds }) => foot.set(bounds.size.height)} style={{ flexShrink: 0, borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 12, paddingBottom: Math.max(12, keyboardFrame().height ? 0 : safeArea().bottom), paddingHorizontal: 32, marginBottom: keyboardFrame().height }}>
          <View style={{ width: "100%", maxWidth: w(), alignSelf: "center" }}>{props.foot}</View>
        </View>
      </If>
    </View>
  );
}

/** From here to there (points of scroll) the bar takes its ground and the small title. */
const TURN = { small: [0, 14], large: [34, 58], huge: [40, 66] } as const;

/** The scrolled page under the tabs. */
const rootScroll = signal<ScrollRef | null>(null);
/** iOS softens a page's edge under what floats there, in the shape of its buttons: this names the page and the edge. */
const under26 = (scrollView: ScrollRef | null, edge: "top" | "bottom") => (iosGlass && scrollView ? { scrollEdgeElement: { scrollView, edge } } : undefined);

function Phone(props: ScreenProps) {
  const y = createAnimatedValue(0);
  const scroll = signal<ScrollRef | null>(null);
  const moved = signal(false); // at rest nothing is under the bar: the title below it stays sharp
  const hold = (r: ScrollRef) => { scroll.set(r); if (props.root) rootScroll.set(r); };
  cleanup(() => { if (untracked(rootScroll) === untracked(scroll)) rootScroll.set(null); });
  const frame = Frame(), foot = signal(0);
  standsBelow(() => (props.foot && frame.top() ? foot() : 0));
  const head = () => props.head ?? "large";
  const plain = docked && !!props.root;
  const edge = plain ? 4 : 6, barH = 44;
  const top = () => safeArea().top + edge;
  /** A desktop window made this narrow: its own buttons stand on the bar. */
  const chrome = (side: "left" | "right") => (hasWindow ? Math.max(16, titleBar()[side] + 8) : 16);
  const shown = () => y.interpolate({ inputRange: [...TURN[head()]], outputRange: [0, 1], extrapolate: "clamp" });
  const barEnd = () => top() + barH + (plain ? 4 : 8);
  // the keyboard covers the safe area at the bottom, and what stays there goes up with it
  const lift = () => keyboardFrame().height;
  // Pass getters so changing dock/keyboard height updates insets without remounting the fill subtree.
  const under = {
    get top() { return barEnd(); },
    get bottom() { return Math.max(foot(), props.root ? tabRoom() : 0) || (lift() ? 0 : safeArea().bottom); },
  };
  return (
    <View testID={props.testID} style={{ flex: 1, ...ground() }}>
      {props.fill ? <View style={{ flex: 1, minHeight: 0, paddingBottom: lift() }}>{props.fill(under)}</View> : (
        <Scroll ref={hold} style={{ flex: 1 }} contentStyle={{ overflow: "hidden" }} scrollValue={y} keyboardShouldPersistTaps="handled" scrollEventThrottle={props.onScroll ? 100 : iosGlass ? 16 : undefined} onScroll={props.onScroll || iosGlass ? (e) => { moved.set(e.offset.y > 4); props.onScroll?.(e.offset.y, e); } : undefined}>
          <View style={{ paddingTop: plain ? barEnd() : top() + barH, paddingHorizontal: 16, paddingBottom: under.bottom + lift() + 24 }}>
            <If when={head() !== "small"}>
              <View style={{ paddingTop: 6 }}>
                <T t={head() === "huge" ? "huge" : "large"} header>{props.heading ?? props.title}</T>
                <If when={props.sub}><T t="subh" c={colors.muted} num style={{ marginTop: head() === "huge" ? 2 : 0 }}>{props.sub}</T></If>
              </View>
            </If>
            <View style={{ paddingTop: 14, gap: props.gap ?? 22 }}>{props.children}</View>
          </View>
        </Scroll>
      )}
      <View ios={under26(moved() ? scroll() : null, "top")} style={{ position: "absolute", top: 0, left: 0, right: 0, height: barEnd(), pointerEvents: "box-none" }}>
        <If when={!iosGlass || props.fill}><View style={{ position: "absolute", top: 0, bottom: iosGlass ? -18 : 0, left: 0, right: 0, opacity: props.fill || plain ? 1 : shown(), pointerEvents: "none", ...(iosGlass ? edge26() : barGround()) }} /></If>
        <If when={hasWindow}><View desktop={{ windowDrag: true }} style={{ position: "absolute", top: 0, bottom: 0, left: 0, right: 0 }} /></If>
        <View style={{ marginTop: top(), height: barH, marginLeft: chrome("left"), marginRight: plain ? 6 : chrome("right"), flexDirection: "row", alignItems: "center", gap: 8, pointerEvents: "box-none" }}>
          <View style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: plain ? 9 : 8, pointerEvents: "box-none" }}>
            <If when={plain && !props.back}><Cap size={25} /><T t="head">Noob</T></If>
            <If when={props.back}><BarButton testID="back" icon="back" label={words.back()} onPress={props.back!} /></If>
          </View>
          <View style={{ maxWidth: "58%", minWidth: 0, alignItems: "center", opacity: head() === "small" || props.fill ? 1 : shown(), pointerEvents: "none" }}>
            <T t="head" lines={1} testID="page-title">{props.title}</T>
            <If when={props.sub && head() === "small"}><T t="cap" c={colors.muted} lines={1} num>{props.sub}</T></If>
          </View>
          <View style={{ flex: 1, flexDirection: "row", justifyContent: "flex-end", gap: plain ? 0 : 8, pointerEvents: "box-none" }}><Plain.Provider value={plain}>{props.actions}</Plain.Provider></View>
        </View>
      </View>
      <If when={props.foot}><Dock onHeight={(h) => foot.set(h)}>{props.foot}</Dock></If>
    </View>
  );
}
const barGround = (): ViewStyle => ({ backgroundColor: isDark() ? "rgba(14,14,16,0.88)" : "rgba(246,246,249,0.90)", backdropFilter: "blur(20px)", borderBottomWidth: 0.5, borderBottomColor: colors.line });
/** Where the page scrolls by itself (a conversation), its top fades out by our hand: below the title and the buttons, so no card's words run through them. */
const edge26 = (): ViewStyle => { const g = isDark() ? "#0e0e10" : "#f6f6f8"; return { backgroundImage: `linear-gradient(180deg, ${alpha(g, 0.98)} 0%, ${alpha(g, 0.96)} 80%, ${alpha(g, 0)} 100%)` }; };
/** What a phone's page fades into at the bottom, so its words never run under what floats there. */
export const Fade = (props: { height: number }) => {
  const g = () => (isDark() ? "#050506" : "#eeeef2");
  const turn = () => Math.min(40, 4400 / props.height); // within 44 points, however high the buttons stand
  return <View style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: props.height, pointerEvents: "none", backgroundImage: `linear-gradient(180deg, ${alpha(g(), 0)}, ${alpha(g(), 0.94)} ${turn()}%, ${g()} ${turn() + 18}%)` }} />;
};

/** What floats at the bottom of a phone's page. */
export function Dock(props: { onHeight?: (height: number) => void; children?: JSX.Element }) {
  const h = signal(80);
  return (
    <View style={{ position: "absolute", left: 0, right: 0, bottom: keyboardFrame().height, pointerEvents: "box-none" }}>
      <Fade height={h() + 26} />
      <View onLayout={({ bounds }) => { h.set(bounds.size.height); props.onHeight?.(bounds.size.height); }} style={{ paddingHorizontal: 16, paddingTop: 10, paddingBottom: keyboardFrame().height ? 10 : Math.max(16, safeArea().bottom), gap: 10, pointerEvents: "box-none" }}>{props.children}</View>
    </View>
  );
}

type TabsProps<P extends string> = { items: { id: P; label: string; icon: IconName; count?: number; dot?: boolean; countLabel?: string }[]; on: P; onPick: (id: P) => void; action: { icon: IconName; label: string; onPress: () => void } };
/** A phone's tab bar: its places in one capsule, and the button to hand over a job beside it. */
export const TabBar = <P extends string>(props: TabsProps<P>) => (iosGlass ? <SystemTabs {...props} /> : <DrawnTabs {...props} />);

/** iOS's own bar: Liquid Glass over the page, a finger slides along it from tab to tab. The system places the capsule in it, 21 points from its sides, as high as the button beside it. */
function SystemTabs<P extends string>(props: TabsProps<P>) {
  // Web runtimes can omit these iOS exports entirely.
  const { Icon: TabIcon, TabBar: SystemTabBar } = mobile;
  const high = signal(83), tall = 62;
  effect(() => tabRoom.set(high() + 8));
  return (
    <View ios={under26(rootScroll(), "bottom")} style={{ position: "absolute", left: 0, right: 0, bottom: 0, flexDirection: "row", pointerEvents: "box-none" }}>
      <View onLayout={({ bounds }) => { if (bounds.size.height) high.set(bounds.size.height); }} style={{ flex: 1 }}>
        <SystemTabBar testID="tabs" selectedIndex={props.items.findIndex((i) => i.id === props.on)} onChange={({ index }) => props.onPick(props.items[index].id)}
          items={props.items.map((i) => ({ title: i.label, icon: <TabIcon svg={iconMarkup(i.icon)} />, selectedIcon: <TabIcon svg={iconMarkup(i.icon, true)} />, badge: i.count ? String(i.count) : i.dot ? "" : null }))} />
      </View>
      <View role="button" testID="tab-action" accessibilityLabel={props.action.label} onPress={props.action.onPress} focusStyle={focusRing()}
        style={{ width: tall, height: tall, marginLeft: -11, marginRight: 21, borderRadius: tall / 2, alignItems: "center", justifyContent: "center", glassEffect: "regular interactive", glassTintColor: colors.accent }}>
        <Icon name={props.action.icon} size={25} weight={2} tint={colors.onAccent} />
      </View>
    </View>
  );
}

function DrawnTabs<P extends string>(props: TabsProps<P>) {
  const bottom = () => (docked ? safeArea().bottom : Math.max(14, safeArea().bottom - 9));
  const tall = docked ? 63 : 62; // the line above a docked bar takes up to a whole point of it
  effect(() => tabRoom.set(tall + bottom() + (docked ? 0 : 8)));
  const around = docked ? 48 : 62;
  return (
    <View style={{ position: "absolute", left: 0, right: 0, bottom: 0, pointerEvents: "box-none" }}>
      <If when={!docked}><Fade height={62 + bottom() + 40} /></If>
      <View role="tablist" style={{ flexDirection: "row", ...(docked ? { height: tall + bottom(), paddingBottom: bottom(), paddingHorizontal: 8, alignItems: "center", gap: 4, ...barGround(), borderBottomWidth: 0, borderTopWidth: 0.5, borderTopColor: colors.line } : { marginHorizontal: 21, marginBottom: bottom(), gap: 10, pointerEvents: "box-none" }) }}>
        <View style={{ flex: 1, height: 62, padding: 4, flexDirection: "row", ...(docked ? {} : { borderRadius: 31, ...float() }) }}>
          <Each of={props.items} key={(i) => i.id}>
            {(i) => {
              const on = () => props.on === i().id;
              return (
                <View role="tab" testID={`tab-${i().id}`} accessibilityLabel={i().countLabel ?? i().label} accessibilityState={{ selected: on() }} onPress={() => props.onPick(i().id)} activeStyle={{ opacity: 0.7 }} focusStyle={focusRing(-2)}
                  style={{ flex: 1, height: 54, borderRadius: 27, alignItems: "center", justifyContent: "center", gap: 2, backgroundColor: on() && !docked ? (isDark() ? "rgba(255,255,255,0.09)" : "rgba(24,24,36,0.07)") : "transparent", transitionProperty: "background-color", transitionDuration: duration.settle }}>
                  <Icon name={i().icon} size={24} weight={on() ? 2.2 : 1.8} tint={colors.text} />
                  <T grow={1} c={colors.text} w={on() ? 700 : 500} style={{ fontSize: 10.5, lineHeight: 13 }}>{i().label}</T>
                  <If when={i().count}>
                    <View style={{ position: "absolute", top: 2, left: "54%", minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 4, alignItems: "center", justifyContent: "center", backgroundColor: colors.you, backgroundImage: "linear-gradient(180deg, #d9452a, #bf3015)", boxShadow: `inset 0 1px 0 rgba(255,255,255,0.35), 0 0 0 1.5px ${isDark() ? "#2a2a2d" : "#ffffff"}`, pointerEvents: "none" }}>
                      <T grow={1} c={colors.onYou} w={700} num style={{ fontSize: 11.5, lineHeight: 16 }}>{String(i().count)}</T>
                    </View>
                  </If>
                  <If when={i().dot && !i().count}><View style={{ position: "absolute", top: 7, left: "62%", width: 7, height: 7, borderRadius: 4, backgroundColor: colors.text, pointerEvents: "none" }} /></If>
                </View>
              );
            }}
          </Each>
        </View>
        <View role="button" testID="tab-action" accessibilityLabel={props.action.label} onPress={props.action.onPress} activeStyle={{ opacity: 0.8, transform: [{ scale: 0.95 }] }} focusStyle={focusRing()}
          style={{ width: around, height: around, borderRadius: around / 2, alignItems: "center", justifyContent: "center", ...key() }}>
          <Icon name={props.action.icon} size={docked ? 22 : 25} weight={2} tint={colors.onAccent} />
        </View>
      </View>
    </View>
  );
}
