// What the owner sends: a message or an answer reads as sent at once and leaves a few seconds later, so it can still be
// taken back. One for the whole session, whatever page it was said on.
import { cleanup, computed, effect, lifecycle, platform, signal, untracked } from "nsh";
import { Haptics } from "nsh/mobile";
import { answeredIds, type Attachment, type HubEvent, sentAt } from "./hub";
import type { Hub } from "./look";
import { markSent, type Outgoing } from "./message";
import { clearNotification } from "./push";

const UNDO_MS = 5000;
/** An answer to a card by one of its options ("D-0041 A"), not words of the owner's. */
export const isAnswer = (o: { text: string; ref: string | null }) => (!o.ref || o.text.startsWith(`${o.ref} `)) && /^[DLP]-[A-Z]?\d{4,} \S+$/.test(o.text);

/** Taken back, it has something for the box it was written in. */
const returns = (o: Outgoing) => !isAnswer(o) || o.files.length > 0;

export type Message = { text: string; ref?: string | null; files?: Attachment[]; /** The project it is said in. */ channel?: string; /** The box it was written in, which gets it back. */ box?: string };

export function createSender(hub: Hub, putBack: (o: Outgoing) => void) {
  const outbox = signal<Outgoing[]>([]);
  /** Left, but not yet back from the hub as an event. */
  const delivered = signal<Outgoing[]>([]);
  const holds = new Map<string, ReturnType<typeof setTimeout>>();
  /** On their way now. */
  const going = new Set<Promise<void>>();
  cleanup(() => { for (const t of holds.values()) clearTimeout(t); });

  // The server can accept a message even when the POST response is lost (e.g. iOS suspends the app). A streamed or
  // replayed event is also a delivery receipt.
  effect(() => {
    const receipts = new Set(hub.events().filter((e) => e.kind === "owner").map((e) => e.client_id));
    const pending = untracked(outbox), left = pending.filter((o) => !receipts.has(o.id));
    if (left.length !== pending.length) outbox.set(left);
  });

  async function deliver(id: string) {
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
  const leaves = (id: string) => { const p: Promise<void> = deliver(id).finally(() => going.delete(p)); going.add(p); };
  /** What looks sent leaves now: the app goes to the background, or this session ends. Waits for what is on its way too. */
  const flush = () => { for (const [id, hold] of holds) { clearTimeout(hold); leaves(id); } holds.clear(); return Promise.all(going); };
  effect(() => { if (lifecycle() !== "active") void flush(); });

  function send(m: Message): string {
    const id = `local:${crypto.randomUUID()}`;
    outbox.update((l) => [...l, { id, ts: sentAt(untracked(hub.events)), text: m.text, ref: m.ref ?? null, files: m.files ?? [], state: "held", channel: m.channel, box: m.box }]);
    holds.set(id, setTimeout(() => { holds.delete(id); leaves(id); }, UNDO_MS));
    return id;
  }
  /** Takes back one that has not left (the latest without an id) or could not: its words return to the box they were written in. */
  function undo(id?: string): boolean {
    const o = id ? untracked(outbox).find((x) => x.id === id) : untracked(outbox).findLast((x) => x.state === "held");
    if (!o || !(holds.has(o.id) || o.state === "failed")) return false;
    clearTimeout(holds.get(o.id));
    holds.delete(o.id);
    outbox.update((l) => l.filter((x) => x.id !== o.id));
    if (returns(o)) putBack(o);
    return true;
  }
  const asEvent = (o: Outgoing): HubEvent => ({ id: o.id, ts: o.ts, from: "owner", kind: "owner", text: o.text, ref: o.ref ?? undefined, channel: o.channel, thread: o.box?.startsWith("task:"), attachments: o.files.length ? o.files.map((f) => f.preview) : undefined });
  return {
    outbox, send, undo, flush,
    resend: leaves,
    /** The session ends: what has not left stays here no longer. The result is what has words or files to give back; a card that was answered just waits again. */
    rest: () => { const left = untracked(outbox); for (const t of holds.values()) clearTimeout(t); holds.clear(); outbox.set([]); return left.filter(returns); },
    /** Those on their way, as the events they will be. */
    events: computed(() => outbox().map(asEvent)),
    answer: (ref: string, choice: string) => { clearNotification(ref); if (platform.os === "ios") Haptics.notification("success"); return send({ text: `${ref} ${choice}` }); },
    answered: computed(() => answeredIds([...hub.events(), ...[...outbox(), ...delivered()].map(asEvent)])),
    /** What a short note may say about it: the last that can still be taken back, which is a matter of seconds, else the last that failed. */
    last: computed(() => outbox().findLast((o) => o.state === "held") ?? outbox().findLast((o) => o.state === "failed")),
  };
}
export type Sender = ReturnType<typeof createSender>;
