import type { Desk } from "../desk";
import { Head, Page } from "../parts";

export function ProjectsPage(props: { desk: Desk }) {
  return <Page testID="ProjectsPage" wide={props.desk.wide()}><Head title="ProjectsPage" /></Page>;
}
export function ProjectTasks(props: { desk: Desk; slug: string }) {
  return <Page testID="ProjectTasks" wide={props.desk.wide()}><Head title="ProjectTasks" /></Page>;
}
export function ProjectAbout(props: { desk: Desk; slug: string }) {
  return <Page testID="ProjectAbout" wide={props.desk.wide()}><Head title="ProjectAbout" /></Page>;
}
