import type { Desk } from "../desk";
import { Head, Page } from "../parts";

export function SkillsPage(props: { desk: Desk }) {
  return <Page testID="SkillsPage" wide={props.desk.wide()}><Head title="SkillsPage" /></Page>;
}
export function SkillPage(props: { desk: Desk; id: string }) {
  return <Page testID="SkillPage" wide={props.desk.wide()}><Head title="SkillPage" /></Page>;
}
