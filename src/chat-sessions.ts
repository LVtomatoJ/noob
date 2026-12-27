// A CLI can stay open between owner messages. A tool loop, its permissions, fallback
// chain and progress listener belong to exactly one message. Only idle CLIs go here.
export type ModelProgress = (stage: "fallback" | "responding", nextModel?: string) => void;
export type ChatConnection = {
  /** One-shot CLIs must send prior context again on every invocation. */
  historyOnly?: boolean;
  send(text: string, progress?: ModelProgress): Promise<string>;
  close(): void;
  alive?(): boolean;
};

type History = { message: string; events: { id: string; re?: string }[] };
type Snapshot = { sections: bigint[]; message?: string; events: Set<string> };
type Entry = {
  identity: string;
  connection: ChatConnection;
  messages: number;
  chars: number;
  snapshot?: Snapshot;
  tasks: Map<string, { path: string; stamp?: string }>;
};
type Idle = Entry & { timer: ReturnType<typeof setTimeout>; expires: number };
const LIMITS = { idleMs: 5 * 60_000, capacity: 4, messages: 12, chars: 96_000 };

/** One slot per conversation, never per model. An account/model switch evicts the old slot
 * even if the owner immediately switches back. The queue serializes requests for that slot. */
export class ChatSessions {
  private idle = new Map<string, Idle>();
  private generation = 0;
  private limits: typeof LIMITS;
  constructor(limits: Partial<typeof LIMITS> = {}) { this.limits = { ...LIMITS, ...limits }; }

  private take(key: string) {
    const entry = this.idle.get(key);
    if (entry) {
      clearTimeout(entry.timer);
      this.idle.delete(key);
    }
    return entry;
  }
  forget(key: string) { this.take(key)?.connection.close(); }
  clear() {
    this.generation++;
    for (const key of this.idle.keys()) this.forget(key);
  }

  turn(key: string, scope: string, history?: History) {
    const generation = this.generation;
    let previous = this.take(key);
    // The owner cleared the chat, or the preceding exchange has fallen outside the visible window.
    const last = previous?.snapshot?.message;
    if (last && !history?.events.some(e => e.id === last)) {
      previous?.connection.close();
      previous = undefined;
    }
    return new ChatTurn(scope, previous, history, (entry) => {
      const { capacity, messages, chars, idleMs } = this.limits;
      // Bound repeated input cost more tightly when each call replays the whole transcript.
      const replayLimit = entry.connection.historyOnly && (entry.messages >= 4 || entry.chars >= 32_000);
      if (generation !== this.generation || entry.messages >= messages || entry.chars >= chars ||
          replayLimit || entry.tasks.size > 32 || capacity < 1 || idleMs <= 0 || entry.connection.alive?.() === false) {
        entry.connection.close();
        return;
      }
      this.forget(key);
      while (this.idle.size >= capacity) this.forget(this.idle.keys().next().value!);
      const timer = setTimeout(() => { if (this.idle.get(key)?.timer === timer) this.forget(key); }, idleMs);
      timer.unref();
      this.idle.set(key, { ...entry, timer, expires: Date.now() + idleMs });
    });
  }
}

export class ChatTurn {
  private active?: Entry;
  private snapshot?: Snapshot;
  private continuation?: string;
  continuity: "fresh" | "process" | "history" = "fresh";
  constructor(private scope: string, private previous: Idle | undefined, private history: History | undefined, private park: (entry: Entry) => void) {}

  /** Always prepare the full prompt for a new CLI or a fallback. Only a matching live
   * connection gets the changes since its last answer. No text matching or prediction. */
  context(sections: string[], chat: string[], stamp: (path: string) => string | undefined, render: (changes: string[], updates: string[]) => string) {
    const { events, message } = this.history ?? { events: [] };
    const hashes = sections.map(s => Bun.hash(s));
    this.snapshot = { sections: hashes, message, events: new Set(events.map(e => e.id)) };
    const prior = this.previous, old = prior?.snapshot;
    if (!prior || !old) return;
    const changes = sections.filter((_, i) => hashes[i] !== old.sections[i]);
    for (const [id, task] of prior.tasks) {
      if (!task.stamp || stamp(task.path) !== task.stamp)
        changes.push(`${id} changed since the last get_task. Its previous details are stale. Use get_task again if needed.`);
    }
    const updates = chat.filter((_, index) => {
      const e = events[index];
      return !e || (!old.events.has(e.id) && e.id !== old.message && (!e.re || e.re !== old.message));
    });
    this.continuation = render(changes, updates);
  }

  trackTask(id: string, path: string, stamp?: string) {
    this.active?.tasks.set(id, { path, stamp });
  }

  async open(route: string, create: () => Promise<ChatConnection>): Promise<ChatConnection> {
    const identity = JSON.stringify([this.scope, route]);
    const old = this.previous;
    this.previous = undefined;
    if (old && old.identity === identity && old.expires > Date.now() && old.connection.alive?.() !== false) {
      this.active = old;
      this.continuity = old.connection.historyOnly ? "history" : "process";
    } else {
      old?.connection.close();
      this.active = { identity, connection: await create(), messages: 0, chars: 0, tasks: new Map() };
    }
    const entry = this.active;
    entry.snapshot = this.snapshot;
    let first = true;
    return {
      send: async (text, progress) => {
        const resuming = first && this.continuity !== "fresh";
        first = false;
        let input = resuming && this.continuation ? this.continuation : text;
        let answer: string;
        try {
          answer = await entry.connection.send(input, progress);
        } catch (err) {
          // A spare can disappear between the liveness check and the first read. Nothing
          // has run in Noob yet. Auth, quota and timeout errors still go to normal failover.
          const code = (err as NodeJS.ErrnoException)?.code;
          if (!resuming || this.continuity !== "process" || this.active !== entry ||
              (code !== "EPIPE" && code !== "ERR_STREAM_DESTROYED" && code !== "CHAT_EOF")) throw err;
          entry.connection.close();
          entry.connection = await create();
          if (this.active !== entry) {
            entry.connection.close();
            throw new Error("closed");
          }
          entry.tasks.clear();
          entry.messages = entry.chars = 0;
          this.continuity = "fresh";
          input = text;
          answer = await entry.connection.send(input, progress);
        }
        entry.chars += input.length + answer.length;
        return answer;
      },
      close: () => {
        if (this.active === entry) {
          this.active = undefined;
          entry.connection.close();
        }
      },
    };
  }

  /** A failed account is closed by the fallback layer. Never retain its replacement,
   * an unfinished reply, or a turn that tried to change owner data. */
  finish(keep: boolean) {
    this.previous?.connection.close();
    this.previous = undefined;
    const entry = this.active;
    this.active = undefined;
    if (!entry) return;
    if (!keep) return entry.connection.close();
    entry.messages++;
    this.park(entry);
  }
}
