// The page of a talk with the app's own store. Its server is in here: a talk is there to begin with (`scene` in the storage
// says which), what the page sends is told to `hub.test`, and what the primary does comes as host events.
import { host, mount, signal, Storage, untracked, View } from "nsh";
import { type Block } from "./blocks";
import { createBoxes } from "./composer";
import type { Desk } from "./desk";
import type { Status } from "./hub";
import { L, lang } from "./i18n";
import { applyIdea, type HostOp, type Idea, type IdeaFrame, newIdea, type OwnerOp, readCards, type Card } from "./ideas";
import { createIdeas } from "./ideas-store";
import type { Hub } from "./look";
import { IdeaPage } from "./pages/idea";
import { CallBubble, createOnCall } from "./pages/idea-call";
import { Button, colors, Frame, isWide, size } from "./ui";

export type Scene = { talk: "new" | "empty" | "none" | "slow" | "short" | "long" | "planned"; zh?: boolean; offline?: boolean; status?: Partial<Status>; call?: boolean };
const URL = "https://hub.test", AT = "2026-01-05T08:00:00Z";

const arch = (): Block => ({ type: "arch", title: L("How Noob is put together", "Noob 的整体架构"),
  places: [{ label: L("With you", "你手边"), icon: "phone" }, { label: L("Cloud", "云端"), icon: "cloud" }, { label: L("Primary", "主控机"), icon: "computer" }, { label: L("Other machines", "其他机器"), icon: "computer" }],
  parts: [
    { label: "App", note: L("phone, window, browser", "手机、桌面、网页"), place: L("With you", "你手边") }, { label: L("Chat apps", "聊天平台"), note: "Slack, Discord", place: L("With you", "你手边") }, { label: "MCP", note: L("other tools", "外部工具接入"), place: L("With you", "你手边") },
    { label: "Worker", note: L("signs in, passes on", "登录与转发"), place: L("Cloud", "云端") }, { label: "SQLite", note: L("tasks and versions", "任务与版本"), place: L("Cloud", "云端") }, { label: L("Inbox", "收件箱"), note: L("messages waiting", "等待处理的消息"), place: L("Cloud", "云端") },
    { label: L("Chat brain", "对话大脑"), note: L("answers and hands out", "回答与分派"), place: L("Primary", "主控机") }, { label: L("Planner", "规划调度"), note: L("automations, reviews", "自动化与审核"), place: L("Primary", "主控机") }, { label: L("Sync", "同步"), note: L("files both ways", "文件双向同步"), place: L("Primary", "主控机") },
    { label: L("Worker loop", "领取循环"), note: L("takes a task", "领取任务"), place: L("Other machines", "其他机器") }, { label: L("Agents", "模型代理"), note: "Claude, Codex", place: L("Other machines", "其他机器") }, { label: L("Tools", "本机工具"), note: L("code and Git", "代码与 Git"), place: L("Other machines", "其他机器") },
  ],
  links: [
    { from: "App", to: "Worker", label: L("messages", "消息") }, { from: L("Chat apps", "聊天平台"), to: "Worker" }, { from: "MCP", to: "Worker", label: L("calls", "调用") },
    { from: "Worker", to: "SQLite", label: L("writes", "写入") }, { from: "Worker", to: L("Inbox", "收件箱") }, { from: L("Inbox", "收件箱"), to: L("Chat brain", "对话大脑"), label: L("fetches", "拉取") },
    { from: L("Chat brain", "对话大脑"), to: L("Planner", "规划调度") }, { from: L("Sync", "同步"), to: "SQLite", label: L("syncs", "同步") }, { from: L("Planner", "规划调度"), to: L("Worker loop", "领取循环"), label: L("a task", "任务") },
    { from: L("Worker loop", "领取循环"), to: L("Agents", "模型代理") }, { from: L("Agents", "模型代理"), to: L("Tools", "本机工具"), label: L("runs", "执行") },
  ] });
const flow = (): Block => ({ type: "flow", title: L("From one line to a result", "一句话怎么变成结果"), items: [
  { label: L("You write a line", "你写一句话"), icon: "chat" }, { label: L("It becomes a task", "变成任务"), icon: "doc", value: "T-0116" }, { label: L("A machine takes it", "机器领走"), icon: "computer", value: L("in 12 s", "12 秒") },
  { label: L("Checks run", "跑检查"), icon: "shield", value: L("4 min", "4 分钟") }, { label: L("You get the result", "你收到结果"), icon: "bell" }] });
const ideas = (): Block => ({ type: "ideas", title: L("A place to think aloud", "头脑风暴"), items: [
  { label: L("How we talk", "怎么聊"), points: [L("Call", "打电话"), L("Type", "打字"), L("Never lecture", "别长篇大论")] }, { label: L("Screen", "屏幕"), points: [L("One card at a time", "一张一张看"), L("Swipe sideways", "左右滑")] }, { label: L("At the end", "最后"), points: [L("A plan, if I ask", "我说了才理成计划")] }] });
const code = (): Block => ({ type: "code", title: L("What a message brings along", "组装上下文"), file: "src/brain.ts", at: 780, lines: [
  "export function context(st: ChatStore, m: Message) {", "  const open = listTasks(st, \"open\").slice(0, 20);", "  const done = taskHistory(st, { since: dayAgo(m.at) });", "  const asks = listDecisions(st, \"open\");", "",
  "  // relevant memory: lines of memory.md that share a word with the message", "  const words = [...new Set(m.text.toLowerCase().match(/\\p{L}{2,}/gu) ?? [])];", "  return { open, done, asks, memory: recall(st, words, { most: 30 }) };", "}"] });
const compare = (): Block => ({ type: "compare", title: L("Where a talk is kept", "想法存在哪"), from: L("In the feed", "放进消息流"), to: L("Its own table", "单独一张表"), pick: "to", rows: [
  { label: L("Rows written a question", "每问写入行数"), from: 14, to: 10 }, { label: L("Requests a question", "每问请求数"), from: 9, to: 8 }, { label: L("Found by search", "能被搜到"), from: L("yes", "能"), to: L("no", "不能") }] });
const bars = (): Block => ({ type: "bars", title: L("Where the time goes", "时间花在哪"), unit: L("s", "秒"), items: [{ label: L("Reading the code", "读代码"), value: 3.8 }, { label: L("Waiting for the model", "等模型"), value: 2.4 }, { label: L("Drawing", "画图"), value: 0.3 }] });
const stats = (): Block => ({ type: "stats", title: L("A normal day", "平常的一天"), items: [{ label: L("Tasks done", "完成任务"), value: 38, before: 31 }, { label: L("Requests", "请求"), value: 14200, max: 20000 }] });
const timeline = (): Block => ({ type: "timeline", title: L("How it came about", "经过"), items: [{ time: "09:10", text: L("The first sketch, with calls only", "第一版草图，只有通话") }, { time: "11:40", text: L("Typing got a page of its own", "打字单独做了一页") }, { time: "15:05", text: L("Cards side by side in a window", "大屏上卡片并排") }] });
/** Every kind there is but checks and trend: as many as are not let through would be missing on screen. */
export const CARDS = (): Block[] => [ideas(), arch(), flow(), code(), compare(), bars(), stats(), timeline()];

const PLAN = () => ({ title: L("Let one talk continue on any device", "同一段想法换设备接着聊"), repo: "acme/noob", detail: L("Keep the draft with the talk.", "草稿跟着想法一起保存。"), steps: [
  L("Look at how the draft of a message is kept today, on the phone and in the browser", "先看现在草稿在手机和网页上分别怎么存"), L("Send it to the server a moment after typing stops", "停止输入一会儿后把草稿发到服务器"),
  L("Show it on the other device only while its own field is empty", "另一台设备的输入框是空的才显示"), L("Test with the connection cut in between", "断网再连上测一遍")] });
const said = (who: "me" | "noob", text: string, i: number): HostOp => ({ op: "said", line: { id: `line-000${i}`, at: AT, who, text } });
const WORDS = () => [
  L("How is Noob itself put together? Draw me the whole thing, I keep losing track of what runs where.", "Noob 现在整体是怎么搭的？画个架构图给我看，我老是记不住什么跑在哪。"),
  L("Your app and the chat apps only ever talk to the Worker in the cloud. It keeps everything, and the primary fetches from it what has to be done and hands it on.", "你的 App 和各个聊天平台都只跟云端的 Worker 说话，所有东西都存在那里。主控机从它那儿拉取要做的事，再分给其他机器去做，做完的结果也从原路返回给你。"),
  L("And when I say something, how do you still know what we talked about before?", "你回我话之前，是怎么记住前面聊过什么的？给我看那段代码。"),
  L("Before each answer Noob looks through the last 24 hours, picks up to 30 lines that fit, and hands them to the model together with open tasks and what you just wrote.", "Noob 每次回复前，都会翻最近 24 小时的记录，挑出最多 30 条相关的，再把打开的任务和你刚发的话一起交给模型。连续聊天时还会接着用同一个会话。"),
];
function talk(name: Scene["talk"]): Idea {
  const was = newIdea("talk-0001", AT), words = WORDS().map((t, i) => said(i % 2 ? "noob" : "me", t, i));
  if (name === "short") return applyIdea(was, [...words.slice(0, 2), { op: "cards", cards: [{ ...flow(), turn: "line-0000" }], now: 0, title: L("How Noob is put together", "Noob 架构") }], AT);
  if (name === "long" || name === "planned") {
    const x = applyIdea(was, [...words, { op: "cards", cards: readCards(CARDS()).map((c, i) => (i === 3 ? { ...c, turn: "line-0002" } : c)), now: 3, title: L("How Noob is put together", "Noob 架构") }], AT);
    return name === "long" ? x : applyIdea(x, [{ op: "planned", plan: PLAN() }], AT);
  }
  return was;
}

async function start() {
  const scene = JSON.parse((await Storage.getItem("scene")) ?? "{\"talk\":\"long\"}") as Scene;
  lang.set(scene.zh ? "zh" : "en");
  let kept = scene.talk === "new" ? null : talk(scene.talk), refuses = false;
  const offline = signal(!!scene.offline), status = signal({ active: [], ideas: { call: true }, hub: { online: true, ideas: true }, ...scene.status } as Status);
  const ideaFrames = new Set<(f: IdeaFrame) => void>(), opened = signal(0);
  const tell = (path: string, body: unknown) => void fetch(`${URL}/${path}`, { method: "POST", body: JSON.stringify(body) }).catch(() => {});
  const api = async (method: string, path: string, body?: { id: string; ops: OwnerOp[] }) => {
    if (refuses) return { ok: false, status: 0, data: {} };
    if (method === "GET") { if (scene.talk === "slow") await new Promise(() => {}); return scene.talk === "none" ? { ok: false, status: 404, data: {} } : { ok: true, status: 200, data: path === "/api/ideas" ? { ideas: [] } : kept }; }
    kept = applyIdea(kept ?? newIdea(body!.id, AT), body!.ops, AT);
    tell("ops", body!.ops);
    return { ok: true, status: 200, data: { ok: true, rev: kept.rev } };
  };
  const hub = { api, ideaFrames, opened, offline, status, events: () => [], cfg: { url: URL, token: "" } } as unknown as Hub;
  /** The primary did something. */
  host.on<HostOp[]>("primary", (ops) => { const was = kept!; kept = applyIdea(was, ops, AT); for (const hears of ideaFrames) hears({ id: kept.id, ...(kept === was ? {} : { rev: kept.rev }), at: AT, ops }); });
  // as the engine does it: what is new or changed is for the last question that was answered
  host.on<string[]>("cards", (kinds) => { const all = CARDS(), had = kept!.cards, lines = kept!.lines, turn = lines.slice(0, lines.findLastIndex((l) => l.who === "noob")).findLast((l) => l.who === "me")?.id, cards = kinds.map((k) => { const [type, title] = k.split("="), c = { ...all.find((x) => x.type === type)!, ...(title ? { title } : {}) } as Card; return had.find((h) => JSON.stringify({ ...h, turn: 0 }) === JSON.stringify({ ...c, turn: 0 })) ?? { ...c, turn }; }), was = kept!; kept = applyIdea(was, [{ op: "cards", cards, now: cards.length - 1 }], AT); for (const hears of ideaFrames) hears({ id: kept.id, rev: kept.rev, at: AT, ops: [{ op: "cards", cards, now: cards.length - 1 }] }); });
  host.on<boolean>("refuses", (on) => { refuses = on; });
  host.on<boolean>("offline", (on) => offline.set(on));
  host.on<Partial<Status>>("status", (s) => status.update((was) => ({ ...was, ...s })));

  function App() {
    const ideas = createIdeas(hub), id = scene.talk === "new" ? untracked(ideas.fresh) : "talk-0001", there = signal(true);
    const desk: Desk = { hub, ideas, call: createOnCall(() => desk), top: () => (there() ? { name: "idea", id } : { name: "ideas" }), boxes: createBoxes(), wide: isWide, open: (r: unknown) => tell("open", r) } as unknown as Desk;
    const page = () => <Frame.Provider value={{ back: () => () => there.set(false), top: () => true }}><IdeaPage desk={desk} id={id} call={scene.call ? "now" : undefined} /></Frame.Provider>;
    return (
      <View style={{ flex: 1, flexDirection: "row", backgroundColor: colors.window }}>
        <If when={isWide()}><View style={{ width: size.sidebar, backgroundColor: colors.sidebar, borderRightWidth: 1, borderRightColor: colors.line }} /></If>
        <If when={there()} else={<View style={{ flex: 1, padding: 60 }}><Button testID="return" label="Return" onPress={() => there.set(true)} /></View>}>{page()}</If>
        <CallBubble desk={desk} />
      </View>
    );
  }
  mount(App);
}
void start();
