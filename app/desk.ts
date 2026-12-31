// What a page gets from the app: the hub's data, the shared stores, and the way to other pages.
import type { JSX, Signal } from "nsh";
import type { Channel } from "./channels";
import type { Boxes } from "./composer";
import type { HubEvent } from "./hub";
import { L } from "./i18n";
import type { Ideas } from "./ideas-store";
import type { OnCall } from "./pages/idea-call";
import type { Hub } from "./look";
import type { Push } from "./push";
import type { FollowUps, MessageReads } from "./reads";
import type { Place, Route, Section } from "./route";
import type { Sender } from "./sender";
import type { Settings } from "./settings/store";
import type { Skills } from "./skills";
import type { Workspace } from "./workspace";
import type { IconName } from "./ui";
export * from "./route";

export const PLACES = (): [Place, string, IconName][] => [
  ["today", L("Today", "今天"), "today"],
  ["projects", L("Projects", "项目"), "project"],
  ["automations", L("Automations", "自动化"), "automation"],
  ["skills", "Skills", "skill"],
  ["knowledge", L("Knowledge", "知识库"), "knowledge"],
  ["machines", L("Machines", "执行节点"), "machine"],
  ["chat", L("Chat", "对话"), "chat"],
  ["ideas", L("Ideas", "想法"), "idea"],
];
export const placeName = (p: Place) => PLACES().find((x) => x[0] === p)?.[1] ?? L("Settings", "设置");

const clears: (() => void)[] = [];
let server = "";
/** For a page that keeps what is being written after it is left: `clear` drops it once another server is signed in to, which has skills, files and projects of its own under the same names. */
export const keepsWriting = (clear: () => void) => void clears.push(clear);
export const signedInTo = (url: string) => {
  if (url !== server) for (const clear of clears) clear();
  server = url;
};

export type ProjectPatch = { name?: string; goal?: string; notes?: string; repos?: string[]; archived?: boolean; due?: string };

export type Desk = {
  hub: Hub;
  /** The window has columns: the sidebar, a list, and what is picked in it. */
  wide: () => boolean;
  workspace: Workspace;
  settings: Settings;
  push: Push;
  /** `error` says why the list could not be read; null until the first answer. */
  projects: { list: () => Channel[]; error: () => string | null; load: () => unknown; unread: (c: Channel) => number; save: (slug: string | null, patch: ProjectPatch) => Promise<string | null> };
  skills: Skills;
  /** Talks to think something through, apart from the chat. */
  ideas: Ideas;
  /** The call that goes on, whatever page is open. */
  call: OnCall;
  reads: MessageReads;
  /** What the owner sends: messages and answers on their way. */
  sender: Sender;
  /** What finished work could go on with. */
  next: FollowUps;
  /** What is being written, one box per conversation: "" the main chat, "ask", "task:<id>", "card:<ref>", "project:<slug>". */
  boxes: Boxes;

  /** Opens a page on top of this one; back returns here. */
  open: (route: Route) => void;
  /** From a place's list: shows it in the last column in place of what is there; on a phone it opens on top. */
  pick: (route: Route) => void;
  /** It is what the last column shows, picked in the list. Never on a phone. */
  selected: (route: Route) => boolean;
  back: () => void;
  /** The page on top: a page below reads again what was changed over it. */
  top: () => Route;
  openPlace: (place: Place) => void;
  /** From outside the pages (a notification, the tray): a place, or a page of Today. */
  show: (route: Route) => void;
  /** A project, in its place. */
  openProject: (slug: string) => void;
  /** The conversation, at a message. */
  openChat: (at?: string) => void;
  /** Settings, at one of its sections. */
  openSettings: (section?: Section) => void;
  /** Hand over a job: the panel, with the words and the project already in it. */
  ask: (start?: { text?: string; project?: string }) => void;
  search: () => void;
  /** The keyboard shortcuts. */
  help: () => void;
  /** Reads a report over the page, or beside it if there is room. */
  read: (doc: { src: string; name: string; beside?: boolean }) => void;
  /** Markdown, as messages show it; `report`: as a document does, where a single line break is only a wrapped line. */
  rich: (text: string, report?: boolean, scale?: number) => JSX.Element;

  /** Cards that wait for the owner, oldest first; `id` alone while its event has not arrived. */
  waiting: () => Waiting[];
  /** How many things wait for the owner: cards, and changes to skills. */
  waits: () => number;
  /** The card's event as it stands now, answered or not. */
  card: (id: string) => HubEvent | undefined;
  /** The ids already answered, those on their way included. */
  answered: () => Set<string>;
  /** The card whose own message box is open ("other instructions"); R opens it. */
  replying: Signal<string | null>;
  /** Answers a card by its id, as pressing one of its options does. */
  answer: (id: string, choice: string) => unknown;
  /** Bringing every machine to the latest code: how it is going, and asking for it (confirmed first). */
  fleetUpdate: { line: () => { text: string; busy: boolean; tone?: "ok" | "bad" | "muted" | (string & {}) } | null; run: () => void };
  /** Before another session takes the place of this one: what is on its way leaves. False when something could not and the owner stays. */
  leave: () => Promise<boolean>;
  /** Restarts the app into its new version, after what is on its way has left. */
  restart: () => unknown;
  signIn: () => void;
  signOut: () => void;
};
export type Waiting = { id: string; question?: string; task?: string; kind?: string; event?: HubEvent };
