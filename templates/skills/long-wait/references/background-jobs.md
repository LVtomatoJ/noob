# Background jobs that outlive the run

For a build, import, backfill or measurement that needs longer than the run has left. A job that fits into the run
belongs in the run.

## What ends a job early

- The run ends when your own turn ends and none of your background tasks is left. Background commands of a sub-agent do
  not count and are killed then: let sub-agents run builds in the foreground and report the result.
- No output for 20 minutes counts as a hang (a working sub-agent excepted). The run is stopped and started again, twice
  at most. Give a silent command a log and look at it now and then.
- On Linux Noob usually runs as a systemd user service. Restarting or updating it kills everything left in its unit,
  `nohup` and `setsid` children included. A transient unit lives outside it.

## Start it detached, with a marker

```sh
mkdir -p ~/.noob/work/<task-id>-logs && cd ~/.noob/work/<task-id>-logs
systemd-run --user --collect --unit=job-<task-id> --working-directory="$PWD" --setenv=PATH="$PATH" \
  bash -c './build.sh > job.log 2>&1; echo $? > job.exit.tmp; mv job.exit.tmp job.exit'
```

- The unit starts with the service manager's environment, not yours. Pass what the job needs with `--setenv`, except
  secrets: they would show in the unit's properties.
- The marker comes last, holds the exit code and appears through `mv`. So it is never half written, and a failed job
  wakes you as well.
- Check: `test -f ~/.noob/work/<task-id>-logs/job.exit`, kind `ci`. It is a local check, so it wakes you within a
  minute or two.
- Where `systemd-run` is missing or refused: `nohup … > job.log 2>&1 &`. It can die with the service and then never
  writes the marker. The two-hour fallback wakes you: look at the process and the log before waiting again.
- Note its PID at the start (`systemctl --user show -p MainPID --value job-<task-id>`) and stop it by that. systemd ends
  its children. For a unit that has ended the command prints 0, and `kill 0` hits your own process group.

## What the next run needs

- In `summary`: host, unit or pid, start time, command, commit, folder of the log and marker, and what success looks
  like.
- The next run may start on another machine, where the log and the marker do not exist. Let the job push its result (a
  branch, an artifact, a table) whenever it can.
- The job goes on using this machine after your slot is free. Keep it inside the CPU budget from your prompt.
- The marker says the job ended, not that it worked. Read the exit code, then check the target. For a job that writes to
  another system, ask that system what arrived before starting it again.

## The run's own limit

Your prompt names a checkpoint time. Return a result before it. After it the process is stopped, a short recovery run
saves what it finds, and the task resumes a few minutes later from the branch and the transcript. The seventh time the
task fails. So commit as you go, and cut the work into pieces that end inside a run.
