// The picture of a system (app/arch.ts): at every width all of it is there, and nothing lies on anything else.
import { expect, test } from "bun:test";
import { type ArchBlock, archPlan, type Style, wrap } from "../app/arch";
import { readBlock } from "../app/blocks";

/** About as wide as the app's font sets it. */
const style = (size: number, line: number): Style => ({ line, width: (t) => [...t].reduce((n, c) => n + (c > "\u2e80" ? 1 : 0.58), 0) * size });
const styles = { place: style(17, 22), label: style(17, 22), note: style(13, 18), word: style(13, 18) };
const arch = (places: Record<string, (string | [string, string])[]>, links: string[]) => readBlock({
  type: "arch", places: Object.keys(places).map((label) => ({ label })),
  parts: Object.entries(places).flatMap(([place, parts]) => parts.map((p) => (typeof p === "string" ? { label: p, place } : { label: p[0], note: p[1], place }))),
  links: links.map((l) => { const [, from, to, label] = l.match(/^(.+?) > (.+?)(?:: (.+))?$/)!; return { from, to, label }; }),
}) as ArchBlock;

const fixtures: Record<string, ArchBlock> = {
  Noob: arch({
    客户端: [["App", "手机、网页、桌面"], ["聊天软件", "Slack、Telegram"]],
    云端: [["Worker", "登录、收发、推送"], ["SQLite", "共享状态与历史"], ["收件箱", "消息与指令"], ["技能库", "技能与版本"]],
    主机: [["对话", "理解需求"], ["自动化", "定时开始"], ["审核", "检查结果"], ["执行", "调用本地 AI"]],
    其他机器: [["领取", "在线时接单"], ["运行", "独立工作树"]],
  }, ["App > Worker: 请求", "Worker > App: 推送", "聊天软件 > 对话: 消息", "Worker > SQLite: 读写", "Worker > 收件箱: 写入", "收件箱 > 对话: 拉取", "技能库 > 执行: 技能", "自动化 > 执行: 任务", "对话 > Worker: 任务", "执行 > 审核: 结果", "领取 > Worker: 认领", "领取 > 运行", "运行 > Worker: 结果"]),
  // English at the limits: long names, notes and words, names of one letter, and more lines than there are gaps
  "a shop": arch({
    "Customer devices": [["CheckoutController", "Collects the basket and the address once"], ["p", "The page for people who have no account"], ["q", "Barcode reader"]],
    "Public gateway": [["Authentication service", "Signs customers and suppliers in"], ["RateLimiter", "Slows down whoever asks too often"], ["v", "Version switch"]],
    "Core services": [["Inventory reservation", "Holds an item for fifteen minutes"], ["PaymentOrchestrator", "Talks to three payment companies"], ["l", "Ledger, append only"], ["Recommendation engine", "What others have bought"]],
    "Storage": [["orders-primary.db", "Every order since the first one"], ["search-index/v2", "Rebuilt at night"], ["e", "Event log"]],
    "Back office": [["Fulfilment dashboard", "For the people who pack"], "Refund desk", ["xs", "Exports"]],
  }, ["CheckoutController > Authentication service: signs in with", "Authentication service > CheckoutController: session and role", "p > RateLimiter: anonymous asks", "q > v: scanned code", "RateLimiter > Inventory reservation: reserve an item", "v > PaymentOrchestrator: pay by card", "PaymentOrchestrator > l: books the amount",
    "Inventory reservation > orders-primary.db: reservation", "Recommendation engine > search-index/v2: reads", "l > e: appends", "e > Fulfilment dashboard: new orders", "orders-primary.db > Fulfilment dashboard: order details", "Refund desk > PaymentOrchestrator: give money back", "CheckoutController > Recommendation engine: asks what fits", "Fulfilment dashboard > CheckoutController: parcel is on its",
    "xs > orders-primary.db: nightly export", "p > search-index/v2: searches", "Refund desk > l: looks up", "e > xs: raw events", "q > Inventory reservation: counts stock"]),
  "one place": arch({ Server: ["a", "b", "c", "d", "e"] }, ["a > b: first", "b > c: second", "a > c: third", "c > d: fourth", "e > a: fifth", "d > b"]),
};

type Box = { x: number; y: number; w: number; h: number };
const meet = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
for (const [name, block] of Object.entries(fixtures)) test(`nothing lies on anything else and nothing is lost: ${name}`, () => {
  expect(block).toBeTruthy();
  const linked = new Map(block.links.map((l) => [[l.from, l.to].sort().join("|"), [] as string[]]));
  for (const l of block.links) if (l.label) linked.get([l.from, l.to].sort().join("|"))!.push(l.label);
  const said = [...linked.values()].filter((l) => l.length).map((l) => l.join(" · ").replace(/\s/g, "")).sort();
  for (let width = 240; width <= 1200; width += 20) {
    const m = archPlan(block, width, styles), at = `${name} at ${width}`;
    const curves = m.lines.map((l) => l.curves.flatMap(([p, q, r, s]) => Array.from({ length: 51 }, (_, k) => {
      const t = k / 50, u = 1 - t;
      return ([0, 1] as const).map((i) => u ** 3 * p[i] + 3 * u * u * t * q[i] + 3 * u * t * t * r[i] + t ** 3 * s[i]);
    })));
    const boxes: Box[] = [...m.parts, ...m.words];
    expect([at, boxes.some((a, i) => boxes.some((b, j) => j < i && meet(a, b)))]).toEqual([at, false]);
    expect([at, curves.some((c) => c.some(([x, y]) => m.parts.some((p) => x > p.x + 0.5 && x < p.x + p.w - 0.5 && y > p.y + 0.5 && y < p.y + p.h - 0.5)))]).toEqual([at, false]);
    expect([at, boxes.every((b) => b.x >= 0 && b.y >= 0 && b.x + b.w <= width && b.y + b.h <= m.height) && curves.every((c) => c.every(([x, y]) => x >= 0 && x <= width && y >= 0 && y <= m.height))]).toEqual([at, true]);
    // every line, once for both ways, and every word of it
    expect([at, m.lines.length, m.words.map((o) => o.text.join("").replace(/\s/g, "")).sort()]).toEqual([at, linked.size, said]);
    // no text is wider than its box or higher than it
    expect([at, m.parts.map((p) => [...p.label, ...p.note].join("").replace(/\s/g, ""))]).toEqual([at, block.parts.map((p) => (p.label + (p.note ?? "")).replace(/\s/g, ""))]);
    expect([at, m.parts.every((p) => [...p.label.map(styles.label.width), ...p.note.map(styles.note.width)].every((w) => w <= p.w) && p.label.length * styles.label.line + p.note.length * styles.note.line <= p.h)]).toEqual([at, true]);
    expect([at, m.places.every((p) => p.name.every((t) => styles.place.width(t) <= p.head.w) && p.head.x + p.head.w <= width && p.name.length * styles.place.line <= p.head.h)]).toEqual([at, true]);
  }
});

test("a text is broken between words, then inside a long name, and never leaves one character alone", () => {
  const ten = { line: 1, width: (t: string) => [...t].length };
  expect(wrap("Authentication service", 16, ten)).toEqual(["Authentication", "service"]);
  expect(wrap("PaymentOrchestrator", 12, ten)).toEqual(["Payment", "Orchestrator"]);
  expect(wrap("orders-primary.db", 9, ten)).toEqual(["orders-", "primary.", "db"]);
  expect(wrap("abcdefghijkl", 5, ten).join("")).toBe("abcdefghijkl");
  expect(wrap("文件同步与领取", 6, ten)).toEqual(["文件同步", "与领取"]);
  expect(wrap("手机、网页", 3, ten)).toEqual(["手机、", "网页"]);
  expect(wrap("", 5, ten)).toEqual([]);
});
