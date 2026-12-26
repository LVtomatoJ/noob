// 交代一件事: the panel a job is handed over in, from anywhere.
import { computed, signal, untracked, View } from "nsh";
import { Menu } from "nsh/base";
import { Composer } from "../composer";
import type { Desk } from "../desk";
import { L } from "../i18n";
import { ago } from "../parts";
import { BarButton, colors, Group, MenuPanel, menuBox, menuEnter, MenuRow, MenuSep, Panel, Row, T } from "../ui";

const open = signal(false);
/** The project it goes to, "" for none. */
const project = signal("");
export function openAsk(d: Desk, start?: { text?: string; project?: string }) {
  if (start?.project !== undefined) project.set(start.project);
  if (start?.text) d.boxes.of("ask").text.update((now) => (now.trim() ? now : start.text!));
  open.set(true);
}

/** The jobs handed over last, each once: one press writes it again. */
const RECENT = 4;

export function AskPanel(props: { desk: Desk }) {
  const d = props.desk;
  const projects = () => d.projects.list().filter((c) => c.status !== "archived");
  const picked = () => projects().find((c) => c.slug === project());
  const recent = computed(() => {
    const seen = new Set<string>();
    return d.hub.events().filter((e) => e.kind === "owner" && !e.ref && !e.channel && e.text.trim() && !/^[DLPT]-[A-Z]?\d{4,}\b/.test(e.text)).reverse()
      .filter((e) => { const k = e.text.trim(); return !seen.has(k) && seen.add(k); }).slice(0, RECENT);
  });
  return (
    <Panel testID="ask" open={open()} title={L("Hand over a job", "交代一件事")} fields tall width={620} onClose={() => open.set(false)}>
      <Composer desk={d} box="ask" large autoFocus commands channel={picked()?.slug} placeholder={L("For example: review the open pull requests", "例如：审查一遍待处理的 PR")} onSent={() => open.set(false)}
        tools={
          <Menu margin={6} popupStyle={menuBox()} popupStartingStyle={menuEnter()} trigger={<View><BarButton testID="ask-project" icon="project" text={picked()?.name ?? L("No project", "不放进项目")} label={L("Project", "项目")} onPress={() => {}} /></View>}>
            <MenuPanel>
              <MenuRow testID="ask-project-none" label={L("No project", "不放进项目")} checked={!picked()} onSelect={() => project.set("")} />
              <Each of={projects()} key={(c) => c.slug}>{(c) => <MenuRow testID={`ask-project-${c().slug}`} label={c().name} checked={untracked(project) === c().slug} onSelect={() => project.set(c().slug)} />}</Each>
              <MenuSep />
              <MenuRow label={L("All projects", "看所有项目")} onSelect={() => { open.set(false); d.openPlace("projects"); }} />
            </MenuPanel>
          </Menu>
        } />
      <If when={recent().length && !d.boxes.of("ask").text()} else={<T t="foot" c={colors.muted}>{L("Noob works on it by itself and comes back when it is done or needs a decision.", "Noob 会自己去做，做完了或者要你决定时再来找你。")}</T>}>
        <Group title={L("Handed over lately", "最近交代过")} testID="ask-recent">
          <Each of={recent()} key={(e) => e.id}>{(e) => <Row title={e().text.trim().split("\n")[0]} trail={ago(e().ts)} onPress={() => d.boxes.of("ask").text.set(e().text.trim())} />}</Each>
        </Group>
      </If>
    </Panel>
  );
}
