# A preview the owner can open

The owner reads on a phone. `localhost`, a file path or a port on this machine is nothing to them.

- Prefer the project's own preview deployment when it has one. Otherwise serve on this machine's private-network address
  (for example `tailscale ip -4`) if the owner's phone is on that network. Bind to that address, not to `0.0.0.0`.
- A public tunnel or a public host puts the page on the internet. The policy decides about that; show it with test data.
- Serve a built copy in its own folder, `~/.noob/work/<task-id>-preview`. The worktree keeps changing under the owner's
  eyes and is removed after the task closes. Folders named after an open task are kept; an unanswered decision card keeps
  its task open.
- The server has to outlive your run. Your background processes end with the run, and a detached one still belongs to the
  Noob service, which kills it at its next restart or update. On Linux with systemd give it a unit of its own that also
  ends by itself:
  `systemd-run --user --collect --unit=preview-<task-id> -p RuntimeMaxSec=3d -p WorkingDirectory=<folder> <server command>`.
  Stop it with `systemctl --user stop preview-<task-id>`.
- Codex's sandbox blocks that command ("Failed to connect to user scope bus"). There, or without systemd, attach a
  recording instead of a link that will be dead when the owner taps it.
- Open the exact link before sending it. Beside it say which commit it runs, whether the data is real, test or invented,
  what does not work, and when it goes away.
