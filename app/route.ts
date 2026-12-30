// Where the owner can be: the places of the navigation and the pages. No runtime imports.
import type { HubEvent } from "./hub";

/** A question from a conversation that can reach further back than the main feed. */
export type CardSource = { event: HubEvent; answer: string | null };
/** The places of the navigation. A phone has tabs for the first three; the others are pages of its Noob tab. */
export type Place = "today" | "projects" | "automations" | "skills" | "knowledge" | "machines" | "chat" | "ideas" | "settings";
export type Tab = "today" | "projects" | "automations" | "noob";
export const tabOf = (p: Place): Tab => (p === "today" || p === "projects" || p === "automations" ? p : "noob");

/** The sections of Settings. */
export type Section = "notify" | "permissions" | "commands" | "mcp" | "claude" | "slack" | "discord" | "general" | "storage" | "advanced" | "version" | "account";

/** The pages. A place's own list is a page only on a phone, for the places under the Noob tab. */
export type Route =
  | { name: Place; /** Chat: the message to show. */ at?: string }
  /** A phone's Noob tab, before one of its places is opened. */
  | { name: "noob" }
  /** What waits for an answer: a decision, a menu, proposals, a sign-in. */
  | { name: "card"; id: string; source?: CardSource }
  /** A change to a skill that waits for the owner's word. */
  | { name: "change"; id: string; version?: number }
  | { name: "task"; id: string }
  /** `state`: the status it opens filtered by. */
  | { name: "tasks"; state?: string }
  /** `src`: the one being read, on a phone a page over the list. */
  | { name: "reports"; src?: string }
  | { name: "project"; slug: string }
  /** What is known about a project: its goal, notes, repositories, how it works. "" opens a new one. */
  | { name: "about"; slug: string }
  /** "" makes a new one. */
  | { name: "automation"; id: string }
  | { name: "skill"; id: string }
  | { name: "skill-versions"; id: string; version?: number }
  | { name: "doc"; path: string }
  | { name: "host"; host: string }
  | { name: "setting"; section: Section }
  /** One talk of Ideas, new under an id of its own. */
  | { name: "idea"; id: string; call?: Calls };
/** A page that opens with a call: at once, or after a press, for one that a link opened: no link may switch a microphone on. */
export type Calls = "now" | "ask";
export const sameRoute = (a: Route | undefined, b: Route | undefined) =>
  a?.name === "card" && b?.name === "card" ? a.id === b.id : JSON.stringify(a) === JSON.stringify(b);
