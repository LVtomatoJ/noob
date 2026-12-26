// How the app draws the blocks an agent put under its words (blocks.ts). They are the agent's own claims, so they take plain
// colours, say where they come from, and never look like something the system measured. Text only: nothing here reads Markdown.
import { openUrl, Text, View } from "nsh";
import type { JSX } from "nsh";
import { amount, type Block, change, readBlocks, siteOf } from "./blocks";
import type { HubEvent } from "./hub";
import { L } from "./i18n";
import { linkColor, MONO } from "./parts";
import { alpha, Button, colors, hovered, radius } from "./ui";

type Of<T extends Block["type"]> = Extract<Block, { type: T }>;

function Panel(props: { testID: string; title?: string; children: JSX.Element }) {
  return (
    <View testID={props.testID} style={{ maxWidth: 560, paddingHorizontal: 14, paddingVertical: 12, gap: 8, borderRadius: radius.inset, borderCurve: "continuous", backgroundColor: colors.inset }}>
      <If when={props.title}><Text role="header" style={{ fontSize: 13.5, lineHeight: 19, fontWeight: "600", color: colors.text }}>{props.title}</Text></If>
      {props.children}
    </View>
  );
}

function CompareBlock(props: { block: Of<"compare"> }) {
  const b = props.block;
  const head = (text: string) => <Text style={{ flex: 1, minWidth: 0, textAlign: "right", fontSize: 12, lineHeight: 17, color: colors.faint }}>{text}</Text>;
  const shown = (v: string | number, unit?: string) => (typeof v === "number" ? amount(v, unit) : v);
  return (
    <Panel testID="block-compare" title={b.title}>
      <View>
        <View style={{ flexDirection: "row", gap: 12, paddingBottom: 4 }}><View style={{ flex: 1.3 }} />{head(b.from)}{head(b.to)}</View>
        {b.rows.map((r) => {
          const by = change(r.from, r.to, r.unit);
          return (
            <View style={{ flexDirection: "row", gap: 12, paddingVertical: 7, borderTopWidth: 0.5, borderTopColor: alpha(colors.text, 0.1) }}>
              <Text style={{ flex: 1.3, minWidth: 0, fontSize: 14, lineHeight: 20, color: colors.text }}>{r.label}</Text>
              <Text style={{ flex: 1, minWidth: 0, textAlign: "right", fontSize: 14, lineHeight: 20, color: colors.muted, fontVariant: ["tabular-nums"] }}>{shown(r.from, r.unit)}</Text>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={{ textAlign: "right", fontSize: 14, lineHeight: 20, fontWeight: "600", color: colors.text, fontVariant: ["tabular-nums"] }}>{shown(r.to, r.unit)}</Text>
                <If when={by !== null}><Text style={{ textAlign: "right", fontSize: 12, lineHeight: 16, color: colors.muted, fontVariant: ["tabular-nums"] }}>{by || L("no change", "没有变化")}</Text></If>
              </View>
            </View>
          );
        })}
      </View>
    </Panel>
  );
}

function BarsBlock(props: { block: Of<"bars"> }) {
  const b = props.block, most = Math.max(...b.items.map((x) => x.value));
  return (
    <Panel testID="block-bars" title={b.title}>
      {b.items.map((x) => (
        <View style={{ gap: 4 }}>
          <View style={{ flexDirection: "row", alignItems: "baseline", gap: 12 }}>
            <Text style={{ flex: 1, minWidth: 0, fontSize: 14, lineHeight: 20, color: colors.text }}>{x.label}</Text>
            <Text style={{ flexShrink: 0, fontSize: 14, lineHeight: 20, fontWeight: "600", color: colors.text, fontVariant: ["tabular-nums"] }}>{amount(x.value, b.unit)}</Text>
          </View>
          {/* from zero, on one scale: the length is the amount */}
          <View style={{ height: 8, width: `${(x.value / most) * 100}%`, minWidth: x.value > 0 ? 2 : 0, borderTopRightRadius: 4, borderBottomRightRadius: 4, backgroundColor: alpha(colors.text, 0.45) }} />
        </View>
      ))}
    </Panel>
  );
}

function SourcesBlock(props: { block: Of<"sources">; onTask: (id: string) => void }) {
  return (
    <Panel testID="block-sources" title={props.block.title ?? L("Based on", "依据")}>
      <View style={{ gap: 2 }}>
        {props.block.items.map((x) => {
          const go = x.url ? () => void openUrl(x.url!).catch(() => {}) : x.ref?.startsWith("T-") ? () => props.onTask(x.ref!) : undefined;
          // where it leads, read from the address itself: the title is only what the agent calls it
          return (
            <View role={go ? "link" : undefined} onPress={go} hoverStyle={go ? hovered() : undefined}
              style={{ gap: 1, paddingVertical: 6, paddingHorizontal: 8, marginHorizontal: -8, borderRadius: 8, borderCurve: "continuous", cursor: go ? "pointer" : undefined }}>
              <View style={{ flexDirection: "row", alignItems: "baseline", gap: 12 }}>
                <Text style={{ flex: 1, minWidth: 0, fontSize: 14, lineHeight: 20, color: go ? linkColor() : colors.text }}>{x.title}</Text>
                <Text style={{ flexShrink: 0, maxWidth: "50%", fontSize: 12, lineHeight: 18, color: colors.faint, fontFamily: x.url ? undefined : MONO }}>{x.url ? siteOf(x.url) : x.ref}</Text>
              </View>
              <If when={x.note}><Text style={{ fontSize: 13, lineHeight: 18, color: colors.muted }}>{x.note}</Text></If>
            </View>
          );
        })}
      </View>
    </Panel>
  );
}

function NextBlock(props: { block: Of<"next">; onPick: (text: string) => void }) {
  return (
    <View testID="block-next" style={{ gap: 6 }}>
      <Text style={{ fontSize: 12, lineHeight: 17, color: colors.faint }}>{L("You could say (a press only fills the message box)", "接下来可以这样说（点一下只填进输入框，由你发送）")}</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {props.block.items.map((text) => <Button size="sm" variant="outline" testID="next-say" label={text} onPress={() => props.onPick(text)} />)}
      </View>
    </View>
  );
}

/** `onSay`: puts a suggested line into this page's message box; without it none are offered. */
export function Blocks(props: { event: HubEvent; ask: boolean; onTask: (id: string) => void; onSay?: (text: string) => void }) {
  const { blocks, dropped } = readBlocks(props.event.blocks, props.ask);
  const small = (testID: string, text: string) => <Text testID={testID} style={{ fontSize: 12, lineHeight: 17, color: colors.faint }}>{text}</Text>;
  return (
    <View testID={`blocks-${props.event.id}`} style={{ gap: 10 }}>
      {blocks.map((b) => (b.type === "compare" ? <CompareBlock block={b} /> : b.type === "bars" ? <BarsBlock block={b} /> : b.type === "sources" ? <SourcesBlock block={b} onTask={props.onTask} /> : null))}
      {blocks.some((b) => b.type !== "next") ? small("blocks-claim", L("Filled in by the agent, not checked by the system", "由 agent 填写，系统没有核对")) : null}
      {dropped ? small("blocks-dropped", L("Part of this message can’t be shown in this version", "有一部分在这个版本里显示不了")) : null}
      {props.onSay ? blocks.map((b) => (b.type === "next" ? <NextBlock block={b} onPick={props.onSay!} /> : null)) : null}
    </View>
  );
}
