// The keyboard shortcuts, as shell.tsx binds them.
import { keymap, platform, Scroll, View } from "nsh";
import { Dialog } from "nsh/base";
import { L } from "./i18n";
import { colors, corner, dialogLayer, H, IconButton, isDark, isWide, Panel, sheet, T, V, words } from "./ui";

/** One row: what it does, and the ways to do it; a way is its keys, "–" between two of them a range. */
type Line = [string, ...string[][]];
const mac = platform.os === "macos" || /⌘/.test(keymap.label("mod+k"));
const mod = mac ? "⌘" : "Ctrl", alt = mac ? "⌥" : "Alt", shift = mac ? "⇧" : "Shift", enter = mac ? "↵" : "Enter";
/** Two columns of groups. */
const KEYS = (): [string, Line[]][][] => [
  [
    [L("Decide", "决定"), [
      [L("Pick an option of the decision", "选当前决定的选项"), ["1", "–", "9"], [alt, "1…"]],
      [L("Next / previous decision", "下一个 / 上一个决定"), ["J", "K"], [alt, "J", "K"]],
      [L("Reply to it (other instructions)", "回复当前决定（其他指示）"), ["R"], [alt, "R"]],
    ]],
    [L("Write", "写"), [
      [L("Send", "发送"), [enter]],
      [L("Send, from anywhere", "发送（任何时候）"), [mod, enter]],
      [L("New line", "换行"), [shift, enter]],
      [L("Go to the message box", "聚焦输入框"), ["/"]],
      [L("Take back what was just sent", "撤回刚发出的"), [mod, "Z"]],
      [L("Cancel the reply / leave the box / close", "取消回复 / 离开输入框 / 关闭"), ["Esc"]],
    ]],
  ],
  [
    [L("Look", "看"), [
      [L("Search", "搜索"), [mod, "K"]],
      [L("Back to the bottom", "回到底部"), ["G"], [alt, "G"]],
      [L("Enlarge / restore a report", "放大 / 还原阅读栏"), [shift, "Esc"]],
      [L("Show / hide the sidebar", "显示 / 隐藏侧栏"), [mod, "B"]],
    ]],
    ["Noob", [
      [L("Hand over a job", "交代一件事"), [mod, "N"]],
      [L("Settings", "设置"), [mod, ","]],
      [L("Switch light / dark", "切换浅色 / 深色"), [mod, shift, "L"]],
      [L("This list", "快捷键一览"), ["?"]],
    ]],
  ],
];

/** A key cap: it catches the light on top and stands on a darker lower edge. */
const Cap = (props: { children: string }) => (
  <View style={{ minWidth: 28, height: 28, paddingHorizontal: 8, alignItems: "center", justifyContent: "center", borderRadius: 8, borderCurve: "continuous", flexShrink: 0,
    ...(isDark() ? { backgroundColor: "#3a3a3f", backgroundImage: "linear-gradient(180deg, #44444a, #36363b)", boxShadow: "inset 0 1px 0 rgba(255,255,255,0.16), 0 2px 0 0.25px #1c1c1f, 0 4px 6px -2px rgba(0,0,0,0.6)" }
      : { backgroundColor: "#ffffff", backgroundImage: "linear-gradient(180deg, #ffffff, #f1f1f5)", boxShadow: "inset 0 1px 0 #ffffff, 0 0 0 0.75px rgba(24,24,36,0.15), 0 2px 0 0.25px rgba(24,24,36,0.20), 0 4px 6px -2px rgba(24,24,36,0.16)" }) }}>
    <T t="row" w={600}>{props.children}</T>
  </View>
);
const Column = (props: { groups: [string, Line[]][] }) => (
  <V gap={20}>
    <Each of={props.groups}>
      {(g) => (
        <V gap={2}>
          <T t="subh" w={600} c={colors.muted} header style={{ paddingBottom: 4 }}>{g()[0]}</T>
          <Each of={g()[1]}>
            {(line) => {
              const [name, ...ways] = line();
              return (
                <H gap={10} style={{ minHeight: 41 }}>
                  <T style={{ flex: 1 }}>{name}</T>
                  {ways.map((keys, i) => <>{i ? <T t="subh" c={colors.muted}>{L("or", "或")}</T> : null}<H gap={5} style={{ flexShrink: 0 }}>{keys.map((k) => (k === "–" ? <T t="subh" c={colors.muted}>–</T> : <Cap>{k}</Cap>))}</H></>)}
                </H>
              );
            }}
          </Each>
        </V>
      )}
    </Each>
  </V>
);

export function HelpSheet(props: { open: boolean; onClose: () => void }) {
  const title = () => L("Keyboard shortcuts", "键盘快捷键");
  const note = () => <T t="subh" c={colors.muted}>{L(`Single keys work outside the message box; while typing, use them with ${mac ? "Option (⌥)" : "Alt"}.`, `单键快捷键在输入框外生效；打字时用带 ${mac ? "Option（⌥）" : "Alt"} 的组合键。`)}</T>;
  dialogLayer(() => props.open && isWide(), () => props.onClose());
  return (
    <If when={isWide()} else={<Panel testID="help" open={props.open} title={title()} tall gap={20} onClose={props.onClose}><Column groups={KEYS().flat()} />{note()}</Panel>}>
      <Dialog testID="help" open={props.open} animation="fade" onOpenChange={({ open }) => { if (!open) props.onClose(); }} backdropClass="bg-scrim" style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 24, pointerEvents: "box-none" }}>
        <View style={{ width: "100%", maxWidth: 960, maxHeight: "100%", borderRadius: corner.dialog, borderCurve: "continuous", ...sheet() }}>
          <View style={{ flexShrink: 1, minHeight: 0, borderRadius: corner.dialog, borderCurve: "continuous", overflow: "hidden" }}>
            <H gap={8} style={{ height: 68, flexShrink: 0, paddingTop: 8, paddingLeft: 28, paddingRight: 14 }}>
              <T t="title" header style={{ flex: 1 }}>{title()}</T>
              <IconButton testID="help-close" icon="close" label={words.close()} shortcut="Esc" onPress={props.onClose} />
            </H>
            <Scroll style={{ flexShrink: 1 }}>
              <View style={{ flexDirection: "row", gap: 48, paddingHorizontal: 28, paddingTop: 10, paddingBottom: 18 }}>
                <View style={{ flex: 1.12, minWidth: 0 }}><Column groups={KEYS()[0]} /></View>
                <View style={{ flex: 1, minWidth: 0 }}><Column groups={KEYS()[1]} /></View>
              </View>
            </Scroll>
            <View style={{ flexShrink: 0, paddingTop: 14, paddingBottom: 18, paddingHorizontal: 28, borderTopWidth: 1, borderTopColor: colors.line }}>{note()}</View>
          </View>
        </View>
      </Dialog>
    </If>
  );
}
