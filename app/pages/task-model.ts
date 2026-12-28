// The status knows what is happening now. Only the task itself has the earlier conversation, runs and log.
import { cleanup, computed, effect, lifecycle, signal, untracked } from "nsh";
import { isQuestion } from "../answers";
import { isProof, readBlocks } from "../blocks";
import type { Desk } from "../desk";
import { attachmentKey, isImage } from "../files";
import {
  answeredIds, answerOf, asksOf, type Attachment, canAsk, choicesOf, type HubEvent, isAsk, isHub, isVideo, merge, taskConversation, type TaskInfo,
} from "../hub";
import { L } from "../i18n";
import { answerText, askLine, IGNORE, optionName, optionWords, shortGitHubRefs } from "../message";
import type { Effort } from "../models";
import { failure } from "../parts";
import { settledIds } from "../reads";
import { Frame } from "../ui";

type Detail = TaskInfo & { events?: HubEvent[]; decisions?: string[] };
type Action = "cancel" | "retry" | "restore";

/** A tool's bare name in the log ("exec"): the line after it has the command. */
const BARE = /^(exec|bash|shell|local_shell|command|ToolSearch\b.*)$/i;

export function taskModel(d: Desk, id: string) {
  const frame = Frame(), hub = d.hub, box = `task:${id}`;
  const detail = signal<Detail | null>(null), error = signal(""), sending = signal(false), note = signal("");
  const noRetry = signal(false), noRestore = signal(false);
  const listed = computed(() => {
    const s = hub.status(), active = s?.active?.find((x) => x.id === id);
    return active ? { ...active, state: "active" } : s?.recent?.find((x) => x.id === id);
  });
  // After an action, the task file can show the outcome before the status does.
  const behind = signal<string | undefined>(undefined);
  const task = computed(() => {
    const live = listed(), file = detail();
    if (!live || live.state && live.state === behind()) return file;
    if (!file) return live;
    const same = live.state !== "active" || file.state === "active" && file.started === live.started; // an earlier run's findings are not this one's
    return { ...file, ...live, runs: file.runs ?? live.runs, request: file.request ?? live.request, findings: live.findings ?? (same ? file.findings : undefined) };
  });
  const state = computed(() => task()?.state);
  const active = () => state() === "active";
  /** An accepted request waits for the primary: the state it was made in, until the task leaves it. */
  const asked = signal<string | undefined>(undefined);
  const away = computed(() => hub.status()?.hub?.online === false);
  const busy = () => sending() || !!asked();
  effect(() => {
    if (!asked()) return;
    if (state() !== asked()) return asked.set(undefined);
    if (away()) return;
    const timer = setTimeout(() => asked.set(undefined), 30_000); // a primary that is there and leaves the task as it is has refused: the keys come back
    cleanup(() => clearTimeout(timer));
  });
  const plan = () => (active() ? task()?.activity?.plan : task()?.plan) ?? [];
  const log = computed(() => { const all = task()?.log ?? [], told = all.filter((l) => l.command || !BARE.test(l.text.trim())); return told.length ? told : all; });
  const steps = () => log().length || task()?.steps?.length || 0;
  let revision = 0, timer: ReturnType<typeof setTimeout> | undefined, gone = false;
  cleanup(() => { gone = true; revision++; clearTimeout(timer); });
  async function read(prefer = false) {
    const mine = ++revision, before = untracked(listed);
    const r = await hub.api("GET", `/api/tasks/get?id=${encodeURIComponent(id)}`);
    if (mine !== revision) return;
    if (r.ok && r.data?.id === id) {
      detail.set(r.data as Detail);
      if (prefer && before?.state === untracked(listed)?.state && before?.state !== r.data.state) behind.set(before?.state);
      error.set("");
    } else if (r.status !== 404 || !untracked(task)) {
      error.set(r.status === 404 ? L(`Can’t find ${id}.`, `找不到 ${id}。`) : failure(r));
    }
  }
  void read();
  // A status can arrive before the file. Read the final log once, also when a cancelled task disappears.
  const refresh = (prefer = false) => {
    clearTimeout(timer);
    timer = setTimeout(() => void read(prefer), 2000);
  };
  let previous = untracked(listed)?.state;
  effect(() => {
    if (!frame.top() || lifecycle() !== "active") return;
    const now = listed()?.state;
    if (previous !== now) behind.set(undefined);
    if (previous && previous !== now && now !== "active") refresh();
    previous = now;
  });
  async function act(action: Action, options: { done?: true; cli?: string; model?: string; effort?: Effort } = {}) {
    if (busy() || gone) return;
    const before = listed()?.state, from = state();
    sending.set(true);
    note.set("");
    const r = await hub.api("POST", `/api/tasks/${action}`, { id, ...options });
    if (gone) return;
    if (r.status === 404 && action !== "cancel") {
      (action === "retry" ? noRetry : noRestore).set(true);
    } else if (r.status === 409) {
      await read(true);
      if (action === "restore" && state() === "cancelled") noRestore.set(true);
    } else if (!r.ok) note.set(failure(r));
    else if (action === "cancel" && r.data.result && !["done", "cancelled"].includes(String(r.data.result))) {
      note.set(L(`Couldn’t end this task (${r.data.result}).`, `没能结束任务（${r.data.result}）。`));
    } else {
      // The Worker accepted the request. Only a status or a fresh file can say it has taken effect.
      asked.set(from);
      refresh(before === listed()?.state);
    }
    sending.set(false);
  }

  const cards = computed(() => {
    const ids = new Set(detail()?.decisions);
    if (task()?.decision) ids.add(task()!.decision!);
    for (const w of hub.status()?.decisions ?? []) if (w.task === id) ids.add(w.id);
    return ids;
  });
  const all = computed(() => merge(merge(detail()?.events ?? [], hub.events()), d.sender.events()));
  const talk = computed(() => {
    const refs = cards(), message = task()?.message;
    return all().filter((e) => (e.id === message || e.ref === id || !!e.ref && refs.has(e.ref)) && (e.thread || !!e.re || !(isHub(e.from) && e.kind === "system")));
  });
  const conversation = computed(() => {
    const t = task();
    if (!t) return [];
    const history = taskConversation(t, talk());
    // Pending messages go last even if an old task file is ahead of this device's clock.
    const local = new Set(d.sender.events().map((e) => e.id));
    return local.size ? [...history.filter((e) => !local.has(e.id)), ...history.filter((e) => local.has(e.id))] : history;
  });
  // An answer given in chat need not leave an owner event naming the card. Use the same open list and
  // grace period as Chat, checking the latest question if the task refreshed one under the same id.
  const settled = computed(() => settledIds(hub, asksOf(talk()), [...d.answered(), ...answeredIds(talk()), ...(state() === "cancelled" ? cards() : [])]));
  const waiting = computed(() => d.waiting().filter((w) => cards().has(w.id) && !settled().has(w.id)));
  // Show the latest result's proof once, above the conversation. Sometimes it came with the question about that result.
  const proof = computed(() => {
    if (state() !== "done") return;
    const result = talk().findLast((e) => e.ref === id && !e.re && e.from !== "owner" && !isHub(e.from));
    for (const e of [result, ...waiting().map((w) => w.event)]) if (e) {
      const blocks = readBlocks(e.blocks, isAsk(e)).blocks.filter(isProof);
      if (blocks.length) return { id: e.id, blocks };
    }
  });
  const pulls = computed(() => (task()?.pulls ?? []).flatMap((p) => {
    const match = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)$/i.exec(p.url);
    if (!match) return [];
    // Only put a question on the PR itself when the card names its number and links to that exact repository.
    const question = d.wide() && p.state === "open" ? waiting().find((w) => w.question?.match(/#\d+\b/g)?.includes(`#${match[2]}`)
      && readBlocks(w.event?.blocks, true).blocks.some((b) => b.type === "sources" && b.items.some((item) => item.url === p.url))) : undefined;
    return [{ ...p, repo: match[1], number: match[2], question }];
  }));
  const decisions = computed(() => asksOf(talk()).map((e) => {
    const ref = e.ref!, a = answerOf(all(), ref), c = e.kind === "decision" ? choicesOf(e).find((x) => x.toUpperCase() === a?.toUpperCase()) : undefined;
    const said = a === null ? null : a === IGNORE ? L("Ignored", "忽略") : answerText(`${ref} ${a}`);
    return { ref, event: e, ts: e.ts, question: shortGitHubRefs(askLine(e.text)) || ref, answer: c ? optionName(e, c) : said, whole: c ? optionWords(e, c) : said };
  }));
  // Words sent to a blocked task can answer its card, even before the question appears in the feed.
  const asking = () => state() === "blocked" || detail()?.state === "blocked" || !!hub.status()?.decisions?.some((x) => cards().has(x.id)) || decisions().some((x) => !settled().has(x.ref));
  const suggestions = () => !asking() && !active() && state() !== "cancelled" && !d.boxes.of(box).ref();
  /** Sends what was written here. It only asks: nothing about the task changes until the owner presses what the answer offers. Words that may answer its open card go as
   *  they always did, and to a failed task they say what to try. `line`: one of Noob's that was pressed. */
  const say = (text: string, files: Attachment[] = [], line = false) => {
    const ref = line ? id : d.boxes.of(box).ref() ?? id, mode = line ? "do" : !canAsk(hub.status()) || ref !== id || asking() ? undefined : state() === "failed" && !isQuestion(text) ? "do" : "ask";
    return d.sender.send({ text, files, ref, box, mode, pressed: line });
  };
  // A report sent again has a new storage timestamp. Only its latest copy counts.
  const outputs = computed(() => {
    const seen = new Set<string>(), out: string[] = [];
    for (const e of [...talk()].reverse()) {
      if (e.from === "owner") continue;
      for (const p of [...(e.attachments ?? [])].reverse()) {
        if (!p.startsWith("/media/") || isImage(p) || isVideo(p)) continue;
        const key = attachmentKey(p);
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(p);
      }
    }
    return out;
  });
  return { d, id, box, task, state, active, plan, log, steps, error, read, act, busy, away, note, noRetry, noRestore, talk, conversation, settled, waiting, proof, decisions, asking, suggestions, say, outputs, pulls };
}
export type TaskModel = ReturnType<typeof taskModel>;
