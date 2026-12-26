// 搜索: everything by its words, from anywhere (⌘K).
import { signal } from "nsh";
import type { Desk } from "../desk";
import { L } from "../i18n";
import { Panel, SearchField } from "../ui";

const open = signal(false), query = signal("");
export const openSearch = () => void open.set(true);

export function SearchPanel(props: { desk: Desk }) {
  void props.desk;
  return (
    <Panel testID="search-panel" open={open()} title={L("Search", "搜索")} fields tall width={640} onClose={() => open.set(false)}>
      <SearchField testID="search-field" value={query()} onChange={query.set} onClear={() => query.set("")} autoFocus placeholder={L("Tasks, projects, skills, knowledge", "任务、项目、Skill、知识库")} clearLabel={L("Clear search", "清除搜索")} />
    </Panel>
  );
}
