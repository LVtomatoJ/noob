import type { TextViewDocument } from "nsh/base";

/** AppKit inline attachment views can disappear in compositing. Use ordinary
 * attributed text on macOS, keeping the way to a task or a card through TextView links. */
export function messageTags(document: TextViewDocument, os: string): TextViewDocument {
  if (os !== "macos") return document;
  const visit = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(visit);
    if (!value || typeof value !== "object") return value;
    const node = value as Record<string, unknown>;
    if (node.type === "custom" && (node.name === "task" || node.name === "item") && typeof node.text === "string") {
      return { type: "link", url: `${node.name === "task" ? "noob-task" : "noob-card"}:${node.text}`, content: [{ type: "code", code: node.text }] };
    }
    const result = { ...node };
    for (const key of ["blocks", "footnotes", "content", "children", "items", "summary", "head", "rows"]) {
      if (Array.isArray(node[key])) result[key] = visit(node[key]);
    }
    return result;
  };
  return visit(document) as TextViewDocument;
}

export function taskTagId(url: string): string | undefined {
  return /^noob-task:(T-[A-Z]?\d{4,})$/.exec(url)?.[1];
}

export function cardTagId(url: string): string | undefined {
  return /^noob-card:([DP]-[A-Z]?\d{4,})$/.exec(url)?.[1];
}
