// What comes over a page: a panel (a sheet from the bottom of a phone, a dialog in the middle of a window) and the short
// note that says what just happened, with the way back.
import type { JSX } from "nsh";
import { keyboardFrame, Overlay, safeArea, Scroll, View, windowSize } from "nsh";
import { Dialog, Sheet } from "nsh/base";
import { isAvailable as hasWindow, titleBar } from "nsh/desktop";
import { IconButton } from "./controls";
import { Icon, type IconName } from "./icons";
import { dialogLayer } from "./layers";
import { T } from "./list";
import { BarButton, footRoom, Frame, tabRoom, words } from "./screen";
import { colors, float, focusRing, hovered, sheet } from "./theme";
import { corner, isWide } from "./tokens";

export type PanelProps = {
  testID: string;
  open: boolean;
  title: string;
  sub?: string;
  /** Asked to close: Escape, the close button, a press beside it, a swipe down. */
  onClose: () => void;
  /** In the title's row, at its end: the main action of a short form, a menu. */
  action?: JSX.Element;
  /** Stays at the bottom: the actions, or the writing field. */
  foot?: JSX.Element;
  /** As wide as this in a window (560 by default). */
  width?: number;
  /** On a phone as tall as the screen allows, for long content; else as tall as its content. */
  tall?: boolean;
  /** The content is laid out and scrolled by the caller. */
  bare?: boolean;
  /** It has text fields. */
  fields?: boolean;
  gap?: number;
  children: JSX.Element;
};

/** One thing to read or fill in, over the page it belongs to. */
export function Panel(props: PanelProps) {
  const top = dialogLayer(() => props.open, () => props.onClose(), props.fields);
  return <Frame.Provider value={{ back: () => undefined, top, over: true }}><If when={isWide()} else={<Below {...props} />}><Middle {...props} /></If></Frame.Provider>;
}

function Middle(props: PanelProps) {
  return (
    <Dialog
      testID={props.testID} open={props.open} animation="fade" closeOnEscape={false} closeOnBackdropPress={!props.fields} onCancel={() => props.onClose()} onOpenChange={({ open }) => { if (!open) props.onClose(); }} backdropClass="bg-scrim"
      style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 24, paddingBottom: Math.max(24, keyboardFrame().height + 12), pointerEvents: "box-none" }}
    >
      <View style={{ width: "100%", maxWidth: props.width ?? 560, maxHeight: "100%", borderRadius: corner.dialog, borderCurve: "continuous", ...sheet() }}>
        <View style={{ flexShrink: 1, minHeight: 0, borderRadius: corner.dialog, borderCurve: "continuous", overflow: "hidden" }}>
          <View style={{ height: 52, flexShrink: 0, flexDirection: "row", alignItems: "center", gap: 8, paddingLeft: 20, paddingRight: 12 }}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <T t="head" lines={1} header>{props.title}</T>
              <If when={props.sub}><T t="cap" w={400} c={colors.muted} lines={1}>{props.sub}</T></If>
            </View>
            {props.action}
            <IconButton testID={`${props.testID}-close`} icon="close" label={words.close()} shortcut="Esc" onPress={props.onClose} />
          </View>
          {props.bare ? <View style={{ flexShrink: 1, minHeight: 0 }}>{props.children}</View>
            : <Scroll style={{ flexShrink: 1 }} keyboardShouldPersistTaps="handled"><View style={{ paddingHorizontal: 20, paddingTop: 4, paddingBottom: 20, gap: props.gap ?? 18 }}>{props.children}</View></Scroll>}
          <If when={props.foot}><View style={{ flexShrink: 0, borderTopWidth: 1, borderTopColor: colors.line, paddingHorizontal: 16, paddingVertical: 12 }}>{props.foot}</View></If>
        </View>
      </View>
    </Dialog>
  );
}

function Below(props: PanelProps) {
  // The toolkit's sheet goes up with the keyboard by itself, its bottom safe area staying behind it.
  const lift = () => Math.max(0, keyboardFrame().height - safeArea().bottom);
  const most = () => windowSize().height - Math.max(safeArea().top, hasWindow ? titleBar().height : 0) - 8 - lift();
  const bottom = () => (lift() ? safeArea().bottom + 10 : Math.max(16, safeArea().bottom));
  return (
    <Sheet
      side="bottom" open={props.open} closeOnSwipe onOpenChange={({ open }) => { if (!open) props.onClose(); }} accessibilityLabel={props.title} backdropClass="bg-scrim"
      popupStyle={{ ...sheet(), borderTopLeftRadius: corner.sheet, borderTopRightRadius: corner.sheet, borderCurve: "continuous", overflow: "hidden", maxHeight: most(), ...(props.tall ? { height: most() } : {}) }}
    >
      <View testID={props.testID} style={{ flexShrink: 1, minHeight: 0, ...(props.tall ? { flex: 1 } : {}) }}>
        <View style={{ width: 36, height: 5, borderRadius: 3, backgroundColor: colors.press, marginTop: 6, alignSelf: "center" }} />
        <View style={{ height: 52, flexShrink: 0, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 14 }}>
          <View style={{ flex: 1, alignItems: "flex-start" }}><BarButton testID={`${props.testID}-close`} icon="close" label={words.close()} onPress={props.onClose} /></View>
          <View style={{ maxWidth: "58%", minWidth: 0, alignItems: "center" }}>
            <T t="head" lines={1} header>{props.title}</T>
            <If when={props.sub}><T t="cap" c={colors.muted} lines={1}>{props.sub}</T></If>
          </View>
          <View style={{ flex: 1, flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>{props.action}</View>
        </View>
        {props.bare ? <View style={{ flexShrink: 1, minHeight: 0, ...(props.tall ? { flex: 1 } : {}) }}>{props.children}</View>
          : <Scroll style={{ flexShrink: 1, ...(props.tall ? { flex: 1 } : {}) }} keyboardShouldPersistTaps="handled"><View style={{ paddingHorizontal: 16, paddingTop: 8, paddingBottom: props.foot ? 16 : bottom() + 8, gap: props.gap ?? 22 }}>{props.children}</View></Scroll>}
        <If when={props.foot}><View style={{ flexShrink: 0, paddingHorizontal: 16, paddingTop: 10, paddingBottom: bottom(), gap: 10 }}>{props.foot}</View></If>
      </View>
    </Sheet>
  );
}

/** What just happened, in a few words, and the way back while there is one. Above a phone's tab bar, at the foot of a window, over what the page itself has there. `onClose`: it can be put away. */
export function Note(props: { text: string; icon?: IconName; action?: { label: string; onPress: () => void }; onClose?: () => void; testID?: string }) {
  const h = () => (isWide() ? 42 : 52), foot = () => footRoom() + keyboardFrame().height;
  return (
    <Overlay style={{ left: 0, right: 0, bottom: isWide() ? Math.max(24, foot() + 8) : Math.max(tabRoom(), safeArea().bottom, foot()) + 8, alignItems: "center", paddingHorizontal: 21, pointerEvents: "box-none" }}>
      <View testID={props.testID ?? "note"}
        style={{ height: h(), maxWidth: 520, ...(isWide() ? {} : { width: "100%" }), borderRadius: h() / 2, flexDirection: "row", alignItems: "center", gap: 12, paddingLeft: 17, paddingRight: props.action || props.onClose ? 5 : 18, ...float(true) }}>
        {/* the words are the status, the button stands beside them: VoiceOver does not enter a status with a name */}
        <View role="status" accessibilityLabel={props.text} style={{ flexDirection: "row", alignItems: "center", gap: 12, flexShrink: 1, minWidth: 0, ...(isWide() ? {} : { flex: 1 }) }}>
          <Icon name={props.icon ?? "check"} size={18} weight={2.4} tint={colors.text} />
          <T t={isWide() ? "body" : "subh"} w={500} lines={1} style={{ flexShrink: 1 }}>{props.text}</T>
        </View>
        <If when={props.action}>
          {(a) => (
            <View role="button" testID="note-action" accessibilityLabel={a().label} onPress={a().onPress} hoverStyle={hovered()} activeStyle={{ opacity: 0.7 }} focusStyle={focusRing()}
              style={{ height: h() - 8, minWidth: 44, paddingHorizontal: 14, borderRadius: h() / 2, alignItems: "center", justifyContent: "center" }}>
              <T t={isWide() ? "row" : "subh"} w={600}>{a().label}</T>
            </View>
          )}
        </If>
        <If when={props.onClose}><View style={{ marginLeft: -12 }}><IconButton testID="note-close" icon="close" label={words.close()} shortcut="Esc" onPress={props.onClose!} /></View></If>
      </View>
    </Overlay>
  );
}
