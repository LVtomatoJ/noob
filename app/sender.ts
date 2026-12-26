// What the owner sends: a message or an answer reads as sent at once and leaves a few seconds later, so it can still be
// taken back. One for the whole session, whatever page it was said on.
import { cleanup, computed, effect, lifecycle, signal, untracked } from "nsh";
import { answeredIds, type Attachment, type HubEvent, sentAt } from "./hub";
import type { Hub } from "./look";
import { markSent, type Outgoing } from "./message";
import { clearNotification } from "./push";

const UNDO_MS = 5000;
/** An answer to a card by one of its options ("D-0041 A"), not words of the owner's. */
export const isAnswer = (o: { text: string; ref: string | null }) => (!o.ref || o.text.startsWith(`${o.ref} `)) && /^[DLP]-[A-Z]?\d{4,} \S+$/.test(o.text);

export type Message = { text: string; ref?: string | null; files?: Attachment[]; /** The project it is said in. */ channel?: string; /** The box it was written in, which gets it back. */ box?: string };

export function createSender(hub: Hub, putBack: (o: Outgoing) => void) {
  const outbox = signal<Outgoing[]>([]);
  /** Left, but not yet back from the hub as an event. */
  const delivered = signal<Outgoing[]>([]);
  const holds = new Map<string, ReturnType<typeof setTimeout>>();
  /** The requests on their way. */
  const going = new Set<Promise<void>>();
  cleanup(() => void flush()); // it reads as sent: whoever leaves this server does not take it back

  // The server can accept a message even when the POST response is lost (e.g. iOS suspends the app). A streamed or
  // replayed event is also a delivery receipt.
  effect(() => {
    const receipts = new Set(hub.events().filter((e) => e.kind === "owner").map((e) => e.client_id));
    const pending = untracked(outbox), left = pending.filter((o) => !receipts.has(o.id));
    if (left.length !== pending.length) outbox.set(left);
  });

  function deliver(id: string) {
    const sent = post(id).finally(() => going.delete(sent));
    going.add(sent);
  }
  async function post(id: string) {
    const o = untracked(outbox).find((x) => x.id === id);
    if (!o || o.state === "sending") return;
    outbox.update((l) => l.map((x) => (x.id === id ? { ...x, state: "sending" } : x)));
    try {
      markSent(await hub.send(o.text, o.ref, o.files, o.box?.startsWith("task:"), id, o.channel));
      delivered.update((d) => [...d.slice(-50), o]);
      outbox.update((l) => l.filter((x) => x.id !== id));
    } catch {
      outbox.update((l) => l.map((x) => (x.id === id ? { ...x, state: "failed" } : x)));
    }
  }
  /** What looks sent leaves now: the app goes to the background, restarts into an update, or leaves this server. False
   *  when some of it could not: the note about it says so. */
  async function flush() {
    for (const [id, hold] of holds) { clearTimeout(hold); holds.delete(id); deliver(id); }
    const ids = untracked(outbox).filter((o) => o.state === "sending").map((o) => o.id);
    await Promise.all(going);
    return !untracked(outbox).some((o) => ids.includes(o.id));
  }
  effect(() => { if (lifecycle() !== "active") void flush(); });

  function send(m: Message): string {
    const id = `local:${crypto.randomUUID()}`;
    outbox.update((l) => [...l, { id, ts: sentAt(untracked(hub.events)), text: m.text, ref: m.ref ?? null, files: m.files ?? [], state: "held", channel: m.channel, box: m.box }]);
    holds.set(id, setTimeout(() => { holds.delete(id); deliver(id); }, UNDO_MS));
    return id;
  }
  /** Takes back one that has not left (the latest without an id) or could not: its words return to the box they were written in. */
  function undo(id?: string): boolean {
    const o = id ? untracked(outbox).find((x) => x.id === id) : untracked(outbox).findLast((x) => x.state === "held");
    if (!o || !(holds.has(o.id) || o.state === "failed")) return false;
    clearTimeout(holds.get(o.id));
    holds.delete(o.id);
    outbox.update((l) => l.filter((x) => x.id !== o.id));
    if (!isAnswer(o) || o.files.length) putBack(o);
    return true;
  }
  const asEvent = (o: Outgoing): HubEvent => ({ id: o.id, ts: o.ts, from: "owner", kind: "owner", text: o.text, ref: o.ref ?? undefined, channel: o.channel, thread: o.box?.startsWith("task:"), attachments: o.files.length ? o.files.map((f) => f.preview) : undefined });
  return {
    outbox, send, undo, flush,
    resend: deliver,
    /** Gives up on one that could not be sent. */
    drop: (id: string) => outbox.update((l) => l.filter((x) => x.id !== id)),
    /** Those on their way, as the events they will be. */
    events: computed(() => outbox().map(asEvent)),
    answer: (ref: string, choice: string) => { clearNotification(ref); return send({ text: `${ref} ${choice}` }); },
    answered: computed(() => answeredIds([...hub.events(), ...[...outbox(), ...delivered()].map(asEvent)])),
    /** What a short note may say about it: the last that failed, else the last that can still be taken back. */
    last: computed(() => outbox().findLast((o) => o.state === "failed") ?? outbox().findLast((o) => o.state === "held")),
  };
}
export type Sender = ReturnType<typeof createSender>;
