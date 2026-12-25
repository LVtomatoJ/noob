import type { Desk } from "../desk";
import { Head, Page } from "../parts";

export function KnowledgePage(props: { desk: Desk }) {
  return <Page testID="KnowledgePage" wide={props.desk.wide()}><Head title="KnowledgePage" /></Page>;
}
export function DocPage(props: { desk: Desk; path: string }) {
  return <Page testID="DocPage" wide={props.desk.wide()}><Head title="DocPage" /></Page>;
}
