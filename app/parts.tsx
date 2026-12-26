// The app's own building blocks, shared by App.tsx and the pages in app/pages/: rows, sections, dialogs and fields over
// the gallery's UI layer (./ui), and what a page of the workbench is made of (Page, Head, Block, TaskLine).
import { safeArea, Scroll, Text, token, View } from "nsh";
import type { InputStyle, JSX, ViewStyle } from "nsh";
import { Input, Menu } from "nsh/base";
import { L } from "./i18n";
import { autonomyLabel, cliKey, cliLabel, cliName, patches, type SettingsView, type TaskInfo } from "./hub";
import {
  Badge, Button, colors, controlFont, corner, dense, edge, fieldBox, fieldFocus, focusRing, font, Group, H, hovered, Icon, type IndicatorStatus,
  menuBox, menuEnter, MenuPanel, MenuRow, pageContent, Panel, Row, showAlert, size, soft, statusColor, T, TaskMark, touch,
} from "./ui";
export { dialogLayer, layers, Meter, showAlert } from "./ui";

export const MONO = "monospace";

/**
 * Masks for a scroll's edge where no hairline parts it from what is beside it: its content fades out over that edge
 * rather than being cut off at it. A view takes one mask; a scroll that fades at both ends takes the top one on a view
 * around it.
 */
/** One fade length everywhere, kept short so a screen has few blurred bands. */
export const EDGE_FADE = 12;
export const fadeTop = () => `linear-gradient(transparent, black ${EDGE_FADE}px)`;
export const fadeBottom = () => `linear-gradient(to top, transparent, black ${EDGE_FADE}px)`;

/** Links use a quiet, underlined accent shared by the app's themes. */
export const linkColor = () => token("link");

/** A task's state as a status dot: running blue, waiting yellow, done green, failed red, the rest grey. */
export const TONE: Record<string, IndicatorStatus> = { active: "running", blocked: "waiting", failed: "error", done: "done", cancelled: "idle", inbox: "queued", waiting: "waiting", nohost: "waiting", parked: "waiting", proposed: "waiting" };

/** A task's state: its label, color (its dot's, `TONE`) and mark. */
export const STATE_OF = (): Record<string, [string, string, string]> => ({
  active: [L("In progress", "进行中"), statusColor("running"), "●"], inbox: [L("Queued", "排队中"), statusColor("queued"), "○"], waiting: [L("Waiting on subtasks", "等子任务"), statusColor("waiting"), "○"], nohost: [L("Waiting for a machine", "等机器"), statusColor("waiting"), "○"], parked: [L("Waiting on external result", "等外部结果"), statusColor("waiting"), "○"],
  blocked: [L("Needs your decision", "等你决定"), statusColor("waiting"), "!"], proposed: [L("Waiting for your approval", "等你批准"), statusColor("waiting"), "○"], failed: [L("Failed", "失败"), statusColor("error"), "✕"], done: [L("Done", "完成"), statusColor("done"), "✓"], cancelled: [L("Cancelled", "已取消"), statusColor("idle"), "✕"],
});

/** "11-02 16:34", or "16:34" today. */
export function clock(iso: string): string {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  const today = new Date().toDateString() === d.toDateString();
  return `${today ? "" : `${p(d.getMonth() + 1)}-${p(d.getDate())} `}${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** "3 分钟" since an ISO time (to now, or to `end`). */
export function since(iso?: string, end?: string): string {
  if (!iso) return "";
  const m = Math.max(0, Math.round(((end ? Date.parse(end) : Date.now()) - Date.parse(iso)) / 60000));
  return m < 1 ? L("just now", "刚刚") : m < 60 ? L(`${m} min`, `${m} 分钟`) : m < 1440 ? L(`${Math.floor(m / 60)} h`, `${Math.floor(m / 60)} 小时`) : L(`${Math.floor(m / 1440)} d`, `${Math.floor(m / 1440)} 天`);
}

export const ago = (iso?: string) => { const s = since(iso); return s === L("just now", "刚刚") || !s ? s : L(`${s} ago`, `${s}前`); };

export const AUTONOMY_DETAIL = (): Record<string, string> => ({
  onboarding: L("Asks you about most things and learns from your answers", "大多数事先问你，从你的回答里学习"),
  assisted: L("Starts work on its own; a judge answers the small questions", "自己开始干活，小问题由评判代答，其余问你"),
  autonomous: L("The same, and follow-up work never waits, even where you set it to", "和协助一样；即使设了后续任务要先问，也不等你"),
});
export const cliDetail = (c: string[]) => {
  return c.length === 1
    ? L(`Only ${cliName(c[0]!)}`, `只用 ${cliName(c[0]!)}`)
    : L(`${cliName(c[0]!)} first, then ${c.slice(1).map(cliName).join(" → ")} on failure or when out of quota`, `先用 ${cliName(c[0]!)}，失败或额度用尽时换 ${c.slice(1).map(cliName).join(" → ")}`);
};

export type DropdownOption = { id: string; label: string; detail?: string; testID?: string };

/** A labelled value that opens a menu of its choices (each with a line saying what it means). */
export function Dropdown(props: { hideLabel?: boolean; label: string; value: string; options: DropdownOption[]; selected: string; onPick: (id: string) => void; testID?: string }) {
  return (
    <Menu
      align="end"
      offset={6}
      margin={8}
      popupStyle={menuBox()} popupStartingStyle={menuEnter()}
      trigger={
        <View
          role="button"
          testID={props.testID}
          accessibilityLabel={`${props.label}${L(": ", "：")}${props.value}`}
          hoverStyle={{ opacity: 0.86 }} activeStyle={{ opacity: 0.78 }} focusStyle={focusRing()}
          // in a row that names it, a phone shows the bare value; everywhere else it is a small raised field
          style={{ flexDirection: "row", alignItems: "center", gap: 8, maxWidth: "100%", cursor: "default",
            ...(props.hideLabel && !dense() ? { minHeight: 44, marginVertical: -9 } : { height: dense() ? 32 : 44, paddingLeft: 12, paddingRight: 10, borderRadius: dense() ? corner.field : 22, borderCurve: "continuous", ...soft() }) }}
        >
          <If when={!props.hideLabel}><T t="subh" c={colors.muted}>{props.label}</T></If>
          <T t={props.hideLabel && !dense() ? "subh" : "row"} w={props.hideLabel && !dense() ? undefined : 500} c={props.hideLabel && !dense() ? colors.muted : colors.text} lines={1} style={{ flexShrink: 1, minWidth: 0 }}>{props.value}</T>
          <Icon name="updown" size={dense() ? 13 : 15} weight={2.4} tint={colors.muted} />
        </View>
      }
    >
      <MenuPanel style={{ minWidth: 260, maxWidth: 340 }}>
      <Each of={props.options}>
        {(o) => (
          <MenuRow testID={o().testID} label={o().label} detail={o().detail} checked={o().id === props.selected}
            onSelect={() => o().id !== props.selected && props.onPick(o().id)} />
        )}
      </Each>
      </MenuPanel>
    </Menu>
  );
}

const FOLLOW = "default";
/** The runners of one area of work, in the order they are tried. Without its own it follows all other work's. */
export function RunnerPick(props: { hideLabel?: boolean; view: SettingsView; area: string; own: string[] | null; save: (patch: Record<string, unknown>) => unknown; testID?: string }) {
  const general = () => props.view.effective.clis ?? ["claude", "codex"];
  const top = () => props.area === "general"; // the default itself has nothing to follow
  const id = () => props.testID ?? `runners-${props.area}`;
  return (
    <Dropdown hideLabel={props.hideLabel} testID={id()} label={L("Runners", "运行器")} value={props.own ? cliLabel(props.own) : top() ? cliLabel(general()) : L(`Default (${cliLabel(general())})`, `默认（${cliLabel(general())}）`)}
      options={[...(top() ? [] : [{ id: FOLLOW, label: L("Same as other work", "跟随默认"), detail: cliDetail(general()), testID: `${id()}-default` }]),
        ...props.view.options.clis.map((c) => ({ id: cliKey(c), label: cliLabel(c), detail: cliDetail(c), testID: `${id()}-${cliKey(c)}` }))]}
      selected={props.own ? cliKey(props.own) : top() ? cliKey(general()) : FOLLOW}
      onPick={(k) => props.save(patches.clis(props.area, props.view.options.clis.find((c) => cliKey(c) === k) ?? null))} />
  );
}
/** How far Noob goes by itself in one area of work. */
export function AutonomyPick(props: { hideLabel?: boolean; view: SettingsView; area: string; own: string | null; save: (patch: Record<string, unknown>) => unknown; testID?: string }) {
  const level = () => props.view.effective.autonomy;
  const id = () => props.testID ?? `level-${props.area}`;
  return (
    <Dropdown hideLabel={props.hideLabel} testID={id()} label={L("Autonomy", "自主程度")} value={props.own ? autonomyLabel(props.own) : L(`Default (${autonomyLabel(level())})`, `默认（${autonomyLabel(level())}）`)}
      options={[{ id: FOLLOW, label: L("Same as other work", "跟随默认"), detail: AUTONOMY_DETAIL()[level()], testID: `${id()}-default` },
        ...props.view.options.autonomy.map((l) => ({ id: l, label: autonomyLabel(l), detail: AUTONOMY_DETAIL()[l], testID: `${id()}-${l}` }))]}
      selected={props.own ?? FOLLOW}
      onPick={(l) => props.save(patches.autonomy(props.area, l === FOLLOW ? null : l))} />
  );
}

/** A group of rows on its card, with the page's gutter. */
export function Section(props: { title?: string; hint?: string; testID?: string; children: JSX.Element }) {
  return <Group testID={props.testID} title={props.title} foot={props.hint} style={{ paddingHorizontal: 16 }}>{props.children}</Group>;
}

export function SetRow(props: {
  label: string;
  /** A tag right after the label (the primary machine). */
  badge?: JSX.Element;
  detail?: string;
  value?: string;
  /** Unused: a row draws its own line, which its card cuts off at the top. */
  first?: boolean;
  chevron?: boolean;
  tone?: "danger" | "accent";
  leading?: JSX.Element;
  trailing?: JSX.Element;
  /** Under the label and detail (a progress line). */
  below?: JSX.Element;
  inset?: number;
  disabled?: boolean;
  onPress?: () => void;
  testID?: string;
}) {
  return (
    <Row testID={props.testID} label={[props.label, props.value].filter(Boolean).join("，")} lead={props.leading} trail={props.value} end={props.trailing} go={props.chevron} below={props.below} disabled={props.disabled} onPress={props.onPress}
      title={props.badge ? <H gap={8}><T t="row" lines={1} style={{ flexShrink: 1 }}>{props.label}</T>{props.badge}</H> : props.label} sub={props.detail} subLines={4} />
  );
}

/** An editor over a page (a key, a server, a command): its fields, then a destructive action (`danger`) at the start and Cancel and the main action at the end. */
export function FormDialog(props: { testID: string; open: boolean; title: string; subtitle?: string; /** The subtitle is an identifier (a key's name). */ mono?: boolean; width?: number; onClose: () => void; footer: JSX.Element; /** Unused: every panel scrolls when it outgrows the window. */ scroll?: boolean; children: JSX.Element }) {
  return (
    <Panel testID={props.testID} open={props.open} title={props.title} sub={props.subtitle} width={props.width ?? 480} fields onClose={props.onClose}
      foot={<View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>{props.footer}</View>}>{props.children}</Panel>
  );
}

/** A form field's label: quieter than the dialog's title, so the fields read as one group under it. */
export function FieldLabel(props: { label: string }) {
  return <T t="foot" w={500} c={colors.muted}>{props.label}</T>;
}

/** A field's hint under it. */
export function FieldHint(props: { text: string }) {
  return <T t="foot" c={colors.muted}>{props.text}</T>;
}

/** The look every text field of a form shares (`Field`, `TextArea`). */
export const fieldLook = (): InputStyle => ({ ...fieldBox(), paddingHorizontal: touch ? 18 : 12, color: colors.text, transitionProperty: "outline-color", transitionDuration: 120 });
export const fieldHover = (): ViewStyle => ({});

export function Field(props: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  onSubmit?: () => void;
  placeholder?: string;
  masked?: boolean;
  testID?: string;
  hint?: string;
  autoFocus?: boolean;
  keyboardType?: "email-address" | "number-pad" | "url";
  autoComplete?: "email" | "one-time-code" | "url";
  maxLength?: number;
  big?: boolean;
}) {
  return (
    <View style={{ gap: 6 }}>
      <FieldLabel label={props.label} />
      <Input
        testID={props.testID}
        value={props.value}
        masked={props.masked}
        autoFocus={props.autoFocus}
        keyboardType={props.keyboardType}
        autoComplete={props.autoComplete ?? "off"}
        maxLength={props.maxLength}
        autoCapitalize="none"
        autoCorrect={false}
        placeholder={props.placeholder}
        class="placeholder:text-faint"
        submitBehavior="submit"
        onSubmit={() => props.onSubmit?.()}
        onChange={({ value }) => props.onChange(value)}
        hoverStyle={fieldHover()}
        focusStyle={fieldFocus()}
        style={{
          ...fieldLook(),
          height: props.big ? 56 : size.field,
          fontSize: controlFont,
          ...(props.big ? { fontSize: 26, letterSpacing: 10, textAlign: "center", fontVariant: ["tabular-nums"] } : {}),
        }}
      />
      <If when={props.hint}>
        <FieldHint text={props.hint!} />
      </If>
    </View>
  );
}

/** Marks the fleet's primary wherever machines are listed. */
export function PrimaryBadge(props: { host: string }) {
  return (
    <View testID={`primary-${props.host}`} accessibilityLabel={L(`${props.host} is the primary`, `${props.host} 是主控机`)}>
      <Badge label={L("Primary", "主控机")} variant="info" size="sm" />
    </View>
  );
}

// ---------------------------------------------------------------- a page of the workbench

/** A page: one scrolling reading column, the same width and gutters on every page. */
export function Page(props: { testID: string; wide: boolean; /** The height something floating covers at the bottom (the composer). */ foot?: () => number; children: JSX.Element }) {
  return (
    <Scroll testID={props.testID} style={{ flex: 1 }} contentStyle={pageContent} keyboardShouldPersistTaps="handled">
      <View style={{ width: "100%", maxWidth: size.column + 64, alignSelf: "center", gap: props.wide ? 28 : 24, paddingHorizontal: props.wide ? 32 : 16, paddingTop: props.wide ? 28 : 16, paddingBottom: props.foot ? props.foot() + 24 : Math.max(40, safeArea().bottom + 24) }}>
        {props.children}
      </View>
    </Scroll>
  );
}

/** What the page is about: its name, one line under it, and its actions at the end. Without a `title` where the bar above already says all of it. */
export function Head(props: { title?: string; detail?: string; badge?: JSX.Element; aside?: JSX.Element; testID?: string }) {
  return (
    <View testID={props.testID} style={{ flexDirection: "row", flexWrap: "wrap", alignItems: props.title ? "flex-start" : "center", columnGap: 16, rowGap: 12 }}>
      <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: props.title ? 200 : 160, minWidth: 0, gap: 4 }}>
        <If when={props.title}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Text role="header" style={{ flexShrink: 1, minWidth: 0, fontSize: 21, lineHeight: 28, fontWeight: "600", color: colors.text, letterSpacing: -0.2, userSelect: "text" }}>{props.title}</Text>
            {props.badge}
          </View>
        </If>
        <If when={props.detail}>
          <Text style={{ fontSize: 14.5, lineHeight: 21, color: colors.muted, userSelect: "text" }}>{props.detail}</Text>
        </If>
      </View>
      <If when={props.aside}><View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>{props.aside}</View></If>
    </View>
  );
}

/** A titled part of a page, with what it is for under the title. `aside` sits at the title's end: a filter, a quiet action. */
export function Block(props: { title: string; count?: number; hint?: string; aside?: JSX.Element; testID?: string; children: JSX.Element }) {
  return (
    <View testID={props.testID} style={{ gap: 10 }}>
      <View>
        <View style={{ minHeight: 28, flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Text role="header" style={{ flexShrink: 1, minWidth: 0, fontSize: 15, lineHeight: 21, fontWeight: "600", color: colors.text }}>{props.title}</Text>
          <If when={props.count}><Text style={{ fontSize: 13.5, color: colors.faint, fontVariant: ["tabular-nums"] }}>{String(props.count)}</Text></If>
          <View style={{ flex: 1 }} />
          {/* a quiet button's words end where the lines below end */}
          <View style={{ marginRight: -10 }}>{props.aside}</View>
        </View>
        <If when={props.hint}><Text style={{ fontSize: 13, lineHeight: 18, color: colors.muted }}>{props.hint}</Text></If>
      </View>
      {props.children}
    </View>
  );
}

/** A block with nothing in it: one quiet line saying so, or what would appear here. */
export function Empty(props: { text: string; testID?: string }) {
  return <Text testID={props.testID} style={{ fontSize: 14, lineHeight: 21, color: colors.faint }}>{props.text}</Text>;
}

/** What went wrong, next to what it is about, with a way to try again. Nothing while `text` is empty. */
export function Problem(props: { text: string; again?: () => unknown; busy?: boolean; testID?: string }) {
  return (
    <If when={props.text}>
      <View testID={props.testID} role="alert" style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
        <Text style={{ flexShrink: 1, fontSize: 14, lineHeight: 20, color: colors.danger, userSelect: "text" }}>{props.text}</Text>
        <If when={props.again}><Button size="sm" label={L("Try again", "重试")} loading={props.busy} onPress={() => void props.again!()} /></If>
      </View>
    </If>
  );
}

/** Asked before a cancel throws away what was typed. */
export const giveUp = async () => (await showAlert({
  title: L("Discard what you typed?", "放弃你写的内容？"), description: L("Nothing of it is saved.", "这些内容都还没有保存。"),
  actions: [{ id: "keep", label: L("Keep editing", "继续编辑"), role: "cancel" }, { id: "discard", label: L("Discard", "放弃"), role: "destructive" }],
})).action === "discard";

/** One line of a list that opens something: a mark, a title, a quiet second line, and what stands at its end. */
export function Line(props: { title: string; detail?: string; mark?: JSX.Element; end?: string; aside?: JSX.Element; dim?: boolean; onPress?: () => void; testID?: string; label?: string }) {
  return (
    <View
      role={props.onPress ? "button" : undefined}
      testID={props.testID}
      accessibilityLabel={props.onPress ? props.label ?? props.title : undefined}
      onPress={props.onPress}
      hoverStyle={props.onPress ? hovered() : undefined}
      style={{ minHeight: touch ? 48 : 40, flexDirection: "row", alignItems: "flex-start", gap: 12, paddingHorizontal: 10, paddingVertical: props.detail || !touch ? 9 : 13, marginHorizontal: -10, borderRadius: 10, borderCurve: "continuous" }}
    >
      <If when={props.mark}><View style={{ height: 21, justifyContent: "center" }}>{props.mark}</View></If>
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <View style={{ flexDirection: "row", alignItems: "baseline", gap: 10 }}>
          <Text style={{ flex: 1, minWidth: 0, fontSize: 15, lineHeight: 21, fontWeight: "500", color: props.dim ? colors.muted : colors.text, numberOfLines: 1 }}>{props.title}</Text>
          <If when={props.end}><Text style={{ flexShrink: 0, fontSize: 12.5, color: colors.faint, fontVariant: ["tabular-nums"] }}>{props.end}</Text></If>
        </View>
        <If when={props.detail}><Text style={{ fontSize: 13, lineHeight: 18, color: colors.muted, numberOfLines: 2 }}>{props.detail}</Text></If>
      </View>
      <If when={props.aside}><View style={{ alignSelf: "center" }}>{props.aside}</View></If>
    </View>
  );
}

/** A task in a list: its state, title, when it last changed, and its latest result in one line. */
export function TaskLine(props: { task: TaskInfo; onPress: (id: string) => void }) {
  const t = () => props.task;
  return (
    <View
      role="button"
      testID="task-row"
      accessibilityLabel={`${t().id} ${t().title}`}
      onPress={() => props.onPress(t().id)}
      hoverStyle={hovered()}
      style={{ flexDirection: "row", alignItems: "flex-start", gap: 12, paddingHorizontal: 10, paddingVertical: 10, marginHorizontal: -10, borderRadius: 10 }}
    >
      {/* the dot sits on the title's line, the way a list marker does */}
      <View style={{ height: 21, justifyContent: "center" }}><TaskMark state={t().state} /></View>
      <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
        <View style={{ flexDirection: "row", alignItems: "baseline", gap: 10 }}>
          <Text style={{ flex: 1, minWidth: 0, fontSize: 15, lineHeight: 21, fontWeight: "500", color: colors.text, numberOfLines: 1 }}>{t().title}</Text>
          <Text style={{ flexShrink: 0, fontSize: 12.5, color: colors.faint, fontVariant: ["tabular-nums"] }}>{clock(t().updated ?? "")}</Text>
        </View>
        <View style={{ flexDirection: "row", alignItems: "baseline", gap: 6 }}>
          <Text style={{ flexShrink: 0, fontSize: 13, lineHeight: 18, color: STATE_OF()[t().state ?? ""]?.[1] ?? colors.muted }}>{STATE_OF()[t().state ?? ""]?.[0] ?? ""}</Text>
          <Text style={{ flexShrink: 0, fontFamily: MONO, fontSize: 12, color: colors.faint }}>{t().id}</Text>
          <If when={t().summary}><Text style={{ flex: 1, minWidth: 0, fontSize: 13, lineHeight: 18, color: colors.muted, numberOfLines: 1 }}>{t().summary}</Text></If>
        </View>
      </View>
    </View>
  );
}

/** A field for text of several lines (a prompt, notes, a file). `mono` for anything read by a program. */
export function TextArea(props: { label?: string; /** What a screen reader calls it where no label is shown. */ name?: string; value: string; onChange: (v: string) => void; placeholder?: string; mono?: boolean; minHeight?: number; hint?: string; disabled?: boolean; testID?: string }) {
  return (
    <View style={{ gap: 6 }}>
      <If when={props.label}><FieldLabel label={props.label!} /></If>
      <Input
        multiline
        testID={props.testID}
        accessibilityLabel={props.label ?? props.name}
        value={props.value}
        disabled={props.disabled}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="off"
        placeholder={props.placeholder}
        class="placeholder:text-faint"
        onChange={({ value }) => props.onChange(value)}
        hoverStyle={fieldHover()}
        focusStyle={fieldFocus()}
        style={{ ...fieldLook(), minHeight: props.minHeight ?? 120, paddingVertical: 10, fontSize: props.mono ? 13 : controlFont, lineHeight: props.mono ? 20 : 22, ...(props.mono ? { fontFamily: MONO } : {}) }}
      />
      <If when={props.hint}><FieldHint text={props.hint!} /></If>
    </View>
  );
}

/** The hub's data calls, as `createHub` offers them: never throws, `status` 0 when it cannot be reached. */
export type Api = (method: string, path: string, body?: unknown) => Promise<{ ok: boolean; status: number; data: Record<string, any> }>;
/** What to tell the owner when a call failed. */
export const failure = (r: { status: number; data?: Record<string, any> }): string =>
  r.status === 0 ? L("Can’t reach the server", "连不上服务器") : r.status === 404 ? L("The server doesn’t have this yet: update Noob on the primary and the Worker", "服务器还没有这个功能：请先更新主控机和 Worker")
    : String(r.data?.error || L(`The server answered ${r.status}`, `服务器返回 ${r.status}`));
