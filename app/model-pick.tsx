// The caller supplies the available models in order. Stars are a local view of that list, never a change to routing.
import { computed, signal, Storage, untracked, type ScrollRef, type ViewRef, windowSize } from "nsh";
import { boxModel, modelNow, pickBoxModel, pickModel } from "./connect";
import { canAsk, cliName } from "./hub";
import { L } from "./i18n";
import type { Hub } from "./look";
import { type Effort, type ModelChoice, findModel, isEffort } from "./models";
import { Button, colors, Panel, T, touch, V } from "./ui";
import { FavoriteRow, ModelEffort, ModelList, ModelRow, ModelSearch, ModelTrigger } from "./ui/model-picker";

const STAR_KEY = "hub.modelStars";
const stars = signal<string[]>([]);
let loaded: Promise<void> | undefined;
function loadStars() {
  return loaded ??= Storage.getItem(STAR_KEY).then((raw) => {
    const ids = JSON.parse(raw ?? "[]");
    if (Array.isArray(ids)) stars.set([...new Set<string>(ids.filter((id) => typeof id === "string"))]);
  }).catch(() => { /* A missing or unreadable list starts empty. */ });
}
// Quick successive moves must reach disk in the same order, even if one write stalls.
let writing = Promise.resolve();
function saveStars(ids: string[]) {
  stars.set(ids);
  writing = writing.then(() => Storage.setItem(STAR_KEY, JSON.stringify(ids))).catch(() => { /* Still kept for this session. */ });
}

const runner = (id: string) => id.split(":")[0];
const modelName = (c: ModelChoice) => runner(c.id) === "claude" && /^(Haiku|Sonnet|Opus|Fable)\b/i.test(c.name) ? `Claude ${c.name}` : c.name;
const family = (cli: string) => cli === "codex" ? "OpenAI" : cli === "claude" ? "Anthropic" : cli === "agy" ? "Google" : "";
const allLabel = () => L("All models", "全部模型");
const starLabel = () => L("Favorites", "收藏");

export const effortName = (level: Effort) => ({
  none: L("Off", "关闭"), minimal: L("Minimal", "最低"), low: L("Low", "低"), medium: L("Medium", "中"),
  high: L("High", "高"), xhigh: L("Extra high", "很高"), max: L("Max", "最大"), ultra: L("Ultra", "超高"), persistent: L("Persistent", "持续"),
})[level];

/** Keep the runner's default distinct from an explicit choice, even when they happen to match. */
export function EffortPick(props: { testID: string; choice: ModelChoice; compact?: boolean; onPick: (level?: Effort) => void }) {
  const options = computed(() => {
    const levels = props.choice.efforts?.filter(isEffort) ?? [];
    // A CLI's suggested level can be overridden for chat or jobs. Only a concrete variant pins its default.
    const base = props.choice.routeEffort ?? (props.choice.variants && props.choice.defaultEffort);
    const label = [L("Default", "默认"), base && levels.includes(base) ? effortName(base) : undefined].filter(Boolean).join(" · ");
    return [{ id: "default", label }, ...levels.map((id) => ({ id, label: effortName(id) }))];
  });
  const current = () => options().find((o) => o.id === props.choice.effort) ?? options()[0];
  return <If when={options().length > 1}>
    <ModelEffort testID={props.testID} title={L("Reasoning effort", "思考强度")} model={props.choice.name} compact={props.compact}
      options={options()} value={current().label} selected={current().id} onChange={(level) => props.onPick(isEffort(level) ? level : undefined)} />
  </If>;
}

type PickerOptions = {
  selected?: string;
  effort?: Effort;
  inherited?: ModelChoice;
  /** A settings row can expose the effort directly below the model. */
  separateEffort?: boolean;
  /** Marks the default, independent of the current selection. */
  defaultId?: string;
  compact?: boolean;
  prominent?: boolean;
  /** Overrides the trigger's text, e.g. an inherited model. */
  label?: string;
  title?: string;
  testID?: string;
  onReset?: () => void;
  resetLabel?: string;
};
type ModelPickerProps = PickerOptions & { choices: ModelChoice[]; onPick: (choice: ModelChoice) => void; chat?: boolean };

/** A choice scoped by its caller. The row for returning to an inherited value is optional. */
export function ModelPicker(props: ModelPickerProps) {
  const id = () => props.testID ?? "model";
  const open = signal(false), filter = signal("all"), query = signal(""), cursor = signal<string | undefined>(undefined);
  const edit = signal(false);
  const selected = computed(() => findModel(props.choices, props.selected, props.effort));
  const usual = computed(() => findModel(props.choices, props.defaultId)?.id ?? props.defaultId);
  const using = () => selected() ?? props.inherited;
  const name = () => props.label || selected()?.name || props.resetLabel || L("Choose model", "选择模型");
  const level = () => props.separateEffort ? undefined : using()?.effort;
  const named = (s: string) => level() ? `${s} · ${effortName(level()!)}` : s;
  // A short label must still distinguish e.g. 6.2 Astra from 6.3 Astra. Rows and accessibility keep the full name.
  const trigger = () => {
    const text = name(), width = windowSize().width;
    if (!(props.chat || props.compact) || width >= 480 || (width >= 360 && named(text).length <= 15)) return named(text);
    const short = (s: string) => s.replace(/^Gemini \d+(?:\.\d+)? (?=\S)/, "").replace(/^GPT-(?=\d)/, "");
    const suffix = short(text);
    const ambiguous = props.choices.some((other) => other.name !== text && short(other.name) === suffix);
    return named(ambiguous ? text.replace(/^(?:Gemini |GPT-)(?=\d)/, "") : suffix);
  };
  const providers = computed(() => [...new Set(props.choices.map((c) => runner(c.id)))]);
  const filters = computed(() => [
    { id: "all", label: allLabel(), cli: providers().length === 1 ? providers()[0] : undefined },
    { id: "favorites", label: starLabel(), favorite: true },
    ...(providers().length > 1 ? providers().map((cli) => ({ id: cli, cli, label: cliName(cli) })) : []),
  ]);
  const active = () => filters().find((f) => f.id === filter()) ?? filters()[0];
  const words = computed(() => query().trim().toLowerCase().split(/\s+/).filter(Boolean));
  // A favorite made before effort was separate can point to a different variant of the same model.
  const favorites = computed(() => [...new Set(stars().map((id) => findModel(props.choices, id)?.id ?? id))]);
  const toggleStar = (id: string) => {
    const ids = untracked(favorites);
    saveStars(ids.includes(id) ? ids.filter((s) => s !== id) : [...ids, id]);
  };
  const visible = computed(() => {
    if (!words().length && active().id === "favorites") {
      const choices = new Map(props.choices.map((c) => [c.id, c]));
      return favorites().flatMap((id) => choices.get(id) ?? []);
    }
    return props.choices.filter((c) => {
      const cli = runner(c.id);
      if (!words().length) return active().id === "all" || cli === active().id;
      const text = [c.id, c.name, cliName(cli), family(cli)].join(" ").toLowerCase();
      return words().every((word) => text.includes(word));
    });
  });
  const sortable = () => !words().length && active().id === "favorites" && visible().length > 1;
  const editing = () => edit() && sortable();
  const effortChoice = computed(() => {
    if (props.separateEffort || editing() || words().length) return;
    const choice = using();
    if (choice?.efforts?.length && visible().some((c) => c.id === choice.id)) return choice;
  });
  const detail = (c: ModelChoice) => {
    const cli = runner(c.id);
    if (!props.chat || (cli === "agy" && /^Claude\b/i.test(c.name))) return cliName(cli);
    return c.deep && (cli === "claude" || cli === "codex") ? L("Web search", "可搜索网页") : undefined;
  };
  const reset = () => props.onReset && !editing() && !words().length && (active().id === "all" || active().id === "favorites");
  const resetLabel = () => props.resetLabel ?? L("Use default", "使用默认模型");
  // The inheritance row joins keyboard navigation, but is never a model id or a favorite.
  const keys = computed(() => [...(reset() ? [""] : []), ...visible().map((c) => c.id)]);
  const here = computed(() => {
    const key = cursor() ?? (words().length ? undefined : selected()?.id);
    return key !== undefined && keys().includes(key) ? key : keys()[0];
  });
  const highlight = (id: string) => !touch && (!!words().length || cursor() !== undefined) && here() === id;
  const rows = new Map<string, ViewRef>();
  let list: ScrollRef | undefined;
  let reveal: string | undefined;
  const hold = (id: string, row: ViewRef) => {
    if (!row) return;
    rows.set(id, row);
    if (id === reveal) { reveal = undefined; row.reveal({ vertical: "nearest", animated: false }); }
  };
  const search = (s: string) => {
    edit.set(false); query.set(s); cursor.set(undefined);
    list?.scrollTo({ y: 0, animated: false });
  };
  const show = (tab: string) => { filter.set(tab); search(""); };
  const start = async () => {
    await loadStars();
    const current = selected();
    show(current && favorites().includes(current.id) ? "favorites" : "all");
    reveal = current?.id;
    open.set(true);
  };
  const move = (index: number, by: number) => {
    const source = visible()[index], target = visible()[index + by];
    if (!source || !target) return;
    // Leave favorites unavailable in this scope exactly where they were.
    const ids = [...untracked(favorites)], a = ids.indexOf(source.id), b = ids.indexOf(target.id);
    [ids[a], ids[b]] = [ids[b], ids[a]];
    saveStars(ids);
    requestAnimationFrame(() => rows.get(source.id)?.reveal({ vertical: "nearest", animated: false }));
  };
  const close = () => { open.set(false); rows.clear(); list = undefined; };
  const apply = (c: ModelChoice) => { close(); props.onPick(c); };
  const choose = (c?: ModelChoice) => { if (c) apply(selected()?.id === c.id ? selected()! : c); };
  const inherit = () => { close(); props.onReset?.(); };
  const submit = () => {
    if (editing()) return;
    if (here() === "") inherit();
    else choose(visible().find((c) => c.id === here()));
  };
  const step = (by: number) => {
    const ids = keys();
    if (editing() || !ids.length) return;
    const next = ids[(ids.indexOf(here()) + by + ids.length) % ids.length];
    cursor.set(next);
    rows.get(next)?.reveal({ vertical: "nearest", animated: false });
  };
  const height = () => {
    const n = props.choices.length + (props.onReset ? 1 : 0);
    return touch ? Math.min(420, Math.max(208, filters().length * 49, 42 + n * 62)) : Math.min(354, Math.max(176, filters().length * 39, 36 + n * 50));
  };
  return (
    <>
      <ModelTrigger testID={id()} label={L(`Model: ${named(name())}`, `模型：${named(name())}`)} name={trigger()} cli={runner(using()?.id ?? props.defaultId ?? "")}
        compact={props.compact || (props.chat && windowSize().width < 360)} prominent={props.prominent} open={open()} onPress={start} />
      <Panel testID={`${id()}-panel`} title={props.title ?? L("Choose model", "选择模型")} open={open()} onClose={close} width={456} bare fields
        foot={<V gap={9}>
          <If when={effortChoice()}>{(choice) =>
            <EffortPick testID={`${id()}-effort`} choice={choice()} onPick={(effort) => apply({ ...choice(), effort })} />
          }</If>
          <ModelSearch testID={`${id()}-search`} value={query()} placeholder={L("Find a model", "搜索模型或厂商")} clearLabel={L("Clear search", "清除搜索")}
            onChange={search} onSubmit={submit} step={step} />
        </V>}>
        <ModelList testID={id()} filters={filters()} active={words().length ? "" : active().id} onFilter={show}
          editLabel={sortable() ? editing() ? L("Done", "完成") : L("Edit", "编辑") : undefined}
          editTitle={editing() ? L("Done editing favorites", "完成收藏排序") : L("Edit favorites order", "编辑收藏顺序")}
          onEdit={() => { cursor.set(undefined); edit.set(!editing()); }}
          heading={words().length ? L("Search results", "搜索结果") : active().label} count={visible().length} listRef={(v) => (list = v)} height={height()}>
          <If when={reset()}>
            <ModelRow testID={`${id()}-reset`} name={resetLabel()} rowRef={(r) => hold("", r)} checked={!props.selected} highlighted={highlight("")} onPress={inherit} />
          </If>
          <Each of={visible()} key={(c) => c.id}>{(c, index) => {
            const starred = () => favorites().includes(c().id);
            return (
              <If when={editing()} else={
                <ModelRow testID={`${id()}-${c().id}`} rowRef={(r) => hold(c().id, r)}
                  name={modelName(c())} cli={runner(c().id)} detail={detail(c())} badge={c().id === usual() ? L("Default", "默认") : undefined}
                  checked={c().id === selected()?.id} highlighted={highlight(c().id)} onPress={() => choose(c())}
                  starred={starred()} onStar={() => toggleStar(c().id)}
                  starLabel={starred() ? L(`Remove ${c().name} from favorites`, `取消收藏 ${c().name}`) : L(`Favorite ${c().name}`, `收藏 ${c().name}`)} />
              }>
                <FavoriteRow testID={`${id()}-${c().id}`} rowRef={(r) => hold(c().id, r)} name={modelName(c())} cli={runner(c().id)}
                  first={!index()} last={index() === visible().length - 1} onMove={(by) => move(index(), by)}
                  up={L(`Move ${modelName(c())} up`, `上移 ${modelName(c())}`)} down={L(`Move ${modelName(c())} down`, `下移 ${modelName(c())}`)} />
              </If>
            );
          }}</Each>
          <If when={!visible().length && (!reset() || active().id === "favorites")}>
            <V gap={10} style={{ alignItems: "center", padding: 16 }}>
              <T t="subh" c={colors.muted} align="center">{words().length ? L("No matching models", "没有匹配的模型")
                : active().id === "favorites" ? L("Tap the star beside a model to save it here.", "点模型旁的星标，就能收藏到这里。") : L("No models available", "暂无可用模型")}</T>
              <If when={props.choices.length}><Button variant="ghost" label={allLabel()} testID={`${id()}-show-all`} onPress={() => show("all")} /></If>
            </V>
          </If>
        </ModelList>
      </Panel>
    </>
  );
}

/** The trigger always shows what will answer. In a project or task the check tells a pinned pick from inheritance. */
export function ModelPick(props: PickerOptions & { hub: Hub; box?: string; onPick?: (choice: ModelChoice) => void }) {
  const s = props.hub.status, all = () => canAsk(s()) ? s()!.chat! : [];
  const url = props.hub.cfg.url, main = () => modelNow(s());
  const pin = () => boxModel(s(), url, props.box);
  const pick = (c: ModelChoice) => props.box ? pickBoxModel(url, props.box, c) : pickModel(c);
  const reset = () => { if (props.box) pickBoxModel(url, props.box); };
  const title = () => props.box?.startsWith("task:") ? L("Task chat model", "任务对话模型") : L("Project chat model", "项目对话模型");
  return (
    <If when={all().length > 1 || all()[0]?.efforts?.length}>
      <ModelPicker {...props} choices={all()} chat
        testID={props.testID ?? "chat-model"} defaultId={props.defaultId ?? all()[0]?.id}
        title={props.title ?? (props.box ? title() : undefined)} label={props.label ?? (props.box && !pin() ? main()?.name : undefined)}
        inherited={props.box && !pin() ? main() : undefined} effort={props.effort ?? (props.box ? pin() : main())?.effort}
        selected={props.selected ?? (props.box ? pin()?.id : props.onReset ? undefined : main()?.id)} onPick={props.onPick ?? pick}
        onReset={props.onReset ?? (props.box ? reset : undefined)}
        resetLabel={props.resetLabel ?? (props.box ? L(`Follow main chat · ${main()?.name}`, `跟随主对话 · ${main()?.name}`) : undefined)} />
    </If>
  );
}
