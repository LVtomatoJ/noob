// The call page on its own, with a talk that the test plays: what the page sends goes to `hub.test`, what the primary says comes as host events.
import { host, mount, signal, untracked, View } from "nsh";
import { createBoxes } from "./composer";
import type { Desk } from "./desk";
import { type Busy, type HostOp, type Idea, newIdea } from "./ideas";
import type { Talk } from "./ideas-store";
import { lang } from "./i18n";
import { Call } from "./native-call";
import { CallBubble, callsHere, createOnCall, IdeaCall } from "./pages/idea-call";
import { Button, T } from "./ui";

const URL = "https://hub.test";
const post = (path: string, body: unknown) => fetch(`${URL}/${path}`, { method: "POST", body: JSON.stringify(body) });

/** The app has a line of its own from here on: the crate itself is not in a test. */
host.on("native", () => Call.set({
  offer: (title) => host.call<string>("callOffer", { title }),
  answer: async (sdp) => { await host.call("callAnswer", { sdp }); },
  mute: (on) => host.post("callMute", { on }), hangUp: () => host.post("callEnd"),
  on: (hears) => host.on("call", hears),
}));

function App() {
  const idea = signal<Idea>({ ...newIdea("talk-0001", "2026-01-01T00:00:00Z"), rev: 3, title: "Reading list" }), busy = signal<Busy>(""), at = signal("talk-0001");
  host.on<Partial<Idea>>("idea", (x) => idea.update((was) => ({ ...was, ...x })));
  host.on<Busy>("busy", (b) => busy.set(b));
  host.on<"en" | "zh">("lang", (l) => lang.set(l));
  const talk = (id: string) => ({
    id, idea, busy,
    say: (text) => void post("say", text),
    send: async (ops) => (await post("ops", ops)).ok,
    hear: (hears) => host.on<HostOp>("talk", hears),
  } as Partial<Talk> as Talk);
  /** `at`: the page on top, a talk or "elsewhere". */
  const desk: Desk = { hub: { cfg: { url: URL, token: "" }, status: () => ({ ideas: { call: true } }) }, boxes: createBoxes(), ideas: { talk },
    top: () => (at() === "elsewhere" ? { name: "today" } : { name: "idea", id: at() }), open: (r: { id: string }) => at.set(r.id), back: () => at.set("elsewhere"),
    call: createOnCall(() => desk) } as unknown as Desk;
  const shown = () => (desk.call.small() ? null : desk.call.now());
  return (
    <View style={{ flex: 1 }}>
      <If when={shown()} else={<View style={{ flex: 1, padding: 60, gap: 8 }}><Button testID="call" label="Call" onPress={() => { at.set("talk-0001"); desk.call.start(talk("talk-0001")); }} /><View testID="here"><T>{String(callsHere(desk))}</T></View></View>}>
        <Each of={[shown()].filter((c) => c !== null)} key={(c) => c}>{(c) => <IdeaCall desk={desk} call={untracked(c)} />}</Each>
      </If>
      <View style={{ position: "absolute", top: 60, left: 0 }}><Button testID="leave" size="sm" label="Leave" onPress={() => at.set("elsewhere")} /><Button testID="another" size="sm" label="Another" onPress={() => { at.set("talk-0002"); desk.call.start(talk("talk-0002")); }} /></View>
      <CallBubble desk={desk} />
    </View>
  );
}
/** The session: what belongs to it ends with it. */
function Session() {
  const signedIn = signal(true);
  return <View style={{ flex: 1 }}><If when={signedIn()}><App /></If><View style={{ position: "absolute", top: 160, left: 0 }}><Button testID="sign-out" size="sm" label="Sign out" onPress={() => signedIn.set(false)} /></View></View>;
}
mount(Session);
