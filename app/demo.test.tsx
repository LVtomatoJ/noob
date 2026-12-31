import { describe, expect, open, test } from "nsh/test";
import { createDemoHub, DEMO_URL, hubFetch, isDemo } from "./demo";
import { applyIdea, type Idea, type IdeaFrame, type IdeaHead, readCards } from "./ideas";
import { lang } from "./i18n";
import { go } from "./testing";

describe("demo server", () => {
  test("demo addresses are recognised, real ones are not", () => {
    expect(isDemo("http://demo")).toBe(true);
    expect(isDemo("demo")).toBe(true);
    expect(isDemo("https://demo.example.com")).toBe(false);
    expect(isDemo("https://noob.acme.workers.dev")).toBe(false);
  });

  test("signs in with any code and a message becomes a finished task", async () => {
    const hub = createDemoHub({ pace: 0 });
    expect((await hub.handle("POST", "/api/auth/start", { email: "x@y.z" })).data).toEqual({ ok: true, delivery: "demo" });
    expect((await hub.handle("POST", "/api/auth/verify", { code: "ANYTHING", totp: "123456" })).status).toBe(200);
    const frames: string[] = [];
    hub.connect((f) => frames.push(f));
    const before = hub.status().tasks.done;
    await hub.handle("POST", "/api/messages", { text: "Check the website for broken links" });
    expect(hub.status().tasks.done).toBe(before + 1);
    const feed = (await hub.handle("GET", "/api/feed")).data as { events: { from: string; text: string }[] };
    expect(feed.events.some((e) => e.from === "noob@studio" && e.text.includes("214 links"))).toBe(true);
    expect(frames.some((f) => f.includes("$status"))).toBe(true);
  });

  test("the demo groups effort variants and applies independent defaults, conversation and task picks", async () => {
    const hub = createDemoHub({ pace: 0 });
    const model = "codex:gpt-6.3-astra", run_model = "agy:gemini-4-carbon-low";
    expect(hub.status().chat?.filter(c => c.id.startsWith("agy:gemini-4-carbon")).length).toBe(1);
    expect(hub.status().chat?.find(c => c.id === model)?.efforts).toContain("persistent");
    const patch = { clis: { areas: { general: ["agy", "codex"] } }, router: { efforts: { [model]: "high" } } };
    expect((await hub.handle("PUT", "/api/settings", patch)).status).toBe(200);
    expect(hub.status().chat?.find(c => c.id === model)?.defaultEffort).toBe("high");
    const fields = { model, effort: "persistent", run_model, run_effort: "medium" };
    const res = await hub.handle("POST", "/api/messages", { text: "Prepare a rollout checklist", ...fields });
    expect(res.data).toMatchObject(fields);
    const list = await hub.handle("GET", "/api/tasks?q=rollout");
    const row = (list.data as { tasks: { model?: string }[] }).tasks[0];
    expect(row.model).toBe("gemini-4-carbon-medium");
    const ask = await hub.handle("POST", "/api/messages", { text: "Where is it?", mode: "ask", ...fields });
    expect((ask.data as { run_effort?: string }).run_effort).toBeUndefined();
    expect((await hub.handle("POST", "/api/tasks/retry", { cli: "agy", effort: "low" })).status).toBe(400);
  });

  test("answering the open decision closes it", async () => {
    const hub = createDemoHub({ pace: 0 });
    expect(hub.status().decisions.map((d) => d.id)).toEqual(["D-0041", "P-0007", "D-0042"]);
    await hub.handle("POST", "/api/messages", { text: "D-0041 A", reply_to: "D-0041" });
    expect(hub.status().decisions.map((d) => d.id)).toEqual(["P-0007", "D-0042"]);
    await hub.handle("POST", "/api/messages", { text: "What would the second one cost?", reply_to: "P-0007" }); // a list takes only a pick
    expect(hub.status().decisions.map((d) => d.id)).toEqual(["P-0007", "D-0042"]);
    await hub.handle("POST", "/api/messages", { text: "P-0007 1" });
    expect(hub.status().decisions.map((d) => d.id)).toEqual(["D-0042"]);
  });

  test("each decision gets the report of what was decided, not another one's", async () => {
    const after = async (id: string, pick: string) => {
      const hub = createDemoHub({ pace: 0 });
      await hub.handle("POST", "/api/messages", { text: `${id} ${pick}`, reply_to: id });
      return ((await hub.handle("GET", "/api/feed")).data as { events: { text: string; ref?: string }[] }).events.slice(-1)[0];
    };
    expect((await after("D-0041", "A")).text).toContain("PR #42");
    for (const pick of ["A", "B"]) {
      const said = await after("D-0042", pick);
      expect([said.ref, /PR #42/.test(said.text), said.text.includes(pick === "A" ? "214" : "412")]).toEqual(["T-0115", false, true]);
    }
    expect((await after("D-0042", "C")).text).toBe("Got D-0042: C.");
  });

  test("history and revert respect the owner file permissions", async () => {
    const hub = createDemoHub();
    expect((await hub.handle("GET", "/api/files/history?path=config.toml&content=1")).status).toBe(403);
    expect((await hub.handle("GET", "/api/files/history?path=reports/2026-weekly.md")).status).toBe(200);
    expect((await hub.handle("POST", "/api/files/revert", { path: "reports/2026-weekly.md", seq: 1 })).status).toBe(400);
    expect((await hub.handle("GET", "/api/files/history?path=memory/../a.md")).status).toBe(400);
    const path = "memory/preview.md";
    expect((await hub.handle("POST", "/api/files/revert", { path })).status).toBe(400);
    await hub.handle("POST", "/api/files/write", { path, content: "one" });
    await hub.handle("POST", "/api/files/write", { path, content: "two", version: 1 });
    expect((await hub.handle("POST", "/api/files/revert", { path, version: 1 })).status).toBe(200);
    expect((await hub.handle("GET", "/api/files/read?path=" + path)).data).toMatchObject({ content: "one" });
  });

  test("demo responses keep Unicode when read as bytes and reject malformed JSON", async () => {
    const path = "memory/utf8.md", content = "你好 🌍";
    const post = { method: "POST", body: JSON.stringify({ path, content }) };
    await hubFetch(DEMO_URL + "/api/files/write", post);
    const response = await hubFetch(DEMO_URL + "/api/files/read?path=" + path);
    expect(JSON.parse(new TextDecoder().decode(await response.arrayBuffer())).content).toBe(content);
    expect((await hubFetch(DEMO_URL + "/api/messages", { method: "POST", body: "{" })).status).toBe(400);
    expect((await hubFetch(DEMO_URL + "/api/settings", { method: "PUT", body: "{" })).status).toBe(400);
  });

  test("history, task detail, channels, files and settings answer", async () => {
    const hub = createDemoHub({ pace: 0 });
    const list = (await hub.handle("GET", "/api/tasks?limit=30&offset=0&q=login")).data as { tasks: { id: string }[]; total: number; counts: Record<string, number> };
    expect(list.tasks.map((t) => t.id)).toEqual(["T-0116"]);
    expect(list.counts).toMatchObject({ all: 1, done: 1, active: 0 });
    const allTasks = (await hub.handle("GET", "/api/tasks?limit=30&offset=0")).data as { total: number; counts: Record<string, number> };
    expect(allTasks.counts.all).toBe(allTasks.total);
    expect(allTasks.counts.active).toBeGreaterThan(0);
    await hub.handle("PUT", "/api/secrets", { name: "ANTHROPIC_API_KEY", value: "demo-key" });
    expect((await hub.handle("POST", "/api/secrets/reveal", { names: ["ANTHROPIC_API_KEY"] })).data).toEqual({ values: { ANTHROPIC_API_KEY: "demo-key" } });
    expect((await hub.handle("POST", "/api/secrets/reveal", { names: ["SLACK_APP_TOKEN"] })).status).toBe(400);
    expect((await hub.handle("POST", "/api/slack/check")).status).toBe(200);
    expect((await hub.handle("POST", "/api/fleet/auth", { host: "studio", cli: "claude", mode: "auto" })).status).toBe(200);
    expect((await hub.handle("POST", "/api/briefing/feedback", { agent: "noob", useful: true })).status).toBe(200);
    const task = (await hub.handle("GET", "/api/tasks/get?id=T-0116")).data as { decisions: string[]; events: unknown[] };
    expect(task.decisions).toEqual(["D-0041"]);
    expect(task.events.length).toBeGreaterThan(0);
    const ch = (await hub.handle("GET", "/api/channels")).data as { channels: { slug: string }[] };
    expect(ch.channels.map((c) => c.slug)).toEqual(["website"]);
    expect((await hub.handle("GET", "/api/files/read?path=memory%2Fpreferences.md")).status).toBe(200);
    expect((await hub.handle("GET", "/media/flaky-login-test.md")).text).toContain("PR #42");
    const view = (await hub.handle("PUT", "/api/settings", { slack: { channels: [] } })).data as { effective: { discord?: { state: string } } };
    expect(view.effective.discord?.state).toBe("connected");
    const check = (await hub.handle("POST", "/api/slack/check")).data as { check: { items: { id: string; status: string }[] } };
    expect(check.check.items.length).toBe(10); // two tokens and eight permissions; the channel was taken off the list
  });
});

describe("ideas in the demo", () => {
  /** The cards as the app would read them off the wire. */
  const drawn = (cards: unknown) => JSON.parse(JSON.stringify(readCards(cards)));
  const ID = "talk-by-a-test";
  const start = () => {
    const hub = createDemoHub({ pace: 0 }), frames: IdeaFrame[] = [];
    hub.connect((f) => { const x = JSON.parse(f); if (x.$idea) frames.push(x.$idea); });
    let line = 0;
    return {
      hub, frames,
      list: async () => ((await hub.handle("GET", "/api/ideas")).data as { ideas: IdeaHead[] }).ideas,
      get: async (id: string) => (await hub.handle("GET", `/api/ideas/get?id=${id}`)).data as Idea,
      post: (ops: unknown, id = ID) => hub.handle("POST", "/api/ideas", { id, ops }),
      say: (text: string, id = ID) => hub.handle("POST", "/api/ideas", { id, ops: [{ op: "say", line: { id: `test-line-${++line}`, text } }] }),
    };
  };

  test("starts with finished talks whose cards can all be drawn, in both languages", async () => {
    for (const l of ["en", "zh"] as const) {
      lang.set(l);
      const d = start(), rows = await d.list();
      expect(rows.length).toBe(3);
      expect(rows.map((x) => x.at)).toEqual(rows.map((x) => x.at).sort().reverse());
      for (const x of rows) {
        const talk = await d.get(x.id);
        expect(drawn(talk.cards)).toEqual(talk.cards);
        expect(talk.lines.at(-1)!.who).toBe("noob");
      }
      expect(new Set(rows.flatMap((x) => x.kinds))).toEqual(new Set(["arch", "flow", "compare", "ideas"]));
    }
    lang.set("en");
  });

  test("answers with words, then a card that can be drawn; the frames give the same talk", async () => {
    const d = start();
    for (const [text, kind] of [["How is Noob built?", "arch"], ["How does a picture get there?", "flow"], ["Repository or service?", "compare"], ["How many are there?", "stats"], ["Show me the code", "code"], ["A letter once a month", "ideas"], ["And a page about us", "ideas"]] as const) {
      const res = await d.say(text);
      expect(res.status).toBe(200);
      const x = await d.get(ID);
      expect([x.lines.at(-1)!.who, x.cards[x.now].type]).toEqual(["noob", kind]);
      expect(drawn(x.cards)).toEqual(x.cards);
    }
    const x = await d.get(ID), kept = d.frames.filter((f) => f.rev !== undefined);
    expect(x.cards.length).toBe(6); // the second idea went to the first one's card
    expect(kept.map((f) => f.rev)).toEqual(kept.map((_, i) => i + 1));
    expect(kept.reduce((was, f) => applyIdea(was, f.ops, f.at), { ...x, rev: 0, title: "", lines: [], cards: [], plans: [] } as Idea)).toMatchObject({ rev: x.rev, title: x.title, now: x.now, lines: x.lines.map(({ id, text }) => ({ id, text })) });
  });

  test("a plan when asked, and told to get it done it makes a task", async () => {
    const d = start(), last = async () => (await d.get(ID)).plans.at(-1)!;
    expect((await d.post([{ op: "give" }])).status).toBe(404); // nothing was said yet
    await d.say("A page for new readers");
    await d.say("Lay it out as a plan");
    expect((await last()).steps.length).toBeGreaterThan(1);
    const done = d.hub.status().tasks.done;
    expect((await last()).task).toBeUndefined();
    await d.say("Good, go ahead");
    const { task, title, steps } = await last();
    expect((await d.list()).find((x) => x.id === ID)!.task).toBe(task!);
    const made = (await d.hub.handle("GET", `/api/tasks/get?id=${task}`)).data as { title: string; request: string };
    expect([made.title, steps.map((x) => made.request.split(`- ${x}`).length)]).toEqual([title, steps.map(() => 2)]); // each step once
    expect(d.hub.status().tasks.done).toBe(done + 1);
    await d.post([{ op: "give" }]);
    expect([(await last()).task, d.hub.status().tasks.done]).toEqual([task, done + 1]); // once
  });

  test("keeps the model picked for a line, as the servers do", async () => {
    const d = start(), chosen = d.hub.status().chat!.at(-1)!;
    await d.post([{ op: "say", line: { id: "test-line-pick", text: "How many are there?", model: chosen.id } }]);
    expect((await d.get(ID)).lines[0]).toMatchObject({ text: "How many are there?", model: chosen.id });
  });

  test("deletes and brings back, refuses what is not in order, and has no calls", async () => {
    const d = start(), [{ id }] = await d.list();
    await d.post([{ op: "drop" }], id);
    expect([(await d.list()).length, (await d.hub.handle("GET", `/api/ideas/get?id=${id}`)).status, (await d.say("Still there?", id)).status]).toEqual([2, 404, 404]);
    await d.post([{ op: "back" }], id);
    expect((await d.list()).length).toBe(3);
    for (const ops of [[], "say", [{ op: "said", line: {} }], [{ op: "say", line: { id: "x", text: "" } }]]) expect((await d.post(ops)).status).toBe(400);
    expect((await d.post([{ op: "drop" }], "../x")).status).toBe(400);
    expect(d.hub.status().ideas).toEqual({ call: false, model: "claude:claude-opus-5-6" });
    await d.post([{ op: "call", call: "call-0001", sdp: "v=0" }], id);
    expect(d.frames.at(-1)!.ops[0].op).toBe("over");
  });
});

describe("demo in the app", () => {
  test("the test account opens the demo at once, without codes or any network", async () => {
    const app = await open("./App.tsx", { network: {} });
    await app.waitFor("id:send-code");
    await app.type("id:email", "Demo@example.com");
    await app.press("id:send-code");
    await app.waitFor("id:today");
    await app.waitFor("text:/Merge PR #42/");
    expect(app.storage()["hub.url"]).toBe("http://demo");
    expect(app.storage()["hub.email"]).toBe("demo@example.com");
  });

  test("the visible Try the demo link opens the demo on every platform", async () => {
    const app = await open("./App.tsx", { network: {} });
    await app.waitFor("id:try-demo");
    await app.press("id:try-demo");
    await app.waitFor("id:today");
    expect(app.storage()["hub.url"]).toBe("http://demo");
  });

  test("the address demo signs in with the codes it shows", async () => {
    const app = await open("./App.tsx", { network: {} });
    await app.waitFor("id:send-code");
    await app.clear("id:url");
    await app.type("id:url", "demo");
    await app.type("id:email", "review@example.com");
    await app.press("id:send-code");
    await app.waitFor("text:/Demo server: enter DEMO2026/");
    await app.type("id:totp", "000000");
    await app.type("id:code", "DEMO2026");
    await app.waitFor("id:today");
  });

  test("Ideas: a talk opens, and one can be deleted and brought back", async () => {
    const app = await open("./App.tsx", { width: 402, height: 874, platform: "ios", clock: {}, network: {} });
    await app.waitFor("id:try-demo");
    await app.press("id:try-demo");
    await app.waitFor("id:today");
    await go(app, "ideas");
    await app.waitFor("id:idea-demo-idea-readers");
    await app.press("id:idea-delete-demo-idea-readers");
    await app.waitFor("id:idea-dropped");
    await app.press("id:note-action");
    await app.waitFor("id:idea-demo-idea-readers");
    await app.press("id:idea-demo-idea-noob");
    await app.waitFor("id:page-idea");
    await app.waitFor("text:/What happens to a job/");
    // Typed: the words come after a moment, their card after another.
    await app.type("id:idea-field", "How many pictures are there?");
    await app.press("id:idea-send");
    await app.waitFor("id:idea-busy");
    await app.waitFor("text:/412 pictures/");
    expect(app.shows("text:The pictures now")).toBe(false);
    await app.waitFor("text:The pictures now");
    await app.waitUntil(() => !app.shows("id:idea-busy"));
  });
});
