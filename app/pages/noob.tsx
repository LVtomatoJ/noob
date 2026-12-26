// A phone's Noob tab: what it knows and works with, and how it is set up.
import type { Desk, Place } from "../desk";
import { PLACES } from "../desk";
import { L } from "../i18n";
import { Group, Row, Screen } from "../ui";

export function NoobPage(props: { desk: Desk }) {
  const d = props.desk;
  const detail = (p: Place) => (p === "chat" && d.reads.main().length ? L(`${d.reads.main().length} unread`, `${d.reads.main().length} 条未读`) : p === "skills" && d.skills.pending() ? L(`${d.skills.pending()} waiting`, `${d.skills.pending()} 条待确认`) : undefined);
  return (
    <Screen testID="noob" root title="Noob">
      <Group>
        <Each of={PLACES().slice(3)} key={(p) => p[0]}>{(p) => <Row testID={`nav-${p()[0]}`} icon={p()[2]} title={p()[1]} trail={detail(p()[0])} go onPress={() => d.openPlace(p()[0])} />}</Each>
      </Group>
      <Group><Row testID="nav-settings" icon="settings" title={L("Settings", "设置")} go onPress={() => d.openSettings()} /></Group>
    </Screen>
  );
}
