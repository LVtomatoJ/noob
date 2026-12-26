const PICK = /^(?:all|none|全部|都不要|忽略|\d[\d\s,，]*)\s*(?:$|[:：])/i;
/** Whether what the owner said settles a card. One with items takes only a pick from them (`isPick` in src/autonomy.ts): other words go to Noob, and the card stays open. */
export const settles = (ref: string, items: boolean, said: string) => !(items || ref.startsWith("P-")) || PICK.test(said.trim());

/** What a message of the owner's says to a card: the one it begins with ("D-0116 A"), else the one it replies to. A line Noob wrote and the owner pressed answers none. */
export function saidTo(e: { text: string; ref?: string; mode?: string }): { ref: string; said: string } | null {
  if (e.mode === "do") return null;
  const m = e.text.match(/^\s*([DLP]-[A-Z]?\d{4,})\s+(.+)$/s);
  return m ? { ref: m[1], said: m[2].trim() } : e.ref ? { ref: e.ref, said: e.text.trim() } : null;
}

/** The owner's latest answer to a card ("D-0116 A" → "A"), or null while unanswered. */
export function answerOf(events: { kind: string; text: string; ref?: string; items?: unknown[] }[], ref: string): string | null {
  const items = events.some((e) => e.ref === ref && !!e.items?.length);
  for (let i = events.length - 1; i >= 0; i--) {
    const a = events[i].kind === "owner" ? saidTo(events[i]) : null;
    if (a?.ref === ref && settles(ref, items, a.said)) return a.said;
  }
  return null;
}

/** A bare acknowledgement the brain may leave without a reply or a task. Anything else that ends with neither is a
 *  lost request (T-12417), so the daemon saves it as a task. */
export const isAck = (text: string) =>
  /^(ok|okay|k|thx|thanks|thank you|got it|cool|nice|好|好的|好滴|嗯|嗯嗯|哦|行|可以|收到|知道了|谢谢|多谢|辛苦了?|👍|🙏)?[\s!！。.~～,，]*$/i.test(text.trim());

/** Asks, and tells nobody to do anything: it never becomes work by itself. When in doubt it is none, so that no request is lost. */
export const isQuestion = (text: string) => /[?？][\s.。…]*$|[吗呢么][\s.。…]*$|^\s*(为什么|为啥|怎么|什么|谁|哪|why|what|how|who|which|where|when)(?![a-z])/i.test(text);
