import { cleanup, Overlay, platform, reduceMotion, safeArea, signal, Text } from "nsh";
import { Toast, ToastManager, ToastStack, type ToastEntry } from "nsh/base";
import { colors, Icon, isWide, menuPopup } from "./ui";

/** Keep the composer clear on phones and narrow web windows. */
const banner = () => platform.os === "ios" || platform.os === "android" || (platform.os === "web" && !isWide());

/** One retained save confirmation, shared by all settings pages. */
export function createSettingsToast() {
  const manager = new ToastManager();
  const entries = signal<ToastEntry[]>([]);
  const expanded = signal(false);
  let timer: ReturnType<typeof setInterval> | undefined;
  let disposed = false;
  const sync = () => entries.set(manager.visible(1));
  function run() {
    sync();
    timer ??= setInterval(() => {
      const result = manager.advance(expanded());
      if (result.changed) sync();
      if (manager.isEmpty()) { clearInterval(timer); timer = undefined; }
    }, 50);
  }
  function dismiss() {
    if (disposed || manager.isEmpty()) return;
    manager.dismissAll();
    run();
  }
  cleanup(() => { disposed = true; clearInterval(timer); manager.dispose(); });
  return {
    entries, expanded, dismiss,
    show(message: string) {
      if (disposed) return;
      manager.push("settings-saved", message, { timeout: 2000 });
      run();
    },
  };
}

export function SettingsToast(props: { state: ReturnType<typeof createSettingsToast> }) {
  return (
    <Overlay
      style={banner()
        ? { pointerEvents: "box-none", left: 0, right: 0, top: 0, paddingTop: safeArea().top + 8, paddingHorizontal: 56, alignItems: "center" }
        : { pointerEvents: "box-none", right: 0, bottom: 0, padding: 16, alignItems: "flex-end" }}
    >
      <ToastStack closeOnEscape={!banner()} placement={banner() ? "topCenter" : "bottomRight"} style={{ width: banner() ? "100%" : 300, maxWidth: banner() ? 420 : "100%" }}
        motion={reduceMotion() ? { duration: 0 } : undefined}
        onExpandedChange={({ expanded }) => props.state.expanded.set(expanded)}
        onCancel={props.state.dismiss}>
        <Each of={props.state.entries()} key={(entry) => entry.id}>
          {(entry) => (
            <Toast testID="settings-toast" transitionStatus={entry().status}
              accessibilityLabel={String(entry().value)} onDismissRequest={props.state.dismiss}
              class="transition-all duration-200 motion-reduce:transition-none"
              startingClass={reduceMotion() ? "" : banner() ? "opacity-0 -translate-y-3" : "opacity-0 translate-y-2"}
              endingClass={banner() ? "opacity-0 -translate-y-3" : "opacity-0"} swipingClass="transition-none"
              style={{
                ...menuPopup(),
                minWidth: 0,
                flexDirection: "row", alignItems: "center", gap: 10,
                paddingHorizontal: 14, paddingVertical: banner() ? 12 : 10,
                // a phone's banner is a rounder capsule, as the system's
                ...(banner() ? { borderRadius: 18 } : {}),
              }}>
              <Icon name="check" size={16} tint={colors.up} />
              <Text style={{ flex: 1, minWidth: 0, fontSize: banner() ? 15 : 13.5, color: colors.text }}>{String(entry().value)}</Text>
            </Toast>
          )}
        </Each>
      </ToastStack>
    </Overlay>
  );
}
