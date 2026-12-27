// What the owner sends: a message or an answer reads as sent at once and leaves a few seconds later, so it can still be
// taken back. One for the whole session, whatever page it was said on.
import { cleanup, computed, effect, lifecycle, platform, signal, untracked } from "nsh";
import { Haptics } from "nsh/mobile";
import { saidTo } from "./answers";
import { modelNow, quickChat } from "./connect";
import { answeredIds, type Attachment, canAsk, canQuick, type HubEvent, ITEM_ID, sentAt } from "./hub";
import type { Hub } from "./look";
import { markSent, type Outgoing } from "./message";
import { clearNotification } from "./push";

const UNDO_MS = 5000;
/** An answer to a card by one of its options ("D-0041 A"), not words of the owner's. */
export const isAnswer = (o: { text: string; ref: string | null }) => (!o.ref || o.text.startsWith(`${o.ref} `)) && /^[DLP]-[A-Z]?\d{4,} \S+$/.test(o.text);

/** Taken back, it has something for the box it was written in. */
const returns = (o: Outgoing) => (!isAnswer(o) && !o.pressed) || o.files.length > 0;

export type Message = { text: string; run_model?: string; ref?: string | null; files?: Attachment[]; /** The project it is said in. */ channel?: string; /** The box it was written in, which gets it back. */ box?: string;
  /** "ask": it only asks, about a task. "do": it hands work over. */ mode?: HubEvent["mode"]; /** A line of Noob's that was pressed, not written: there is nothing to give back. */ pressed?: boolean };

/** Only something said in a conversation, which nothing has to be taken back from: it leaves at once, for the model the owner picked. What answers a card or hands over work can be taken back first. */
const talk = (m: Message) => m.mode === "ask" || (!m.mode && /^(?:$|project:)/.test(m.box ?? "") && !ITEM_ID.test(saidTo({ text: m.text, ref: m.ref ?? undefined })?.ref ?? ""));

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
      markSent(await hub.send(o.text, o.ref, o.files, o.box?.startsWith("task:"), id, o.channel, { ...(o.mode ? { mode: o.mode } : {}), ...(o.model ? { model: o.model } : {}), ...(o.run_model ? { run_model: o.run_model } : {}), ...(o.quick ? { quick: true } : {}) }));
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
    const s = untracked(hub.status), now = canAsk(s) && talk(m), model = now ? untracked(() => modelNow(s, hub.cfg.url, m.box)) : undefined;
    const quick = now && canQuick(s) && untracked(() => quickChat(hub.cfg.url, m.box));
    outbox.update((l) => [...l, { id, ts: sentAt(untracked(hub.events)), text: m.text, ref: m.ref ?? null, files: m.files ?? [], state: "held", channel: m.channel, box: m.box, mode: m.mode, run_model: m.run_model, pressed: m.pressed, ...(quick ? { quick: true } : {}), ...(model?.deep || model?.fast ? { model: model.id } : {}) }]);
    if (now) leaves(id);
    else holds.set(id, setTimeout(() => { holds.delete(id); leaves(id); }, UNDO_MS));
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
  const asEvent = (o: Outgoing): HubEvent => ({ id: o.id, ts: o.ts, from: "owner", kind: "owner", text: o.text, ref: o.ref ?? undefined, channel: o.channel, thread: o.box?.startsWith("task:"), mode: o.mode, model: o.model, run_model: o.run_model, quick: o.quick, attachments: o.files.length ? o.files.map((f) => f.preview) : undefined });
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
