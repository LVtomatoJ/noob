// Which of the two update channels the fleet follows: stable (the branch `main`) or Nightly (`nightly`). One switch for
// every machine, the Worker and the web client.
import { type Cfg, CODE, configSnapshot } from "./core";

export type ReleaseChannel = "stable" | "nightly";
export const isChannel = (v: unknown): v is ReleaseChannel => v === "stable" || v === "nightly";

/** `[update] channel` as the machines share it (config.toml, the app's settings.json): one in config.local.toml counts for nothing. */
export function releaseChannel(shared?: Cfg): ReleaseChannel {
  try { return (shared ?? configSnapshot().shared).update?.channel === "nightly" ? "nightly" : "stable"; } catch { return "stable"; }
}

const git = (dir: string, ...a: string[]) => {
  try { const r = Bun.spawnSync(["git", "-C", dir, ...a], { stdout: "pipe", stderr: "ignore", timeout: 20_000 }); return { code: r.exitCode, out: r.stdout.toString().trim() }; }
  catch { return { code: -1, out: "" }; }
};
/** Not a guess when git fails: only its "no" is one. */
const lacks = (dir: string, tip: string, commit: string) => git(dir, "merge-base", "--is-ancestor", commit, tip).code === 1;

/** The branch the channel follows. Nightly without a branch of its own, or with nothing on it that `main` lacks, is `main`. */
export const followedBranch = (dir = CODE, channel = releaseChannel()): "origin/main" | "origin/nightly" =>
  channel === "nightly" && git(dir, "rev-parse", "--verify", "-q", "origin/nightly").code === 0 && lacks(dir, "origin/main", "origin/nightly") ? "origin/nightly" : "origin/main";

/** What an update moves the checkout to: `tip`, or the newest published commit it already has while `tip` lacks that one.
 *  So a machine never goes back: not from Nightly to an older stable, nor off a hotfix that `nightly` has not taken in
 *  yet. Commits nobody published do not count, an update sets those aside as ever. */
export function updateTarget(dir: string, tip: string): string {
  for (const branch of ["origin/nightly", "origin/main"]) {
    const has = git(dir, "merge-base", "HEAD", branch).out;
    if (has && lacks(dir, tip, has)) return has;
  }
  return tip;
}

/** Where a pull request against Noob itself goes. */
export const prBase = (dir = CODE) => (git(dir, "rev-parse", "--verify", "-q", "origin/nightly").code === 0 ? "nightly" : "main");
