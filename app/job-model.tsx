// Execution choices are scoped to a single request. The chat model and card answers do not set them.
import { computed, type Signal } from "nsh";
import { automationOf, type ModelSelection, type Status, type TaskInfo } from "./hub";
import { L } from "./i18n";
import { ModelPicker } from "./model-pick";
import { AGENT_CLIS, findModel, isAgentCli, parseModelId } from "./models";

export function jobRunners(s: Status | null, area?: string, retry?: TaskInfo | null) {
  if (!s) return [];
  const areas = retry ? [automationOf(retry), ...(retry.channels ?? [])] : [area];
  const preferred = areas.map((key) => key && s.taskOrders?.[key]).find((r): r is string[] => Array.isArray(r) && r.length > 0);
  const general = s.taskOrders?.general ?? AGENT_CLIS;
  // An explicit retry may pick a different runner for this attempt. Show the task's own order first.
  const order = retry ? [...new Set([...(preferred ?? []), ...general, ...AGENT_CLIS])] : preferred ?? general;
  // Older nodes may only advertise a CLI as a capability. An explicit empty CLI list overrides those tags.
  const there = new Set<string>();
  let unknown = false;
  for (const h of s.hosts ?? []) {
    if (h.worker_disabled || (retry?.required_host && h.host !== retry.required_host)) continue;
    const clis = h.clis ?? (h.caps ?? []).filter((cap) => cap.startsWith("cli:")).map((cap) => cap.slice(4));
    // Match all clauses on this same machine, as the scheduler does. Old task details omit these constraints.
    if (retry?.requires && h.caps) {
      const caps = new Set([...h.caps, `host:${h.host}`, ...clis.map((cli) => `cli:${cli}`)]);
      if (retry.requires.split(",").some((req) => req.trim() && !req.split("|").some((tag) => caps.has(tag.trim())))) continue;
    }
    if (!h.clis && !clis.length) unknown = true;
    for (const cli of clis) there.add(cli);
  }
  // On old servers that report no CLI information, preserve the original runner-only retry.
  const legacy = retry && unknown && !there.size && (!s.taskModels?.length || (s.hub && !s.hub.models));
  return order.filter((cli) => isAgentCli(cli) && (there.has(cli) || legacy));
}

export function jobModels(s: Status | null, area?: string, retry?: TaskInfo | null) {
  if (!s?.taskModels?.length || (s.hub && !s.hub.models)) return [];
  return jobRunners(s, area, retry).flatMap((cli) => s.taskModels!.filter((c) => parseModelId(c.id)?.cli === cli));
}

export function jobModel(status: () => Status | null, picked: Signal<ModelSelection | undefined>, area?: () => string | undefined) {
  const choices = computed(() => jobModels(status(), area?.()));
  const value = computed(() => findModel(choices(), picked()?.id, picked()?.effort));
  const clear = () => picked.set(undefined);
  return { choices, picked, value, clear };
}

export function JobModelPick(props: { job: ReturnType<typeof jobModel>; testID: string }) {
  const job = props.job;
  return <If when={job.choices().length}>
    <ModelPicker choices={job.choices()} testID={props.testID} compact selected={job.value()?.id} effort={job.value()?.effort}
      label={job.value() ? undefined : L("Auto", "自动选模")} onPick={(c) => job.picked.set({ id: c.id, effort: c.effort })}
      resetLabel={L("Follow task settings", "跟随任务设置")} onReset={job.clear} />
  </If>;
}
