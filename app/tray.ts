// The tray icon (the menu bar on macOS, the notification area on Windows, a StatusNotifierItem on Linux): how many things
// wait beside it, the small window a press opens under it (tray-window.tsx), and the menu, which can answer too.
import { effect, type JSX, platform, signal, untracked } from "nsh";
import { Application, currentWindow, displays, isAvailable as hasWindow, Tray, Window, type Display, type MenuItem } from "nsh/desktop";
import type { Bounds, Point, Size } from "nsh/types";
import { L } from "./i18n";
import { headline } from "./today";
import icon from "./tray.svg";
import waitingIcon from "./tray-waiting.svg";

/** The id of the small window. */
export const TRAY = "tray";
const WIDTH = 384;
/** What the menu lists before it leaves the rest to the window. */
const CARDS = 6;

/** One thing that waits, with the answers one press can give. */
export type TrayCard = { title: string; answers: { label: string; give: () => void }[]; open: () => void };
/** What the small window needs from the one that opened it: `room` is how high it may grow. */
export type TrayFrame = { room: number; onHeight: (height: number) => void; close: () => void; show: () => void };
/** What the signed-in app adds: what waits, what the small window shows, and where the menu's items go. */
export type TrayChat = { waits: number; cards: TrayCard[]; review: () => void; settings: () => void; panel: (frame: TrayFrame) => JSX.Element };

const cut = (s: string) => { const one = s.replace(/\s+/g, " ").trim(); return one.length > 60 ? `${one.slice(0, 59)}…` : one; };

/** The tray's tooltip and menu for `chat` (null while signed out); `show` brings the window to the front. */
export function trayMenu(chat: TrayChat | null, show: () => void): { tooltip: string; menu: MenuItem[] } {
  const n = chat?.waits ?? 0, sep = { type: "separator" } as const;
  const items: (MenuItem | false)[] = [
    { label: L("Open Noob", "打开 Noob"), onSelect: show },
    n > 0 && sep,
    n > 0 && { label: headline(n, 0), onSelect: () => { show(); chat!.review(); } },
    ...(chat?.cards ?? []).slice(0, CARDS).map((c): MenuItem => {
      const open = () => { show(); c.open(); };
      return c.answers.length ? { label: cut(c.title), submenu: [...c.answers.map((a) => ({ label: cut(a.label), onSelect: a.give })), sep, { label: L("Take a look…", "看依据…"), onSelect: open }] } : { label: cut(c.title), onSelect: open };
    }),
    !!chat && sep,
    !!chat && { label: L("Settings…", "设置…"), onSelect: () => { show(); chat.settings(); } },
    sep,
    { role: "quit", label: L("Quit Noob", "退出 Noob") },
  ];
  return { tooltip: n > 0 ? `Noob · ${headline(n, 0)}` : "Noob", menu: items.filter((i): i is MenuItem => !!i) };
}

/** Where a window of `size` stands at the icon: under it where the icon is in the upper half of its screen (a menu bar), else over it (a taskbar), and all of it on that screen. */
export function atIcon(at: Bounds, size: Size, screens: readonly Pick<Display, "bounds" | "visibleBounds" | "primary">[]): Point {
  const x = at.origin.x + at.size.width / 2, y = at.origin.y + at.size.height / 2;
  const inside = (b: Bounds) => x >= b.origin.x && x < b.origin.x + b.size.width && y >= b.origin.y && y < b.origin.y + b.size.height;
  const d = screens.find((s) => inside(s.bounds)) ?? screens.find((s) => s.primary) ?? screens[0];
  const gap = 8, under = !d || y < d.bounds.origin.y + d.bounds.size.height / 2;
  const top = under ? at.origin.y + at.size.height + gap : at.origin.y - gap - size.height;
  if (!d) return { x: x - size.width / 2, y: top };
  const v = d.visibleBounds, fit = (at: number, from: number, room: number, need: number) => Math.max(from + gap, Math.min(at, from + room - need - gap));
  return { x: fit(x - size.width / 2, v.origin.x, v.size.width, size.width), y: fit(top, v.origin.y, v.size.height, size.height) };
}

/**
 * Shows the tray icon on desktops, following `chat` and the language. A press opens the small window at the icon, a
 * secondary one the menu. The window needs to know where the icon is, which no Linux desktop tells, and an installed app
 * that grants popups: one packaged before `nsh.json` had them does not, whatever newer code it runs. There a press does
 * what it did before: the menu on macOS, the main window elsewhere.
 */
export function setupTray(chat: () => TrayChat | null) {
  if (!hasWindow) return;
  const show = () => Window.get("main")?.focus();
  const refused = signal(false);
  let closed = 0;
  const press = ({ bounds }: { bounds: Bounds | null }) => {
    const c = untracked(chat), open = untracked(() => Window.get(TRAY));
    if (open) return open.close();
    if (!c || !bounds) return show();
    if (Date.now() - closed < 300) return; // this press took the focus from the window, which closed it
    const screens = untracked(displays);
    const place = (height: number) => { const size = { width: WIDTH, height }; return { origin: atIcon(bounds, size, screens), size }; };
    const first = place(360);
    const frame: TrayFrame = {
      room: Math.min(...screens.map((s) => s.visibleBounds.size.height), 900) - 16,
      onHeight: (h) => untracked(() => Window.get(TRAY))?.setBounds(place(Math.ceil(h))),
      close: () => untracked(() => Window.get(TRAY))?.close(),
      show,
    };
    try {
      const w = Window.open(() => c.panel(frame), { id: TRAY, kind: "popup", title: "Noob", defaultSize: first.size, defaultPosition: first.origin, transparent: platform.os === "macos" });
      w.on("close", () => { closed = Date.now(); });
      w.focus();
    } catch {
      refused.set(true);
      show();
    }
  };
  effect(() => {
    const c = chat(), n = c?.waits ?? 0;
    // the menu bar and some Linux panels show the number; elsewhere the icon carries a dot. macOS draws the icon in one colour
    Tray.set({ icon: n && platform.os !== "macos" ? waitingIcon : icon, title: n ? [{ text: String(n), color: "#d9452a" }] : [], onClick: platform.os === "macos" && (refused() || !c) ? undefined : press, ...trayMenu(c, show) });
  });
  effect(() => { if (!chat()) untracked(() => Window.get(TRAY))?.close(); }); // signed out: what it shows is that session's
}

/** On macOS closing the main window (its close button, Command-W) hides it, as a chat app's does: Noob keeps running
 * (its connection, notifications and tray icon), and clicking the Dock icon or "Open Noob" shows it again. Without
 * this the window is gone and nothing can bring it back. Windows and Linux quit when it closes, as before. */
export function keepMainWindow() {
  if (!hasWindow || platform.os !== "macos") return;
  const main = currentWindow();
  main.set({ closeOnPress: false });
  main.on("closePress", () => main.hide());
  Application.on("reopen", () => main.focus());
}
