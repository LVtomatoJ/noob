// AI accounts shared through Keys and local logins reported by the machines.
import { cleanup, computed, effect, signal, type Signal, View } from "nsh";
import { cliKey, cliLabel, cliName, patches } from "../hub";
import { L } from "../i18n";
import { AGENT_CLIS, type AgentCli } from "../models";
import { ModelOrder } from "../model-order";
import { pickBestQuota } from "../quota";
import { QuotaCompact, QuotaDetail } from "../quota-view";
import { ModelIcon } from "../ui/model-picker";
import { clock, Field, RunnerPick } from "../parts";
import { BarButton, Big, Button, colors, dense, Group, H, key, Meter, Row, Segmented, showAlert, Switch, T, touch, V, well } from "../ui";
import { Editor } from "./editor";
import { maskSecret, CredentialRow, priv, privName } from "./parts";
import type { Settings } from "./store";

export const ACCOUNT_STATE = (): Record<string, [string, "neutral" | "warn" | "danger"]> => ({ ok: [L("Available", "可用"), "neutral"], cooldown: [L("Out of quota", "额度用完"), "warn"], login: [L("Sign-in needed", "需要登录"), "danger"], off: [L("Paused", "已暂停"), "neutral"] });
/** An account's name as Settings → AI accounts shows it: the owner's label, else the built-in name. */
export const accountTitle = (a: { cli: string; name: string; label?: string }) => a.label || (a.name !== "default" && a.name !== "api" ? a.name
  : a.cli === "claude" && a.name === "api" ? "Claude API" : cliName(a.cli));

/** The name with its AI program before it, unless the name says it: several may carry the same label. */
export const withCli = (cli: string, name: string) => name.includes(cliName(cli)) ? name : `${cliName(cli)} · ${name}`;

export const MCP_HINT = () => L(
  "All machines can use these tools. Sign in once for remote servers that use OAuth. Add keys below and use ${NAME} here.",
  "所有机器都能用。支持 OAuth 的远程服务只需登录一次。密钥请在下方添加，这里写 ${NAME}。",
);
/** Shared keys the task runner reads itself (src/accounts.ts), shown as their own section rather than as MCP keys. */
export const CLAUDE_KEYS = [
  { name: "CLAUDE_CODE_OAUTH_TOKEN", label: () => L("Claude login", "Claude 登录"), hint: () => L("Token from claude setup-token (valid one year)", "claude setup-token 输出的令牌（一年有效）") },
  { name: "ANTHROPIC_API_KEY", label: () => "API Key", hint: () => L("Used when the subscription runs out", "订阅额度用尽时使用") },
  { name: "ANTHROPIC_BASE_URL", label: () => "Base URL", hint: () => L("Optional, for a gateway or proxy", "可选，用于网关或代理") },
];

/** One row of the Accounts list. `pref` is its key in settings.json (claude_accounts): "default" / "api" for the
 *  shared CLAUDE_CODE_OAUTH_TOKEN / ANTHROPIC_API_KEY, a named account's lowercase name, "codex.default" for Codex. */
type AccountRow = { pref: string; cli: "claude" | "codex" | "agy"; kind: "oauth" | "api" | "login"; fallback: string; keys: string[]; prefix?: string; host?: boolean };

/** Named Claude accounts, each stored as shared keys CLAUDE_ACCOUNT_<NAME>_TOKEN, or _API_KEY with an optional
 *  _BASE_URL (src/accounts.ts namedAccounts). Every machine can use them; the machine page picks one or Auto. */
export const ACCOUNT_KEY = /^CLAUDE_ACCOUNT_([A-Z0-9]+(?:_[A-Z0-9]+)*?)_(TOKEN|API_KEY|BASE_URL)(?:_([2-9]|[1-9]\d))?$/;
/** The team API account's key and host, plus numbered extras Noob 1.2.11 could store (ANTHROPIC_API_KEY_2 …). */
export const TEAM_API_KEY = /^ANTHROPIC_(API_KEY|BASE_URL)(?:_([2-9]|[1-9]\d))?$/;
/** A secret and its numbered siblings (NAME, NAME_2 …), in use order. An account holds one API key and one host;
 *  Noob 1.2.11 could store extra ones as numbered siblings, which the first one stands for until the account is saved. */
const numberedNames = (all: { name: string }[], base: string) =>
  all.flatMap((k) => { const m = k.name.match(new RegExp(`^${base}(?:_([2-9]|[1-9]\\d))?$`)); return m ? [{ name: k.name, n: m[1] ? +m[1] : 1 }] : []; })
    .sort((a, b) => a.n - b.n);
type Report = ReturnType<Settings["hostAccounts"]>[number];
type Pref = { label?: string; priority?: number; enabled?: boolean };
const prefKey = (a: Report) => a.cli === "claude" ? a.name : `${a.cli}.${a.name}`;
const names = (r: AccountRow) => r.prefix ? { token: r.prefix + "TOKEN", key: r.prefix + "API_KEY", base: r.prefix + "BASE_URL" }
  : { token: "CLAUDE_CODE_OAUTH_TOKEN", key: "ANTHROPIC_API_KEY", base: "ANTHROPIC_BASE_URL" };
const keyOf = (r: AccountRow) => r.kind === "oauth" ? names(r).token : r.kind === "api" ? numberedNames(r.keys.map((name) => ({ name })), names(r).key)[0]?.name : undefined;

/** An account may live only on a machine. Do not infer a shared credential from a sign-in report. */
function accounts(st: Settings) {
  const pref = (id: string): Pref => (st.view()?.current.claude_accounts as Record<string, Pref> | undefined)?.[id] ?? {};
  const order = () => st.view()?.effective.clis ?? ["claude", "codex"];
  const reports = computed(st.hostAccounts);
  const now = signal(Date.now());
  // A heartbeat can lag the reset. Wake up locally at that time, even if no new status comes in.
  effect(() => {
    const times = reports().flatMap((a) => [Date.parse(a.until ?? ""), ...(a.quota?.windows ?? []).map((w) => Date.parse(w.resetsAt ?? ""))]);
    const next = Math.min(...times.filter((t) => t > now()));
    if (!Number.isFinite(next)) return;
    const timer = setTimeout(() => now.set(Date.now()), Math.min(2147483647, Math.max(1, next - Date.now())));
    cleanup(() => clearTimeout(timer));
  });
  const state = (a: Report) => a.state === "cooldown" && a.until && Date.parse(a.until) <= now() ? "ok" : a.state;
  const hosts = (r: AccountRow) => reports().filter((a) => prefKey(a) === r.pref);
  const quota = (r: AccountRow) => pickBestQuota(hosts(r));
  // Only the primary answers and judges. Another machine's ready account cannot cover for it.
  const primaryIssue = (cli: AgentCli) => {
    const primary = st.hub.status()?.hosts?.find((h) => h.primary);
    if (!primary) return;
    const local = reports().filter((a) => a.host === primary.host && a.cli === cli);
    if (!local.length) {
      if (primary.clis && !primary.clis.includes(cli)) return L("Not installed on primary", "主机未安装");
      return;
    }
    const enabled = local.filter((a) => pref(prefKey(a)).enabled ?? a.state !== "off");
    if (!enabled.length) return L("Paused on primary", "主机账号已暂停");
    if (enabled.some((a) => state(a) === "ok" || state(a) === "off")) return;
    if (enabled.every((a) => state(a) === "login")) return L("Sign in on primary", "主机需要登录");
    if (enabled.every((a) => state(a) === "cooldown")) return L("Primary out of quota", "主机额度用完");
    return L("Check primary accounts", "请检查主机账号");
  };
  const on = (r: AccountRow) => pref(r.pref).enabled ?? (!hosts(r).length || hosts(r).some((a) => a.state !== "off"));
  const priority = (r: AccountRow) => Number(pref(r.pref).priority) || 0;
  const rank = (r: AccountRow) => order().indexOf(r.cli);
  const list = computed(() => {
    const keys = (st.secrets() ?? []).map((s) => s.name);
    const rows = new Map<string, AccountRow>();
    if (keys.includes("CLAUDE_CODE_OAUTH_TOKEN")) rows.set("default", { pref: "default", cli: "claude", kind: "oauth", fallback: "Claude", keys: ["CLAUDE_CODE_OAUTH_TOKEN"] });
    const team = keys.filter((k) => TEAM_API_KEY.test(k));
    if (team.some((k) => k.startsWith("ANTHROPIC_API_KEY"))) rows.set("api", { pref: "api", cli: "claude", kind: "api", fallback: "Claude API", keys: team, host: team.some((k) => k.startsWith("ANTHROPIC_BASE_URL")) });
    const named = new Map<string, AccountRow>();
    for (const k of keys) {
      const m = k.match(ACCOUNT_KEY);
      if (!m) continue;
      const id = m[1].toLowerCase();
      const r: AccountRow = named.get(id) ?? { pref: id, cli: "claude", kind: "api", fallback: id, keys: [], prefix: `CLAUDE_ACCOUNT_${m[1]}_` };
      if (m[2] === "TOKEN" && !m[3]) r.kind = "oauth";
      if (m[2] === "BASE_URL") r.host = true;
      r.keys.push(k);
      named.set(id, r);
    }
    for (const a of reports()) {
      const id = prefKey(a);
      if (rows.has(id) || named.has(id) || (a.cli !== "claude" && a.cli !== "codex" && a.cli !== "agy")) continue;
      rows.set(id, { pref: id, cli: a.cli, kind: "login", fallback: accountTitle(a), keys: [] });
    }
    for (const r of [...named.values()].sort((a, b) => a.pref.localeCompare(b.pref))) if (!rows.has(r.pref)) rows.set(r.pref, r);
    for (const cli of ["codex", "agy"] as const) {
      if (![...rows.values()].some((r) => r.cli === cli)) rows.set(`${cli}.default`, { pref: `${cli}.default`, cli, kind: "login", fallback: cliName(cli), keys: [] });
    }
    // src/accounts.ts byPriority: runner order, higher priority, subscriptions before API keys, then configuration order.
    const api = (r: AccountRow) => Number(r.kind === "api" || (r.kind === "login" && hosts(r)[0]?.auth === "api"));
    return [...rows.values()].sort((a, b) => rank(a) - rank(b) || priority(b) - priority(a) || api(a) - api(b));
  });
  const inOrder = (r: AccountRow) => on(r) && rank(r) >= 0 && (!!keyOf(r) || !!hosts(r).length);
  const ordered = computed(() => list().filter(inOrder));
  const other = computed(() => list().filter((r) => !inOrder(r)));
  const ready = (r: AccountRow) => hosts(r).filter((a) => state(a) === "ok");
  const available = () => ordered().filter((r) => ready(r).length).length;
  const title = (r: AccountRow) => privName(pref(r.pref).label || hosts(r)[0]?.label || r.fallback);
  const kind = (r: AccountRow) => {
    if (r.kind === "api") return r.host ? "API Key · Host" : "API Key";
    if (r.kind === "oauth" || (!st.view()?.effective.models && r.cli === "claude" && hosts(r)[0]?.auth === "oauth")) return L("Subscription token", "订阅令牌");
    if (hosts(r)[0]?.auth === "api") return L("Local API key", "本机 API Key");
    if (st.view()?.effective.models) {
      const n = hosts(r).length;
      return !n ? L("Sign in on a machine", "需在机器上登录") : n === 1 ? hosts(r)[0].host : L(`${n} machines`, `${n} 台机器`);
    }
    return hosts(r).length === 1 ? L(`Login on ${hosts(r)[0].host}`, `${hosts(r)[0].host} 自己的登录`) : L("Each machine’s login", "各机器自己的登录");
  };
  const status = (r: AccountRow) => {
    if (!on(r)) return [{ id: "paused", text: L("Paused", "已暂停"), warn: false }];
    const xs = hosts(r), lines: { id: string; text: string; warn: boolean }[] = [];
    const using = xs.filter((a) => a.active && state(a) === "ok"), login = xs.filter((a) => state(a) === "login");
    const where = (hs: Report[]) => hs.length === 1 ? hs[0].host : L(`${hs.length} machines`, `${hs.length} 台`);
    if (using.length && st.view()?.effective.models) lines.push({ id: "active", text: using.length < xs.length ? L(`Preferred · ${where(using)}`, `首选 · ${where(using)}`) : L("Preferred", "首选"), warn: false });
    else if (using.length && rank(r) >= 0) lines.push({ id: "active", text: L(`In use · ${where(using)}`, `${where(using)}${using.length === 1 ? " " : ""}在用`), warn: false });
    if (login.length) lines.push({ id: "login", text: L(`Sign in · ${where(login)}`, `需要登录 · ${where(login)}`), warn: true });
    const cool = xs.filter((a) => state(a) === "cooldown");
    if (cool.length) {
      const until = cool.map((a) => a.until ?? "").filter((x) => Number.isFinite(Date.parse(x))).sort()[0];
      const which = cool.length < xs.length ? ` · ${where(cool)}` : "";
      lines.push({ id: "cooldown", text: until ? L(`Out of quota${which}, back at ${clock(until)}`, `额度用完${which}，${clock(until)} 恢复`) : L(`Out of quota${which}`, `额度用完${which}`), warn: true });
    }
    if (!lines.length) lines.push({ id: "ok", text: ready(r).length ? L("Available", "可用") : L("No report", "暂无上报"), warn: false });
    return lines;
  };
  return { list, ordered, other, on, order, pref, priority, state, status, hosts, quota, now, title, kind, ready, available, primaryIssue };
}
type Accounts = ReturnType<typeof accounts>;

/** The first key stands up. The others sit in the track below it. */
function Rank(props: { n: number; last: boolean; id: string }) {
  const size = dense() ? 26 : 34;
  return (
    <View style={{ width: size, height: size, alignItems: "center", justifyContent: "center", borderRadius: size / 2, ...(props.n === 1 ? key() : well()) }}>
      <If when={props.n > 1}><View style={{ position: "absolute", width: 2, height: dense() ? 16 : 20, bottom: "100%", backgroundColor: colors.press }} /></If>
      <T testID={`account-rank-${props.id}`} t="head" w={700} num c={props.n === 1 ? colors.onAccent : colors.text}>{String(props.n)}</T>
      <If when={!props.last}><View style={{ position: "absolute", width: 2, height: dense() ? 16 : 20, top: "100%", backgroundColor: colors.press }} /></If>
    </View>
  );
}

export function AccountRows(props: { settings: Settings & { addAccount?: Signal<boolean> } }) {
  const st = props.settings, a = accounts(st), adding = st.addAccount ?? signal(false);
  const editing = signal<AccountRow | null>(null);
  const modern = () => !!st.view()?.effective.models;
  const byRunner = (cli: string) => a.list().filter((r) => r.cli === cli);
  const live = (rows: AccountRow[]) => rows.filter((r) => a.on(r) && a.ready(r).length).length;
  cleanup(() => adding.set(false));
  void st.loadSecrets();
  // Read only the credential in use for each shared account, never the host or any other key.
  const peek = signal<Record<string, string>>({});
  let peeked = "";
  effect(() => {
    if (!st.view() || modern()) return; // the new list needs only machine reports, never credential values
    const names = a.list().map(keyOf).filter((k): k is string => !!k).sort();
    const stamp = names.map((n) => `${n}@${st.secrets()?.find((k) => k.name === n)?.updated}`).join(",");
    if (stamp === peeked) return;
    peeked = stamp;
    void st.revealSecrets(names).then((v) => {
      if (peeked !== stamp) return;
      peek.set(Object.fromEntries(names.filter((n) => v[n]).map((n) => [n, maskSecret(v[n])])));
    });
  });
  const runners = () => [...new Set(a.ordered().map((r) => r.cli))].map(cliName);
  const first = () => runners()[0], next = () => runners().slice(1).join(" → ");
  const summary = () => !first() ? L("Turn on an account or add one below.", "请启用或添加账号。") : next()
    ? L(`When quota runs out, switch to ${next()}. Switch back when it resets.`, `额度都用完了换 ${next()}，恢复后马上换回来。`)
    : L("No other runner is next in the order.", "额度用完后没有别的运行器可换。");
  const options = () => st.view()?.options.clis ?? [];
  const pair = ["claude,codex", "codex,claude"];
  const two = () => pair.includes(cliKey(a.order())) && pair.every((id) => options().some((c) => cliKey(c) === id));
  const pick = (patch: Record<string, unknown>) => { if (!st.saving()) void st.save(patch); };
  const row = (r: () => AccountRow, i?: () => number) => {
    const mark = () => peek()[keyOf(r()) ?? ""];
    const statuses = computed(() => a.status(r())), name = () => modern() ? a.title(r()) : withCli(r().cli, a.title(r()));
    const subtitle = () => {
      if (!modern()) return a.kind(r());
      const kind = r().keys.length ? L("Shared", "共享") + " · " + a.kind(r()) : a.kind(r());
      return a.priority(r()) && byRunner(r().cli).length > 1 ? L(`${kind} · Priority ${a.priority(r())}`, `${kind} · 优先级 ${a.priority(r())}`) : kind;
    };
    const say = (warn: boolean) => <Each of={statuses().filter((s) => s.warn === warn)} key={(s) => s.id}>
      {(s) => <T t="subh" testID={`account-status-${r().pref}-${s().id}`} num align={warn ? undefined : "right"} c={warn ? colors.warn : colors.muted}>{s().text}</T>}
    </Each>;
    return (
      <Row testID={`account-${r().pref}`} title={name()} lines={1} w={i ? 600 : 400} sub={subtitle()} subLines={1} go
        label={[i && i() + 1, name(), a.kind(r()), ...statuses().map((x) => x.text)].filter(Boolean).join("，")}
        icon={i || modern() ? undefined : "key"} minHeight={i ? (dense() ? 58 : 72) : undefined}
        lead={modern() ? <ModelIcon cli={r().cli} size={dense() ? 21 : 25} /> : i ? <Rank n={i() + 1} last={i() + 1 === a.ordered().length} id={r().pref} /> : undefined}
        below={<>
          <If when={mark()}><T testID={`account-peek-${r().pref}`} mono t="cap" c={colors.muted} lines={1}>{mark()}</T></If>
          {say(true)}
        </>}
        under={a.on(r()) && a.quota(r())?.windows.length
          ? <QuotaCompact quota={a.quota(r())} now={a.now()} testID={`account-quota-bars-${r().pref}`} />
          : undefined}
        end={<V style={{ maxWidth: "50%" }}>{say(false)}</V>}
        onPress={() => editing.set(r())} />
    );
  };
  return (
    <>
      <If when={modern()} else={<>
      <V gap={16}>
        <V gap={2}>
          <H gap={8}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <If when={dense()} else={<T t="huge" header>{first() ? L(`${first()} first`, `先用 ${first()}`) : L("No accounts in use", "没有账号在用")}</T>}>
                <Big n={String(a.available())} unit={L(a.available() === 1 ? "account" : "accounts", "个账号")} label={L("Available now", "现在能用")} />
              </If>
            </View>
            <If when={!st.addAccount}><BarButton testID="account-new" icon="plus" label={L("Add account", "添加账号")} disabled={!st.secrets()} onPress={() => adding.set(true)} /></If>
          </H>
          <T t="subh" c={colors.muted}>{summary()}</T>
        </V>
        <If when={two()}>
          <Segmented label={L("Runner order", "先用谁")} fill options={pair.map((id) => ({ label: cliLabel(id.split(",")), value: id, testID: `account-order-${id}` }))}
            value={cliKey(a.order())} onChange={(id) => pick(patches.clis("general", id.split(",")))} />
        </If>
      </V>
      <If when={a.ordered().length}>
        <Group title={L("Order of use", "使用顺序")} testID="accounts-ordered">
          <Each of={a.ordered()} key={(r) => r.pref}>{(r, i) => row(r, i)}</Each>
        </Group>
      </If>
      <If when={a.other().length}>
        <Group title={L("Outside the order", "不在顺序里")} testID="accounts-other">
          <Each of={a.other()} key={(r) => r.pref}>{(r) => row(r)}</Each>
        </Group>
      </If>
      <If when={st.view() && options().length && (!two() || options().length > 2)}>
        <Group><Row title={L("Order", "顺序")} end={<View style={{ maxWidth: "78%" }}><RunnerPick hideLabel view={st.view()!} area="general" own={a.order()} save={pick} testID="account-runners" /></View>} /></Group>
      </If>
      </>}>
        <Group testID="account-models" title={L("Models & fallback order", "模型与切换顺序")}>
          <ModelOrder view={st.view()!} full kind="router" warning={a.primaryIssue} save={st.save} testID="account-router" />
          <ModelOrder view={st.view()!} full kind="tasks" save={st.save} testID="account-runners" />
          <ModelOrder view={st.view()!} full kind="judge" warning={a.primaryIssue} save={st.save} testID="account-judge" />
        </Group>
        <H gap={10}>
          <T t="title2" w={600} header>{L("Accounts", "账号")}</T>
          <T t="subh" c={colors.muted} testID="accounts-ready">{L(`${live(a.list())} of ${a.list().length} available`, `${a.list().length} 个中有 ${live(a.list())} 个可用`)}</T>
          <View style={{ flex: 1 }} />
          <If when={!st.addAccount}><BarButton testID="account-new" icon="plus" label={L("Add account", "添加账号")} disabled={!st.secrets()} onPress={() => adding.set(true)} /></If>
        </H>
        <Each of={AGENT_CLIS.filter((cli) => byRunner(cli).length)} key={(cli) => cli}>{(cli) =>
          <Group title={cliName(cli())} testID={`accounts-${cli()}`} trailing={L(`${live(byRunner(cli()))} available`, `${live(byRunner(cli()))} 个可用`)}>
            <Each of={byRunner(cli())} key={(r) => r.pref}>{(r) => row(r)}</Each>
          </Group>
        }</Each>
        <If when={!a.list().length}><Button label={L("Add account", "添加账号")} disabled={!st.secrets()} onPress={() => adding.set(true)} /></If>
      </If>
      <If when={editing() || adding()}>
        <AccountEditor st={st} accounts={a} account={editing()} close={() => { editing.set(null); adding.set(false); }} />
      </If>
    </>
  );
}

function MachineReports(props: { st: Settings; a: Accounts; r: AccountRow; busy: Signal<boolean>; note: Signal<string> }) {
  const { st, a, r, busy, note } = props;
  const reports = () => a.hosts(r);
  const quota = () => L(`Quota available on ${a.ready(r).length} of ${reports().length} machines`, `${reports().length} 台中有 ${a.ready(r).length} 台有额度`);
  const wanted = signal<Record<string, string>>({}), supported = signal(true);
  effect(() => {
    const changes = Object.entries(wanted());
    const pending = changes.filter(([host, mode]) => reports().some((h) => h.host === host && h.mode !== mode));
    if (pending.length < changes.length) wanted.set(Object.fromEntries(pending));
  });
  const mode = (h: Report) => h.name === "default" || h.name === "api" ? h.auth ?? "oauth" : h.name;
  const pinned = (h: Report) => (wanted()[h.host] ?? h.mode) === mode(h);
  const pin = async (h: Report) => {
    if (busy() || st.saving()) return;
    busy.set(true);
    note.set("");
    const choice = pinned(h) ? "auto" : mode(h);
    try {
      const res = await st.hub.api("POST", "/api/fleet/auth", { host: h.host, cli: h.cli, mode: choice });
      if (res.ok) wanted.update((w) => ({ ...w, [h.host]: choice }));
      else if (res.status === 404) supported.set(false);
      else note.set(String(res.data.error ?? L("Couldn’t change the account", "无法切换账号")));
    } finally {
      busy.set(false);
    }
  };
  const detail = (h: Report) => {
    const state = a.state(h);
    const modern = !!st.view()?.effective.models;
    const text = state === "ok" && h.active ? modern ? L("Preferred", "首选") : L("In use", "在用") : ACCOUNT_STATE()[state]?.[0];
    const model = h.model && modern ? L(`Task default · ${h.model}`, `任务默认 · ${h.model}`) : h.model;
    return [text, state === "cooldown" && h.until && L(`back at ${clock(h.until)}`, `${clock(h.until)} 恢复`), h.identity && priv(h.identity), model].filter(Boolean).join(" · ");
  };
  return (
    <If when={reports().length}>
      <Group title={L("Machines", "机器")}>
        <If when={!a.quota(r)?.windows.length}>
          <Row title={quota()} testID="account-quota" below={<Meter pct={100 * a.ready(r).length / reports().length} label={quota()} />} />
        </If>
        <Each of={reports()} key={(h) => h.host}>
          {(h) => <Row title={h().host} sub={detail(h())} subLines={0}
            end={<If when={supported() && h().mode && (pinned(h()) || h().state !== "off")}>
              <Button testID={`account-pin-${h().host}`} label={pinned(h()) ? L("Unpin", "取消固定") : L("Pin", "固定")}
                disabled={busy() || !!st.saving()} size={touch ? "md" : "sm"} onPress={() => void pin(h())} />
            </If>} />}
        </Each>
      </Group>
    </If>
  );
}

function AccountEditor(props: { st: Settings; accounts: Accounts; account: AccountRow | null; close: () => void }) {
  const { st, accounts: a, account: r } = props;
  const provider = signal<AgentCli>("claude");
  const local = () => !r && provider() !== "claude";
  const name = signal(""), kind = signal<"oauth" | "api">("oauth"), token = signal(""), apiKey = signal(""), base = signal("");
  const label = signal(r ? a.title(r) : ""), prio = signal(r ? String(a.priority(r)) : ""), enabled = signal(!r || a.on(r));
  const note = signal(""), busy = signal(false), addingHost = signal(false);
  const values = signal<Record<string, string> | null>(r?.keys.length ? null : {});
  const drafts = signal<Record<string, string>>({});
  const stored = (plain: string) => numberedNames(st.secrets() ?? [], plain);
  const field = (plain: string) => stored(plain)[0]?.name ?? plain;
  if (r?.keys.length) void st.revealSecrets(r.keys).then(values.set);
  const prioOk = () => !prio().trim() || /^-?\d{1,2}$/.test(prio().trim());
  const clean = () => name().trim().toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  const ready = () => values() !== null && prioOk() && (!!r || (!!clean() && !!(kind() === "oauth" ? token() : apiKey()).trim()));
  const refuse = (why: string) => { note.set(why); return false; };
  // A save can succeed for one key and fail for the next. Keep the draft and skip successful writes on retry.
  const put = async (n: string, v: string | null) => {
    if (v === null ? !st.secrets()?.some((k) => k.name === n) : values()?.[n] === v) return true;
    if (!(await st.putSecret(n, v))) return refuse(st.error());
    values.update((m) => ({ ...m, [n]: v ?? "" }));
    return true;
  };
  const saveCredential = async (plain: string, adding = "") => {
    const keys = stored(plain), key = keys[0]?.name ?? plain;
    const value = drafts()[key]?.trim() || adding.trim() || values()?.[key];
    // Old numbered keys may be retired only after the first one is safe under its plain name.
    if (!value) return true;
    if (!(await put(plain, value))) return false;
    for (const k of keys) if (k.name !== plain && !(await put(k.name, null))) return false;
    return true;
  };
  const save = async () => {
    note.set("");
    st.error.set("");
    const priority = prio().trim() ? Number(prio()) : null;
    if (r) {
      const n = names(r);
      if (r.kind === "oauth" && !(await saveCredential(n.token))) return false;
      if (r.kind === "api" && (!(await saveCredential(n.key)) || !(await saveCredential(n.base, base())))) return false;
      const next = label().trim();
      const display = next === a.title(r) ? a.pref(r.pref).label ?? "" : next === r.fallback ? "" : next;
      await st.save({ claude_accounts: { [r.pref]: { label: display, priority, ...(enabled() !== a.on(r) ? { enabled: enabled() } : {}) } } });
    } else {
      const n = clean(), p = `CLAUDE_ACCOUNT_${n}_`, id = n.toLowerCase();
      if (!/^[A-Z]/.test(n)) return refuse(L("Start the name with a letter", "名称需以字母开头"));
      const secret = p + (kind() === "oauth" ? "TOKEN" : "API_KEY");
      if (["api", "default", "oauth", "auto"].includes(id) || (a.list().some((x) => x.pref === id) && !values()?.[secret])) return refuse(L(`“${id}” already exists`, `已经有「${id}」了`));
      if (Object.keys(values()!).length && !values()?.[secret]) return refuse(L("Finish saving the original account first.", "请先完成原账号的保存。"));
      if (!(await put(secret, (kind() === "oauth" ? token() : apiKey()).trim()))) return false;
      if (kind() === "api" && base().trim() && !(await put(p + "BASE_URL", base().trim()))) return false;
      await st.save({ claude_accounts: { [id]: { enabled: true, ...(priority === null ? {} : { priority }) } } });
    }
    return !st.error() || refuse(st.error());
  };
  const removeHost = async () => {
    if (!r || busy() || st.saving()) return;
    busy.set(true);
    try {
      const res = await showAlert({
        title: L("Delete Host?", "删除 Host？"),
        description: L("Machines will use this key with the official Anthropic API within a minute.", "各机器一分钟内改用这个 Key 直连 Anthropic 官方 API。"),
        actions: [{ id: "cancel", label: L("Cancel", "取消"), role: "cancel" }, { id: "delete", label: L("Delete", "删除"), role: "destructive" }],
      });
      if (res.action !== "delete") return;
      for (const h of stored(names(r).base)) if (!(await put(h.name, null))) return;
    } finally {
      busy.set(false);
    }
  };
  const credential = (plain: string, title: string, masked: boolean) => {
    const secret = () => field(plain);
    const value = () => values()?.[secret()];
    return <CredentialRow title={title} masked={masked} value={values() ? (value() ? masked ? value() : priv(value()!) : null) : undefined}
      at={st.secrets()?.find((k) => k.name === secret())?.updated?.slice(0, 10)} draft={drafts()[secret()]}
      onDraft={(v) => drafts.update((d) => ({ ...d, [secret()]: d[secret()] === undefined && !masked ? value() ?? "" : v }))}
      onDelete={masked ? undefined : () => void removeHost()} testID={`account-cred-${secret().toLowerCase()}`} />;
  };
  const existing = (r: AccountRow) => (
    <>
      <Field label={L("Display name", "显示名称")} value={label()} onChange={label.set} placeholder={privName(r.fallback)} testID="account-label" maxLength={40} />
      <QuotaDetail quota={a.quota(r)} now={a.now()} testID="account-quota-detail" />
      <MachineReports st={st} a={a} r={r} busy={busy} note={note} />
      <If when={r.kind === "oauth"}>
        {credential(names(r).token, L("Token", "令牌"), true)}
        <T t="subh" c={colors.muted}>{L("To sign in again, run claude setup-token and replace the token here.", "重新登录请运行 claude setup-token，并在这里替换令牌。")}</T>
      </If>
      <If when={r.kind === "api"}>
        <View testID="account-keys">{credential(names(r).key, "API Key", true)}</View>
        <View testID="account-hosts">
          <If when={stored(names(r).base).length} else={
            <If when={addingHost()} else={<Row title={L("Official Anthropic API", "Anthropic 官方 API")} end={
              <Button size={touch ? "md" : "sm"} label={L("Set Host", "设置 Host")} onPress={() => addingHost.set(true)} testID="account-add-base" />} />}>
              <Field label="Host" value={base()} onChange={base.set} placeholder="https://api.anthropic.com" testID="account-base" autoFocus />
            </If>}>
            {credential(names(r).base, "Host", false)}
          </If>
        </View>
      </If>
      <If when={r.kind === "login"}>
        <T t="subh" c={colors.muted}>{r.cli === "agy"
          ? L('Run `agy` on each machine to sign in. List extra logins in [[accounts]] with cli = "agy".', '在各机器上运行 `agy` 登录。其他登录账号可以在 [[accounts]] 中配置，填写 cli = "agy"。')
          : r.cli === "codex" ? L("Run `codex login` on each machine to sign in.", "在各机器上运行 `codex login` 登录。")
          : a.hosts(r)[0]?.auth === "api" ? L("Edit this key on the machine that uses it.", "请在用这个 Key 的机器上修改。")
          : L("Run `claude auth login` on each machine to sign in.", "在各机器上运行 `claude auth login` 登录。")}</T>
      </If>
    </>
  );
  return (
    <Editor id="account" settings={st} open title={r ? a.title(r) : L("Add account", "添加账号")}
      sub={r ? a.kind(r) : local() ? L("Sign in on the machine that runs the work.", "在执行任务的机器上登录。") : L("Every machine can use this account.", "所有机器都能用这个账号。")}
      note={note()} ready={local() || ready()} busy={busy()} save={local() ? async () => true : save} close={props.close}
      action={r ? L("Save", "保存") : local() ? L("Done", "知道了") : L("Add", "添加")}
      remove={r?.keys.length ? { question: L(`Delete account ${a.title(r)}?`, `删除账号 ${a.title(r)}？`),
        detail: L("Machines stop using it at their next key refresh, within a minute.", "各机器下次刷新密钥时就会停用，最多一分钟。"),
        run: async () => {
          for (const k of a.list().find((x) => x.pref === r.pref)?.keys ?? r.keys) if (!(await put(k, null))) return false;
          return true;
        } } : undefined}>
      {(submit) => <>
        <If when={!r && st.view()?.effective.models}>
          <Segmented fill label={L("Runner", "运行器")} value={provider()} onChange={(c) => { provider.set(c); note.set(""); }}
            options={AGENT_CLIS.map((c) => ({ value: c, label: cliName(c), testID: `add-${c}` }))} />
        </If>
        <If when={!local()} else={<V gap={12}>
          <T>{L("Open a terminal on the machine and run", "在那台机器上打开终端，运行下面的命令")}</T>
          <T mono select t="head" testID="account-login-command">{provider() === "codex" ? "codex login" : "agy"}</T>
          <T t="subh" c={colors.muted}>{L("Complete sign-in there. The account appears here after the machine reports it. Additional logins can be configured under [[accounts]].", "在机器上完成登录，下次上报后就会出现在这里。多个独立登录可在配置的 [[accounts]] 中添加。")}</T>
        </V>}>
        {r ? existing(r) : <>
          <Field label={L("Name", "名称")} value={name()} onChange={(v) => { name.set(v); note.set(""); }} placeholder="work" testID="account-name" maxLength={40} autoFocus />
          <Segmented value={kind()} onChange={kind.set} fill label={L("Sign in with", "登录方式")}
            options={[{ value: "oauth", label: L("Claude subscription", "Claude 订阅"), testID: "account-subscription" }, { value: "api", label: "Claude API Key", testID: "account-api" }] as const} />
          <If when={kind() === "oauth"} else={<>
            <Field label="API Key" masked value={apiKey()} onChange={apiKey.set} testID="account-key" />
            <Field label="Host" value={base()} onChange={base.set} placeholder="https://api.anthropic.com" testID="account-base"
              hint={L("Optional, for a gateway or proxy", "可选，用于网关或代理")} />
          </>}>
            <Field label={L("Token", "令牌")} masked value={token()} onChange={token.set} testID="account-token"
              hint={L("Run claude setup-token and paste what it prints.", "运行 claude setup-token，粘贴输出的令牌。")} />
          </If>
        </>}
        <Field label={L("Priority", "优先级")} value={prio()} onChange={prio.set} placeholder="0" onSubmit={submit} maxLength={3} testID="account-priority"
          hint={prioOk() ? L("Higher goes first, from −99 to 99. Subscriptions come first in a tie.", "数字大的先用（-99 到 99）。相同时订阅先于 API Key。") : L("Enter a whole number from −99 to 99", "请输入 -99 到 99 的整数")} />
        <If when={r}>
          <Row title={L("Use this account", "使用这个账号")} sub={L("Turn off to pause it on every machine.", "关闭后所有机器暂停使用。")} subLines={0}
            end={<Switch testID="account-enabled" label={L("Use this account", "使用这个账号")} checked={enabled()} onChange={enabled.set} />} />
        </If>
        </If>
      </>}
    </Editor>
  );
}
