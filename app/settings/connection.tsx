// Controls the Slack and Discord pages share.
import { cleanup, effect, openUrl, signal, type JSX, View } from "nsh";
import { keepsWriting } from "../desk";
import { type DiscordView, type SlackView, type SettingsView, areaClis, cliName, patches } from "../hub";
import { L } from "../i18n";
import { AGENT_CLIS, type ModelPatch, inheritedModel, isAgentCli, modelCatalog, modelChoice, resolveSelection } from "../models";
import { Dropdown, Field, RunnerPick } from "../parts";
import { Big, Button, colors, dense, H, Icon, Row, Segmented, Switch, T, touch, V } from "../ui";
import { openSecret, SecretEditor } from "./secrets";
import type { Settings } from "./store";
import { fleetLine, updateAllMachines } from "./version";

type Service = "slack" | "discord";
export type Wrap = (p: { title: string; hint?: string; children: JSX.Element }) => JSX.Element;

/** Each integration feeds a standing routine. Its old service-specific CLI pin precedes the area's backups. */
function watchOrder(view: SettingsView, id: Service) {
  const first = view.effective[id]?.rules.cli, own = areaClis(view, `${id}-watch`);
  return isAgentCli(first) ? [...new Set([first, ...(own ?? view.effective.clis ?? AGENT_CLIS)])] : own;
}

/** Sample only. A sent reply signs with the actual run's model, including after failover. */
export function watchModel(view: SettingsView, id: Service): string | undefined {
  const m = view.effective.models, area = `${id}-watch`;
  const cli = (watchOrder(view, id) ?? view.effective.clis ?? AGENT_CLIS)[0];
  if (!m || !isAgentCli(cli) || m.fixed?.includes(cli)) return;
  const model = m.areas[area]?.[cli] ?? inheritedModel(m, cli, area);
  const effort = m.efforts?.[m.areas[area]?.[cli] ? area : "general"]?.[cli];
  if (cli === "agy" && model && effort) return resolveSelection(modelCatalog(m), `agy:${model}`, effort)?.model ?? model;
  return model && cli === "claude" ? modelChoice(`claude:${model}`).name : model ?? undefined;
}

function WatchModels(props: { st: Settings; id: Service; view: SlackView | DiscordView }) {
  const st = props.st, id = props.id, area = `${id}-watch`;
  const pin = () => props.view.rules.cli;
  const save = (patch: Record<string, unknown>) => {
    // Keep a pin on model-only edits. An explicit order (including reset) replaces it in the same save.
    const replace = isAgentCli(pin()) && (patch as ModelPatch).clis?.areas?.[area] !== undefined;
    return st.save(replace ? { ...patch, ...patches[id]({ cli: "auto" }) } : patch);
  };
  return <Row title={L("Task models", "任务模型")} lines={2}
    sub={isAgentCli(pin()) ? L(`${cliName(pin()!)} first`, `优先用 ${cliName(pin()!)}`) : L("For new messages", "用于新消息")}
    end={<View style={{ maxWidth: "66%" }}>
      <RunnerPick hideLabel testID={`${id}-models`} view={st.view()!} area={area} own={watchOrder(st.view()!, id)} save={save} />
    </View>} />;
}

export function UpdatePrimary(props: { st: Settings; id: Service; Wrap: Wrap }) {
  const { st, id, Wrap: W } = props;
  const now = signal(Date.now()), asking = signal(false);
  const line = () => fleetLine(st.hub, now());
  let updating = false;
  effect(() => {
    // what the new version reports is not in the settings read before the update
    if (!line()?.busy) { if (updating) st.load(); updating = false; return; }
    updating = true;
    const timer = setTimeout(() => now.set(Date.now()), 5000);
    cleanup(() => clearTimeout(timer));
  });
  const update = async () => {
    if (asking() || line()?.busy) return;
    asking.set(true);
    try { await updateAllMachines(st.hub); } finally { asking.set(false); }
  };
  const name = id === "slack" ? "Slack" : "Discord";
  return (
    <If when={st.view()} else={<T c={colors.muted}>{L("Loading…", "读取中…")}</T>}>
      <V gap={14}>
        <V gap={4}>
          <T t="title" header>{L("Update the primary machine first", "要先更新主控机")}</T>
          <T c={colors.muted}>{L(`The primary machine needs a newer version of Noob to use ${name}.`, `主控机的 Noob 版本较旧，更新后才能使用 ${name}。`)}</T>
        </V>
        <H>
          <Button testID={`${id}-update`} icon="refresh" label={line()?.busy ? L("Updating…", "正在更新…") : L("Update now", "立即更新")}
            disabled={asking() || !!line()?.busy} onPress={() => void update()} />
        </H>
        <If when={line()}><T t="subh" c={colors.muted}>{line()?.text}</T></If>
      </V>
      <If when={id === "discord"}>
        <W title={L("After the update", "更新后可以")}>
          <Row icon="chat" title={L("Answer questions with sources", "附上出处回答频道里的提问")} lines={0} />
          <Row icon="sliders" title={L("Limit daily answers and save the rest for a digest", "限定每天解答几条，其余留到每日汇总")} lines={0} />
          <Row icon="filter" title={L("Follow only messages containing keywords", "只跟进包含某些关键词的消息")} lines={0} />
        </W>
      </If>
    </If>
  );
}

export function Connection(props: {
  st: Settings; id: Service; view: SlackView | DiscordView; Wrap: Wrap; account: string; hint: string;
  state: string; detail: string; limits: number[];
}) {
  const { st, id, Wrap: W } = props, slack = id === "slack";
  const rules = () => props.view.rules;
  const limit = () => rules().daily_limit;
  const title = slack ? L("Replies per day", "每天代答上限") : L("Answers per day", "每天解答上限");
  const watch = slack ? L("Watch Slack", "关注 Slack") : L("Watch Discord", "关注 Discord");
  const label = (n: number) => n ? L(String(n), `${n} 条`) : slack ? L("Ask me", "不代答") : L("Digest", "只汇总");
  const set = (patch: { daily_limit?: number; enabled?: boolean }) => { if (!st.saving()) void st.save(patches[id](patch)); };
  const pick = (v: string) => set({ daily_limit: Number(v) });
  const options = () => props.limits.map((n) => ({ id: String(n), value: String(n), label: label(n), testID: `${id}-limit-${n}` }));
  const compact = () => !dense() && props.limits.includes(limit()), on = () => rules().enabled;
  return (
    <>
      <If when={props.view.state === "connected"}>
        <V gap={4} style={{ paddingHorizontal: dense() ? 0 : 16 }}>
          <H gap={40}>
            <Big label={L("Messages today", "今天的消息")} n={String(props.view.received)} unit={L("", "条")} />
            <Big label={slack ? L("Replied", "代答") : L("Answered", "解答")} n={String(props.view.replied)} unit={limit() ? `/ ${limit()}` : undefined} />
          </H>
          <If when={props.view.waiting > 0}>
            <T t="subh" c={colors.muted}>{L(`${props.view.waiting} waiting for you`, `${props.view.waiting} 条等你处理`)}</T>
          </If>
        </V>
      </If>
      <W title="" hint={props.hint}>
        <Row testID={`${id}-status`}
          title={<T t="row" w={600} testID={props.account ? `${id}-account` : `${id}-state`} lines={2}>{props.account || props.state}</T>}
          sub={<T testID={props.account ? `${id}-state` : undefined} t="subh" c={props.view.state === "error" ? colors.warn : colors.muted}>{props.account ? props.state : props.detail}</T>}
          end={<Switch testID={`${id}-enabled`} label={watch} checked={rules().enabled} disabled={!!st.saving()} onChange={(enabled) => set({ enabled })} />} />
        <If when={on() && !compact()}>
          <Row testID={`${id}-limit`} title={title} lines={2} subLines={0}
            sub={slack ? L("Past the limit, messages wait for you.", "超过上限后，消息都等你处理。") : L("Past the limit, questions go in the digest.", "超过上限后，问题留到每日汇总。")}
            end={<Dropdown testID={`${id}-limit-menu`} label={L("Up to", "上限")} value={label(limit())} options={options()} selected={String(limit())} onPick={pick} />} />
        </If>
        <If when={on() && st.view()?.effective.models}><WatchModels st={st} id={id} view={props.view} /></If>
      </W>
      <If when={on() && compact()}>
        <V gap={7}>
          <T t="subh" w={600} c={colors.muted} style={{ paddingHorizontal: 16 }}>{title}</T>
          <Segmented fill label={title} value={String(limit())} options={options()} onChange={pick} />
        </V>
      </If>
    </>
  );
}

type Step = { id: string; actionID: string; title: string; hint: string; label?: string; url?: string; key?: string };
/** A token can be pasted directly, even if the owner already did the other steps in the browser. Once all are done (`next` below 0) they fold into one row. */
export function Steps(props: { st: Settings; steps: Step[]; next: number }) {
  const st = props.st, open = signal<number | undefined>(undefined), opening = signal(false), unfolded = signal(false);
  const current = () => open() ?? props.next;
  effect(() => { void props.next; open.set(undefined); });
  const stored = (step: Step) => !!step.key && !!st.secrets()?.some((k) => k.name === step.key);
  const run = async (step: Step, i: number) => {
    if (opening() || st.saving()) return;
    if (step.key) {
      if (st.secrets()) openSecret(st, step.key);
      return;
    }
    if (!step.url) return;
    opening.set(true);
    try {
      if ((await openUrl(step.url).catch(() => ({ opened: false }))).opened) {
        if (i + 1 < props.steps.length) open.set(i + 1);
      } else st.error.set(L("Could not open the browser", "无法打开浏览器"));
    } finally {
      opening.set(false);
    }
  };
  return (
    <>
      <If when={props.next < 0}>
        <Row testID="steps-done" title={L("Connection steps", "连接步骤")} trail={L("Done", "已完成")} onPress={() => unfolded.update((x) => !x)}
          end={<Icon name={unfolded() ? "chevron-up" : "chevron-down"} size={16} tint={colors.muted} />} />
      </If>
      <Each of={props.next < 0 && !unfolded() ? [] : props.steps} key={(s) => s.id}>
        {(s, i) => {
          const expanded = () => i() === current();
          const toggle = () => open.set(expanded() ? -1 : i());
          return (
            <Row testID={s().id} onPress={toggle} lines={0}
              lead={<Icon name={expanded() ? "chevron-up" : "chevron-down"} size={16} tint={colors.muted} />}
              title={`${i() + 1}. ${s().title}`} sub={expanded() ? s().hint : stored(s()) ? L("Saved", "已保存") : undefined} subLines={0}
              beside={<Button testID={stored(s()) ? `${s().actionID}-edit` : s().actionID}
                label={s().label ?? (stored(s()) ? L("Edit", "编辑") : L("Paste", "粘贴"))}
                size={touch ? "md" : "sm"} disabled={opening() || !!st.saving() || (s().key ? !st.secrets() : !s().url)}
                onPress={() => void run(s(), i())} />} />
          );
        }}
      </Each>
      <SecretEditor settings={st} />
    </>
  );
}

const drafts = { slack: signal<string | undefined>(undefined), discord: signal<string | undefined>(undefined), keywords: signal<string | undefined>(undefined) };
keepsWriting(() => { for (const draft of Object.values(drafts)) draft.set(undefined); });

export function ReplyField(props: { st: Settings; id: Service | "keywords"; value: string; placeholder: string }) {
  const { st, id } = props, draft = drafts[id], keywords = id === "keywords";
  const save = async () => {
    const value = draft();
    if (value === undefined || st.saving()) return;
    await st.save(id === "keywords" ? patches.discord({ keywords: value.split(/[,，\n]/).map((k) => k.trim()).filter(Boolean) }) : patches[id]({ signature: value }));
    if (!st.error() && draft() === value) draft.set(undefined);
  };
  return (
    <V gap={10} style={{ paddingHorizontal: 16, paddingVertical: 12 }}>
      <Field label={keywords ? L("Only follow messages containing", "只跟进包含这些关键词的消息") : L("Shown under each reply", "附在每条回复下")}
        testID={keywords ? "discord-keywords" : `${id}-signature`} value={draft() ?? props.value} placeholder={keywords ? props.placeholder : L("Noob’s default signature", "Noob 的默认署名")}
        onChange={draft.set} onSubmit={() => void save()} maxLength={keywords ? undefined : 120}
        hint={keywords ? L("Separate with commas. Case doesn’t matter. Mentions count as @name. Clear to follow every message.", "用逗号分隔，不分大小写。提及按 @名字 匹配。清空则跟进所有消息。") : undefined} />
      <If when={!keywords}>
        <V gap={3} testID={`${id}-signature-preview`} style={{ paddingLeft: 10, borderLeftWidth: 3, borderColor: colors.border }}>
          <T t="subh">{L("Thanks, the fix is in the latest release.", "谢谢，最新版本已经修复。")}</T>
          <T t="cap" c={colors.muted}>{(draft() ?? props.value).trim() || props.placeholder}</T>
        </V>
      </If>
      <If when={draft() !== undefined}>
        <H style={{ justifyContent: "flex-end" }}>
          <Button label={L("Save", "保存")} testID={keywords ? "discord-keywords-save" : `${id}-save`} size={touch ? "md" : "sm"} variant={keywords ? "secondary" : "primary"}
            disabled={!!st.saving()} onPress={() => void save()} />
        </H>
      </If>
    </V>
  );
}
