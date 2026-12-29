// Pictures, films, sound and files that came with a message, and the viewer they open in.
import fs from "fs/promises";
import {
  Clipboard, openUrl, signal, type ViewStyle, View, Video, Image, AudioPlayer, cleanup, platform, effect,
  keymap, safeArea, type ScrollRef, untracked, Scroll,
} from "nsh";
import { Dialog, ContextMenu, Carousel, CarouselContent, CarouselItem, CarouselPrevious, CarouselNext } from "nsh/base";
import { isImage, isDoc, isPage, attachmentName } from "./files";
import { mediaUrl, isVideo, isAudio } from "./hub";
import { L } from "./i18n";
import type { Hub } from "./look";
import { FileDialog, isAvailable as hasWindow } from "nsh/desktop";
import { showAlert, dialogLayer } from "./parts";
import { DocAttachment } from "./reader";
import { alpha, colors, corner, dense, focusRing, H, hovered, Icon, IconButton, type IconName, key, menuBox, menuEnter, MenuPanel, MenuRow, raise, T, Tooltip, touch } from "./ui";

/** What lies on a picture or a film is white on dark in both themes: nobody knows what is behind it. */
const BLACK = "#000000", WHITE = "#ffffff";
const onPicture = (size: number): ViewStyle => ({ width: size, height: size, borderRadius: size / 2, alignItems: "center", justifyContent: "center", backgroundColor: alpha(BLACK, 0.5) });
/** A file or a sound: a small card of one line, as wide as the column allows. */
const line = (): ViewStyle => ({ flexDirection: "row", alignItems: "center", gap: 12, width: 480, maxWidth: "100%", minHeight: dense() ? 44 : 56, paddingVertical: 6, paddingLeft: dense() ? 12 : 16, paddingRight: 6, borderRadius: corner.control, borderCurve: "continuous", ...raise() });

/** Says that copying or saving an image failed: the menu it was asked from has closed, so nothing else would show it. */
const imageFailed = (title: string) => void showAlert({ title, actions: [{ id: "ok", label: L("OK", "好"), role: "cancel" }] });

/** Puts an image (by URL) on the system clipboard as an image, not as its link. */
async function copyImage(src: string): Promise<boolean> {
  try {
    const r = await fetch(src);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const bytes = new Uint8Array(await r.arrayBuffer());
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    const type = r.headers.get("content-type")?.split(";")[0] || "image/png";
    await Clipboard.writeImage(`data:${type};base64,${btoa(bin)}`);
    return true;
  } catch {
    imageFailed(L("Couldn’t copy the image", "图片复制失败"));
    return false;
  }
}

/**
 * Saves an image (by URL) where the user picks in the system's save dialog. When the dialog or the write fails,
 * it opens the image's link instead, which the browser or the default app downloads.
 */
async function saveImage(src: string, name: string): Promise<void> {
  try {
    const path = await FileDialog.saveFile({ fileName: name });
    if (!path) return;
    const r = await fetch(src);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    await fs.writeFile(path, new Uint8Array(await r.arrayBuffer()));
  } catch {
    const opened = await openUrl(src).then((o) => o.opened, () => false);
    if (!opened) imageFailed(L("Couldn’t save the image", "图片保存失败"));
  }
}

function Media(props: { hub: Hub; path: string; /** Every attachment of its message, to page through when zoomed. */ siblings?: string[] }) {
  const src = mediaUrl(props.hub.cfg.url, props.hub.cfg.token, props.path);
  const ratio = signal(16 / 10);
  const zoomed = signal(false);
  const frame: ViewStyle = { borderRadius: 14, borderCurve: "continuous", backgroundColor: colors.inset, boxShadow: `0 0 0 0.75px ${colors.line}` }; // a white picture ends on a white page
  const compact = (props.siblings ?? []).filter((path) => isImage(path) || isVideo(path)).length > 1;
  const tile = { width: 144, height: 108 };
  if (isDoc(props.path) || isPage(props.path)) return <DocAttachment src={src} name={attachmentName(props.path)} />;
  if (isAudio(props.path)) return <AudioAttachment src={src} name={attachmentName(props.path)} />;
  // a log, a patch, a pptx: the image decoder can only fail on it, which reads as an expired image
  if (!isImage(props.path) && !isVideo(props.path)) return <FileAttachment src={src} name={attachmentName(props.path)} />;
  // a thumbnail that keeps the timeline readable; press it to see the full image or play the video full size
  const THUMB = 240;
  const size = () => compact ? tile : (ratio() >= 1 ? { width: THUMB, height: THUMB / ratio() } : { width: THUMB * ratio(), height: THUMB });
  // the message's images and videos, which the zoomed view pages through in a loop
  const media = () => (props.siblings ?? [props.path]).filter((p) => isImage(p) || isVideo(p));
  const viewer = (
    <Dialog
      open={zoomed()}
      animation="fade"
      onOpenChange={({ open }) => !open && zoomed.set(false)}
      {...viewerDialog()}
    >
      {/* laid out afresh at each opening: a pager kept from an earlier, smaller window sat off-center */}
      <If when={zoomed()}>
        <ImagePager urls={media().map((p) => mediaUrl(props.hub.cfg.url, props.hub.cfg.token, p))} start={() => Math.max(0, media().indexOf(props.path))} shown={zoomed} onClose={() => zoomed.set(false)} />
      </If>
    </Dialog>
  );
  if (isVideo(props.path)) {
    // the first frame as a still with a play badge: a video plays in the zoomed viewer, never at thumbnail size
    return (
      <>
        <View testID="video-thumb" role="button" accessibilityLabel={L("Play video", "播放视频")} onPress={() => zoomed.set(true)} focusStyle={focusRing()} style={{ cursor: "pointer" }}>
          <Video
            src={src}
            paused
            muted
            onLoad={({ size }) => size.width && size.height && ratio.set(size.width / size.height)}
            style={{ ...frame, ...size(), objectFit: "cover", backgroundColor: BLACK, pointerEvents: "none" }}
          />
          <View style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, alignItems: "center", justifyContent: "center", pointerEvents: "none" }}>
            <View style={onPicture(44)}>
              <Icon name="play" size={20} tint={WHITE} />
            </View>
          </View>
        </View>
        {viewer}
      </>
    );
  }
  const gone = signal(false); // past the media retention (or otherwise unavailable)
  return (
    <If
      when={!gone()}
      else={
        <View testID="media-gone" style={{ ...frame, ...(compact ? tile : { width: THUMB, height: 72 }), alignItems: "center", justifyContent: "center" }}>
          <T t="subh" c={colors.muted}>{L("Image expired", "图片已过期")}</T>
        </View>
      }
    >
      {/* right-click (long press on touch): copy the image itself, save it (desktops), or open the full-size viewer */}
      <ContextMenu
        margin={8}
        popupStyle={menuBox()} popupStartingStyle={menuEnter()}
        trigger={
          <View role="button" accessibilityLabel={L("View full size", "查看大图")} onPress={() => zoomed.set(true)} focusStyle={focusRing()} style={{ borderRadius: 14, cursor: "pointer" }}>
            <Image
              src={src}
              onLoad={({ size }) => size.width && size.height && ratio.set(size.width / size.height)}
              onError={() => gone.set(true)}
              style={{ ...frame, ...size(), objectFit: "cover" }}
            />
          </View>
        }
      >
        <MenuPanel>
          <MenuRow testID="copy-image" icon="copy" label={L("Copy", "复制")} onSelect={() => void copyImage(src)} />
          <If when={hasWindow}>
            <MenuRow testID="save-image" icon="download" label={L("Save as…", "另存为…")} onSelect={() => void saveImage(src, attachmentName(props.path))} />
          </If>
          <MenuRow testID="zoom-image" icon="zoom-in" label={L("Zoom", "查看大图")} onSelect={() => zoomed.set(true)} />
        </MenuPanel>
      </ContextMenu>
      {viewer}
    </If>
  );
}

/**
 * An attachment the client cannot show inline (a log, a patch, a pptx, a pdf): a card that opens the authenticated file
 * itself, instead of handing it to the image decoder and reporting the load as an expired image.
 */
export function FileAttachment(props: { src: string; name: string; testID?: string }) {
  return (
    <View
      testID={props.testID ?? "file-attachment"}
      role="button"
      accessibilityLabel={L(`Open ${props.name}`, `打开 ${props.name}`)}
      onPress={() => void openUrl(props.src).catch(() => {})}
      hoverStyle={hovered()} activeStyle={{ opacity: 0.78 }} focusStyle={focusRing()}
      style={{ ...line(), paddingRight: 14 }}
    >
      <Icon name="document" size={dense() ? 18 : 22} tint={colors.text} />
      <T t="row" lines={2} style={{ flex: 1 }}>{props.name}</T>
      <Icon name="download" size={16} tint={colors.muted} />
    </View>
  );
}

/** "1:05" from seconds; nothing while the length is unknown. */
const playTime = (s: number) => Number.isFinite(s) && s >= 0 ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}` : "";

/**
 * A sound attachment (a wav an agent made, a voice note): played right in the message, with its name, a progress bar
 * and the time, and still downloadable. The player is made at the first press, so a timeline of sounds opens nothing.
 */
function AudioAttachment(props: { src: string; name: string }) {
  let player: AudioPlayer | null = null;
  const state = signal<"idle" | "loading" | "playing" | "paused" | "ended" | "error">("idle");
  const time = signal(0);
  const length = signal(NaN);
  cleanup(() => player?.pause());
  const toggle = () => {
    try {
      if (!player) {
        player = new AudioPlayer(props.src);
        player.on("load", ({ duration }) => length.set(duration));
        player.on("progress", ({ currentTime, duration }) => { time.set(currentTime); length.set(duration); });
        player.on("end", () => { state.set("ended"); time.set(0); });
        player.on("error", () => state.set("error"));
      }
      if (state() === "playing") { player.pause(); state.set("paused"); return; }
      if (state() === "ended") player.seek(0);
      state.set("loading");
      player.play().then(() => state.set("playing"), () => state.set("error"));
    } catch {
      state.set("error");
    }
  };
  const playing = () => state() === "playing" || state() === "loading";
  const share = () => (Number.isFinite(length()) && length() > 0 ? Math.min(1, time() / length()) : 0);
  return (
    <View testID="audio-attachment" style={{ ...line(), paddingLeft: 6 }}>
      <View testID="audio-play" role="button" accessibilityLabel={playing() ? L(`Pause ${props.name}`, `暂停 ${props.name}`) : L(`Play ${props.name}`, `播放 ${props.name}`)}
        onPress={toggle} hoverStyle={{ opacity: 0.86 }} activeStyle={{ opacity: 0.78 }} focusStyle={focusRing()}
        style={{ width: touch ? 44 : 32, height: touch ? 44 : 32, borderRadius: 22, alignItems: "center", justifyContent: "center", ...key() }}>
        <Icon name={playing() ? "pause" : "play"} size={touch ? 18 : 14} tint={colors.onAccent} />
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 5 }}>
        <H gap={8}>
          <T t="row" lines={1} style={{ flex: 1 }}>{props.name}</T>
          <T t="cap" num testID="audio-time" c={state() === "error" ? colors.danger : colors.muted}>{state() === "error" ? L("Can't play", "无法播放") : [playTime(time()), playTime(length())].filter(Boolean).join(" / ")}</T>
        </H>
        <View style={{ height: 3, borderRadius: 1.5, backgroundColor: colors.press, overflow: "hidden" }}>
          <View style={{ width: `${share() * 100}%`, height: 3, backgroundColor: colors.text }} />
        </View>
      </View>
      <IconButton testID="audio-download" icon="download" label={L(`Open ${props.name}`, `打开 ${props.name}`)} tint={colors.muted} onPress={() => void openUrl(props.src).catch(() => {})} />
    </View>
  );
}

/**
 * A message's attachments on one line: a single one as is; several in NSH's `Carousel`, a row that scrolls (touchpad,
 * swipe) and pages with the side arrows on hover instead of wrapping onto more lines and stretching the timeline.
 */
export function MediaRow(props: { hub: Hub; paths: string[]; gap: number; align?: "flex-start" | "flex-end" }) {
  // images and videos page in one row; files and reports never join it: each gets its own line, as wide as the column allows
  const media = props.paths.filter((p) => isImage(p) || isVideo(p));
  const files = props.paths.filter((p) => !isImage(p) && !isVideo(p));
  return (
    <View testID="attachments" style={{ gap: props.gap, alignItems: props.align ?? "flex-start", alignSelf: "stretch", minWidth: 0 }}>
      <If when={media.length}><MediaStrip hub={props.hub} paths={media} gap={props.gap} /></If>
      <Each of={files}>{(a) => <Media hub={props.hub} path={a()} siblings={props.paths} />}</Each>
    </View>
  );
}

function MediaStrip(props: { hub: Hub; paths: string[]; gap: number }) {
  if (props.paths.length <= 1) return <Each of={props.paths}>{(a) => <Media hub={props.hub} path={a()} siblings={props.paths} />}</Each>;
  const over = signal(false);
  const side = (left: boolean): ViewStyle => ({
    position: "absolute", top: "50%", marginTop: -14, [left ? "left" : "right"]: 6, cursor: "pointer", ...onPicture(28),
  });
  // as wide as its tiles (144 each), never wider than the column; past that the row scrolls
  const natural = props.paths.length * 144 + (props.paths.length - 1) * props.gap;
  return (
    <Carousel testID="media-row" accessibilityLabel={L("Attachments", "附件")} onMouseEnter={() => over.set(true)} onMouseLeave={() => over.set(false)} style={{ width: natural, maxWidth: "100%", minWidth: 0 }}>
      <CarouselContent style={{ gap: props.gap, alignItems: "flex-start" }}>
        <Each of={props.paths}>
          {(a, i) => (
            <CarouselItem accessibilityLabel={`${i() + 1} / ${props.paths.length}`}>
              <Media hub={props.hub} path={a()} siblings={props.paths} />
            </CarouselItem>
          )}
        </Each>
      </CarouselContent>
      <If when={over()}>
        <CarouselPrevious testID="media-row-prev" accessibilityLabel={L("Previous", "上一个")} style={side(true)}><Icon name="back" size={14} tint={WHITE} /></CarouselPrevious>
        <CarouselNext testID="media-row-next" accessibilityLabel={L("Next", "下一个")} style={side(false)}><Icon name="chevron" size={14} tint={WHITE} /></CarouselNext>
      </If>
    </Carousel>
  );
}

/**
 * The full-size viewer's Dialog. Phones show it like the system photo viewer: full screen on black, no inset, border or
 * shadow. Desktops keep it inset over the scrim.
 */
export function viewerDialog() {
  const phone = platform.os === "ios" || platform.os === "android";
  return phone
    ? { backdropStyle: { backgroundColor: BLACK } as ViewStyle, style: { flex: 1, padding: 0, borderWidth: 0, borderRadius: 0, boxShadow: "none", backgroundColor: BLACK } as ViewStyle }
    : { backdropClass: "bg-scrim", style: { flex: 1, padding: 24, pointerEvents: "box-none" } as ViewStyle };
}

/** A round button on a picture in the viewer, with its keys in the tooltip. */
function ViewerButton(props: { testID: string; icon: IconName; label: string; shortcut?: string; disabled?: boolean; onPress: () => void }) {
  return (
    <View testID={props.testID} role="button" accessibilityLabel={props.label} accessibilityState={{ disabled: !!props.disabled }} disabled={props.disabled} onPress={props.onPress}
      tooltip={touch ? undefined : <Tooltip label={props.label} shortcut={props.shortcut} />}
      hoverStyle={props.disabled ? undefined : { backgroundColor: alpha(BLACK, 0.7) }} focusStyle={focusRing()}
      style={{ ...onPicture(touch ? 44 : 32), opacity: props.disabled ? 0.4 : 1, cursor: props.disabled ? "default" : "pointer" }}>
      <Icon name={props.icon} size={16} weight={2.4} tint={WHITE} />
    </View>
  );
}

/** The full-size viewer's zoom: up to 4x, the desktop buttons step by 1.5x. */
const ZOOM_MAX = 4;
const ZOOM_STEP = 1.5;

/**
 * Images and videos full size, paged in a loop (NSH's `Carousel`; not on Android, see `loops`): swipe, the arrow keys or the side
 * buttons (desktop only) move on, past the last back to the first; a press on an image, the close button, Escape or Space closes it. An image zooms (a zoomable `Scroll`):
 * a pinch on touch screens and trackpads, Control + wheel on macOS and the zoom buttons on desktops; zoomed in, a swipe pans
 * it, a press zooms back out, and leaving the page resets it (the pager is made afresh at each opening). A video plays with the system's
 * controls, mounted only while it is the page on screen and the viewer is open. A message's attachments and the composer's own
 * thumbnails both open it, so it takes ready URLs rather than hub paths. Copy and save stand beside the close button, with their usual keys.
 */
export function ImagePager(props: { urls: string[]; start: () => number; /** The viewer is open: a video's player exists only then. */ shown?: () => boolean; onClose: () => void }) {
  dialogLayer(() => true, () => props.onClose()); // mounted only while its Dialog is open
  const index = signal(props.start());
  // the viewer stays mounted between openings: follow the image the caller last pressed
  effect(() => index.set(props.start()));
  const many = props.urls.length > 1;
  // NSH's looping Carousel opens blank on Android: the slides are placed for a scroll offset of 0 while the
  // content rests on the first slide's middle-period offset, until a swipe moves it. Page without the loop there.
  const loops = many && platform.os !== "android";
  // per page: the zoom scroll view, its scale, and the page's size (the zoomed content's unzoomed size)
  const zooms: (ScrollRef | undefined)[] = [];
  const scales = props.urls.map(() => signal(1));
  const page = signal({ width: 0, height: 0 });
  const zoomed = () => (scales[index()]?.() ?? 1) > 1.01;
  const atMax = () => (scales[index()]?.() ?? 1) >= ZOOM_MAX - 0.01;
  // a page left behind starts unzoomed when it comes back
  let shownAt = index();
  effect(() => {
    const at = index();
    if (at !== shownAt && untracked(() => scales[shownAt]?.() ?? 1) !== 1) {
      zooms[shownAt]?.zoomTo({ scale: 1, animated: false });
      scales[shownAt]?.set(1);
    }
    shownAt = at;
  });
  const zoomBy = (step: number) => {
    const at = index();
    zooms[at]?.zoomTo({ scale: Math.min(ZOOM_MAX, Math.max(1, (scales[at]?.() ?? 1) * step)) });
  };
  const src = () => props.urls[index()] ?? props.urls[0] ?? "";
  // Android's clipboard holds text only
  const copies = () => platform.os !== "android" && !isVideo(src());
  const copied = signal("");
  const copy = async () => {
    const what = src();
    if (!copies() || !(await copyImage(what))) return;
    copied.set(what);
    setTimeout(() => copied.set(""), 1500);
  };
  const save = () => { if (hasWindow && !isVideo(src())) void saveImage(src(), attachmentName(src())); };
  // the Carousel's own arrow keys stop once a press on a button takes the focus from it
  const turn = (by: number) => { if (many) index.set((index() + by + props.urls.length) % props.urls.length); };
  if (!touch) keymap.bind({ left: () => turn(-1), right: () => turn(1), space: () => props.onClose(), "mod+c": () => void copy(), "mod+s": save, "mod+=": () => zoomBy(ZOOM_STEP), "mod+-": () => zoomBy(1 / ZOOM_STEP) }, { when: "always" });
  const edge = (at: "top" | "right") => 8 + (touch ? safeArea()[at] : 0);
  const side = (left: boolean): ViewStyle => ({
    position: "absolute", top: "50%", marginTop: -20, [left ? "left" : "right"]: 8, cursor: "pointer", ...onPicture(40),
  });
  return (
    <Carousel testID="image-viewer" index={index()} looping={loops} onChange={({ index: i }) => index.set(i)} accessibilityLabel={L("Images", "图片")} style={{ flex: 1 }}>
      <CarouselContent style={{ flex: 1 }}>
        <Each of={props.urls}>
          {(p, i) => (
            <CarouselItem
              accessibilityLabel={`${i() + 1} / ${props.urls.length}`}
              onLayout={({ bounds }) => { if (i() === 0) page.set({ width: bounds.size.width, height: bounds.size.height }); }}
              style={{ width: "100%", height: "100%" }}
            >
              <If
                when={!isVideo(p())}
                else={
                  // a player only for the page on screen while the viewer is open: one plays, none waits hidden
                  <If when={(props.shown?.() ?? true) && index() === i()}>
                    <Video
                      testID="video-player"
                      src={p()}
                      controls
                      style={{ width: "100%", height: "100%", objectFit: "contain", backgroundColor: BLACK }}
                    />
                  </If>
                }
              >
                <Scroll
                  ref={(r: ScrollRef) => { zooms[i()] = r; }}
                  testID={`image-zoom-${i()}`}
                  minimumZoomScale={1}
                  maximumZoomScale={ZOOM_MAX}
                  centerContent
                  scrollEventThrottle={50}
                  onScroll={(e) => scales[i()]?.set(e.zoomScale)}
                  scrollbar={false}
                  style={{ flex: 1 }}
                >
                  <View
                    accessibilityLabel={L("Close image", "关闭大图")}
                    // zoomed in, a press zooms back out; at full view it closes
                    onPress={() => ((scales[i()]?.() ?? 1) > 1.01 ? zooms[i()]?.zoomTo({ scale: 1 }) : props.onClose())}
                    style={{ width: page().width || "100%", height: page().height || "100%", alignItems: "center", justifyContent: "center", cursor: "zoom-out" }}
                  >
                    <Image src={p()} style={{ width: "100%", height: "100%", objectFit: "contain" }} />
                  </View>
                </Scroll>
              </If>
            </CarouselItem>
          )}
        </Each>
      </CarouselContent>
      <View testID="media-actions" style={{ position: "absolute", top: edge("top"), right: edge("right"), flexDirection: "row-reverse", gap: 6 }}>
        {/* first, though it stands last: a Dialog gives the focus to its first control */}
        <ViewerButton testID="media-close" icon="close" label={L("Close", "关闭")} shortcut="Esc" onPress={props.onClose} />
        <If when={hasWindow && !isVideo(src())}><ViewerButton testID="media-save" icon="download" label={L("Save as…", "另存为…")} shortcut={keymap.label("mod+s")} onPress={save} /></If>
        <If when={copies()}><ViewerButton testID="media-copy" icon={copied() === src() ? "check" : "copy"} label={copied() === src() ? L("Copied", "已复制") : L("Copy", "复制")} shortcut={keymap.label("mod+c")} onPress={() => void copy()} /></If>
      </View>
      {/* phones page by swipe: the side arrows only cover the image there */}
      <If when={many && !touch}>
        <CarouselPrevious testID="image-prev" accessibilityLabel={L("Previous image", "上一张")} style={side(true)}><Icon name="back" size={18} tint={WHITE} /></CarouselPrevious>
        <CarouselNext testID="image-next" accessibilityLabel={L("Next image", "下一张")} style={side(false)}><Icon name="chevron" size={18} tint={WHITE} /></CarouselNext>
      </If>
      {/* desktops: a mouse has no pinch (only macOS zooms on Control + wheel), so zoom buttons; phones pinch */}
      <If when={!touch && !isVideo(src())}>
        <View style={{ position: "absolute", bottom: 8, right: 8, flexDirection: "row", gap: 6 }}>
          <ViewerButton testID="image-zoom-out" icon="minus" label={L("Zoom out", "缩小")} shortcut={keymap.label("mod+-")} disabled={!zoomed()} onPress={() => zoomBy(1 / ZOOM_STEP)} />
          <ViewerButton testID="image-zoom-in" icon="plus" label={L("Zoom in", "放大")} shortcut={keymap.label("mod+=")} disabled={atMax()} onPress={() => zoomBy(ZOOM_STEP)} />
        </View>
      </If>
      <If when={many}>
        <View style={{ position: "absolute", bottom: 8, alignSelf: "center", paddingHorizontal: 10, height: 24, borderRadius: 12, justifyContent: "center", backgroundColor: alpha(BLACK, 0.5), backdropFilter: "blur(12px)" }}>
          <T t="cap" num c={WHITE}>{`${index() + 1} / ${props.urls.length}`}</T>
        </View>
      </If>
    </Carousel>
  );
}
