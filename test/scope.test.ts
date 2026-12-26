import { afterEach, expect, test } from "bun:test";
import { scopeCommand, scopePrefix, scoped, startScopes, stopScope, stopScopes } from "../src/scope";

const ok = () => ({ exitCode: 0 });
afterEach(() => { startScopes(ok, "darwin"); }); // off again for the other test files in this process

test("agents run unwrapped until the daemon turns scopes on, and always outside Linux", () => {
  expect(scoped(["claude", "-p"], "T-1")).toEqual(["claude", "-p"]);
  expect(startScopes(ok, "darwin")).toBe(false);
  expect(scoped(["claude", "-p"], "T-1")).toEqual(["claude", "-p"]);
  stopScopes(() => { throw new Error("no systemctl here"); }); // the daemon's last step before it exits, on every system
});

test.skipIf(!Bun.which("systemd-run"))("the daemon ends agents left by a killed one, then probes; no user manager means no scopes", () => {
  const ran: string[][] = [];
  expect(startScopes((c) => { ran.push(c); return { exitCode: 0 }; }, "linux")).toBe(true);
  expect(ran[0]).toEqual(["systemctl", "--user", "stop", `${scopePrefix()}*.scope`]);
  expect(ran[1].at(-1)).toBe("true");
  expect(scoped(["claude", "-p"], "T-1").slice(-3)).toEqual(["--", "claude", "-p"]);
  stopScopes((c) => { ran.push(c); throw new Error("the user manager is gone"); });
  expect(ran[2]).toEqual(ran[0]);
  expect(startScopes((c) => ({ exitCode: c[0] === "systemd-run" ? 1 : 0 }), "linux")).toBe(false);
  expect(scoped(["claude", "-p"], "T-1")).toEqual(["claude", "-p"]);
});

test("a scope belongs to one install and its name is a valid unit name", () => {
  expect(scopePrefix("/a")).not.toBe(scopePrefix("/b"));
  const unit = scopeCommand(["x"], "T-1/é 2", "/a").find((a) => a.startsWith("--unit="))!;
  expect(unit).toMatch(/^--unit=noob-agent-[0-9a-f]{8}-[\w-]+$/);
});

// The real thing, where a user manager runs (a developer's machine; CI containers have none)
const manager = process.platform === "linux" && !!Bun.which("systemd-run") && startScopes(undefined, "linux");
startScopes(ok, "darwin");
test.skipIf(!manager)("systemd-run hands over pid, stdin, arguments and the exit code, and killing the scope spares the caller", async () => {
  const id = `test-${process.pid}`;
  const p = Bun.spawn(scopeCommand(["bash", "-c", 'read x; echo "$$ $x $1"; exit 7', "_", "a $HOME $$ %h"], id), { stdin: new Blob(["hi\n"]), stdout: "pipe" });
  expect((await new Response(p.stdout).text()).trim()).toBe(`${p.pid} hi a $HOME $$ %h`);
  expect(await p.exited).toBe(7);

  const s = Bun.spawn(scopeCommand(["bash", "-c", "echo up; sleep 30 & wait"], `${id}-2`), { stdout: "pipe" });
  await s.stdout.getReader().read(); // the scope exists once its command runs
  Bun.spawnSync(["systemctl", "--user", "kill", "--signal=SIGKILL", `${scopePrefix()}${id}-2.scope`]);
  expect(await s.exited).toBe(137);

  // only the agent is killed (the kernel's choice): the command it started holds the output open until the scope is stopped
  startScopes(undefined, "linux");
  const k = Bun.spawn(scoped(["bash", "-c", "sleep 30 & kill -9 $$"], `${id}-3`), { stdout: "pipe" });
  expect(await k.exited).toBe(137);
  await stopScope(`${id}-3`);
  expect(await new Response(k.stdout).text()).toBe("");
}, 20_000);
