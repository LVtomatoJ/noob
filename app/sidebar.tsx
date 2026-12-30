// The sidebar of a window: the places, the projects last worked on, settings. Folded, it keeps the icons, each a target of its own.
import { type JSX, safeArea, Scroll, signal, View } from "nsh";
import { ContextMenu } from "nsh/base";
import { isAvailable as hasWindow, titleBar } from "nsh/desktop";
import { type Desk, type Place, PLACES } from "./desk";
import { ideasOn } from "./hub";
import { L } from "./i18n";
import { ProjectActions } from "./project-order";
import { type Form, newProject, ProjectForm } from "./pages/project-about";
import { alpha, Cap, colors, corner, Count, Dot, duration, focusRing, hovered, Icon, IconButton, type IconName, isDark, menuBox, menuEnter, MenuPanel, MenuRow, size, T, Tooltip, touch } from "./ui";
import { appUpdate, UpdateRow } from "./updates-view";

/** Shortcuts include the first five active projects, plus all pinned, unread and selected projects. */
const PROJECTS = 5;
/** The window's own buttons stand over its top left corner: on a Mac, and on a Linux desktop set up that way. */
const lights = () => (hasWindow ? titleBar().left : 0);
export const railWidth = () => Math.max(size.rail, lights());

function Item(props: { icon: IconName; label: string; on: boolean; rail: boolean; end?: JSX.Element; menu?: JSX.Element; onPress: () => void; testID: string }) {
  const row = (
    <View testID={props.testID} role="button" accessibilityLabel={props.label} accessibilityState={{ selected: props.on }} onPress={props.onPress}
      tooltip={props.rail && !touch ? <Tooltip label={props.label} placement="right" /> : undefined}
      hoverStyle={props.on ? undefined : hovered()} activeStyle={{ backgroundColor: colors.selected }} focusStyle={focusRing(-2)}
      style={{ ...(props.rail ? { width: 44, height: 44, alignSelf: "center", justifyContent: "center", borderRadius: 13 } : { height: size.row, gap: 9, paddingHorizontal: 8, borderRadius: corner.icon }), flexDirection: "row", alignItems: "center", borderCurve: "continuous", cursor: "default",
        backgroundColor: props.on ? colors.selected : "transparent", transitionProperty: "background-color", transitionDuration: duration.quick }}>
      <Icon name={props.icon} size={props.rail ? 22 : touch ? 21 : 18} weight={props.rail && props.on ? 2.2 : 1.9} tint={colors.text} />
      <If when={!props.rail}><T t="row" w={props.on ? 600 : 400} lines={1} style={{ flex: 1 }}>{props.label}</T></If>
      <If when={props.end}><View style={props.rail ? { position: "absolute", top: -3, right: -3, pointerEvents: "none" } : undefined}>{props.end}</View></If>
    </View>
  );
  if (!props.menu) return row;
  return <ContextMenu margin={8} popupStyle={menuBox()} popupStartingStyle={menuEnter()} trigger={row}><MenuPanel>{props.menu}</MenuPanel></ContextMenu>;
}

export function Sidebar(props: { desk: Desk; place: () => Place; /** The project in the last column. */ project: () => string | null; rail: boolean; /** Unfolded over the page of a narrow window. */ over?: boolean; onFold: () => void; /** One of its rows was pressed. */ onPicked?: () => void }) {
  const d = props.desk, did = (go: () => void) => () => { go(); props.onPicked?.(); };
  const unread = () => d.reads.main().length;
  const end = (p: Place): JSX.Element =>
    p === "today" && d.waits() ? <Count testID="nav-today-count" accessibilityLabel={L(`${d.waits()} waiting for you`, `${d.waits()} 件等你`)} value={d.waits()} />
      : p === "chat" && unread() && props.place() !== "chat" ? <Count testID="nav-unread" variant="neutral" accessibilityLabel={L(`${unread()} unread`, `${unread()} 条未读`)} value={unread()} /> : null;
  const item = (p: ReturnType<typeof PLACES>[number]) => (
    <Item testID={`nav-${p[0]}`} icon={p[2]} label={p[1]} rail={props.rail} on={props.place() === p[0] && !(p[0] === "projects" && !!props.project() && !props.rail)} end={end(p[0])} onPress={did(() => d.openPlace(p[0]))}
      menu={p[0] === "chat" ? <MenuRow testID="read-all" disabled={!unread()} label={L("Mark all as read", "全部标为已读")} onSelect={d.reads.all} /> : undefined} />
  );
  const heading = (text: string) => <If when={!props.rail} else={<View style={{ width: 28, height: 1, alignSelf: "center", marginVertical: 7, backgroundColor: colors.line }} />}><T t="cap" w={600} c={colors.muted} header style={{ paddingHorizontal: 8, paddingTop: 14, paddingBottom: 4 }}>{text}</T></If>;
  const order = d.workspace, form = signal<Form | null>(null);
  const directory = () => props.place() === "projects" && !props.project();
  const projects = () => order.active().filter((c, i) => i < PROJECTS || order.pinned(c.slug) || c.slug === props.project() || d.projects.unread(c) > 0);
  const toggle = () => order.folded.update((v) => !v);
  return (
    <View testID={props.over ? "sidebar-over" : "sidebar"} style={{ width: props.over ? "100%" : props.rail ? railWidth() : size.sidebar, ...(props.over ? { flex: 1 } : {}), paddingTop: safeArea().top, paddingBottom: safeArea().bottom, flexShrink: 0, backgroundColor: isDark() ? "#111113" : "#ebebef", borderRightWidth: 1, borderRightColor: alpha(colors.text, isDark() ? 0.08 : 0.11) }}>
      <View desktop={{ windowDrag: true }} style={{ height: size.bar, flexShrink: 0, flexDirection: "row", alignItems: "center", gap: 8, paddingLeft: props.rail ? 0 : Math.max(16, lights()), paddingRight: props.rail ? 0 : 10, justifyContent: props.rail ? "center" : "flex-start" }}>
        <If when={!lights()}>
          <If when={!props.rail} else={<Item testID="nav-unfold" icon="sidebar" label={L("Show sidebar", "展开侧栏")} rail on={false} onPress={props.onFold} />}><Cap size={22} /></If>
        </If>
        <If when={!props.rail}>
          <T t="head" lines={1} style={{ flex: 1 }}>{lights() ? "" : "Noob"}</T>
          <IconButton icon="sidebar" label={L("Hide sidebar", "收起侧栏")} shortcut="⌘B" onPress={props.onFold} />
        </If>
      </View>
      <Scroll testID="sidebar-scroll" style={{ flex: 1 }}>
        <View role="navigation" testID="side-nav" style={{ width: "100%", paddingHorizontal: props.rail ? 0 : 10, paddingTop: props.rail ? 8 : 0, paddingBottom: 12, gap: props.rail ? 4 : 2 }}>
          <If when={props.rail && lights()}><Item testID="nav-unfold" icon="sidebar" label={L("Show sidebar", "展开侧栏")} rail on={false} onPress={props.onFold} /></If>
          <Each of={PLACES().filter(([p]) => p === "today" || p === "automations" || p === "chat" || (p === "ideas" && ideasOn(d.hub.status())) || (props.rail && p === "projects"))} key={(p) => p[0]}>{(p) => item(p())}</Each>
          <If when={!props.rail}>
            <If when={!directory()}>
              <View style={{ flexDirection: "row", alignItems: "center", marginTop: 8 }}>
                <View testID="toggle-projects" role="button" accessibilityState={{ expanded: !order.folded() }} accessibilityLabel={order.folded() ? L("Expand projects", "展开项目") : L("Collapse projects", "收起项目")} onPress={toggle}
                  hoverStyle={hovered()} focusStyle={focusRing(-2)} activeStyle={{ backgroundColor: colors.selected }}
                  style={{ flex: 1, height: size.row, paddingHorizontal: 8, gap: 5, flexDirection: "row", alignItems: "center", borderRadius: corner.icon, cursor: "default" }}>
                  <T t="cap" w={600} c={colors.muted}>{L("Projects", "项目")}</T>
                  <Icon name={order.folded() ? "chevron" : "chevron-down"} size={13} tint={colors.muted} />
                </View>
                <IconButton testID="side-new-project" icon="plus" label={L("New project", "新建项目")} size="sm" onPress={() => { d.settings.load(); form.set(newProject()); }} />
              </View>
              <If when={!order.folded()}>
                <Each of={projects()} key={(c) => c.slug}>
                  {(c) => (
                    <Item testID={`side-project-${c().slug}`} icon={order.pinned(c().slug) ? "pin" : "project"} label={c().name} rail={false} on={props.project() === c().slug} onPress={did(() => d.openProject(c().slug))}
                      menu={<ProjectActions order={order} project={c()} />}
                      end={d.projects.unread(c()) ? <Count testID={`side-project-unread-${c().slug}`} variant="neutral" accessibilityLabel={L(`${d.projects.unread(c())} unread`, `${d.projects.unread(c())} 条未读`)} value={d.projects.unread(c())} /> : undefined} />
                  )}
                </Each>
              </If>
            </If>
            <Item testID="nav-projects" icon="layers" label={L("All projects", "全部项目")} rail={false} on={directory()} onPress={did(() => d.openPlace("projects"))} />
          </If>
          {heading("Noob")}
          <Each of={PLACES().filter(([p]) => p === "skills" || p === "knowledge" || p === "machines")} key={(p) => p[0]}>{(p) => item(p())}</Each>
        </View>
      </Scroll>
      <If when={form()}><ProjectForm desk={d} form={form()} onChange={form.set} onSaved={(slug) => { d.openProject(slug); props.onPicked?.(); }} /></If>
      <If when={!props.rail}><UpdateRow onRestart={() => void d.restart()} /></If>
      <View style={{ padding: props.rail ? 0 : 10, paddingBottom: 10, gap: props.rail ? 4 : 2 }}>
        <If when={props.rail}><Item testID="nav-compose" icon="compose" label={L("Hand over a job", "交代一件事")} rail on={false} onPress={() => d.ask()} /></If>
        <Item testID="nav-settings" icon="settings" label={L("Settings", "设置")} rail={props.rail} on={props.place() === "settings"} end={props.rail && appUpdate().kind !== "none" ? <Dot c={colors.text} /> : undefined} onPress={did(() => d.openSettings())} />
      </View>
    </View>
  );
}
