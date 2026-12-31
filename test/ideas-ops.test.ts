// What a talk is and how it changes (app/ideas.ts): the server, the demo, the app and the primary all keep it by these rules.
import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Block } from "../app/blocks";
import { applyIdea, CARDS_MAX, headOf, type HostOp, type Idea, type IdeaOp, isForHost, isKept, LINE_MAX, newIdea, readCards, readOps, SDP_MAX, unanswered } from "../app/ideas";
import { P } from "../src/core";
import { ideaCode, isCopy } from "../src/idea-code";

const AT = "2026-01-02T10:00:00.000Z", LATER = "2026-01-02T10:05:00.000Z";
const say = (id = "line-0001", text = "Hello") => ({ op: "say", line: { id, text } }) as const;
const said = (id = "line-0002", text = "Yes", over = {}) => ({ op: "said", line: { id, at: AT, who: "noob", text, ...over } }) as const;
const flow = (n = 0): Block => ({ type: "flow", title: `Card ${n}`, items: [{ label: "One" }, { label: "Two" }] });
const own: Block = { type: "ideas", items: [{ label: "Mine", points: ["Keep this"] }] };
const plan = { title: "A page", detail: "What it is for", steps: ["Write it", "Show it"] };
const talk = (...ops: IdeaOp[]): Idea => applyIdea(newIdea("talk-0001", AT), ops, AT);

describe("what each side may send", () => {
  test("the owner's changes, and nothing of the primary's", () => {
    const call = { op: "call", call: "call-0001", sdp: "v=0\r\n" }, mine = [say(), { op: "stop" }, { op: "give" }, { op: "drop" }, { op: "back" }, call, { op: "hang", call: "call-0001" }];
    expect(readOps(mine, "owner")).toEqual(mine as IdeaOp[]);
    for (const op of [said(), { op: "cards", cards: [], now: 0 }, { op: "planned", plan }, { op: "given", task: "T-0001" }, { op: "failed", text: "No" }, { op: "busy", busy: "" }, { op: "answer", call: "call-0001", sdp: "v=0" }, { op: "over", call: "call-0001" }]) {
      expect(readOps([op], "owner")).toBeNull();
      expect(readOps([op], "host")).toEqual([op as IdeaOp]);
    }
    for (const op of mine) expect(readOps([op], "host")).toBeNull();
  });

  test("one that is not in order refuses the whole request", () => {
    expect(readOps([say(), { op: "say", line: { id: "x", text: "Too short an id" } }], "owner")).toBeNull();
    expect(readOps([said(), { op: "given", task: "../T-0001" }], "host")).toBeNull();
    for (const v of [null, {}, "say", [], [null], [[]], [{}], [{ op: "toString" }], [{ op: "__proto__" }], Array(41).fill({ op: "stop" })]) {
      expect(readOps(v, "owner")).toBeNull();
      expect(readOps(v, "host")).toBeNull();
    }
    expect(readOps(Array(40).fill({ op: "stop" }), "owner")).toHaveLength(40);
  });

  test("a line of the owner's: its id and its words, no more", () => {
    expect(readOps([{ op: "say", line: { id: "line-0001", text: "  Hi  ", who: "noob", at: AT, spoken: true }, extra: 1 }], "owner")).toEqual([say("line-0001", "Hi")]);
    for (const line of [undefined, { id: "line-0001" }, { id: "line-0001", text: " \n " }, { id: "line-0001", text: 5 }, { id: "line 0001", text: "x" }, { id: "a".repeat(65), text: "x" }, { id: ["line-0001"], text: "x" }]) {
      expect(readOps([{ op: "say", line }], "owner")).toBeNull();
    }
    expect((readOps([say("line-0001", "y".repeat(LINE_MAX + 50))], "owner")![0] as { line: { text: string } }).line.text).toHaveLength(LINE_MAX);
  });

  test("a model picked for a line goes along; a bad one is dropped, never the words", () => {
    const line = (o: object) => readOps([{ op: "say", line: { id: "line-0001", text: "Hi", ...o } }], "owner");
    const pick = { model: "claude:claude-sonnet-5-6", effort: "high" } as const;
    expect(line(pick)).toEqual([{ op: "say", line: { id: "line-0001", text: "Hi", ...pick } }]);
    expect(line({ model: pick.model })).toEqual([{ op: "say", line: { id: "line-0001", text: "Hi", model: pick.model } }]);
    for (const bad of [{ model: "--flag" }, { model: "claude:--flag" }, { model: "nobody:x" }, { model: 5 }, { model: { id: "x" } }, { model: "claude:a b" }, { effort: "extreme" }, { effort: [] }]) expect(line(bad)).toEqual([say("line-0001", "Hi")]);
    // kept with the talk, so that a restart answers with the same one
    expect(talk({ op: "say", line: { id: "line-0001", text: "Hi", ...pick } }).lines).toEqual([{ id: "line-0001", at: AT, who: "me", text: "Hi", ...pick }]);
    expect(talk(say()).lines[0]).toEqual({ id: "line-0001", at: AT, who: "me", text: "Hello" });
  });

  test("a call: an offer of a sane size", () => {
    const offer = (sdp: unknown, call: unknown = "call-0001") => readOps([{ op: "call", call, sdp }], "owner");
    expect(offer(`v=0${"a".repeat(SDP_MAX - 3)}`)).not.toBeNull();
    for (const bad of [offer(`v=0${"a".repeat(SDP_MAX)}`), offer("hello"), offer(5), offer("v=0", "x"), offer("v=0", null)]) expect(bad).toBeNull();
    expect(readOps([{ op: "answer", call: "call-0001", sdp: "a".repeat(SDP_MAX + 1) }], "host")).toBeNull();
  });

  test("the primary's: what is out of bounds is cut or refused", () => {
    const one = (op: object) => readOps([op], "host")?.[0];
    expect(one({ op: "said", line: { id: "line-0001", at: "yesterday", who: "noob", text: "x" } })).toBeUndefined();
    expect(one({ op: "said", line: { id: "line-0001", at: AT, who: "somebody", text: "x", spoken: "yes" } })).toEqual(said("line-0001", "x"));
    expect(one({ op: "cards", cards: [flow(1), flow(2)], now: 9, title: "t".repeat(80) })).toEqual({ op: "cards", cards: [flow(1), flow(2)], now: 1, title: "t".repeat(60) });
    for (const now of [-3, Number.NaN, "x", undefined, null]) expect(one({ op: "cards", cards: [flow()], now })).toEqual({ op: "cards", cards: [flow()], now: 0 });
    expect(one({ op: "cards", cards: [{ ...flow(), turn: "line-0001" }, { type: "no" }, { ...flow(), turn: "<b>" }], now: 0 })).toEqual({ op: "cards", cards: [{ ...flow(), turn: "line-0001" }, flow()], now: 0 });
    expect(one({ op: "cards", cards: "none" })).toEqual({ op: "cards", cards: [], now: 0 });
    expect(one({ op: "planned", plan: { ...plan, steps: ["", 5, ...Array(20).fill("Step")], repo: "", extra: true } })).toEqual({ op: "planned", plan: { ...plan, steps: Array(12).fill("Step") } });
    for (const bad of [{ ...plan, steps: [] }, { ...plan, title: "" }, null]) expect(one({ op: "planned", plan: bad })).toBeUndefined();
    expect(one({ op: "busy", busy: "asleep" })).toEqual({ op: "busy", busy: "" });
    for (const task of ["T-H0001", "T-0001"]) expect(one({ op: "given", task })).toEqual({ op: "given", task });
  });

  test("what is kept, and what the primary has to hear of", () => {
    const all = ["say", "stop", "give", "drop", "back", "call", "hang", "said", "cards", "planned", "given", "failed", "busy", "answer", "over"].map((op) => ({ op }) as IdeaOp);
    expect(all.filter(isKept).map((o) => o.op)).toEqual(["say", "drop", "back", "said", "cards", "planned", "given", "failed"]);
    expect(all.filter(isForHost).map((o) => o.op)).toEqual(["say", "stop", "give", "drop", "back", "call", "hang"]);
  });
});

describe("cards", () => {
  test("only those that can be drawn, and none that belong to the chat", () => {
    expect(readCards([flow(1), null, 5, { type: "hologram" }, { type: "flow", items: "x" }, { type: "next", items: [{ label: "Go", do: "x" }] }, own])).toEqual([flow(1), own]);
    for (const v of [null, {}, "x", 5]) expect(readCards(v)).toEqual([]);
  });

  test("the first ones make room for later ones, except the owner's ideas", () => {
    const cards = readCards([own, ...Array.from({ length: CARDS_MAX + 5 }, (_, i) => flow(i))]);
    expect(cards).toHaveLength(CARDS_MAX);
    expect([cards[0].type, cards[1], cards.at(-1)]).toEqual(["ideas", flow(6), flow(CARDS_MAX + 4)]);
    expect(readCards(Array(CARDS_MAX + 3).fill(own))).toHaveLength(CARDS_MAX);
  });
});

describe("a change", () => {
  test("the same line twice is there once, and changes nothing the second time", () => {
    const x = talk(say());
    expect(x).toMatchObject({ rev: 1, title: "Hello", lines: [{ id: "line-0001", at: AT, who: "me", text: "Hello" }] });
    expect(applyIdea(x, [say()], LATER)).toBe(x);
    expect(applyIdea(x, [say(), say("line-0003", "More")], LATER)).toMatchObject({ rev: 2, at: LATER, lines: [{ text: "Hello" }, { text: "More", at: LATER }] });
    expect(talk(say(), say()).lines).toHaveLength(1);
  });

  test("what only passes changes nothing; what is kept moves `rev` by one for a whole request", () => {
    const x = talk(say());
    expect(applyIdea(x, [{ op: "busy", busy: "think" }, { op: "stop" }, { op: "give" }, { op: "hang", call: "call-0001" }], LATER)).toBe(x);
    const y = applyIdea(x, [said(), { op: "cards", cards: [flow()], now: 0, title: "Better title" }], LATER);
    expect(y).toMatchObject({ rev: 2, title: "Better title", cards: [flow()] });
    expect(applyIdea(y, [{ op: "cards", cards: [], now: 0 }], LATER)).toMatchObject({ rev: 3, title: "Better title", at: LATER });
    expect(x).toMatchObject({ rev: 1, cards: [] }); // the one before stays as it was
  });

  test("only words move a talk to the top of the list", () => {
    const x = talk(say());
    for (const op of [{ op: "cards", cards: [flow()], now: 0 }, { op: "planned", plan }, { op: "given", task: "T-0001" }, { op: "drop" }, { op: "back" }] as IdeaOp[]) expect(applyIdea(x, [op], LATER).at).toBe(AT);
    expect(applyIdea(x, [said()], LATER).at).toBe(LATER);
  });

  test("a failure goes with the next words, a new plan can be handed over again", () => {
    const failed = applyIdea(talk(say()), [{ op: "failed", text: "No answer" }], LATER);
    expect(failed.failed).toBe("No answer");
    expect(applyIdea(failed, [say("line-0003")], LATER).failed).toBeUndefined();
    const given = applyIdea(talk(say()), [{ op: "planned", plan }, { op: "given", task: "T-0001" }], LATER);
    expect(given.plans).toEqual([{ ...plan, turn: "line-0001", task: "T-0001" }]);
    // the one that became a task stays under its line, one that did not makes room
    const two = applyIdea(given, [{ op: "planned", plan }, { op: "planned", plan: { ...plan, title: "Another" } }], LATER);
    expect([two.plans.map((p) => [p.title, p.task]), headOf(two).task]).toEqual([[["A page", "T-0001"], ["Another", undefined]], "T-0001"]);
  });

  test("a long talk keeps its last words, a title is one short line", () => {
    const many = Array.from({ length: 1600 }, (_, i) => said(`line-${10_000 + i}`, `${i}`)) as HostOp[], x = talk(...many);
    expect([x.lines.length, x.lines[0].text, x.lines.at(-1)!.text]).toEqual([1500, "100", "1599"]);
    expect([...talk(say("line-0001", `One\n two ${"😀".repeat(40)}`)).title]).toHaveLength(24);
  });

  test("a question that came before the last answer still waits, and one from the call does not", () => {
    const ids = (x: Idea) => unanswered(x.lines).map((l) => l.id), answer = (id: string, re?: string) => ({ op: "said", line: { id, at: AT, who: "noob", text: "Yes.", ...(re ? { re } : {}) } }) as HostOp;
    const x = talk(say("line-0001"), say("line-0002"), answer("line-0003", "line-0001"));
    expect([ids(x), headOf(x).waits]).toEqual([["line-0002"], true]);
    expect(ids(applyIdea(x, [answer("line-0004", "line-0002")], AT))).toEqual([]);
    expect(ids(talk(say("line-0001"), answer("line-0002", "line-gone")))).toEqual([]); // the line it names is no longer kept
    const heard: HostOp = { op: "said", line: { id: "line-0009", at: AT, who: "me", text: "Said.", spoken: true } };
    expect([ids(talk(heard)), headOf(talk(heard)).waits]).toEqual([[], undefined]);
  });

  test("words from a call go before what was typed after them", () => {
    const spoken = (id: string, who: "me" | "noob", at: string): HostOp => ({ op: "said", line: { id, at, who, text: id, spoken: true } });
    const x = applyIdea(talk(spoken("line-0001", "noob", AT)), [say("line-0002")], "2026-01-01T00:00:10Z");
    const y = applyIdea(x, [spoken("line-0003", "me", "2026-01-01T00:00:05Z"), spoken("line-0004", "noob", "2026-01-01T00:00:12Z")], LATER);
    expect(y.lines.map((l) => l.id)).toEqual(["line-0001", "line-0003", "line-0002", "line-0004"]);
  });

  test("a row of the list", () => {
    const x = talk(say(), { op: "cards", cards: [flow(1), own, flow(2)], now: 0 });
    expect(headOf(x)).toEqual({ id: "talk-0001", rev: 1, title: "Hello", made: AT, at: AT, kinds: ["flow", "ideas"], waits: true });
    expect(headOf(applyIdea(x, [said(), { op: "planned", plan }, { op: "given", task: "T-0001" }], LATER))).toEqual({ id: "talk-0001", rev: 2, title: "Hello", made: AT, at: LATER, kinds: ["flow", "ideas"], task: "T-0001" });
  });
});

describe("the branch a copy follows", () => {
  const dir = mkdtempSync(join(tmpdir(), "ideas-branch-")), PATH = process.env.PATH;
  const git = (cwd: string, ...a: string[]) => { const r = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd, stderr: "pipe", env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" } }); if (r.exitCode) throw new Error(`git ${a.join(" ")}: ${r.stderr}`); };
  const channel = (c: string) => { mkdirSync(P("channels"), { recursive: true }); writeFileSync(P("config.toml"), `[update]\nchannel = "${c}"\n`); };
  /** A project whose branches say in `v.txt` which one they are. */
  function project(name: string, ...branches: string[]) {
    const at = join(dir, "hub", `${name}.git`);
    mkdirSync(at, { recursive: true });
    git(at, "init", "-q", "-b", branches[0]!);
    for (const [i, b] of branches.entries()) { if (i) git(at, "checkout", "-q", "-b", b); writeFileSync(join(at, "v.txt"), b); git(at, "add", "-A"); git(at, "commit", "-qm", b); }
    git(at, "checkout", "-q", branches[0]!);
    return at;
  }
  /** Noob as it is installed, from this address. `known`: GitHub's own name for it. */
  function copies(origin: string, known = "") {
    const install = mkdtempSync(join(dir, "install-")), bin = join(install, "bin");
    git(install, "init", "-q"); git(install, "remote", "add", "origin", origin);
    mkdirSync(bin);
    writeFileSync(join(bin, "gh"), `#!/bin/sh\n[ "$2" = view ] && echo '${known}' || echo '[]'\n`); chmodSync(join(bin, "gh"), 0o755);
    process.env.PATH = `${bin}:${PATH}`;
    const code = ideaCode({ root: join(install, "code"), remote: (name) => `file://${dir}/hub/${name}.git`, install });
    const read = async (name: string) => { const c = await code.get(name); if (!isCopy(c)) throw new Error(c.why); return readFileSync(join(c.dir, "v.txt"), "utf8"); };
    return { ...code, read, old: (name: string) => { const t = new Date(Date.now() - 20 * 60_000); utimesSync(join(code.root, name, ".git", "noob-fresh"), t, t); } };
  }
  const list = () => writeFileSync(P("channels", "branches.md"), "---\nname: Projects\ngoal: g\nstatus: active\nrepos: acme/tool, acme/site, acme/plain\n---\n");
  afterAll(() => { process.env.PATH = PATH; for (const f of [dir, P("config.toml"), P("channels", "branches.md")]) rmSync(f, { recursive: true, force: true }); });

  test("Noob's own is read as the fleet's channel has it, and changes with the channel; any other project is not", async () => {
    project("acme/tool", "main", "nightly"); project("acme/site", "main", "nightly");
    channel("nightly"); list();
    for (const origin of ["git@github.com:Acme/Tool.git", "https://github.com/acme/tool"]) {
      channel("nightly");
      const c = copies(origin);
      expect([await c.read("acme/tool"), await c.read("acme/site")]).toEqual(["nightly", "main"]);
      channel("stable"); // at once, though it was fetched a moment ago, but not under somebody who reads it
      const free = c.hold(["acme/tool"]);
      expect(await c.read("acme/tool")).toBe("nightly");
      free();
      expect(await c.read("acme/tool")).toBe("main");
      channel("nightly");
      expect([await c.read("acme/tool"), await c.read("acme/site")]).toEqual(["nightly", "main"]);
    }
    // the installation still has the address from before the repository was renamed
    expect(await copies("git@github.com:acme/old-name.git", "acme/tool").read("acme/tool")).toBe("nightly");
    expect(await copies("git@github.com:somebody/fork.git").read("acme/tool")).toBe("main");
  });

  test("without a Nightly branch it is the first one, until there is one; what cannot be reached stays as it was", async () => {
    const at = project("acme/plain", "main");
    channel("nightly"); list();
    const c = copies("https://github.com/acme/plain.git");
    expect(await c.read("acme/plain")).toBe("main");
    c.old("acme/plain");
    expect(await c.read("acme/plain")).toBe("main");
    git(at, "checkout", "-q", "-b", "nightly"); writeFileSync(join(at, "v.txt"), "nightly"); git(at, "commit", "-qam", "n"); git(at, "checkout", "-q", "main");
    c.old("acme/plain");
    expect(await c.read("acme/plain")).toBe("nightly");
    channel("stable");
    rmSync(at, { recursive: true });
    expect(await c.read("acme/plain")).toBe("nightly");
    expect(existsSync(join(c.root, "acme/plain", ".git", "index.lock"))).toBe(false);
  });
});

describe("a public project that is not the owner's", () => {
  const dir = mkdtempSync(join(tmpdir(), "ideas-public-")), bin = join(dir, "bin"), LOG = join(dir, "git.log"), real = Bun.which("git")!, was = { ...process.env };
  const git = (cwd: string, ...a: string[]) => { const r = Bun.spawnSync([real, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd, stderr: "pipe", env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" } }); if (r.exitCode) throw new Error(`git ${a.join(" ")}: ${r.stderr}`); };
  /** Each clone or fetch: what it was started with. */
  const runs = () => readFileSync(LOG, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as { args: string[]; env: Record<string, string> }).filter((r) => r.args.some((a) => ["clone", "fetch", "reset"].includes(a)));
  function setUp(remote?: (name: string) => string) {
    rmSync(LOG, { force: true }); mkdirSync(bin, { recursive: true }); mkdirSync(P("channels"), { recursive: true });
    writeFileSync(P("config.toml"), ""); writeFileSync(P("channels", "public.md"), "---\nname: Projects\ngoal: g\nstatus: active\nrepos: acme/site\n---\n");
    writeFileSync(join(bin, "git"), `#!${process.execPath}\nconst args = process.argv.slice(2);\nrequire("node:fs").appendFileSync(${JSON.stringify(LOG)}, JSON.stringify({ args, env: process.env }) + "\\n");\nprocess.exit(Bun.spawnSync([${JSON.stringify(real)}, ...args], { stdio: ["inherit", "inherit", "inherit"] }).exitCode);\n`);
    writeFileSync(join(bin, "gh"), "#!/bin/sh\necho '[]'\n");
    for (const f of ["git", "gh"]) chmodSync(join(bin, f), 0o755);
    Object.assign(process.env, { PATH: `${bin}:${was.PATH}`, GIT_SSH_COMMAND: "ssh -i /secret/key", GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "http.extraHeader", GIT_CONFIG_VALUE_0: "Authorization: secret" });
    return ideaCode({ root: mkdtempSync(join(dir, "code-")), remote: remote ?? ((name) => `file://${dir}/hub/${name}.git`), install: dir });
  }
  for (const name of ["octo/router", "acme/site"]) { const at = join(dir, "hub", `${name}.git`); mkdirSync(at, { recursive: true }); git(at, "init", "-q", "-b", "main"); writeFileSync(join(at, "v.txt"), name); git(at, "add", "-A"); git(at, "commit", "-qm", "x"); }
  afterAll(() => { for (const k of ["GIT_SSH_COMMAND", "GIT_CONFIG_COUNT", "GIT_CONFIG_KEY_0", "GIT_CONFIG_VALUE_0"]) if (was[k] === undefined) delete process.env[k]; else process.env[k] = was[k]; process.env.PATH = was.PATH; for (const f of [dir, P("config.toml"), P("channels", "public.md")]) rmSync(f, { recursive: true, force: true }); });

  test("is fetched by a git that knows nobody: no sign-in, no key, no settings of the owner's", async () => {
    const c = setUp(), got = await c.get("Octo/Router", { allowPublic: true });
    if (!isCopy(got)) throw new Error(got.why);
    expect([got.name, readFileSync(join(got.dir, "v.txt"), "utf8")]).toEqual(["octo/router", "octo/router"]);
    const old = new Date(Date.now() - 20 * 60_000); utimesSync(join(got.dir, ".git", "noob-fresh"), old, old);
    await c.get("octo/router", { allowPublic: true });
    const theirs = runs();
    expect(theirs.map((r) => ["clone", "fetch", "reset"].find((w) => r.args.includes(w)))).toEqual(["clone", "fetch", "reset"]);
    for (const { args, env } of theirs) {
      expect(args).toContain("credential.helper=");
      expect(args.join(" ")).not.toMatch(/gh auth|ssh\.allow/);
      for (const flag of ["protocol.allow=never", "core.hooksPath=/dev/null", "core.symlinks=false", "submodule.recurse=false", "filter.lfs.smudge="]) expect(args).toContain(flag);
      expect(env).toMatchObject({ HOME: c.root, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0" });
      expect(Object.keys(env).filter((k) => /^GIT_(SSH|CONFIG_(COUNT|KEY|VALUE))/.test(k))).toEqual([]);
    }
    // the owner's own goes with their sign-in, as before
    expect(isCopy(await c.get("site", { allowPublic: true }))).toBe(true);
    const own = runs().at(-1)!;
    expect(own.args).toContain("credential.https://github.com.helper=!gh auth git-credential");
    expect(own.env.HOME).toBe(process.env.HOME!);
  });

  test("goes over https alone, to GitHub", async () => {
    const c = setUp((name) => `ssh://git@localhost:1/${name}`); // a remote of a test's own may be a file; nothing may be SSH
    expect(await c.get("octo/router", { allowPublic: true })).toEqual({ name: "octo/router", why: "failed" });
    expect(runs()[0]!.args.join(" ")).not.toContain("protocol.ssh");
  });

  test("is out of reach unless it is allowed, by its full name", async () => {
    const c = setUp();
    for (const [name, allowPublic] of [["octo/router", false], ["octo/router", undefined], ["router", true], ["-x/router", true], ["octo/..", true], ["octo/router/x", true], ["https://github.com/octo/router", true]] as const) expect(await c.get(name, { allowPublic })).toEqual({ name, why: "unknown" });
    expect(existsSync(LOG)).toBe(false);
  });

  test("counts and goes like any other copy", async () => {
    const c = setUp();
    await c.get("octo/router", { allowPublic: true });
    expect(c.here().map((x) => x.name)).toEqual(["octo/router"]);
    expect(c.lines("octo/router/v.txt", "1")).toMatchObject({ lines: ["octo/router"] });
    const old = new Date(Date.now() - 15 * 86_400_000), used = join(c.root, "octo/router/.git/noob-used");
    utimesSync(used, old, old);
    const free = c.hold(["octo/router"]); utimesSync(used, old, old);
    await c.tidy(); expect(c.here()).toHaveLength(1); // somebody reads it
    free();
    await c.tidy(); expect(c.here()).toEqual([]);
  });
});
