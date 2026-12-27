import { parseModelId } from "./models";

// Live progress is intentionally small and ephemeral. Never send tool inputs, model drafts or reasoning.
const STAGES = ["queued", "preparing", "model", "tools", "fallback", "responding"] as const;
const LOOKUPS = ["tasks", "decisions", "status", "feed", "memory", "skills", "routines", "github", "records"] as const;
export type ChatStage = typeof STAGES[number];
export type ChatLookup = { lookup: typeof LOOKUPS[number]; count?: number };
export type ChatProgress = { id: string; stage: ChatStage; round?: number; model?: string } & Partial<ChatLookup>;

/** Rebuild from the allowlist at the relay boundary. The frame is not a feed event. */
export function readProgress(value: unknown): ChatProgress | undefined {
  if (!value || typeof value !== "object") return;
  const { id, stage, round, model, lookup, count } = value as ChatProgress;
  if (typeof id !== "string" || !/^[\w:-]{1,100}$/.test(id) || !STAGES.includes(stage)) return;
  const frame: ChatProgress = { id, stage };
  if (parseModelId(model)) frame.model = model;
  if (typeof round === "number" && Number.isInteger(round) && round > 0 && round <= 32) frame.round = round;
  if ((stage === "tools" || stage === "model") && lookup && LOOKUPS.includes(lookup)) {
    frame.lookup = lookup;
    if (lookup === "tasks" && typeof count === "number" && Number.isInteger(count) && count > 0 && count <= 32) frame.count = count;
  }
  return frame;
}
