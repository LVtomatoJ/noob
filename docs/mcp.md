# MCP: connect Claude and ChatGPT to Noob

Noob's Cloudflare Worker serves a remote MCP server at `https://<your-noob>/mcp` (Streamable HTTP, protocol
2025-11-25 / 2025-06-18 / 2025-03-26). Claude or ChatGPT can then read the fleet's state, talk to it the way you do
in the Noob app, and receive live events.

## What it can do

| Tool | What it does |
|---|---|
| `get_status` | Online machines, running tasks with their latest activity, task counts, open decisions |
| `list_tasks` / `get_task` | Tasks by state (`open` by default) or text filter, in pages; one task in full, its recent events and, while it runs, what it is doing |
| `list_decisions` | Decision cards: question, options, recommendation, context (`open` by default, or `closed`) |
| `get_feed` / `wait_for_events` | The feed you see in the app; `wait_for_events` blocks until something new happens (50 seconds at most) |
| `list_skills` / `read_skill` | The skills runs can use: version, purpose, use count, proposals that wait for you; one skill in full with its versions, their results and its history |
| `list_routines` | Automations: schedule, on or off, what each does |
| `read_memory` / `search_journal` | Memory files (`memory/*.md`, `memory/experience/<project>.md`), `knowledge/<project>.md` and, by name, `policies/<name>.md`; the fleet's daily journal |
| `send_message` | A chat message, as you (the chat brain answers it and acts on it). With a running task in `reply_to` it goes to that task, and the agent takes it in while it works |
| `create_task` | Hands over a piece of work; optionally its repository, its projects (`channels`) and the task it continues (`follows`) |
| `amend_task` | Adds your follow-up to a task: a waiting one is woken, a finished one reopens, a running one gets it after its current run, one that waits on a card takes it as the answer |
| `cancel_task` (destructive) / `set_priority` | Stops a task and its sub-tasks; changes an open task's priority |
| `remember` | Adds a rule, preference or fact to a memory file |
| `edit_memory` (destructive) | Corrects or deletes one memory entry |
| `answer_decision` | Answers a card, like tapping an option |
| `search` / `fetch` | ChatGPT connector / deep research shape over tasks and decisions |

Not exposed: merge, release, settings, machine credentials, opening a project, making an automation, and changes to skills. But a connected client speaks for you:
its tasks count as your own request and start without approval, and its answer to a card is your answer, also on a card
that asks for a merge or a release. Connect only clients you trust with that.

The tools are defined and implemented once, in `cloud/src/tools.ts`; the chat brain on the primary (`src/brain.ts`) uses
the same module (`wait_for_events` and `send_message` exist only over MCP, `github_status`, `create_project` and
`create_automation` only in the chat). Over MCP,
reads come from the Worker: its mirror of the data files and its skill store. Writes other than `send_message` /
`answer_decision` are queued on the owner→fleet inbox and performed by the primary daemon (it owns the data), so they
answer `{queued: true}` and show up in the feed within seconds while the primary is online.

Resources (subscribable): `noob://status`, `noob://feed`, `noob://decisions`, `noob://decisions/{id}` (open cards) and
`noob://tasks/{id}`. Links from before the rename (`noop://…`) keep working.

### Events

Open the session's SSE stream (`GET /mcp`, which clients do on their own) and you get:

- `notifications/message` (logger `noob`) for every feed event: results, decisions (level `warning`), owner messages,
  system notices (level `debug`). `logging/setLevel` filters them; a session starts at `info`.
- `notifications/resources/updated` for subscribed resources: a task's file changing or an event mentioning it
  (`noob://tasks/T-…`), the fleet snapshot (`noob://status`), any card (`noob://decisions`; single cards send no updates),
  any event (`noob://feed`).
- `notifications/resources/list_changed` when the set of open tasks or decisions changes (re-run `resources/list`).

Transport details:

- Every SSE message has an `id` (`<stream>.<seq>`); reconnect with `Last-Event-ID` to replay what you missed on that
  stream (kept 15 minutes / 500 messages per stream). Streams send a `retry:` hint and `: ping` keep-alives every 15 s.
- `tools/call` with `_meta.progressToken` (and `wait_for_events`) answers as `text/event-stream` when you accept it:
  `notifications/progress`, then the result. `notifications/cancelled` aborts the call and no result is sent.
- Every request after `initialize` needs `Mcp-Session-Id` (400 without it). Unknown, deleted or 24 h idle sessions get
  404, so the client initializes again. An unsupported `MCP-Protocol-Version` gets 400.

Clients that drop notifications (most chat UIs today) can call `wait_for_events` with the `cursor` from `get_feed`.

## Sign-in

Clients discover OAuth 2.1 from the 401 on `/mcp` (`/.well-known/oauth-protected-resource` →
`/.well-known/oauth-authorization-server`), register themselves (dynamic client registration) and open the sign-in
page. You enter your email, the same login code the app uses (mail, or `noob login` on your machine when mail isn't set
up) and the 6-digit code of your authenticator app (`noob 2fa setup` binds one; without it nobody can sign in). The page
names the app and the site it returns to; close it if you didn't start it.

Only Claude (`claude.ai`, `claude.com`), ChatGPT (`chatgpt.com`, `chat.openai.com`) and clients on your own computer
(loopback addresses) can sign in this way. If your Worker has an IP allow-list, it applies to `/mcp` and the sign-in too.

The access token is an owner session that works on `/mcp` only. `noob revoke-sessions` on one of your machines signs out
every connector, together with every browser and phone. Refresh tokens rotate on every use.

Local clients can skip OAuth and send `Authorization: Bearer <session or HUB_TOKEN>`. With `HUB_TOKEN`, the machine key, a client can only read: creating tasks, answering cards and every other write need an owner session.

## Claude

- **claude.ai / Claude desktop / mobile**: Settings → Connectors → Add custom connector → URL
  `https://<your-noob>/mcp` → Connect, then sign in.
- **Claude Code**: `claude mcp add --transport http noob https://<your-noob>/mcp`, then `/mcp` in a session to sign in.
  (Or skip OAuth: `claude mcp add --transport http noob https://<your-noob>/mcp --header "Authorization: Bearer <token>"`.)

## ChatGPT

Settings → Apps & Connectors → Advanced → turn on Developer mode → Create → URL `https://<your-noob>/mcp`,
authentication OAuth → sign in. Use it from a chat (pick it under "+" → Developer mode) or
deep research (`search` / `fetch`).

## Checking it

```sh
npx @modelcontextprotocol/inspector   # UI: Streamable HTTP, URL https://<your-noob>/mcp, OAuth flow
bun test test/mcp.test.ts             # the server's own tests, offline, from the repository root
```
