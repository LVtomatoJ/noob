const PICK = /^(?:all|none|全部|都不要|忽略|\d[\d\s,，]*)\s*(?:$|[:：])/i;
/** Whether what the owner said settles a card. One with items takes only a pick from them (`isPick` in src/autonomy.ts): other words go to Noob, and the card stays open. */
export const settles = (ref: string, items: boolean, said: string) => !(items || ref.startsWith("P-")) || PICK.test(said.trim());

/** The owner's latest answer to a card ("D-0116 A" → "A"), or null while unanswered. */
export function answerOf(events: { kind: string; text: string; ref?: string; items?: unknown[] }[], ref: string): string | null {
  const items = events.some((e) => e.ref === ref && !!e.items?.length);
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (e.kind !== "owner") continue;
    const m = e.text.match(/^\s*([DLP]-[A-Z]?\d{4,})\s+(.+)$/s);
    const said = m ? (m[1] === ref ? m[2].trim() : null) : e.ref === ref ? e.text.trim() : null;
    if (said !== null && settles(ref, items, said)) return said;
  }
  return null;
}
