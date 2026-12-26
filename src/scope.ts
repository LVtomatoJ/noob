// One systemd scope per agent run (Linux). Without it every agent and its compilers live in the daemon's service, and when
// the machine runs short of memory systemd-oomd kills that whole unit: the daemon and every running task with it. With a
// scope of its own, only the run that puts the most pressure on memory is killed, and the daemon requeues that one task.
import { createHash } from "node:crypto";
import { DATA, homeDir } from "./core";

const SYSTEMD_RUN = ["systemd-run", "--user", "--scope", "--quiet", "--collect"];
// `$` in a prompt or a settings argument must reach the agent as it is (systemd 254+; older ones fail the probe)
const RAW_ARGS = "--expand-environment=no";
// a run left behind ends within seconds, not after the default 90
const STOP = "--property=TimeoutStopSec=10";
// the kernel killing one compiler must not end the agent that started it (a scope stops as a whole by default)
const OOM = "--property=OOMPolicy=continue";

let enabled = false;

/** Units of this install and data folder only: a second Noob on the machine, or one started on a scratch HUB_DATA by an
 *  agent that works on Noob, must never stop this one's agents. */
export const scopePrefix = (home = `${homeDir()}\n${DATA}`) => `noob-agent-${createHash("sha1").update(home).digest("hex").slice(0, 8)}-`;

/** The command that runs `cmd` in its own scope. systemd-run execs it, so pid, stdin, stdout and exit code stay the agent's. */
export const scopeCommand = (cmd: string[], id: string, home?: string): string[] =>
  [...SYSTEMD_RUN, RAW_ARGS, STOP, OOM, `--unit=${unit(id, home)}`, "--", ...cmd];
const unit = (id: string, home?: string) => `${scopePrefix(home)}${id.replace(/[^\w-]/g, "_")}`;

/** `cmd` in its own scope once the daemon has turned scopes on, else unchanged. */
export const scoped = (cmd: string[], id: string): string[] => (enabled ? scopeCommand(cmd, id) : cmd);

/** Ends what is left of one run. When the kernel kills an agent, the commands it started live on in its scope. */
export async function stopScope(id: string): Promise<void> {
  if (enabled) await Bun.spawn(["systemctl", "--user", "stop", `${unit(id)}.scope`], { stdin: "ignore", stdout: "ignore", stderr: "ignore" }).exited.catch(() => {});
}

type Run = (cmd: string[]) => { exitCode: number | null };
const spawn: Run = (cmd) => Bun.spawnSync(cmd, { stdin: "ignore", stdout: "ignore", stderr: "ignore", timeout: 10_000 });

const stopAll = () => ["systemctl", "--user", "stop", `${scopePrefix()}*.scope`];
/** Ends every run of this install that is still there. Never throws: the daemon calls it on its way out. */
export function stopScopes(run: Run = spawn): void {
  if (enabled) try { run(stopAll()); } catch {}
}

/** Called once when the daemon starts. Agents of a daemon that was killed outlive it in their scopes, and their tasks
 *  are about to be queued again: stop them first, so no task runs twice. */
export function startScopes(run: Run = spawn, platform: string = process.platform): boolean {
  enabled = false;
  if (platform !== "linux" || !Bun.which("systemd-run")) return false;
  try {
    run(stopAll());
    enabled = run([...SYSTEMD_RUN, RAW_ARGS, STOP, OOM, "--", "true"]).exitCode === 0; // no user manager (container, plain ssh) → no scopes
  } catch { enabled = false; }
  return enabled;
}
