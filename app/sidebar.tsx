// The sidebar of a window: the places, the projects last worked on, settings. Folded, it keeps the icons.
import { type JSX, platform, Scroll, View } from "nsh";
import { ContextMenu } from "nsh/base";
import { isAvailable as hasWindow, titleBar } from "nsh/desktop";
import { type Desk, type Place, PLACES } from "./desk";
import { L } from "./i18n";
import { alpha, Cap, colors, corner, Count, duration, focusRing, hovered, Icon, IconButton, type IconName, isDark, menuBox, menuEnter, MenuPanel, MenuRow, size, T, Tooltip, touch } from "./ui";
import { UpdateRow } from "./updates-view";

/** How many projects it lists: the last worked on, and every one with something unread. */
const PROJECTS = 5;
/** The window's own buttons stand over its top left corner. */
const lights = () => (hasWindow && platform.os === "macos" ? titleBar().left : 0);
export const railWidth = () => Math.max(size.rail, lights());

function Item(props: { icon: IconName; label: string; on: boolean; rail: boolean; end?: JSX.Element; menu?: JSX.Element; onPress: () => void; testID: string }) {
  const row = (
    <View testID={props.testID} role="button" accessibilityLabel={props.label} accessibilityState={{ selected: props.on }} onPress={props.onPress}
      tooltip={props.rail && !touch ? <Tooltip label={props.label} placement="right" /> : undefined}
      hoverStyle={props.on ? undefined : hovered()} activeStyle={{ backgroundColor: colors.selected }} focusStyle={focusRing(-2)}
      style={{ height: size.row, flexDirection: "row", alignItems: "center", justifyContent: props.rail ? "center" : "flex-start", gap: 9, paddingHorizontal: 8, borderRadius: corner.icon, borderCurve: "continuous", cursor: "default",
        backgroundColor: props.on ? colors.selected : "transparent", transitionProperty: "background-color", transitionDuration: duration.quick }}>
      <Icon name={props.icon} size={touch ? 21 : 18} weight={1.9} tint={colors.text} />
      <If when={!props.rail}><T t="row" w={props.on ? 600 : 400} lines={1} style={{ flex: 1 }}>{props.label}</T></If>
      <If when={props.end}><View style={props.rail ? { position: "absolute", top: 1, right: 5 } : undefined}>{props.end}</View></If>
    </View>
  );
  if (!props.menu) return row;
  return <ContextMenu margin={8} popupStyle={menuBox()} popupStartingStyle={menuEnter()} trigger={row}><MenuPanel>{props.menu}</MenuPanel></ContextMenu>;
}

export function Sidebar(props: { desk: Desk; place: () => Place; /** The project in the last column. */ project: () => string | null; rail: boolean; onFold: () => void }) {
  const d = props.desk;
  const unread = () => d.reads.main().length;
  const end = (p: Place): JSX.Element =>
    p === "today" && d.waits() ? <Count testID="nav-today-count" accessibilityLabel={L(`${d.waits()} waiting for you`, `${d.waits()} 件等你`)} value={d.waits()} />
      : p === "chat" && unread() && props.place() !== "chat" ? <Count testID="nav-unread" variant="neutral" accessibilityLabel={L(`${unread()} unread`, `${unread()} 条未读`)} value={unread()} /> : null;
  const item = (p: ReturnType<typeof PLACES>[number]) => (
    <Item testID={`nav-${p[0]}`} icon={p[2]} label={p[1]} rail={props.rail} on={props.place() === p[0] && !(p[0] === "projects" && !!props.project() && !props.rail)} end={end(p[0])} onPress={() => d.openPlace(p[0])}
      menu={p[0] === "chat" ? <MenuRow testID="read-all" disabled={!unread()} label={L("Mark all as read", "全部标为已读")} onSelect={d.reads.all} /> : undefined} />
  );
  const heading = (text: string) => <If when={!props.rail} else={<View style={{ height: 14 }} />}><T t="cap" w={600} c={colors.muted} header style={{ paddingHorizontal: 8, paddingTop: 14, paddingBottom: 4 }}>{text}</T></If>;
  const projects = () => d.projects.list().filter((c) => c.status !== "archived").filter((c, i) => i < PROJECTS || c.slug === props.project() || d.projects.unread(c) > 0);
  return (
    <View testID="sidebar" style={{ width: props.rail ? railWidth() : size.sidebar, flexShrink: 0, backgroundColor: isDark() ? "#111113" : "#ebebef", borderRightWidth: 1, borderRightColor: alpha(colors.text, isDark() ? 0.08 : 0.11) }}>
      <View desktop={{ windowDrag: true }} style={{ height: size.bar, flexShrink: 0, flexDirection: "row", alignItems: "center", gap: 8, paddingLeft: props.rail ? 0 : Math.max(16, lights()), paddingRight: props.rail ? 0 : 10, justifyContent: props.rail ? "center" : "flex-start" }}>
        <If when={!lights()}>
          <If when={!props.rail} else={<IconButton icon="sidebar" label={L("Show sidebar", "展开侧栏")} shortcut="⌘B" onPress={props.onFold} />}><Cap size={22} /></If>
        </If>
        <If when={!props.rail}>
          <T t="head" lines={1} style={{ flex: 1 }}>{lights() ? "" : "Noob"}</T>
          <IconButton icon="sidebar" label={L("Hide sidebar", "收起侧栏")} shortcut="⌘B" onPress={props.onFold} />
        </If>
      </View>
      <Scroll testID="sidebar-scroll" style={{ flex: 1 }}>
        <View role="navigation" testID="side-nav" style={{ width: "100%", paddingHorizontal: 10, paddingBottom: 12, gap: 2 }}>
          <If when={props.rail && lights()}><Item testID="nav-unfold" icon="sidebar" label={L("Show sidebar", "展开侧栏")} rail on={false} onPress={props.onFold} /></If>
          <Each of={PLACES().slice(0, 3)} key={(p) => p[0]}>{(p) => item(p())}</Each>
          {heading("Noob")}
          <Each of={PLACES().slice(3)} key={(p) => p[0]}>{(p) => item(p())}</Each>
          <If when={!props.rail && projects().length}>
            {heading(L("Projects", "项目"))}
            <Each of={projects()} key={(c) => c.slug}>
              {(c) => (
                <Item testID={`side-project-${c().slug}`} icon="project" label={c().name} rail={false} on={props.project() === c().slug} onPress={() => d.openProject(c().slug)}
                  end={d.projects.unread(c()) ? <Count testID={`side-project-unread-${c().slug}`} variant="neutral" accessibilityLabel={L(`${d.projects.unread(c())} unread`, `${d.projects.unread(c())} 条未读`)} value={d.projects.unread(c())} /> : undefined} />
              )}
            </Each>
          </If>
        </View>
      </Scroll>
      <If when={!props.rail}><UpdateRow onRestart={() => void d.restart()} /></If>
      <View style={{ padding: 10 }}><Item testID="nav-settings" icon="settings" label={L("Settings", "设置")} rail={props.rail} on={props.place() === "settings"} onPress={() => d.openSettings()} /></View>
    </View>
  );
}
