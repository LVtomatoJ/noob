// The demo's Ideas: three finished talks, and answers made up from the words of a question. The rules are app/ideas.ts's, as on a real server.
import type { Block } from "./blocks";
import { L } from "./i18n";
import { applyIdea, headOf, type HostOp, type Idea, IDEA_ID, type IdeaFrame, type IdeaOp, isKept, newIdea, type Plan, readOps, unanswered } from "./ideas";

const place = (zh: RegExp, en: RegExp) => (s: string) => zh.test(s) || en.test(s);
const asks = {
  go: place(/去做|做了吧|做吧|开始吧|开个任务|交给你|交出去/, /\bdo it\b|go ahead|start a task|hand it over|get it done/i),
  plan: place(/计划|方案|理一下|理成/, /\bplan\b/i),
  code: place(/代码|源码/, /\bcode\b|\bsource\b/i),
  built: place(/架构|结构|怎么搭|组成|怎么连/, /\bbuilt\b|architecture|put together|parts\b/i),
  two: place(/对比|比较|哪个|还是|区别/, /\bcompare\b|\bversus\b|\bvs\b|\bor\b|which one/i),
  many: place(/多少|几个|费用|多快|数字/, /how (?:many|much|fast|long)|\bcosts?\b/i),
  runs: place(/怎么|流程|过程|步骤|为什么/, /\bhow\b|\bwhy\b|\bsteps?\b/i),
};

const arch = (): Block => ({ type: "arch", title: L("How Noob is put together", "Noob 的架构"),
  places: [{ label: L("With you", "你手边"), icon: "phone" }, { label: L("Cloud", "云端"), icon: "cloud" }, { label: L("Your machines", "你的机器"), icon: "computer" }],
  parts: [
    { label: "App", note: L("phone, window, browser", "手机、电脑、浏览器"), place: L("With you", "你手边") },
    { label: "Worker", note: L("passes everything on", "负责转交"), place: L("Cloud", "云端") },
    { label: L("Store", "存储"), note: L("tasks, files, talks", "任务、文件、想法"), place: L("Cloud", "云端") },
    { label: L("Primary", "主控机"), note: L("plans and hands out work", "安排和分派"), place: L("Your machines", "你的机器") },
    { label: L("Other machines", "其他机器"), note: L("do the tasks", "干活"), place: L("Your machines", "你的机器") },
  ],
  links: [
    { from: "App", to: "Worker", label: L("your words", "你说的话") }, { from: "Worker", to: L("Store", "存储") },
    { from: "Worker", to: L("Primary", "主控机"), label: L("tells it at once", "马上告诉它") }, { from: L("Primary", "主控机"), to: L("Other machines", "其他机器"), label: L("a task", "任务") },
  ] });
const job = (): Block => ({ type: "flow", title: L("What happens to a job", "交代一件事之后"), items: [
  { label: L("You write one line", "你写一句话"), icon: "chat" }, { label: L("It becomes a task", "变成一个任务"), icon: "doc", value: "T-0116" },
  { label: L("A free machine takes it", "空闲的机器接走"), icon: "computer", value: "linux-box" }, { label: L("You get the result", "你收到结果"), icon: "bell", value: "PR #42" }] });
const picture = (): Block => ({ type: "flow", title: L("How a picture reaches a page", "一张图怎么到页面上"), items: [
  { label: L("Kept in the repository", "仓库里的原图"), icon: "box", value: "1.8 MB" }, { label: L("Cut to the page’s width", "裁到页面宽度"), icon: "filter", value: "1200 px" },
  { label: L("Saved smaller", "压缩保存"), icon: "sum", value: "140 KB" }, { label: L("Sent to the visitor", "发给访客"), icon: "web", value: L("0.3 s", "0.3 秒") }] });
const service = (): Block => ({ type: "compare", title: L("Where the pictures live", "图片放哪里"), from: L("Repository", "仓库"), to: L("Picture service", "图片服务"), pick: "to", rows: [
  { label: L("Time to open", "打开时间"), from: 0.9, to: 0.3, unit: L("s", "秒") }, { label: L("Release takes", "发布耗时"), from: 6, to: 4, unit: L("min", "分钟") }, { label: L("Cost a month", "每月费用"), from: 0, to: 4, unit: L("USD", "美元") }] });
const figures = (): Block => ({ type: "stats", title: L("The pictures now", "现在的图片"), items: [
  { label: L("Pictures", "图片"), value: 412 }, { label: L("Together", "总大小"), value: 96, unit: "MB" }, { label: L("Largest", "最大的一张"), value: 1.8, unit: "MB" }] });
const code = (): Block => ({ type: "code", title: L("Waiting for the cookie", "先等 cookie"), file: "tests/helpers/login.ts", at: 12, lines: [
  "export async function signIn(page: Page) {", "  await page.getByLabel(\"Email\").fill(USER);", "  await page.getByRole(\"button\", { name: \"Sign in\" }).click();",
  "  await page.waitForFunction(() => document.cookie.includes(\"session=\"));", "  await page.goto(\"/account\");", "}"] });
const start = (): Block => ({ type: "ideas", title: L("A page for new readers", "给新读者的一页"), items: [
  { label: L("What it shows", "放什么"), points: [L("Five posts to begin with", "先看这五篇"), L("Who writes here, in one line", "一句话说清谁在写")] },
  { label: L("How they find it", "怎么找到"), points: [L("A link at the top of every post", "每篇文章顶上放链接")] },
  { label: L("Later", "以后再说"), points: [L("A letter once a month", "每月一封信")] }] });
const planOf = (x: Idea | undefined, go: boolean): Plan => {
  const last = x?.plans.at(-1);
  if (go && last && !last.task) return last; // the one that is meant
  const own = x?.cards.flatMap((c) => (c.type === "ideas" ? c.items.flatMap((i) => i.points) : [])) ?? [], title = x?.title || L("What we talked about", "刚才说的事");
  return { title, detail: title, repo: "acme/website",
    steps: [...own.slice(0, 4), L("Show it before it goes live", "上线前先给你看")].slice(-5) };
};
const PLAN = (): Plan => ({ title: L("Add a page for new readers", "加一页给新读者"), repo: "acme/website", detail: L("A page “Start here” with five posts to begin with and one line about who writes. A link to it stands at the top of every post.", "加一页「从这里开始」：先看的五篇文章，加一句话说清谁在写。每篇文章顶上放一个链接。"),
  steps: [L("Pick the five posts most read this year", "挑今年读得最多的五篇"), L("Write the page", "写这一页"), L("Put the link at the top of every post", "每篇文章顶上加链接"), L("Show it before it goes live", "上线前先给你看")] });

export function createDemoIdeas(o: { iso: (agoMin?: number) => string; push: (frame: unknown) => void; later: (ms: number, fn: () => void) => void; handOver: (plan: Plan) => string }) {
  const talks = new Map<string, Idea>(), gone = new Set<string>();
  /** A new question takes the place of one that is still being answered, or of a plan being handed over. */
  const turns = new Map<string, number>();
  let seq = 0;

  /** What was said, by turns: the owner first. */
  function seed(id: string, title: string, ago: number, said: string[], cards: Block[], more: HostOp[] = []) {
    const at = o.iso(ago);
    const ops: HostOp[] = [...said.map((text, i): HostOp => ({ op: "said", line: { id: `${id}-${i}`, at: o.iso(ago + (said.length - i) * 0.5), who: i % 2 ? "noob" : "me", text } })),
      { op: "cards", cards: cards.map((c, i) => ({ ...c, turn: `${id}-${2 * i}` })), now: cards.length - 1, title }, ...more];
    talks.set(id, applyIdea(newIdea(id, o.iso(ago + 20)), ops, at));
  }
  seed("demo-idea-noob", L("How Noob is put together", "Noob 是怎么搭的"), 60 * 26, [
    L("How is Noob itself put together?", "Noob 自己是怎么搭起来的？"),
    L("The app only talks to the Worker in the cloud. The Worker keeps everything and tells your primary machine, which hands the work to the others.", "App 只跟云端的 Worker 说话。Worker 存着所有东西，并告诉你的主控机，主控机再把活分给其他机器。"),
    L("And what happens when I hand over a job?", "那我交代一件事之后会怎样？"),
    L("Your line becomes a task. A machine that is free takes it, and the result comes back to you. The login test took this way.", "你那句话变成一个任务，空闲的机器接走，做完把结果给你。登录测试就是这么修好的。"),
  ], [arch(), job()]);
  seed("demo-idea-pictures", L("Why the pictures load slowly", "图片为什么打开慢"), 60 * 3, [
    L("What happens to a picture before somebody sees it?", "一张图到别人看见之前，中间经过了什么？"),
    L("It is cut to the page’s width and saved smaller, then sent. In the example 1.8 MB become 140 KB.", "先裁到页面宽度，再压缩，然后发出去。例子里 1.8 MB 变成了 140 KB。"),
    L("And a picture service instead of the repository?", "不放仓库，换成图片服务呢？"),
    L("Pages open in a third of the time and a release is two minutes shorter. It costs about 4 dollars a month.", "打开时间只要原来的三分之一，发布也快两分钟，每月大约 4 美元。"),
  ], [picture(), service()]);
  seed("demo-idea-readers", L("A page for new readers", "给新读者的一页"), 45, [
    L("Somebody new lands on a post and has no idea where to go on. I would like one page for them: a few posts to begin with, and who we are.", "新来的人点进一篇文章，不知道接下来看什么。我想给他们做一页：先看哪几篇，还有我们是谁。"),
    L("Kept both. A link at the top of every post would bring them there.", "都记下了。每篇文章顶上放个链接，他们就能找到。"),
    L("Yes. A monthly letter too, but later. Lay it out as a plan.", "对。每月写封信也想做，以后再说。理成计划吧。"),
    L("Done. It is four steps.", "理好了，一共四步。"),
  ], [start()], [{ op: "planned", plan: PLAN() }]);

  function change(id: string, ops: IdeaOp[]) {
    const was = talks.get(id) ?? newIdea(id, o.iso()), now = applyIdea(was, ops, o.iso());
    talks.set(id, now);
    o.push({ $idea: { id, ...(now !== was ? { rev: now.rev } : {}), at: o.iso(), ops } satisfies IdeaFrame });
    return now.rev;
  }
  const say = (text: string): HostOp => ({ op: "said", line: { id: `demo-line-${++seq}`, at: o.iso(), who: "noob", text } });

  /** What comes later for a talk, unless something else begins in it before. */
  function turned(id: string): Later {
    const turn = (turns.get(id) ?? 0) + 1;
    turns.set(id, turn);
    return (ms, act) => o.later(ms, () => { if (turns.get(id) === turn && !gone.has(id)) act(); });
  }
  /** The words first, the card a moment later. */
  function answer(id: string, asked: string) {
    const on = turned(id);
    if (asks.go(asked) || asks.plan(asked)) return plan(id, on, asks.go(asked));
    const [text, card] = asks.code(asked) ? [L("These are the lines that wait for the session cookie before going on.", "就是这几行：先等 session cookie 写好，再往下走。"), code()]
      : asks.built(asked) ? [L("The app talks to the Worker, and the Worker tells your primary machine. Each part stands where it runs.", "App 跟 Worker 说话，Worker 再告诉主控机。每一块都画在它运行的地方。"), arch()]
      : asks.two(asked) ? [L("The picture service opens pages faster and costs a little each month. The repository costs nothing and is slower.", "图片服务打开更快，每月要一点钱；放仓库不花钱，但慢一些。"), service()]
      : asks.many(asked) ? [L("There are 412 pictures, 96 MB together. The largest one alone is 1.8 MB.", "一共 412 张，96 MB，最大的一张就有 1.8 MB。"), figures()]
      : asks.runs(asked) ? [L("The picture is made smaller in two steps before it is sent. The figures are from one example.", "图片发出去之前分两步变小，图上是一个例子的数字。"), picture()]
      : [L("Kept. Go on, it all goes on the card.", "记下了。你接着说，我都放到卡片上。"), null];
    on(1400, () => change(id, [say(text), { op: "busy", busy: "look" }]));
    on(2600, () => {
      const x = talks.get(id)!, words = asked.split("\n")[0], point = [...words].length > 40 ? `${[...words].slice(0, 39).join("")}…` : words;
      const had = x.cards.findIndex((c) => (card ? JSON.stringify({ ...c, turn: undefined }) === JSON.stringify(card) : c.type === "ideas")), mine = x.cards[had];
      const next: Block = card ?? (mine?.type === "ideas" ? { ...mine, items: mine.items.map((i, k) => (k ? i : { ...i, points: [...i.points, point].slice(-6) })) }
        : { type: "ideas", title: L("What you thought of", "你想到的"), items: [{ label: x.title.slice(0, 24) || L("Ideas", "想法"), points: [point] }] });
      const drawn = { ...next, turn: x.lines.findLast((l) => l.who === "me")?.id }, cards = had < 0 ? [...x.cards, drawn] : x.cards.map((c, k) => (k === had ? drawn : c));
      change(id, [{ op: "cards", cards, now: had < 0 ? cards.length - 1 : had }, { op: "busy", busy: "" }]);
    });
  }
  type Later = (ms: number, act: () => void) => void;
  function plan(id: string, on: Later, go: boolean) {
    change(id, [{ op: "busy", busy: "plan" }]);
    on(2200, () => {
      change(id, [say(go ? L("Here is the plan. I am handing it over: the result will show up in Chat and on the task's page.", "理好了，这就交出去，结果会发在对话和任务页里。") : L("Here is the plan.", "理好了。")), { op: "planned", plan: planOf(talks.get(id), go) }, { op: "busy", busy: "" }]);
      if (go) give(id, on);
    });
  }
  /** `stop` takes it back until then. */
  function give(id: string, on: Later) {
    const p = talks.get(id)?.plans.at(-1);
    if (!p || p.task) return;
    change(id, [{ op: "busy", busy: "give" }]);
    on(5000, () => change(id, [{ op: "given", task: o.handOver(p) }]));
  }

  return {
    list: () => ({ ideas: [...talks.values()].filter((x) => x.rev && !gone.has(x.id)).map(headOf).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 100) }),
    get: (id: string) => (gone.has(id) ? undefined : talks.get(id)),
    /** The owner's changes; null when they are not in order, undefined when there is no such talk. */
    post(id: unknown, given: unknown): { ok: true; rev: number } | null | undefined {
      const ops = readOps(given, "owner"), has = (...kinds: IdeaOp["op"][]) => !!ops?.some((x) => kinds.includes(x.op));
      if (!ops || typeof id !== "string" || !IDEA_ID.test(id)) return null;
      if (talks.has(id) ? gone.has(id) && !has("drop", "back") : !has("say", "call")) return undefined;
      const known = new Set(talks.get(id)?.lines.map((l) => l.id)), fresh = ops.filter((x) => x.op !== "say" || !known.has(x.line.id));
      for (const x of fresh) if (x.op === "drop") gone.add(id); else if (x.op === "back") gone.delete(id);
      const kept = fresh.filter(isKept), rev = kept.length ? change(id, kept) : talks.get(id)?.rev ?? 0;
      const said = fresh.flatMap((x) => (x.op === "say" ? [x.line.text] : []));
      if (said.length) answer(id, said.join("\n"));
      const later = (ms: number, act: () => void) => o.later(ms, () => { if (!gone.has(id)) act(); });
      for (const x of fresh) {
        if (x.op === "stop") { turned(id); change(id, [...(unanswered(talks.get(id)!.lines).length ? [say(L("Stopped.", "停了。"))] : []), { op: "busy", busy: "" }]); }
        if (x.op === "give") give(id, turned(id));
        if (x.op === "call") later(300, () => change(id, [{ op: "over", call: x.call, why: L("There are no calls in the demo", "演示里不能通话") }]));
      }
      return { ok: true, rev };
    },
  };
}
