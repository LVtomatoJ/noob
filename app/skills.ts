// The skill library as the app sees it: the Hub's skill store (cloud/src/skills.ts), reloaded when a pushed status says its
// revision moved, never on a timer.
import { cleanup, effect, signal, untracked } from "nsh";
import type { Status } from "./hub";
import { L } from "./i18n";
import type { Api } from "./parts";
import { SHIPPED_SKILLS_ZH } from "./shipped-skills";

export type Skill = {
  id: string; /** The project it belongs to; "" for one every project can use. */ scope: string; name: string;
  status: "active" | "archived" | "proposed" | (string & {}); version: number; hash: string; locked: boolean;
  /** Who made the current version: shipped with Noob, the owner, or learned from work. */
  origin: "builtin" | "owner" | "learned" | "";
  description: string; updated?: string; by?: string; uses: number; last_used?: string;
  /** The version that waits for the owner, if any. */
  pending?: number;
};
/** A Chinese description to read: "当要…时用" and the English in brackets are there for the agent that chooses by it. */
function inChinese(said: string): string {
  if (!/^当.+?时(?:候)?用/.test(said)) return said;
  return said.replace(/^当(?:需要|要)?\s*/, "").replace(/\s*（[^（）]*）\s*/g, " ").replace(/(?<=[^\x00-\x7f]) (?=[^\x00-\x7f])| (?=[，。：；、])/g, "").replace(/\s*时(?:候)?用(?=[。：:，,；;]|$)/, "");
}
/** What a skill is for, to read. Its own description is what an agent chooses by; the ones Noob ships have it in English. */
export const skillSummary = (s: { description: string }): string => L("", SHIPPED_SKILLS_ZH[s.description] ?? "") || inChinese(s.description);
export type SkillFile = { path: string; text?: string; size: number; exec?: boolean };
export type SkillVersion = {
  version: number; state: "active" | "proposed" | "rejected" | "superseded" | (string & {}); origin: Skill["origin"]; description: string; hash: string;
  note: string; evidence: string[]; risk: { owner: boolean; reasons: string[] } | null; by: string; ts: string; prev?: number;
  /** How the runs that opened it ended. */
  outcomes: { done?: number; failed?: number; reopened?: number; blocked?: number };
  /** The change in one short sentence, by whoever proposed it. */
  headline?: string;
};
export type SkillUse = { version: number; task: string; host?: string; cli?: string; outcome: string; ts: string };
export type SkillLog = { ts: string; skill?: string; version: number; action: string; by: string; note?: string };
/** One skill in full; `files` are those of version `shown`. A proposal to remove a skill has no files. */
export type SkillDetail = Skill & { shown: number; files: SkillFile[]; versions: SkillVersion[]; recent: SkillUse[]; log: SkillLog[] };

export type PendingBrief = { version: number; headline?: string; note: string; ts: string; removal: boolean };
export type DetailReply = { ok: true; data: SkillDetail } | { ok: false; status: number; data: Record<string, any> };

export function createSkills(hub: { api: Api; status: () => Status | null }) {
  const list = signal<Skill[] | null>(null);
  const mode = signal<"review" | "auto">("review");
  const error = signal("");
  /** Short facts of each waiting change, read once per (skill, version) so the list can name what waits. */
  const pendingBriefs = signal<Record<string, PendingBrief>>({});
  const versionCache = new Map<string, Promise<DetailReply>>();
  /** Each skill as it was read last: its page opens with that while it asks again. */
  const seen = new Map<string, SkillDetail>();
  let rev = -1, generation = 0;
  const recordPending = (d: SkillDetail) => {
    const p = d.versions.find((v) => v.state === "proposed");
    if (!p) return;
    const prev = untracked(pendingBriefs)[d.id];
    const next: PendingBrief = { version: p.version, headline: p.headline, note: p.note, ts: p.ts, removal: !p.hash };
    if (prev && prev.version === next.version && prev.headline === next.headline && prev.note === next.note && prev.ts === next.ts && prev.removal === next.removal) return;
    pendingBriefs.update((m) => ({ ...m, [d.id]: next }));
  };
  const remember = (d: SkillDetail) => {
    versionCache.set(`${d.id}@${d.shown}`, Promise.resolve({ ok: true, data: d }));
    seen.set(d.id, d);
    recordPending(d);
  };
  const readVersion = (id: string, version: number): Promise<DetailReply> => {
    const key = `${id}@${version}`, known = versionCache.get(key);
    if (known) return known;
    const asked = hub.api("GET", `/api/skills/get?id=${encodeURIComponent(id)}&version=${version}`).then((r): DetailReply => {
      if (r.ok) { const d = r.data as SkillDetail; recordPending(d); return { ok: true, data: d }; }
      versionCache.delete(key);
      return { ok: false, status: r.status, data: r.data };
    });
    versionCache.set(key, asked);
    return asked;
  };
  const peek = (id: string, version: number) => {
    if (untracked(pendingBriefs)[id]?.version === version) return;
    void readVersion(id, version);
  };
  const load = async () => {
    const mine = ++generation;
    const r = await hub.api("GET", "/api/skills");
    if (mine !== generation) return;
    if (!r.ok || !Array.isArray(r.data.skills)) { error.set(r.status === 404 ? "old" : r.status ? String(r.status) : "offline"); return; }
    error.set("");
    rev = Number(r.data.rev);
    mode.set(r.data.mode === "auto" ? "auto" : "review");
    list.set(r.data.skills as Skill[]);
  };
  // a page asks for the first load; after that the pushed revision says when to read again
  effect(() => { const now = hub.status()?.skills?.rev; if (now !== undefined && now !== rev && untracked(list)) void load(); });
  cleanup(() => { generation++; });
  return {
    list, mode, error, load, pendingBriefs, remember, readVersion, peek, seen: (id: string) => seen.get(id),
    open: () => { if (!untracked(list)) void load(); },
    /** Changes waiting for the owner, from the status every client is pushed (0 on an older server). */
    pending: () => hub.status()?.skills?.pending ?? 0,
    detail: (id: string, version?: number) => hub.api("GET", `/api/skills/get?id=${encodeURIComponent(id)}${version ? `&version=${version}` : ""}`),
    /** The newest changes across all skills, newest first. */
    log: () => hub.api("GET", "/api/skills/log"),
    /** An owner's action on the store (save, publish, reject, rollback, archive, restore, lock, mode), then a fresh list; also when it was refused because the store had moved on. */
    act: async (action: string, body: Record<string, unknown>) => { const r = await hub.api("POST", `/api/skills/${action}`, body); if (r.ok || r.status === 409) await load(); return r; },
  };
}
export type Skills = ReturnType<typeof createSkills>;
