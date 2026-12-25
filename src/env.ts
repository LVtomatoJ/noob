// The product was called Noop before 2026-12-25. Either spelling of its environment variables works: each is filled
// from the other, so old services and scripts keep working and a run cannot shed its task id by using the other name.
// `noob` and its old name `noop` resolve to this checkout for everything started from here, linked on PATH or not.
import { delimiter, resolve } from "node:path";

export function bothNames(env: Record<string, string | undefined>) {
  for (const k of Object.keys(env)) {
    const other = k.replace(/^NOOB_/, "NOOP_");
    if (other !== k) env[other] ??= env[k];
    else if (k.startsWith("NOOP_")) env[k.replace(/^NOOP_/, "NOOB_")] ??= env[k];
  }
  return env;
}
bothNames(process.env);

const bin = resolve(import.meta.dir, "..", "bin");
const path = process.env.PATH ?? "";
if (!path.split(delimiter).includes(bin)) process.env.PATH = bin + (path && delimiter + path);
