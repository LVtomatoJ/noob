// Shared keys are write-only. Account credentials have their own editor.
import { signal } from "nsh";
import { L } from "../i18n";
import { ago, Field } from "../parts";
import { Row } from "../ui";
import { CLAUDE_KEYS, ACCOUNT_KEY, TEAM_API_KEY } from "./accounts";
import { DISCORD_KEYS } from "./discord";
import { Editor } from "./editor";
import { SLACK_KEYS } from "./slack";
import type { Settings } from "./store";

const accountKey = (name: string) => CLAUDE_KEYS.some((c) => c.name === name) || ACCOUNT_KEY.test(name) || TEAM_API_KEY.test(name);
const NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;

export function openSecret(st: Settings, name = "") {
  const d = st.secretDraft;
  d.name.set(name); d.value.set(""); d.note.set(""); d.editing.set(name);
}

export function SecretRows(props: { settings: Settings }) {
  const st = props.settings, loading = signal(!st.secrets());
  void st.loadSecrets().finally(() => loading.set(false));
  const list = () => (st.secrets() ?? []).filter((k) => !accountKey(k.name));
  return (
    <>
      <If when={!list().length}>
        <Row title={loading() ? L("Loading…", "读取中…") : !st.secrets() ? L("Keys unavailable", "暂时无法读取密钥") : L("No keys yet", "还没有密钥")} />
      </If>
      <Each of={list()} key={(k) => k.name}>
        {(k) => <Row testID={`secret-row-${k().name}`} icon="key" title={k().name} lines={2} go
          label={L(`Replace key ${k().name}`, `替换密钥 ${k().name}`)} onPress={() => openSecret(st, k().name)} />}
      </Each>
      <If when={st.secrets()}><Row testID="secret-new" icon="plus" title={L("Add key", "添加密钥")} onPress={() => openSecret(st)} /></If>
      <SecretEditor settings={st} />
    </>
  );
}

/** Slack and Discord use the same editor with the name already filled in. */
export function SecretEditor(props: { settings: Settings }) {
  const st = props.settings, d = st.secretDraft;
  const isNew = () => d.editing() === "";
  const name = () => d.editing() || d.name().trim();
  const saved = () => st.secrets()?.find((k) => k.name === d.editing()), stored = () => !isNew() && !!saved();
  const known = () => [...CLAUDE_KEYS, ...SLACK_KEYS, ...DISCORD_KEYS].find((k) => k.name === d.editing());
  const title = () => {
    if (isNew()) return L("Add key", "添加密钥");
    const label = known()?.label();
    if (!label) return L("Replace key", "替换密钥");
    return stored() ? L(`Replace ${label}`, `替换 ${label}`) : L(`Set ${label}`, `设置 ${label}`);
  };
  const close = () => { d.editing.set(undefined); d.value.set(""); d.note.set(""); };
  const refuse = (why: string) => { d.note.set(why); return false; };
  const save = async (remove = false) => {
    const n = name(), prefix = SLACK_KEYS.find((k) => k.name === n)?.prefix;
    if (!NAME.test(n)) return refuse(L("Use letters, digits and _. Start with a letter or _.", "名称只能用字母、数字和 _，不能以数字开头。"));
    if (isNew() && st.secrets()?.some((k) => k.name === n)) return refuse(L(`“${n}” already exists`, `已经有「${n}」了`));
    if (isNew() && accountKey(n)) return refuse(L("Add this credential under Models & accounts.", "请在「模型与账号」里添加这个凭据。"));
    if (!remove && prefix && !d.value().trim().startsWith(prefix)) return refuse(L(`This token starts with ${prefix}`, `这个令牌以 ${prefix} 开头`));
    st.error.set("");
    if (await st.putSecret(n, remove ? null : prefix || n === "DISCORD_BOT_TOKEN" ? d.value().trim() : d.value())) return true;
    return refuse(st.error());
  };
  return (
    <Editor id="secret" settings={st} open={d.editing() !== undefined} title={title()} close={close} note={d.note()}
      ready={!!st.secrets() && !!name() && !!d.value().trim()} save={() => save()}
      action={isNew() ? L("Add", "添加") : stored() ? L("Replace", "替换") : L("Save", "保存")}
      confirm={stored() ? L(`Replace ${name()} on every machine?`, `替换所有机器上的 ${name()}？`) : undefined}
      remove={stored() ? { question: L(`Delete ${name()} from every machine?`, `从所有机器删除 ${name()}？`), run: () => save(true) } : undefined}>
      {(submit) => <>
        <If when={isNew()} else={<Row title={name()} lines={0} sub={[known()?.hint(), saved() && L(`Saved ${ago(saved()!.updated)}`, `${ago(saved()!.updated)}保存`)].filter(Boolean).join("\n")} subLines={0} />}>
          <Field label={L("Name", "名称")} value={d.name()} onChange={(v) => { d.name.set(v); d.note.set(""); }} placeholder="GITHUB_TOKEN"
            testID="secret-name" autoFocus hint={L("Use ${NAME} in an MCP server.", "在 MCP 服务里写成 ${NAME}。")} />
        </If>
        <Field testID="secret-value" label={stored() ? L("New value", "新的值") : L("Value", "值")}
          value={d.value()} onChange={(v) => { d.value.set(v); d.note.set(""); }} onSubmit={submit}
          masked placeholder={L("Paste it here", "粘贴到这里")} autoFocus={!isNew()}
          hint={L("Every machine can use it. Once saved, it can only be replaced or deleted.", "所有机器都能用。保存后只能替换或删除，不能再看。")} />
      </>}
    </Editor>
  );
}
