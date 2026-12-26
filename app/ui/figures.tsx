// What a page shows besides words: a figure, a meter, tries that passed or failed, a diff, a command, what somebody said.
import type { JSX, TextStyle } from "nsh";
import { View } from "nsh";
import { Icon as SetIcon } from "nsh-icon";
import { T } from "./list";
import { alpha, colors, isDark, key, mono, raise, tints, well } from "./theme";
import { dense } from "./tokens";

/** The logo in its two colours: the cap in ink, the propeller in red. */
const PROPELLER = `data:image/svg+xml,${encodeURIComponent("<svg xmlns='http://www.w3.org/2000/svg' width='24' height='24' viewBox='-0.5 0 19 18' fill='currentColor'><path d='M6 4H1.5a1.5 1.5 0 0 1 0-3H2A10 10 0 0 1 7 3H12.5a1.5 1.5 0 0 1 0 3H12A10 10 0 0 1 8 4.75V9H6z'/></svg>")}`;
const CROWN = `data:image/svg+xml,${encodeURIComponent("<svg xmlns='http://www.w3.org/2000/svg' width='24' height='24' viewBox='-0.5 0 19 18' fill='currentColor'><path d='M0 16V15A7 7 0 0 1 14 15H17A1 1 0 0 1 17 17H1A1 1 0 0 1 0 16z'/></svg>")}`;
// the icon draws in the text colour, which any element takes
const drawn = (color: string): TextStyle => ({ position: "absolute", pointerEvents: "none", color });
export function Cap(props: { size?: number }) {
  const s = () => props.size ?? 24;
  return (
    <View accessibilityLabel="Noob" style={{ width: s(), height: s() }}>
      <SetIcon icon={CROWN} size={s()} style={drawn(isDark() ? "#f4f4f5" : "#1d1d1f")} />
      <SetIcon icon={PROPELLER} size={s()} style={drawn(colors.propeller)} />
    </View>
  );
}

export const Dot = (props: { c: string; size?: number }) => <View style={{ width: props.size ?? 8, height: props.size ?? 8, borderRadius: 8, flexShrink: 0, backgroundColor: props.c }} />;

/** A large figure under what it counts. */
export function Big(props: { n: string; unit?: string; label: string; c?: string; testID?: string }) {
  return (
    <View testID={props.testID} accessibilityLabel={`${props.label} ${props.n}${props.unit ? ` ${props.unit}` : ""}`} style={{ gap: 2, minWidth: 0 }}>
      <T t="subh" c={colors.muted} lines={1}>{props.label}</T>
      <View style={{ flexDirection: "row", alignItems: "baseline", gap: 5 }}>
        <T w={700} num c={props.c} style={{ fontSize: dense() ? 34 : 38, lineHeight: 44, letterSpacing: -1 }}>{props.n}</T>
        <If when={props.unit}><T w={500} c={colors.muted} style={{ fontSize: 17, lineHeight: 24 }}>{props.unit!}</T></If>
      </View>
    </View>
  );
}

/** Tries, one mark each: passed standing tall, failed short and amber. At most 100; more are drawn to scale. */
export function Tries(props: { ok: number; of: number; label: string; quiet?: boolean; grid?: boolean; testID?: string }) {
  const n = () => Math.min(100, Math.max(1, Math.round(props.of)));
  // which of them failed is not known: they are spread evenly, and the name of the drawing says only how many
  const failed = () => { const bad = props.ok >= props.of ? 0 : Math.max(1, Math.round((1 - props.ok / props.of) * n())); return new Set(Array.from({ length: bad }, (_, k) => Math.floor(((k + 0.5) * n()) / bad))); };
  // in rows of ten each row is moved on by three, or the misses of a round number stand in one column
  const missed = (k: number) => failed().has(n() % 10 ? k : k - k % 10 + (k % 10 + Math.floor(k / 10) * 3) % 10);
  if (props.grid) return (
    <View testID={props.testID} accessibilityLabel={`${props.label} ${props.ok} / ${props.of}`} style={{ flex: 1, flexDirection: "row", flexWrap: "wrap" }}>
      {Array.from({ length: n() }, (_, k) => <View style={{ width: "10%", height: 16, alignItems: "center", justifyContent: "center" }}>
        <View style={{ width: 10, height: 10, borderRadius: 5, ...(missed(k) ? { ...well(), backgroundColor: isDark() ? "#ffb340" : "#e0a04a" } : key()) }} />
      </View>)}
    </View>
  );
  return (
    <View testID={props.testID} accessibilityLabel={`${props.label} ${props.ok} / ${props.of}`} style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "flex-end", gap: n() > 60 ? 1 : dense() ? 3 : 2, height: dense() ? 44 : 34 }}>
      {Array.from({ length: n() }, (_, k) => (failed().has(k)
        ? <View style={{ flex: 1, height: "32%", borderRadius: 3, backgroundColor: isDark() ? "#ffb340" : "#d98a1f" }} />
        : <View style={{ flex: 1, height: "100%", borderRadius: 3, backgroundColor: props.quiet ? alpha(colors.text, isDark() ? 0.26 : 0.24) : colors.text }} />))}
    </View>
  );
}

/** How full something is, 0..100. Amber when nearly used up. */
export function Meter(props: { pct: number; tone?: "warn" | "danger" | "up"; label?: string }) {
  const { boxShadow: _, ...ink } = key();
  return (
    <View role="progressbar" accessibilityLabel={props.label} style={{ height: 6, borderRadius: 3, overflow: "hidden", ...well() }}>
      <View style={{ width: `${Math.max(0, Math.min(100, props.pct))}%`, height: 6, borderRadius: 3, ...(props.tone === "warn" || props.tone === "danger" ? { backgroundColor: isDark() ? "#ffb340" : "#b86a00" } : ink) }} />
    </View>
  );
}

/** A unified diff; each line starts with "+", "-" or a space. */
export function Diff(props: { lines: string[]; testID?: string }) {
  return (
    <View testID={props.testID} style={{ borderRadius: dense() ? 10 : 16, borderCurve: "continuous", overflow: "hidden", backgroundColor: colors.codeFill }}>
      {props.lines.map((l) => {
        const c = l[0] === "+" ? colors.up : l[0] === "-" ? colors.down : colors.muted;
        const line = { fontFamily: mono, fontSize: dense() ? 12.5 : 13, lineHeight: 20, color: c };
        return (
          <View style={{ flexDirection: "row", gap: 8, paddingHorizontal: 12, paddingVertical: 2, backgroundColor: l[0] === "+" ? tints.up : l[0] === "-" ? tints.down : "transparent" }}>
            <T style={{ ...line, width: 10 }}>{l[0] === "+" || l[0] === "-" ? l[0] : ""}</T>
            <T style={{ ...line, flex: 1, minWidth: 0 }} select>{l.slice(1).replace(/^ /, "") || " "}</T>
          </View>
        );
      })}
    </View>
  );
}

/** A command, or its output. */
export function Code(props: { children: string; lines?: number; testID?: string }) {
  return (
    <View style={{ borderRadius: dense() ? 10 : 16, borderCurve: "continuous", paddingHorizontal: 14, paddingVertical: 10, backgroundColor: colors.codeFill }}>
      <T testID={props.testID} mono select lines={props.lines} style={{ fontSize: dense() ? 12.5 : 13, lineHeight: 20 }}>{props.children}</T>
    </View>
  );
}

/** What was said: the owner's words on a card at the right, the answer as plain text with its time under it. */
export function Say(props: { me?: boolean; time?: string; testID?: string; children: JSX.Element }) {
  const words = () => (typeof props.children === "string" ? <T select>{props.children}</T> : props.children);
  return (
    <If when={props.me} else={<View testID={props.testID} style={{ gap: 4 }}>{words()}<If when={props.time}><T t="foot" c={colors.muted} num>{props.time!}</T></If></View>}>
      <View testID={props.testID} style={{ alignSelf: "flex-end", maxWidth: "82%", gap: 3 }}>
        <View style={{ borderRadius: dense() ? 16 : 22, borderCurve: "continuous", paddingHorizontal: dense() ? 14 : 16, paddingVertical: dense() ? 9 : 10, ...raise() }}>{words()}</View>
        <If when={props.time}><T t="foot" c={colors.muted} num align="right" style={{ paddingHorizontal: 6 }}>{props.time!}</T></If>
      </View>
    </If>
  );
}

/** What happened, oldest first: a time, a mark on the line that joins them, the words. The last one is where it stands. */
export function Story(props: { items: { time: string; text: string }[]; testID?: string }) {
  return (
    <View testID={props.testID}>
      {props.items.map((x, i) => {
        const last = i === props.items.length - 1;
        return (
          <View style={{ flexDirection: "row", gap: 12 }}>
            <T t="subh" c={colors.muted} num style={{ width: dense() ? 72 : 84, lineHeight: dense() ? 21 : 24 }}>{x.time}</T>
            <View style={{ width: 9 }}>
              <If when={!last}><View style={{ position: "absolute", left: 4, top: dense() ? 18 : 20, bottom: -6, width: 1, backgroundColor: colors.line }} /></If>
              <View style={{ marginTop: dense() ? 7 : 8, marginLeft: 1, width: 7, height: 7, borderRadius: 4, backgroundColor: last ? colors.text : "transparent", boxShadow: `inset 0 0 0 1.5px ${last ? colors.text : colors.faint}` }} />
            </View>
            <T select style={{ flex: 1, minWidth: 0, paddingBottom: last ? 0 : 14 }}>{x.text}</T>
          </View>
        );
      })}
    </View>
  );
}
