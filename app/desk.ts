// What a page of the workbench gets from the app: the hub's data, the shared stores, and the way to other pages.
import type { JSX } from "nsh";
import { L } from "./i18n";
import type { Channel } from "./channels";
import type { HubEvent, SettingsView, Status } from "./hub";
import type { Api } from "./parts";
import type { Skills } from "./skills";
import type { IconName } from "./ui";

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

/** The pages the navigation and the pages themselves open. App.tsx adds the ones only it knows (settings). */
export type PageRoute =
  | { name: "projects" }
  | { name: "automations" }
  /** One automation; "" makes a new one. */
  | { name: "automation"; id: string }
  | { name: "skills" }
  /** One skill; "" makes a new one. */
  | { name: "skill"; id: string }
  | { name: "machines" }
  | { name: "host"; host: string }
  | { name: "knowledge" }
  | { name: "doc"; path: string }
  | { name: "tasks" }
  | { name: "reports" }
  | { name: "task"; id: string };

export type ProjectTab = "chat" | "tasks" | "about";
export type ProjectPatch = { name?: string; goal?: string; notes?: string; repos?: string[]; archived?: boolean };

export type Desk = {
  hub: { api: Api; status: () => Status | null; events: () => HubEvent[] };
  wide: () => boolean;
  settings: { view: () => SettingsView | null; error: () => string; load: () => unknown; save: (patch: Record<string, unknown>) => unknown };
  projects: { list: () => Channel[]; unread: (c: Channel) => number; save: (slug: string | null, patch: ProjectPatch) => Promise<string | null> };
  skills: Skills;
  /** Opens a page on top of this one; back returns here. */
  open: (route: PageRoute) => void;
  back: () => void;
  openProject: (slug: string, tab?: ProjectTab) => void;
  openChat: () => void;
  /** Settings, at one of its sections. */
  openSettings: (section?: string) => void;
  /** Markdown, as messages and reports show it. */
  rich: (text: string) => JSX.Element;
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
