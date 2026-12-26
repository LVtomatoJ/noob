// Which model answers in the chat: a small word beside the message box, and the menu behind it.
import { View } from "nsh";
import { Menu } from "nsh/base";
import { modelNow, pickModel } from "./connect";
import { canAsk } from "./hub";
import { L } from "./i18n";
import type { Hub } from "./look";
import { colors, dense, focusRing, hovered, Icon, menuBox, menuEnter, MenuPanel, MenuRow, T, touch } from "./ui";

/** Stays as it is picked, for every conversation on this device. Nothing where there is no choice. */
export function ModelPick(props: { hub: Hub }) {
  const s = props.hub.status, all = () => (canAsk(s()) ? s()!.chat! : []), now = () => modelNow(s());
  return (
    <If when={all().length > 1}>
      <Menu margin={8} popupStyle={menuBox()} popupStartingStyle={menuEnter()} trigger={
        <View role="button" testID="chat-model" accessibilityLabel={L(`Model: ${now()?.name}`, `模型：${now()?.name}`)} hoverStyle={hovered()} activeStyle={{ backgroundColor: colors.press }} focusStyle={focusRing()}
          style={{ height: touch ? 44 : 28, flexShrink: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: touch ? 8 : 9, borderRadius: touch ? 22 : 14 }}>
          <T t="subh" w={now()?.deep ? 600 : 500} c={now()?.deep ? colors.text : colors.muted} lines={1} style={{ flexShrink: 1 }}>{now()?.name ?? ""}</T>
          <Icon name="chevron-down" size={dense() ? 12 : 13} weight={2.4} tint={colors.muted} />
        </View>
      }>
        <MenuPanel>
          <Each of={all()} key={(c) => c.id}>{(c) => <MenuRow testID={`chat-model-${c().id}`} label={c().name} checked={c().id === now()?.id} onSelect={() => pickModel(c())}
            detail={c().deep ? L("Thinks longer, can search the web", "想得更久，会上网查") : L("The usual one, answers in seconds", "平时用的，几秒就回")} />}</Each>
        </MenuPanel>
      </Menu>
    </If>
  );
}
