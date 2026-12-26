import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { noteUnservable } from "../src/cli";
import { P, readDoc, whyUnservable, writeDoc } from "../src/core";

const linux = { host: "linux-box", caps: ["os:linux", "host:linux-box", "docker", "windows-vm"] };
const macbook = { host: "macbook", caps: ["os:macos", "host:macbook", "ios", "bench"] };
const cfg: any = { host: { name: "linux-box" }, fleet: { primary: "linux-box" } };

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const beat = (h: { host: string; caps: string[] }, ageMinutes = 0, extra = {}) =>
  writeFileSync(P("fleet", "hosts", `${h.host}.json`), JSON.stringify({ ...h, busy: 0, version: "1", seen: ago(ageMinutes), ...extra }));
const inbox = (id: string) => P("tasks", "inbox", `${id}.md`);
/** A queued task, impossible for `minutes`. */
const add = (id: string, requires: string, minutes?: number, extra = {}) => writeDoc(inbox(id), { id, title: `Title of ${id}`, host: "any", requires,
  created: ago(0), ...(minutes === undefined ? {} : { parked: ago(minutes), unservable_since: ago(minutes) }), ...extra }, "body");
let told: string[] = [];
const note = () => noteUnservable(cfg, "linux-box", (text) => told.push(text));

const wipe = () => { for (const d of ["tasks", "fleet", "journal"]) rmSync(P(d), { recursive: true, force: true }); };
beforeEach(() => { wipe(); told = []; for (const d of ["journal", "logs", "tasks/inbox", "fleet/hosts"]) mkdirSync(P(d), { recursive: true }); beat(linux); beat(macbook); });
afterEach(wipe);

test("the reason names the tag nobody has, or which machine has which part of the set", () => {
  expect(whyUnservable({ requires: "gpu,ios" }, [linux, macbook])).toBe("没有机器带「gpu」标签");
  expect(whyUnservable({ requires: "windows-vm,bench" }, [linux, macbook])).toBe("没有一台机器同时带「windows-vm」（linux-box）和「bench」（macbook）");
});

test("a queued task with a misspelled tag is corrected in place", () => {
  add("T-0001", "macos,os:macos,bench");
  note();
  expect(readDoc(inbox("T-0001")).meta.requires).toBe("os:macos,bench");
  expect(readDoc(inbox("T-0001")).meta.parked).toBeFalsy();
});

test("the owner hears once, in one message, of the tasks no machine can take", () => {
  add("T-0001", "iphone 真机,ios", 11);
  add("T-0002", "windows-vm,bench", 11);
  add("T-0003", "iphone 真机", 2); // too fresh: a heartbeat with the tag may still be on its way
  note(); note();
  expect(told).toHaveLength(1);
  expect(told[0]).toContain("- T-0001 Title of T-0001：没有机器带「iphone 真机」标签");
  expect(told[0]).toContain("「windows-vm」（linux-box）");
  expect(told[0]).not.toContain("T-0003");
  expect(readdirSync(P("journal")).map((f) => readFileSync(P("journal", f), "utf8")).join("")).toContain("🚫 T-0002");
  const { meta } = readDoc(inbox("T-0001"));
  expect(meta.requires).toBe("iphone 真机,ios"); // nothing dropped
});

test("an offline machine that has the tags is a normal wait; one that runs no tasks is not", () => {
  beat(macbook, 3 * 24 * 60);
  add("T-0001", "os:macos,bench", undefined, { parked: ago(600) });
  note();
  expect(readDoc(inbox("T-0001")).meta.unservable_since).toBeUndefined();
  beat(macbook, 0, { worker_disabled: true }); // it stops having them: the grace starts now, not when the task was parked
  note();
  expect(told).toHaveLength(0);
  const { meta, body } = readDoc(inbox("T-0001"));
  writeDoc(inbox("T-0001"), { ...meta, unservable_since: ago(11) }, body);
  note();
  expect(told).toHaveLength(1);
});

test("a planner's host pin that will be relaxed is not reported", () => {
  beat(macbook, 60);
  add("T-0001", "host:gone,ios", 11, { soft_pins: "host:gone" });
  note();
  expect(told).toHaveLength(0);
});
