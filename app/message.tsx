// One message in a conversation: the agent's, the owner's, a card with its answers, a list to approve.
import logoDark from "./logo-dark.png";
import logoLight from "./logo-light.png";
import {
  signal, reduceMotion, createAnimatedValue, cleanup, View, type ViewStyle, platform, effect, untracked, Text, Image,
  type Signal, Clipboard, Scroll, computed,
} from "nsh";
import { Popover } from "nsh/base";
import { Blocks } from "./blocks-view";
import { type Attachment, type HubEvent, choiceLabel, isHub, asksOf, timeOf, isAsk, TAGS, cardText, answerOf, recommended, choicesOf } from "./hub";
import { L } from "./i18n";
import { type Hub, surfaceEdge } from "./look";
import { MediaRow } from "./media";
import { MONO, ago, STATE_OF } from "./parts";
import { firstLine, chipText, Rich, taskState, taskLink } from "./rich";
import {
  Icon, colors, glass, alpha, Spinner, seeThrough, isDark, size, font, leading, Button, touch, IconButton, hovered,
  PopIn, float, corner, tints, radius, Badge, type IconName,
  isWide,
} from "./ui";

/** Who a message is from. Everything the fleet says is Noob's, whatever role an old record names; only a machine
 *  repairing itself (src/medic.ts) says so. */
export const displayName = (from: string): string => (/^medic\b/i.test(from) ? L("Noob · self-repair", "Noob · 自修复") : "Noob");

// ---------------------------------------------------------------- timeline

/** Messages the hub just confirmed: a quiet check beside their timestamp fades away. */
const justSent = signal<Set<string>>(new Set());
const SENT_CHECK_MS = 1600;
export function markSent(id: string | undefined) {
  if (!id) return;
  justSent.update((s) => new Set(s).add(id));
  setTimeout(() => justSent.update((s) => { const n = new Set(s); n.delete(id); return n; }), SENT_CHECK_MS);
}

/** Delivery feedback shares the timestamp’s visual weight, without a badge or bounce. */
function SentCheck() {
  const still = reduceMotion();
  const fade = createAnimatedValue(still ? 1 : 0);
  if (!still) fade.timing(1, { duration: 150, easing: "easeOut" });
  const t = setTimeout(() => fade.timing(0, { duration: still ? 0 : 300, easing: "easeOut" }), SENT_CHECK_MS - 320);
  cleanup(() => clearTimeout(t));
  return (
    <View
      testID="sent-check"
      accessibilityLabel={L("Sent", "已发送")}
      style={{ width: 14, height: 16, alignItems: "center", justifyContent: "center", opacity: fade }}
    >
      <Icon name="check" size={14} weight={2.2} tint={colors.muted} />
    </View>
  );
}

/**
 * A notice floating over the timeline (回到底部, 已发送, the connection notices): Liquid Glass where it is drawn, a light
 * fill over it; Linux and Android before 12 draw no backdrop, so it stays opaque there or the messages show through.
 */
export const noticeGlass = (cornerRadius: number): ViewStyle => ({
  ...glass(colors.surface, cornerRadius),
  backgroundColor: platform.os === "linux" || (platform.os === "android" && Number(platform.version) < 31) ? colors.surface : alpha(colors.surface, 0.25),
  borderWidth: platform.os === "ios" || platform.os === "macos" ? 0 : 1,
  boxShadow: "0 4px 16px rgba(0,0,0,0.08)",
});

export type SendState = "sending" | "sent" | "failed";
/** How long the floating status stays once the message is sent (or failed), fade-out included. */
export const SEND_STATUS_MS = 1600;
/**
 * Above the composer while the reader is up in the history: 已发送 (or 发送失败) once the hub answers, then fades away.
 * Glass like the back-to-bottom pill; it rises in, and the check pops in when the hub confirms.
 */
export function SendStatusPill(props: { state: SendState }) {
  const still = reduceMotion();
  const show = createAnimatedValue(still ? 1 : 0);
  const rise = createAnimatedValue(still ? 0 : 8);
  if (!still) {
    show.timing(1, { duration: 180, easing: "easeOut" });
    rise.timing(0, { duration: 220, easing: "easeOut" });
  }
  const pop = createAnimatedValue(0);
  let fadeTimer: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => clearTimeout(fadeTimer));
  effect(() => {
    const st = props.state;
    if (st === "sending") return;
    untracked(() => {
      if (st === "sent") pop.timing(1, { duration: still ? 0 : 200, easing: "easeOut" });
      clearTimeout(fadeTimer);
      fadeTimer = setTimeout(() => show.timing(0, { duration: still ? 0 : 260, easing: "easeIn" }), SEND_STATUS_MS - 300);
    });
  });
  const tint = () => (props.state === "failed" ? colors.danger : colors.text);
  return (
    <View
      testID="send-status"
      accessibilityLabel={props.state === "sending" ? L("Sending…", "发送中…") : props.state === "sent" ? L("Sent", "已发送") : L("Failed to send", "发送失败")}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        height: 32,
        paddingHorizontal: 14,
        ...noticeGlass(16),
        opacity: show,
        transform: [{ translateY: rise }],
      }}
    >
      <If when={props.state === "sent"}>
        <View style={{ opacity: pop, transform: [{ scale: pop }] }}><Icon name="check" size={14} weight={2.2} tint={colors.text} /></View>
      </If>
      <If when={props.state === "sending"}><Spinner size={12} tint={colors.muted} /></If>
      <If when={props.state === "failed"}><Icon name="close" size={14} tint={colors.danger} /></If>
      <Text style={{ fontSize: 13, fontWeight: "500", color: tint() }}>
        {props.state === "sending" ? L("Sending…", "发送中…") : props.state === "sent" ? L("Sent", "已发送") : L("Failed to send", "发送失败")}
      </Text>
    </View>
  );
}

/** A message the owner sent that the hub has not confirmed yet: it reads as sent unless delivery fails. */
export type Outgoing = { id: string; ts: string; text: string; ref: string | null; files: Attachment[]; state: "held" | "sending" | "failed"; channel?: string; box?: string };

/** The sender's mark: Noob's, on every message. */
function Avatar(props: { from: string; small?: boolean; testID?: string }) {
  const box = props.small ? 22 : 36;
  return (
    <View testID={props.testID} accessibilityLabel={displayName(props.from)} style={{ width: box, height: box, borderRadius: box / 2, flexShrink: 0, alignItems: "center", justifyContent: "center", backgroundColor: seeThrough(colors.surface), borderWidth: 0.5, borderColor: alpha(colors.text, 0.1) }}>
      <Image src={isDark() ? logoDark : logoLight} accessibilityLabel="" style={{ width: box * 0.56, height: box * 0.56 }} />
    </View>
  );
}

/** The label of an option button: the option's own text when the hub gives one ("B: 升级"). */
export function optionText(e: HubEvent, c: string): string {
  if (c === "all" || c === "none") return choiceLabel(c);
  const full = (e.options ?? []).find((o) => new RegExp(`^\\s*${c}\\s*([:：.、)]|\\s)`).test(o));
  // a button can't hold a link: a GitHub PR / issue URL reads as "nsh#747"
  return full ? shortGitHubRefs(full.trim()) : choiceLabel(c);
}

/** Plain text that can't hold a link (buttons, notifications): a GitHub PR / issue URL reads as "nsh#747". */
export function shortGitHubRefs(text: string): string {
  return text.replace(/https:\/\/github\.com\/[\w.-]+\/([\w.-]+)\/(?:pull|issues)\/(\d+)\/?/g, "$1#$2");
}

type Proposal = { n: string; title: string; agent: string; note: string };
/** The items of an approval batch, from either message format ("1. [agent] title (source)" or "1. 标题（agent）"). */
function proposalsOf(text: string): Proposal[] {
  const out: Proposal[] = [];
  for (const raw of text.split("\n")) {
    const line = raw.replace(/\\\s*$/, "").replace(/\*\*/g, "").trim();
    const m = line.match(/^(\d+)[.、]\s*(.+)$/);
    if (!m) continue;
    let rest = m[2], agent = "", note = "";
    const a = rest.match(/^\[([\w-]+)\]\s*/);
    if (a) { agent = a[1]; rest = rest.slice(a[0].length); }
    const src = rest.match(/\s*[(（]((?:routine|followup|approved)[^)）]*)[)）]\s*$/);
    if (src) {
      rest = rest.slice(0, src.index);
      const [kind, ref] = src[1].split(":");
      note = kind === "routine" ? L("Routines", "例行任务") : kind === "followup" && ref ? L(`Follow-up to ${ref}`, `接着 ${ref}`) : "";
    }
    const who = rest.match(/\s*[(（]([\w-]+)[)）]\s*$/);
    if (!agent && who) { agent = who[1]; rest = rest.slice(0, who.index); }
    rest = rest.replace(/\s*·\s*\d{4}-\d{2}-\d{2}\s+\d{1,2}:\d{2}\s*$/, "").trim();
    out.push({ n: m[1], title: rest, agent, note });
  }
  return out;
}

/** The checklist items of a card: an approval batch from its text, a next-steps menu from its options. */
function menuItems(e: HubEvent): Proposal[] {
  return proposalsOf(e.kind === "menu" ? (e.options ?? []).join("\n") : e.text);
}

/** An approval batch as a checklist: tick what may start, then approve. */
function ProposalList(props: { event: HubEvent; selection: Map<string, Signal<Set<string>>>; done: boolean; onAnswer: (ref: string, choice: string) => void; onReply: (ref: string) => void }) {
  const e = props.event;
  // a next-steps menu is the same checklist: several items may start at once (D-0215 was answered by typing "1,2")
  const menu = e.kind === "menu";
  const items = menuItems(e);
  let picked = props.selection.get(e.id);
  if (!picked) { picked = signal<Set<string>>(new Set()); props.selection.set(e.id, picked); }
  const selection = picked;
  const toggle = (n: string) => selection.update((s) => { const x = new Set(s); x.has(n) ? x.delete(n) : x.add(n); return x; });
  const answer = (c: string) => props.onAnswer(e.ref!, c);
  return (
    <>
      <View style={{ paddingHorizontal: 16, paddingTop: 8, paddingBottom: 6 }}>
        <Text style={{ fontSize: size.small, color: colors.muted }}>{menu ? L(`Next steps: check the ones to do (${items.length} options)`, `下一步做哪些？勾选要做的（共 ${items.length} 项）`) : L(`Noob would like to do ${items.length} things. Check the ones to start:`, `Noob 想做这 ${items.length} 件事，勾选同意开始的：`)}</Text>
      </View>
      <View style={{ paddingHorizontal: 8, paddingBottom: 8 }}>
        <Each of={items}>
          {(it) => {
            const on = () => selection().has(it().n);
            return (
              <View
                role="checkbox"
                accessibilityState={{ checked: on() }}
                accessibilityLabel={it().title}
                testID={`proposal-${e.ref}-${it().n}`}
                onPress={props.done ? undefined : () => toggle(it().n)}
                hoverStyle={props.done ? undefined : { backgroundColor: alpha(colors.text, 0.04) }}
                style={{ flexDirection: "row", alignItems: "flex-start", gap: 12, paddingHorizontal: 8, paddingVertical: 8, borderRadius: 8, cursor: props.done ? "default" : "pointer", opacity: props.done ? 0.5 : 1 }}
              >
                <View style={{ marginTop: 1, width: 16, height: 16, borderRadius: 4, borderWidth: on() ? 0 : 1.5, borderColor: colors.fieldBorder, backgroundColor: on() ? colors.accentFill : "transparent", alignItems: "center", justifyContent: "center" }}>
                  <If when={on()}><Icon name="check" size={12} tint={colors.onAccent} /></If>
                </View>
                <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                  <Text style={{ numberOfLines: 2, fontSize: font.sm, lineHeight: leading.sm, color: colors.text, cursor: props.done ? "default" : "pointer" }}>{it().title}</Text>
                  <If when={it().note}><Text style={{ fontSize: size.tiny, color: colors.faint, cursor: props.done ? "default" : "pointer" }}>{it().note}</Text></If>
                </View>
              </View>
            );
          }}
        </Each>
      </View>
      <If when={!props.done}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8, paddingHorizontal: 16, paddingTop: 2, paddingBottom: 16 }}>
          <Button testID={`approve-${e.ref}`} label={selection().size ? L(`Approve selected (${selection().size})`, `批准所选（${selection().size}）`) : L("Approve selected", "批准所选")} variant="primary" disabled={!selection().size}
            onPress={() => answer([...selection()].sort((a, b) => +a - +b).join(","))} />
          <Button testID={`opt-${e.ref}-all`} label={L("Approve all", "全部批准")} variant="secondary" onPress={() => answer(menu ? "全部" : "all")} />
          <Button testID={`opt-${e.ref}-none`} label={L("None", "都不要")} variant="ghost" onPress={() => answer(menu ? "都不要" : "none")} />
          <View style={{ flex: 1 }} />
          <Button testID={`other-${e.ref}`} label={L("Other instructions…", "其他指示…")} variant="outline" onPress={() => props.onReply(e.ref!)} />
        </View>
      </If>
    </>
  );
}

/** An answer to a card, as plain words: "P-0002 6,7,8" → "批准 6、7、8". */
/** The answer that sets a question aside (the hub's decisions.IGNORE). */
export const IGNORE = "忽略";

export function answerText(t: string): string {
  const [, ref, rest] = t.match(/^([DLP]-[A-Z]?\d{4,}) (.+)$/) ?? [, "", t];
  const a = rest.trim();
  if (ref.startsWith("P-") || /^\d+(\s*[,，]\s*\d+)+$/.test(a)) {
    if (/^(all|全部)$/i.test(a)) return L("Approve all", "全部批准");
    if (/^(none|都不要)$/i.test(a)) return L("None", "都不要");
    if (/^\d+(\s*[,，]\s*\d+)*$/.test(a)) { const items = a.split(/\s*[,，]\s*/); return L(`Approve ${items.join(", ")}`, `批准 ${items.join("、")}`); }
  }
  return a === IGNORE ? L("Ignored", "忽略") : L(`Chose ${a}`, `选 ${a}`);
}

/** The first line of a card's text, as plain words: what an answer replies to. */
export function askLine(text: string): string {
  return (text.split("\n").find((l) => l.trim()) ?? "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*`_]/g, "").replace(/\\$/, "").trim();
}

/** A message's quick actions under it (like ChatGPT's): copy its text, reply to what it is about. Shown on hover
 * on a desktop, always on a phone (no hover there). */
function MsgActions(props: { text: string; show: () => boolean; onReply?: () => void; align?: "flex-start" | "flex-end"; id: string; unread?: () => boolean; onToggleRead?: () => void }) {
  const copied = signal(false);
  let t: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => clearTimeout(t));
  const copy = () => {
    void Clipboard.writeText(props.text.trim()).then(() => {
      copied.set(true);
      clearTimeout(t);
      t = setTimeout(() => copied.set(false), 1500);
    }, () => {});
  };
  return (
    <View style={{ flexDirection: "row", alignItems: "center", alignSelf: props.align ?? "flex-start", gap: 6, height: touch ? 36 : 24, marginLeft: props.align === "flex-end" ? 0 : -4, opacity: props.show() || copied() ? 1 : 0, transitionProperty: "opacity", transitionDuration: 120 }}>
      <If when={props.onToggleRead}>
        <Button
          testID={`toggle-read-${props.id}`}
          size="sm"
          variant="ghost"
          accessibilityLabel={props.unread?.() ? L("Mark as read", "标为已读") : L("Mark as unread", "标为未读")}
          label={props.unread?.() ? L("Mark read", "标为已读") : L("Mark unread", "标为未读")}
          onPress={() => props.onToggleRead?.()}
        />
      </If>
      <IconButton testID={`copy-${props.id}`} icon={copied() ? "check" : "copy"} label={copied() ? L("Copied", "已复制") : L("Copy", "复制")} size="sm" tooltip={false} onPress={copy} />
      <If when={props.onReply}>
        <IconButton testID={`reply-${props.id}`} icon="reply" label={L("Reply", "回复")} size="sm" tooltip={false} onPress={() => props.onReply?.()} />
      </If>
    </View>
  );
}

export function OwnerBubble(props: { hub: Hub; event: HubEvent; out?: Outgoing; onRetry?: () => void; onRecall?: () => void; onRef?: (ref: string) => void }) {
  const e = props.event;
  // an answer sent from the sidebar or a card ("D-0015 忽略") names its card in the text, not in `ref`
  const ref = e.ref ?? e.text.match(/^([DLP]-[A-Z]?\d{4,}) \S/)?.[1];
  const over = signal(false);
  // a reply to an agent's message about a task quotes that message (the last one about it before this)
  const said = () => [...props.hub.events()].reverse().find((x) => x.ref === ref && x.ts <= e.ts && x.kind !== "owner" && !isHub(x.from));
  // the message the preview shows: the card it answers, else the agent's message about the task
  const card = () => (ref ? asksOf(props.hub.events()).find((x) => x.ref === ref) : undefined);
  const original = () => (ref ? card() ?? said() : undefined);
  const peek = signal(false);
  const asked = () => (ref ? askLine(card()?.text ?? "") || (props.hub.status()?.decisions.find((d) => d.id === ref)?.question ?? "")
    || (/^T-/.test(ref) && said() ? `${displayName(said()!.from)}${L(": ", "：")}${firstLine(said()!.text)}` : "") : "");
  // "选 A" alone says little: the option's own words go under it, without the "A:" it already shows
  const chosen = () => {
    const c = card(), a = e.text.match(/^[DLP]-[A-Z]?\d{4,} (\S+)$/)?.[1];
    if (!c || !a || !(c.options ?? []).length) return "";
    const t = optionText(c, a);
    return t === choiceLabel(a) ? "" : t.replace(new RegExp(`^\\s*${a}\\s*[:：.、)]?\\s*`, "i"), "");
  };
  return (
    <View style={{ flexDirection: "row", justifyContent: "flex-end", paddingVertical: 8 }} onMouseEnter={() => over.set(true)} onMouseLeave={() => over.set(false)}>
      <View style={{ maxWidth: "82%", minWidth: 0, flexShrink: 1, alignItems: "flex-end", gap: 4 }}>
        <If
          when={props.out?.state === "failed"}
          else={
            <View style={{ flexDirection: "row", alignItems: "center", gap: 4, minHeight: touch ? 28 : 24 }}>
              <If when={e.text.trim()}>
                <MsgActions id={e.id} text={/^[DLP]-[A-Z]?\d{4,} \S/.test(e.text) && !e.text.includes("\n") ? answerText(e.text) : e.text} show={() => touch || over()} align="flex-end" />
              </If>
              {/* only while it can still be taken back; the row keeps its height when this goes */}
              <If when={props.out?.state === "held"}>
                <View role="button" testID="recall-send" accessibilityLabel={L("Undo", "撤回")} onPress={() => props.onRecall?.()} hoverStyle={hovered()} style={{ height: touch ? 28 : 24, paddingHorizontal: 6, borderRadius: 6, justifyContent: "center", cursor: "pointer" }}>
                  <Text style={{ fontSize: size.tiny, fontWeight: "600", color: colors.muted }}>{L("Undo", "撤回")}</Text>
                </View>
              </If>
              {/* The delivery mark floats left of the time, so it takes no room and never moves the header row. */}
              <View style={{ position: "relative", justifyContent: "center" }}>
                <If when={justSent().has(e.id)}><View style={{ position: "absolute", left: -18, top: 0, bottom: 0, justifyContent: "center" }}><SentCheck /></View></If>
                <Text style={{ fontSize: 12, color: colors.faint, fontVariant: ["tabular-nums"] }}>{timeOf(e.ts)}</Text>
              </View>
            </View>
          }
        >
          <View role="button" onPress={props.onRetry} accessibilityLabel={L("Retry sending", "重试发送")} style={{ flexDirection: "row", gap: 6 }}>
            <Text style={{ fontSize: size.tiny, color: colors.danger }}>{L("Couldn’t send", "发送失败")}</Text>
            <Text style={{ fontSize: size.tiny, fontWeight: "600", color: colors.danger }}>{L("Retry", "重试")}</Text>
          </View>
        </If>
        {/* what this answers, quoted above the bubble; press previews the original in place, "Go to message" scrolls there */}
        <If when={ref}>
          <Popover
            open={peek()}
            onOpenChange={(o) => peek.set(o.open)}
            placement="bottom"
            align="end"
            offset={6}
            margin={8}
            trigger={
              <View
                role="button"
                testID={`reply-to-${ref}`}
                accessibilityLabel={L(`Preview ${ref}`, `预览 ${ref}`)}
                hoverStyle={{ opacity: 1 }}
                style={{ cursor: "pointer", opacity: peek() ? 1 : 0.85, flexDirection: "row", alignItems: "center", gap: 6, maxWidth: 360, minWidth: 0, overflow: "hidden", paddingHorizontal: 4 }}
              >
                <Icon name="reply" size={13} tint={colors.faint} />
                <Text style={{ ...chipText, flexShrink: 0, fontFamily: MONO, fontSize: 12, color: colors.muted }}>{ref}</Text>
                <If when={asked()}>
                  <Text style={{ ...chipText, flexShrink: 1, minWidth: 0, numberOfLines: 1, fontSize: 13, color: colors.faint }}>{asked()}</Text>
                </If>
              </View>
            }
          >
            {/* No padding on the card: the body scrolls edge to edge, so its scroll bar sits on the card's edge. */}
            <PopIn style={{ borderRadius: corner.popup, borderCurve: "continuous", ...float(true), width: 400, maxWidth: "100%", padding: 0, overflow: "hidden" }}>
              <View testID={`reply-preview-${ref}`} style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingLeft: 14, paddingRight: 6, paddingVertical: 6, minHeight: 44, borderBottomWidth: 0.5, borderBottomColor: surfaceEdge() }}>
                <If when={original()}>
                  <Avatar from={original()!.from} small />
                  <Text style={{ flexShrink: 1, fontSize: size.small, fontWeight: "600", color: colors.text, numberOfLines: 1 }}>{displayName(original()!.from)}</Text>
                </If>
                <Text style={{ fontFamily: MONO, fontSize: 12, color: colors.muted }}>{ref}</Text>
                <If when={original()}>
                  <Text style={{ fontSize: 12, color: colors.faint, fontVariant: ["tabular-nums"] }}>{timeOf(original()!.ts)}</Text>
                </If>
                <View style={{ flex: 1 }} />
                <Button testID={`reply-goto-${ref}`} label={L("Go to message", "跳到原消息")} variant="ghost" size="sm" onPress={() => { peek.set(false); props.onRef?.(ref!); }} />
              </View>
              <Scroll style={{ maxHeight: 320 }}>
                <View style={{ paddingHorizontal: 14, paddingTop: 10, paddingBottom: 12 }}>
                  <If when={original()} else={<Text style={{ fontSize: size.small, color: colors.muted, userSelect: "text" }}>{asked() || L("The original message is no longer loaded.", "原消息已不在当前记录里。")}</Text>}>
                    <Rich text={original()!.text} scale={0.9} />
                  </If>
                </View>
              </Scroll>
            </PopIn>
          </Popover>
        </If>
        <If when={e.attachments?.length}>
          <View testID="owner-images" style={{ alignSelf: "stretch", opacity: props.out ? 0.65 : 1 }}>
            <MediaRow hub={props.hub} paths={e.attachments ?? []} gap={6} align="flex-end" />
          </View>
        </If>
        <If when={e.text.trim() || e.ref}>
        <View
          style={{
            paddingHorizontal: 14,
            paddingVertical: 7,
            borderRadius: 18,
            borderBottomRightRadius: 6,
            backgroundColor: tints.accent,
            gap: 4,
            // long code lines wrap or scroll inside the bubble, never widen it past the column
            maxWidth: "100%",
            minWidth: 0,
            overflow: "hidden",
          }}
        >
          {/^[DLP]-[A-Z]?\d{4,} \S/.test(e.text) && !e.text.includes("\n")
            ? <>
                <Text style={{ fontSize: size.text, lineHeight: size.line, fontWeight: "600", color: colors.text, userSelect: "text" }}>{answerText(e.text)}</Text>
                <If when={chosen()}>
                  <Text testID={`answer-option-${ref}`} style={{ fontSize: size.small, lineHeight: 20, color: colors.muted, userSelect: "text" }}>{chosen()}</Text>
                </If>
              </>
            : <Rich text={e.text} />}
        </View>
        </If>
      </View>
    </View>
  );
}

/** A suggested line goes under what already stands in the box, never in its place. */
export const under = (now: string, line: string) => (now.trim() ? `${now.trimEnd()}\n${line}` : line);

export function Message(props: {
  hub: Hub;
  event: HubEvent;
  answered: () => Set<string>;
  /** The pending ask the keyboard acts on. */
  target: () => string | null;
  onAnswer: (ref: string, choice: string) => void;
  onReply: (ref: string, note?: string) => void;
  /** Puts a line the agent suggested into the message box, about this task. Nothing is sent. */
  onSay?: (ref: string, text: string, note: string) => void;
  selection?: Map<string, Signal<Set<string>>>;
  /** Unread on this device; the dot by the name and the action under the message. */
  unread?: () => boolean;
  onToggleRead?: () => void;
  /** In the main chat: a message about a task carries a light line naming the task and its state, pressed to open it. */
  taskRef?: boolean;
  /** The card alone, without who sent it: on the workbench. */
  bare?: boolean;
  /** The events a newer version of this card would be among, where the page holds more than the feed. */
  among?: () => HubEvent[];
}) {
  const e = props.event;
  const selection = props.selection ?? new Map<string, Signal<Set<string>>>();
  const ask = isAsk(e);
  // an agent's message about a task can be replied to: the reply goes to that task
  const replyable = !ask && !isHub(e.from) && !!e.ref && /^T-[A-Z]?\d{4,}$/.test(e.ref);
  // Suggested lines go with the task as it stood: once it said more, or has a question open, one of them could be taken as the answer.
  const latest = computed(() => taskState(e.ref ?? "") !== "blocked" && !props.hub.status()?.decisions.some((d) => d.task === e.ref) && ![...(props.among?.() ?? []), ...props.hub.events()].some((x) => x.ref === e.ref && x.ts > e.ts));
  const over = signal(false);
  const tag = TAGS()[e.kind];
  // what the message is about, for its bare "#746": the card's options, the task's title, the thread it belongs to
  const about = () => {
    if (!e.ref) return (e.options ?? []).join("\n");
    const s = props.hub.status();
    const task = [...(s?.active ?? []), ...(s?.recent ?? [])].find((t) => t.id === e.ref);
    return [...(e.options ?? []), task?.title ?? "", ...props.hub.events().filter((x) => x.ref === e.ref && x.id !== e.id).map((x) => x.text)].join("\n");
  };
  const body = (
    <View selectable style={{ gap: 10 }}>
      <Rich text={ask ? cardText(e.text) : e.text} muted={e.kind === "system" && isHub(e.from)} context={about()} />
      <If when={e.blocks}>
        <Blocks event={e} ask={ask} onTask={(id) => taskLink(id)} onSay={replyable && props.onSay && latest() ? (text) => props.onSay!(e.ref!, text, firstLine(e.text)) : undefined} />
      </If>
      <If when={e.attachments?.length}>
        <MediaRow hub={props.hub} paths={e.attachments ?? []} gap={10} />
      </If>
    </View>
  );
  const done = () => !!e.ref && props.answered().has(e.ref);
  // a newer version of this card came since: its options may say something else, so an answer goes there, never from here
  const replaced = computed(() => ask && (props.among ?? props.hub.events)().some((x) => x.ref === e.ref && x.id !== e.id && x.ts > e.ts && isAsk(x)));
  const closed = () => done() || replaced();
  const picked = () => (e.ref && done() && !replaced() ? answerOf(props.hub.events(), e.ref) : null);
  const targeted = () => ask && !done() && props.target() === e.ref;
  const rec = recommended(e);
  // a phone has no width to spare: the avatar sits in the name's row, and the message takes the whole column
  const wide = isWide;
  if (isHub(e.from) && !ask && e.kind === "system" && !e.attachments?.length)
    // top-aligned on one shared line height: baseline alignment drifts once the text carries an inline chip
    return (
      <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 8, paddingVertical: 4, paddingLeft: wide() ? 50 : 0 }}>
        <Text style={{ fontSize: 12, lineHeight: 19, paddingTop: 1, color: colors.faint, fontVariant: ["tabular-nums"] }}>{timeOf(e.ts)}</Text>
        <View selectable style={{ flex: 1, minWidth: 0 }}><Rich text={e.text} quiet /></View>
      </View>
    );
  return (
    <View testID={`msg-${e.id}`} style={{ flexDirection: "row", gap: 14, paddingVertical: props.bare ? 0 : 10, paddingHorizontal: props.bare ? 0 : 10, marginHorizontal: props.bare ? 0 : -10, backgroundColor: props.unread?.() ? alpha(colors.info, 0.035) : "transparent", borderRadius: radius.card, transitionProperty: "backgroundColor", transitionDuration: 240 }} onMouseEnter={() => over.set(true)} onMouseLeave={() => over.set(false)}>
      <If when={wide() && !props.bare}><View style={{ position: "relative", alignSelf: "flex-start" }}><Avatar testID={`avatar-column-${e.id}`} from={e.from} /></View></If>
      <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
        <If when={!props.bare}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 22 }}>
          <If when={!wide()}><View style={{ position: "relative" }}><Avatar testID={`avatar-inline-${e.id}`} from={e.from} small /></View></If>
          <Text style={{ fontSize: 14, fontWeight: "600", color: colors.text }}>{displayName(e.from)}</Text>
          <Text style={{ fontSize: 12, color: colors.faint, fontVariant: ["tabular-nums"] }}>{timeOf(e.ts)}</Text>
          <If when={props.unread?.()}>
            <View testID={`unread-dot-${e.id}`} accessibilityLabel={L("Unread", "未读")} style={{ width: 7, height: 7, borderRadius: 3.5, backgroundColor: colors.info }} />
          </If>
          {tag && !ask ? <Badge label={tag} /> : null}
          <View style={{ flex: 1 }} />
          {/* with a pointer the actions sit in the header and show on hover; a phone keeps them under the message */}
          <If when={!touch && e.text.trim()}>
            <MsgActions id={e.id} text={e.text} show={() => touch || over()} unread={props.unread} onToggleRead={props.onToggleRead} onReply={e.ref && !(ask && !done()) ? () => props.onReply(e.ref!, replyable ? firstLine(e.text) : undefined) : undefined} align="flex-end" />
          </If>
        </View>
        </If>
        {ask ? (
          <View
            style={{
              marginTop: props.bare ? 0 : 6,
              ...(props.bare ? { borderWidth: 0.5, borderColor: alpha(colors.text, 0.12) } : {}),
              borderRadius: radius.card,
              backgroundColor: seeThrough(colors.surface),
              opacity: 1,
              overflow: "hidden",
              transitionProperty: "opacity",
              transitionDuration: 160,
            }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 16, paddingTop: 12 }}>
              <Badge label={tag ?? L("Needs you", "需要你")} variant={closed() ? "neutral" : "warn"} />
              <Text style={{ fontFamily: MONO, fontSize: 13, color: colors.muted }}>{e.ref}</Text>
              <View style={{ flex: 1 }} />
              <If when={props.bare && !done()}><Text style={{ fontSize: 12.5, color: colors.faint, fontVariant: ["tabular-nums"] }}>{ago(e.ts)}</Text></If>
              <If when={replaced()}><Text testID={`replaced-${e.id}`} style={{ fontSize: 13, color: colors.muted }}>{L("Replaced by a newer card", "已有更新的一张")}</Text></If>
              <If when={done() && !replaced()}>
                <View testID={`replied-${e.ref}`} style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                  <Icon name="check" size={14} tint={colors.up} />
                  <Text style={{ fontSize: 13, color: colors.up }}>{L("Replied", "已回复")}</Text>
                </View>
              </If>
            </View>
            {(e.kind === "proposals" || e.kind === "menu") && menuItems(e).length ? (
              <ProposalList event={e} selection={selection} done={closed()} onAnswer={props.onAnswer} onReply={props.onReply} />
            ) : (
            <>
            <View style={{ paddingHorizontal: 16, paddingTop: 10, paddingBottom: 14 }}>{body}</View>
            {/* one option per line: options are sentences, side by side they read as a jumble; a few words each share a row */}
            <View style={{ ...(choicesOf(e).every((c) => optionText(e, c).length <= 14) ? { flexDirection: "row", flexWrap: "wrap" } : {}), alignItems: "flex-start", gap: 8, paddingHorizontal: 16, paddingTop: 2, paddingBottom: 16 }}>
              <Each of={choicesOf(e).slice(0, 12)}>
                {(c, i) => (
                  <Button
                    testID={`opt-${e.ref}-${c()}`}
                    label={optionText(e, c())}
                    variant="secondary"
                    note={rec === c() ? L("Recommended", "推荐") : undefined}
                    disabled={closed()}
                    checked={done() && picked()?.toUpperCase() === c().toUpperCase()}
                    onPress={() => props.onAnswer(e.ref!, c())}
                  />
                )}
              </Each>
              {/* answered: the card is a record, not a second chance to send; a free-text answer shows as it was sent */}
              <If when={done() && picked() && !choicesOf(e).some((c) => c.toUpperCase() === picked()!.toUpperCase())}>
                <Text testID={`answer-${e.ref}`} style={{ fontSize: size.small, color: colors.muted }}>{L(`Your reply: ${answerText(`${e.ref} ${picked()}`)}`, `你的回复：${answerText(`${e.ref} ${picked()}`)}`)}</Text>
              </If>
              <If when={!closed()}>
                <Button testID={`other-${e.ref}`} label={L("Other instructions…", "其他指示…")} variant="outline" onPress={() => props.onReply(e.ref!)} />
              </If>
              <If when={e.ref!.startsWith("D-") && !closed()}>
                <Button testID={`ignore-${e.ref}`} label={L("Ignore", "忽略")} variant="outline" onPress={() => props.onAnswer(e.ref!, IGNORE)} />
              </If>
            </View>
            </>
            )}
          </View>
        ) : (
          body
        )}
        <If when={props.taskRef && replyable ? taskOf(props.hub, e.ref!) : null}>
          {(t) => <TaskRefLine id={e.ref!} title={t().title} state={t().state} />}
        </If>
        <If when={touch && !props.bare && e.text.trim()}>
          <MsgActions id={e.id} text={e.text} show={() => touch || over()} unread={props.unread} onToggleRead={props.onToggleRead} onReply={e.ref && !(ask && !done()) ? () => props.onReply(e.ref!, replyable ? firstLine(e.text) : undefined) : undefined} />
        </If>
      </View>
    </View>
  );
}

/** A task the dashboard carries, by id. */
function taskOf(hub: Hub, id: string): { title: string; state?: string } | null {
  const s = hub.status();
  return [...(s?.active ?? []), ...(s?.recent ?? [])].find((t) => t.id === id) ?? null;
}

/** "chat icon  Task title · Needs your decision": which task a main-chat message is about, inline and light, not a card. */
function TaskRefLine(props: { id: string; title: string; state?: string }) {
  const st = () => STATE_OF()[props.state ?? ""];
  return (
    <View role="link" testID={`task-ref-${props.id}`} accessibilityLabel={L(`Open task ${props.id}: ${props.title}`, `打开任务 ${props.id}：${props.title}`)} onPress={() => taskLink(props.id)}
      hoverStyle={{ opacity: 0.75 }} style={{ flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start", maxWidth: "100%", marginTop: 6, cursor: "pointer" }}>
      <Icon name="chat" size={13} tint={colors.faint} />
      <Text style={{ flexShrink: 1, minWidth: 0, fontSize: 12.5, color: colors.muted, cursor: "pointer" }}>{props.title}</Text>
      <If when={st()}>
        <Text style={{ flexShrink: 0, fontSize: 12.5, color: props.state === "blocked" ? colors.warn : props.state === "failed" ? colors.danger : colors.faint, cursor: "pointer" }}>{`· ${st()![0]}`}</Text>
      </If>
    </View>
  );
}

/** A progress step's icon and color. */
const STEP_OF = (): Record<string, [IconName, string]> => ({
  chat: ["chat", colors.muted], start: ["play", colors.info], done: ["check", colors.up], fail: ["close", colors.danger],
  decision: ["pause", colors.warn], retry: ["replace", colors.muted], followup: ["plus", colors.muted],
  delegated: ["layers", colors.info], judge: ["sliders", colors.muted], edit: ["document", colors.muted],
});
