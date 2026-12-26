// The owner's own commands.
import { BUILTIN_COMMANDS, savedCommands, type Command } from "../hub";
import { L } from "../i18n";
import { Field, TextArea } from "../parts";
import { Row } from "../ui";
import { Editor } from "./editor";
import type { Settings } from "./store";

export function CommandRows(props: { settings: Settings }) {
  const st = props.settings, { name, text, editing, note } = st.commandDraft;
  const saved = () => savedCommands(st.view());
  const isNew = () => editing() === "";
  const clean = () => name().trim().replace(/^\//, "").replace(/\s+/g, "-");
  const open = (c?: Command) => {
    name.set(c?.name ?? ""); text.set(c?.text ?? ""); note.set("");
    editing.set(c?.name ?? "");
  };
  const refuse = (why: string) => { note.set(why); return false; };
  const save = async (remove = false) => {
    if (!(await st.load())) return refuse(st.error());
    const n = clean(), t = text().trim(), list = saved();
    const i = list.findIndex((c) => c.name === editing());
    if (!isNew() && i < 0) return refuse(L("This command was removed.", "这条指令已被删除。"));
    if (!remove) {
      if (BUILTIN_COMMANDS().some((b) => b.name.replace(/\s+/g, "-") === n)) return refuse(L(`“${n}” is a built-in command`, `「${n}」是内置指令的名字`));
      if (list.some((c, j) => j !== i && c.name === n)) return refuse(L(`“/${n}” already exists`, `已经有一条「/${n}」`));
    }
    if (remove) list.splice(i, 1);
    else if (i < 0) list.push({ name: n, text: t });
    else list[i] = { name: n, text: t };
    await st.save({ commands: list });
    note.set(st.error());
    return !st.error();
  };
  return (
    <>
      <Row testID="command-row-builtin" icon="refresh" title={L("/Update all machines", "/更新所有机器")} trail={L("Built-in", "内置")}
        sub={L("Idle machines update and restart now. Busy ones finish their tasks first.", "空闲的机器马上更新并重启，有任务在跑的等跑完再更新。")} subLines={0} />
      <Each of={saved()} key={(c) => c.name}>
        {(c) => <Row testID={`command-row-${c().name}`} icon="cmd" title={`/${c().name}`} sub={c().text} subLines={2} go
          label={L(`Edit command ${c().name}`, `编辑指令 ${c().name}`)} onPress={() => open(c())} />}
      </Each>
      <Row icon="plus" title={L("New command", "新建指令")} onPress={() => open()} disabled={!st.view()} testID="command-new" />
      <Editor id="command" settings={st} open={editing() !== undefined} close={() => editing.set(undefined)}
        title={isNew() ? L("New command", "新建指令") : L("Edit command", "编辑指令")} sub={isNew() ? undefined : `/${editing()}`}
        note={note()} ready={!!clean() && !!text().trim()} save={() => save()} action={isNew() ? L("Add", "添加") : L("Save", "保存")}
        remove={isNew() ? undefined : { question: L(`Delete /${editing()}?`, `删除指令 /${editing()}？`), run: () => save(true) }}>
        {() => <>
          <Field testID="command-name" label={L("Name", "名称")} value={name()} onChange={(v) => { name.set(v); note.set(""); }} autoFocus={isNew()}
            placeholder={L("daily-report", "日报")} hint={L(`Type /${clean()} in the message box to use it.`, `在输入框里输入 /${clean()} 选用。`)} />
          <TextArea testID="command-text" label={L("Message to Noob", "发给 Noob 的话")} value={text()} onChange={(v) => { text.set(v); note.set(""); }}
            placeholder={L("Summarize today’s progress, one section per project. Put the conclusion first.", "把今天各项目的进展整理成日报发给我，按项目分段，每段先说结论。")} />
        </>}
      </Editor>
    </>
  );
}
