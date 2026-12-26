// The test driver has no tray. F12 presses its icon where a Mac's menu bar has it, F11 where the system does not say where
// that is; F10 makes the app one that may not open such a window.
import { keymap } from "nsh";
import { Tray, type TrayOptions, Window } from "nsh/desktop";
let last: TrayOptions | null = null;
const set = Tray.set;
Tray.set = (o) => { last = o; set.call(Tray, o); };
const press = (bounds: { origin: { x: number; y: number }; size: { width: number; height: number } } | null) => () => { last?.onClick?.({ bounds }); };
keymap.bind("f12", press({ origin: { x: 700, y: 0 }, size: { width: 30, height: 24 } }), { when: "always" });
keymap.bind("f11", press(null), { when: "always" });
keymap.bind("f10", () => { Window.open = () => { throw new Error("ERR_ACCESS_DENIED"); }; }, { when: "always" });
