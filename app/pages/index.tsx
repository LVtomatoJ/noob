// Which page a place and a route open. A place has a page (a phone's, and a window's where it has no list), and in a
// window a list for the middle column with the page its last column opens with.
import { type JSX, View } from "nsh";
import type { Desk, Place, Route } from "../desk";
import { L } from "../i18n";
import { ReportsPage } from "../reader";
import { PhoneSettings, PhoneSettingsSection, PhoneNotify, type PhoneSection, phoneSectionTitle } from "../settings/phone";
import { TeamSettings } from "../settings";
import { Screen } from "../ui";
import { AutomationPage, AutomationsPage } from "./automations";
import { CardPage } from "./card";
import { ChatPage } from "./chat";
import { TaskHistory } from "./history";
import { DocPage, firstKnowledge, KnowledgeList, KnowledgeNone, KnowledgePage } from "./knowledge";
import { MachineDetail } from "./machine";
import { MachinesPage } from "./machines";
import { ProjectAbout, ProjectsPage, ProjectTasks } from "./projects";
import { firstSkill, SkillPage, SkillsList, SkillsNone, SkillsPage, SkillVersionsPage } from "./skills";
import { TaskDetail } from "./task";
import { firstToday, TodayList, TodayPage } from "./today";

export type PlaceView = {
  page: (d: Desk) => JSX.Element;
  List?: (d: Desk) => JSX.Element;
  /** What the last column shows when the place is entered; null until it is known. */
  first?: (d: Desk) => Route | null;
  /** The last column while nothing is picked. */
  none?: (d: Desk) => JSX.Element;
};

/** A page from before the frame: it scrolls by itself, below the bar. */
const old = (title: string, page: JSX.Element, root = false) => <Screen title={title} head="small" root={root} fill={(u) => <View style={{ flex: 1, paddingTop: u.top, paddingBottom: u.bottom }}>{page}</View>} />;

export const PLACE: Record<Place, PlaceView> = {
  today: { page: (d) => <TodayPage desk={d} />, List: (d) => <TodayList desk={d} />, first: firstToday },
  projects: { page: (d) => old(L("Projects", "项目"), <ProjectsPage desk={d} />, true) },
  automations: { page: (d) => old(L("Automations", "自动化"), <AutomationsPage desk={d} />, true) },
  skills: { page: (d) => <SkillsPage desk={d} />, List: (d) => <SkillsList desk={d} />, first: firstSkill, none: (d) => <SkillsNone desk={d} /> },
  knowledge: { page: (d) => <KnowledgePage desk={d} />, List: (d) => <KnowledgeList desk={d} />, first: firstKnowledge, none: (d) => <KnowledgeNone desk={d} /> },
  machines: { page: (d) => old(L("Machines", "执行节点"), <MachinesPage desk={d} />) },
  chat: { page: (d) => <ChatPage desk={d} /> },
  settings: {
    page: (d) => old(L("Settings", "设置"), d.wide()
      ? <TeamSettings hub={d.hub} push={d.push} settings={d.settings} wide onOpen={d.open} onConnection={d.signIn} onDisconnect={d.signOut} />
      : <PhoneSettings hub={d.hub} push={d.push} settings={d.settings} onOpen={d.open} onDisconnect={d.signOut} />),
  },
};

export function pageOf(d: Desk, r: Route): JSX.Element {
  switch (r.name) {
    case "card": return <CardPage desk={d} id={r.id} />;
    case "change": return old(r.id, <SkillPage desk={d} id={r.id} />);
    case "task": return old(r.id, <TaskDetail hub={d.hub} id={r.id} wide={d.wide()} onSkill={(id) => d.open({ name: "skill", id })} />);
    case "tasks": return old(L("All tasks", "全部任务"), <TaskHistory hub={d.hub} wide={d.wide()} state={r.state} onTask={(id) => d.open({ name: "task", id })} />);
    case "reports": return old(L("Reports", "报告"), <ReportsPage docs={[]} wide={false} width={0} onOpen={d.read} />);
    case "project": return old(r.slug, <ProjectTasks desk={d} slug={r.slug} />);
    case "about": return old(r.slug, <ProjectAbout desk={d} slug={r.slug} />);
    case "automation": return old(r.id, <AutomationPage desk={d} id={r.id} />);
    case "skill": return <SkillPage desk={d} id={r.id} />;
    case "doc": return <DocPage desk={d} path={r.path} />;
    case "skill-versions": return <SkillVersionsPage desk={d} id={r.id} version={r.version} />;
    case "host": return old(r.host, <MachineDetail hub={d.hub} host={r.host} wide={d.wide()} onTask={(id) => d.open({ name: "task", id })} />);
    case "setting": return old(phoneSectionTitle(r.section as PhoneSection), r.section === "notify" ? <PhoneNotify push={d.push} settings={d.settings} /> : <PhoneSettingsSection section={r.section as PhoneSection} hub={d.hub} push={d.push} settings={d.settings} onOpen={d.open} onDisconnect={d.signOut} />);
    case "chat": return <ChatPage desk={d} at={r.at} />;
    case "noob": return null;
    default: return PLACE[r.name].page(d);
  }
}
