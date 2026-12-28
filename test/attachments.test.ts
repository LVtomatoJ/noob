import { expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { attachmentName, isDoc, isImage, recentDocs, reportTitles } from "../app/files";
import { mediaFile, mediaId } from "../cloud/src/uploads";
import { type Cfg, P, writeDoc } from "../src/core";
import { appendEvent, MEDIA, startServer, storeMedia, uploadMedia } from "../src/server";
import { localHub, MACHINE } from "./hub-local";

test("markdown attachments are documents, images are not", () => {
  expect(isDoc("/media/1731-report.md")).toBe(true);
  expect(isDoc("/media/1731-notes.markdown?token=x")).toBe(true);
  expect(isDoc("/media/1731-shot.png")).toBe(false);
});

test("a pasted document keeps its name and stays out of the image carousel while sending", () => {
  const url = "blob:https://hub.example/preview-id#" + encodeURIComponent("notes #1 50%.md");
  expect(isDoc(url)).toBe(true);
  expect(isImage(url)).toBe(false);
  expect(attachmentName(url)).toBe("notes #1 50%.md");
  expect(attachmentName("/media/report.md#section")).toBe("report.md");
});

test("only files an image decoder can read are images; logs, patches and archives get a file card", () => {
  for (const file of ["verify.log", "fix.patch", "changes.diff", "settings.json", "notes.txt", "slides.pptx", "manual.pdf", "bundle.zip", "drawing.svg"])
    expect(isImage(`/media/1794484440793-${file}?token=x`)).toBe(false);
  for (const file of ["shot.png", "photo.JPG", "anim.gif", "pic.webp", "pic.avif", "pic.heic", "pic.bmp"])
    expect(isImage(`/media/1794484440793-${file}?token=x`)).toBe(true);
  // extensionless uploads and plain blob previews still display as images
  expect(isImage("/media/1794484440793-image")).toBe(true);
  expect(isImage("blob:https://hub.example/preview-id")).toBe(true);
  expect(isImage("data:image/png;base64,AAAA")).toBe(true);
});

test("attachment names drop the storage timestamps", () => {
  expect(attachmentName("/media/1762650000000-1762650000123-push-notifications.md")).toBe("push-notifications.md");
  expect(attachmentName("https://hub.example/media/1762650000000-report.md?token=x")).toBe("report.md");
  expect(attachmentName("/media/plain.md")).toBe("plain.md");
});

test("a report keeps its name from the agent to the local hub and on to the Worker", async () => {
  const name = "发布调研.md", text = "# 如何优化发布流程\n", file = P(name);
  const server = startServer({ server: { host: "127.0.0.1", port: 0, token: MACHINE } } as Cfg, async () => {})!;
  const url = `http://127.0.0.1:${server.port}`, headers = { Authorization: `Bearer ${MACHINE}` };
  const stored: string[] = [];
  try {
    mkdirSync(P(""), { recursive: true });
    writeFileSync(file, text);
    const local = storeMedia(file);
    stored.push(local);
    const sent = await uploadMedia(file, { server: { url, token: MACHINE } } as Cfg);
    expect(sent).toBeTruthy();
    stored.push(sent!);
    for (const path of stored) {
      expect(attachmentName(path)).toBe(name);
      const r = await fetch(url + path, { headers });
      expect(await r.text()).toBe(text);
      expect(r.headers.get("content-disposition")).toContain(encodeURIComponent(name));
    }
    const h = await localHub(), form = new FormData();
    form.append("file", Bun.file(join(MEDIA, basename(local))), basename(local));
    const uploaded = await h.hub.fetch(new Request("http://hub/api/media", { method: "POST", body: form, headers }));
    const path = (await uploaded.json()).url;
    expect(attachmentName(path)).toBe(name);
    const cloud = await h.hub.fetch(new Request("http://hub" + path, { headers: { authorization: "Bearer " + h.session } }));
    expect(await cloud.text()).toBe(text);
  } finally {
    server.stop(true);
    rmSync(file, { force: true });
    for (const path of stored) rmSync(join(MEDIA, basename(path)), { force: true });
  }
});

test("an old task gets its missing titles from local report headers and the Worker's existing index", async () => {
  const id = "T-4088", title = "如何优化发布流程", text = "# " + title + "\n", path = "tasks/done/" + id + ".md";
  const server = startServer({ server: { host: "127.0.0.1", port: 0, token: MACHINE } } as Cfg, async () => {})!;
  const headers = { Authorization: "Bearer " + MACHINE }, old = "/media/1762650000010-____.md";
  try {
    writeDoc(P(path), { id, title: "Investigate" }, "Details");
    mkdirSync(MEDIA, { recursive: true });
    writeFileSync(join(MEDIA, basename(old)), text);
    appendEvent({ from: "agent", kind: "notice", ref: id, text: "Ready", attachments: [old, "/media/1762650000011-release.patch"] });
    const route = "/api/tasks/get?id=" + id;
    const local = await fetch(`http://127.0.0.1:${server.port}${route}`, { headers });
    expect(await local.json()).toMatchObject({ reportTitles: { [old]: title } });
    const h = await localHub(), form = new FormData();
    const content = Buffer.from(`---\nid: ${id}\ntitle: Investigate\n---\nDetails`).toString("base64");
    await h.machine("/api/files/commit", { body: { msg: "seed", changes: [{ path, base_version: 0, content }] } });
    form.append("file", new File([text], "____.md", { type: "text/markdown" }));
    const uploaded = await h.hub.fetch(new Request("http://hub/api/media", { method: "POST", body: form, headers }));
    const link = (await uploaded.json()).url;
    await h.machine("/api/events", { body: { from: "agent", kind: "notice", ref: id, text: "Ready", attachments: [link] } });
    expect((await h.owner(route)).json.reportTitles).toEqual({ [link]: title });
  } finally {
    server.stop(true);
    rmSync(P(path), { force: true });
    rmSync(join(MEDIA, basename(old)), { force: true });
  }
});

test("anonymous attachments are distinct by path and only their own safe media ids are looked up", () => {
  const a = "/media/1762650000010-____.md", b = "/media/1762650000013-____.md";
  const ev = { ts: new Date().toISOString(), attachments: [a, b, a] };
  expect(recentDocs([ev]).map(d => d.path)).toEqual([a, b]);
  const read: string[] = [];
  const titles = reportTitles([{ attachments: [a, b, a, "/media/plain.md", "/media/../____.md", "https://example.com/____.md"] }], id => { read.push(id); return "____.md"; });
  expect(titles).toEqual({});
  expect(read).toEqual([basename(a), basename(b)]);
  const many = Array.from({ length: 15 }, (_, i) => `/media/${1762650000100 + i}-____.md`);
  const found = reportTitles([{ attachments: many }], () => "Notes").reportTitles!;
  expect(Object.keys(found)).toEqual(many.slice(-10).reverse());
  const long = mediaId("调查".repeat(80) + ".md");
  expect(Buffer.byteLength(long)).toBeLessThan(256);
  expect(long).toEndWith("调查.md");
  expect(attachmentName(mediaId(long))).toBe(attachmentName(long));
  expect(mediaFile("/media/" + encodeURIComponent(long))).toBe(long);
  for (const p of ["/media/..", "/media/abc%2f123.md", "/media/%5cfile", "/media/%zz"]) expect(mediaFile(p)).toBeNull();
});
