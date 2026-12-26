// How far Noob goes by itself: the level for all work, what stays the owner's at every level, and what has its own.
import { cleanup, signal, View } from "nsh";
import { Radio, RadioGroup } from "nsh/base";
import type { Desk } from "../desk";
import { automationTitle, autonomyLabel, everyLabel, patches } from "../hub";
import { L } from "../i18n";
import { AUTONOMY_DETAIL } from "../parts";
import { colors, focusRing, Group, H, Icon, type IconName, key, Note, raise, Row, T, V, well } from "../ui";
import { NotRead } from "./parts";

/** A level in a few words, where its sentence has no room. */
export const LEVEL_SHORT = (): Record<string, string> => ({ onboarding: L("Asks you first", "多数先问你"), assisted: L("Decides small things", "小问题自己定"), autonomous: L("Follow-ups don’t wait", "后续也不问") });
/** What is asked about at every level (src/gates.ts holds the line, not this page). */
const YOURS = (): [string, IconName][] => [[L("Merges", "合并"), "merge"], [L("Releases", "发布"), "share"], [L("Money", "付款"), "flag"], [L("Secrets", "密钥"), "key"], [L("Production", "生产环境"), "machine"]];

export function PermissionSettings(props: { desk: Desk }) {
  const d = props.desk, { view, save, error } = d.settings;
  const levels = () => view()?.options.autonomy ?? [], level = () => view()?.effective.autonomy ?? "";
  /** The automations whose level is their own; a project's own level is on the project's page. */
  const own = () => (view()?.effective.routines ?? []).filter((r) => r.autonomy_own);
  // said once, with the way back for as long as it shows
  const was = signal("");
  let timer: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => clearTimeout(timer));
  const set = async (l: string, back: string) => {
    clearTimeout(timer);
    was.set("");
    await save(patches.level(l), true);
    if (error() || level() !== l) return;
    was.set(back);
    timer = setTimeout(() => was.set(""), 5000);
  };
  const pick = (l: string) => { if (l !== level()) void set(l, level()); };
  const undo = () => { const l = was(); if (l) void set(l, ""); };
  const Policy = () => <Row testID="open-policy" icon={d.wide() ? "document" : undefined} title={L("The full policy", "规则全文")} sub={d.wide() ? L("What Noob may do", "Noob 可以做什么") : undefined} go onPress={() => d.open({ name: "doc", path: "policies/autonomy.md" })} />;
  const Own = () => (
    <Each of={own()} key={(r) => r.name}>
      {(r) => <Row testID={`own-level-${r().name}`} icon={d.wide() ? "automation" : undefined} title={automationTitle(r())} sub={r().enabled ? everyLabel(r().every) : L(`Off, ${everyLabel(r().every)}`, `已关闭，${everyLabel(r().every)}`)} trail={autonomyLabel(r().autonomy ?? "")} go onPress={() => d.open({ name: "automation", id: r().name })} />}
    </Each>
  );
  const never = () => L("Noob cannot learn its way past these: only this page, the full policy and your answers say what it may do.", "Noob 不能靠学习改变这些：能不能做，只看这一页、规则全文和你的答复。");
  return (
    <If when={view()} else={<NotRead settings={d.settings} />}>
      <If when={d.wide()} else={
        <>
          <V>
            <T t="subh" w={600} c={colors.muted} header>{L("How far Noob goes by itself", "Noob 自己能做到哪一步")}</T>
            <T t="huge" testID="level-name">{autonomyLabel(level())}</T>
            <T t="subh" c={colors.muted}>{AUTONOMY_DETAIL()[level()]}</T>
          </V>
          <Steps levels={levels()} level={level()} pick={pick} />
          <If when={own().length}><Group title={L("Automations with their own level", "单独设置过的自动化")}><Own /></Group></If>
          <Group foot={never()}><Policy /></Group>
        </>
      }>
        <V gap={3}>
          <T t="title" header>{L("How far Noob goes by itself", "Noob 自己能做到哪一步")}</T>
          <T c={colors.muted}>{L("For all work. An automation or a project can have its own level.", "对所有工作生效。自动化和项目可以单独设置。")}</T>
        </V>
        <Cards levels={levels()} level={level()} pick={pick} />
        <Group title={L("Always yours to decide", "始终由你决定")} foot={`${L("Whatever you pick above, Noob asks first and waits for your answer.", "无论选哪一档，Noob 都会先来问，等你答复后再做。")}${L(" ", "")}${never()}`}>
          <H style={{ paddingTop: 16, paddingBottom: 14, paddingHorizontal: 8 }}>
            {YOURS().map(([label, icon]) => <V gap={7} style={{ flex: 1, alignItems: "center" }}><Icon name={icon} size={22} tint={colors.text} /><T t="row" w={600} lines={1}>{label}</T></V>)}
          </H>
        </Group>
        <Group title={own().length ? L("Set on their own", "单独设置过的") : undefined}><Own /><Policy /></Group>
      </If>
      <If when={was()}><Note testID="level-note" text={L(`Now ${autonomyLabel(level())}`, `已改为${autonomyLabel(level())}`)} action={{ label: L("Undo", "撤销"), onPress: undo }} /></If>
    </If>
  );
}

type Pick = { levels: string[]; level: string; pick: (level: string) => void };
const check = (l: string, tint: string) => <View testID={`choice-check-autonomy-${l}`}><Icon name="check" size={18} weight={2.6} tint={tint} /></View>;

/** A phone: each level a step higher, under the line that none of them reaches. */
function Steps(props: Pick) {
  const height = (i: number) => (props.levels.length > 1 ? 80 + Math.round((118 * i) / (props.levels.length - 1)) : 80);
  return (
    <View style={{ borderRadius: 30, borderCurve: "continuous", padding: 14, ...raise() }}>
      <H gap={12} style={{ paddingBottom: 12, paddingHorizontal: 4 }}>
        <Icon name="lock" size={22} weight={2} tint={colors.text} />
        <V style={{ flex: 1 }}><T t="head" lines={1}>{L("Always yours to decide", "始终由你决定")}</T><T t="subh" c={colors.muted}>{YOURS().map(([l]) => l).join(L(", ", "、"))}</T></V>
      </H>
      <View style={{ height: 2, marginBottom: 14, backgroundColor: colors.text }} />
      <RadioGroup accessibilityLabel={L("Autonomy", "自主程度")} style={{ flexDirection: "row", alignItems: "flex-end", gap: 8 }}>
        <Each of={props.levels} key={(l) => l}>
          {(l, i) => {
            const on = () => l() === props.level, ink = () => (on() ? colors.onAccent : colors.text);
            const long = () => autonomyLabel(l()).length > 6; // an English name, a third of a phone wide
            return (
              <Radio testID={`autonomy-${l()}`} checked={on()} onChange={() => props.pick(l())} accessibilityLabel={[autonomyLabel(l()), AUTONOMY_DETAIL()[l()]].filter(Boolean).join(L(", ", "，"))} activeStyle={{ opacity: 0.8 }} focusStyle={focusRing()}
                style={{ flex: 1, minWidth: 0, height: height(i()), justifyContent: "flex-end", paddingVertical: 12, paddingHorizontal: long() ? 9 : 12, borderRadius: 18, borderCurve: "continuous", ...(on() ? key() : well()) }}>
                <If when={on()}><View style={{ position: "absolute", top: 12, right: 12 }}>{check(l(), ink())}</View></If>
                <T t="head" lines={1} c={ink()} style={long() ? { fontSize: 14 } : undefined}>{autonomyLabel(l())}</T>
                <T t="foot" lines={2} c={on() ? ink() : colors.muted}>{LEVEL_SHORT()[l()]}</T>
              </Radio>
            );
          }}
        </Each>
      </RadioGroup>
    </View>
  );
}

/** A window: the levels side by side, each with its sentence. */
function Cards(props: Pick) {
  return (
    <RadioGroup accessibilityLabel={L("Autonomy", "自主程度")} style={{ flexDirection: "row", alignItems: "stretch", gap: 10 }}>
      <Each of={props.levels} key={(l) => l}>
        {(l) => {
          const on = () => l() === props.level;
          return (
            <Radio testID={`autonomy-${l()}`} checked={on()} onChange={() => props.pick(l())} accessibilityLabel={[autonomyLabel(l()), AUTONOMY_DETAIL()[l()]].filter(Boolean).join(L(", ", "，"))} hoverStyle={on() ? undefined : { backgroundColor: colors.codeFill }} activeStyle={{ opacity: 0.8 }} focusStyle={focusRing()}
              style={{ flex: 1, minWidth: 0, gap: 8, paddingTop: on() ? 13 : 14, paddingBottom: on() ? 15 : 16, paddingHorizontal: on() ? 13 : 14, borderRadius: 18, borderCurve: "continuous", ...(on() ? raise() : {}), borderWidth: on() ? 2 : 1, borderColor: on() ? colors.text : colors.line }}>
              <H gap={8} style={{ minHeight: 26 }}><T t="title3" lines={1} c={on() ? colors.text : colors.muted} style={{ flex: 1 }}>{autonomyLabel(l())}</T><If when={on()}>{check(l(), colors.text)}</If></H>
              <T t="subh" c={on() ? colors.text : colors.muted}>{AUTONOMY_DETAIL()[l()]}</T>
            </Radio>
          );
        }}
      </Each>
    </RadioGroup>
  );
}
