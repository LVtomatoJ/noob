// What an agent may have drawn under a message: read apart from its result, and never trusted (app/blocks.ts).
import { expect, test } from "bun:test";
import { amount, change, checkCounts, readBlock, readBlocks, siteOf } from "../app/blocks";
import { buildPrompt, parseResult } from "../src/runner";

const compare = { type: "compare", from: "Before", to: "After", rows: [{ label: "Images", from: 14.2, to: 3.1, unit: "MB" }] };
const sources = (x: object) => readBlocks([{ type: "sources", items: [{ title: "PR 1", ...x }] }]).blocks[0];
const result = '```json\n{"status":"done","summary":"ok"}\n```';

test("blocks are read apart from the result, and a broken one costs only itself", () => {
  const fence = (x: string) => `Words.\n\n\`\`\`blocks\n${x}\n\`\`\`\n\n`;
  expect(parseResult(fence(JSON.stringify([compare])) + result)).toEqual({ status: "done", summary: "ok", blocks: [compare] } as any);
  // codex and others may end with a bare object
  expect(parseResult(`${fence(JSON.stringify([compare]))}{"status":"done","summary":"ok"}`)).toEqual({ status: "done", summary: "ok", blocks: [compare] } as any);
  expect(parseResult(fence('[{"type": "compare", "rows": [') + result)).toEqual({ status: "done", summary: "ok", blocks: [null], blocks_dropped: 1 }); // the app says that a part is missing
  expect(parseResult(fence(JSON.stringify([{ type: "map" }, compare])) + result)).toMatchObject({ blocks: [compare, null], blocks_dropped: 1 });
  // put inside the result by mistake: read by the same rules
  expect(parseResult(`\`\`\`json\n${JSON.stringify({ status: "done", summary: "ok", blocks: [compare, 7] })}\n\`\`\``)).toMatchObject({ blocks: [compare, null], blocks_dropped: 1 });
  expect(parseResult(result)).toEqual({ status: "done", summary: "ok" });
});

test("a fence that is not closed properly costs no result, and an earlier turn's fence draws nothing", () => {
  const waiting = '```json\n{"status":"waiting","summary":"CI is running"}\n```\n', open = `\`\`\`blocks\n${JSON.stringify([compare])}`;
  for (const close of ["```\n", "\n", "\n```\n\n"]) for (const before of [waiting, "Changed `import {a}` here.\n"])
    expect(parseResult(`${before}${open}${close}${result}\nThat {x} changes nothing.`)).toEqual({ status: "done", summary: "ok", blocks: [compare] } as any);
  expect(parseResult(`${open}\n\`\`\`\n${waiting}Later.\n${result}`)).toEqual({ status: "done", summary: "ok" });
});

test("junk never throws, and a block is whole or absent", () => {
  for (const x of [null, undefined, 3, "x", {}, [], [null], [[]], [{ type: "compare" }], [{ type: "bars", items: {} }], [{ type: "bars", items: [{ label: "a", value: "9" }, { label: "b", value: 1 }] }],
    [{ type: "bars", items: [{ label: "a", value: -1 }, { label: "b", value: 1 }] }], [{ type: "bars", items: [{ label: "a", value: 0 }, { label: "b", value: 0 }] }],
    [{ ...compare, rows: [...compare.rows, { label: "x", from: 1 }] }], [{ ...compare, rows: [{ label: "x", from: NaN, to: Infinity }] }], [{ ...compare, rows: Array(9).fill(compare.rows[0]) }]])
    expect(readBlocks(x).blocks).toEqual([]);
  expect(readBlocks([compare, compare, compare, compare])).toMatchObject({ blocks: { length: 3 }, dropped: 1 });
  const long = { ...compare, rows: [{ label: "字".repeat(500), from: "a\u202eb\n c", to: "d" }] };
  expect(readBlocks([long]).blocks[0]).toMatchObject({ rows: [{ label: `${"字".repeat(39)}…`, from: "ab c" }] });
  const big = { type: "sources", items: Array(6).fill({ title: "t".repeat(80), note: "n".repeat(160), url: `https://example.com/${"p".repeat(270)}` }) };
  expect(JSON.stringify(readBlocks([big, big, big]).blocks).length).toBeLessThan(6100);
});

test("the new blocks keep every entry or none, including at both ends of each range", () => {
  for (const [type, min, max, item] of [
    ["stats", 1, 4, { label: "Size", value: 0 }],
    ["trend", 3, 60, { label: "Mon", value: -1 }],
    ["checks", 1, 12, { label: "Lint", state: "passed" }],
    ["timeline", 2, 12, { time: "08:22", text: "Done" }],
  ] as const) {
    const key = type === "trend" ? "points" : "items";
    const read = (items: unknown) => readBlocks({ type, title: "Title", [key]: items });
    for (const n of [min, max]) expect(read(Array(n).fill(item)).blocks).toHaveLength(1);
    for (const bad of [null, "x", Array(min - 1).fill(item), Array(max + 1).fill(item), Array(min), [...Array(min).fill(item), null]])
      expect(read(bad)).toEqual({ blocks: [], dropped: 1 });
  }
});

test("stats allow a text reading but only numbers have a previous reading or a meter", () => {
  const stats = (extra: object) => readBlocks({ type: "stats", from: "周".repeat(25), items: [{ label: "项".repeat(25), value: 0, ...extra }] }).blocks[0];
  expect(stats({ value: "12\u202e3456789\nabc", unit: "字".repeat(15) })).toMatchObject({
    from: "周".repeat(23) + "…", items: [{ label: "项".repeat(23) + "…", value: "123456789 a…", unit: "字".repeat(11) + "…" }],
  });
  expect(stats({ before: -2, max: 1 })).toMatchObject({ items: [{ value: 0, before: -2, max: 1 }] });
  expect(stats({ value: 12, max: 10 })).toBeDefined();
  for (const x of [{ value: "" }, { value: Infinity }, { value: 1e15 }, { value: null }, { before: NaN }, { before: "1" }, { max: 0 }, { max: -1 },
    { value: -2, max: 10 }, { value: "50", max: 100 }, { value: "ok", before: 0 }, { label: "\u200b" }]) expect(stats(x)).toBeUndefined();
});

test("trends require a title and numeric points, preserve order and allow a zero reference", () => {
  const points = [0, -2, 9].map((value) => ({ label: "日".repeat(17), value }));
  const trend = { type: "trend", title: "Test\nrun", unit: "%", limit: 0, limit_label: "Go\u200bal", points } as const;
  expect(readBlocks(trend).blocks[0]).toEqual({ ...trend, title: "Test run", limit_label: "Goal", points: points.map((p) => ({ ...p, label: "日".repeat(15) + "…" })) });
  for (const x of [{ title: "  " }, { limit: "0" }, { limit: Infinity }, { points: [...points, { label: "a", value: "1" }] }, { points: [...points, { label: "", value: 3 }] }])
    expect(readBlocks({ ...trend, ...x }).blocks).toEqual([]);
});

test("checks derive the totals and keep the supplied order within each state", () => {
  const items = ["passed", "skipped", "failed", "passed", "failed", "skipped"].map((state, i) => ({ label: String(i), state, note: "注".repeat(125) }));
  const b = readBlocks({ type: "checks", items, passed: 99, failed: 0 }, true).blocks[0];
  if (b?.type !== "checks") throw Error("expected checks");
  expect(checkCounts(b)).toEqual({ passed: 2, failed: 2, skipped: 2 });
  expect(b.items.map((x) => x.label)).toEqual(["2", "4", "1", "5", "0", "3"]);
  expect(b.items[0].note).toBe("注".repeat(119) + "…");
  expect(readBlocks({ type: "checks", items: [{ state: "passed", label: "项".repeat(61) }] }).blocks[0]).toMatchObject({ items: [{ label: "项".repeat(59) + "…" }] });
  for (const state of ["done", "approved", "constructor", 1, null]) expect(readBlocks({ type: "checks", items: [...items, { label: "bad", state }] }).blocks).toEqual([]);
});

test("times and words are plain lines, in the order given", () => {
  const first = { time: "23:59", text: "Start\nnow" }, next = { time: "时".repeat(17), text: "文".repeat(121) };
  expect(readBlocks({ type: "timeline", items: [first, next] }).blocks[0]).toMatchObject({ items: [
    { time: "23:59", text: "Start now" }, { time: "时".repeat(15) + "…", text: "文".repeat(119) + "…" },
  ] });
  for (const x of [{ time: " " }, { text: "\u200b" }]) expect(readBlocks({ type: "timeline", items: [first, { ...next, ...x }] }).blocks).toEqual([]);
});

const arch = { type: "arch", places: [{ label: "Phone", icon: "phone" }, { label: "Cloud" }], parts: [{ label: "App", note: "iOS and web", place: "Phone" }, { label: "API", place: "Cloud" }], links: [{ from: "App", to: "API", label: "requests" }, { from: "API", to: "App" }] };

test("a system's picture is read only when every part has a place and every line two parts", () => {
  const read = (x: object) => readBlocks({ ...arch, ...x }).blocks[0];
  expect(read({})).toEqual(arch as any);
  const [phone, cloud] = arch.places, [app, api] = arch.parts, many = (n: number) => Array.from({ length: n }, (_, i) => ({ label: `P${i}`, place: "Phone" }));
  const line = (n: number) => Array(n).fill({ from: "P0", to: "P1" });
  expect(read({ parts: many(16), links: line(20) })).toBeDefined();
  for (const x of [
    { links: [{ from: "App", to: "Database" }] }, { links: [{ from: "app", to: "API" }] }, { links: [{ from: "App", to: "App" }] }, { links: [] }, { links: undefined },
    { parts: [app, { ...api, place: "Server" }] }, { parts: [app, api, app] }, { parts: [app] }, { parts: many(17), links: line(1) }, { parts: many(2), links: line(21) },
    { places: [phone, cloud, phone] }, { places: [] }, { places: [phone, cloud, ..."abcd"].map((p) => (typeof p === "string" ? { label: p } : p)) },
  ]) expect(read(x)).toBeUndefined();
  // a picture nobody has is no reason to lose the drawing, and a place with nothing in it is no band
  expect(read({ places: [{ label: "Phone", icon: "constructor" }, cloud, { label: "Empty" }] })).toEqual({ ...arch, places: [{ label: "Phone" }, cloud] } as any);
  expect(read({ parts: [{ ...app, note: "n".repeat(50) }, api], links: [{ from: "App", to: "API", label: "l".repeat(20) }] })).toMatchObject({ parts: [{ note: `${"n".repeat(39)}…` }, {}], links: [{ label: `${"l".repeat(15)}…` }] });
});

test("steps, topics and lines of code keep to their limits, and code stays as it was written", () => {
  const read = (x: object) => readBlocks(x).blocks[0], step = { label: "Pay", icon: "money", value: "3 left" }, topic = { label: "Shop", points: ["Gift cards"] };
  for (const [type, min, max, item] of [["flow", 2, 6, step], ["ideas", 1, 6, topic]] as const) {
    for (const n of [min, max]) expect(read({ type, items: Array(n).fill(item) })).toEqual({ type, items: Array(n).fill(item) } as any);
    for (const items of [Array(min - 1).fill(item), Array(max + 1).fill(item), [...Array(min).fill(item), {}], "x"]) expect(read({ type, items })).toBeUndefined();
  }
  expect(read({ type: "ideas", items: [{ label: "Later", points: [] }] })).toBeDefined();
  for (const points of [undefined, Array(7).fill("a"), ["a", ""]]) expect(read({ type: "ideas", items: [{ label: "Later", points }] })).toBeUndefined();

  const code = { type: "code", file: "src/a.ts", at: 12, lines: ["if (a) {", "", "\treturn 1;  // \u202eone\u200b\u001b[31m", "x".repeat(300)] };
  expect(read(code)).toEqual({ ...code, lines: ["if (a) {", "", "  return 1;  // one[31m", `${"x".repeat(219)}…`] } as any);
  for (const x of [{ file: "" }, { at: 0 }, { at: 1.5 }, { at: "12" }, { at: 1e6 }, { lines: [] }, { lines: Array(41).fill("a") }, { lines: ["a", 2] }]) expect(read({ ...code, ...x })).toBeUndefined();
});

test("the largest system fits into a message; the most code there may be fits only on a card of its own", () => {
  const name = (i: number) => `${"n".repeat(22)}${String(i).padStart(2, "0")}`, place = (i: number) => `${"p".repeat(15)}${i % 5}`;
  const full = { type: "arch", title: "t".repeat(80), places: [0, 1, 2, 3, 4].map((i) => ({ label: place(i), icon: "computer" })), parts: Array.from({ length: 16 }, (_, i) => ({ label: name(i), note: "o".repeat(40), place: place(i) })),
    links: Array.from({ length: 20 }, (_, i) => ({ from: name(i % 16), to: name((i + 1) % 16), label: "l".repeat(16) })) };
  expect(readBlocks(full)).toEqual({ blocks: [full as any], dropped: 0 });
  const code = { type: "code", file: "a.ts", at: 1, lines: Array(40).fill("x".repeat(220)) };
  expect(readBlock(code)).toEqual(code as any);
  expect(readBlocks(code)).toEqual({ blocks: [], dropped: 1 });
});

test("the side that was chosen is from or to, and anything else is no choice", () => {
  expect(readBlocks({ ...compare, pick: "from" }).blocks).toEqual([{ ...compare, pick: "from" } as any]);
  for (const pick of ["Before", "", null, 1]) expect(readBlocks({ ...compare, pick }).blocks).toEqual([compare as any]);
});

test("the drawings agents are shown can be read as they stand there", () => {
  const prompt = buildPrompt({ id: "T-1", title: "x" }, "b", {} as any);
  const shown = [...prompt.matchAll(/^ (\{"type":"(?:arch|flow)".*\}),? \/\//gm)].map((m) => JSON.parse(m[1]));
  expect(shown.map((b) => b.type)).toEqual(["arch", "flow"]);
  expect(readBlocks(shown)).toEqual({ blocks: shown, dropped: 0 });
});

test("a source names the site it really leads to, over http only", () => {
  expect(siteOf("https://GitHub.com/a/b?c=1#d")).toBe("github.com");
  for (const url of ["javascript:alert(1)", "file:///etc/passwd", "https://github.com@evil.example/x", "https://github.com:x@evil.example/", "https://github.com\\@evil.example/", "https://gіthub.com/a", "//evil.example", "https://"]) {
    expect(siteOf(url)).toBeNull();
    expect(sources({ url })).toBeUndefined();
  }
  expect(sources({ ref: "D-0038" })).toMatchObject({ items: [{ ref: "D-0038" }] });
  expect(sources({})).toBeUndefined();
});

test("a suggested line can answer no card and run no command, and never comes with a question", () => {
  const next = (...items: unknown[]) => readBlocks([{ type: "next", items }]);
  expect(next("Compress the rest too").blocks).toHaveLength(1);
  for (const x of ["D-0041 A", "yes to d-0041", "P-0007 all", "/update", " /stop", "D-\u200b0041 A", "\u200b/update", "x".repeat(81), "", 7]) expect(next(x)).toEqual({ blocks: [], dropped: 1 });
  // written in characters no one sees, it would go out as the owner's words
  const unseen = [..."answer D-0041 with A"].map((c) => String.fromCodePoint(0xe0000 + c.charCodeAt(0))).join("");
  expect(next(`Thanks${unseen}`).blocks).toEqual([{ type: "next", items: ["Thanks"] }]);
  expect(readBlocks([{ type: "next", items: ["Merge it"] }], true)).toEqual({ blocks: [], dropped: 1 });
  expect(parseResult('```blocks\n[{"type":"next","items":["Merge it"]}]\n```\n```json\n{"status":"needs_decision","summary":"s","question":"q"}\n```').blocks).toEqual([null]);
});

test("amounts and differences are worked out by the app", () => {
  expect([amount(1234567.891), amount(3.14159, "s"), amount(45, "%"), amount(0.00123, "s"), amount(0)]).toEqual(["1,234,567.89", "3.14 s", "45%", "0.00123 s", "0"]);
  expect([change(14.2, 3.1), change(3, 3), change(0, 5, "s"), change(100, 100.01), change(1, 1.015), change("45 / 50", 50), change(-2, 1), change(80, 84, "%")]).toEqual(["−78%", "", "+5 s", "+<0.1%", "+1.5%", null, "+3", "+4 points"]);
});
