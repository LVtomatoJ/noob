// The app's own line for a call: `Call` of the Rust crate native/push-answers. On the iPhone it is one of the system's
// calls; scripts/prepare-client-release.py imports it there. The desktop apps load it as they start, because one update
// package serves all of them: an app installed before it had the crate would not start with an import, while this only
// fails there, and calls go on opening the browser.
// A package does not say that it needs an app's own crate, so nothing holds newer code back from an app with an older
// crate: what is there keeps its meaning, and something new is looked for before it is used.
import { signal } from "nsh";
import { isAvailable as hasWindow } from "nsh/desktop";
import type { CallLine } from "./call";

/** Null where the app has none, and until it is loaded. */
export const Call = signal<CallLine | null>(null);
// `String()` hides the name from the bundler, which refuses a crate it does not know. In a release the minifier takes it
// away again, and it has to: for a name it cannot read NSH links all it has, on Linux WebKitGTK too (ci.yml checks it).
if (hasWindow) void import(String("noob-push-answers")).then((crate: { Call: CallLine }) => Call.set(crate.Call), () => {});
