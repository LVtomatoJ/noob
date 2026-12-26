// Which page a place and a route open. A place has a page (a phone's, and a window's where it has no list), and in a
// window a list for the middle column with the page its last column opens with.
import { type JSX, View } from "nsh";
import type { Desk, Place, Route } from "../desk";
import { L } from "../i18n";
import { ReportsPage } from "../reader";
import { PhoneSettings, PhoneSettingsSection, PhoneNotify, type PhoneSection, phoneSectionTitle } from "../settings/phone";
import { TeamSettings } from "../settings";
import { Screen } from "../ui";
import { AutomationPage, AutomationsList, AutomationsPage, firstAutomation, NoAutomation } from "./automations";
import { CardPage } from "./card";
import { ChangePage } from "./change";
import { ChatPage } from "./chat";
import { TaskHistory } from "./history";
import { DocPage, firstKnowledge, KnowledgeList, KnowledgeNone, KnowledgePage } from "./knowledge";
import { MachineDetail } from "./machine";
import { MachinesPage } from "./machines";
import { firstProject, NoProject, ProjectPage, ProjectsPage } from "./projects";
import { firstSkill, SkillPage, SkillsList, SkillsNone, SkillsPage, SkillVersionsPage } from "./skills";
import { NoobPage } from "./noob";
import { TaskPage } from "./task";
import { firstToday, TodayList, TodayPage, TodaySummary } from "./today";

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
  today: { page: (d) => <TodayPage desk={d} />, List: (d) => <TodayList desk={d} />, first: firstToday, none: (d) => <TodaySummary desk={d} /> },
  projects: { page: (d) => <ProjectsPage desk={d} />, List: (d) => <ProjectsPage desk={d} />, first: firstProject, none: (d) => <NoProject desk={d} /> },
  automations: { page: (d) => <AutomationsPage desk={d} />, List: (d) => <AutomationsList desk={d} />, first: firstAutomation, none: (d) => <NoAutomation desk={d} /> },
  skills: { page: (d) => <SkillsPage desk={d} />, List: (d) => <SkillsList desk={d} />, first: firstSkill, none: (d) => <SkillsNone desk={d} /> },
  knowledge: { page: (d) => <KnowledgePage desk={d} />, List: (d) => <KnowledgeList desk={d} />, first: firstKnowledge, none: (d) => <KnowledgeNone desk={d} /> },
  machines: { page: (d) => <MachinesPage desk={d} /> },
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
    case "change": return <ChangePage desk={d} id={r.id} version={r.version} />;
    case "task": return <TaskPage desk={d} id={r.id} />;
    case "tasks": return <TaskHistory desk={d} state={r.state} />;
    case "reports": return <ReportsPage desk={d} />;
    case "project": return <ProjectPage desk={d} slug={r.slug} />;
    case "about": return <ProjectPage desk={d} slug={r.slug} about />;
    case "automation": return <AutomationPage desk={d} id={r.id} />;
    case "skill": return <SkillPage desk={d} id={r.id} />;
    case "doc": return <DocPage desk={d} path={r.path} />;
    case "skill-versions": return <SkillVersionsPage desk={d} id={r.id} version={r.version} />;
    case "host": return <MachineDetail desk={d} host={r.host} />;
    case "setting": return old(phoneSectionTitle(r.section as PhoneSection), r.section === "notify" ? <PhoneNotify push={d.push} settings={d.settings} /> : <PhoneSettingsSection section={r.section as PhoneSection} hub={d.hub} push={d.push} settings={d.settings} onOpen={d.open} onDisconnect={d.signOut} />);
    case "chat": return <ChatPage desk={d} at={r.at} />;
    case "noob": return <NoobPage desk={d} />;
    default: return PLACE[r.name].page(d);
  }
}
