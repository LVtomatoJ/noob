// The message box: what is being written, the files that go with it, dictation and the "/" commands.
import fs from "fs/promises";
import {
  cleanup, effect, Image, type InputRef, type JSX, keymap, locale, Picker, platform, type Signal, signal, Storage, untracked, View,
} from "nsh";
import { Dialog, Input } from "nsh/base";
import { Speech, type SpeechSession } from "nsh-extra";
import { KEYS } from "./connect";
import type { Desk } from "./desk";
import {
  type Attachment, textDocName, imageType, attachProblem, filePath, ATTACH_MAX_COUNT, ATTACH_MAX_BYTES, pasteAsFile,
  insertText, type CommandItem, commandItems, slashQuery,
} from "./hub";
import { L } from "./i18n";
import { ImagePager, viewerDialog } from "./media";
import type { Outgoing } from "./message";
import { PastedDoc } from "./reader";
import {
  colors, composerLook, controlFont, dense, Frame, focusRing, H, hovered, Icon, IconButton, Live, RowLine, T, touch,
} from "./ui";

/** Images attached to a message being written (pasted, dropped, picked); one set per composer. */
export function createAttachments() {
  const list = signal<Attachment[]>([]);
  const note = signal<string | null>(null);
  let seq = 0;
  function attach(file: Blob, name: string, fromPicker = false) {
    // a Markdown or text file goes with the message as a document, like a long paste
    const doc = fromPicker ? null : textDocName(file.type, name);
    if (doc && !imageType(file.type, name)) return attachDoc(file, doc);
    // the photo picker only returns images, but phones often give them no type or extension; the server reads the bytes
    const type = imageType(file.type, name) ?? (fromPicker ? "image/jpeg" : null);
    const problem = attachProblem(type, file.size, list().length);
    if (problem) return note.set(problem);
    note.set(null);
    const typed = file.type === type ? file : new Blob([file], { type: type! });
    const preview = URL.createObjectURL(typed);
    list.update((a) => [...a, { id: `a${++seq}`, name: name || `image-${seq}.png`, type: type!, size: file.size, file: typed, preview }]);
  }
  function unattach(id: string) {
    const a = list().find((x) => x.id === id);
    if (a) URL.revokeObjectURL(a.preview.replace(/#.*$/, ""));
    list.update((l) => l.filter((x) => x.id !== id));
    note.set(null);
  }
  /** Local files (`file:` URLs from a drop or a file manager's copy): read the images among them. */
  async function attachUris(uris: string[]) {
    for (const u of uris) {
      const path = filePath(u);
      const name = path.split(/[\\/]/).pop() ?? "image";
      if (!imageType(undefined, name) && !textDocName(undefined, name)) { note.set(L("Only images and text files can be sent", "只能发送图片和文本文件")); continue; }
      try {
        const bytes = await fs.readFile(path);
        attach(new Blob([bytes as Uint8Array<ArrayBuffer>]), name);
      } catch {
        note.set(L(`Can’t read ${name}`, `读不到 ${name}`));
      }
    }
  }
  /** A long paste, kept as a Markdown file that goes with the message (read in the reader, not dumped into the box). */
  function attachText(text: string) {
    attachDoc(new Blob([text]), `pasted-${seq + 1}.md`);
  }
  /** A Markdown document that goes with the message: a long paste or a pasted/dropped text file. */
  function attachDoc(content: Blob, name: string) {
    if (list().length >= ATTACH_MAX_COUNT) return note.set(attachProblem("text/markdown", 0, list().length));
    const file = new Blob([content], { type: "text/markdown" });
    if (file.size > ATTACH_MAX_BYTES) return note.set(L("Text files must be 10 MB or less", "文本文件不能超过 10 MB"));
    note.set(null);
    ++seq;
    // the name rides on the preview URL so the sent message shows it as a document right away
    list.update((a) => [...a, { id: `a${seq}`, name, type: "text/markdown", size: file.size, file, preview: `${URL.createObjectURL(file)}#${name}` }]);
  }
  /** What a composer does with a paste (it takes pastes as reports): files attach, long text becomes a file, the rest goes in at the caret. */
  function paste(e: { text: string; files: File[]; uris: string[] }, value: string, sel: { start: number; end: number } | null, put: (value: string, at: number) => void) {
    for (const f of e.files) attach(f, f.name);
    if (e.uris.length) void attachUris(e.uris);
    if (!e.text || e.files.length || e.uris.length) return;
    if (pasteAsFile(e.text)) return attachText(e.text);
    const r = insertText(value, e.text, sel);
    put(r.value, r.at);
  }
  return { list, note, attach, unattach, attachUris, attachText, paste };
}

// ---------------------------------------------------------------- what is being written

/** What is being written in one place. It stays while the owner looks at another page. */
export type Box = {
  key: string;
  text: Signal<string>;
  /** What it answers, and the words of that for the chip over the field. */
  ref: Signal<string | null>;
  note: Signal<string | null>;
  files: ReturnType<typeof createAttachments>;
};
/** The boxes of a session, by key (`Desk.boxes`). */
export function createBoxes() {
  const all = new Map<string, Box>();
  const of = (key: string): Box => {
    let b = all.get(key);
    if (!b) all.set(key, (b = { key, text: signal(""), ref: signal<string | null>(null), note: signal<string | null>(null), files: createAttachments() }));
    return b;
  };
  // what stood here when an update restarted the app
  void Storage.getItem(KEYS.draft).then((text) => {
    if (text && !untracked(of("").text)) of("").text.set(text);
    if (text) void Storage.removeItem(KEYS.draft);
  });
  void Storage.getItem(KEYS.drafts).then((v) => {
    if (!v) return;
    // before 1.2.1607 a project's words were kept under its bare slug
    for (const [key, text] of JSON.parse(v) as [string, string][]) { const b = of(key && !key.includes(":") && key !== "ask" ? `project:${key}` : key); if (!untracked(b.text)) b.text.set(text); }
    void Storage.removeItem(KEYS.drafts);
  });
  return {
    of,
    /** Something is written in one of them. */
    writing: () => [...all.values()].some((b) => !!b.text()),
    /** Empties one: it was sent. */
    clear(b: Box) { b.text.set(""); b.ref.set(null); b.note.set(null); b.files.list.set([]); b.files.note.set(null); },
    /** A message taken back returns to where it was written. */
    putBack(o: Outgoing) {
      const b = of(o.box ?? "");
      b.text.update((now) => [o.text, now].filter(Boolean).join("\n"));
      if (!o.box || o.box.startsWith("project:")) b.ref.set(o.ref);
      if (o.box?.startsWith("task:")) b.ref.set(o.box === `task:${o.ref}` ? null : o.ref);
      b.note.set(null);
      b.files.list.update((a) => [...o.files, ...a]);
    },
    /** Keeps the words over a restart; the result forgets them again, if the restart did not come. */
    async keep() {
      const kept = [...all.values()].map((b) => [b.key, untracked(b.text)] as const).filter(([, text]) => text);
      if (kept.length) await Storage.setItem(KEYS.drafts, JSON.stringify(kept));
      return () => Storage.removeItem(KEYS.drafts);
    },
  };
}
export type Boxes = ReturnType<typeof createBoxes>;

type Mounted = { focus: () => void; blur: () => void; send: () => void; drop: (uris: string[]) => void; shown: () => boolean };
const mounted: Mounted[] = [];
/** The message box on screen, for the keys and for files dropped on the window. */
export const composerNow = () => mounted.findLast((c) => c.shown());

// ---------------------------------------------------------------- dictation

const speechError = (e: string) =>
  e === "not-allowed" || e === "service-not-allowed" ? (platform.os === "web" ? L("No microphone permission. Allow the microphone in your browser settings.", "没有麦克风权限，请在浏览器设置里允许使用麦克风") : L("No microphone or speech recognition permission. Allow it in System Settings.", "没有麦克风或语音识别权限，请在系统设置里允许"))
    : e === "no-speech" ? L("Didn’t hear anything", "没有听到声音")
    : e === "audio-capture" ? L("No microphone found", "找不到麦克风")
    : e === "network" ? L("Speech recognition needs a network connection", "语音识别需要联网")
    : e === "language-not-supported" ? L("This device doesn’t support Chinese speech recognition", "这台设备不支持中文语音识别")
    : e === "unavailable" ? L("Voice input isn’t available on this device", "这台设备不能语音输入")
    : L("Voice input failed", "语音输入出错了");

/**
 * Dictation: nsh-extra's Speech, which uses the system recognizer in the native apps and the browser's speech recognition
 * on the web. Its words land in the box where the caret was (or at the end), live as they are heard; nothing is sent.
 */
function createDictation(box: Box, caret: () => { start: number; end: number } | null, setCaret: (at: number) => void) {
  const can = signal(false), state = signal<"off" | "on" | "stopping">("off");
  void Speech.available().catch(() => false).then((ok) => can.set(ok));
  let session: SpeechSession | null = null;
  let before = "", after = "", dictated = ""; // `dictated`: the text as dictation last left it: anything else is the owner typing
  /** The recognizer's language: the device's Chinese, else Mandarin (Noob is written to in Chinese). */
  const speechLang = () => { const l = String(locale() ?? ""); return /^zh\b/i.test(l) ? l : "zh-CN"; };
  /** The whole transcript so far (final and still-being-heard words). */
  const heard = (text: string) => {
    if (untracked(state) === "off") return;
    const words = text.trim();
    const gap = /[A-Za-z0-9.,!?;:]$/.test(before) && /^[A-Za-z0-9]/.test(words) ? " " : ""; // a space between Latin words, none in Chinese
    const head = before + gap + words;
    dictated = head + after;
    box.text.set(dictated);
    setCaret(head.length);
  };
  function start() {
    const v = untracked(box.text), sel = caret();
    const from = Math.min(sel?.start ?? v.length, v.length), to = Math.min(Math.max(sel?.end ?? v.length, from), v.length);
    before = v.slice(0, from); after = v.slice(to); dictated = v;
    box.files.note.set(null);
    state.set("on");
    try {
      const s = Speech.start({ lang: speechLang() });
      session = s;
      s.on("result", (r) => session === s && heard(r.text));
      s.on("end", (e) => {
        if (session !== s) return;
        session = null;
        if (untracked(state) === "off") return;
        state.set("off");
        if (e.error) box.files.note.set(speechError(e.error));
      });
    } catch {
      session = null;
      state.set("off");
      box.files.note.set(L("Couldn’t start voice input", "无法开始语音输入"));
    }
  }
  /** Stop listening: the words still being heard arrive first, unless `drop` (the text was sent or edited). */
  function stop(drop = false) {
    if (untracked(state) === "off") return;
    if (!drop) { state.set("stopping"); session?.stop(); return; }
    state.set("off");
    const s = session; session = null; s?.abort();
  }
  cleanup(() => stop(true));
  return {
    can, state, stop,
    /** Start, stop (keeping the words), and if the recognizer hangs while finishing, a second press ends it. */
    toggle: () => (untracked(state) === "off" ? start() : stop(untracked(state) === "stopping")),
    typed: (value: string) => { if (value !== dictated) stop(true); },
  };
}

// ---------------------------------------------------------------- the field

/**
 * The message box. What is sent goes to `channel` (a project) and answers `about` (a task, a card), or what the owner
 * chose to reply to; `send` takes it over altogether.
 */
export function Composer(props: {
  desk: Desk;
  /** Which box it writes in: see `Desk.boxes`. */
  box: string;
  placeholder: string;
  channel?: string;
  about?: string;
  /** Said instead of sending; the box is emptied afterwards. */
  send?: (text: string, files: Attachment[]) => void;
  onSent?: (id: string) => void;
  /** "/" lists the saved commands. */
  commands?: boolean;
  /** Large words and room for them, bare: the panel around it is its card. */
  large?: boolean;
  autoFocus?: boolean;
  /** Beside the buttons under the field (a project to pick). */
  tools?: JSX.Element;
}) {
  const d = props.desk, frame = Frame();
  const box = d.boxes.of(props.box), files = box.files;
  let input: InputRef | undefined, caret: { start: number; end: number } | null = null;
  const line = () => (props.large ? (dense() ? 28 : 34) : dense() ? 21 : 24);
  const grown = signal(0);
  const least = () => (props.large ? (dense() ? 120 : 176) : line() + 4);
  const speech = createDictation(box, () => caret, (at) => input?.setSelection(at, at));
  const canSend = () => !!box.text().trim() || files.list().length > 0;

  // Commands: "/<query>" lists the built-in and the saved ones; Return runs the picked one.
  const query = () => (props.commands ? slashQuery(box.text()) : null);
  const items = () => { const q = query(); return q == null ? [] : commandItems(d.settings.view(), q).slice(0, 8); };
  const at = signal(0);
  effect(() => { query(); at.set(0); });
  effect(() => { if (query() != null && !untracked(d.settings.view)) d.settings.load(); });
  const listed = () => query() != null && frame.top();
  function run(c: CommandItem) {
    d.boxes.clear(box);
    if (c.action === "update-fleet") d.fleetUpdate.run();
    else if (c.text) deliver(c.text, []);
  }
  function deliver(text: string, attached: Attachment[]) {
    if (props.send) return props.send(text, attached);
    props.onSent?.(d.sender.send({ text, files: attached, ref: untracked(box.ref) ?? props.about, channel: props.channel, box: props.box }));
  }
  function submit() {
    speech.stop(true);
    const picked = items()[Math.min(at(), items().length - 1)];
    if (picked && !files.list().length) return run(picked);
    if (!canSend()) return;
    const text = box.text().trim(), attached = files.list();
    deliver(text, attached);
    d.boxes.clear(box);
    grown.set(0);
  }

  const me: Mounted = { focus: () => input?.focus(), blur: () => input?.blur(), send: submit, drop: (uris) => void files.attachUris(uris), shown: frame.top };
  mounted.push(me);
  cleanup(() => mounted.splice(mounted.indexOf(me), 1));

  async function pickImages() {
    try {
      for (const p of await Picker.pickImages({ multiple: true, limit: 10 })) files.attach(p.file, p.file.name, true);
    } catch {
      files.note.set(L("Can’t pick images on this device", "这台设备上不能选择图片"));
    }
    input?.focus();
  }
  const images = () => files.list().filter((a) => a.type !== "text/markdown");
  /** The thumbnail whose full-size view is open; it pages through every attached image. */
  const viewing = signal<string | null>(null);
  const pad = () => (dense() ? 14 : 18);
  return (
    <View testID="composer-area" style={{ gap: 8 }}>
      <If when={listed()}>
        <CommandList items={items()} selected={Math.min(at(), items().length - 1)} onHover={(i) => at.set(i)}
          onMove={(by) => { const n = untracked(items).length; if (n) at.set((untracked(at) + by + n) % n); }}
          onRun={run} onClose={() => box.text.set("")} onManage={() => { box.text.set(""); d.openSettings("commands"); }} />
      </If>
      <View style={{ paddingTop: props.large ? (dense() ? 4 : 16) : 10, paddingBottom: touch ? 6 : 8, gap: touch ? 2 : 4, overflow: "hidden", ...(props.large ? {} : composerLook()) }}>
        <If when={box.ref()}>
          <View testID="reply-chip" style={{ flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start", maxWidth: "100%", paddingLeft: pad(), paddingRight: 8 }}>
            <Icon name="reply" size={15} tint={colors.muted} />
            <T t="subh" w={600} c={colors.muted} lines={1} style={{ flexShrink: 1 }}>{box.note() ?? box.ref()!}</T>
            <IconButton size="sm" icon="close" label={L("Cancel reply", "取消回复")} shortcut="Esc" onPress={() => { box.ref.set(null); box.note.set(null); }} />
          </View>
        </If>
        <If when={files.list().length}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10, paddingHorizontal: pad(), paddingTop: 4, paddingBottom: 4 }}>
            <Each of={files.list()} key={(a) => a.id}>
              {(a) => (
                <View testID="attachment" style={{ width: 64, height: 64 }}>
                  <If when={a().type === "text/markdown"} else={
                    <View role="button" accessibilityLabel={L(`View ${a().name}`, `查看 ${a().name}`)} onPress={() => viewing.set(a().id)} focusStyle={focusRing()} style={{ width: 64, height: 64, borderRadius: 14 }}>
                      <Image src={a().preview} style={{ width: 64, height: 64, borderRadius: 14, backgroundColor: colors.inset, objectFit: "cover" }} />
                    </View>
                  }>
                    <PastedDoc name={a().name} size={64} />
                  </If>
                  <View testID="remove-attachment" role="button" accessibilityLabel={L(`Remove ${a().name}`, `移除 ${a().name}`)} hitSlop={10} onPress={() => { if (viewing() === a().id) viewing.set(null); files.unattach(a().id); }} hoverStyle={{ opacity: 0.85 }} focusStyle={focusRing()}
                    style={{ position: "absolute", top: -7, right: -7, width: 22, height: 22, borderRadius: 11, alignItems: "center", justifyContent: "center", backgroundColor: colors.text }}>
                    <Icon name="close" size={11} weight={2.6} tint={colors.background} />
                  </View>
                </View>
              )}
            </Each>
          </View>
        </If>
        <Dialog open={viewing() != null} animation="fade" onOpenChange={({ open }) => !open && viewing.set(null)} {...viewerDialog()}>
          <If when={viewing() != null}>
            <ImagePager urls={images().map((a) => a.preview)} start={() => Math.max(0, images().findIndex((a) => a.id === viewing()))} onClose={() => viewing.set(null)} />
          </If>
        </Dialog>
        <Input
          testID="composer" ref={(r) => (input = r)} multiline autoComplete="off" autoFocus={props.autoFocus} accessibilityLabel={props.placeholder}
          submitBehavior={touch ? "newline" : "submit"} onSubmit={submit}
          value={box.text()}
          onChange={({ value }) => { box.text.set(value); speech.typed(value); }}
          onSelectionChange={({ start, end }) => (caret = { start, end })}
          pasteBehavior="report"
          onPaste={(e) => files.paste(e, box.text(), caret, (v, to) => { box.text.set(v); caret = { start: to, end: to }; input?.setSelection(to, to); })}
          // the text's height, plus the 2 + 2 of padding, or the last line scrolls under the bottom edge
          onContentSizeChange={({ size: s }) => grown.set(s.height + 4)}
          placeholder={props.placeholder}
          class={platform.os === "ios" ? "placeholder:text-muted-foreground" : "placeholder:text-faint"}
          style={{ height: Math.min(props.large ? 420 : 220, Math.max(least(), grown())), minWidth: 0, paddingHorizontal: pad(), paddingVertical: 2, color: colors.text,
            fontSize: props.large ? (dense() ? 20 : 24) : controlFont, lineHeight: line(), fontWeight: props.large ? "600" : "400" }}
        />
        <If when={files.note()}><T testID="attach-note" t="foot" c={colors.warn} style={{ paddingHorizontal: pad() }}>{files.note()!}</T></If>
        <H gap={touch ? 0 : 4} style={{ paddingHorizontal: touch ? 6 : 8 }}>
          <IconButton testID="attach" icon="plus" label={L("Add image (or paste or drop)", "添加图片（也可粘贴或拖入）")} onPress={() => void pickImages()} />
          {props.tools}
          <View style={{ flex: 1, minWidth: 0, paddingHorizontal: 6 }}>
            <If when={speech.state() !== "off"}><Live testID="dictating">{speech.state() === "on" ? L("Listening…", "正在听…") : L("Recognizing…", "正在识别…")}</Live></If>
          </View>
          <If when={speech.can()}>
            <IconButton testID="dictate" icon={speech.state() === "off" ? "mic" : "stop"} label={speech.state() === "off" ? L("Voice input", "语音输入") : L("Stop voice input", "停止语音输入")} selected={speech.state() !== "off"} onPress={speech.toggle} />
          </If>
          <View style={{ marginLeft: touch ? 6 : 2 }}><IconButton testID="send" variant="primary" icon="arrow-up" label={L("Send", "发送")} shortcut="Enter" disabled={!canSend()} onPress={submit} /></View>
        </H>
      </View>
    </View>
  );
}

/** The commands a "/" matches, over the field. While it shows, Up / Down (and Ctrl+P / Ctrl+N) move the pick, Tab or Return runs it, Escape clears the "/". */
function CommandList(props: { items: CommandItem[]; selected: number; onHover: (i: number) => void; onMove: (delta: number) => void; onRun: (c: CommandItem) => void; onClose: () => void; onManage: () => void }) {
  const run = () => { const c = props.items[props.selected]; if (c) props.onRun(c); };
  keymap.bind(
    { up: () => props.onMove(-1), down: () => props.onMove(1), "ctrl+p": () => props.onMove(-1), "ctrl+n": () => props.onMove(1), tab: run, escape: props.onClose },
    { when: "always", repeat: true },
  );
  return (
    <View testID="commands" role="menu" accessibilityLabel={L("Commands", "指令")} style={{ width: "100%", maxWidth: dense() ? 420 : undefined, padding: 6, overflow: "hidden", ...composerLook(), borderCurve: "continuous" }}>
      <Each of={props.items} key={(c) => c.id}>
        {(c, i) => (
          <View testID={`command-${c().id}`} role="menuitem" accessibilityLabel={c().name} accessibilityState={{ selected: i() === props.selected }} onPress={() => props.onRun(c())} onMouseEnter={() => props.onHover(i())}
            style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: dense() ? 32 : 44, paddingHorizontal: dense() ? 10 : 14, borderRadius: dense() ? 12 : 22, backgroundColor: i() === props.selected ? colors.wash : undefined }}>
            <T t="row" lines={1} style={{ flexShrink: 0, maxWidth: 200 }}>{`/${c().name}`}</T>
            <T t="subh" c={colors.muted} lines={1} style={{ flex: 1 }}>{c().detail}</T>
          </View>
        )}
      </Each>
      <If when={!props.items.length}><T t="subh" c={colors.muted} style={{ paddingHorizontal: 14, paddingVertical: 10 }}>{L("No matching commands", "没有匹配的指令")}</T></If>
      <View testID="manage-commands" role="button" accessibilityLabel={L("Manage commands", "管理指令")} onPress={props.onManage} hoverStyle={hovered()} style={{ minHeight: dense() ? 32 : 44, justifyContent: "center", paddingHorizontal: dense() ? 10 : 14, marginTop: 1, borderRadius: dense() ? 12 : 22 }}>
        <RowLine /><T t="row" c={colors.muted}>{L("Manage…", "管理…")}</T>
      </View>
    </View>
  );
}
