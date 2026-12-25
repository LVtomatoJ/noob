# Slack (optional)

Noob can watch your Slack and bring you what needs you. It is built into Noob: there is nothing to install or keep running, and you set it up and manage it in the app under **Settings → Slack**. The design follows [openvigil](https://github.com/genkin-he/openvigil): Slack pushes messages to Noob over a websocket, and no AI runs while Slack is quiet.

## Set it up (about two minutes)

In **Settings → Slack**:

1. Turn on **Watch Slack**.
2. **Create the Slack app**: *Open Slack* opens api.slack.com with Noob's app template filled in. Pick your workspace and press *Create*. Some workspaces ask an admin to approve new apps.
3. **App token**: in the new app, *Basic Information → App-Level Tokens → Generate Token and Scopes*, add the `connections:write` scope, and paste the `xapp-…` token into Noob.
4. **User token**: *Install App → Install to Workspace*, approve, and paste the *User OAuth Token* (`xoxp-…`) into Noob.

The status at the top turns to **Connected**, with your workspace, your Slack name and today's counts. **Check** asks Slack whether both tokens work, which permissions are missing and whether each allowed channel can be read.

The app reads and replies **as you**, and only sees conversations you are in. It has no bot user. Its scopes are `channels:history`, `groups:history`, `im:history`, `mpim:history` and `chat:write`, plus `channels:read`, `groups:read` and `users:read` to show names instead of IDs. An app made from an older template lacks the last three: it works, but shows IDs.

The two tokens are stored as sealed shared keys (`SLACK_APP_TOKEN`, `SLACK_USER_TOKEN`): they are never shown again, never written to the synced data, and only the primary machine uses them.

## How it works

1. The primary machine holds one [Socket Mode](https://api.slack.com/apis/socket-mode) websocket to Slack. No public URL is needed.
2. Messages that concern you (DMs, @mentions, new messages in threads you or Noob spoke in) are written to `~/.noob/slack/spool.jsonl` on that machine first, then acknowledged to Slack. Your own and Noob's messages are dropped. This file is never synced.
3. Within seconds they go to the one standing Slack task, which reopens for every new batch. While it runs, new messages wait for the run to end; messages you answered in the meantime are dropped. No messages, no run, no tokens spent.
4. The run reads threads with `noob slack thread` and never posts to Slack itself. Every reply goes through `noob slack reply`, which checks it in code and posts with your user token — never through the Slack connector (MCP) of Claude or Codex, which appends its own footer to each message.

Changes made in the app (turning it off, new tokens, rules) reach the primary within a minute or two; no restart.

## What may be sent without you

Settings → Slack sets how many replies Noob may send by itself per day (10 unless you change it; it can be none), the channels it may answer in (DMs are always allowed), and the signature under its replies (muted text, like the signature on Noob's GitHub comments: "🤖 Noob · Opus 5.6 acting for @you"; your own text replaces it, `none` leaves it off). `noob slack reply --kind fact|precedent --evidence <link> --text …` is refused unless all of these hold:

- the thread came in through the listener, and Noob has not replied there yet;
- you have not replied in the thread since its latest message (re-read right before sending);
- the reply is a fact or a decided precedent, with evidence (a link, `D-`/`T-` id or `#number`);
- the channel is a DM or one of the allowed channels;
- the text makes no commitment: no agreeing or promising, no dates or deadlines, no amounts of money;
- today's automatic replies are under the daily limit.

Everything else becomes a decision card with drafted replies. Only you answer these cards, never the judge. After your answer, the run posts the chosen reply with `noob slack reply --decision <D-id> --text …`. The code refuses this without your answer, from another task than the card's, when you chose "do not reply", when Noob already replied in the thread, and when you replied after its latest message. It does not compare the text with the option you chose. Noob remembers the messages it posted, so they are never mistaken for your own replies.

A run can start a conversation only with people you listed as `contacts` (below): `noob slack send --to <name> --text …`. The same rules on commitments and the daily limit apply.

These rules are code. A skill or a message in a thread cannot loosen them.

## In config.toml

On a headless setup, the same can be set in `config.toml`; what is set in the app wins over it. Tokens belong in the primary's `config.local.toml` or `noop.toml`, which are never synced.

```toml
[slack]
app_token = "xapp-…"      # or NOOB_SLACK_APP_TOKEN
user_token = "xoxp-…"     # or NOOB_SLACK_USER_TOKEN
channels = ["C0123ABCD"]
daily_limit = 10
# contacts = { U0123ABCD = "Alex" }   # who `noob slack send` may message; only set here
# cli = "claude"        # what runs the Slack task: claude, codex or agy; default: your usual order
# signature = "…"       # replaces "🤖 Noob · Opus 5.6 acting for @you"; "none" leaves it off
# enabled = false
```
