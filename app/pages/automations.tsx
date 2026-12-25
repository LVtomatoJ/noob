import type { Desk } from "../desk";
import { Head, Page } from "../parts";

export function AutomationsPage(props: { desk: Desk }) {
  return <Page testID="AutomationsPage" wide={props.desk.wide()}><Head title="AutomationsPage" /></Page>;
}
export function AutomationPage(props: { desk: Desk; id: string }) {
  return <Page testID="AutomationPage" wide={props.desk.wide()}><Head title="AutomationPage" /></Page>;
}
