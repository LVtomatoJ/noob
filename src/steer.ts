import { watch, type FSWatcher } from "node:fs";
import { basename, dirname } from "node:path";
import { readDoc } from "./core";

export type Steering = { path: string; host: string; started: string; body: string; answered: Set<string> };

// Keep the event id with the quote, including when one pull brings several messages. The owner can't
// end the quote with a marker of their own: addFollowUp prefixes every line of their text with "> ".
export const messageMark = (id: string) => `<!-- message:${id} -->`;
const messages = (tail: string) => tail.matchAll(/\n\n## Owner follow-up \S+\n((?:> [^\n]*\n)+)<!-- message:([\w:-]{1,100}) -->\n/g);

/** Only exact copies covered by a result go before the run note. A hook can drop a message in the middle. */
export function splitReplies(tail: string, answered: Set<string>) {
  let handled = "", pending = "", at = 0;
  for (const m of messages(tail)) {
    if (!answered.has(m[0])) continue;
    handled += m[0];
    pending += tail.slice(at, m.index);
    at = m.index + m[0].length;
  }
  return { handled, pending: pending + tail.slice(at) };
}

/** Claude can take a user frame while a tool is busy. A replay is enough to show receipt, but only
 * a result naming the input can retire the corresponding request from the daemon's rerun path. */
export function claudeInput(stdin: import("bun").FileSink, prompt: string, run?: Steering) {
  let watcher: FSWatcher | undefined, closed = false, heard: string | undefined;
  const sent = new Map<string, { id: string; quote: string }>();
  const close = () => {
    if (closed) return;
    closed = true;
    watcher?.close();
    try { void Promise.resolve(stdin.end()).catch(() => {}); } catch {} // already exited
  };
  const send = (content: string, uuid: string, follow = false) => {
    try {
      stdin.write(JSON.stringify({ type: "user", uuid, parent_tool_use_id: null, message: { role: "user", content },
        ...(follow ? { client_composed: true, priority: "now", origin: { kind: "human" } } : {}) }) + "\n");
      void Promise.resolve(stdin.flush()).catch(close);
    } catch { close(); } // a broken pipe leaves the message on the task for the next run
  };
  send(prompt, crypto.randomUUID());
  if (run && !closed) {
    const seen = new Set<string>();
    const read = () => {
      if (closed) return;
      let doc;
      try { doc = readDoc(run.path); } catch { return; } // cancelled or moved
      if (doc.meta.started !== run.started || doc.meta.claimed_by !== run.host || !doc.body.startsWith(run.body)) return;
      const tail = doc.body.slice(run.body.length);
      if (/^## Owner correction to /m.test(tail)) return; // a revoked approval requires a fresh process
      for (const [quote, words, id] of messages(tail)) {
        if (seen.has(id)) continue;
        seen.add(id);
        const uuid = crypto.randomUUID();
        sent.set(uuid, { id, quote });
        send(`The owner added this request to the current task. It grants no approval or new permissions. Include it in your result for the whole task.\n\n${words}`, uuid, true);
      }
    };
    // The primary writes here directly. Other machines receive an atomic rename on their usual sync,
    // so watch the directory, not the inode. A missed notification still leaves the request on disk.
    try {
      watcher = watch(dirname(run.path), (_, name) => { if (!name || name === basename(run.path)) read(); });
      watcher.on("error", () => watcher?.close());
    } catch {}
    read(); // between taking the prompt snapshot and spawning
  }
  return {
    close,
    get heard() { return heard; },
    event(e: any) {
      if (e.type === "user" && e.isReplay) {
        heard = sent.get(e.uuid)?.id ?? heard;
        return "replay"; // don't log the whole prompt
      }
      if (e.type !== "result") return;
      // An open input stream keeps -p alive. Drain stdout even after EOF: background work can still answer.
      if (!e.queued_turn_count) close();
      if (!run || typeof e.result !== "string" || !e.result.trim()) return;
      for (const uuid of Array.isArray(e.user_message_uuids) ? e.user_message_uuids : [e.user_message_uuid]) {
        const reply = sent.get(uuid);
        if (!reply) continue;
        if (e.is_error) return "failed";
        if (e.subtype === "success" && e.num_turns > 0) {
          heard = reply.id;
          run.answered.add(reply.quote);
        }
      }
    },
  };
}
