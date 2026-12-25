# noop visual: app windows and recordings without a desktop

```sh
noop visual start <task-id> 1280x800
noop visual run <task-id> -- <command that opens the window>
noop visual shot <task-id> before.png
noop visual record <task-id> flow.mp4
noop visual input <task-id> click 40 105      # also: type <text>, key Return
noop visual stop-record <task-id>             # prints the file to attach
noop visual stop <task-id>
```

- The tool's own hints say `hub visual`; the command is `noop visual`.
- Name the session after the task. `start` with a name in use ends that session, and it may be another task's.
- `run` returns at once and prints the app's log file. Wait for the window before the first shot; an empty picture
  usually means the app exited, and the log says why.
- `stop` ends the session's own processes. That is why GUI apps belong in here: no process has to be killed by name.
- Give recordings an `.mp4` name. Over 20 MB `stop-record` makes a smaller copy and prints that path instead. Keep recordings under 30 seconds and to
  the one interaction that changed.

## Linux
`start` prints the backend. It is `sway` when both `sway` and `wf-recorder` are installed, otherwise `xvfb`; `noop doctor`
lists what is missing.
- A browser needs its own profile, or it joins the one already running and opens a window on the owner's desktop.
  Xvfb has no window manager, so give size and position too:
  `chromium --user-data-dir=<scratch folder> --no-first-run --ozone-platform=x11 --window-position=0,0 --window-size=1280,800 --app=<url>`.
  On sway use `--ozone-platform=wayland` and drop size and position.
- `input` needs `xdotool` on xvfb and `wtype` on sway. On sway it fails without an error: `click` has no
  effect, and the first key of each call can get lost, so a single `key` does nothing. Confirm every input in the next shot,
  and drive web pages with the script of the main file.

## macOS
There is no virtual display. `start` isolates nothing, `shot` and `record` capture the real screen with whatever the owner
has open, and `input` can only `type` into the window that has focus.
- For pages use the script in the main file; it needs Chrome or Chromium here too. With `backend` left out `Bun.WebView` uses
  WebKit, closer to Safari and without an install, but then there is no `cdp()`: no phone, dark mode or error capture.
- For app windows prefer the project's own UI tests. If the real screen is the only way, crop to the window and check the
  picture for private content before attaching it.
