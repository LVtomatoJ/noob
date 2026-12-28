// Window state belongs to one signed-in session. Only the owner's project arrangement survives the window.
import { computed, signal, Storage, untracked } from "nsh";
import type { TaskInfo } from "./hub";
import type { Channel } from "./channels";
import { L } from "./i18n";

export type TaskGroup = "running" | "queued" | "done";
export type ProjectTab = "activity" | "tasks" | "about";

type Order = { pins: string[]; manual: string[] };
const slugs = (x: unknown): string[] => Array.isArray(x) ? [...new Set(x.filter((s): s is string => typeof s === "string"))] : [];

export function createWorkspace(url: string, list: () => Channel[], notice: (message: string) => void) {
  const key = `hub.projects.order:${url}`, order = signal<Order>({ pins: [], manual: [] });
  let changed = false, saving = Promise.resolve();
  void Storage.getItem(key).then((raw) => {
    if (!raw || changed) return;
    const data = JSON.parse(raw);
    order.set({ pins: slugs(data?.pins), manual: slugs(data?.manual) });
  }).catch(() => {}); // unavailable or old preferences leave the most recently active first
  const save = (next: Order) => {
    changed = true;
    order.set(next);
    saving = saving.then(async () => { await Storage.setItem(key, JSON.stringify(next)); })
      .catch(() => notice(L("Couldn’t save the project order on this device", "未能在这台设备上保存项目顺序")));
  };
  // The hub list already comes in activity order. Never reorder the shared array or include archived projects.
  const active = computed(() => {
    const bySlug = new Map(list().filter((c) => c.status === "active").map((c) => [c.slug, c]));
    const sorted: Channel[] = [];
    for (const slug of [...order().pins, ...order().manual]) {
      const c = bySlug.get(slug);
      if (c) { sorted.push(c); bySlug.delete(slug); }
    }
    return [...sorted, ...bySlug.values()];
  });
  const pinned = (slug: string) => order().pins.includes(slug);
  const pin = (slug: string) => {
    const { pins, manual } = untracked(order);
    save({ pins: pins.includes(slug) ? pins.filter((s) => s !== slug) : [...pins, slug], manual });
  };
  const neighbor = (slug: string, by: number) => {
    const rows = active(), i = rows.findIndex((c) => c.slug === slug);
    const other = i >= 0 && rows[i + by];
    return other && pinned(slug) === pinned(other.slug) ? other.slug : undefined;
  };
  const move = (slug: string, by: number) => {
    const other = neighbor(slug, by);
    if (!other) return;
    const { pins, manual } = order();
    const items = pinned(slug) ? [...pins] : [...manual, ...active().map((c) => c.slug).filter((s) => !pinned(s) && !manual.includes(s))];
    const i = items.indexOf(slug), j = items.indexOf(other);
    [items[i], items[j]] = [items[j], items[i]];
    save(pinned(slug) ? { pins: items, manual } : { pins, manual: items });
  };
  const positions = new Map<string, number>(), tabs = new Map<string, ProjectTab>();
  return {
    active, pinned, pin, move, neighbor, manual: () => !!order().manual.length, recent: () => save({ pins: order().pins, manual: [] }),
    folded: signal(false), query: signal(""), archived: signal(false), tabs,
    group: signal<TaskGroup | null>(null),
    navigation: signal<{ id: string; step: (by: number) => void } | null>(null),
    projectRows: signal<{ slug: string; rows: TaskInfo[] } | null>(null),
    anchors: new Map<string, string>(),
    scroll: (id: string) => ({ initialY: positions.get(id) ?? 0, onScroll: (y: number) => positions.set(id, Math.max(0, y)) }),
  };
}
export type Workspace = ReturnType<typeof createWorkspace>;
