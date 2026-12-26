import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cliCommand } from "../src/runner";

const effortOf = (args: string[]) => {
  const i = args.indexOf("--effort");
  return i >= 0 ? args[i + 1] : undefined;
};

test("Claude tasks default to Opus 5.6 and forward valid effort overrides", () => {
  const def = cliCommand("claude", {});
  expect(def[def.indexOf("--model") + 1]).toBe("claude-opus-5-6");
  expect(effortOf(def)).toBeUndefined();

  for (const level of ["low", "medium", "high", "xhigh", "max"]) {
    const cmd = cliCommand("claude", { clis: { claude: { model: "claude-opus-5-6", effort: level } } });
    expect(effortOf(cmd)).toBe(level);
  }
});

test("invalid Claude effort values are ignored and custom commands stay untouched", () => {
  expect(effortOf(cliCommand("claude", { clis: { claude: { effort: "ultra" } } }))).toBeUndefined();
  expect(effortOf(cliCommand("claude", { clis: { claude: { effort: true } } }))).toBeUndefined();
  const command = ["my-claude", "-p"];
  expect(cliCommand("claude", { clis: { claude: { command, effort: "high" } } })).toEqual(command);
});

test.skipIf(process.platform === "win32")("Claude judge defaults to Opus 5.6 and honors explicit judge.effort only", () => {
  const bin = mkdtempSync(join(tmpdir(), "noob-claude-"));
  try {
    writeFileSync(join(bin, "claude"), `#!${process.execPath}
await Bun.stdin.text();
console.log(JSON.stringify({ args: process.argv.slice(2) }));
`, { mode: 0o700 });
    const proc = Bun.spawnSync([process.execPath, "--preload", "./test/preload.ts", "--eval", `
      import { mkdirSync } from "node:fs";
      import { ROOT, P } from "./src/core";
      import { ask } from "./src/runner";
      mkdirSync(ROOT, { recursive: true });
      const def = await ask("judge", { clis: { claude: { effort: "max" } }, judge: { cli: "claude" } }, P("j1.log"));
      const pinned = await ask("judge", { judge: { cli: "claude", effort: "high" } }, P("j2.log"));
      console.log(JSON.stringify([def.args, pinned.args]));
    `], { cwd: join(import.meta.dir, ".."), env: { ...process.env, PATH: bin }, timeout: 90_000 });
    expect(proc.stderr.toString()).toBe("");
    expect(proc.exitCode).toBe(0);
    const [defArgs, pinnedArgs] = JSON.parse(proc.stdout.toString());
    expect(defArgs[defArgs.indexOf("--model") + 1]).toBe("claude-opus-5-6");
    expect(effortOf(defArgs)).toBeUndefined();
    expect(pinnedArgs[pinnedArgs.indexOf("--model") + 1]).toBe("claude-opus-5-6");
    expect(effortOf(pinnedArgs)).toBe("high");
  } finally {
    rmSync(bin, { recursive: true, force: true });
  }
});
