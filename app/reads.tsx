// What the owner has read, and the projects' own conversations.
import { signal, Storage, untracked, computed, effect, cleanup } from "nsh";
import { saidTo, settles } from "./answers";
import { type Channel, sortChannels, channelDigest } from "./channels";
import { KEYS } from "./connect";
import { type ProjectPatch } from "./desk";
import type { Sender } from "./sender";
import { type FollowUp, followUps } from "./today";
import { answeredIds, type HubEvent, isAsk, isHub, loginOpen, merge } from "./hub";
import { type Hub } from "./look";
import { failure } from "./parts";
import { type MessageReadState as ReadState, markRead, unreadEvents, toggleMessageRead } from "./read";

export const HISTORY_PAGE = 50;

/** The server's receipt for an answer (`notify` in src/cli.ts). */
const isReceipt = (e: HubEvent) => e.kind === "notice" && isHub(e.from)
  && /^(?:Got [DLP]-\S+: .+ — task requeued|收到 [DLP]-[^\s：]+：.+ — 任务已重新排队|Saved your choices for \S+\.|已保存你对 \S+ 的选择。|Skipped [DLP]-\S+|已跳过 [DLP]-\S+。|Ignored [DLP]-\S+: .+|已忽略 [DLP]-[^\s：]+：.+)$/s.test(e.text.trim());

/** The receipts for what the owner answered in the app: the card says it already. One for an answer given in Slack, or by the assistant, is all that tells it. */
export function receipts(events: HubEvent[]): Set<string> {
  const lists = new Set(events.filter((e) => e.items?.length).map((e) => e.ref)), given = new Set<string>(), over = new Set<string>();
  for (const e of events) {
    const a = e.kind === "owner" ? saidTo(e) : null;
    if (a && settles(a.ref, lists.has(a.ref), a.said)) given.add(a.ref);
    else if (isAsk(e)) given.delete(e.ref!); // a card asked again shows no earlier answer
    else if (isReceipt(e) && given.has(e.text.match(/[DLP]-[A-Z]?\d{4,}/)?.[0] ?? "")) over.add(e.id);
  }
  return over;
}

/** How long a card may be missing from the hub's list of open ones before it counts as settled: a new one may be here before that list is. */
const SETTLED_MS = 120_000;
/** The cards among these that wait no longer: answered (`done`), or no longer on the hub's list. Sign-ins are never on it. */
export function settledIds(hub: Hub, events: HubEvent[], done: Iterable<string>): Set<string> {
  const over = new Set(done), s = hub.status(), open = s && new Set(s.decisions.map((x) => x.id));
  for (const e of events) if (isAsk(e) && (e.kind === "login" ? !loginOpen(e, s, hub.events()) : open && Date.now() - Date.parse(e.ts) > SETTLED_MS && !open.has(e.ref!))) over.add(e.ref!);
  return over;
}

/** One event read record, shared by all views on this device. The old chat watermark migrates once. */
export function createMessageReads(hub: Hub) {
  const state = signal<ReadState>({ through: "", ids: [], marked: [] });
  const loaded = signal(false);
  const key = `hub.read:${hub.cfg.url}`;
  let saving = Promise.resolve();
  Promise.all([Storage.getItem(key), Storage.getItem(KEYS.seen), Storage.getItem("hub.markedUnread")]).then(([raw, old, marked]) => {
    let next: ReadState = { through: old ?? "", ids: [], marked: [] };
    try { const marks = JSON.parse(marked ?? "[]"); if (Array.isArray(marks)) next.marked = marks.filter((v: unknown) => typeof v === "string"); } catch {}
    try { const j = JSON.parse(raw ?? "null"); if (j && typeof j.through === "string" && Array.isArray(j.ids)) next = { through: j.through, ids: j.ids.filter((id: unknown) => typeof id === "string"), marked: Array.isArray(j.marked) ? j.marked.filter((v: unknown) => typeof v === "string") : next.marked }; } catch {}
    state.set(next); loaded.set(true);
  });
  const persist = (next: ReadState) => { state.set(next); saving = saving.then(async () => { await Storage.setItem(key, JSON.stringify(next)); await Storage.setItem("hub.markedUnread", JSON.stringify(next.marked ?? [])); }).catch(() => {}); };
  const read = (events: HubEvent[], explicit = false) => {
    if (!untracked(loaded)) return;
    const old = untracked(state);
    const marks = explicit ? (old.marked ?? []).filter((id) => !events.some((e) => e.id === id)) : old.marked;
    const base = marks?.length !== old.marked?.length ? { ...old, marked: marks } : old;
    const next = markRead(base, events);
    if (next !== old) persist(next);
  };
  // what is dealt with is not news: a settled card, a receipt
  const unread = computed(() => {
    if (!loaded()) return [];
    const all = hub.events(), over = settledIds(hub, all, answeredIds(all)), noted = receipts(all), marked = state().marked ?? [];
    return unreadEvents(all, state()).filter((e) => marked.includes(e.id) || !(noted.has(e.id) || (isAsk(e) && over.has(e.ref!))));
  });
  // the main chat's own: what was said inside a channel is counted on that channel only
  const main = computed(() => unread().filter((e) => !e.channel));
  return { loaded, state, read, unread, main,
    ref: (id: string) => read(untracked(hub.events).filter((e) => e.ref === id), true),
    toggle: (e: HubEvent) => persist(toggleMessageRead(untracked(state), e)),
    all: () => persist({ through: untracked(hub.events).reduce((ts, e) => e.ts > ts ? e.ts : ts, untracked(state).through), ids: [], marked: [] }),
  };
}
export type MessageReads = ReturnType<typeof createMessageReads>;

/** What finished work could go on with, on Today. One that was put away stays away on this device. */
export function createFollowUps(hub: Hub, sender: Sender) {
  const key = `hub.putAway:${hub.cfg.url}`, gone = signal<string[]>([]), loaded = signal(false);
  void Storage.getItem(key).then((v) => { try { const ids = JSON.parse(v ?? "[]"); if (Array.isArray(ids)) gone.set(ids); } catch { /* none */ } }).finally(() => loaded.set(true));
  return {
    list: computed(() => (loaded() ? followUps(merge(hub.events(), sender.events()), hub.status(), new Set(gone())) : [])),
    putAway: (f: FollowUp) => { gone.update((l) => [...l.slice(-50), f.id]); void Storage.setItem(key, JSON.stringify(untracked(gone))); },
    go: (f: FollowUp) => sender.send({ text: f.line, ref: f.task.id, box: `task:${f.task.id}`, mode: "do", pressed: true }),
  };
}
export type FollowUps = ReturnType<typeof createFollowUps>;

/** Channel snapshots refresh from pushed task/channel revisions, never on a timer. */
export function createChannels(hub: Hub, reads: MessageReads) {
  const list = signal<Channel[]>([]);
  /** Why the list could not be read; null until the first answer, so an unread list is not taken for an empty one. */
  const error = signal<string | null>(null);
  /** The list as the server last gave it, and the edits it took that the primary has not written yet, by project and field: what stood there and what was saved. */
  let server: Channel[] = [];
  const sent: Record<string, Record<string, [string, unknown]>> = {};
  const field = (c: Channel, k: string) => String((c as Record<string, unknown>)[k] ?? "");
  let generation = 0;
  const load = async () => {
    const mine = ++generation;
    const r = await hub.api("GET", "/api/channels");
    if (mine !== generation) return;
    error.set(r.ok ? "" : failure(r));
    if (!r.ok || !Array.isArray(r.data.channels)) return;
    server = r.data.channels as Channel[];
    // an edit is over once the server's value moves, not once it is the same: the server trims what it stores
    for (const c of server) for (const [k, [was]] of Object.entries(sent[c.slug] ?? {})) if (field(c, k) !== was) delete sent[c.slug][k];
    list.set(sortChannels(server.map((c) => ({ ...c, ...Object.fromEntries(Object.entries(sent[c.slug] ?? {}).map(([k, [, now]]) => [k, now])) }))));
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  let revision = "";
  let loadedOnce = false;
  effect(() => {
    const st = hub.status();
    if (!st) {
      if (!loadedOnce) {
        loadedOnce = true;
        void load();
      }
      return;
    }
    const next = JSON.stringify([st.channels_revision, st.tasks, st.decisions, st.recent?.map((t) => [t.id, t.updated])]);
    if (!revision) {
      revision = next;
      // Initial status arrived: skip a second GET /api/channels when the mount fetch already started (unless it failed).
      if (!loadedOnce || untracked(error)) {
        loadedOnce = true;
        clearTimeout(timer); timer = setTimeout(() => void load(), 150);
      }
      return;
    }
    if (next === revision) return;
    revision = next;
    clearTimeout(timer); timer = setTimeout(() => void load(), 150);
  });
  cleanup(() => { clearTimeout(timer); generation++; });
  return {
    list, load, error, reads,
    unread: (c: Channel) => {
      const refs = new Set(c.refs ?? c.items.filter((i) => i.kind !== "report").map((i) => i.id));
      // the same messages the channel shows, so opening it clears exactly what was counted
      return channelDigest(reads.unread(), [...refs], c.slug, Infinity).length;
    },
    /** Saves an edit, or opens a project without a slug. Its slug, or null when it could not be saved. */
    async save(slug: string | null, patch: ProjectPatch): Promise<string | null> {
      generation++;
      const r = await hub.api("POST", "/api/channels", { ...(slug ? { slug } : {}), ...patch });
      // a server from before project notes and repositories drops them, answers ok and names no slug
      if (!r.ok || (!r.data.slug && Object.keys(patch).some((k) => k !== "goal" && k !== "archived"))) return null;
      const id = slug ?? String(r.data.slug), { archived, ...rest } = patch;
      const now = new Date().toISOString();
      const old: Channel = untracked(list).find((c) => c.slug === id) ?? { slug: id, name: id, goal: "", status: "active", created: now, last_activity: now, stale: false, count: 0, items: [] };
      const edit: Partial<Channel> = { ...rest, ...(archived !== undefined ? { status: archived ? "archived" : "active" } : {}) };
      const said = server.find((c) => c.slug === id);
      if (said) for (const [k, v] of Object.entries(edit)) if (String(v ?? "") !== field(said, k)) (sent[id] ??= {})[k] = [field(said, k), v]; else delete sent[id]?.[k];
      list.set(sortChannels([...untracked(list).filter((c) => c.slug !== id), { ...old, ...edit }]));
      return id;
    },
  };
}
