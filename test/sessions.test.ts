// Learn digest: only the owner's own words get in, and secrets never do.
import { expect, test } from "bun:test";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { P } from "../src/core";
import { collect, ownerText, readAgy, readClaude, readCodex, redact, strippers } from "../src/sessions";

// Fake values, assembled so the source never holds anything key-shaped.
const body = (n: number) => "aB3".repeat(n).slice(0, n);
const googleNew = "AQ." + body(50);
const googleOld = "AIza" + body(35);

const jsonl = (rows: unknown[]) => {
  const f = join(mkdtempSync(join(tmpdir(), "noob-sessions-")), "s.jsonl");
  writeFileSync(f, rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
  return f;
};
const codexMsg = (role: string, text: string) => ({ type: "response_item", timestamp: "2026-11-01T00:00:00Z", payload: { type: "message", role, content: [{ text }] } });
const claudeUser = (content: string) => ({ type: "user", timestamp: "2026-11-01T00:00:00Z", message: { content } });

test("redact: token families are removed", () => {
  for (const s of [googleNew, googleOld, "github_pat_" + body(30), "glpat-" + body(20), "npm_" + body(36), "hf_" + body(30), "sk_live_" + body(24), "rk_test_" + body(24), "ASIA" + "ABCDEFGHIJ234567", "ya29." + body(40), "GOCSPX-" + body(24)])
    expect(redact(`the key ${s} here`)).toBe("the key [REDACTED] here");
});

test("redact: assignments keep the name and drop the value", () => {
  expect(redact('"apiKey": "' + body(12) + '"')).toBe('"apiKey": [REDACTED]');
  expect(redact("API_KEY：" + body(12))).toBe("API_KEY：[REDACTED]");
  expect(redact("password='two words'")).toBe("password=[REDACTED]");
  expect(redact("token: [REDACTED]")).toBe("token: [REDACTED]");
  expect(redact('"password": "a\\"b c"')).toBe('"password": [REDACTED]');
});

test("redact: a huge unbroken run stays fast", () => {
  for (const s of ["x".repeat(300_000), "a.".repeat(150_000)]) {
    const start = performance.now();
    expect(redact(s)).toBe("[REDACTED]");
    expect(performance.now() - start).toBeLessThan(2000);
  }
  const text = "字".repeat(300_000) + "@0.1.9";
  const start = performance.now();
  expect(redact(text)).toBe(text);
  expect(performance.now() - start).toBeLessThan(2000);
});

test("redact: credentials in headers and URLs", () => {
  expect(redact("Authorization: Bearer " + body(40))).not.toContain(body(40));
  expect(redact("postgres://admin:" + body(12) + "@db.example.com/x")).not.toContain(body(12));
});

test("redact: keep version references, including prereleases and build metadata", () => {
  for (const ref of ["lib42@0.1.9", "lib@v2.3.4", "@scope/pkg@1.2.3-beta.1", "pkg@1.2.3-beta.next.1", "pkg@1.2.3-rc.1+build.42"]) {
    expect(redact(`使用 ${ref}，已验证。`)).toBe(`使用 ${ref}，已验证。`);
  }
  expect(redact("更新到lib42@0.1.9后重试")).toBe("更新到lib42@0.1.9后重试");
});

test("redact: mask whole addresses with numeric labels, subdomains and international domains", () => {
  for (const address of ["user@123.com", "dev+test@mail.my-site.co.uk", "a.b@1.2.3.example.COM", "用户@例子.公司", "dev@xn--fsqu00a.xn--55qx5d"]) {
    expect(redact(`Contact ${address}.`)).toBe("Contact [email].");
  }
  expect(redact("联系 dev@example.com确认")).toBe("联系 [email]确认");
  expect(redact("ssh user@192.0.2.1")).toBe("ssh [email]");
  expect(redact("dev@example.com.123")).toBe("[email]");
});

test("ownerText: a pasted CLI login URL drops its challenge", () => {
  const challenge = body(12) + "-" + body(11);
  const text = `Open this URL to log in:\n\n    https://auth.example.test/login?cli=${challenge}\n\n    Copy this code on the sign-in page:\n\n把登录提示写清楚`;
  expect(ownerText(text)).toBe(text.replace(challenge, "[REDACTED]"));
  expect(redact(`[Sign in](https://auth.example.test/login?lang=zh&cli=${challenge}&flow=manual)`)).toBe(
    "[Sign in](https://auth.example.test/login?lang=zh&cli=[REDACTED]&flow=manual)",
  );
  expect(redact(`Open **https://[::1]:8443/login?next=/docs?cli=install&cli=${challenge}**. Then sign in.`)).toBe(
    "Open **https://[::1]:8443/login?next=/docs?cli=install&cli=[REDACTED]**. Then sign in.",
  );
  expect(redact(`Open https://auth.example.test/login?cli=${challenge}. Then sign in.`)).toBe(
    "Open https://auth.example.test/login?cli=[REDACTED]. Then sign in.",
  );
  expect(redact("https://docs.example.test/guide?cli=install")).toBe("https://docs.example.test/guide?cli=install");
});

test("redact: a password named without a colon, and the code of an OAuth callback", () => {
  for (const s of ["账号 `me`，密码 `Zx9kQw7Lm2`", "密碼是 Zx9kQw7Lm2，別外傳", "口令：Zx9kQw7Lm2", "the password is Zx9kQw7Lm2", "password `Zx9kQw7Lm2`", "用这个 pk_Zx9kQw7Lm2abcdefghijkl", "http://localhost:8976/oauth/callback?code=Zx9kQw7Lm2abc&state=1"]) {
    expect(redact(s)).not.toContain("Zx9kQw7Lm2");
    expect(redact(s)).toContain("[REDACTED]");
  }
  for (const s of ["密码是什么？", "密码错误了，再试一次", "密钥 rotation 要自动", "the password is wrong", "https://shop.example/?code=SAVE10"]) expect(redact(s)).toBe(s);
});

test("redact: ordinary text is left alone", () => {
  for (const s of ["see the FAQ.md section", "AQ. is short", "AWS regions", "https://github.com/o/r/pull/1", "AIza is a prefix"]) expect(redact(s)).toBe(s);
});

test("ownerText: machine-written turns are dropped", () => {
  for (const s of [
    "The following is the Codex agent history whose request action you are assessing.",
    '<external_codex_apps_open_page>{"page_id":null}</external_codex_apps_open_page>',
    "<turn_aborted>\nThe user interrupted the previous turn on purpose.\n</turn_aborted>",
    '<artifact-content-authored-by-others x="1"/>\nThis session is being continued from a previous conversation.',
    '<in-app-browser-context source="ambient-ui-state">\nsupplied state\n</in-app-browser-context>',
  ]) expect(ownerText(s)).toBeNull();
  expect(ownerText("改成图标，别留文字")).toBe("改成图标，别留文字");
});

test("ownerText: wrappers are removed and the owner's words kept", () => {
  expect(ownerText('<in-app-browser-context source="x">state</in-app-browser-context>\n把按钮对齐')).toBe("把按钮对齐");
  expect(ownerText("# Files mentioned by the user:\n\n## a.jpg: /tmp/a.jpg\n\n## My request for Codex:\n这张图的边距不对\n")).toBe("这张图的边距不对");
});

test("[learn] strip: what other tools wrote as the user is cut, in order, and the owner's words stay", () => {
  const { learn } = Bun.TOML.parse(String.raw`
[learn]
strip = ['^Summary so far:[\s\S]*\n\nTyped:\n', '(?:^|\n\n)\[bot message\][\s\S]*', '(']`) as any;
  const strip = strippers({ learn }), bot = "[bot message]\n\nThe build is done.";
  expect(strip).toHaveLength(2); // one that is no regular expression is skipped, the others still work
  expect(ownerText(bot, strip)).toBeNull();
  expect(ownerText(`颜色再淡一点\n\n${bot}`, strip)).toBe("颜色再淡一点");
  expect(ownerText(`Summary so far:${"\nhistory".repeat(500)}\n\nTyped:\nold\n\nTyped:\n先别发布，再看一遍`, strip)).toBe("先别发布，再看一遍");
  expect(ownerText(`Summary so far:\n\nTyped:\n${bot}`, strip)).toBeNull();
  expect(ownerText("Summary so far:\n\nTyped:\n<task-notification>done</task-notification>", strip)).toBeNull();
  expect(ownerText(`看看这段\n<pasted_content id="1">\n\n${bot}\n</pasted_content id="1">\n为什么这么说？`, strip)).toBe("看看这段\n[pasted]\n为什么这么说？");
  expect(readClaude(jsonl([claudeUser(bot), claudeUser("继续做这个功能")]), "proj", strip).map((t) => t.text)).toEqual(["继续做这个功能"]);
  expect(readCodex(jsonl([codexMsg("user", bot), codexMsg("user", "继续做这个功能")]), strip).map((t) => t.text)).toEqual(["继续做这个功能"]);
  expect(strippers({})).toEqual([]);
  expect(ownerText(bot)).toBe(bot); // nothing is cut unless the owner says so
});

test("collect: a card's line says how it was answered", () => {
  const dir = mkdtempSync(join(tmpdir(), "noob-learn-"));
  mkdirSync(P("decisions", "closed"), { recursive: true });
  const cards = [["D-9001", "owner(cli@box)"], ["D-9002", "owner(chat)"], ["D-9003", "judge"]].map(([id, by]) => {
    const f = P("decisions", "closed", `${id}.md`);
    writeFileSync(f, `---\nid: ${id}\nquestion: Ship ${id}?\nanswer: A\nanswered: 2099-01-01T00:00:00Z\nanswered_by: ${by}\n---\n`);
    return f;
  });
  const digest = readFileSync(collect({ learn: { history: false, claude_dir: dir, codex_dir: dir } } as any, { full: true }).file!, "utf8");
  for (const f of cards) rmSync(f);
  expect(digest).toMatch(/hub-decision D-9001 .*→ owner\(cli@box\): \*\*A\*\*/);
  expect(digest).toMatch(/hub-decision D-9002 .*→ owner\(chat\): \*\*A\*\*/);
  expect(digest).not.toContain("D-9003");
});

test("ownerText: a secret across the length cap is redacted, not cut", () => {
  expect(ownerText("x".repeat(1490) + " " + googleNew)).not.toContain(googleNew.slice(0, 12));
});

test("readers: fleet planner and medic sessions are dropped whole", () => {
  for (const p of ["You place tasks for an AI agent fleet running on several machines.", "You are the Noob MEDIC on this machine. Something is broken; fix it.", "You are the Noop MEDIC on this machine. Something is broken; fix it."]) {
    expect(readCodex(jsonl([codexMsg("user", p), codexMsg("user", "should not appear")]))).toEqual([]);
    expect(readClaude(jsonl([claudeUser(p), claudeUser("should not appear")]), "proj")).toEqual([]);
  }
});

test("readers: the previous AI message is redacted before it is shortened", () => {
  const turns = readCodex(jsonl([codexMsg("assistant", googleNew + " " + "y".repeat(380)), codexMsg("user", "继续做这个功能")]));
  expect(turns).toHaveLength(1);
  expect(turns[0].prev).not.toContain(googleNew.slice(-20));
});

test("collect: a machine whose owner said no keeps its conversations to itself, and a later yes still finds them", () => {
  const dir = mkdtempSync(join(tmpdir(), "noob-learn-"));
  const f = join(dir, "claude", "-home-me-proj", "s.jsonl");
  mkdirSync(join(f, ".."), { recursive: true });
  writeFileSync(f, JSON.stringify(claudeUser("把按钮对齐")) + "\n");
  utimesSync(f, new Date(Date.now() - 1_800_000), new Date(Date.now() - 1_800_000));
  const learn = { claude_dir: join(dir, "claude"), codex_dir: join(dir, "codex") };
  const local = P("config.local.toml");
  rmSync(local, { force: true });
  expect(collect({ learn } as any)).toMatchObject({ turns: 0, sessions: 0 }); // an install that stopped before it could ask
  mkdirSync(P(), { recursive: true }); writeFileSync(local, "");
  expect(collect({ learn: { ...learn, history: false } } as any)).toMatchObject({ turns: 0, sessions: 0 });
  expect(collect({ learn: { ...learn, history: false } } as any, { full: true })).toMatchObject({ turns: 0, sessions: 0 });
  expect(collect({ learn: { ...learn, history: true } } as any).turns).toBe(1);
  rmSync(local);
});

test("collect: Antigravity is read only after a yes of its own, and then only what was typed there", () => {
  const dir = mkdtempSync(join(tmpdir(), "noob-learn-")), local = P("config.local.toml");
  const claude = join(dir, "claude", "-home-me-proj", "s.jsonl"), agy = join(dir, "agy", "history.jsonl");
  mkdirSync(join(claude, ".."), { recursive: true }); mkdirSync(join(agy, "..", "brain", "c1"), { recursive: true });
  writeFileSync(claude, JSON.stringify(claudeUser("把按钮对齐")) + "\n");
  utimesSync(claude, new Date(Date.now() - 1_800_000), new Date(Date.now() - 1_800_000));
  const at = Date.now() - 60_000;
  const typed = (display: string, over: object = {}) => JSON.stringify({ display, timestamp: at, workspace: "/home/me/shop", conversationId: "c1", ...over }) + "\n";
  writeFileSync(agy, typed("标题再短一点", { conversationId: undefined }) + typed("标题再短一点") + typed("/model", { type: "slash_command" }) + typed("You are Noob, an agent. Do the task.")
    + typed(`用这个 ${googleNew}`, { conversationId: "c2" }) + typed("[bot message] build done") + typed("no time", { timestamp: null }) + "null\n{broken\n");
  writeFileSync(join(agy, "..", "brain", "c1", "transcript.jsonl"), typed("Written by a program"));
  const learn = { claude_dir: join(dir, "claude"), codex_dir: join(dir, "codex"), antigravity_dir: join(dir, "agy"), strip: ["^\\[bot message\\].*"] };
  const read = (more: object, opts = { full: true }) => { const r = collect({ learn: { ...learn, ...more } } as any, opts); return { ...r, text: r.file ? readFileSync(r.file, "utf8") : "" }; };
  rmSync(local, { force: true });
  expect(read({ antigravity: true })).toMatchObject({ turns: 0, sessions: 0 }); // an install that stopped before it could ask
  mkdirSync(P(), { recursive: true }); writeFileSync(local, "");
  for (const no of [{}, { history: true }, { history: true, antigravity: false }, { antigravity: "false" }]) {
    const r = read(no);
    expect([r.turns, r.text.includes("把按钮对齐"), r.text.includes("标题再短一点")]).toEqual([1, true, false]);
  }
  const r = read({ history: false, antigravity: true });
  expect([r.turns, r.sessions, r.text.includes("把按钮对齐")]).toEqual([2, 2, false]);
  expect(r.text).toContain("## shop");
  expect(r.text).toContain("agy] 标题再短一点");
  expect(r.text).not.toMatch(/Written by a program|bot message|You are Noob/);
  expect(r.text).not.toContain(googleNew);
  // it is one file for every conversation, so it is read while one goes on, and only what is new
  const later = Date.now() + 5_000;
  appendFileSync(agy, typed("颜色再淡一点", { timestamp: later }));
  utimesSync(agy, new Date(later), new Date(later));
  const next = read({ history: false, antigravity: true }, { full: false });
  expect([next.turns, next.text.includes("颜色再淡一点"), next.text.includes("标题再短一点")]).toEqual([1, true, false]);
  expect(readAgy(agy).map((t) => t.text)).toContain("[bot message] build done"); // nothing is cut unless the owner says so
  rmSync(local);
});

test("collect: a session file that changes only re-sends turns newer than the last read", () => {
  const dir = mkdtempSync(join(tmpdir(), "noob-learn-"));
  const f = join(dir, "claude", "-home-me-proj", "s.jsonl");
  mkdirSync(join(f, ".."), { recursive: true });
  const cfg = { learn: { claude_dir: join(dir, "claude"), codex_dir: join(dir, "codex") } } as any;
  const ago = (min: number) => new Date(Date.now() - min * 60_000);
  const age = (min: number) => utimesSync(f, ago(min), ago(min));
  mkdirSync(P(), { recursive: true }); writeFileSync(P("config.local.toml"), "[host]\n"); // a machine set up before there was a question
  writeFileSync(f, JSON.stringify(claudeUser("把按钮对齐")) + "\n");
  age(30);
  expect(collect(cfg).turns).toBe(1);
  appendFileSync(f, JSON.stringify({ type: "system", subtype: "compact_boundary", timestamp: ago(25).toISOString() }) + "\n");
  age(25);
  expect(collect(cfg).turns).toBe(0);
  appendFileSync(f, JSON.stringify({ ...claudeUser("改成图标"), timestamp: ago(20).toISOString() }) + "\n");
  age(20);
  const r = collect(cfg);
  expect(r.turns).toBe(1);
  expect(readFileSync(r.file!, "utf8")).not.toContain("把按钮对齐");
  rmSync(P("config.local.toml"));
});
