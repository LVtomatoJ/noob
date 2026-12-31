# Ideas

A place to think something through with Noob, by typing or on a call, apart from the chat and its tasks. The owner leads. Noob answers what is asked and puts cards beside the talk: how something is built, how it runs, figures, a comparison, the owner's own ideas. A plan is laid out only when they ask for one, and can be handed over as a task.

What a talk is and how it changes stands in one file, `app/ideas.ts`. The Worker, the local server, the demo, the app and the primary all keep it by `readOps` and `applyIdea`.

## Who does what

| Part | File |
|---|---|
| The talk, its changes, what is let in | `app/ideas.ts` |
| Cards: one block each | `app/blocks.ts` (`arch`, `flow`, `ideas`, `code` and the ones messages have), drawn in `app/blocks-view.tsx`, laid out in `app/arch.ts` |
| Store and routes, in the cloud | `cloud/src/ideas.ts` |
| Store and routes, on the primary without a Worker | `src/idea-store.ts` |
| Answers, cards and plans | `src/ideas.ts`, with the prompts in `src/idea-prompts.ts` and the code it may read in `src/idea-code.ts` |
| Codex kept running, and the line of a call | `src/codex-live.ts` |
| The app | `app/ideas-store.ts`, `app/pages/ideas.tsx`, `app/pages/idea.tsx`, `app/idea-cards.tsx`, `app/pages/idea-call.tsx` |
| A line for a call | `app/call.ts`: `app/host.js` in a browser, `native/push-answers` in the iPhone and desktop apps (`app/native-call.ts`) |

It runs on the primary alone. The other machines have no part in it and hear nothing of it. The code it reads is a copy the primary fetches with its own `gh` or git login, kept in `ideas/code` of its Noob home. What it cannot fetch it says plainly, and draws nothing of it.

A public project on GitHub that is not the owner's can be read as well, asked for in the same way: `NEED owner/name`. Two things keep that shut. It is fetched only when the owner's own lines in the talk name it (`named` in `src/ideas.ts`: `owner/name`, an address, or its name as a word), so what a file or a page says cannot bring in a name of its own. The bare name counts too, because people say "how does router do it?": then a file could still ask for another owner's project of that same name. Such a copy is only text to read, like any other. And the git that fetches it knows nobody: https only, no credential helper, no SSH key, no home and no git settings, where a `.netrc`, a header or a rewritten address would sign in as the owner. Of their settings it keeps the proxy. So a private project that is not on their list stays out of reach. These copies stay at hand in the talk that asked for them, and are cleared away like the others: after two weeks, or for want of room.

Whoever answers may search the web: Claude with `WebSearch`, Codex with its own search (`web_search = "cached"`). Neither can open a page of its choice, and what makes cards and plans has no web.

It knows what the chat knows. `chatRecords` in `src/brain.ts` gives it the same open tasks, last results, waiting cards and lines of memory, and the chat's own tools to look up the rest: tasks, cards, the journal, memory, skills, routines, pull requests. A tool the chat gets, Ideas gets. An answer asks with one line, `LOOK [{"tool":…,"args":…}]`, as it asks for a project with `NEED owner/name`: three rounds at most, in writing and on a call, with every CLI.

It changes nothing: the tools that do are the chat's alone. Ideas also reads repositories, and nothing written there may start a task or answer a card. What is to be done leaves a talk as a plan, handed over with a press or on the owner's word; the task, its progress and its result are in the chat.

On their word it takes two models. The one that answers says `DO` (or `PLAN`, when only a plan is wanted). A second one, which has only the talk, lays the plan out and says whether the owner ordered it. It judges by their own lines alone, given to it apart and only those since the last order, because an answer in the talk may quote a file. Typed, the plan can be taken back for five seconds; on a call it is handed over at once, and the voice says so afterwards.

What a repository says is read by a model, so it may try to give orders. The model has nothing to carry them out with: Codex runs with a permission profile that shows its commands the system's programs, Codex's own and the folder of the copies, without a network and without writing, and a thread that does not report this profile is not used (an old Codex has none: the next CLI answers, and a call says so). Claude gets the three tools that read, in that folder, and the search. Only the search is allowed beforehand (`--allowedTools`): a tool that reads and is on that list reads the whole disk, not just the folder. Neither sees the owner's sign-ins or Noob's keys.

Whoever answers a talk stays: Codex as a thread in its server, Claude as a process of its own with its input left open. The next question carries only what is new, and what was read before is still known. A Claude is ended with the talk's drop, after ten minutes without a word, when another account, sign-in, model or effort answers, and with every question that ends without an answer (stopped, too late, an error): its answer could otherwise come as the next one's. The one after it is told everything again. One that ends by itself is opened once more for the same question. No more than two wait at a time, because each takes some hundred megabytes: the one left the longest makes room. Cards and plans are written by runs that end with their answer.

A copy follows the project's first branch. Noob's own repository, known by where this installation came from, follows `nightly` in a fleet on that channel (`src/release-channel.ts`), if there is such a branch; when the channel changes, so does the copy.

Antigravity cannot be given a folder to read without the web beside it, so it answers from the talk and the records, without code or web, and comes after the other CLIs unless the owner picked it.

## Which model

- **Answers**: the model picked with the line, if the primary has it (`chatChoices`), then the usual ones. Those are the chat's own order when `[router] model` is set. When it is not, the chat runs on a small, fast model, which is not for this: then each CLI answers with the model it runs work with, `[router] cli` first, at low effort because an answer in a talk is waited for. There is no order of its own in the settings.
- **Cards**: the small model of the same CLIs (`fastModels`), and the usual one where an account does not have it.
- **Plans**: the one that answers.
- **Calls**: the voice is Codex's; what it reads with is Codex's usual model.

`status.ideas.model` (`cli:model`) names who answers when nobody was picked. With it the app shows a picker above the field. The pick belongs to the talk, on that device, and goes along with each line as `model` and `effort`. A line for another model does not go into an answer that is worked on: it is the next question.

A card carries `turn`, the owner's line it was last drawn for: on the page of a talk it stands under that line, also when it arrives after the next question. An order draws none: its plan stands there. Once handed over, the plan says how its task stands for as long as the status names it.

## Routes

The three implementations of the app's API (Worker, `src/server.ts`, `app/demo.ts`) have the same routes. 404 means "not there yet".

- `GET /api/ideas` → `{ ideas: IdeaHead[] }`, the last one spoken in first, at most 100, without those dropped.
- `GET /api/ideas/get?id=` → `Idea`, or 404.
- `POST /api/ideas` `{ id, ops }` → `{ ok: true, rev }`. An owner session sends `OwnerOp`s, the machine key `HostOp`s; neither may send the other's, and a connector's session (`mcp`) none. The first `say` or `call` makes the talk. Everything else on a talk that is not there is a 404. 400 when one op is not in order: then none is taken.

`say.line` may carry `model` and `effort`. They are kept with the line; one that is not in order is dropped, the words are not. A Worker from before this drops them all, and the usual model answers.

The same line id twice changes nothing, so a request can be sent again. A line has at most 4,000 characters: the app sends a longer text as several, broken where a paragraph, a line, a sentence or a word ends. What is typed before a model has the question is part of it. After that it goes into the answer that is worked on (`turn/steer` in Codex), or is the next question where that cannot be done or another model is to have it. `stop` leaves the question: Noob says so in one word, which is its answer.

`drop` hides a talk, stops what the primary does for it and hangs up. `back` shows it again and goes to the primary too: a question the drop left without an answer is answered then. One dropped a week ago is deleted with the next drop.

Sockets that ask for them (`/api/stream?…&ideas=1`) get `{ "$idea": IdeaFrame }` for every change. An app that has the talk at `rev - 1` applies the ops, any other reads the talk again. The primary may send passing ops (`busy`) as `{ "$idea": { id, ops } }` on its own socket; the Worker passes those on and keeps nothing.

`status.ideas` is there when the primary takes talks, `status.ideas.model` when it also takes a model with a line, `status.ideas.call` when it is signed in to Codex with ChatGPT, `status.hub.ideas` when the Worker does. The app shows the place only with all of them (`ideasOn`).

## To the primary

The Worker puts what the primary has to hear of (`isForHost`) into the inbox as `{ type: "idea", id, ops }`, and drops nothing into the feed: a talk is never an event, a message or a task, is not learned from, not searched, and no notification comes from it. The primary answers with `POST /api/ideas`.

Without a Worker the local server calls the same engine directly. With one, the local server has no ideas (404): there is one store.

## Calls

The app opens the microphone, describes its end of a WebRTC line and sends it as `call`. The primary starts a realtime session in Codex (`thread/realtime/start`, the ChatGPT login) and sends the other end's description back as `answer`. From then on the sound goes straight between the device and OpenAI. The primary hears the words from Codex, reads code and looks up records when asked, and keeps the cards. The voice is told at the start how the work stands, so it answers "what is running?" at once. It and the model that reads for it are also told the cards, the last plan and the last lines of the talk.

Codex cannot hang up: the line is open until the device closes it. So every end goes through the device. The primary sends `over` with the call's id, and why if something went wrong, and the device closes the line when it hears it. It does so after `hang`, after ten minutes without a word, after two hours, when another call starts (there is one at a time), when the talk is dropped, and after a restart for the call that was left. A device that hears nothing of the primary ends the call by itself: after twelve minutes of silence, after two hours and five minutes, or when Noob has talked for a while and none of it has arrived in the talk.

The call belongs to the app, not to its page (`createOnCall` in `app/pages/idea-call.tsx`, one for each session). Back, or opening anything else, leaves the page and the call goes on as a small window over every other page (`CallBubble`), which can be dragged out of the way. A press on it leads back, and so does a call key while a call goes on: that never ends one. While there is a call no field offers dictation, because the microphone is taken.

- **iPhone**: a system call (CallKit), with the sound in the Rust crate `native/push-answers`. It is on the lock screen and in the island, and goes on in the background.
- **Browser**: `app/host.js`, over https only, for the microphone.
- **Mac, Windows, Linux app**: in its window, with the same crate. Closing the window hangs up, also on the Mac, where the app goes on without one. The call opens the web client in the browser instead, at `/?idea=<id>&call=1`, where the installed app is from before it had the crate, or where the sound cannot be had (`busy`). A link opens the page and no more: the microphone waits for a press on the call key, because anyone can send a link.

## Budget

Nothing is asked for on a timer, and nothing happens while no talk goes on.

- A typed question: the owner's `POST`, two inbox reads, the answer, the cards, and `busy` on the primary's socket. About 8 requests and 14 rows written.
- A call: the words are kept together and sent every 15 seconds at most, with the cards as they change. About 7 requests and 14 rows a minute.
- Opening the place: one request; opening a talk: one more. Neither writes.

`test/budget.test.ts` counts 60 typed questions and two hours of calls a day: some 1,300 requests and 2,500 rows together.
