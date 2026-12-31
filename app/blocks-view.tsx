// What the agent drew under its words. Figures and links are data, never Markdown or answers.
import { Canvas, type CanvasRenderingContext2D, fontScale, type JSX, OffscreenCanvas, openUrl, Scroll, signal, token, View, type ViewStyle } from "nsh";
import { Area, Grid, Line, Plot } from "nsh/base/plot";
import { archPlan, type Curve, type Style, widest, wordRoom, wrap } from "./arch";
import { amount, type Block, change, checkCounts, isProof, type Picture, type Proof, readBlocks, siteOf } from "./blocks";
import type { HubEvent } from "./hub";
import { L } from "./i18n";
import { alpha, Big, Button, Card, colors, corner, dense, focusRing, H, Icon, type IconName, isDark, isWide, Meter, Para, raise, Row, RowLine, Story, T, Tries, ty, type TypeName, V, well } from "./ui";

type Of<T extends Block["type"]> = Extract<Block, { type: T }>;
const shown = (v: string | number, unit?: string) => typeof v === "number" ? amount(v, unit) : v;

function Table(props: { block: Of<"compare"> }) {
  const b = props.block, pick = b.pick ?? "to";
  const value = (r: Of<"compare">["rows"][number], side: "from" | "to") => <T t="row" num align="right" w={side === pick ? 600 : 400} c={side === pick ? colors.text : colors.muted}>{shown(r[side], r.unit)}</T>;
  const head = (side: "from" | "to") => (
    <V style={{ flex: 1, minWidth: 0, alignItems: "flex-end" }}>
      {side === b.pick
        ? <View style={{ maxWidth: "100%", paddingHorizontal: 9, paddingVertical: 2, borderRadius: 11, backgroundColor: colors.text }}><T t="foot" w={600} align="right" c={colors.surface} label={L(`${b[side]}, chosen`, `${b[side]}，选这个`)}>{b[side]}</T></View>
        : <T t="foot" align="right" c={colors.muted} style={{ maxWidth: "100%" }}>{b[side]}</T>}
    </V>
  );
  return (
    <Para>
      <V testID="block-compare" gap={6}>
        <If when={b.title}><T t="head" header>{b.title}</T></If>
        <H gap={12}><View style={{ flex: 1.3 }} />{head("from")}{head("to")}</H>
        <Each of={b.rows}>
          {(r) => {
            const by = change(r().from, r().to, r().unit, L("points", "个百分点"));
            return (
              <H gap={12} style={{ paddingTop: 6, alignItems: "flex-start" }}>
                <RowLine />
                <T t="row" style={{ flex: 1.3, minWidth: 0 }}>{r().label}</T>
                <V style={{ flex: 1, minWidth: 0 }}>{value(r(), "from")}</V>
                <V style={{ flex: 1, minWidth: 0 }}>
                  {value(r(), "to")}
                  <If when={by !== null}><T t="foot" c={colors.muted} num align="right">{by || L("no change", "没有变化")}</T></If>
                </V>
              </H>
            );
          }}
        </Each>
      </V>
    </Para>
  );
}

/** Only a count out of a total can be drawn as tries. Other comparisons keep their units and differences. */
function Compare(props: { block: Of<"compare">; detail?: boolean }) {
  const b = props.block, r = b.rows[0];
  const ratio = (x: string | number) => {
    const m = String(x).match(/^(\d{1,3})\s*\/\s*([1-9]\d{0,2})$/);
    return m && +m[1] <= +m[2] ? { ok: +m[1], of: +m[2] } : null;
  };
  const a = ratio(r.from), z = ratio(r.to);
  if (!props.detail || b.rows.length !== 1 || r.unit || !a || !z) return <Table block={b} />;
  const one = (label: string, n: { ok: number; of: number }, before = false) => {
    return (
      <View style={{ flexDirection: isWide() ? "row" : "column", flex: isWide() ? undefined : 1, alignItems: isWide() ? "center" : "stretch", gap: 12, minWidth: 0 }}>
        <View style={{ width: isWide() ? 116 : undefined }}>
          <Big label={label} n={String(n.ok)} unit={`/ ${n.of}`} c={before && isWide() ? colors.muted : colors.text} />
        </View>
        <H style={{ flex: isWide() ? 1 : undefined }}><Tries label={label} ok={n.ok} of={n.of} quiet={before} grid={!isWide() && n.of <= 100} /></H>
      </View>
    );
  };
  return (
    <V testID="block-compare" gap={8} style={{ padding: 16 }}>
      <T t="subh" w={600}>{[b.title, r.label].filter(Boolean).join(" · ")}</T>
      <View style={{ flexDirection: isWide() ? "column" : "row", gap: isWide() ? 16 : 20 }}>{one(b.from, a, true)}{one(b.to, z)}</View>
    </V>
  );
}

function Bars(props: { block: Of<"bars"> }) {
  const b = props.block, most = Math.max(...b.items.map((x) => x.value));
  return (
    <Para>
      <V testID="block-bars" gap={8}>
        <If when={b.title}><T t="head" header>{b.title}</T></If>
        <Each of={b.items}>{(x) => (
          <V gap={4}>
            <H gap={12} style={{ alignItems: "baseline" }}>
              <T t="row" style={{ flex: 1, minWidth: 0 }}>{x().label}</T>
              <T t="row" num w={600} align="right" style={{ maxWidth: "60%" }}>{amount(x().value, b.unit)}</T>
            </H>
            <View style={{ height: 8, width: `${(x().value / most) * 100}%`, minWidth: x().value > 0 ? 2 : 0, borderTopRightRadius: 4, borderBottomRightRadius: 4, backgroundColor: alpha(colors.text, 0.45) }} />
          </V>
        )}</Each>
      </V>
    </Para>
  );
}

function Stats(props: { block: Of<"stats">; detail?: boolean }) {
  const b = props.block;
  const columns = () => Math.min(b.items.length, props.detail && isWide() ? 4 : 2);
  const before = (x: typeof b.items[number]) => {
    if (x.before === undefined) return "";
    const by = change(x.before, x.value, x.unit, L("points", "个百分点"));
    return [`${b.from || L("Before", "之前")} ${amount(x.before)}`, by].filter(Boolean).join(L(", ", "，"));
  };
  return (
    <Para>
      <V testID="block-stats" gap={10}>
        <If when={b.title}><T t="head" header>{b.title}</T></If>
        <H style={{ flexWrap: "wrap", alignItems: "flex-start", rowGap: 14, marginHorizontal: -6 }}>
          <Each of={b.items}>{(item) => {
            const x = item(), unit = x.max ? `/ ${amount(x.max, x.unit)}` : x.unit;
            return (
              <V gap={5} style={{ width: `${100 / columns()}%`, paddingHorizontal: 6 }}>
                <Big label={x.label} n={shown(x.value)} unit={unit} wrap />
                <If when={x.before !== undefined}><T t="foot" c={colors.muted} num>{before(x)}</T></If>
                <If when={x.max}>{(max) => <Meter label={x.label} pct={Number(x.value) / max() * 100} />}</If>
              </V>
            );
          }}</Each>
        </H>
      </V>
    </Para>
  );
}

function Trend(props: { block: Of<"trend">; bare?: boolean }) {
  const b = props.block, points = b.points, first = points[0], last = points[points.length - 1];
  const low = points.reduce((a, p) => p.value < a.value ? p : a), high = points.reduce((a, p) => p.value > a.value ? p : a);
  const bottom = Math.min(0, low.value, b.limit ?? low.value), top = Math.max(high.value, b.limit ?? high.value);
  const describe = (p: typeof first) => `${p.label} ${amount(p.value, b.unit)}`;
  const alternative = () => [b.title, `${L("First", "最初")} ${describe(first)}`, `${L("Last", "最后")} ${describe(last)}`,
    `${L("Lowest", "最低")} ${describe(low)}`, `${L("Highest", "最高")} ${describe(high)}`].join(L(", ", "，"));
  // Plot takes only horizontal drags and reports the same index for a finger, pointer, arrow keys and screen reader.
  const hover = signal<number | null>(null);
  const point = () => points[hover() ?? points.length - 1];
  return (
    <Para>
      <V testID="block-trend" gap={6}>
        <H gap={12} style={{ alignItems: "baseline" }}>
          <If when={!props.bare}><T t="head" header style={{ flex: 1 }}>{b.title}</T></If>
          <T testID="trend-label" t="subh" c={colors.muted} num align="right" style={{ maxWidth: "45%" }}>{point().label}</T>
        </H>
        <H gap={10} style={{ flexWrap: "wrap", alignItems: "baseline" }}>
          <T testID="trend-value" t="large" num style={{ maxWidth: "100%" }}>{amount(point().value, b.unit)}</T>
          <T t="subh" c={colors.muted} num>{change(first.value, point().value, b.unit, L("points", "个百分点")) || L("no change", "没有变化")}</T>
        </H>
        <Plot testID="trend-plot" data={points} y="value" yScale={{ type: "linear", domain: [bottom, top + (top - bottom || 1) * 0.06] }}
          accessibilityLabel={alternative()} accessibilityValue={{ text: describe(point()) }} focusVisibleStyle={focusRing()}
          onHoverChange={({ index }) => hover.set(index)} style={{ height: 124 }}
          crossLineStyle={{ width: 1, height: "100%", backgroundColor: colors.muted }}>
          <Area curve="linear" style={{ fill: alpha(colors.text, 0.08) }} />
          <Grid y={[bottom]} style={{ stroke: colors.line }} />
          <If when={b.limit !== undefined}><Grid y={[b.limit!]} style={{ stroke: colors.muted, strokeDasharray: "4 3" }} /></If>
          <Line curve="linear" style={{ stroke: colors.text, strokeWidth: 2 }} />
        </Plot>
        <H gap={12} style={{ alignItems: "flex-start" }}>
          <T t="foot" c={colors.muted} num style={{ flex: 1 }}>{first.label}</T>
          <T t="foot" c={colors.muted} num align="right" style={{ flex: 1 }}>{last.label}</T>
        </H>
        <If when={b.limit !== undefined}><T t="foot" c={colors.muted} num>{`${b.limit_label || L("Limit", "参考值")} ${amount(b.limit!, b.unit)}`}</T></If>
      </V>
    </Para>
  );
}

function Checks(props: { block: Of<"checks">; bare?: boolean }) {
  const b = props.block, n = checkCounts(b);
  return (
    <Para>
      <V testID="block-checks" gap={9}>
        <H gap={10} style={{ alignItems: "baseline" }}>
          <If when={!props.bare}><T t="head" header style={{ flex: 1 }}>{b.title || L("Checks", "检查")}</T></If>
          <T t="subh" num c={colors.muted}>{`${n.passed} / ${b.items.length} ${L("passed", "通过")}`}</T>
        </H>
        <Each of={b.items}>{(item) => {
          const x = item(), failed = x.state === "failed", passed = x.state === "passed";
          return (
            <H gap={9} style={{ alignItems: "flex-start", paddingTop: 9 }}>
              <RowLine />
              <Icon name={failed ? "warning" : passed ? "check" : "minus"} size={dense() ? 17 : 20} tint={failed ? colors.warn : passed ? colors.muted : colors.faint} />
              <V gap={3} style={{ flex: 1 }}>
                <T t="row">{x.label}</T>
                <If when={x.note}><T t="subh" c={colors.muted}>{x.note}</T></If>
              </V>
              <T t="subh" c={colors.muted}>{failed ? L("Failed", "没过") : passed ? L("Passed", "通过") : L("Skipped", "没测")}</T>
            </H>
          );
        }}</Each>
      </V>
    </Para>
  );
}

// ---------------------------------------------------------------- drawings: how something is built, how it runs, what somebody thinks of

const ICON = { computer: "laptop", doc: "document", web: "globe" } as const;
const iconOf = (p: Picture): IconName => ICON[p as keyof typeof ICON] ?? (p as Exclude<Picture, keyof typeof ICON>);
/** The system's larger text makes a drawing's words this much larger at most: beyond that a part is no wider than a word. */
const GROW = 1.3;
let pen: ReturnType<OffscreenCanvas["getContext"]> | undefined;
/** How `T` will set a text in this style, for what has to know its room before it is drawn. */
function measured(name: TypeName, weight?: number): Style {
  const { fontSize, lineHeight, fontWeight } = ty(name, weight), k = Math.min(GROW, fontScale()), font = `${fontWeight} ${Number(fontSize) * k}px "${token("font-sans")}"`;
  // a little more than measured: a browser may still be loading the font
  return { line: Number(lineHeight) * k, width: (text) => { pen ??= new OffscreenCanvas(1, 1).getContext("2d"); pen.font = font; return pen.measureText(text).width * 1.02; } };
}
const join = (...words: (string | undefined)[]) => words.filter(Boolean).join(L(": ", "："));
const list = (words: string[]) => words.join(L(", ", "、"));
const sentences = (words: (string | undefined)[]) => words.filter(Boolean).join(L(". ", "。"));

/** A picture: one element to a screen reader, whose `label` says all that is in it, drawn for the width it gets. That is known before the first frame. */
function Drawn(props: { testID: string; title?: string; label: string; children: (width: number) => JSX.Element }) {
  const width = signal(0);
  return (
    <Para>
      <V testID={props.testID} gap={12}>
        <If when={props.title}><T t="head" header>{props.title}</T></If>
        <View accessible role="image" accessibilityLabel={props.label} onLayout={({ bounds }) => width.set(Math.floor(bounds.size.width))} style={{ width: "100%" }}>
          <If when={width()}>{props.children(width())}</If>
        </View>
      </V>
    </Para>
  );
}

/** So much of the text's colour in the card's, without see-through: where lines meet they do not get darker. */
const mix = (share: number) => `color-mix(in srgb, ${colors.text} ${share}%, ${colors.surface})`;
/** Adds a line to the path, with a head at its end and, if it goes both ways, at its start. */
function trace(cx: CanvasRenderingContext2D, curves: readonly Curve[], both = false, head = true) {
  const tip = (at: Curve[0], from: Curve[0]) => {
    const long = Math.hypot(at[0] - from[0], at[1] - from[1]) || 1, x = (at[0] - from[0]) / long, y = (at[1] - from[1]) / long, ex = at[0] - x * 2, ey = at[1] - y * 2;
    cx.moveTo(ex - x * 7 - y * 4.5, ey - y * 7 + x * 4.5);
    cx.lineTo(ex, ey);
    cx.lineTo(ex - x * 7 + y * 4.5, ey - y * 7 - x * 4.5);
  };
  const [first] = curves, last = curves[curves.length - 1];
  cx.moveTo(...first[0]);
  for (const [, p, q, r] of curves) cx.bezierCurveTo(...p, ...q, ...r);
  if (head) tip(last[3], last[2]);
  if (both) tip(first[0], first[1]);
}
const straight = (cx: CanvasRenderingContext2D, from: Curve[0], to: Curve[0]) => trace(cx, [[from, to, from, to]]);
/** Where lines are drawn: `draw` adds them to the path (`trace`), `after` works on what they left. */
const Strokes = (props: { style: ViewStyle; draw: (cx: CanvasRenderingContext2D, size: { width: number; height: number }) => void; after?: (cx: CanvasRenderingContext2D) => void }) => (
  <Canvas style={{ pointerEvents: "none", ...props.style }} draw={(cx, size) => {
    cx.strokeStyle = mix(34); cx.lineWidth = 2; cx.lineCap = "round"; cx.lineJoin = "round";
    cx.beginPath();
    props.draw(cx, size);
    cx.stroke();
    props.after?.(cx);
  }} />
);

/** Only looked at: nothing in it can be pressed. app/arch.ts says where everything goes. */
function Arch(props: { block: Of<"arch"> }) {
  const b = props.block;
  const label = () => sentences([...b.places.map((p) => join(p.label, list(b.parts.filter((n) => n.place === p.label).map((n) => (n.note ? L(`${n.label} (${n.note})`, `${n.label}（${n.note}）`) : n.label))))),
    ...b.links.map((l) => join(L(`${l.from} to ${l.to}`, `${l.from} 到 ${l.to}`), l.label))]);
  return <Drawn testID="block-arch" title={b.title} label={label()}>{(width) => {
    const m = archPlan(b, width, { place: measured("head"), label: measured("head"), note: measured("foot"), word: measured("foot", 500) });
    const words = (lines: string[], t: TypeName, c: string, w?: number) => <T t={t} c={c} w={w} align="center" grow={GROW} fit lines={lines.length}>{lines.join("\n")}</T>;
    return (
      <View style={{ width: m.width, height: m.height }}>
        {m.places.map((p) => <View style={{ position: "absolute", left: 0, right: 0, top: p.y, height: p.h, borderRadius: corner.card, borderCurve: "continuous", backgroundColor: well().backgroundColor }} />)}
        {/* the lines stop at the words on them, whatever the picture lies on */}
        <Strokes style={{ position: "absolute", left: 0, top: 0, width: m.width, height: m.height }} draw={(cx) => { for (const l of m.lines) trace(cx, l.curves, l.both); }}
          after={(cx) => { for (const r of m.wide ? m.words : [...m.words, ...m.places.map((p) => p.head)]) cx.clearRect(r.x, r.y, r.w, r.h); }} />
        {m.places.map((p) => (
          <View style={{ position: "absolute", left: p.head.x, top: p.head.y, width: p.head.w, height: p.head.h, alignItems: "center", ...(m.wide ? { justifyContent: "center", gap: 6 } : { flexDirection: "row", gap: 8, paddingTop: 10, paddingLeft: 14 }) }}>
            <If when={p.icon}><Icon name={iconOf(p.icon!)} size={m.wide ? 28 : 22} tint={colors.text} /></If>
            {words(p.name, "head", colors.text)}
          </View>
        ))}
        {m.words.map((o) => <View style={{ position: "absolute", left: o.x, top: o.y, width: o.w, height: o.h }}>{words(o.text, "foot", colors.muted, 500)}</View>)}
        {m.parts.map((n) => (
          <View testID="arch-part" style={{ position: "absolute", left: n.x, top: n.y, width: n.w, height: n.h, justifyContent: "center", gap: 2, paddingHorizontal: 4, borderRadius: dense() ? 12 : 18, borderCurve: "continuous", ...raise(), ...(isDark() ? { backgroundColor: mix(12) } : {}) }}>
            {words(n.label, "head", colors.text)}
            <If when={n.note.length}>{words(n.note, "foot", colors.muted)}</If>
          </View>
        ))}
      </View>
    );
  }}</Drawn>;
}

/** A quantity: "70%", "~30", "$18", "15 min". Words with a number in them are words. */
const FIGURE = /^([-+−±~≈<>]?\s?[$€£¥￥]?\s?\d[\d.,]*)\s*([^\d\s]\D*)?$/;
/** A figure belongs to its step, a word is what the step hands on. The last one hands nothing on: its word stands under it. */
const isFigure = (v?: string) => !!v && FIGURE.test(v);
/** Steps side by side where they have room, else one under the other. The last one, where it leads, is dark. */
function Flow(props: { block: Of<"flow"> }) {
  const b = props.block, count = b.items.length, TILE = 56, last = (i: number) => i === count - 1;
  const label = () => sentences(b.items.map((x, i) => `${i + 1} ${join(x.label, x.value)}`));
  const tile = (x: typeof b.items[number], i: number) => (
    <View style={{ width: TILE, height: TILE, borderRadius: 18, borderCurve: "continuous", alignItems: "center", justifyContent: "center", backgroundColor: last(i) ? colors.text : well().backgroundColor }}>
      <If when={x.icon} else={<T t="title3" num c={last(i) ? colors.surface : colors.text} grow={GROW}>{String(i + 1)}</T>}><Icon name={iconOf(x.icon!)} size={26} tint={last(i) ? colors.surface : colors.text} /></If>
    </View>
  );
  const words = (x: typeof b.items[number], i: number, align?: "center") => {
    const [, n, unit = ""] = x.value?.match(FIGURE) ?? [], apart = !!unit && !/^[%‰°]/.test(unit);
    return (
      <>
        <T t="head" align={align} grow={GROW}>{x.label}</T>
        <If when={isFigure(x.value)}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "baseline", justifyContent: align, columnGap: 3 }}>
            <T t="title2" num grow={GROW}>{apart ? n : x.value!}</T>
            <If when={apart}><T t="subh" w={600} grow={GROW}>{unit}</T></If>
          </View>
        </If>
        <If when={last(i) && x.value && !isFigure(x.value)}><T testID="flow-end" t="subh" c={colors.muted} align={align} grow={GROW}>{x.value!}</T></If>
      </>
    );
  };
  return <Drawn testID="block-flow" title={b.title} label={label()}>{(width) => {
    const step = Math.min(190, width / count), between = step - TILE - 16, head = measured("head"), subh = measured("subh"), figure = measured("title2");
    const fits = width >= 560 && b.items.every((x, i) => wordRoom(x.label, head) <= step - 12 && (isFigure(x.value) ? wordRoom(x.value!, figure) <= step - 12 : last(i) ? wordRoom(x.value ?? "", subh) <= step - 12 : subh.width(x.value ?? "") <= between));
    if (fits) return (
      <View testID="flow-across" style={{ flexDirection: "row", width: step * count, alignSelf: "center" }}>
        {b.items.map((x, i) => (
          <V gap={8} style={{ width: step, alignItems: "center", paddingHorizontal: 4 }}>
            {tile(x, i)}
            <V style={{ alignItems: "center", maxWidth: "100%" }}>{words(x, i, "center")}</V>
            <If when={!last(i)}>
              <View style={{ position: "absolute", left: (step + TILE) / 2 + 8, top: 0, width: between, height: TILE }}>
                <Strokes style={{ position: "absolute", left: 0, top: 0, width: between, height: TILE }} draw={(cx) => straight(cx, [1, TILE / 2], [between, TILE / 2])} />
                <If when={x.value && !isFigure(x.value)}><T t="subh" c={colors.muted} align="center" lines={1} grow={GROW}>{x.value!}</T></If>
              </View>
            </If>
          </V>
        ))}
      </View>
    );
    return (
      <View testID="flow-down">
        {b.items.map((x, i) => (
          <H gap={14} style={{ alignItems: "stretch" }}>
            <View style={{ width: TILE }}>
              {tile(x, i)}
              <If when={!last(i)}><Strokes style={{ flex: 1, minHeight: 36 }} draw={(cx, { height }) => straight(cx, [TILE / 2, 7], [TILE / 2, height - 5])} /></If>
            </View>
            <V style={{ flex: 1 }}>
              <V style={{ minHeight: TILE, justifyContent: "center" }}>{words(x, i)}</V>
              <If when={!last(i) && x.value && !isFigure(x.value)}><V style={{ minHeight: 36, justifyContent: "center" }}><T t="subh" c={colors.muted} grow={GROW}>{x.value!}</T></V></If>
            </V>
          </H>
        ))}
      </View>
    );
  }}</Drawn>;
}

/** A small map: each topic, and what belongs to it at the end of a line of its own. */
function Ideas(props: { block: Of<"ideas"> }) {
  const b = props.block, small = b.items.reduce((n, x) => n + Math.max(1, x.points.length), 0) > 8, ARM = 34;
  return <Drawn testID="block-ideas" title={b.title} label={sentences(b.items.map((x) => join(x.label, list(x.points))))}>{(width) => {
    const topic: TypeName = small ? "subh" : "head", point: TypeName = small ? "subh" : "row", padX = small ? 10 : 13, padY = small ? 6 : 9;
    return (
      <V gap={small ? 12 : 20}>
        {b.items.map((x) => {
          const [bold, plain] = [measured(topic, 600), measured(point)];
          const name = wrap(x.label, Math.min(220, width * (x.points.length ? 0.42 : 1)) - 2 * padX, bold), w = Math.ceil(widest(name, bold)) + 2 * padX + 2;
          const lines = x.points.map((p) => wrap(p, width - w - ARM - 6, plain)), heights = lines.map((l) => l.length * plain.line + (small ? 6 : 12));
          const all = heights.reduce((n, h) => n + h, 0), high = Math.max(all, name.length * bold.line + 2 * padY), mid = high / 2;
          return (
            <View testID="idea-topic" style={{ height: high, flexDirection: "row", alignItems: "center" }}>
              <View style={{ width: w, paddingVertical: padY, borderRadius: small ? 13 : 16, borderCurve: "continuous", backgroundColor: colors.text }}>
                <T t={topic} w={600} c={colors.surface} align="center" grow={GROW} fit lines={name.length}>{name.join("\n")}</T>
              </View>
              <Strokes style={{ width: ARM, height: high }} draw={(cx) => {
                  let y = (high - all) / 2;
                  for (const h of heights) { const to = y + h / 2; trace(cx, [[[4, mid], [18, mid], [14, to], [ARM - 6, to]]], false, false); y += h; }
              }} />
              <V style={{ flex: 1 }}>{lines.map((l, i) => <V style={{ height: heights[i], justifyContent: "center" }}><T t={point} grow={GROW} fit lines={l.length}>{l.join("\n")}</T></V>)}</V>
            </View>
          );
        })}
      </V>
    );
  }}</Drawn>;
}

/** Lines of a file with their numbers. Long ones are not broken: they move sideways inside the card, the numbers stay. */
function Source(props: { block: Of<"code"> }) {
  const b = props.block, type = () => ({ fontSize: dense() ? 12.5 : 13, lineHeight: 20, fontFeatureSettings: '"liga" 0, "calt" 0' /* a => stays two signs */ });
  return (
    <Para>
      <View testID="block-code" role="group" accessibilityLabel={sentences([b.title, L(`${b.file}, from line ${b.at}`, `${b.file}，从第 ${b.at} 行起`)])} style={{ gap: 8, minWidth: 0 }}>
        <If when={b.title}><T t="head" header>{b.title}</T></If>
        <T t="foot" c={colors.muted} select>{b.file}</T>
        <View style={{ flexDirection: "row", paddingVertical: 10, paddingLeft: 12, gap: 12, borderRadius: dense() ? 10 : 16, borderCurve: "continuous", overflow: "hidden", backgroundColor: colors.codeFill }}>
          <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"><T testID="code-numbers" mono align="right" c={colors.faint} style={type()}>{b.lines.map((_, i) => b.at + i).join("\n")}</T></View>
          <Scroll testID="code-lines" horizontal style={{ flex: 1 }}><T mono select style={{ ...type(), paddingRight: 14 }}>{b.lines.join("\n")}</T></Scroll>
        </View>
      </View>
    </Para>
  );
}

/** Proof has the same order and look in a message and at the head of the task. `bare`: without its title, where that is written already. */
export function ProofBlock(props: { block: Proof; detail?: boolean; card?: boolean; bare?: boolean }) {
  const b: Proof = props.bare && props.block.type !== "trend" ? { ...props.block, title: undefined } : props.block;
  switch (b.type) {
    case "compare": return <Compare block={b} detail={props.detail} />;
    case "bars": return <Bars block={b} />;
    case "stats": return <Stats block={b} detail={props.detail} />;
    case "trend": return <Trend block={b} bare={props.bare} />;
    case "checks": return <Checks block={b} bare={props.bare} />;
    case "arch": return <Arch block={b} />;
    case "flow": return <Flow block={b} />;
    case "ideas": return <Ideas block={b} />;
    case "code": return <Source block={b} />;
    case "timeline": return (
      <Para>
        <V testID="block-timeline" gap={10}>
          <If when={!props.bare && (b.title || props.card)}><T t="head" header>{b.title || L("What happened", "发生了什么")}</T></If>
          <Story items={b.items} />
        </V>
      </Para>
    );
  }
}

type Links = { onTask: (id: string) => void; onCard?: (id: string) => void };
function Sources(props: Links & { block: Of<"sources">; detail?: boolean }) {
  return (
    <View testID="block-sources">
      <If when={props.block.title}><Para><T t="head" header>{props.block.title}</T></Para></If>
      <Each of={props.block.items}>{(item) => {
        const x = item(), url = x.url, ref = x.ref;
        const go = url ? () => void openUrl(url).catch(() => {}) : ref?.startsWith("T-") ? () => props.onTask(ref) : ref && props.onCard ? () => props.onCard!(ref) : undefined;
        // Where it leads comes from the address, never the label.
        const repo = url?.match(/^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/\d+\/?$/i)?.[1];
        const target = props.detail && repo ? repo : url ? siteOf(url) : ref;
        return <Row icon={repo ? "merge" : url ? "link" : ref?.startsWith("T-") ? "today" : "knowledge"} title={x.title} lines={0} sub={x.note} subLines={0}
          label={[x.title, x.note, target].filter(Boolean).join(" · ")} end={<T t="subh" c={colors.muted} style={{ maxWidth: "44%" }}>{target}</T>} go={!!go} onPress={go} />;
      }}</Each>
    </View>
  );
}

/** What a pressed suggestion says in its button's place. */
export const HandedOver = () => <H gap={5} style={{ minHeight: dense() ? 28 : 36 }}><Icon name="check" size={15} weight={2.4} tint={colors.muted} /><T t="subh" c={colors.muted}>{L("Handed over", "已交代")}</T></H>;
/** Work that could follow, as Noob would be told to do it: one press hands it over. */
export const Next = (props: { line: string; handed: boolean; disabled?: boolean; onPress: () => void }) => (
  <If when={props.handed} else={<Button testID="next-do" size="sm" disabled={props.disabled} label={L("Do it", "去做")} accessibilityLabel={L(`Do it: ${props.line}`, `去做：${props.line}`)} onPress={props.onPress} />}><HandedOver /></If>
);

/** A suggestion hands itself over (`onDo`); where the fleet does not know that, it fills the message box (`onSay`). The card page can add its own rows to the evidence. */
export function Blocks(props: Links & { event: HubEvent; ask: boolean; detail?: boolean; proofShown?: boolean; onDo?: (text: string) => void; handed?: (text: string) => boolean; onSay?: (text: string) => void; rows?: () => JSX.Element }) {
  const { blocks, dropped } = readBlocks(props.event.blocks, props.ask);
  const proof = blocks.filter(isProof), links = blocks.filter((b) => b.type === "sources"), next = blocks.filter((b) => b.type === "next");
  const show = () => proof.length && !props.proofShown;
  const figures = () => <If when={show()}><Each of={proof}>{(b) => <ProofBlock block={b()} detail={props.detail} card={props.detail && props.ask} />}</Each></If>;
  const sources = () => <><Each of={links}>{(b) => <Sources block={b()} onTask={props.onTask} onCard={props.onCard} detail={props.detail} />}</Each>{props.rows?.()}</>;
  return <If when={show() || links.length || props.rows || dropped || next.length && (props.onDo || props.onSay)}>
    <V testID={`blocks-${props.event.id}`} gap={8} style={{ maxWidth: props.detail ? undefined : 560 }}>
      <If when={props.detail && isWide()} else={<If when={show() || links.length || props.rows}><Card>{figures()}{sources()}</Card></If>}>
        <V gap={20}>
          <If when={show()}><Card>{figures()}</Card></If>
          <If when={links.length || props.rows}><Card>{sources()}</Card></If>
        </V>
      </If>
      <If when={dropped}><T testID="blocks-dropped" t="foot" c={colors.muted}>{L("Part of this message can’t be shown", "有一部分没能显示")}</T></If>
      <If when={props.onDo}>
        <Each of={next}>{(b) => (
          <V testID="block-next" gap={2}>
            <T t="foot" w={600} c={colors.muted}>{L("Could follow", "接着做")}</T>
            <Each of={b().items}>{(text) => (
              <H gap={12} style={{ minHeight: dense() ? 36 : 48, paddingVertical: 4 }}><RowLine /><T t="subh" style={{ flex: 1 }}>{text()}</T><Next line={text()} handed={!!props.handed?.(text())} onPress={() => props.onDo?.(text())} /></H>
            )}</Each>
          </V>
        )}</Each>
      </If>
      <If when={props.onSay}>
        <Each of={next}>{(b) => (
          <V testID="block-next" gap={6}>
            <T t="foot" c={colors.muted}>{L("Tap to add to your draft", "点一下填入输入框，由你发送")}</T>
            <H gap={8} style={{ flexWrap: "wrap" }}><Each of={b().items}>{(text) => <Button size={dense() ? "sm" : "md"} testID="next-say" label={text()} onPress={() => props.onSay?.(text())} />}</Each></H>
          </V>
        )}</Each>
      </If>
    </V>
  </If>;
}
