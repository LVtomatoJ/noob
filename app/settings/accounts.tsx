// The AI accounts work runs on.
import { signal, effect, Text, View } from "nsh";
import { dateTimeOf } from "../hub";
import { L } from "../i18n";
import { showAlert, MONO, SetRow, FormDialog, Field } from "../parts";
import { maskSecret, CredentialRow } from "./parts";
import { type Settings } from "./store";
import { colors, SettingsItem, Badge, Icon, Button, Segmented, Switch } from "../ui";

export const ACCOUNT_STATE = (): Record<string, [string, "neutral" | "warn" | "danger"]> => ({ ok: [L("Available", "可用"), "neutral"], cooldown: [L("Cooling down", "冷却中"), "warn"], login: [L("Sign-in needed", "需要登录"), "danger"], off: [L("Paused", "已暂停"), "neutral"] });
/** An account's name as Settings → AI accounts shows it: the owner's label, else the built-in name. */
export const accountTitle = (a: { cli: string; name: string; label?: string }) => a.label || (a.name !== "default" && a.name !== "api" ? a.name
  : a.cli === "claude" ? (a.name === "api" ? "claude-api" : "claude") : a.cli === "agy" ? "antigravity" : a.cli);

export const MCP_HINT = () => L(
  "Tools every agent on every machine can use. A remote server that uses OAuth: Sign in once here. Never paste a key into a server: add it under Keys below and write ${NAME} where it goes.",
  "所有机器上的 Agent 都能用的工具。用 OAuth 的远程服务，在这里登录一次即可。不要把密钥直接填进服务：在下方「密钥」里添加，再在需要的位置写 ${NAME}。",
);
/** Shared keys the task runner reads itself (src/accounts.ts), shown as their own section rather than as MCP keys. */
export const CLAUDE_KEYS = [
  { name: "CLAUDE_CODE_OAUTH_TOKEN", label: () => L("Claude login", "Claude 登录"), hint: () => L("Token from `claude setup-token` (valid one year)", "`claude setup-token` 输出的令牌（一年有效）") },
  { name: "ANTHROPIC_API_KEY", label: () => "API Key", hint: () => L("Used when the subscription runs out", "订阅额度用尽时使用") },
  { name: "ANTHROPIC_BASE_URL", label: () => "Base URL", hint: () => L("Optional, for a gateway or proxy", "可选，用于网关或代理") },
];
export const ACCOUNTS_HINT = () => L(
  "Every AI account the machines can use: Claude, Codex and Antigravity alike. Higher priority is used first; when one runs out of quota the next takes over, and it is used again as soon as it resets. Turn off “Use this account” in its editor to pause it on every machine. Claude accounts are entered once here and shared by every machine (get a subscription token with `claude setup-token`); Codex uses each machine's own `codex login`, Antigravity each machine's own sign-in (run `agy` once). A task that does not ask for a CLI uses Claude accounts before Codex; Antigravity runs only where a runner order includes it: set one under Automations, on a project, or for all work under Machines.",
  "这里管理各机器能用的所有 AI 账号，Claude、Codex 与 Antigravity 同级。优先级数字大的先用，额度用完换下一个，恢复后立即切回。在账号的编辑框里关闭「使用这个账号」可暂停它，所有机器都不再用它。Claude 账号在这里填一次，所有机器共用（订阅令牌用 `claude setup-token` 获取）；Codex 使用各机器自己的 `codex login`，Antigravity 使用各机器自己的登录（运行一次 `agy`）。任务未指定 CLI 时，先用 Claude 账号，再用 Codex；Antigravity 只在运行器顺序里包含它时才会用到：可在「自动化」、项目页或「执行节点」里设置。",
);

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
/** The plain name of a possibly numbered secret: ANTHROPIC_API_KEY_2 → ANTHROPIC_API_KEY. */
const unnumbered = (name: string) => name.replace(/_(?:[2-9]|[1-9]\d)$/, "");
/** Settings → Accounts: every AI account in one list, each with its own name, priority and credentials. */
export function AccountRows(props: { settings: Settings }) {
  const st = props.settings;
  void st.loadSecrets();
  const prefs = () => ((st.view()?.current as { claude_accounts?: Record<string, { label?: string; priority?: number; enabled?: boolean }> } | undefined)?.claude_accounts ?? {});
  const pref = (k: string) => prefs()[k] ?? {};
  const prioOf = (r: AccountRow) => Number(pref(r.pref).priority) || 0;
  const on = (r: AccountRow) => pref(r.pref).enabled !== false;
  const list = (): AccountRow[] => {
    const secrets = st.secrets() ?? [];
    const has = (n: string) => secrets.some((k) => k.name === n);
    const rows: AccountRow[] = [];
    if (has("CLAUDE_CODE_OAUTH_TOKEN")) rows.push({ pref: "default", cli: "claude", kind: "oauth", fallback: "claude", keys: ["CLAUDE_CODE_OAUTH_TOKEN"] });
    const team = secrets.filter((k) => TEAM_API_KEY.test(k.name));
    if (team.some((k) => k.name.startsWith("ANTHROPIC_API_KEY"))) rows.push({ pref: "api", cli: "claude", kind: "api", fallback: "claude-api", keys: team.map((k) => k.name), host: team.some((k) => k.name.startsWith("ANTHROPIC_BASE_URL")) });
    const named = new Map<string, AccountRow>();
    for (const k of secrets) {
      const x = k.name.match(ACCOUNT_KEY);
      if (!x) continue;
      const r = named.get(x[1]) ?? { pref: x[1].toLowerCase(), cli: "claude" as const, kind: "api" as const, fallback: x[1].toLowerCase(), keys: [], prefix: `CLAUDE_ACCOUNT_${x[1]}_` };
      if (x[2] === "TOKEN" && !x[3]) r.kind = "oauth";
      if (x[2] === "BASE_URL") r.host = true;
      r.keys.push(k.name);
      named.set(x[1], r);
    }
    rows.push(...[...named.values()].sort((a, b) => a.pref.localeCompare(b.pref)));
    rows.push({ pref: "codex.default", cli: "codex", kind: "login", fallback: "codex", keys: [] });
    rows.push({ pref: "agy.default", cli: "agy", kind: "login", fallback: "antigravity", keys: [] });
    // the order machines use them in: Claude, Codex, then Antigravity (the CLI preference), then within each CLI
    // src/accounts.ts byPriority: priority, then subscriptions before API keys
    const codex = (r: AccountRow) => ({ claude: 0, codex: 1, agy: 2 })[r.cli], api = (r: AccountRow) => (r.kind === "api" ? 1 : 0);
    return rows.map((r, i) => ({ r, i })).sort((x, y) => codex(x.r) - codex(y.r) || prioOf(y.r) - prioOf(x.r) || api(x.r) - api(y.r) || x.i - y.i).map((x) => x.r);
  };
  const shown = (r: AccountRow) => pref(r.pref).label || r.fallback;
  /** The credential (token or API key, not the host) an account uses: the plain name, else the lowest numbered one. */
  const keyOf = (r: AccountRow) => r.keys.filter((k) => !/BASE_URL/.test(k)).sort((a, b) => a.length - b.length || a.localeCompare(b))[0];
  /** Every Claude account's key, read once per change of the stored list, so each row can show its first and last
   *  characters and two accounts can be told apart without opening them. */
  const peek = signal<Record<string, string>>({});
  let peeked = "";
  effect(() => {
    const names = list().map(keyOf).filter((k): k is string => !!k);
    const stamp = names.map((n) => `${n}@${(st.secrets() ?? []).find((k) => k.name === n)?.updated ?? ""}`).join(",");
    if (stamp === peeked) return;
    peeked = stamp;
    // an empty answer (offline, a failed read) is tried again on the next change instead of being kept
    void st.revealSecrets(names).then((v) => { if (peeked !== stamp) return; peek.set(v); if (names.length && !Object.keys(v).length) peeked = ""; });
  });
  const peekOf = (r: AccountRow) => { const k = keyOf(r), v = k ? peek()[k] : undefined; return v ? maskSecret(v) : ""; };
  const kindText = (r: AccountRow) => r.cli === "codex" ? L("Codex · each machine's own login", "Codex · 各机器自己的登录")
    : r.cli === "agy" ? L("Antigravity · each machine's own sign-in", "Antigravity · 各机器自己的登录")
    : r.kind === "oauth" ? L("Claude · subscription token", "Claude · 订阅令牌") : apiKindText(r);
  /** "Claude · API Key · Host" for an API account with its own host. */
  const apiKindText = (r: AccountRow) => ["Claude", "API Key", ...(r.host ? ["Host"] : [])].join(" · ");

  /** What the machines report about an account: in use where, cooling down until when, or needing a sign-in. */
  const statusOf = (r: AccountRow): { label: string; variant: "neutral" | "info" | "warn" | "danger"; testID: string }[] => {
    if (!on(r)) return [{ label: L("Paused", "已暂停"), variant: "neutral", testID: "paused" }];
    const xs = st.hostAccounts().filter((a) => a.cli === r.cli && (a.cli === "claude" ? a.name : `${a.cli}.${a.name}`) === r.pref);
    const where = (hs: string[]) => (hs.length === 1 ? hs[0] : L(`${hs.length} machines`, `${hs.length} 台`));
    const hostsOf = (f: (a: (typeof xs)[number]) => boolean) => [...new Set(xs.filter(f).map((a) => a.host))];
    const out: { label: string; variant: "neutral" | "info" | "warn" | "danger"; testID: string }[] = [];
    const login = hostsOf((a) => a.state === "login");
    if (login.length) out.push({ label: L(`Sign-in needed · ${where(login)}`, `需要登录 · ${where(login)}`), variant: "danger", testID: "login" });
    // Each machine keeps its own cooldown and reports it in a heartbeat that can lag: drop ones already over, and
    // name the machines when only some are cooling, so "In use · 2 machines" beside it is not a contradiction (T-14132).
    const cool = xs.filter((a) => a.state === "cooldown" && !(a.until && Date.parse(a.until) <= Date.now()));
    if (cool.length) {
      const until = cool.map((a) => a.until ?? "").filter(Boolean).sort()[0];
      const coolHosts = [...new Set(cool.map((a) => a.host))];
      const which = coolHosts.length < new Set(xs.map((a) => a.host)).size ? ` · ${where(coolHosts)}` : "";
      out.push({ label: until ? L(`Cooling down${which} until ${dateTimeOf(until)}`, `冷却中${which} 至 ${dateTimeOf(until)}`) : L(`Cooling down${which}`, `冷却中${which}`), variant: "warn", testID: "cooldown" });
    }
    const using = hostsOf((a) => !!a.active);
    if (using.length) out.unshift({ label: L(`In use · ${where(using)}`, `使用中 · ${where(using)}`), variant: "info", testID: "active" });
    if (!out.length && xs.length) out.push({ label: L("Available", "可用"), variant: "neutral", testID: "ok" });
    return out;
  };

  const open = signal(false);
  /** The row being edited (its pref key), "" while adding a new account. */
  const editing = signal("");
  const name = signal(""), kind = signal<"oauth" | "api">("oauth"), token = signal(""), key = signal(""), base = signal(""), note = signal("");
  const label = signal(""), prio = signal(""), enabledDraft = signal(true);
  /** The edited account's stored credentials (secret name → value), read when the editor opens; null while loading. */
  const values = signal<Record<string, string> | null>(null);
  /** Credentials switched to a text field (secret name → new text); the others show as labels. */
  const drafts = signal<Record<string, string>>({});
  /** Set while a host is being added to an API account that has none. */
  const addingHost = signal(false);
  const cur = () => list().find((r) => r.pref === editing());
  const prioOk = () => !prio().trim() || /^-?\d{1,2}$/.test(prio().trim());
  const clean = () => name().trim().toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  const ok = () => prioOk() && (editing() ? true : !!clean() && (kind() === "oauth" ? !!token().trim() : !!key().trim()));
  const reset = () => {
    editing.set(""); name.set(""); kind.set("oauth"); token.set(""); key.set(""); base.set(""); note.set(""); label.set(""); prio.set("");
    enabledDraft.set(true); values.set(null); drafts.set({}); addingHost.set(false);
  };
  const edit = (r: AccountRow) => {
    reset();
    editing.set(r.pref);
    // show what is in effect now, not just placeholders
    label.set(pref(r.pref).label || r.fallback);
    prio.set(String(Number(pref(r.pref).priority) || 0));
    enabledDraft.set(on(r));
    if (r.keys.length) void st.revealSecrets(r.keys).then((v) => { if (editing() === r.pref) values.set(v); });
    else values.set({});
    open.set(true);
  };
  const savePref = (k: string, enabled?: boolean) => {
    const p = prio().trim();
    const l = label().trim(), fb = cur()?.fallback;
    return st.save({ claude_accounts: { [k]: { label: l === fb ? "" : l, priority: p ? Number(p) : null, ...(enabled === undefined ? {} : { enabled }) } } });
  };
  /** Secret names of a Claude row's credentials. */
  const names = (r: AccountRow) => r.prefix ? { token: r.prefix + "TOKEN", key: r.prefix + "API_KEY", base: r.prefix + "BASE_URL" }
    : { token: "CLAUDE_CODE_OAUTH_TOKEN", key: "ANTHROPIC_API_KEY", base: "ANTHROPIC_BASE_URL" };
  const savedAt = (n: string) => (st.secrets() ?? []).find((k) => k.name === n)?.updated?.slice(0, 10);
  const submit = async () => {
    const r = cur();
    if (r) {
      // only credentials opened for editing and actually changed are written; an emptied field keeps the stored value
      const n = names(r);
      let done = true;
      // a value shown from an old numbered name (NAME_2) is saved under the plain name
      for (const [secret, v] of Object.entries(drafts())) {
        const t = v.trim(), to = unnumbered(secret);
        if (done && t && (t !== values()?.[secret] || to !== secret)) { done = await st.putSecret(to, t); if (done) values.update((v) => ({ ...v, [to]: t })); }
      }
      if (r.kind === "api" && done && base().trim()) { done = await st.putSecret(n.base, base().trim()); if (done) values.update((v) => ({ ...v, [n.base]: base().trim() })); }
      if (r.kind === "api" && done) done = (await tidy(n.key)) && (await tidy(n.base));
      if (done) { open.set(false); await savePref(r.pref, enabledDraft() === on(r) ? undefined : enabledDraft()); }
      return;
    }
    const n = clean();
    if (!/^[A-Z]/.test(n)) return note.set(L("Start the name with a letter", "名称需以字母开头"));
    if (list().some((a) => a.prefix === `CLAUDE_ACCOUNT_${n}_`)) return note.set(L(`“${n.toLowerCase()}” already exists`, `已经有「${n.toLowerCase()}」了`));
    const p = `CLAUDE_ACCOUNT_${n}_`;
    const done = kind() === "oauth" ? await st.putSecret(p + "TOKEN", token().trim())
      : (await st.putSecret(p + "API_KEY", key().trim())) && (!base().trim() || (await st.putSecret(p + "BASE_URL", base().trim())));
    // a new account starts switched on, even when a deleted one of the same name had been switched off
    if (done) { await st.save({ claude_accounts: { [n.toLowerCase()]: { enabled: true } } }); if (label().trim() || prio().trim()) await savePref(n.toLowerCase()); open.set(false); reset(); }
  };
  /** Leave one stored value under the plain name and delete the numbered extras Noob 1.2.11 could add: the one in use
   *  (the plain name, else the lowest number) stays, the others go. Without the revealed value nothing is moved. */
  const tidy = async (plain: string) => {
    const stored = numberedNames(st.secrets() ?? [], plain), extra = stored.filter((x) => x.name !== plain);
    if (!extra.length) return true;
    if (!stored.some((x) => x.name === plain) && !values()?.[plain]) {
      const v = values()?.[extra[0].name];
      if (!v || !(await st.putSecret(plain, v))) return !v;
      values.update((m) => ({ ...m, [plain]: v }));
    }
    for (const x of extra) if (!(await st.putSecret(x.name, null))) return false;
    return true;
  };
  /** The stored secret name of the edited account's key (or host): the plain name, else an old numbered one. */
  const storedOf = (which: "key" | "base") => { const r = cur(); return r ? numberedNames(st.secrets() ?? [], names(r)[which])[0]?.name : undefined; };
  const removeHost = async () => {
    const r = cur();
    if (!r) return;
    const res = await showAlert({
      title: L("Delete Host?", "删除 Host？"),
      description: L("Machines call the official Anthropic API with this key within a minute.", "各机器一分钟内改用这个 Key 直连 Anthropic 官方 API。"),
      actions: [{ id: "cancel", label: L("Cancel", "取消"), role: "cancel" }, { id: "delete", label: L("Delete", "删除"), role: "destructive" }],
    });
    if (res.action !== "delete") return;
    const hosts = numberedNames(st.secrets() ?? [], names(r).base);
    drafts.update((d) => Object.fromEntries(Object.entries(d).filter(([k]) => !hosts.some((h) => h.name === k))));
    for (const h of hosts) if (!(await st.putSecret(h.name, null))) return;
  };
  const remove = async (r: AccountRow) => {
    const res = await showAlert({
      title: L(`Delete account ${shown(r)}?`, `删除账号 ${shown(r)}？`),
      description: L("Machines stop using it at their next key refresh (within a minute).", "各机器在下次刷新密钥时（一分钟内）停止使用它。"),
      actions: [{ id: "cancel", label: L("Cancel", "取消"), role: "cancel" }, { id: "delete", label: L("Delete", "删除"), role: "destructive" }],
    });
    if (res.action === "delete") { open.set(false); for (const k of r.keys) await st.putSecret(k, null); }
  };
  /** One stored credential in the editor: a label (keys masked) until Edit turns it into a field holding the old value. */
  const credential = (secret: string, title: string, masked: boolean, del?: () => void) => (
    <CredentialRow title={title} masked={masked} value={values() ? values()![secret] ?? null : undefined} at={savedAt(secret)}
      draft={drafts()[secret]} onDraft={(v) => drafts.update((d) => ({ ...d, [secret]: v }))} onDelete={del} testID={`account-cred-${secret.toLowerCase()}`} />
  );
  const heading = (t: string) => <Text style={{ fontSize: 13, fontWeight: "600", color: colors.text }}>{t}</Text>;
  return (
    <>
      <Each of={list()} key={(r) => r.pref}>
        {(r) => (
          <SettingsItem testID={`account-${r().pref}`} onPress={() => edit(r())} style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
              <Text style={{ fontSize: 14.5, color: on(r()) ? colors.text : colors.muted, numberOfLines: 1 }}>{shown(r())}</Text>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8, minWidth: 0 }}>
                <Text style={{ fontSize: 12.5, color: colors.faint, numberOfLines: 1, flexShrink: 1 }}>{[kindText(r()), L(`priority ${prioOf(r())}`, `优先级 ${prioOf(r())}`)].join(" · ")}</Text>
                <If when={peekOf(r())}>
                  <Text testID={`account-peek-${r().pref}`} style={{ fontFamily: MONO, fontSize: 12, color: colors.faint, numberOfLines: 1, flexShrink: 0, userSelect: "none" }}>{peekOf(r())}</Text>
                </If>
              </View>
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 1, minWidth: 0 }}>
              <Each of={statusOf(r())} key={(b) => b.testID}>
                {(b) => <View testID={`account-status-${r().pref}-${b().testID}`}><Badge label={b().label} variant={b().variant} /></View>}
              </Each>
            </View>
            <Icon name="chevron" size={14} tint={colors.faint} />
          </SettingsItem>
        )}
      </Each>
      <SetRow label={L("Add account", "添加账号")} tone="accent" leading={<Icon name="plus" size={16} tint={colors.info} />} onPress={() => { reset(); open.set(true); }} testID="account-new" />
      <FormDialog
        testID="account-editor"
        scroll
        open={open()}
        onClose={() => open.set(false)}
        title={editing() ? L("Edit account", "编辑账号") : L("Add account", "添加账号")}
        subtitle={cur() ? kindText(cur()!) : L("Every machine can use it; pick it on a machine's page.", "所有机器都能使用，在机器详情页选择。")}
        footer={
          <>
            <If when={cur()?.keys.length}>
              <Button label={L("Delete", "删除")} variant="ghost" tone="danger" onPress={() => { const r = cur(); if (r) void remove(r); }} testID="account-delete" />
            </If>
            <View style={{ flex: 1 }} />
            <Button label={L("Cancel", "取消")} variant="ghost" onPress={() => open.set(false)} testID="account-cancel" />
            <Button label={editing() ? L("Save", "保存") : L("Add", "添加")} variant="primary" disabled={!ok()} onPress={() => void submit()} testID="account-save" />
          </>
        }
      >
        <If when={editing()} else={
        <>
        <Field label={L("Name", "名称")} value={name()} onChange={(v) => { name.set(v); note.set(""); }} placeholder="work" testID="account-name" autoFocus />
        <Segmented value={kind()} onChange={(v) => kind.set(v)} fill
          options={[{ value: "oauth", label: L("Claude subscription", "Claude 订阅") }, { value: "api", label: "Claude API Key" }] as const} />
        <If when={kind() === "oauth"}>
          <Field label={L("Token", "令牌")} value={token()} onChange={token.set} testID="account-token"
            hint={L("Run `claude setup-token` and paste what it prints", "运行 `claude setup-token`，粘贴输出的令牌")} />
        </If>
        <If when={kind() === "api"}>
          <Field label="API Key" value={key()} onChange={key.set} testID="account-key"
            hint={L("For another key, add another account.", "另一个 Key 请另建一个账号。")} />
          <Field label="Host" value={base()} onChange={base.set} placeholder="https://api.anthropic.com" testID="account-base"
            hint={L("Optional, for a gateway or proxy", "可选，用于网关或代理")} />
        </If>
        </>
        }>
          <Field label={L("Display name", "显示名称")} value={label()} onChange={label.set} placeholder={cur()?.fallback ?? ""} testID="account-label" maxLength={40} />
          <If when={cur()?.kind === "oauth" && cur()?.cli === "claude"}>
            <View style={{ gap: 6 }}>
              {heading(L("Token", "令牌"))}
              {credential(names(cur()!).token, L("Token", "令牌"), true)}
            </View>
          </If>
          <If when={cur()?.kind === "api"}>
            <View testID="account-keys" style={{ gap: 6 }}>
              {heading("API Key")}
              {credential(storedOf("key") ?? names(cur()!).key, "API Key", true)}
            </View>
            <View testID="account-hosts" style={{ gap: 6 }}>
              {heading("Host")}
              <If when={storedOf("base")}>
                {credential(storedOf("base")!, "Host", false, () => void removeHost())}
              </If>
              <If when={!storedOf("base") && !addingHost()}>
                <Text style={{ fontSize: 13, color: colors.faint }}>{L("None: the official Anthropic API", "未设置：使用 Anthropic 官方 API")}</Text>
                <Button size="sm" variant="ghost" label={L("Set Host", "设置 Host")} onPress={() => addingHost.set(true)} testID="account-add-base" />
              </If>
              <If when={!storedOf("base") && addingHost()}>
                <Field label="Host" value={base()} onChange={base.set} placeholder="https://api.anthropic.com" testID="account-base" autoFocus
                  hint={L("For a gateway or proxy", "用于网关或代理")} />
              </If>
            </View>
          </If>
          <If when={cur()?.cli === "codex"}>
            <Text style={{ fontSize: 13, color: colors.faint }}>{L("Codex signs in on each machine with `codex login`; nothing to paste here.", "Codex 在各机器上用 `codex login` 登录，这里不需要填写令牌。")}</Text>
          </If>
          <If when={cur()?.cli === "agy"}>
            <Text style={{ fontSize: 13, color: colors.faint }}>{L("Antigravity signs in on each machine: run `agy` there once. A machine with several signed-in accounts lists them under [[accounts]] (cli = \"agy\") and picks one on its page; nothing to paste here.", "Antigravity 在各机器上登录：在那台机器上运行一次 `agy`。同一台机器登录了多个账号时，在 [[accounts]] 里按名称列出（cli = \"agy\"），再在机器详情页选择；这里不需要填写令牌。")}</Text>
          </If>
        </If>
        <Field label={L("Priority", "优先级")} value={prio()} onChange={(v) => { prio.set(v); note.set(""); }} placeholder="0" keyboardType="number-pad" maxLength={3} testID="account-priority"
          hint={prioOk() ? L("Higher is used first while it has quota (-99 to 99). Equal: subscriptions before API keys.", "数字大的先用，额度用完才换下一个，恢复后立即切回（-99 到 99）。相同时订阅先于 API Key。") : L("Enter a whole number from -99 to 99", "请输入 -99 到 99 的整数")} />
        <If when={editing()}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <Text style={{ fontSize: 13.5, color: colors.text }}>{L("Use this account", "使用这个账号")}</Text>
              <Text style={{ fontSize: 12.5, color: colors.faint }}>{L("Off pauses it on every machine until switched back on.", "关闭后所有机器暂停使用，直到重新打开。")}</Text>
            </View>
            <Switch testID="account-enabled" label={L("Use this account", "使用这个账号")} checked={enabledDraft()} onChange={enabledDraft.set} />
          </View>
        </If>
        <If when={note()}><Text style={{ fontSize: 13, color: colors.danger }}>{note()}</Text></If>
      </FormDialog>
    </>
  );
}
