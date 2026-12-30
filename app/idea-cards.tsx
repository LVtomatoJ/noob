// The cards of a talk: on a phone one at a time, moved sideways; in a window side by side, down the page.
import { cleanup, computed, createMotion, effect, type JSX, reduceMotion, Scroll, signal, untracked, View, type ViewRef } from "nsh";
import { Carousel, CarouselContent, CarouselItem, CarouselPagination, CarouselPaginationItem } from "nsh/base";
import { type Block, isProof } from "./blocks";
import { ProofBlock } from "./blocks-view";
import { L } from "./i18n";
import { alpha, colors, corner, dense, duration, raise, T } from "./ui";

/** From this width of its own on the cards stand side by side: two of them. */
export const BOARD = 760;
/** Beside the card on a phone: the next one looks in from there. */
const SIDE = 30, GAP = 10;
const titleOf = (c: Block) => ("title" in c && c.title) || "";
const COLUMNS: Partial<Record<Block["type"], number>> = { arch: 3, flow: 2, code: 2 };

/** What a card holds. A changed one is drawn anew in its place. */
function Inside(props: { card: Block; small?: boolean }) {
  // the drawing brings the rest of its margins; an architecture on a phone needs every point
  const side = () => (props.card.type === "arch" && !dense() ? 0 : 8);
  return (
    <View style={{ flexGrow: 1, paddingHorizontal: side(), paddingTop: props.small ? (dense() ? 14 : 18) : dense() ? 18 : 24, paddingBottom: props.small ? 6 : 10 }}>
      <If when={titleOf(props.card)}><T t={props.small ? "title3" : "title2"} header style={{ paddingHorizontal: dense() ? 14 : 16 }}>{titleOf(props.card)}</T></If>
      <View style={{ flexGrow: 1, justifyContent: "center" }}>
        {/* cuts off the line that a drawing has on its top edge among rows */}
        <View style={{ overflow: "hidden" }}><Each of={[props.card]} key={(c) => JSON.stringify(c)}>{(c) => { const b = c(); return isProof(b) ? <ProofBlock block={b} bare /> : null; }}</Each></View>
      </View>
    </View>
  );
}
/** One card as high as what it holds: among the words of a talk (`small`) and on a window's board. */
export const IdeaCard = (props: { card: Block; small?: boolean; testID?: string }) => (
  <View testID={props.testID} style={{ flexGrow: 1, borderRadius: corner.card, borderCurve: "continuous", ...raise() }}>
    <View style={{ flexGrow: 1, borderRadius: corner.card, borderCurve: "continuous", overflow: "hidden" }}><Inside card={props.card} small={props.small} /></View>
  </View>
);

type Laid = { cards: Block[]; now: number; width: number; /** The movement a card comes in with; none for those that were there. */ enter: (i: number) => object | undefined };

function Deck(props: Laid & { below?: () => JSX.Element }) {
  const now = computed(() => props.now), at = signal(untracked(now)), count = () => props.cards.length;
  /** The owner's finger is on it; they turned to another card since `now` changed; it changed under the finger. */
  let held = false, turned = false, late = false;
  effect(() => {
    const to = now(), stay = turned;
    turned = false;
    late = held;
    if (!stay && !held) at.set(to);
  });
  const rest = () => { held = false; setTimeout(() => { if (late && !turned && !held) at.set(untracked(now)); late = false; }, 0); };
  return (
    <Carousel testID="idea-deck" index={at()} onChange={({ index }) => { turned = index !== untracked(now); at.set(index); }} onDragStart={() => { held = true; }} onDragEnd={rest} accessibilityLabel={L("Cards", "卡片")} style={{ flex: 1, minHeight: 0 }}>
      <CarouselContent style={{ flex: 1, gap: GAP, paddingHorizontal: SIDE, paddingTop: 6, paddingBottom: 22 }}>
        <Each of={props.cards} key="index">{(c, i) => { const enter = props.enter(untracked(i)); return (
          <CarouselItem testID={`idea-card-${i()}`} accessibilityLabel={`${i() + 1} / ${count()}${titleOf(c()) && `: ${titleOf(c())}`}`} style={{ width: Math.max(0, props.width - 2 * SIDE), height: "100%" }}>
            <View style={{ flex: 1, borderRadius: corner.card, borderCurve: "continuous", ...raise(), ...enter }}>
              <Scroll style={{ flex: 1, borderRadius: corner.card, borderCurve: "continuous", overflow: "hidden" }} contentStyle={{ flexGrow: 1 }}><Inside card={c()} /></Scroll>
            </View>
          </CarouselItem>
        ); }}</Each>
      </CarouselContent>
      <View style={{ height: 28, marginTop: -8 }}>
        <If when={count() > 1}>
          <CarouselPagination testID="idea-dots" accessibilityLabel={L("Choose a card", "选一张卡片")} style={{ flexDirection: "row", justifyContent: "center", marginTop: -8 }}>
            <Each of={props.cards} key="index">{(c, i) => (
              <CarouselPaginationItem index={i()} accessibilityLabel={titleOf(c()) || String(i() + 1)} style={{ width: Math.min(24, (props.width - 2 * SIDE) / count()), height: 44, alignItems: "center", justifyContent: "center" }}>
                <View style={{ width: at() === i() ? 20 : 7, maxWidth: "85%", height: 7, borderRadius: 4, backgroundColor: at() === i() ? colors.text : alpha(colors.text, 0.2), transitionProperty: "background-color", transitionDuration: duration.settle }} />
              </CarouselPaginationItem>
            )}</Each>
          </CarouselPagination>
        </If>
      </View>
      {props.below?.()}
    </Carousel>
  );
}

function Board(props: Laid) {
  const now = computed(() => props.now), refs: ViewRef[] = [];
  let first = true;
  effect(() => {
    const to = now(), animated = !first && !untracked(reduceMotion);
    first = false;
    const t = setTimeout(() => refs[to]?.reveal({ vertical: "nearest", animated }), 40); // a new one is laid out by then
    cleanup(() => clearTimeout(t));
  });
  /** A few cards stay the size of cards. */
  const columns = () => Math.min(3, props.cards.reduce((n, c) => n + (COLUMNS[c.type] ?? 1), 0));
  return (
    <Scroll testID="idea-board" style={{ flex: 1 }} contentStyle={{ flexGrow: 1, justifyContent: "center" }}>
      <View role="list" accessibilityLabel={L("Cards", "卡片")} style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(330px, 1fr))", gridAutoFlow: "dense", gap: 18, width: "100%", maxWidth: columns() * 430 + 2 * SIDE, alignSelf: "center", padding: SIDE }}>
        <Each of={props.cards} key="index">{(c, i) => { const enter = props.enter(untracked(i)); return (
          <View testID={`idea-card-${i()}`} role="group" accessibilityLabel={titleOf(c()) || undefined} style={{ minWidth: 0, gridColumn: c().type === "arch" ? "1 / -1" : `span ${COLUMNS[c().type] ?? 1}`, ...enter }}>
            {/* what is brought into view: the card and the room around it */}
            <View ref={(r: ViewRef) => { refs[i()] = r; }} style={{ position: "absolute", top: -SIDE, bottom: -SIDE, left: 0, right: 0, pointerEvents: "none" }} />
            <IdeaCard card={c()} />
          </View>
        ); }}</Each>
      </View>
    </Scroll>
  );
}

export function IdeaCards(props: { cards: Block[]; /** The one to look at: shown when it changes, unless the owner is looking at another. */ now: number; /** What a phone shows below the card, inside the same height. */ below?: () => JSX.Element }): JSX.Element {
  const width = signal(0);
  // shortcut: a card is known by its place. At CARDS_MAX the oldest makes room, every other one moves up and none comes in; give cards an id if talks get there.
  let seen = untracked(() => props.cards.length);
  const enter = (i: number) => {
    if (i < seen) return undefined;
    seen = i + 1;
    return untracked(reduceMotion) ? undefined : createMotion({ enter: { keyframes: { opacity: [0, 1], translateY: [14, 0], scale: [0.97, 1] }, duration: 340, easing: "easeOut" } }).style;
  };
  return (
    <View testID="idea-cards" onLayout={({ bounds }) => width.set(bounds.size.width)} style={{ flex: 1, minHeight: 0, minWidth: 0 }}>
      <If when={width()}>
        <If when={width() >= BOARD} else={<Deck cards={props.cards} now={props.now} width={width()} enter={enter} below={props.below} />}>
          <Board cards={props.cards} now={props.now} width={width()} enter={enter} />
        </If>
      </If>
    </View>
  );
}
