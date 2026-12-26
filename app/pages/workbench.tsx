// 工作台: what needs the owner, what went wrong, what is under way and what came out of it, in that order.
import { Text, View } from "nsh";
import type { Desk } from "../desk";
import { activityLine, isQueued } from "../hub";
import { L } from "../i18n";
import { Block, Empty, Line, Page, since, TaskLine } from "../parts";
import { alpha, Button, colors, Icon, Indicator, radius } from "../ui";
import { headline, problems, results } from "../workbench";

/** `foot`: the height the composer covers at the bottom. */
export function Workbench(props: { desk: Desk; foot: () => number }) {
  const d = props.desk;
  const s = d.hub.status;
  const waiting = d.waiting;
  const wrong = () => problems(s());
  const top = () => headline(s(), waiting().length + d.skills.pending(), wrong().length);
  const queued = () => (s()?.recent ?? []).filter((t) => isQueued(t.state));
  return (
    <Page testID="workbench" wide={d.wide()} foot={props.foot}>
      <View testID="workbench-head" style={{ gap: 4 }}>
        <Text role="header" style={{ fontSize: d.wide() ? 26 : 23, lineHeight: d.wide() ? 34 : 30, fontWeight: "600", letterSpacing: -0.4, color: colors.text }}>{s() ? top().title : L("Loading…", "读取中…")}</Text>
        <Text style={{ fontSize: 14.5, lineHeight: 21, color: colors.muted, fontVariant: ["tabular-nums"] }}>{top().detail}</Text>
      </View>

      <Each of={d.sending()} key={(o) => o.id}>
        {(o) => (
          <View testID="answer-sent" style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingLeft: 14, paddingRight: 8, minHeight: 44, borderRadius: radius.card, borderCurve: "continuous", borderWidth: 0.5, borderColor: colors.border, backgroundColor: alpha(colors.text, 0.03) }}>
            <Icon name={o().failed ? "warning" : "check"} size={15} tint={o().failed ? colors.danger : colors.up} />
            <Text style={{ flex: 1, minWidth: 0, fontSize: 14, color: colors.text, numberOfLines: 1 }}>{o().failed ? L(`Not sent: ${o().text}`, `没有发出去：${o().text}`) : L(`Answered: ${o().text}`, `已答复：${o().text}`)}</Text>
            <Button size="sm" variant="ghost" label={o().failed ? L("Try again", "重试") : L("Undo", "撤回")} onPress={() => (o().failed ? d.resend(o().id) : d.undo(o().id))} />
          </View>
        )}
      </Each>

      <If when={waiting().length || d.skills.pending()}>
        <Block testID="needs-you" title={L("Needs your decision", "待你决定")} count={waiting().length + d.skills.pending()}>
          <View style={{ gap: 14 }}>
            <Each of={waiting()} key={(w) => w.event?.id ?? w.id}>
              {(w) => (
                <If when={w().event} else={<Line title={w().question || w().id} detail={w().id} mark={<Indicator status="waiting" />} onPress={w().task ? () => d.open({ name: "task", id: w().task! }) : undefined} />}>
                  {(e) => (
                    <View style={{ gap: 4 }}>
                      {d.card(e())}
                      <If when={w().task}><View style={{ alignSelf: "flex-start" }}><Button testID={`task-of-${w().id}`} size="sm" variant="ghost" label={L("Open its task", "打开所属任务")} onPress={() => d.open({ name: "task", id: w().task! })} /></View></If>
                    </View>
                  )}
                </If>
              )}
            </Each>
            <If when={d.skills.pending()}>
              <Line testID="skill-changes" title={L(`${d.skills.pending()} proposed skill ${d.skills.pending() === 1 ? "change" : "changes"}`, `${d.skills.pending()} 条 Skill 改动等你确认`)} detail={L("What Noob wants to do differently from now on, with the evidence.", "Noob 想改进的做法，附依据。")}
                mark={<Icon name="skill" size={16} tint={colors.accent} />} aside={<Icon name="chevron" size={15} tint={colors.faint} />} onPress={() => d.open({ name: "skills" })} />
            </If>
          </View>
        </Block>
      </If>

      <If when={wrong().length}>
        <Block testID="problems" title={L("Problems", "异常")} count={wrong().length}>
          <View>
            <Each of={wrong()} key={(p) => p.id}>
              {(p) => (
                <Line testID={`problem-${p().id}`} title={p().title} detail={p().detail} mark={<Icon name="warning" size={16} tint={p().tone === "danger" ? colors.danger : colors.warn} />}
                  onPress={p().route ? () => d.open(p().route!) : p().settings ? () => d.openSettings(p().settings) : undefined} />
              )}
            </Each>
          </View>
        </Block>
      </If>

      <Block testID="under-way" title={L("In progress", "进行中")} count={s()?.active.length || undefined}
        aside={<If when={queued().length}><Button size="sm" variant="ghost" testID="queued" label={L(`${queued().length} waiting`, `另有 ${queued().length} 个在排队或等待`)} onPress={() => d.open({ name: "tasks", state: "waiting" })} /></If>}>
        <View>
          <Each of={s()?.active ?? []} key={(t) => t.id}>
            {(t) => (
              <Line testID={`running-${t().id}`} title={t().title} end={since(t().started)} mark={<Indicator status="running" />}
                detail={[t().host, activityLine(t().activity)?.text].filter(Boolean).join(" · ")} onPress={() => d.open({ name: "task", id: t().id })} />
            )}
          </Each>
          <If when={s() && !s()!.active.length}><Empty text={L("Nothing is running. Say below what you need, or let the automations start on their own.", "现在没有任务在跑。可以在下面交代一件事，自动化到点也会自己开始。")} /></If>
        </View>
      </Block>

      <Block testID="results" title={L("Recent results", "近期成果")}
        aside={<View style={{ flexDirection: "row", gap: 4 }}>
          <Button size="sm" variant="ghost" testID="open-reports" label={L("Reports", "报告")} onPress={() => d.open({ name: "reports" })} />
          <Button size="sm" variant="ghost" testID="open-tasks" label={L("All tasks", "全部任务")} onPress={() => d.open({ name: "tasks" })} />
        </View>}>
        <View>
          <Each of={results(s())} key={(t) => t.id}>
            {(t) => <TaskLine task={{ ...t(), summary: t().summary ?? t().runs?.at(-1)?.summary?.split("\n")[0] }} onPress={(id) => d.open({ name: "task", id })} />}
          </Each>
          <If when={s() && !results(s()).length}><Empty text={L("Finished work shows here.", "完成的工作会出现在这里。")} /></If>
        </View>
      </Block>
    </Page>
  );
}
