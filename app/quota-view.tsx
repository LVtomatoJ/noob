// Subscription quota bars with pace marks and reset countdowns.
// Uses app/hub.ts date helpers (never Intl / toLocale*) and app/ui theme tokens so it stays consistent on desktop, web, and iOS.
import { View } from "nsh";
import { clock } from "./hub";
import { L } from "./i18n";
import { ago } from "./parts";
import {
  type AccountQuota,
  type QuotaWindow,
  paceOf,
  paceTimeLeftPct,
  remainingPct,
  sortQuotaWindows,
} from "./quota";
import { colors, dense, Group, H, isDark, key, T, V, well } from "./ui";

/** Short period token: "5h", "7d", "30d". */
function periodShort(w: QuotaWindow): string {
  if (w.kind === "session") return w.windowMins && w.windowMins !== 300 ? `${Math.round(w.windowMins / 60)}h` : "5h";
  if (w.kind === "weekly") return "7d";
  if (w.kind === "monthly") return w.id === "monthly_spend" ? L("Extra", "额外") : "30d";
  return w.id;
}

/** Compact label for inline rows: "5h", "7d", "Gemini 5h", "Claude/GPT 5h". */
export function windowShortLabel(w: QuotaWindow): string {
  const p = periodShort(w);
  if (!w.label) return p;
  const g = w.label.replace(/\s*\/\s*/g, "/");
  return `${g} ${p}`;
}

/** Full label for the detail dialog: "5h", "Weekly", "Gemini · 5h". */
export function windowLabel(w: QuotaWindow): string {
  const p = w.kind === "session"
    ? periodShort(w)
    : w.kind === "weekly" ? L("Weekly", "周额度")
    : w.kind === "monthly" ? (w.id === "monthly_spend" ? L("Extra spend", "月度额外消费") : L("Monthly", "月额度"))
    : w.id;
  return w.label ? `${w.label} · ${p}` : p;
}

/** Concise remaining time until `resetsAt`: "2h 15m", "3d 6h", "<1m". */
export function resetCountdown(resetsAt: string | undefined, now = Date.now()): string {
  if (!resetsAt) return "";
  const diff = Date.parse(resetsAt) - now;
  if (!Number.isFinite(diff) || diff <= 0) return "";
  const mins = Math.ceil(diff / 60_000);
  if (mins < 1) return "<1m";
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  if (hours < 24) return remMins ? `${hours}h ${remMins}m` : `${hours}h`;
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours ? `${days}d ${remHours}h` : `${days}d`;
}

/** Remaining-quota progress bar with an optional pace tick showing remaining window time. */
export function QuotaMeter(props: { window: QuotaWindow; now: number; height?: number; testID?: string }) {
  const left = () => remainingPct(props.window, props.now);
  const pace = () => paceOf(props.window, props.now);
  const timeLeft = () => paceTimeLeftPct(props.window, props.now);
  const h = () => props.height ?? 6;
  const warn = () => left() <= 20 || (pace() === "ahead" && left() <= 35);
  const { boxShadow: _, ...ink } = key();
  const fill = () => warn() ? { backgroundColor: isDark() ? "#ffb340" : "#b86a00" } : ink;
  const tickLeft = () => {
    const t = timeLeft();
    if (t === null) return null;
    return Math.max(2, Math.min(98, t));
  };
  return (
    <View testID={props.testID} role="progressbar"
      accessibilityLabel={`${windowLabel(props.window)} ${Math.round(left())}%`}
      style={{ position: "relative", height: h(), borderRadius: h() / 2, overflow: "hidden", ...well() }}>
      <If when={left() > 0}>
        <View style={{ width: `${left()}%`, height: h(), borderRadius: h() / 2, ...fill() }} />
      </If>
      <If when={tickLeft()}>{(t) => {
        const inside = () => t() <= left();
        return (
          <View style={{
            position: "absolute", top: 0, bottom: 0, left: `${t()}%`,
            width: 2, marginLeft: -1,
            backgroundColor: inside() ? colors.onAccent : colors.text,
            opacity: inside() ? 0.9 : 0.5,
          }} />
        );
      }}</If>
    </View>
  );
}

/** Single-line compact quota rows rendered under an account row (Settings → AI accounts, Machine detail, Machines table). */
export function QuotaCompact(props: { quota?: AccountQuota; now: number; testID?: string }) {
  const windows = () => sortQuotaWindows(props.quota?.windows ?? []).filter((w) => w.id !== "monthly_spend");
  const hasGroup = () => windows().some((w) => !!w.label);
  const labelWidth = () => hasGroup() ? (dense() ? 92 : 96) : 26;
  const statText = (w: QuotaWindow) => {
    const left = Math.round(remainingPct(w, props.now));
    const cd = resetCountdown(w.resetsAt, props.now);
    return cd ? `${left}% · ${cd}` : `${left}%`;
  };
  return (
    <If when={windows().length}>
      <V testID={props.testID} gap={5} style={{ marginTop: 7 }}>
        <Each of={windows()} key={(w) => w.id}>{(w) => {
          const left = () => remainingPct(w(), props.now);
          const pace = () => paceOf(w(), props.now);
          const warn = () => left() <= 20 || (pace() === "ahead" && left() <= 35);
          return (
            <H gap={8} testID={props.testID ? `${props.testID}-${w().id}` : undefined} style={{ alignItems: "center" }}>
              <T t="cap" c={colors.muted} lines={1} style={{ width: labelWidth(), flexShrink: 0 }}>{windowShortLabel(w())}</T>
              <View style={{ flex: 1, minWidth: 48 }}>
                <QuotaMeter window={w()} now={props.now} height={5} />
              </View>
              <T t="cap" num c={warn() ? colors.warn : colors.muted} align="right" lines={1} style={{ width: 78, flexShrink: 0 }}>{statText(w())}</T>
            </H>
          );
        }}</Each>
      </V>
    </If>
  );
}

/** Clean subscription quota breakdown shown inside the Account detail/editor dialog. */
export function QuotaDetail(props: { quota?: AccountQuota; now: number; testID?: string }) {
  const windows = () => sortQuotaWindows(props.quota?.windows ?? []);
  const resetText = (w: QuotaWindow) => {
    if (!w.resetsAt) return "";
    const cd = resetCountdown(w.resetsAt, props.now);
    if (!cd) return L("Reset", "已重置");
    const at = clock(w.resetsAt, new Date(props.now));
    return at ? `${cd} · ${at}` : cd;
  };
  const trailing = () => [props.quota?.plan, props.quota?.checkedAt ? ago(props.quota.checkedAt) : ""].filter(Boolean).join(" · ") || undefined;
  return (
    <If when={windows().length}>
      <Group testID={props.testID} title={L("Subscription quota", "订阅额度")} trailing={trailing()}>
        <V gap={11} style={{ paddingHorizontal: dense() ? 14 : 16, paddingVertical: 12 }}>
          <Each of={windows()} key={(w) => w.id}>{(w) => {
            const left = () => Math.round(remainingPct(w(), props.now));
            const pace = () => paceOf(w(), props.now);
            const warn = () => left() <= 20 || (pace() === "ahead" && left() <= 35);
            const reset = () => resetText(w());
            return (
              <V gap={5} testID={props.testID ? `${props.testID}-${w().id}` : undefined}>
                <H gap={8} style={{ justifyContent: "space-between", alignItems: "baseline" }}>
                  <H gap={6} style={{ flexShrink: 1, minWidth: 0 }}>
                    <T t="subh" w={600} lines={1}>{windowLabel(w())}</T>
                    <If when={pace() === "ahead"}>
                      <T t="cap" c={colors.warn} lines={1}>{L("Fast pace", "消耗偏快")}</T>
                    </If>
                  </H>
                  <H gap={6} style={{ flexShrink: 0, alignItems: "baseline" }}>
                    <T t="subh" w={600} num c={warn() ? colors.warn : colors.text}>{`${left()}%`}</T>
                    <If when={reset()}>
                      <T t="cap" num c={colors.muted}>{reset()}</T>
                    </If>
                  </H>
                </H>
                <QuotaMeter window={w()} now={props.now} height={6} />
              </V>
            );
          }}</Each>
        </V>
      </Group>
    </If>
  );
}
