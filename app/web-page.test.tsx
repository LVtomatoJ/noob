// An agent's HTML page: its row in a message, the pane it opens in, and what stands in front of its own code.
import { expect, open, test } from "nsh/test";
import { pageHtml, pageTitle } from "./files";
import { go, hub, STORAGE, ts, URL } from "./testing";

const desk = { storage: STORAGE, width: 1200, height: 800, platform: "macos" as const };
const phone = { storage: STORAGE, width: 402, height: 874, platform: "ios" as const };
const sent = { id: "p1", ts: ts(8), from: "lead@mac", kind: "notice", text: "算好了", attachments: ["/media/1762650000000-cost.html", "/media/1762650000001-notes.md"] };
const page = "<!doctype html><html><head><title>图片服务\n 每月多少钱 &amp; 流量</title></head><body><script>1</script></body></html>";

test("the policy and the theme stand in front of the page's own code, and its title is read as text", () => {
  const html = pageHtml(page, true);
  expect(html.indexOf("Content-Security-Policy")).toBeLessThan(html.indexOf(page));
  expect(html).toContain("default-src 'none'");
  expect(html).not.toMatch(/connect-src|https?:/); // no network: nothing opens what default-src shuts
  expect(html).toContain("color-scheme:dark");
  expect(pageHtml(page, false)).toContain("color-scheme:light");
  expect(pageTitle(page)).toBe("图片服务 每月多少钱 & 流量");
  expect(pageTitle("<p>no title</p>")).toBe(null);
});

for (const [name, size] of [["a window", desk], ["a phone", phone]] as const) {
  test(`${name}: a page opens inside the app under its own title, without what only a text has`, async () => {
    let reads = 0;
    const app = await open("./App.tsx", { ...size, network: { ...hub([], [sent]), [`GET ${URL}/media/1762650000000-cost.html*`]: () => { reads++; return { body: page }; } } });
    await go(app, "chat");
    await app.waitFor("text:/Interactive page|互动页面/");
    expect(app.count("id:doc-attachment")).toBe(2);
    expect(reads).toBe(0); // read when it is opened
    await app.press("id:doc-attachment >> nth=0");
    await app.waitFor("id:web-page");
    await app.waitUntil(() => app.texts("id:doc-title")[0] === "图片服务 每月多少钱 & 流量");
    for (const id of ["doc-zoom-in", "doc-text-size", "doc-copy", "doc-heading"]) expect(app.shows(`id:${id}`)).toBe(false);
    const box = app.layout("id:web-page")!, pane = app.layout("id:doc-reader")!;
    expect(box.width).toBe(pane.width);
    expect(box.height).toBeGreaterThan(pane.height - 60);
    expect(reads).toBe(1);
    expect(app.openedUrls()).toEqual([]);
    await app.press("id:doc-close");
    await app.waitUntil(() => !app.shows("id:web-page"));
  });
}

test("a page that is gone says so and offers nothing to run", async () => {
  const app = await open("./App.tsx", { ...desk, network: { ...hub([], [sent]), [`GET ${URL}/media/*`]: { status: 404, body: "" } } });
  await go(app, "chat");
  await app.waitFor("id:doc-attachment");
  await app.press("id:doc-attachment >> nth=0");
  await app.waitFor("id:doc-status");
  expect(app.shows("id:web-page")).toBe(false);
});
