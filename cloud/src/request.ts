/** Reject malformed JSON and non-object bodies before a route reads fields or queues a write. */
export async function readObject(source: Request | string): Promise<Record<string, unknown> | null> {
  try {
    const value = typeof source === "string" ? JSON.parse(source) : await source.json();
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch { return null; }
}

/** Of an owner's message: "ask" only wants an answer and changes nothing; "do" is a press on the button that hands work over. */
export type ChatMode = "ask" | "do";
/** What a message says about how it is to be answered. Anything else in these fields is as if it were not there. */
export const chatFields = (mode: unknown, model: unknown): { mode?: ChatMode; model?: string } => ({
  ...(mode === "ask" || mode === "do" ? { mode } : {}),
  ...(typeof model === "string" && /^(claude|codex|agy):[\w.-]{1,60}$/.test(model) ? { model } : {}),
});
