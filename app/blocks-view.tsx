// What the agent drew under its words. Figures and links are data, never Markdown or answers.
import { type JSX, openUrl, signal, View } from "nsh";
import { Area, Grid, Line, Plot } from "nsh/base/plot";
import { amount, type Block, change, checkCounts, isProof, type Proof, readBlocks, siteOf } from "./blocks";
import type { HubEvent } from "./hub";
import { L } from "./i18n";
import { alpha, Big, Button, Card, colors, dense, focusRing, H, Icon, isWide, Meter, Para, Row, RowLine, Story, T, Tries, V } from "./ui";

type Of<T extends Block["type"]> = Extract<Block, { type: T }>;
const shown = (v: string | number, unit?: string) => typeof v === "number" ? amount(v, unit) : v;

function Table(props: { block: Of<"compare"> }) {
  const b = props.block;
  const cell = (text: string, head = false, before = false) => <T t={head ? "foot" : "row"} num align="right" w={head || before ? 400 : 600} c={head || before ? colors.muted : colors.text} style={{ flex: 1, minWidth: 0 }}>{text}</T>;
  return (
    <Para>
      <V testID="block-compare" gap={6}>
        <If when={b.title}><T t="head" header>{b.title}</T></If>
        <H gap={12}><View style={{ flex: 1.3 }} />{cell(b.from, true)}{cell(b.to, true)}</H>
        <Each of={b.rows}>
          {(r) => {
            const by = change(r().from, r().to, r().unit, L("points", "个百分点"));
            return (
              <H gap={12} style={{ paddingTop: 6, alignItems: "flex-start" }}>
                <RowLine />
                <T t="row" style={{ flex: 1.3, minWidth: 0 }}>{r().label}</T>
                {cell(shown(r().from, r().unit), false, true)}
                <V style={{ flex: 1 }}>
                  <T t="row" w={600} num align="right">{shown(r().to, r().unit)}</T>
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

function Trend(props: { block: Of<"trend"> }) {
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
          <T t="head" header style={{ flex: 1 }}>{b.title}</T>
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

function Checks(props: { block: Of<"checks"> }) {
  const b = props.block, n = checkCounts(b);
  return (
    <Para>
      <V testID="block-checks" gap={9}>
        <H gap={10} style={{ alignItems: "baseline" }}>
          <T t="head" header style={{ flex: 1 }}>{b.title || L("Checks", "检查")}</T>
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

/** Proof has the same order and look in a message and at the head of the task. */
export function ProofBlock(props: { block: Proof; detail?: boolean; card?: boolean }) {
  const b = props.block;
  switch (b.type) {
    case "compare": return <Compare block={b} detail={props.detail} />;
    case "bars": return <Bars block={b} />;
    case "stats": return <Stats block={b} detail={props.detail} />;
    case "trend": return <Trend block={b} />;
    case "checks": return <Checks block={b} />;
    case "timeline": return (
      <Para>
        <V testID="block-timeline" gap={10}>
          <If when={b.title || props.card}><T t="head" header>{b.title || L("What happened", "发生了什么")}</T></If>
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
