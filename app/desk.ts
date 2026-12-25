// What a page of the workbench gets from the app: the hub's data, the shared stores, and the way to other pages.
import type { JSX } from "nsh";
import { L } from "./i18n";
import type { Channel } from "./channels";
import type { HubEvent, SettingsView, Status } from "./hub";
import type { Api } from "./parts";
import type { Skills } from "./skills";
import type { PageRoute } from "./workbench";
import type { IconName } from "./ui";

export type { PageRoute };

/** The pages of the navigation, in order. The workbench is the root of the stack; the others open over it. */
export type Place = "workbench" | "projects" | "automations" | "skills" | "machines" | "knowledge";
export const PLACES = (): [Place, string, IconName][] => [
  ["workbench", L("Workbench", "工作台"), "workbench"],
  ["projects", L("Projects", "项目"), "project"],
  ["automations", L("Automations", "自动化"), "automation"],
  ["skills", "Skills", "skill"],
  ["machines", L("Machines", "执行节点"), "machine"],
  ["knowledge", L("Knowledge", "知识库"), "knowledge"],
];

const clears: (() => void)[] = [];
let server = "";
/** For a page that keeps what is being written after it is left: `clear` drops it once another server is signed in to, which has skills, files and projects of its own under the same names. */
export const keepsWriting = (clear: () => void) => void clears.push(clear);
export const signedInTo = (url: string) => {
  if (url !== server) for (const clear of clears) clear();
  server = url;
};

export type ProjectTab = "chat" | "tasks" | "about";
export type ProjectPatch = { name?: string; goal?: string; notes?: string; repos?: string[]; archived?: boolean };

export type Desk = {
  hub: { api: Api; status: () => Status | null; events: () => HubEvent[] };
  wide: () => boolean;
  settings: { view: () => SettingsView | null; error: () => string; load: () => unknown; save: (patch: Record<string, unknown>) => unknown };
  /** `error` says why the list could not be read; null until the first answer. */
  projects: { list: () => Channel[]; error: () => string | null; load: () => unknown; unread: (c: Channel) => number; save: (slug: string | null, patch: ProjectPatch) => Promise<string | null> };
  skills: Skills;
  /** Opens a page on top of this one; back returns here. */
  open: (route: PageRoute) => void;
  back: () => void;
  /** The page on top ("channel" is the root page): a page below reads again what was changed over it. */
  top: () => string;
  openProject: (slug: string, tab?: ProjectTab) => void;
  openChat: () => void;
  /** Settings, at one of its sections. */
  openSettings: (section?: string) => void;
  /** Markdown, as messages show it; `report`: as a document does, where a single line break is only a wrapped line. */
  rich: (text: string, report?: boolean) => JSX.Element;
  /** An open card, answerable in place. */
  card: (event: HubEvent) => JSX.Element;
  /** Cards that wait for the owner, oldest first; `id` alone while its event has not arrived. */
  waiting: () => { id: string; question?: string; task?: string; event?: HubEvent }[];
  /** Answers a card by its id, as pressing one of its options does. */
  answer: (id: string, choice: string) => unknown;
  /** Answers on their way: `undo` takes one back while it is held (a few seconds), `resend` tries a failed one again. */
  sending: () => { id: string; text: string; failed: boolean }[];
  undo: (id: string) => unknown;
  resend: (id: string) => unknown;
  /** Bringing every machine to the latest code: how it is going, and asking for it (confirmed first). */
  fleetUpdate: { line: () => { text: string; busy: boolean; tone?: "ok" | "bad" | "muted" | (string & {}) } | null; run: () => void };
};
