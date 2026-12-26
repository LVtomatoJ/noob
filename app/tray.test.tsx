import { describe, expect, test } from "nsh/test";
import { lang } from "./i18n";
import { atIcon, type TrayCard, type TrayChat, trayMenu } from "./tray";

type Item = { label?: string; role?: string; submenu?: Item[]; onSelect?: () => void };
const labels = (m: unknown[]) => (m as Item[]).map((i) => ("type" in i ? "---" : i.label ?? i.role));
const chat = (calls: string[], over: Partial<TrayChat> = {}): TrayChat => ({ waits: 0, cards: [], review: () => calls.push("review"), settings: () => calls.push("settings"), panel: () => null, ...over });

describe("tray menu", () => {
  test("signed out: open and quit", () => {
    lang.set("en");
    const t = trayMenu(null, () => {});
    expect(t.tooltip).toBe("Noob");
    expect(labels(t.menu)).toEqual(["Open Noob", "---", "Quit Noob"]);
  });

  test("signed in: what waits is listed, and a decision is answered from its submenu without the window", () => {
    lang.set("zh");
    const calls: string[] = [];
    const cards: TrayCard[] = [
      { title: "合并 PR 42 吗？", open: () => calls.push("open 1"), answers: [{ label: "合并", give: () => calls.push("A") }, { label: "关闭", give: () => calls.push("B") }] },
      { title: `Noob 想做\n这 2 件事${"，".repeat(80)}`, open: () => calls.push("open 2"), answers: [] },
    ];
    const t = trayMenu(chat(calls, { waits: 3, cards }), () => calls.push("show")), m = t.menu as Item[];
    expect(t.tooltip).toBe("Noob · 3 件等你");
    expect(labels(t.menu).slice(0, 4)).toEqual(["打开 Noob", "---", "3 件等你", "合并 PR 42 吗？"]);
    expect(labels(t.menu).slice(5)).toEqual(["---", "设置…", "---", "退出 Noob"]);
    expect(m[4].label!.length).toBe(60);
    expect(m[4].label).not.toContain("\n");
    expect(labels(m[3].submenu!)).toEqual(["合并", "关闭", "---", "看依据…"]);
    m[3].submenu![1].onSelect!();
    expect(calls).toEqual(["B"]);
    m[3].submenu![3].onSelect!();
    m[4].onSelect!();
    m[2].onSelect!();
    m[6].onSelect!();
    expect(calls.slice(1)).toEqual(["show", "open 1", "show", "open 2", "show", "review", "show", "settings"]);
    lang.set("en");
  });

  test("nothing waiting: no such item", () => {
    lang.set("en");
    expect(labels(trayMenu(chat([]), () => {}).menu)).toEqual(["Open Noob", "---", "Settings…", "---", "Quit Noob"]);
  });
});

describe("the small window's place", () => {
  const b = (x: number, y: number, width: number, height: number) => ({ origin: { x, y }, size: { width, height } });
  const mac = { primary: true, bounds: b(0, 0, 1440, 900), visibleBounds: b(0, 25, 1440, 800) };
  const size = { width: 384, height: 400 };
  test("under a menu bar's icon, over a taskbar's, and never off the screen", () => {
    expect(atIcon(b(700, 0, 30, 24), size, [mac])).toEqual({ x: 523, y: 33 });
    expect(atIcon(b(1400, 0, 30, 24), size, [mac])).toEqual({ x: 1048, y: 33 });
    const win = { primary: true, bounds: b(0, 0, 1920, 1080), visibleBounds: b(0, 0, 1920, 1032) };
    expect(atIcon(b(1700, 1040, 24, 24), size, [win])).toEqual({ x: 1520, y: 624 });
    // a second screen to the left has its own menu bar
    expect(atIcon(b(-300, 0, 30, 24), size, [mac, { primary: false, bounds: b(-1920, 0, 1920, 1080), visibleBounds: b(-1920, 25, 1920, 1055) }])).toEqual({ x: -477, y: 33 });
    // higher than the screen has room for: from the top
    expect(atIcon(b(1700, 1040, 24, 24), { width: 384, height: 2000 }, [win]).y).toBe(8);
  });
});
