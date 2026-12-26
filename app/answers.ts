const PICK = /^(?:all|none|全部|都不要|忽略|\d[\d\s,，]*)\s*(?:$|[:：])/i;
/** Whether what the owner said settles a card. One with items takes only a pick from them (`isPick` in src/autonomy.ts): other words go to Noob, and the card stays open. */
export const settles = (ref: string, items: boolean, said: string) => !(items || ref.startsWith("P-")) || PICK.test(said.trim());

/** What a message of the owner's says to a card: the one it begins with ("D-0116 A"), else the one it replies to. */
export function saidTo(e: { text: string; ref?: string }): { ref: string; said: string } | null {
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
