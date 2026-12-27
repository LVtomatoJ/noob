import { parseModelId } from "./models";

// Live progress is intentionally small and ephemeral. Never send tool inputs, model drafts or reasoning.
const STAGES = ["queued", "preparing", "model", "tools", "fallback", "responding"] as const;
export type ChatStage = typeof STAGES[number];
export type ChatProgress = { id: string; stage: ChatStage; round?: number; model?: string };

/** Rebuild from the allowlist at the relay boundary. The frame is not a feed event. */
export function readProgress(value: unknown): ChatProgress | undefined {
  if (!value || typeof value !== "object") return;
  const { id, stage, round, model } = value as ChatProgress;
  if (typeof id !== "string" || !/^[\w:-]{1,100}$/.test(id) || !STAGES.includes(stage)) return;
  return { id, stage, ...(parseModelId(model) ? { model } : {}), ...(typeof round === "number" && Number.isInteger(round) && round > 0 && round <= 32 ? { round } : {}) };
}
