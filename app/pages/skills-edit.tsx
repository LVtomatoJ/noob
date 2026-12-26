// Creating and editing a skill: both keep unsaved text across page navigation and clear it when signing in to another server.
import { cleanup, signal, untracked, View } from "nsh";
import { type Desk, keepsWriting } from "../desk";
import { L } from "../i18n";
import { failure, Field, FieldHint, giveUp, Problem, TextArea } from "../parts";
import type { SkillDetail } from "../skills";
import { BarButton, Button, colors, dense, Group, H, Icon, Panel, Row, Screen, T, V } from "../ui";
import { describeProblem, DESCRIPTION_HINT, editSkill, NAME, opaque, ScopePicker, skillParts } from "./skills-common";

// ---------------------------------------------------------------- new skill
/** The new skill being written: leaving the page or closing the panel does not lose it. */
const fresh = { name: signal(""), scope: signal(""), description: signal(""), body: signal("") };
const startOver = () => { for (const field of Object.values(fresh)) field.set(""); };
export const newSkillOpen = signal(false);
/** Skills created in this session stay visible in their scope group instead of folding under Unused. */
export const createdIds = signal<Set<string>>(new Set());
const markCreated = (id: string) => createdIds.update((s) => new Set([...s, id]));
keepsWriting(() => { startOver(); newSkillOpen.set(false); createdIds.set(new Set()); });

export function openNewSkill() {
  newSkillOpen.set(true);
}

function useNewSkill(d: Desk, onDone: (createdId?: string) => void) {
  d.skills.open();
  const { name, scope, description, body } = fresh;
  const busy = signal(false), error = signal("");
  const taken = () => L(`There is already a skill called ${name()} there.`, `那里已经有叫 ${name()} 的 Skill 了。`);
  const dirty = () => !!(name() || description().trim() || body().trim());
  const save = async () => {
    const id = scope() ? `${scope()}/${name()}` : name();
    const wrong = !NAME.test(name()) ? L("The name may have a-z, 0-9 and single dashes between them, up to 64.", "名称只能用小写字母、数字和中间的单个短横线，最多 64 个字符。")
      : d.skills.list()?.some((s) => s.id === id && (s.version || s.pending)) ? taken() : describeProblem(description()) || (!body().trim() ? L("Write the method itself.", "还没写做法。") : "");
    error.set(wrong);
    if (wrong || busy()) return;
    busy.set(true);
    const r = await d.skills.act("save", { scope: scope(), name: name(), base: 0, files: [{ path: "SKILL.md", text: editSkill(`---\nname: ${name()}\n---\n`, description().trim(), body()) }] });
    busy.set(false);
    if (!r.ok) return void error.set(r.status === 409 && r.data?.version !== undefined ? taken() : failure(r));
    const createdName = name();
    markCreated(id);
    startOver();
    d.settings.toast.show(L(`Created ${createdName}`, `已新建 ${createdName}`));
    onDone(id);
  };
  const cancel = async () => {
    if (dirty() && !(await giveUp())) return;
    startOver();
    error.set("");
    onDone();
  };
  return { name, scope, description, body, busy, error, save, cancel };
}

function NewSkillFields(props: { desk: Desk; form: ReturnType<typeof useNewSkill> }) {
  const f = props.form;
  return (
    <V gap={16}>
      <Field testID="skill-name" label={L("Name", "名称")} value={f.name()} onChange={(x) => f.name.set(x.trim())} placeholder="release-notes" maxLength={64}
        hint={L("Lowercase letters, digits and dashes. It cannot be changed later.", "小写字母、数字和短横线，以后不能改。")} />
      <ScopePicker desk={props.desk} scope={f.scope()} onPick={(x) => f.scope.set(x)} />
      <TextArea testID="skill-description" label={L("When to use it", "什么时候用")} value={f.description()} onChange={(x) => f.description.set(x)} minHeight={64} hint={DESCRIPTION_HINT()}
        placeholder={L("Use when writing the release notes of a version.", "写某个版本的更新说明时用。")} />
      <TextArea testID="skill-body" mono label={L("How it is done (Markdown)", "做法（Markdown）")} value={f.body()} onChange={(x) => f.body.set(x)} minHeight={dense() ? 180 : 220}
        placeholder={L("Steps, how to tell it is right, what to avoid.", "步骤、怎样算做对、要避开什么。")} />
      <Problem testID="skill-error" text={f.error()} />
    </V>
  );
}

/** Sheet on a phone, dialog in a window: opened by the "+" button on the Skills list. */
export function NewSkillPanel(props: { desk: Desk }) {
  const d = props.desk;
  const form = useNewSkill(d, (id) => {
    newSkillOpen.set(false);
    if (id) d.pick({ name: "skill", id });
  });
  return (
    <Panel
      testID="new-skill-page"
      open={newSkillOpen()}
      title={L("New skill", "新建 Skill")}
      sub={dense() ? L("Write down once how something is done. Noob can use it right away.", "把一件事的做法写一次，Noob 马上就能用。") : undefined}
      width={500}
      tall
      fields
      onClose={() => { if (dense()) newSkillOpen.set(false); else void form.cancel(); }}
      action={dense() ? undefined : <BarButton testID="skill-create" primary text={L("Create", "新建")} label={L("Create", "新建")} disabled={form.busy()} onPress={() => void form.save()} />}
      foot={dense() ? (
        <H gap={8} style={{ justifyContent: "flex-end" }}>
          <Button testID="new-skill-cancel" variant="ghost" label={L("Cancel", "取消")} disabled={form.busy()} onPress={() => void form.cancel()} />
          <Button testID="skill-create" variant="primary" loading={form.busy()} label={L("Create", "新建")} onPress={() => void form.save()} />
        </H>
      ) : undefined}
    >
      <NewSkillFields desk={d} form={form} />
    </Panel>
  );
}

/** Direct route `{ name: "skill", id: "" }`: kept working for links and deep routes. */
export function NewSkillScreen(props: { desk: Desk }) {
  const d = props.desk;
  const form = useNewSkill(d, (id) => {
    d.back();
    if (id) d.open({ name: "skill", id });
  });
  return (
    <Screen testID="new-skill-page" title={L("New skill", "新建 Skill")} sub={L("Write down once how something is done. Noob can use it right away.", "把一件事的做法写一次，Noob 马上就能用。")}
      foot={
        <H gap={8} style={{ justifyContent: "flex-end" }}>
          <Button testID="new-skill-cancel" variant="ghost" label={L("Cancel", "取消")} disabled={form.busy()} onPress={() => void form.cancel()} />
          <Button testID="skill-create" variant="primary" loading={form.busy()} label={L("Create", "新建")} onPress={() => void form.save()} />
        </H>
      }
    >
      <NewSkillFields desk={d} form={form} />
    </Screen>
  );
}

// ---------------------------------------------------------------- edit skill
/** An edit of a skill. It stays one of the version it was opened from, whatever arrives meanwhile, and outlives its page:
 *  leaving with unsaved text loses nothing. */
const newEdit = (from: SkillDetail) => {
  const was = skillParts(from.files.find((f) => f.path === "SKILL.md")?.text ?? "");
  return { from, was, description: signal(was.description), body: signal(was.body), note: signal(""), text: signal<Record<string, string>>({}), base: signal(from.version), newer: signal(0) };
};
const edits = new Map<string, ReturnType<typeof newEdit>>();
/** Requested from another screen (e.g. "去改它" in Versions): the skill opens straight into editing once loaded. */
const pendingEdit = signal<string | null>(null);
keepsWriting(() => { edits.clear(); pendingEdit.set(null); });

export const hasEdit = (id: string) => edits.has(id);
export const requestEdit = (id: string) => pendingEdit.set(id);
export const consumeEditRequest = (id: string) => { if (untracked(pendingEdit) !== id) return false; pendingEdit.set(null); return true; };

export function EditSkill(props: { desk: Desk; skill: SkillDetail; done: () => void }) {
  const d = props.desk, id = untracked(() => props.skill.id);
  if (!edits.has(id)) edits.set(id, newEdit(untracked(() => props.skill)));
  const { from, was, description, body, note, text, base, newer } = edits.get(id)!;
  const md = from.files.find((f) => f.path === "SKILL.md")?.text ?? "";
  const others = from.files.filter((f) => f.path !== "SKILL.md");
  const shown = signal<string[]>([]), busy = signal(false), error = signal("");
  const dirty = () => description() !== was.description || body() !== was.body || others.some((f) => f.path in text() && text()[f.path] !== f.text);
  const leave = () => { edits.delete(id); props.done(); };
  const cancel = async () => { if (!dirty() || (await giveUp())) leave(); };
  cleanup(() => { if (!untracked(dirty)) edits.delete(id); });
  const save = async () => {
    const wrong = describeProblem(description());
    error.set(wrong);
    if (wrong || busy() || !dirty()) return;
    busy.set(true); newer.set(0);
    let raw: { path: string; content: string }[] = [];
    if (from.files.some(opaque)) {
      const r = await d.hub.api("POST", "/api/skills/fetch", { want: [{ id: from.id, version: from.version }] });
      raw = (r.data?.skills as { files?: typeof raw }[] | undefined)?.[0]?.files ?? [];
      if (!r.ok || from.files.some((f) => opaque(f) && !raw.some((x) => x.path === f.path))) {
        busy.set(false);
        return void error.set(`${L("Not saved: the skill’s other files could not be read.", "没有保存：读不到这个 Skill 的其他文件。")} ${r.ok ? "" : failure(r)}`.trim());
      }
    }
    const files = from.files.map((f) => ({
      path: f.path, ...(f.exec ? { exec: true } : {}),
      ...(opaque(f) ? { content: raw.find((x) => x.path === f.path)!.content } : { text: f.path === "SKILL.md" ? editSkill(md, description().trim(), body()) : text()[f.path] ?? f.text }),
    }));
    const r = await d.skills.act("save", { scope: from.scope, name: from.name, base: base(), note: note().trim(), files });
    busy.set(false);
    if (r.ok) {
      d.settings.toast.show(L("Saved, next run uses the new version", "已保存，下一次就按新的做"));
      return leave();
    }
    if (r.status === 409 && r.data?.version !== undefined) { newer.set(Number(r.data.version)); return; }
    error.set(failure(r));
  };

  const fields = () => (
    <V testID="skill-edit" gap={16}>
      <TextArea testID="skill-description" label={L("When to use it", "什么时候用")} value={description()} onChange={(x) => description.set(x)} minHeight={64} hint={DESCRIPTION_HINT()} />
      <TextArea testID="skill-body" mono label={L("How it is done (Markdown)", "做法（Markdown）")} value={body()} onChange={(x) => body.set(x)} minHeight={dense() ? 220 : 240} />
      <If when={others.length}>
        <Group title={L("Files that come with it", "附带的文件")}>
          <Each of={others} key={(f) => f.path}>
            {(f) => (
              <View>
                <Row
                  testID={`edit-file-${f().path}`}
                  icon={f().exec ? "terminal" : "document"}
                  iconTint={colors.muted}
                  title={f().path}
                  sub={opaque(f()) ? L("Not a text file: kept as it is.", "不是文本文件，会原样保留。") : f().exec ? L("A program Noob can run", "Noob 会运行的程序") : undefined}
                  end={opaque(f()) ? undefined : <Icon name={shown().includes(f().path) ? "chevron-down" : "chevron"} size={14} tint={colors.faint} />}
                  onPress={opaque(f()) ? undefined : () => shown.update((s) => (s.includes(f().path) ? s.filter((x) => x !== f().path) : [...s, f().path]))}
                />
                <If when={shown().includes(f().path)}>
                  <View style={{ paddingHorizontal: 14, paddingBottom: 12 }}>
                    <TextArea testID={`edit-text-${f().path}`} name={f().path} mono value={text()[f().path] ?? f().text ?? ""} onChange={(x) => text.update((t) => ({ ...t, [f().path]: x }))} minHeight={160} />
                  </View>
                </If>
              </View>
            )}
          </Each>
        </Group>
      </If>
      <Field testID="skill-note" label={L("What did you change, and why? (optional)", "改了什么，为什么？（可以不填）")} value={note()} onChange={(x) => note.set(x)}
        hint={props.skill.pending ? L("Saving also closes the change that waits for you: it was made for the old text.", "保存后，等你确认的那条改动会作废，因为它是照旧内容写的。") : L("Next run uses the new version.", "保存后，下一次就按新的做。")} />
      <Problem testID="skill-error" text={error()} />
      <If when={newer()}>
        <V testID="skill-conflict" gap={8}>
          <View role="alert">
            <T t="subh" c={colors.warn}>{L(`Not saved: it was changed while you were editing (now v${newer()}). Your text is still here.`, `没有保存：你编辑时它被改过了（现在是 v${newer()}）。你写的内容还在。`)}</T>
          </View>
          <H gap={8} style={{ flexWrap: "wrap" }}>
            <Button testID="skill-save-mine" size="sm" label={L("Save mine as the newest", "以我的为准保存")} onPress={() => { base.set(newer()); void save(); }} />
          </H>
          <FieldHint text={L("The other version stays in the history.", "另一版会留在历史里。")} />
        </V>
      </If>
    </V>
  );

  return (
    <If when={dense()} else={
      <Panel
        testID="skill-edit-panel"
        open
        title={L(`Edit ${from.name}`, `编辑 ${from.name}`)}
        tall
        fields
        onClose={() => void cancel()}
        action={<BarButton testID="skill-save" primary text={L("Save", "保存")} label={L("Save", "保存")} disabled={!dirty() || !!newer() || busy()} onPress={() => void save()} />}
        foot={
          <H gap={8} style={{ justifyContent: "flex-end" }}>
            <Button testID="skill-cancel" variant="ghost" label={L("Cancel", "取消")} disabled={busy()} onPress={() => void cancel()} />
          </H>
        }
      >
        {fields()}
      </Panel>
    }>
      <Group title={L("Method", "做法")}>
        <View style={{ padding: 16, gap: 16 }}>
          {fields()}
          <H gap={8} style={{ justifyContent: "flex-end" }}>
            <Button testID="skill-cancel" size="sm" variant="ghost" label={L("Cancel", "取消")} disabled={busy()} onPress={() => void cancel()} />
            <Button testID="skill-save" size="sm" variant="primary" loading={busy()} disabled={!dirty() || !!newer()} label={L("Save", "保存")} onPress={() => void save()} />
          </H>
        </View>
      </Group>
    </If>
  );
}
