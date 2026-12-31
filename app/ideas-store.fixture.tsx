// What app/ideas-store.ts keeps, without a page: the test plays the server and its socket, does what a page would, and reads the state off the screen.
import { host, mount, signal, Text, untracked, View } from "nsh";
import type { IdeaFrame, Picked } from "./ideas";
import { createIdeas, type Ideas, type Talk } from "./ideas-store";
import type { Hub } from "./look";

const URL = "https://hub.test";
const opened = signal(0), ideaFrames = new Set<(f: IdeaFrame) => void>();
const api = async (method: string, path: string, body?: unknown) => {
  try { const r = await fetch(URL + path, method === "GET" ? {} : { method, body: JSON.stringify(body) }); return { ok: r.ok, status: r.status, data: await r.json() }; }
  catch { return { ok: false, status: 0, data: {} }; }
};
type Do = { what: "say" | "again" | "give" | "stop" | "drop" | "back" | "show" | "list"; id?: string; text?: string; pick?: Picked };

function Shown(props: { ideas: Ideas; id: string }) {
  const t: Talk = props.ideas.talk(props.id);
  const state = () => { const x = t.idea(); return JSON.stringify({ id: t.id, rev: x?.rev, lines: x?.lines.map((l) => l.text), cards: x?.cards.length, now: x?.now, plan: x?.plans.at(-1)?.title, task: x?.plans.at(-1)?.task, failed: x?.failed, error: t.error(), busy: t.busy(), unsent: t.unsent().map((l) => `${l.text}${l.failed ? " failed" : ""}`) }); };
  host.on<Do>("do", (d) => {
    if (d.what === "again") t.again(t.unsent().find((l) => l.failed)!.id);
    else if (d.what === "say") t.say(d.text!, d.pick);
    else if (d.what === "give" || d.what === "stop") t[d.what]();
  });
  return <View testID="talk"><Text>{state()}</Text></View>;
}
function Listed(props: { ideas: Ideas }) { props.ideas.load(); return <View />; }
function App() {
  const ideas = createIdeas({ api, ideaFrames, opened } as unknown as Hub), id = signal(""), list = signal(false), looks = signal(0);
  // `unsent` is asked for when somebody leaves: nothing follows it
  const state = () => JSON.stringify({ at: looks(), rows: ideas.list()?.map((x) => `${x.id} ${x.rev} ${x.title}${x.task ? ` ${x.task}` : ""}`) ?? null, error: ideas.error(), dropped: ideas.dropped()?.id, waiting: ideas.unsent() });
  host.on<IdeaFrame>("frame", (f) => { for (const hears of ideaFrames) hears(f); });
  host.on("look", () => looks.update((n) => n + 1));
  host.on("opened", () => opened.update((n) => n + 1));
  host.on<Do>("do", (d) => {
    if (d.what === "list") list.set(d.id !== "off");
    if (d.what === "show") id.set(d.id === "new" ? untracked(ideas.fresh) : d.id!);
    if (d.what === "drop") ideas.drop(d.id!);
    if (d.what === "back") ideas.back();
  });
  return <View><View testID="list"><Text>{state()}</Text></View><If when={list()}><Listed ideas={ideas} /></If><Each of={id() ? [id()] : []} key={(x) => x}>{(x) => <Shown ideas={ideas} id={x()} />}</Each></View>;
}
mount(App);
