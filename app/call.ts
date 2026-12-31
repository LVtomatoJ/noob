// A call with Noob inside a talk of Ideas. The sound goes straight between this device and OpenAI (WebRTC); the server only
// carries the two descriptions of the line (app/ideas.ts `call` and `answer`). A browser makes the line in its page's host
// (app/host.js), the iPhone and desktop apps in Rust (app/native-call.ts). No UI in this file.
import { host, signal } from "nsh";
import { Call } from "./native-call";

export type LineEvent =
  /** Both ends hear each other. */
  | { type: "live" }
  /** It ended: by the owner on the system's own screen, by the other end, or because it broke. `why` only for the last: "busy" and "missing" are the sound's, as below, any other the network's. */
  | { type: "over"; why?: string }
  /** Muted or not, also when it was done on the system's own screen. */
  | { type: "muted"; on: boolean }
  /** How loud each end is now, 0 to 1, some ten times a second. */
  | { type: "level"; me: number; noob: number };
/** One line at a time. */
export type CallLine = {
  /** Asks for the microphone and describes this end. Throws "denied" when the owner refuses it, "missing" when there is none, "network" without one, "over" when it was hung up meanwhile, "busy" when the sound cannot be had now. `title`: what the system's call screen shows. */
  offer(title: string): Promise<string>;
  /** The other end's description: the line opens. */
  answer(sdp: string): Promise<void>;
  mute(on: boolean): void;
  hangUp(): void;
  on(hears: (e: LineEvent) => void): () => void;
};

/** The page this app runs in can make one: not without WebRTC, nor at an address that is not https. */
const inPage = signal(false);
if (host.available()) void host.call("callReady").then((can) => inPage.set(can === true), () => {});
const browser: CallLine = {
  offer: () => host.call<string>("callOffer", {}, { timeout: 0 }), // the owner takes as long as they like to allow the microphone
  answer: async (sdp) => { await host.call("callAnswer", { sdp }); },
  mute: (on) => host.post("callMute", { on }),
  hangUp: () => host.post("callEnd"),
  on: (hears) => host.on<LineEvent>("call", hears),
};
/** A call goes on, or is being made: the microphone is its own. */
export const onCall = signal(false);
/** What a call goes over on this device, null where it can make none. */
export const lineHere = (): CallLine | null => Call() ?? (inPage() ? browser : null);
