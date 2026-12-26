// 知识库: the pages Noob works by (preferences, project facts, experience, rules, past decisions), listed by title,
// searchable in titles and text, with last-change diffs, revert, usage by tasks, version history and safe editing.
import { cleanup, computed, effect, Scroll, signal, Text, untracked, View, windowSize } from "nsh";
import { Input as BaseInput } from "nsh/base";
import type { Desk, Route } from "../desk";
import { everyLabel, RULE_PREFIXES } from "../hub";
import { L, lang } from "../i18n";
import {
  ageLabel, describeLastChange, type Doc, type Draft, drafts, EDITABLE, editDiffSummary, editorPlaceholder,
  entryDiffLines, FOUND_MAX, type Found, groupHint, groupKnowledge, type HistoryEntry, isDirty, knowledgeOf,
  type KnowledgeGroup, type KnowledgeItem, lastChangeHeadline, linesOnlyIn, paperBlocks, parsePrecedent, placeOf, plainLine, readOnlyNote, setDraft,
  splitHeading, tasksOf, titleOf, wholeTitle, why,
} from "../knowledge";
import { shortGitHubRefs } from "../message";
import { near } from "./search";
import { giveUp, Problem, stateText } from "../parts";
import {
  alpha, Badge, BarButton, Button, colors, corner, dense, Diff, Dot, fieldFocus, float, focusRing, Group, H,
  Icon, type IconName, ListColumn, ListGroup, ListRow, mono, Nothing, Para, raise, Row, RowLine, Screen,
  SearchField, showAlert, T, TaskMark, V,
} from "../ui";

/** Names the app knows by itself: a project's for what was learned in it, the question of a closed card where an older server sends no `title`. */
export const fileNames = (d: Desk) => computed(() => new Map<string, string>([
  ...d.projects.list().flatMap((c) => [`memory/experience/${c.slug}.md`, `knowledge/${c.slug}.md`].map((path): [string, string] => [path, c.name || c.slug])),
  ...d.hub.events().filter((e) => e.kind === "decision" && e.ref).map((e): [string, string] => [
    `decisions/closed/${e.ref}.md`,
    plainLine(e.text.split("\n").find((l) => l.trim() && !/(?:needs you to merge|需要你点合并)$/.test(l)) ?? ""),
  ]),
]));

/** As many rows of a long list are drawn at once; of what a search found, so that both kinds are in sight. */
const PAGE = 50, FIRST_FOUND = 10;
function useKnowledgeList(d: Desk) {
  const store = knowledgeOf(d.hub);
  const names = fileNames(d);
  // a list that could not be read must not look empty
  const groups = () => (store.lists() ? groupKnowledge(store.lists()!, names()).filter((g) => !store.error() || g.items.length || g.older.length) : []);
  const unsaved = () => Object.entries(drafts()).filter(([, x]) => isDirty(x)).map(([path]) => path);
  const words = () => store.searched().toLowerCase().split(/\s+/).filter(Boolean);
  const isOpen = (key: string) => store.unfolded().includes(key);
  const drawn = signal<Record<string, number>>({});
  const room = (key: string) => drawn()[key] ?? (key === "found" || key === "settled" ? FIRST_FOUND : PAGE);
  const older = (g: KnowledgeGroup) => g.older.slice(0, room(g.key));
  const more = (key: string) => drawn.update((n) => ({ ...n, [key]: room(key) + PAGE }));
  effect(() => { store.searched(); untracked(() => drawn.update(({ found: _, settled: __, ...rest }) => rest)); });
  const hits = () => (store.found() ?? []).slice(0, room("found"));
  /** Settled decisions whose question has every word: the server's search leaves them out, their questions are here already. */
  const settled = computed(() => {
    const g = words().length ? groupKnowledge({ "decisions/closed/": store.lists()?.["decisions/closed/"] ?? [] }, names()).find((x) => x.key === "decisions") : undefined;
    return g ? { ...g, key: "settled", items: [], older: [...g.items, ...g.older].filter((it) => words().every((w) => it.title.toLowerCase().includes(w))) } : undefined;
  });
  void store.load();
  return { store, names, groups, unsaved, words, isOpen, older, more, settled, hits };
}
type KnowledgeModel = ReturnType<typeof useKnowledgeList>;
const moreLabel = (left: number) => { const n = Math.min(PAGE, left); return L(`Show ${n} more`, `再看 ${n} 个`); };
const nothingFound = () => L("Nothing found. Of past decisions only the questions are searched.", "没有找到。以前的决定只按问题来找。");
const olderLabel = (g: KnowledgeGroup, open: boolean) => (open ? L("Hide older", "收起") : g.key === "decisions" ? L(`${g.older.length} older`, "更早的") : L(`${g.older.length} put away`, "归档的"));

/** A matching line with the searched words highlighted. */
function Marked(props: { text: string; words: string[] }) {
  const parts = () => {
    const ws = props.words.filter(Boolean);
    if (!ws.length) return [props.text];
    return props.text.split(new RegExp(`(${ws.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "gi"));
  };
  return (
    <Text style={{ fontSize: dense() ? 12.5 : 15, lineHeight: dense() ? 18 : 20, color: colors.muted, numberOfLines: 2 }}>
      <Each of={parts()}>
        {(p, i) => <Text style={i() % 2 ? { color: colors.text, fontWeight: "600", backgroundColor: alpha(colors.text, 0.1) } : {}}>{p()}</Text>}
      </Each>
    </Text>
  );
}

/** One search hit row, used on both phone cards and the desktop list column. */
function FoundRow(props: { desk: Desk; file: Found; words: string[]; title: string; group: string; list?: boolean }) {
  const d = props.desk;
  const route = (): Route => ({ name: "doc", path: props.file.path });
  const selected = () => !!props.list && d.selected(route());
  /** One line that has the words. A heading only says the file's name again. */
  const line = () => near(shortGitHubRefs(props.file.lines.filter((l) => !/^\s*#\s/.test(l) && l !== props.title).join("\n")), props.words);
  return (
    <View
      role="button"
      testID={`found-${props.file.path}`}
      accessibilityLabel={`${props.title}${props.group ? `${L(", ", "，")}${props.group}` : ""}`}
      accessibilityState={props.list ? { selected: selected() } : undefined}
      onPress={() => d.pick(route())}
      hoverStyle={selected() ? undefined : props.list ? { backgroundColor: colors.codeFill } : { backgroundColor: colors.codeFill }}
      activeStyle={{ backgroundColor: props.list ? colors.selected : colors.wash }}
      focusStyle={focusRing(props.list ? -2 : -3)}
      style={props.list
        ? { gap: 3, paddingHorizontal: 10, paddingVertical: 8, borderRadius: corner.item, borderCurve: "continuous", backgroundColor: selected() ? colors.selected : "transparent", cursor: "default" }
        : { gap: 3, minHeight: 60, paddingHorizontal: 16, paddingVertical: 11 }}
    >
      <If when={!props.list}><RowLine inset={16} /></If>
      <H gap={8} style={{ alignItems: "baseline" }}>
        <T t={props.list ? "row" : "head"} w={600} lines={2} style={{ flex: 1 }}>{props.title}</T>
        <If when={props.group}><T t="subh" c={colors.muted} lines={1} style={{ flexShrink: 0 }}>{props.group}</T></If>
      </H>
      <If when={line()}><Marked text={line()} words={props.words} /></If>
    </View>
  );
}

// ---------------------------------------------------------------- phone list (P-Docs)

/** Featured stacked card for the owner's own preferences / principles on a phone. */
function OwnerCard(props: { desk: Desk; title: string; item: { path: string; title: string; updated?: string }; lines: string[] }) {
  const d = props.desk;
  return (
    <View style={{ position: "relative", marginBottom: 8 }}>
      <View style={{ position: "absolute", left: 14, right: 14, bottom: -6, height: 26, borderBottomLeftRadius: 22, borderBottomRightRadius: 22, borderCurve: "continuous", ...raise(), opacity: 0.78, pointerEvents: "none" }} />
      <View
        role="button"
        testID={`file-${props.item.path}`}
        accessibilityLabel={`${props.title}${L(": ", "：")}${props.item.title}`}
        onPress={() => d.pick({ name: "doc", path: props.item.path })}
        activeStyle={{ opacity: 0.85 }}
        focusStyle={focusRing()}
        style={{ borderRadius: corner.card, borderCurve: "continuous", paddingHorizontal: 16, paddingTop: 15, paddingBottom: 18, gap: 11, ...raise() }}
      >
        <H gap={8}>
          <T t="subh" w={600} c={colors.muted} style={{ flex: 1 }}>{props.title}</T>
          <If when={props.lines.length}><T t="subh" c={colors.muted} lines={1} style={{ flexShrink: 1 }}>{props.item.title}</T></If>
          <View style={{ marginRight: -4, opacity: 0.7 }}><Icon name="chevron" size={16} weight={2.4} tint={colors.muted} /></View>
        </H>
        <If when={props.lines.length} else={
          <V gap={2}>
            <T t="title3" w={600}>{props.item.title}</T>
            <If when={props.item.updated}><T t="subh" c={colors.muted}>{ageLabel(props.item.updated)}</T></If>
          </V>
        }>
          <V gap={10}>
            <Each of={props.lines}>{(line) => <T t="title3" w={600} lines={2}>{line()}</T>}</Each>
          </V>
        </If>
      </View>
    </View>
  );
}

export function KnowledgePage(props: { desk: Desk }) {
  const d = props.desk;
  const m = useKnowledgeList(d), { store, names, groups, unsaved, words, isOpen } = m;
  const row = (it: () => KnowledgeItem, w?: number) => <Row testID={`file-${it().path}`} title={it().title} w={w} lines={2} trail={ageLabel(it().updated)} go onPress={() => d.pick({ name: "doc", path: it().path })} />;
  const Older = (p: { g: KnowledgeGroup }) => (
    <>
      <Each of={m.older(p.g)} key={(it) => it.path}>{(it) => row(it)}</Each>
      <If when={m.older(p.g).length < p.g.older.length}><Row testID={`more-${p.g.key}`} title={moreLabel(p.g.older.length - m.older(p.g).length)} c={colors.muted} trail={String(p.g.older.length)} onPress={() => m.more(p.g.key)} /></If>
    </>
  );
  const ownerGroup = () => groups().find((g) => g.key === "owner");
  const restGroups = () => groups().filter((g) => g.key !== "owner");
  const firstOwner = () => ownerGroup()?.items[0];
  effect(() => {
    const first = firstOwner();
    if (first && !d.wide()) void store.loadOwnerPreview(first);
  });
  const ownerLines = () => {
    const first = firstOwner(), p = store.ownerPreview();
    return first && p?.path === first.path ? p.lines : [];
  };
  return (
    <Screen testID="knowledge" head="large" title={L("Knowledge", "知识库")} sub={L("What Noob goes by, and you can edit it too", "Noob 做事的依据，你也可以直接改")} gap={18}>
      <V gap={8}>
        <SearchField
          testID="knowledge-search"
          value={store.query()}
          onChange={store.query.set}
          onSubmit={() => void store.search(store.query().trim())}
          onClear={() => { store.query.set(""); void store.search(""); }}
          placeholder={L("Search memory, projects and rules", "搜索记忆、项目知识和规则")}
          clearLabel={L("Clear search", "清除搜索")}
          loading={store.searching()}
          hint={store.query().trim() !== store.searched()}
        />
        <Problem testID="search-error" text={store.searchError()} />
      </V>
      <If when={store.found()} else={
        <>
          <If when={unsaved().length}>
            <Group testID="unsaved" title={L("Not saved yet", "还没保存")}>
              <Each of={unsaved()} key={(p) => p}>
                {(p) => (
                  <Row
                    testID={`unsaved-${p()}`}
                    icon="pencil"
                    iconTint={colors.warn}
                    title={placeOf(p(), store.lists(), names()).title}
                    sub={placeOf(p(), store.lists(), names()).group}
                    go
                    onPress={() => d.pick({ name: "doc", path: p() })}
                  />
                )}
              </Each>
            </Group>
          </If>
          <Problem testID="knowledge-error" text={store.error() && L(`Not everything could be read: ${store.error()}`, `有内容没读出来：${store.error()}`)} again={store.load} />
          <If when={store.lists()} else={<T t="subh" c={colors.muted} style={{ paddingHorizontal: 16 }}>{L("Loading…", "读取中…")}</T>}>
            <If when={ownerGroup()}>
              {(og) => (
                <View testID="group-owner" style={{ gap: 12 }}>
                  <If when={og().items.length} else={
                    <Group title={og().title}>
                      <Para line={false}><T t="subh" c={colors.muted}>{og().loading ? L("Loading…", "读取中…") : L("Nothing yet.", "还没有内容。")}</T></Para>
                    </Group>
                  }>
                    <OwnerCard desk={d} title={og().title} item={og().items[0]!} lines={ownerLines()} />
                    <If when={og().items.length > 1}>
                      <Group>
                        <Each of={og().items.slice(1)} key={(it) => it.path}>{(it) => row(it, 600)}</Each>
                      </Group>
                    </If>
                  </If>
                </View>
              )}
            </If>
            <Each of={restGroups()} key={(g) => g.key}>
              {(g) => (
                <Group testID={`group-${g().key}`} title={g().title} trailing={g().key === "policies" ? L("Only you", "只有你能改") : undefined}>
                  <Each of={g().items} key={(it) => it.path}>{(it) => row(it, 600)}</Each>
                  <If when={!g().items.length && !g().older.length}>
                    <Para line={false}><T t="subh" c={colors.muted}>{g().loading ? L("Loading…", "读取中…") : L("Nothing yet.", "还没有内容。")}</T></Para>
                  </If>
                  <If when={g().older.length}>
                    <Row
                      testID={`older-${g().key}`}
                      title={olderLabel(g(), isOpen(g().key))}
                      c={colors.muted}
                      trail={!isOpen(g().key) && lang() === "zh" ? String(g().older.length) : undefined}
                      end={<Icon name={isOpen(g().key) ? "chevron-up" : "chevron-down"} size={16} weight={2.2} tint={colors.muted} />}
                      onPress={() => store.toggle(g().key)}
                    />
                    <If when={isOpen(g().key)}><Older g={g()} /></If>
                  </If>
                </Group>
              )}
            </Each>
          </If>
        </>
      }>
        <If when={store.found()!.length || !m.settled()?.older.length}><Group
          testID="found"
          title={L(`Files with “${store.searched()}”`, `包含「${store.searched()}」的文件`)}
          trailing={String(store.found()!.length)}
          foot={(store.found()?.length ?? 0) >= FOUND_MAX ? L(`Only the ${FOUND_MAX} with the most matches. Add a word to narrow it down.`, `只列出匹配最多的 ${FOUND_MAX} 个，再加一个词可以缩小范围。`) : undefined}
        >
          <If when={store.found()!.length} else={
            <Para line={false}><T t="subh" c={colors.muted}>{nothingFound()}</T></Para>
          }>
            <Each of={m.hits()} key={(f) => f.path}>
              {(f) => {
                const p = () => placeOf(f().path, store.lists(), names());
                return <FoundRow desk={d} file={f()} words={words()} title={p().title} group={p().group} />;
              }}
            </Each>
            <If when={m.hits().length < store.found()!.length}><Row testID="more-found" title={moreLabel(store.found()!.length - m.hits().length)} c={colors.muted} onPress={() => m.more("found")} /></If>
          </If>
        </Group></If>
        <If when={m.settled()?.older.length}>
          <Group testID="found-decisions" title={m.settled()!.title} trailing={String(m.settled()!.older.length)}><Older g={m.settled()!} /></Group>
        </If>
      </If>
    </Screen>
  );
}

// ---------------------------------------------------------------- desktop middle column (M-Docs)

export function KnowledgeList(props: { desk: Desk }) {
  const d = props.desk;
  const m = useKnowledgeList(d), { store, names, groups, unsaved, words, isOpen } = m;
  const row = (it: () => KnowledgeItem, w = 600) => <ListRow testID={`file-${it().path}`} title={it().title} w={w} lines={2} trail={ageLabel(it().updated)} selected={d.selected({ name: "doc", path: it().path })} onPress={() => d.pick({ name: "doc", path: it().path })} />;
  const Older = (p: { g: KnowledgeGroup }) => (
    <>
      <Each of={m.older(p.g)} key={(it) => it.path}>{(it) => row(it, 500)}</Each>
      <If when={m.older(p.g).length < p.g.older.length}><ListRow testID={`more-${p.g.key}`} title={moreLabel(p.g.older.length - m.older(p.g).length)} w={400} c={colors.muted} trail={String(p.g.older.length)} onPress={() => m.more(p.g.key)} /></If>
    </>
  );
  return (
    <ListColumn
      testID="knowledge-list"
      title={L("Knowledge", "知识库")}
      big={L("What Noob remembers", "Noob 记得的事")}
      sub={L("It adds to this as it works, and you can edit it too", "它会边做边补充，你也可以直接改")}
    >
      <V gap={6} style={{ paddingHorizontal: 10 }}>
        <SearchField
          testID="knowledge-search"
          value={store.query()}
          onChange={store.query.set}
          onSubmit={() => void store.search(store.query().trim())}
          onClear={() => { store.query.set(""); void store.search(""); }}
          placeholder={L("Search memory, projects and rules", "搜索记忆、项目知识和规则")}
          clearLabel={L("Clear search", "清除搜索")}
          loading={store.searching()}
          hint={store.query().trim() !== store.searched()}
        />
        <Problem testID="search-error" text={store.searchError()} />
      </V>
      <If when={store.found()} else={
        <>
          <If when={unsaved().length}>
            <ListGroup testID="unsaved" title={L("Not saved yet", "还没保存")}>
              <Each of={unsaved()} key={(p) => p}>
                {(p) => (
                  <ListRow
                    testID={`unsaved-${p()}`}
                    icon="pencil"
                    iconTint={colors.warn}
                    title={placeOf(p(), store.lists(), names()).title}
                    sub={placeOf(p(), store.lists(), names()).group}
                    onPress={() => d.pick({ name: "doc", path: p() })}
                  />
                )}
              </Each>
            </ListGroup>
          </If>
          <If when={store.error()}>
            <View style={{ paddingHorizontal: 10 }}>
              <Problem testID="knowledge-error" text={L(`Not everything could be read: ${store.error()}`, `有内容没读出来：${store.error()}`)} again={store.load} />
            </View>
          </If>
          <If when={store.lists()} else={<T t="subh" c={colors.muted} style={{ paddingHorizontal: 10 }}>{L("Loading…", "读取中…")}</T>}>
            <Each of={groups()} key={(g) => g.key}>
              {(g) => (
                <ListGroup testID={`group-${g().key}`} title={g().title} trailing={g().key === "policies" ? L("Only you", "只有你能改") : undefined}>
                  <Each of={g().items} key={(it) => it.path}>{(it) => row(it)}</Each>
                  <If when={!g().items.length && !g().older.length}>
                    <T t="subh" c={colors.muted} style={{ paddingHorizontal: 10, paddingVertical: 4 }}>{g().loading ? L("Loading…", "读取中…") : L("Nothing yet.", "还没有内容。")}</T>
                  </If>
                  <If when={g().older.length}>
                    <ListRow
                      testID={`older-${g().key}`}
                      title={olderLabel(g(), isOpen(g().key))}
                      w={400}
                      c={colors.muted}
                      trail={!isOpen(g().key) && lang() === "zh" ? String(g().older.length) : undefined}
                      end={<Icon name={isOpen(g().key) ? "chevron-up" : "chevron-down"} size={14} weight={2.2} tint={colors.muted} />}
                      onPress={() => store.toggle(g().key)}
                    />
                    <If when={isOpen(g().key)}><Older g={g()} /></If>
                  </If>
                </ListGroup>
              )}
            </Each>
          </If>
        </>
      }>
        <If when={store.found()!.length || !m.settled()?.older.length}><ListGroup
          testID="found"
          title={L(`Files with “${store.searched()}”`, `包含「${store.searched()}」的文件`)}
          trailing={String(store.found()!.length)}
        >
          <If when={(store.found()?.length ?? 0) >= FOUND_MAX}>
            <T t="cap" c={colors.muted} style={{ paddingHorizontal: 10, paddingBottom: 4 }}>
              {L(`Only the ${FOUND_MAX} with the most matches. Add a word to narrow it down.`, `只列出匹配最多的 ${FOUND_MAX} 个，再加一个词可以缩小范围。`)}
            </T>
          </If>
          <If when={store.found()!.length} else={
            <T t="subh" c={colors.muted} style={{ paddingHorizontal: 10, paddingVertical: 4 }}>
              {nothingFound()}
            </T>
          }>
            <Each of={m.hits()} key={(f) => f.path}>
              {(f) => {
                const p = () => placeOf(f().path, store.lists(), names());
                return <FoundRow desk={d} file={f()} words={words()} title={p().title} group={p().group} list />;
              }}
            </Each>
            <If when={m.hits().length < store.found()!.length}><ListRow testID="more-found" title={moreLabel(store.found()!.length - m.hits().length)} w={400} c={colors.muted} onPress={() => m.more("found")} /></If>
          </If>
        </ListGroup></If>
        <If when={m.settled()?.older.length}>
          <ListGroup testID="found-decisions" title={m.settled()!.title} trailing={String(m.settled()!.older.length)}><Older g={m.settled()!} /></ListGroup>
        </If>
      </If>
    </ListColumn>
  );
}

/** What the last column opens with in a window: the first listed file (the owner's preferences first). */
export function firstKnowledge(d: Desk): Route | null {
  const store = knowledgeOf(d.hub), lists = store.lists();
  if (!lists) return null;
  const groups = groupKnowledge(lists);
  for (const g of groups) {
    if (g.items[0]) return { name: "doc", path: g.items[0].path };
    if (g.loading && !store.error()) return null; // what is still being read comes before what was put away
  }
  for (const g of groups) if (g.older[0]) return { name: "doc", path: g.older[0].path };
  return null;
}

/** The last column while nothing is picked yet, or when the knowledge store is empty. */
export function KnowledgeNone(props: { desk: Desk }) {
  const store = knowledgeOf(props.desk.hub), reading = () => !store.error() && RULE_PREFIXES.some((p) => !store.lists()?.[p]);
  return (
    <View testID="knowledge-none" style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: colors.window }}>
      <If when={!reading()} else={<T t="subh" c={colors.muted}>{L("Loading…", "读取中…")}</T>}>
        <Nothing
          icon="knowledge"
          title={L("No knowledge yet", "还没有知识文件")}
          text={L("Notes, project facts and rules appear here as Noob works.", "Noob 边做边学，它的记录和规则会出现在这里。")}
        />
      </If>
    </View>
  );
}

// ---------------------------------------------------------------- one document (P-Doc / M-Docs / M-DocEdit)

/** How many versions the history lists. */
const VERSIONS = 15;
type ContextItem = { id: string; icon: IconName; title: string; sub: string; onPress: () => void };

export function DocPage(props: { desk: Desk; path: string }) {
  const d = props.desk;
  const store = knowledgeOf(d.hub);
  const doc = signal<Doc | null>(null);
  const error = signal("");
  const history = signal<HistoryEntry[] | null>(null), historyError = signal("");
  const draft = () => drafts()[props.path];
  const dirty = () => isDirty(draft());
  const editable = () => EDITABLE.test(props.path);
  const saving = signal(false);
  const reverting = signal(false);
  const problem = signal("");
  /** A save was refused because the file changed, and it has not been read again yet. */
  const stale = signal(false);
  const justSaved = signal(false);
  const historyOpen = signal(false);
  const openVersionDiff = signal<number | null>(null);
  const usedAll = signal(false);

  let alive = true, histSeq = 0;
  cleanup(() => {
    alive = false;
    const x = untracked(draft);
    if (x && !isDirty(x)) setDraft(props.path, null);
  });

  const names = fileNames(d), place = () => placeOf(props.path, store.lists(), names());
  const fileMeta = () => place().file;

  const read = async (): Promise<Doc | string> => {
    const r = await d.hub.api("GET", `/api/files/read?path=${encodeURIComponent(props.path)}`);
    if (r.ok && typeof r.data.content === "string") {
      return { content: r.data.content, version: Number(r.data.version) || 0, updated: r.data.updated as string | undefined };
    }
    return r.status !== 404 ? why(r) : editable() ? { content: "", version: 0 } : L("This file no longer exists.", "这个文件已经不在了。");
  };

  const loadHistory = async () => {
    const mine = ++histSeq;
    const r = await d.hub.api("GET", `/api/files/history?path=${encodeURIComponent(props.path)}&limit=${VERSIONS + 1}&content=1`); // one more: the oldest shown is compared with it
    if (!alive || mine !== histSeq) return;
    // 404 / 403 on an older server means "not there yet": stay quiet and hide the section
    history.set(r.ok && Array.isArray(r.data.history) ? (r.data.history as HistoryEntry[]) : null);
    historyError.set(r.ok || r.status === 404 || r.status === 403 ? "" : L(`Earlier versions could not be read: ${why(r)}`, `以前的版本没读出来：${why(r)}`));
  };

  const edit = () => {
    justSaved.set(false);
    d.settings.toast.dismiss();
    setDraft(props.path, { text: doc()!.content, base: doc()!.content, from: doc()! });
  };
  const settle = (now: Doc) => {
    doc.set(now);
    stale.set(false);
    setDraft(props.path, null);
    store.notifySaved(props.path, now);
    void loadHistory();
  };
  // saved by this page after it was left: opened again meanwhile, it shows what was saved
  effect(() => {
    const s = store.saved(), now = untracked(doc);
    if (s?.path === props.path && now && s.doc.version > now.version) untracked(() => { doc.set(s.doc); void loadHistory(); });
  });
  const rebase = (x: Draft, now: Doc) => {
    if (x.text === now.content) { settle(now); return; } // an earlier save arrived though its answer did not
    stale.set(false);
    doc.set(now);
    setDraft(props.path, { ...x, from: now });
  };

  const load = async () => {
    error.set("");
    const now = await read(), x = untracked(draft);
    if (!alive) return;
    if (typeof now === "string") { error.set(now); return; }
    if (x && isDirty(x)) { rebase(x, now); if (now.version > 0) void loadHistory(); return; }
    if (x) setDraft(props.path, null);
    if (!now.version && props.path.startsWith("policies/")) { error.set(L("This file no longer exists.", "这个文件已经不在了。")); return; }
    doc.set(now);
    if (!now.version) edit();
    else void loadHistory();
  };

  const reload = async () => {
    problem.set("");
    const now = await read(), x = untracked(draft);
    if (!alive) return;
    if (typeof now === "string") problem.set(now);
    else if (x) rebase(x, now);
  };

  const save = async () => {
    const x = draft();
    if (!x || saving() || stale()) return;
    saving.set(true);
    problem.set("");
    const r = await d.hub.api("POST", "/api/files/write", { path: props.path, content: x.text, version: x.from.version });
    const now: Doc = { content: x.text, version: Number(r.data.version), updated: r.data.updated as string | undefined };
    if (!alive) { // the page was left: its draft and the list were not
      if (!r.ok) return d.settings.toast.show(L(`“${pageTitle()}” was not saved. What you typed is kept.`, `「${pageTitle()}」没有保存，你写的内容还在。`));
      const left = untracked(draft); // opened again meanwhile, more may stand in it
      if (left?.from.version === x.from.version) setDraft(props.path, left.text === x.text ? null : { ...left, base: x.text, from: now });
      return store.notifySaved(props.path, now);
    }
    saving.set(false);
    if (r.ok) {
      justSaved.set(true);
      settle(now);
    } else if (r.status === 409) {
      stale.set(true);
    } else {
      problem.set(why(r));
    }
  };

  const cancel = async () => {
    if (dirty() && !(await giveUp())) return;
    stale.set(false);
    problem.set("");
    setDraft(props.path, null);
    if (!doc()?.version) d.back();
  };

  const confirmRevert = async (target: HistoryEntry, isLastChange: boolean) => {
    if (reverting()) return;
    const res = await showAlert({
      title: isLastChange ? L("Undo the last change?", "撤掉这次修改？") : L(`Restore v${target.version}?`, `回到 v${target.version}？`),
      description: isLastChange
        ? L("The file goes back to the previous version. The current version stays in history.", "文件会回到上一版，现在这一版会留在历史里。")
        : L(`The file goes back to v${target.version}. The current version stays in history.`, `文件会回到 v${target.version}，现在这一版会留在历史里。`),
      actions: [
        { id: "cancel", label: L("Cancel", "取消"), role: "cancel" },
        { id: "revert", label: isLastChange ? L("Undo", "撤掉") : L("Restore", "回到这一版"), role: "destructive" },
      ],
    });
    if (res.action !== "revert" || !alive) return;
    reverting.set(true);
    justSaved.set(false);
    // the server takes back whatever is there now: only what stood here when it was asked for may go
    const live = await read();
    if (!alive) return;
    if (typeof live === "string" || live.version !== doc()!.version) {
      reverting.set(false);
      if (typeof live !== "string") settle(live);
      d.settings.toast.show(typeof live === "string" ? live : isLastChange ? L("Not undone: the file changed meanwhile and now reads as shown", "没有撤掉：文件刚被改过，现在是这样") : L("Not restored: the file changed meanwhile and now reads as shown", "没有恢复：文件刚被改过，现在是这样"));
      return;
    }
    const body = target.seq > 0 ? { path: props.path, seq: target.seq } : { path: props.path, version: target.version };
    const r = await d.hub.api("POST", "/api/files/revert", body);
    if (!alive) return;
    reverting.set(false);
    if (!r.ok) {
      d.settings.toast.show(why(r));
      return;
    }
    const now = await read();
    if (!alive) return;
    if (typeof now !== "string") {
      doc.set(now);
      store.notifySaved(props.path, now);
    }
    void loadHistory();
    d.settings.toast.show(isLastChange ? L("Undid the last change", "已撤掉上次修改") : L(`Restored v${target.version}`, `已回到 v${target.version}`));
  };

  // Load the document; lazily ensure settings are available on preference pages to show the `learn` automation schedule.
  void load();
  if (props.path === "memory/preferences.md" && !untracked(d.settings.view)) d.settings.load();

  const isDecision = props.path.startsWith("decisions/closed/");
  const card = () => (isDecision && doc() ? parsePrecedent(doc()!.content) : null);
  const split = () => splitHeading(doc()?.content ?? "");
  // the list's name for it, which tells it from its likes, until the text says another
  const pageTitle = () => { const line = isDecision ? null : split().heading; return line && line !== fileMeta()?.title ? titleOf(props.path, line, names()) : place().title; };
  const paper = () => paperBlocks(split().text);
  const lastChange = () => describeLastChange(history() ?? []);
  const previewDiff = () => {
    const x = draft();
    if (!x || !isDirty(x) || !x.text.trim()) return null;
    return editDiffSummary(x.from.content, x.text);
  };
  /** What changed on the server while editing (shown after Reload on conflict). */
  const serverDiff = (): { title: string; lines: string[]; kind: "add" | "del" | "note" }[] | null => {
    const x = draft();
    if (!x || x.from.content === x.base) return null;
    const all: { title: string; lines: string[]; kind: "add" | "del" | "note" }[] = [
      { title: L("Added", "新增的行"), lines: linesOnlyIn(x.from.content, x.base), kind: "add" },
      { title: L("Removed", "去掉的行"), lines: linesOnlyIn(x.base, x.from.content), kind: "del" },
    ];
    const parts = all.filter((p) => p.lines.length);
    return parts.length ? parts : [{ title: L("Only blank lines or the order of lines.", "只有空行或行的顺序变了。"), lines: [], kind: "note" }];
  };

  const tasks = tasksOf(d.hub), taskLookup = tasks.find;
  effect(() => { const ids = [card()?.task, ...usedTasks()].filter((x) => !!x) as string[]; if (ids.length) tasks.want(ids); });

  /** Real sources that add to or use this page: automations, projects, tasks, rules. */
  const contextItems = (): ContextItem[] => {
    const out: ContextItem[] = [];
    if (props.path === "memory/preferences.md") {
      const learn = d.settings.view()?.effective.routines.find((r) => r.name === "learn");
      if (learn) {
        out.push({
          id: "learn",
          icon: "automation",
          title: learn.desc || L("Learn your preferences from your AI conversations", "从你和 AI 的对话里学习你的偏好"),
          sub: learn.enabled ? L(`${everyLabel(learn.every)} · adds to this page`, `${everyLabel(learn.every)} 补充这一页`) : L("Turned off", "已关闭"),
          onPress: () => d.open({ name: "automation", id: learn.name }),
        });
      }
    }
    if (props.path.startsWith("knowledge/")) {
      const slug = props.path.slice("knowledge/".length).replace(/(?:\/.*|\.md)$/i, "");
      const proj = d.projects.list().find((c) => c.slug === slug);
      if (proj) {
        out.push({
          id: `project-${proj.slug}`,
          icon: "project",
          title: proj.name,
          sub: L("Read first when working on this project", "做这个项目时先查这一页"),
          onPress: () => d.openProject(proj.slug),
        });
      }
    }
    const lc = lastChange();
    if (lc?.latest.task && lc.latest.task !== card()?.task) {
      const tid = lc.latest.task;
      out.push({
        id: `from-${tid}`,
        icon: "check",
        title: taskLookup(tid)?.title ?? tid,
        sub: L("The last change came from this task", "最后一次修改来自这个任务"),
        onPress: () => d.open({ name: "task", id: tid }),
      });
    }
    if (props.path === "policies/autonomy.md") {
      out.push({
        id: "permissions",
        icon: "shield",
        title: L("Permissions", "权限"),
        sub: L("How far Noob goes on its own", "Noob 自己能做到哪一步"),
        onPress: () => d.openSettings("permissions"),
      });
    }
    return out;
  };

  // the ones with a name first: a bare number says nothing
  const usedTasks = () => { const ids = fileMeta()?.used ?? [], known = (id: string) => !!taskLookup(id); return [...ids.filter(known), ...ids.filter((id) => !known(id))]; };
  const visibleUsed = () => (usedAll() ? usedTasks() : usedTasks().slice(0, 5));
  const hint = () => groupHint(props.path);

  // ---- edit mode bottom bar (shared by desktop and phone)
  const editFoot = () => {
    const inner = (
      <V testID="doc-bar" gap={10}>
        <If when={stale() || serverDiff()}>
          <V testID="doc-changed" gap={8} style={{ paddingBottom: 10, borderBottomWidth: 0.75, borderBottomColor: colors.line }}>
            <H gap={8} style={{ alignItems: "flex-start" }}>
              <View style={{ marginTop: 2 }}><Icon name="warning" size={16} weight={2} tint={colors.warn} /></View>
              <T t="subh" style={{ flex: 1 }}>
                {stale()
                  ? L("Not saved: this file changed while you were editing. What you typed is still here.", "没有保存：你编辑的时候，这个文件被改过了。你写的内容都还在。")
                  : L("This changed in the file meanwhile. Copy what you want to keep into your text: saving replaces the whole file with it.", "这期间文件里改了下面这些。要保留的请抄进你的文本，保存会用它替换整个文件。")}
              </T>
            </H>
            <If when={!stale()} else={
              <H><Button testID="doc-reload" size="sm" label={L("Show what changed", "看看改了什么")} onPress={() => void reload()} /></H>
            }>
              <Scroll style={{ flexGrow: 0, maxHeight: 132, borderRadius: corner.field, backgroundColor: colors.codeFill }}>
                <V testID="doc-diff" gap={8} style={{ paddingHorizontal: 12, paddingVertical: 8 }}>
                  <Each of={serverDiff() ?? []}>
                    {(x) => (
                      <V gap={2}>
                        <T t="cap" w={600} c={x().kind === "add" ? colors.up : x().kind === "del" ? colors.down : colors.muted}>{x().title}</T>
                        <If when={x().lines.length}>
                          <T t="subh" select>{x().lines.join("\n")}</T>
                        </If>
                      </V>
                    )}
                  </Each>
                </V>
              </Scroll>
            </If>
          </V>
        </If>
        <H gap={8}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <If when={problem()} else={
              <If when={!draft()?.text.trim()} else={
                <If when={dirty()} else={
                  <T testID="doc-state" t="subh" c={colors.muted} lines={1}>{L("No changes yet", "还没有改动")}</T>
                }>
                  <H gap={8}>
                    <Dot c={colors.warn} size={8} />
                    <T testID="doc-state" t="subh" w={600} lines={1}>{L("Not saved yet", "还没保存")}</T>
                    <If when={previewDiff()}>
                      <T t="subh" c={colors.muted} num lines={1} style={{ flex: 1 }}>{previewDiff()!.label}</T>
                    </If>
                  </H>
                </If>
              }>
                <H gap={8}>
                  <Dot c={colors.warn} size={8} />
                  <T testID="doc-state" t="subh" w={600} c={colors.warn} lines={1} style={{ flex: 1 }}>{L("A file can’t be empty", "文件不能是空的")}</T>
                </H>
              </If>
            }>
              <T testID="doc-state" t="subh" c={colors.warn}>{L(`Not saved: ${problem()}`, `没有保存：${problem()}`)}</T>
            </If>
          </View>
          <Button testID="doc-cancel" variant="secondary" label={L("Cancel", "取消")} disabled={saving()} onPress={() => void cancel()} />
          <Button testID="doc-save" variant="primary" label={L("Save", "保存")} loading={saving()} disabled={!dirty() || !draft()?.text.trim() || stale()} onPress={() => void save()} />
        </H>
      </V>
    );
    return d.wide() ? inner : (
      <View style={{ borderRadius: corner.card, borderCurve: "continuous", paddingHorizontal: 14, paddingVertical: 12, ...float(true) }}>{inner}</View>
    );
  };

  const subLine = () => {
    const cur = doc(), at = ageLabel(cur?.updated ?? fileMeta()?.updated);
    if (cur && !cur.version) return `${place().group} · ${L("new, created when you save", "新文件，保存后创建")}`;
    return isDecision ? at : [place().group, at && L(`updated ${at}`, `${at}更新`)].filter(Boolean).join(" · ");
  };

  return (
    <Screen
      testID="doc"
      head={draft() || isDecision || paper() ? "small" : "large"}
      width={620}
      gap={draft() ? 22 : dense() ? 28 : 24}
      title={isDecision ? L("Past decision", "以前的决定") : pageTitle()}
      sub={subLine()}
      actions={
        <>
          <If when={editable() && doc() && !draft()}>
            <If when={d.wide()} else={<BarButton testID="doc-edit" text={L("Edit", "编辑")} label={L("Edit", "编辑")} onPress={edit} />}>
              <Button testID="doc-edit" size="sm" icon="pencil" label={L("Edit", "编辑")} onPress={edit} />
            </If>
          </If>
          <If when={d.wide() && !draft()}><BarButton primary icon="compose" text={L("Hand over a job", "交代一件事")} label={L("Hand over a job", "交代一件事")} onPress={() => d.ask()} /></If>
        </>
      }
      foot={draft() ? editFoot() : undefined}
    >
      <If when={!!draft()} else={
        <If when={doc()} else={
          <If when={error()} else={<T t="subh" c={colors.muted}>{L("Loading…", "读取中…")}</T>}>
            <Problem testID="doc-error" text={error()} again={load} />
          </If>
        }>
          {/* Main document content */}
          <If when={!isDecision && wholeTitle(split().heading ?? "")}><T testID="doc-whole" t="subh" c={colors.muted} select>{wholeTitle(split().heading ?? "")}</T></If>
          <If when={card()} else={
            <If when={split().text.trim()} else={<T t="subh" c={colors.faint}>{L("This file is empty.", "这个文件是空的。")}</T>}>
              <If when={paper()} else={<View testID="doc-text">{d.rich(split().text, true)}</View>}>
                {(blocks) => (
                  <V testID="doc-text" gap={dense() ? 22 : 24} style={{ paddingTop: dense() ? 8 : 10 }}>
                    <Each of={blocks()}>
                      {(b) => (
                        <If when={b().kind === "h2"} else={
                          <Text style={{ fontSize: 28, lineHeight: dense() ? 42 : 40, fontWeight: "700", letterSpacing: -0.4, color: colors.text, userSelect: "text" }}>
                            <Each of={(b() as { kind: "p"; segs: { code: boolean; text: string }[] }).segs}>
                              {(seg) => seg().code
                                ? <Text style={{ fontFamily: mono, fontSize: 22, fontWeight: "500", letterSpacing: 0, backgroundColor: colors.codeFill }}>{` ${seg().text} `}</Text>
                                : <Text>{seg().text}</Text>}
                            </Each>
                          </Text>
                        }>
                          <T t="head" c={colors.muted} header style={{ marginTop: 6, marginBottom: -14 }}>
                            {(b() as { kind: "h2"; text: string }).text}
                          </T>
                        </If>
                      )}
                    </Each>
                  </V>
                )}
              </If>
            </If>
          }>
            {(c) => (
              <V gap={20}>
                <T w={700} select style={{ fontSize: dense() ? 32 : 28, lineHeight: dense() ? 42 : 36, letterSpacing: -0.5 }}>{c().question}</T>
                <If when={c().context}>
                  <View>{d.rich(c().context!)}</View>
                </If>
                <Group testID="precedent" title={L("Answer", "答复")}>
                  <If when={!c().answer.includes("\n")} else={
                    <Para line={false}>
                      <V gap={6}>
                        {d.rich(c().answer)}
                        <If when={c().by}><T t="foot" c={colors.muted}>{c().by}</T></If>
                      </V>
                    </Para>
                  }>
                    <Row
                      lead={<Icon name="check" size={dense() ? 18 : 20} weight={2.4} tint={colors.text} />}
                      title={shortGitHubRefs(c().answer)}
                      w={700}
                      sub={c().by || undefined}
                      lines={0}
                      subLines={0}
                    />
                  </If>
                  <If when={c().recommended}>
                    <Row
                      lead={<View style={{ width: dense() ? 18 : 20 }} />}
                      title={shortGitHubRefs(c().recommended!)}
                      w={400}
                      c={colors.muted}
                      trail={L("Noob’s suggestion", "Noob 当时的建议")}
                      lines={0}
                    />
                  </If>
                </Group>
                <Each of={c().parts}>
                  {(p) => (
                    <Group title={p().title}>
                      <Para line={false}>{d.rich(p().text)}</Para>
                    </Group>
                  )}
                </Each>
                <If when={c().task}>
                  <Group>
                    <Row
                      icon="layers"
                      title={taskLookup(c().task!)?.title ?? c().task!}
                      sub={L("The task that asked", "提出这个问题的任务")}
                      go
                      onPress={() => d.open({ name: "task", id: c().task! })}
                    />
                  </Group>
                </If>
              </V>
            )}
          </If>

          {/* Last change + diff + revert (omitted on single-version read-only precedents whose Answer card already records who decided) */}
          <If when={!card() || (history()?.length ?? 0) > 1 ? lastChange() : null}>
            {(lc) => {
              const sub = () => [
                ageLabel(lc().latest.ts),
                lc().latest.by !== "owner" ? lc().latest.by : "",
              ].filter(Boolean).join(" · ");
              return (
                <Group
                  testID="doc-last-change"
                  title={L("Last change", "最后一次修改")}
                  foot={!contextItems().length && !usedTasks().length && editable() ? hint() : undefined}
                >
                  <Row
                    icon={lc().latest.by === "owner" ? "pencil" : "noob"}
                    title={lastChangeHeadline(lc())}
                    w={600}
                    sub={sub() || undefined}
                    subLines={2}
                    end={
                      <If when={editable() && lc().prev && !lc().prev!.deleted}>
                        <Button testID="doc-revert" size="sm" label={L("Undo", "撤掉")} loading={reverting()} onPress={() => void confirmRevert(lc().prev!, true)} />
                      </If>
                    }
                  />
                  <If when={lc().diff && lc().diff!.lines.length}>
                    <View testID="doc-last-diff" style={{ paddingHorizontal: dense() ? 14 : 16, paddingBottom: dense() ? 12 : 14 }}>
                      <Diff lines={lc().diff!.lines} />
                    </View>
                  </If>
                </Group>
              );
            }}
          </If>

          {/* Who adds to it & related links */}
          <If when={contextItems().length}>
            <Group testID="doc-context" foot={!usedTasks().length ? hint() : undefined}>
              <Each of={contextItems()} key={(x) => x.id}>
                {(x) => <Row icon={x().icon} title={x().title} sub={x().sub} go onPress={x().onPress} />}
              </Each>
            </Group>
          </If>

          {/* Tasks that had this page to read (`used`) */}
          <If when={usedTasks().length}>
            <Group testID="doc-used" title={L("Read by tasks", "读过这一页的任务")} trailing={String(usedTasks().length)} foot={hint() || undefined}>
              <Each of={visibleUsed()} key={(id) => id}>
                {(id) => {
                  const t = () => taskLookup(id());
                  return (
                    <Row
                      testID={`used-${id()}`}
                      lead={<If when={t()} else={<Icon name="layers" size={dense() ? 18 : 21} tint={colors.muted} />}>{(x) => <TaskMark state={x().state} label={stateText(x().state)} />}</If>}
                      title={t()?.title ?? id()}
                      trail={t()?.updated ? ageLabel(t()!.updated) : undefined}
                      go
                      onPress={() => d.open({ name: "task", id: id() })}
                    />
                  );
                }}
              </Each>
              <If when={usedTasks().length > 5}>
                <Row
                  title={usedAll() ? L("Show fewer", "收起") : L(`Show all ${usedTasks().length}`, `展开全部 ${usedTasks().length} 个`)}
                  c={colors.muted}
                  end={<Icon name={usedAll() ? "chevron-up" : "chevron-down"} size={dense() ? 14 : 16} weight={2.2} tint={colors.muted} />}
                  onPress={() => usedAll.set(!usedAll())}
                />
              </If>
            </Group>
          </If>

          {/* Version history */}
          <Problem testID="doc-history-error" text={historyError()} again={loadHistory} />
          <If when={(history()?.length ?? 0) > 1}>
            <Group testID="doc-history">
              <Row
                testID="doc-history-toggle"
                icon="history"
                title={L("Version history", "版本历史")}
                trail={history()!.length > VERSIONS ? L(`Latest ${VERSIONS} versions`, `最近 ${VERSIONS} 个版本`) : L(`${history()!.length} versions`, `${history()!.length} 个版本`)}
                end={<Icon name={historyOpen() ? "chevron-up" : "chevron-down"} size={dense() ? 14 : 16} weight={2.2} tint={colors.muted} />}
                onPress={() => historyOpen.set(!historyOpen())}
              />
              <If when={historyOpen()}>
                <Each of={history()!.slice(0, VERSIONS)} key={(e) => `${e.seq}-${e.version}`}>
                  {(entry, idx) => {
                    const older = () => history()![idx() + 1] ?? null;
                    const lines = () => entryDiffLines(entry(), older());
                    const expanded = () => openVersionDiff() === entry().version;
                    const who = () => (entry().by === "owner" ? L("You", "你") : entry().by || "Noob");
                    const meta = () => [who(), ageLabel(entry().ts), entry().task && (taskLookup(entry().task!)?.title ?? entry().task)].filter(Boolean).join(" · ");
                    return (
                      <View>
                        <Row
                          testID={`history-v${entry().version}`}
                          title={
                            <H gap={8}>
                              <T t="row" w={600} num>{`v${entry().version}`}</T>
                              <If when={idx() === 0}><Badge label={L("Current", "在用")} size="sm" /></If>
                              <If when={entry().deleted}><Badge label={L("Deleted", "已删除")} size="sm" variant="warn" /></If>
                            </H>
                          }
                          sub={meta()}
                          end={
                            <H gap={dense() ? 6 : 12}>
                              <If when={lines()?.length}>
                                <Button
                                  testID={`history-diff-${entry().version}`}
                                  size="sm"
                                  variant="ghost"
                                  label={expanded() ? L("Hide", "收起") : L("Diff", "看改动")}
                                  onPress={() => openVersionDiff.set(expanded() ? null : entry().version)}
                                />
                              </If>
                              <If when={idx() > 0 && editable() && !entry().deleted}>
                                <Button
                                  testID={`history-revert-${entry().version}`}
                                  size="sm"
                                  label={L("Restore", "回到这一版")}
                                  disabled={reverting()}
                                  onPress={() => void confirmRevert(entry(), false)}
                                />
                              </If>
                            </H>
                          }
                        />
                        <If when={expanded() && lines()?.length}>
                          <View testID={`history-lines-${entry().version}`} style={{ paddingHorizontal: dense() ? 14 : 16, paddingBottom: dense() ? 12 : 14 }}>
                            <Diff lines={lines()!} />
                          </View>
                        </If>
                      </View>
                    );
                  }}
                </Each>
              </If>
            </Group>
          </If>

          {/* Read-only explanation or fallback group hint */}
          <If when={!editable() && readOnlyNote(props.path)}>
            <T testID="doc-readonly" t="subh" c={colors.muted}>{readOnlyNote(props.path)}</T>
          </If>
          <If when={editable() && !lastChange() && !contextItems().length && !usedTasks().length && hint()}>
            <T t="subh" c={colors.muted}>{hint()}</T>
          </If>
          <If when={justSaved()}>
            <H gap={6}>
              <Icon name="check" size={15} weight={2.2} tint={colors.muted} />
              <T t="subh" c={colors.muted}>{L("Saved — the next run will have it.", "已保存，下一次运行就会带上。")}</T>
            </H>
          </If>
        </If>
      }>
        {/* Edit mode (M-DocEdit / P-Doc edit) */}
        <V gap={8}>
          <T t="subh" w={500} c={colors.muted}>{L("Full text (Markdown)", "全文（Markdown）")}</T>
          <BaseInput
            multiline
            testID="doc-editor"
            accessibilityLabel={L("Full text (Markdown)", "全文（Markdown）")}
            value={draft()?.text ?? ""}
            disabled={saving()}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="off"
            placeholder={editorPlaceholder(props.path)}
            class="placeholder:text-faint"
            onChange={({ value }) => { const x = untracked(draft); if (x) setDraft(props.path, { ...x, text: value }); }}
            focusStyle={fieldFocus()}
            style={{
              ...raise(),
              borderRadius: dense() ? 18 : 20,
              borderCurve: "continuous",
              paddingHorizontal: dense() ? 24 : 16,
              paddingVertical: dense() ? 20 : 14,
              minHeight: dense() ? 280 : Math.max(220, windowSize().height - 380),
              color: colors.text,
              fontSize: 17,
              lineHeight: dense() ? 30 : 26,
            }}
          />
        </V>
        <If when={previewDiff()}>
          {(diff) => (
            <V testID="doc-preview" gap={8}>
              <H gap={8}>
                <T t="row" w={600} header style={{ flex: 1 }}>{L("Changes", "改了什么")}</T>
                <T t="subh" c={colors.muted} num>{diff().label}</T>
              </H>
              <If when={diff().lines.length} else={<T t="subh" c={colors.muted}>{diff().label}</T>}>
                <Diff testID="doc-preview-diff" lines={diff().lines} />
              </If>
            </V>
          )}
        </If>
      </If>
    </Screen>
  );
}
