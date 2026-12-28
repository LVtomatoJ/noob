// The same actions are reachable with a right click on a shortcut or the button in All projects.
import { signal, View } from "nsh";
import { Menu } from "nsh/base";
import type { Channel } from "./channels";
import { L } from "./i18n";
import { BarButton, menuBox, menuEnter, MenuPanel, MenuRow, MenuSep } from "./ui";
import type { Workspace } from "./workspace";

type Props = { order: Workspace; project: Channel };

export function ProjectActions(props: Props) {
  const order = props.order, slug = props.project.slug;
  return <>
    <MenuRow icon="pin" testID="project-pin" label={order.pinned(slug) ? L("Unpin", "取消置顶") : L("Pin to top", "置顶项目")} onSelect={() => order.pin(slug)} />
    <MenuRow icon="arrow-up" testID="project-up" label={L("Move up", "上移")} disabled={!order.neighbor(slug, -1)} onSelect={() => order.move(slug, -1)} />
    <MenuRow icon="arrow-down" testID="project-down" label={L("Move down", "下移")} disabled={!order.neighbor(slug, 1)} onSelect={() => order.move(slug, 1)} />
    <If when={order.manual()}>
      <MenuSep />
      <MenuRow icon="history" testID="project-recent" label={L("Sort unpinned by activity", "未置顶项目按最近活跃排序")} onSelect={order.recent} />
    </If>
  </>;
}

export function ProjectOrder(props: Props) {
  const open = signal(false);
  return (
    <Menu open={open()} onOpenChange={(e) => open.set(e.open)} align="end" margin={8} popupStyle={menuBox()} popupStartingStyle={menuEnter()}
      trigger={<View><BarButton testID={`project-order-${props.project.slug}`} icon="more" label={L(`Arrange ${props.project.name}`, `调整「${props.project.name}」的顺序`)} selected={open()} onPress={() => open.set(true)} /></View>}>
      <MenuPanel><ProjectActions order={props.order} project={props.project} /></MenuPanel>
    </Menu>
  );
}
