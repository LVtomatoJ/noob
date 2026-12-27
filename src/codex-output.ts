import type { Cfg } from "./core";
import type { Effort } from "../app/models";
import { codexOverride, nativeEffort } from "./model-routing";

/** Override only the settings the owner pinned for Noob. Otherwise Codex keeps its own
 *  preferences, except for the low effort used by the quick router. */
export function codexExec(cfg: Cfg, defaultEffort?: "low" | "medium", target?: { model?: string; effort?: Effort }): string[] {
  const tier = cfg.clis?.codex?.service_tier;
  const cmd = ["codex", "exec", "--skip-git-repo-check"];
  if (tier === "default" || tier === "fast") cmd.push("-c", `service_tier=${tier}`);
  const model = target ? target.model : cfg.clis?.codex?.model;
  const level = nativeEffort(cfg, "codex", model, target?.effort) ?? codexOverride(cfg, model)
    ?? nativeEffort(cfg, "codex", model, defaultEffort);
  if (level) cmd.push("-c", `model_reasoning_effort="${level}"`);
  return cmd;
}

/** Read only completed assistant messages, never result-like text in tool output. */
export function codexMessage(event: any): string | undefined {
  if (event.type === "item.completed" && event.item?.type === "agent_message" && typeof event.item.text === "string") return event.item.text;
}

/** A turn that died before any assistant message. Codex prints this on stdout
 *  (`error`, then the same text again as `turn.failed`); stderr may only have
 *  an unrelated models-refresh timeout. Dropping it left classify with nothing
 *  to call a quota wall, so the run was "no result" and the medic was woken. */
export function codexTurnError(event: any): string | undefined {
  let message: unknown;
  if (event?.type === "error") message = event.message;
  else if (event?.type === "turn.failed") message = typeof event.error === "string" ? event.error : event.error?.message;
  else return;
  return typeof message === "string" && message.trim() ? message.trim() : undefined;
}

export function codexMessages(raw: string): string {
  let seenError = "";
  return raw.split("\n").flatMap((line) => {
    try {
      const event = JSON.parse(line);
      const text = codexMessage(event);
      if (text) return [text];
      const failure = codexTurnError(event);
      if (!failure || failure === seenError) return [];
      seenError = failure;
      return [`ERROR: ${failure}`];
    } catch { return []; }
  }).join("\n\n");
}
