// 知识库: the files Noob works by (what it knows about the owner, project facts, experience, rules, precedents): found, read
// and, where the owner may, edited (cloud/src/files.ts).
import { cleanup, computed, effect, keyboardFrame, safeArea, Scroll, signal, Text, untracked, View, windowSize } from "nsh";
import { AlertDialog } from "nsh/base";
import { type Desk, keepsWriting } from "../desk";
import { docTitle } from "../files";
import { type DataFile, dateTimeOf, dayLabel, groupRules, RULE_PREFIXES, stripFrontMatter } from "../hub";
import { L } from "../i18n";
import { ago, Block, Empty, failure, Head, Line, Page, TextArea } from "../parts";
import { alpha, Button, colors, corner, hovered, Icon, SearchField, size } from "../ui";

type Doc = { content: string; /** 0: there is no such file yet. */ version: number; updated?: string };
type Draft = { text: string; /** The file as it was when the editing began. */ base: string; /** The version a save replaces. */ from: Doc };
/** Text being edited, by path. It outlives its page, so leaving with unsaved text loses nothing. */
const drafts = signal<Record<string, Draft>>({});
keepsWriting(() => drafts.set({}));
const setDraft = (path: string, d: Draft | null) => drafts.update(({ [path]: _, ...rest }) => (d ? { ...rest, [path]: d } : rest));
const isDirty = (d?: Draft) => !!d && d.text !== d.from.content;
/** Moves with every save, so the list below the document reads the new dates. */
const saves = signal(0);

/** What the server lets the owner write: EDITABLE in cloud/src/files.ts. */
const EDITABLE = /^(?:policies|memory|knowledge)\/(?:[\p{L}\p{N}._-]+\/)*[\p{L}\p{N}._-]+\.md$/u;
/** Why a call failed. 403: a server from before the folder, the search or editing was there. */
const why = (r: { status: number; data?: Record<string, any> }) => failure({ ...r, status: r.status === 403 ? 404 : r.status });
/** One line of Markdown as plain text, for a title. */
const plain = (line: string) => line.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*`]/g, "");
const nameOf = (path: string) => path.split("/").pop()!.replace(/\.md$/i, "");
/** A file's name and group, as the groups below would list it. */
function placeOf(path: string): { title: string; group: string } {
  const pre = RULE_PREFIXES.find((p) => path.startsWith(p));
  const g = pre && groupRules({ [pre]: [{ path, size: 0 }] }).find((x) => x.items.length || x.older.length);
  return g ? { title: [...g.items, ...g.older][0]!.title, group: g.title } : { title: path, group: "" };
}

// ---------------------------------------------------------------- the list and the search

type Found = { path: string; count: number; lines: string[] };

/** A matching line with the searched words marked. */
function Marked(props: { text: string; words: string[] }) {
  // split on a group: every second part is a match
  const parts = () => props.text.split(new RegExp(`(${props.words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "gi"));
  return (
    <Text style={{ fontSize: 13, lineHeight: 19, color: colors.muted, numberOfLines: 2 }}>
      <Each of={parts()}>{(p, i) => <Text style={i() % 2 ? { color: colors.text, fontWeight: "600", backgroundColor: alpha(colors.text, 0.1) } : {}}>{p()}</Text>}</Each>
    </Text>
  );
}

function FoundFile(props: { file: Found; words: string[]; onPress: () => void }) {
  const place = () => placeOf(props.file.path);
  const more = () => props.file.count - props.file.lines.length;
  return (
    <View role="button" testID={`found-${props.file.path}`} accessibilityLabel={`${place().title}${L(", ", "，")}${place().group}`} onPress={props.onPress} hoverStyle={hovered()}
      style={{ gap: 3, paddingHorizontal: 10, paddingVertical: 10, marginHorizontal: -10, borderRadius: 10, borderCurve: "continuous" }}>
      <View style={{ flexDirection: "row", alignItems: "baseline", gap: 10 }}>
        <Text style={{ flex: 1, minWidth: 0, fontSize: 15, lineHeight: 21, fontWeight: "500", color: colors.text, numberOfLines: 1 }}>{place().title}</Text>
        <Text style={{ flexShrink: 0, fontSize: 12.5, color: colors.faint }}>{place().group}</Text>
      </View>
      {/* no line has it: the path does */}
      <Each of={props.file.lines.length ? props.file.lines : [props.file.path]}>{(l) => <Marked text={l().replace(/^(?:#+|[-*>]|\d+\.)\s+/, "")} words={props.words} />}</Each>
      <If when={more() > 0}><Text style={{ fontSize: 12.5, lineHeight: 18, color: colors.faint }}>{L(`${more()} more ${more() === 1 ? "line" : "lines"}`, `还有 ${more()} 行`)}</Text></If>
    </View>
  );
}

export function KnowledgePage(props: { desk: Desk }) {
  const d = props.desk;
  const lists = signal<Record<string, DataFile[]> | null>(null);
  const error = signal("");
  const load = async () => {
    const all = await Promise.all(RULE_PREFIXES.map((pre) => d.hub.api("GET", `/api/files/list?prefix=${encodeURIComponent(pre)}`)));
    const bad = all.find((r) => !r.ok);
    error.set(bad ? why(bad) : "");
    lists.set({ ...untracked(lists), ...Object.fromEntries(RULE_PREFIXES.flatMap((pre, i) => (all[i]!.ok ? [[pre, (all[i]!.data.files as DataFile[] | undefined) ?? []]] : []))) });
  };
  // a list that could not be read must not look empty
  const groups = () => (lists() ? groupRules(lists()!).filter((g) => !error() || g.items.length || g.older.length) : []);
  const unsaved = () => Object.entries(drafts()).filter(([, x]) => isDirty(x)).map(([path]) => path);
  /** Groups whose history is shown. */
  const unfolded = signal<string[]>([]);
  const isOpen = (key: string) => unfolded().includes(key);
  /** What a closed card asked, by its path, while its message is among those the app holds: the list itself only knows its id. */
  const asked = computed(() => new Map(d.hub.events().filter((e) => e.kind === "decision" && e.ref).map((e) => [
    // a merge card opens with a line that calls for the owner; the question is under it
    `decisions/closed/${e.ref}.md` as string, plain(e.text.split("\n").find((l) => l.trim() && !/(?:needs you to merge|需要你点合并)$/.test(l)) ?? ""),
  ])));

  const query = signal("");
  const searched = signal("");
  const words = () => searched().toLowerCase().split(/\s+/);
  const found = signal<Found[] | null>(null);
  const searching = signal(false);
  const searchError = signal("");
  let latest = 0;
  const search = async (q: string) => {
    const mine = ++latest;
    searchError.set("");
    if (!q) { searching.set(false); found.set(null); searched.set(""); return; }
    searching.set(true);
    const r = await d.hub.api("GET", `/api/files/search?q=${encodeURIComponent(q)}`);
    if (mine !== latest) return;
    searching.set(false);
    searched.set(r.ok ? q : "");
    found.set(r.ok ? ((r.data.files as Found[] | undefined) ?? []) : null);
    if (!r.ok) searchError.set(why(r));
  };
  effect(() => { saves(); untracked(() => { void load(); if (searched()) void search(searched()); }); });

  const open = (path: string) => d.open({ name: "doc", path });
  return (
    <Page testID="knowledge" wide={d.wide()}>
      <Head title={L("Knowledge", "知识库")} detail={L("What Noob goes by when it works. It adds to this as it learns, and you can edit it too.", "Noob 做事的依据。它会边做边补充，你也可以直接改。")} />
      <View style={{ gap: 8 }}>
        <SearchField testID="knowledge-search" value={query()} onChange={query.set} onSubmit={() => void search(query().trim())}
          onClear={() => { query.set(""); void search(""); }} placeholder={L("Search memory, projects and rules", "搜索记忆、项目知识和规则")} clearLabel={L("Clear search", "清除搜索")}
          loading={searching()} hint={query().trim() !== searched()} />
        <If when={searchError()}><Text testID="search-error" style={{ fontSize: 14, lineHeight: 20, color: colors.danger }}>{searchError()}</Text></If>
      </View>
      <If when={found()} else={
        <>
          <If when={unsaved().length}>
            <Block testID="unsaved" title={L("Not saved yet", "还没保存")}>
              <View><Each of={unsaved()} key={(p) => p}>{(p) => <Line testID={`unsaved-${p()}`} title={placeOf(p()).title} detail={p()} mark={<Icon name="pencil" size={15} tint={colors.warn} />} onPress={() => open(p())} />}</Each></View>
            </Block>
          </If>
          <If when={error()}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
              <Text testID="knowledge-error" style={{ flexShrink: 1, fontSize: 14, lineHeight: 20, color: colors.danger }}>{L(`Not everything could be read: ${error()}`, `有内容没读到：${error()}`)}</Text>
              <Button size="sm" label={L("Try again", "重试")} onPress={() => void load()} />
            </View>
          </If>
          <If when={lists()} else={<Empty text={L("Loading…", "读取中…")} />}>
            <Each of={groups()} key={(g) => g.key}>
              {(g) => (
                <Block testID={`group-${g().key}`} title={g().title}
                  hint={g().key === "policies" ? L("What Noob may do alone and what waits for you. Noob can’t change these files by itself; only you can.", "哪些事 Noob 可以自己做，哪些要等你。Noob 自己改不了这些文件，只有你能改。") : g().hint}
                  aside={<If when={g().older.length}>
                    <Button size="sm" variant="ghost" testID={`older-${g().key}`} label={isOpen(g().key) ? L("Hide", "收起") : g().items.length ? L(`${g().older.length} older`, `更早的 ${g().older.length} 项`) : L(`Show ${g().older.length}`, `展开 ${g().older.length} 项`)}
                      onPress={() => unfolded.update((u) => (u.includes(g().key) ? u.filter((k) => k !== g().key) : [...u, g().key]))} />
                  </If>}>
                  <If when={g().items.length || isOpen(g().key)} else={<If when={!g().older.length}><Empty text={L("Nothing yet.", "还没有内容。")} /></If>}>
                    <View>
                      <Each of={[...g().items, ...(isOpen(g().key) ? g().older : [])]} key={(it) => it.path}>
                        {(it) => <Line testID={`file-${it().path}`} title={asked().get(it().path) || it().title} detail={asked().get(it().path) && it().title} end={it().detail && dayLabel(it().detail)} onPress={() => open(it().path)} />}
                      </Each>
                    </View>
                  </If>
                </Block>
              )}
            </Each>
          </If>
        </>
      }>
        <Block testID="found" title={L(`Files with “${searched()}”`, `包含“${searched()}”的文件`)} count={found()?.length}>
          <If when={found()?.length} else={<Empty text={L("Nothing found. Precedents are not searched: look through them in the list.", "没有找到。决策先例不在搜索范围内，请到列表里看。")} />}>
            <View><Each of={found()!} key={(f) => f.path}>{(f) => <FoundFile file={f()} words={words()} onPress={() => open(f().path)} />}</Each></View>
          </If>
        </Block>
      </If>
    </Page>
  );
}

// ---------------------------------------------------------------- one document

/** How the primary writes that the judge turned a question down (sendBack in src/decisions.ts). */
const SENT_BACK = /^SENT BACK by judge: /;
/** A closed card, as the primary files it (closeDecision in src/decisions.ts): the question, the answer with what was said
 *  about it, then its other parts by heading. Null when the file does not have both. */
function precedent(content: string): { question: string; answer: string; by: string; parts: { title: string; text: string }[] } | null {
  const meta: Record<string, string> = {};
  for (const l of (/^---\r?\n([\s\S]*?)\r?\n---/.exec(content)?.[1] ?? "").split("\n")) { const i = l.indexOf(":"); if (i > 0) meta[l.slice(0, i).trim()] = l.slice(i + 1).trim(); }
  const { question, answer } = meta;
  if (!question || !answer) return null;
  const skipped = meta.ignored === "yes";
  const body = stripFrontMatter(content), at = body.search(/^## Answer/m), said = body.slice(at).replace(/^.*\n/, "").trim();
  // the front matter holds the answer on one line; after a correction the text still has the first one
  const flat = (x: string) => `${x.replace(/\s+/g, " ").trim()} `, same = at >= 0 && (skipped || flat(said).startsWith(flat(answer)));
  // a bare letter means nothing without its option
  const picked = /^[a-z]$/i.test(answer) && (meta.options ?? "").split(" | ").find((o) => new RegExp(`^\\s*${answer}\\b`, "i").test(o));
  const who = skipped ? "" : /^owner/.test(meta.answered_by ?? "") ? L("You decided", "你决定的") : SENT_BACK.test(answer) ? L("Noob sent it back without asking you", "Noob 没有问你，直接退回了") : meta.answered_by === "judge" ? L("Noob decided, from your earlier answers", "Noob 按你以前的答复定的") : L("Closed automatically", "自动关闭的");
  return {
    question: plain(question),
    answer: skipped ? L("You set this aside without choosing, so Noob decided by itself.", "你跳过了这张卡，没有选，由 Noob 自己判断。")
      : picked ? `${picked}\n\n${same ? said.slice(answer.length).trim() : ""}` : (same ? said : answer).replace(SENT_BACK, ""),
    by: [who, meta.answered && dateTimeOf(meta.answered)].filter(Boolean).join(" · "),
    parts: (same ? body.slice(0, at) : body).split(/^## (?=(?:Context|Options)$|(?:Answer|Owner)\b)/m).flatMap((part, i) => {
      const [head, ...lines] = i ? part.split("\n") : ["", part], text = lines.join("\n").trim();
      return text ? [{ text, title: head === "Context" ? L("Background", "背景") : head === "Options" ? L("Options", "选项") : /^Answer/.test(head!) ? L("The answer at the time", "当时的答复") : head ? L("Changed to", "后来改成") : L("Details", "详情") }] : [];
    }),
  };
}

const readOnly = (path: string) =>
  path.startsWith("decisions/") ? L("Read-only: a record of what was settled. To change your mind, tell Noob in the conversation.", "只读：这是当时定下的记录。想改主意，在对话里告诉 Noob。")
    : path.startsWith("agents/") ? L("Read-only: old notes, kept for reference.", "只读：以前的笔记，留着备查。")
      : path.startsWith("reports/") ? "" : L("This file can only be read here.", "这个文件在这里只能看。");
const placeholder = (path: string) => (path.startsWith("knowledge/")
  ? L(`# ${nameOf(path)}\n\nWhat Noob should know when it works on this project, one fact a line:\n- Where the code is, how it is built and released\n- What was agreed, and what to stay away from\n- What went wrong before`, `# ${nameOf(path)}\n\n做这个项目时 Noob 该知道的事，一行一条：\n- 代码在哪，怎么构建和发布\n- 已经定下的约定，不能碰的地方\n- 以前踩过的坑`)
  : L("What Noob should remember, one line each:\n- Reports start with the conclusion\n- No releases on Friday afternoons", "希望 Noob 记住的事，一行一条：\n- 报告先说结论\n- 周五下午不发版"));
/** The lines of `a` that `b` does not have. */
const linesOnlyIn = (a: string, b: string) => { const has = new Set(b.split("\n")); return a.split("\n").filter((l) => l.trim() && !has.has(l)); };

export function DocPage(props: { desk: Desk; path: string }) {
  const d = props.desk;
  const doc = signal<Doc | null>(null);
  const error = signal("");
  const draft = () => drafts()[props.path];
  const dirty = () => isDirty(draft());
  const editable = () => EDITABLE.test(props.path);
  const saving = signal(false);
  const problem = signal("");
  /** A save was refused because the file changed, and it has not been read again yet. */
  const stale = signal(false);

  const read = async (): Promise<Doc | string> => {
    const r = await d.hub.api("GET", `/api/files/read?path=${encodeURIComponent(props.path)}`);
    if (r.ok && typeof r.data.content === "string") return { content: r.data.content, version: Number(r.data.version) || 0, updated: r.data.updated };
    return r.status !== 404 ? why(r) : editable() ? { content: "", version: 0 } : L("This file no longer exists.", "这个文件已经不在了。");
  };
  const edit = () => setDraft(props.path, { text: doc()!.content, base: doc()!.content, from: doc()! });
  /** The file holds what the editor held. */
  const settle = (now: Doc) => { doc.set(now); stale.set(false); setDraft(props.path, null); saves.update((n) => n + 1); };
  /** The draft goes on from the file as it is now: the next save replaces that version, knowingly. */
  const rebase = (x: Draft, now: Doc) => {
    if (x.text === now.content) return settle(now); // an earlier save arrived though its answer did not
    stale.set(false);
    doc.set(now);
    setDraft(props.path, { ...x, from: now });
  };
  const load = async () => {
    error.set("");
    const now = await read(), x = untracked(draft);
    if (typeof now === "string") { error.set(now); return; }
    if (x && isDirty(x)) { rebase(x, now); return; }
    if (x) setDraft(props.path, null); // nothing typed: the page was left before it had loaded
    if (!now.version && props.path.startsWith("policies/")) { error.set(L("This file no longer exists.", "这个文件已经不在了。")); return; }
    doc.set(now);
    if (!now.version) edit();
  };
  const reload = async () => {
    problem.set("");
    const now = await read(), x = untracked(draft);
    if (typeof now === "string") problem.set(now);
    else if (x) rebase(x, now);
  };
  const save = async () => {
    const x = draft();
    if (!x || saving()) return;
    saving.set(true);
    problem.set("");
    const r = await d.hub.api("POST", "/api/files/write", { path: props.path, content: x.text, version: x.from.version });
    saving.set(false);
    if (r.ok) settle({ content: x.text, version: Number(r.data.version), updated: r.data.updated });
    else if (r.status === 409) stale.set(true);
    else problem.set(why(r));
  };
  const cancel = async () => {
    if (dirty()) {
      const r = await AlertDialog.show({
        title: L("Discard what you typed?", "放弃你写的内容？"),
        description: L("The file stays as it is.", "文件保持原样。"),
        actions: [{ id: "keep", label: L("Keep editing", "继续编辑"), role: "cancel" }, { id: "discard", label: L("Discard", "放弃"), role: "destructive" }],
      });
      if (r.action !== "discard") return;
    }
    stale.set(false);
    problem.set("");
    setDraft(props.path, null);
    if (!doc()?.version) d.back();
  };
  void load();
  cleanup(() => { const x = untracked(draft); if (x && !isDirty(x)) setDraft(props.path, null); });

  const card = () => (props.path.startsWith("decisions/closed/") && doc() ? precedent(doc()!.content) : null);
  const body = () => stripFrontMatter(doc()?.content ?? "").trim();
  /** The heading the document opens with: it is the page's title, so the text goes on after it. */
  const heading = () => (/^#\s/.test(body()) ? docTitle(body()) : null);
  const text = () => (heading() ? body().replace(/^.*\n?/, "") : body());
  /** What changed in the file since the editing began. */
  const diff = () => {
    const x = draft();
    if (!x || x.from.content === x.base) return null;
    const parts = [{ title: L("Added", "新增的行"), lines: linesOnlyIn(x.from.content, x.base) }, { title: L("Removed", "去掉的行"), lines: linesOnlyIn(x.base, x.from.content) }].filter((p) => p.lines.length);
    return parts.length ? parts : [{ title: L("Only blank lines or the order of lines.", "只有空行或行的顺序变了。"), lines: [] }];
  };
  const gutter = () => (d.wide() ? 32 : 16);
  return (
    <View style={{ flex: 1, paddingBottom: keyboardFrame().height }}>
      <Page testID="doc" wide={d.wide()}>
        <View style={{ gap: 6 }}>
          <Head title={card()?.question ?? heading() ?? nameOf(props.path)}
            detail={[props.path, doc() && (doc()!.version ? doc()!.updated && L(`changed ${ago(doc()!.updated)}`, `${ago(doc()!.updated)}更新`) : L("new, created when you save", "新文件，保存后创建"))].filter(Boolean).join(" · ")}
            aside={<If when={editable() && doc() && !draft()}><Button testID="doc-edit" icon="pencil" label={L("Edit", "编辑")} onPress={edit} /></If>} />
          <If when={doc() && !editable() && readOnly(props.path)}><Text testID="doc-readonly" style={{ fontSize: 13, lineHeight: 19, color: colors.faint }}>{readOnly(props.path)}</Text></If>
        </View>
        <If when={!!draft()} else={
          <If when={doc()} else={
            <If when={error()} else={<Empty text={L("Loading…", "读取中…")} />}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                <Text testID="doc-error" style={{ flexShrink: 1, fontSize: 14, lineHeight: 20, color: colors.danger }}>{error()}</Text>
                <Button size="sm" label={L("Try again", "重试")} onPress={() => void load()} />
              </View>
            </If>
          }>
            <If when={card()} else={
              <If when={text().trim()} else={<Empty text={L("This file is empty.", "这个文件是空的。")} />}><View testID="doc-text">{d.rich(text())}</View></If>
            }>
              {(c) => (
                <>
                  <Block testID="precedent" title={L("Answer", "答复")} hint={c().by}>{d.rich(c().answer)}</Block>
                  <Each of={c().parts}>{(p) => <Block title={p().title}>{d.rich(p().text)}</Block>}</Each>
                </>
              )}
            </If>
          </If>
        }>
          <TextArea testID="doc-editor" label={L("Full text (Markdown)", "全文（Markdown）")} value={draft()?.text ?? ""} disabled={saving()} placeholder={placeholder(props.path)} minHeight={Math.max(220, windowSize().height - 278)}
            onChange={(v) => { const x = untracked(draft); if (x) setDraft(props.path, { ...x, text: v }); }} />
        </If>
      </Page>
      {/* the actions stay in reach however long the text is, over the keyboard too */}
      <If when={!!draft()}>
        <View testID="doc-bar" style={{ borderTopWidth: 0.5, borderTopColor: colors.border, paddingHorizontal: gutter(), paddingTop: 10, paddingBottom: keyboardFrame().height > 0 ? 10 : Math.max(10, safeArea().bottom) }}>
          <View style={{ width: "100%", maxWidth: size.column, alignSelf: "center", gap: 10 }}>
            <If when={stale() || diff()}>
              <View testID="doc-changed" style={{ gap: 8 }}>
                <Text style={{ fontSize: 14, lineHeight: 20, color: colors.text }}>
                  {stale() ? L("Not saved: this file changed while you were editing. What you typed is still here.", "没有保存：你编辑的时候，这个文件被改过了。你写的内容都还在。")
                    : L("This changed in the file meanwhile. Copy what you want to keep into your text: saving replaces the whole file with it.", "这期间文件里改了下面这些。要保留的请抄进你的文本，保存会用它替换整个文件。")}
                </Text>
                <If when={!stale()} else={<View style={{ flexDirection: "row" }}><Button testID="doc-reload" size="sm" label={L("Show what changed", "看看改了什么")} onPress={() => void reload()} /></View>}>
                  <Scroll style={{ flexGrow: 0, maxHeight: 132, borderRadius: corner.field, backgroundColor: alpha(colors.text, 0.05) }}>
                    <View testID="doc-diff" style={{ gap: 8, paddingHorizontal: 12, paddingVertical: 8 }}>
                      <Each of={diff() ?? []}>
                        {(x) => (
                          <View>
                            <Text style={{ fontSize: 12.5, lineHeight: 20, color: colors.muted }}>{x().title}</Text>
                            <Text style={{ fontSize: 13.5, lineHeight: 20, color: colors.text, userSelect: "text" }}>{x().lines.join("\n")}</Text>
                          </View>
                        )}
                      </Each>
                    </View>
                  </Scroll>
                </If>
              </View>
            </If>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Text testID="doc-state" style={{ flex: 1, minWidth: 0, fontSize: 13, lineHeight: 18, color: problem() ? colors.danger : colors.muted }}>
                {problem() ? L(`Not saved: ${problem()}`, `没有保存：${problem()}`) : dirty() ? (draft()?.text.trim() ? L("Not saved yet", "还没保存") : L("A file can’t be empty", "文件不能是空的")) : ""}
              </Text>
              <Button testID="doc-cancel" variant="ghost" label={L("Cancel", "取消")} disabled={saving()} onPress={() => void cancel()} />
              <Button testID="doc-save" variant="primary" label={L("Save", "保存")} loading={saving()} disabled={!dirty() || !draft()?.text.trim()} onPress={() => void save()} />
            </View>
          </View>
        </View>
      </If>
    </View>
  );
}
