// What the agent drew under its words. Figures and links are data, never Markdown or answers.
import { type JSX, openUrl, View } from "nsh";
import { amount, type Block, change, readBlocks, siteOf } from "./blocks";
import type { HubEvent } from "./hub";
import { L } from "./i18n";
import { alpha, Big, Button, Card, colors, dense, H, Icon, isWide, Para, Row, RowLine, T, Tries, V } from "./ui";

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
export function Blocks(props: Links & { event: HubEvent; ask: boolean; detail?: boolean; onDo?: (text: string) => void; handed?: (text: string) => boolean; onSay?: (text: string) => void; rows?: () => JSX.Element }) {
  const { blocks, dropped } = readBlocks(props.event.blocks, props.ask);
  const proof = blocks.filter((b) => b.type === "bars" || b.type === "compare"), links = blocks.filter((b) => b.type === "sources");
  const figures = () => <Each of={proof}>{(b) => b().type === "compare" ? <Compare block={b() as Of<"compare">} detail={props.detail} /> : <Bars block={b() as Of<"bars">} />}</Each>;
  const sources = () => <><Each of={links}>{(b) => <Sources block={b()} onTask={props.onTask} onCard={props.onCard} detail={props.detail} />}</Each>{props.rows?.()}</>;
  return (
    <V testID={`blocks-${props.event.id}`} gap={8} style={{ maxWidth: props.detail ? undefined : 560 }}>
      <If when={props.detail && isWide()} else={<If when={proof.length || links.length || props.rows}><Card>{figures()}{sources()}</Card></If>}>
        <V gap={20}>
          <If when={proof.length}><Card>{figures()}</Card></If>
          <If when={links.length || props.rows}><Card>{sources()}</Card></If>
        </V>
      </If>
      <If when={proof.length || links.length}><T testID="blocks-claim" t="foot" c={colors.muted}>{L("The agent supplied these details. They haven’t been verified.", "这些内容由 Noob 填写，未经核对。")}</T></If>
      <If when={dropped}><T testID="blocks-dropped" t="foot" c={colors.muted}>{L("Part of this message can’t be shown", "有一部分没能显示")}</T></If>
      <If when={props.onDo}>
        <Each of={blocks.filter((b) => b.type === "next")}>{(b) => (
          <V testID="block-next" gap={2}>
            <T t="foot" w={600} c={colors.muted}>{L("Could follow", "接着做")}</T>
            <Each of={b().items}>{(text) => (
              <H gap={12} style={{ minHeight: dense() ? 36 : 48, paddingVertical: 4 }}><RowLine /><T t="subh" style={{ flex: 1 }}>{text()}</T><Next line={text()} handed={!!props.handed?.(text())} onPress={() => props.onDo?.(text())} /></H>
            )}</Each>
          </V>
        )}</Each>
      </If>
      <If when={props.onSay}>
        <Each of={blocks.filter((b) => b.type === "next")}>{(b) => (
          <V testID="block-next" gap={6}>
            <T t="foot" c={colors.muted}>{L("Tap to add to your draft", "点一下填入输入框，由你发送")}</T>
            <H gap={8} style={{ flexWrap: "wrap" }}><Each of={b().items}>{(text) => <Button size={dense() ? "sm" : "md"} testID="next-say" label={text()} onPress={() => props.onSay?.(text())} />}</Each></H>
          </V>
        )}</Each>
      </If>
    </V>
  );
}
