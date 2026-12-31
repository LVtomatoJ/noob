// The call page on its own, with a talk that the test plays: what the page sends goes to `hub.test`, what the primary says comes as host events.
import { host, mount, signal, View } from "nsh";
import { createBoxes } from "./composer";
import type { Desk } from "./desk";
import { type Busy, type HostOp, type Idea, newIdea } from "./ideas";
import type { Talk } from "./ideas-store";
import { lang } from "./i18n";
import { Call } from "./native-call";
import { callsHere, IdeaCall } from "./pages/idea-call";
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
  const idea = signal<Idea>({ ...newIdea("talk-0001", "2026-01-01T00:00:00Z"), rev: 3, title: "Reading list" }), busy = signal<Busy>(""), calling = signal(false), second = signal(false);
  host.on<Partial<Idea>>("idea", (x) => idea.update((was) => ({ ...was, ...x })));
  host.on<Busy>("busy", (b) => busy.set(b));
  host.on<"en" | "zh">("lang", (l) => lang.set(l));
  const talk = {
    id: "talk-0001", idea, busy,
    say: (text) => void post("say", text),
    send: async (ops) => (await post("ops", ops)).ok,
    hear: (hears) => host.on<HostOp>("talk", hears),
  } as Partial<Talk> as Talk;
  const desk = { hub: { cfg: { url: URL, token: "" }, status: () => ({ ideas: { call: true } }) }, boxes: createBoxes() } as unknown as Desk;
  return (
    <View style={{ flex: 1 }}>
      <If when={calling()} else={<View style={{ flex: 1, padding: 60, gap: 8 }}><Button testID="call" label="Call" onPress={() => calling.set(true)} /><View testID="here"><T>{String(callsHere(desk))}</T></View></View>}>
        <IdeaCall desk={desk} talk={talk} onEnd={() => calling.set(false)} />
        <View style={{ position: "absolute", top: 60, left: 0 }}><Button testID="leave" size="sm" label="Leave" onPress={() => calling.set(false)} /><Button testID="another" size="sm" label="Another" onPress={() => second.set(true)} /></View>
      </If>
      <If when={second()}><IdeaCall desk={desk} talk={{ ...talk, id: "talk-0002" }} onEnd={() => second.set(false)} /></If>
    </View>
  );
}
mount(App);
