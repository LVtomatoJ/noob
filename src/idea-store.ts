// The talks of Ideas on a primary without a Worker: a file each, in <home>/ideas. The routes, and the rules about who may
// change what, are the Worker's own (cloud/src/ideas.ts).
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { type IdeaHead, IDEA_ID, headOf, readOps } from "../app/ideas";
import { type IdeaPlace, type IdeaStore, type Kept, LIST, changeIdea } from "../cloud/src/ideas";
import type { IdeaHub } from "./ideas";
import { writeFileDurable } from "./integrity";

export function fileIdeas(dir: string): IdeaStore {
  type Head = { head: IdeaHead; gone: number | null };
  const file = (id: string) => join(dir, `${id}.json`);
  /** A damaged file is no talk; it never hides the others. */
  const read = (id: string): { kept: Kept } & Head | null => {
    try { const kept = JSON.parse(readFileSync(file(id), "utf8")) as Kept; return { kept, head: headOf(kept.idea), gone: kept.gone }; } catch { return null; }
  };
  let known: Map<string, Head> | undefined; // nobody else writes here, so every file is read once for the list
  const heads = () => known ??= new Map((existsSync(dir) ? readdirSync(dir) : []).flatMap((f): [string, Head][] => {
    const id = f.replace(/\.json$/, ""), r = id !== f && IDEA_ID.test(id) ? read(id) : null;
    return r ? [[id, { head: r.head, gone: r.gone }]] : [];
  }));
  return {
    list: () => [...heads().values()].filter((h) => h.gone === null).map((h) => h.head).sort((a, b) => b.at.localeCompare(a.at)).slice(0, LIST),
    get: (id) => read(id)?.kept ?? null,
    put(now) {
      const { id } = now.idea, tmp = `${file(id)}.tmp`;
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      writeFileDurable(tmp, JSON.stringify(now));
      renameSync(tmp, file(id));
      heads().set(id, { head: headOf(now.idea), gone: now.gone });
    },
    purge(t) {
      for (const [id, h] of heads()) if (h.gone !== null && h.gone < t) { rmSync(file(id), { force: true }); heads().delete(id); }
    },
  };
}

/** The same talks for the engine, which runs on this machine too. */
export const ideaHub = (place: IdeaPlace): IdeaHub => ({
  list: async () => place.store.list(),
  get: async (id) => { const k = place.store.get(id); return k?.gone === null ? k.idea : null; },
  async put(id, given) {
    const ops = readOps(given, "host");
    try { return !!ops && "ok" in changeIdea(place, "host", id, ops); } catch (e) { console.error(`ideas: ${e}`); return false; }
  },
  pass: (id, ops) => place.show({ id, at: new Date().toISOString(), ops }),
});
