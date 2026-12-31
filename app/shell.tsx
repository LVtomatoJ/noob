// The signed-in app: the places, the pages that open in them, and what belongs to no page (keys, notifications, the note
// about what was just sent). In a window: the sidebar, the list of a place, and what is picked in it. On a phone: tabs.
import {
  cleanup, computed, effect, host, type JSX, Keyboard, keymap, LayoutAnimation, lifecycle, Notifications, reduceMotion, safeArea, signal, untracked, View, windowSize,
} from "nsh";
import { createNavStack, Dialog, NavPage, NavStack, Sheet } from "nsh/base";
import { focusedWindow, isAvailable as hasWindow, Window } from "nsh/desktop";
import type { MenuChat } from "./app-menu";
import { badgeCount, isWaiting } from "./badge";
import { type Boxes, composerNow, written } from "./composer";
import { conversationNow } from "./conversation";
import { hostCall, opening } from "./connect";
import { type Desk, type Place, type Route, sameRoute, type Tab, tabOf, type Waiting } from "./desk";
import { DropTarget } from "./drop";
import { HelpSheet } from "./help";
import { asksOf, choicesOf, choiceLabel, type HubEvent, ideasOn, loginOpen, offered } from "./hub";
import { L, lang } from "./i18n";
import { createIdeas } from "./ideas-store";
import { type Hub, READER_WIDTH, toggleTheme } from "./look";
import { answerText, optionName, type Outgoing, pressable } from "./message";
import { Push as phonePush } from "./native-push";
import { type NotifyRules, notificationFor } from "./notify";
import { OfflineBar } from "./offline";
import { AskPanel, closeAsk, openAsk } from "./pages/ask";
import { optionsNow } from "./pages/card";
import { CallBubble, createOnCall } from "./pages/idea-call";
import { PLACE, pageOf } from "./pages";
import { RelatedTasks } from "./pages/related-tasks";
import { NoobPage } from "./pages/noob";
import { closeSearch, openSearch, SearchPanel } from "./pages/search";
import { asks, change } from "./pages/today";
import { clearNotification, closeNotification, createPush, setBadge, showing, systemNotifications } from "./push";
import { clearDocCache, DocPane, reading, readerAt, readerGround, releaseKeyboard } from "./reader";
import { createChannels, createFollowUps, createMessageReads } from "./reads";
import { reposIn, Rich, setCardLink, setKnownRepos, setTaskLink, setTaskState } from "./rich";
import { createSender, isAnswer } from "./sender";
import { createSettings } from "./settings/store";
import { SettingsToast } from "./settings-toast";
import { fleetLine, updateAllMachines } from "./settings/version";
import { Sidebar } from "./sidebar";
import { createSkills } from "./skills";
import { TRAY, type TrayChat } from "./tray";
import { answersOf, TRAY_BOX, TrayPanel } from "./tray-window";
import { colors, corner, dialogLayer, duration, Frame, isWide, layers, menus, Note, sheet, showAlert, size, TabBar, tabRoom, touch } from "./ui";
import { updates } from "./updates-view";
import { createWorkspace } from "./workspace";

const ROOT = { name: "root" } as const;
type Page = typeof ROOT | Route;
/** Below this the sidebar keeps to its icons, and unfolds over the page. */
const NARROW = 1024;
/** The small window at the tray icon has the keyboard: the keys of this one, which fire in every window, are not meant. */
const elsewhere = () => untracked(focusedWindow)?.id === TRAY;
/** Brings the window to the front, where closing it only hid it. */
const front = () => { if (hasWindow) untracked(() => Window.get("main"))?.focus(); };

export function Shell(props: { hub: Hub; boxes: Boxes; openRef?: string | null; /** What a notification asked for is on screen. */ onOpened?: () => void; onExpired: () => void; onSignOut: () => void; onTray?: (chat: TrayChat | null) => void; onMenu?: (chat: MenuChat | null) => void }) {
  const hub = props.hub, wide = isWide;
  const settings = createSettings(hub);
  const push = createPush(hub, settings.toast.show);
  const reads = createMessageReads(hub);
  const channels = createChannels(hub, reads);
  const skills = createSkills(hub);
  const boxes = props.boxes;
  const inReach = (box: string) => (box === TRAY_BOX ? elsewhere() : composerNow()?.box === box);
  /** A job from the tray returns to the handover panel when the tray has closed. */
  const passing = (o: Outgoing) => o.box === TRAY_BOX;
  /** Opens the place of the field that got a message back, unless it is in reach. `own`: something else was written there, so its project stays. */
  const reopen = (o: Outgoing, own = false) => {
    const box = o.box ?? "", [at, id] = box.split(":");
    if (box === "ask" || !inReach(box)) {
      if (elsewhere()) front();
      uncover(box === "ask");
      if (box === "ask") desk.ask(own ? undefined : { project: o.channel ?? "" });
      else if (at === "project") desk.openProject(id);
      else if (at === "task" || at === "card") { open({ name: at, id }); if (at === "card") replying.set(id); }
      else desk.openChat();
    }
    setTimeout(() => { if (!elsewhere()) composerNow()?.focus(); }, 50);
  };
  const sender = createSender(hub, (o) => untracked(() => {
    const back = passing(o) && !inReach(o.box!) ? { ...o, box: "ask" } : o, own = written(boxes.of(back.box ?? ""));
    boxes.putBack(back);
    reopen(back, own);
  }));
  /** This session ends: what has not left goes back to its field. The result is the last of it. */
  const giveBack = () => {
    const left = sender.rest().map((o) => (passing(o) ? { ...o, box: "ask" } : o));
    left.forEach(boxes.putBack);
    return left.at(-1) ?? null;
  };
  cleanup(() => { uncover(); clearDocCache(); boxes.unsent = giveBack() ?? boxes.unsent; }); // the next to sign in starts without this one's dialogs and reports
  effect(() => { const o = boxes.unsent; if (!o || !hub.loaded()) return; boxes.unsent = null; setTimeout(() => reopen(o), 50); });

  // ---- where the owner is: a place, and the pages open in it
  const place = signal<Place>("today");
  const nav = createNavStack<Page>([ROOT]);
  const topPage = () => nav.routes().at(-1)!;
  /** On a phone the places under the Noob tab are pages over it. */
  const sub = (p: Place): Route[] => (tabOf(p) === "noob" ? [{ name: p }] : []);
  /** What is open, without the page of the place itself. */
  const pages = () => nav.routes().filter((r): r is Route => r !== ROOT);
  // A permanent list always has a selection. Today has an overview of its own to return to.
  let shortcut = false; // a sidebar shortcut has no directory underneath it
  const listed = () => wide() && ((place() === "projects" && shortcut) || (place() !== "today" && !!PLACE[place()].List));
  const keep = (next: Route[]) => untracked(() => { // pages that stay keep their state: the stack tells them apart by identity
    const now = pages(), kept = next.map((r) => now.find((x) => sameRoute(x, r)) ?? r);
    nav.setRoutes(listed() && kept.length ? kept : [ROOT, ...kept]);
  });
  // In a window a place opens with its first item in the last column. Set once: when that item goes, the page stays.
  let opened: Place | null = null, auto: Route | null = null;
  let lastTask: Extract<Route, { name: "task" }> | undefined;
  const enter = (p: Place, ...routes: Route[]) => {
    if (untracked(wide) && untracked(place) === "today") {
      const first = untracked(pages)[0];
      lastTask = first?.name === "task" ? first : undefined;
    }
    shortcut = p === "projects" && routes[0]?.name === "project" && untracked(wide);
    if (untracked(place) !== p) place.set(p);
    auto = null;
    if (!untracked(wide)) return keep([...(routes[0]?.name === p ? [] : sub(p)), ...routes]);
    const first = routes.length ? null : untracked(() => PLACE[p].first?.(desk) ?? null);
    opened = routes.length || first ? p : null;
    auto = first;
    keep(first ? [first] : routes);
  };
  effect(() => {
    const p = place();
    if (!wide() || opened === p) return;
    const first = PLACE[p].first?.(desk);
    if (!first) {
      // Once Today has loaded, incoming questions belong in the overview. Never take over the
      // workspace someone is reading. A pending skill still needs its first version to arrive.
      if (p === "today" && hub.loaded() && hub.status() && !desk.skills.pending()) opened = p;
      return;
    }
    opened = p;
    if (!untracked(pages).length) { auto = first; keep([first]); }
  });
  // A window made narrow or wide keeps what is open; only the pages that are a list beside it come and go.
  let was = untracked(wide);
  effect(() => {
    const now = wide();
    if (now === was) return;
    was = now;
    untracked(() => {
      const open = pages(), own = sub(place());
      if (now) {
        const rest = own.length && sameRoute(open[0], own[0]) ? open.slice(1) : open;
        if (!rest.length) return enter(place());
        keep(rest); opened = place();
      }
      else keep([...own, ...open.filter((r) => r !== auto)]);
    });
  });
  // Any page change takes the keyboard down with the field it served.
  let last: Page | undefined;
  effect(() => { const t = topPage(); if (last !== undefined && t !== last && t !== auto) Keyboard.dismiss(); last = t; }); // not for the first item, which comes with the data: a job may be half written over it
  const top = (): Route => { const t = topPage(); return t === ROOT ? { name: !wide() && tabOf(place()) === "noob" ? "noob" : place() } : (t as Route); };
  const open = (r: Route) => { if (untracked(() => listed() && !pages().length)) keep([r]); else if (!sameRoute(untracked(top), r)) nav.push(r); };
  const pick = (r: Route) => { if (untracked(wide)) { auto = null; keep([r]); } else open(r); };

  // ---- what waits
  const pending = computed(() => asksOf(hub.events()).filter((e) => !sender.answered().has(e.ref!) && (e.kind !== "login" || loginOpen(e, hub.status(), hub.events()))));
  const waiting = computed(() => {
    const s = hub.status(), done = sender.answered(), open = pending();
    const alone = (event: HubEvent) => ({ id: event.ref!, kind: event.kind as string, event });
    if (!s) return open.map(alone);
    return [...s.decisions.filter((d) => isWaiting(d) && !done.has(d.id)).map((d) => ({ id: d.id, question: d.question, task: d.task, kind: d.kind, event: open.find((e) => e.ref === d.id) })), ...open.filter((e) => e.kind === "login" && !s.decisions.some((d) => d.id === e.ref)).map(alone)];
  });
  /** The badge counts the hub's open cards (see badge.ts), as the server's pushes do. */
  const count = computed(() => badgeCount(hub.status(), sender.answered(), pending().length));
  const card = (id: string) => asksOf(hub.events()).find((e) => e.ref === id);
  /** The card the keys act on: the one on screen, in a conversation the newest that waits (and `fit`s). */
  const target = (fit?: (e: HubEvent) => boolean) => { const t = top(); return t.name !== "card" ? conversationNow()?.pending(fit) : waiting().some((w) => w.id === t.id) ? card(t.id) : undefined; };

  const helping = signal(false), replying = signal<string | null>(null);
  effect(() => { const id = replying(), t = top(); if (id && !(t.name === "card" && t.id === id)) replying.set(null); });
  /** A page asked for from outside the pages is not to open under what lies over them. */
  const uncover = (keepAsk = false) => { if (!keepAsk) closeAsk(); closeSearch(); helping.set(false); unfolded.set(false); };
  const show = (r: Route) => { uncover(); if (r.name in PLACE) enter(r.name as Place); else enter("today", r); };
  const goto = (ref: string) => {
    clearNotification(ref);
    show(/^T-/.test(ref) ? { name: "task", id: ref } : { name: "card", id: ref });
  };
  /** Without a connection an answer would only fail later: said before it is tried. */
  const refused = signal(false);
  let refusedFor: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => clearTimeout(refusedFor));
  const unsent = () => {
    if (!untracked(hub.offline)) return false;
    refused.set(true);
    clearTimeout(refusedFor);
    refusedFor = setTimeout(() => refused.set(false), 5000);
    return true;
  };
  /** A notification was pressed. */
  const called = (ref: string) => { front(); goto(ref); props.onOpened?.(); };
  /** What was sent leaves before this session ends. True once it did, or when the owner goes all the same: `then` says what becomes of the rest. */
  const leave = async (then: string) => {
    await Promise.race([Promise.all([sender.flush(), desk.ideas.flush()]), new Promise((r) => setTimeout(r, 8000))]);
    const left = [...untracked(sender.outbox).map((o) => (isAnswer(o) ? `${o.text.split(" ")[0]} ${answerText(o.text)}` : o.text.split("\n")[0] || L("An image", "图片"))), ...desk.ideas.unsent().map((x) => x.split("\n")[0]!)];
    if (!left.length) return true;
    const lines = left.slice(-3);
    const r = await showAlert({
      title: L(`${left.length} not sent yet`, `还有 ${left.length} 条没发出去`), description: [...lines, "", then].join("\n"),
      actions: [{ id: "stay", label: L("Stay", "先不走"), role: "cancel" }, { id: "leave", label: L("Go on anyway", "仍然继续"), role: "destructive" }],
    });
    return r.action === "leave";
  };
  const desk: Desk = {
    workspace: createWorkspace(hub.cfg.url, channels.list, (failure) => settings.toast.show(failure, "danger")),
    hub, wide, settings, push, skills, ideas: createIdeas(hub), call: createOnCall(() => desk), reads, sender, boxes, next: createFollowUps(hub, sender),
    projects: { list: channels.list, error: channels.error, load: channels.load, unread: channels.unread, save: channels.save },
    open, pick, top, show,
    selected: (r) => wide() && sameRoute(pages()[0], r),
    back: () => { if (untracked(nav.routes).length > 1) nav.pop(); else keep([]); }, // a page whose thing was deleted leaves, also beside the list
    openPlace: (p) => {
      if (p === "today" && untracked(wide)) {
        if (untracked(place) === p) { auto = null; opened = p; return keep([]); }
        if (lastTask) return enter(p, lastTask);
      }
      enter(p);
    },
    openProject: (slug) => enter("projects", { name: "project", slug }),
    openChat: (at) => (at ? enter("chat", { name: "chat", at }) : enter("chat")),
    openSettings: (section) => { uncover(); enter("settings", ...(section ? [{ name: "setting", section } as const] : [])); },
    ask: (start) => openAsk(desk, start),
    search: () => openSearch(),
    help: () => helping.set(true),
    read: (d) => reading.set({ ...d, at: untracked(readerAt) }),
    rich: (text, report, scale) => <Rich text={text} report={report} scale={scale} />,
    waiting, card,
    waits: () => waiting().length + skills.pending(),
    answered: sender.answered,
    replying,
    answer: (id, choice) => { if (unsent()) return; const t = untracked(top); sender.answer(id, choice); if (!untracked(wide) && t.name === "card" && t.id === id) nav.pop(); },
    fleetUpdate: { line: () => fleetLine(hub), run: () => void updateAllMachines(hub) },
    leave: () => leave(L("The words return to the fields they were written in.", "写的字会回到原来的输入框。")),
    restart: async () => {
      if (!(await leave(L("The words return to the fields they were written in. Images have to be added again.", "写的字会回到原来的输入框，图片要重新添加。")))) return;
      const left = giveBack();
      const forget = await boxes.keep();
      await updates.install();
      await forget(); // the install failed: this run still holds the words
      if (left) reopen(left);
    },
    signIn: props.onExpired,
    signOut: async () => { if (await leave(L("Signing out discards them.", "退出登录后就没有了。"))) await props.onSignOut(); },
  };
  setTaskLink((id) => { uncover(); open({ name: "task", id }); });
  setCardLink((id, source) => {
    uncover();
    // Pending replies are live and can be undone. Never freeze one in the navigation stack.
    const saved = source && { event: source.event, answer: sender.answered().has(id) ? null : source.answer };
    open({ name: "card", id, source: saved });
  });
  setKnownRepos(computed(() => { const m = new Map<string, string>(); for (const e of hub.events()) reposIn(`${e.text}\n${(e.options ?? []).join("\n")}`, m); return m; }));
  setTaskState((id) => { const s = hub.status(); return [...(s?.active ?? []), ...(s?.recent ?? [])].find((t) => t.id === id)?.state ?? (s?.active?.some((t) => t.id === id) ? "active" : undefined); });
  // what was said about a task is read once its page is open
  effect(() => { const t = top(); if (t.name !== "task" && t.name !== "card") return; hub.events(); if (reads.loaded() && lifecycle() === "active") reads.ref(t.id); });

  // ---- notifications, the badge, the tray and the menu
  let wanted = props.openRef ?? null; // opened from a notification (`?ref=`), or one pressed before the feed is here
  effect(() => { if (wanted && hub.loaded()) { const ref = wanted; wanted = null; setTimeout(() => called(ref), 50); } });
  effect(() => {
    const o = opening();
    if (!o || !ideasOn(hub.status())) return;
    opening.set(null);
    setTimeout(() => { uncover(); enter("ideas", { name: "idea", id: o.id || desk.ideas.fresh(), ...(o.call ? { call: "ask" } : {}) }); }, 50);
  });
  if (host.available()) host.on("open", (p) => { const ref = (p as { ref?: string | null } | null)?.ref; if (ref) setTimeout(() => called(ref), 50); });
  effect(() => { const n = count(); push.info(); if (hub.loaded()) setBadge(n); }); // iOS needs the permission, so it follows that too
  if (systemNotifications()) {
    cleanup(Notifications.on("press", ({ id }) => {
      if (id.startsWith("noob:")) return;
      if (untracked(hub.loaded)) setTimeout(() => called(id), 50);
      else wanted = id;
    }));
    if (phonePush) {
      // In front the app shows a card itself; only the test from the settings has nothing else to be seen by.
      phonePush.setForegroundPresentation({ banner: false, list: false, sound: false, badge: false });
      phonePush.setForegroundPresentation({ banner: true, list: true, sound: false, badge: false }, { threadId: "test" });
      cleanup(phonePush.on("press", ({ payload }) => {
        const ref = (payload as { ref?: unknown } | null)?.ref;
        if (typeof ref !== "string") return;
        if (untracked(hub.loaded)) setTimeout(() => called(ref), 50);
        else wanted = ref;
      }));
    }
    effect(() => { if (lifecycle() === "active") void push.refresh(); }); // the owner may have changed the permission in the system's settings
    // While the app is not in front, what would reach a browser as Web Push shows as a system notification.
    let latest: string | null = null;
    effect(() => {
      const evs = hub.events();
      if (!hub.loaded()) return;
      const newest = evs[evs.length - 1]?.ts ?? "";
      if (latest === null) { latest = newest; return; }
      const since: string = latest, fresh = evs.filter((e) => e.ts > since);
      if (!fresh.length) return;
      latest = newest;
      if (untracked(lifecycle) === "active" || !untracked(push.info)?.subscribed || untracked(push.remote) === "on") return;
      void hub.api("GET", "/api/settings").then((r) => {
        const prefs = (r.data.current as { notify_prefs?: NotifyRules } | undefined)?.notify_prefs ?? {};
        // Waking from sleep can bring many: the latest few say enough, the badge counts the rest.
        for (const e of fresh.slice(-5)) {
          const note = notificationFor(e, { ...prefs, lang: lang() });
          if (!note) continue;
          const id = e.ref ?? `noob:${e.kind}`;
          showing.add(id);
          void Notifications.show({ id, ...note, silent: true }); // Noob is quiet: the notification alone, no sound
        }
      });
    });
    const gone = new Set<string>(); // the iPhone shows pushes this run knows nothing of: each answered card is taken back once
    effect(() => { // answered, here or elsewhere: the notification has done its job
      const done = sender.answered();
      for (const id of phonePush ? done : [...showing]) {
        if (!done.has(id) || gone.has(id)) continue;
        if (phonePush) gone.add(id);
        closeNotification(id);
      }
    });
  }
  // A new card while the app is open and today's list is out of sight: a short note, and a short vibration.
  const fresh = signal<{ id: string; text: string } | null>(null);
  let known: Set<string> | null = null, timer: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => clearTimeout(timer));
  effect(() => {
    const now = waiting();
    if (!hub.loaded()) return;
    if (!known) { known = new Set(now.map((w) => w.id)); return; }
    const w = now.filter((x) => !known!.has(x.id)).at(-1);
    for (const x of now) known.add(x.id);
    if (!w) return;
    hostCall("vibrate");
    if (untracked(place) === "today" && (untracked(wide) || untracked(topPage) === ROOT)) return;
    fresh.set({ id: w.id, text: asks(w).title });
    clearTimeout(timer);
    timer = setTimeout(() => fresh.set(null), 6000);
  });
  // answered meanwhile, here or elsewhere: there is nothing to look at any more
  const news = () => { const f = fresh(); return f && waiting().some((w) => w.id === f.id) ? f : null; };
  const review = () => untracked(() => { const w = waiting()[0], c = change(desk); if (w) goto(w.id); else show(c ? c.route : { name: "today" }); });
  const panel: TrayChat["panel"] = (frame) => <TrayPanel desk={desk} frame={frame} says={says} />;
  effect(() => props.onTray?.({
    waits: desk.waits(), review, settings: () => desk.openSettings(), panel,
    cards: waiting().map((w) => ({ title: asks(w).title, open: () => goto(w.id), answers: hub.offline() || !w.event || !pressable(w.event) ? [] : answersOf(w).map((a) => ({ label: a.label, give: () => desk.answer(w.id, a.id) })) })),
  }));
  cleanup(() => props.onTray?.(null));

  // ---- keys
  const folded = signal(false), unfolded = signal(false); // to its icons in a wide window; over the page in a narrow one
  const narrow = () => windowSize().width < NARROW;
  const rail = () => folded() || narrow();
  effect(() => { if (!narrow() || !wide()) unfolded.set(false); });
  dialogLayer(unfolded, () => unfolded.set(false));
  const fold = () => {
    if (!untracked(wide)) return;
    if (untracked(narrow)) return unfolded.update((o) => !o);
    if (!reduceMotion()) LayoutAnimation.configureNext(LayoutAnimation.create(180, "easeInEaseOut"));
    folded.update((f) => !f);
  };
  /** A dialog, a sheet or a menu is over the page: what the keys would act on is out of sight, or not meant. */
  const covered = () => untracked(layers).length > 0 || untracked(menus) > 0;
  /** J / K: the next or the previous thing that waits. */
  const step = (by: number) => {
    const list = untracked(waiting);
    if (!list.length || covered()) return;
    const t = untracked(top), at = t.name === "card" ? list.findIndex((w) => w.id === t.id) : -1;
    const next = list[at < 0 ? (by > 0 ? 0 : list.length - 1) : Math.max(0, Math.min(list.length - 1, at + by))];
    if (untracked(place) === "today" && untracked(wide)) pick({ name: "card", id: next.id });
    else goto(next.id);
  };
  /** 1 to 9 on a decision: the option in that place, as the page or the conversation lists them. On a list one number would
   *  approve that item and turn the others down, whatever is ticked: there they do nothing. */
  let given = "", givenAt = 0;
  const choose = (n: number) => untracked(() => {
    if (covered()) return;
    const e = target((x) => !!choicesOf(x).length), c = e?.kind === "decision" ? (top().name === "card" ? offered(e) : choicesOf(e))[n] : undefined;
    // the next card takes the place of the one just answered: the second press of two is not meant for it
    if (e && c && !pressable(e)) return top().name === "card" ? optionsNow()?.(c) : goto(e.ref!); // read first: its page picks it, a button there sends it
    if (!e || !c || (given !== e.ref && Date.now() - givenAt < 500) || unsent()) return;
    given = e.ref!; givenAt = Date.now();
    sender.answer(given, c);
  });
  const compose = () => { if (covered()) return; const c = composerNow(); if (c) c.focus(); else desk.ask(); };
  const reply = () => {
    const id = untracked(() => target()?.ref);
    if (!id || covered()) return;
    if (untracked(top).name === "card") replying.set(id); else conversationNow()!.reply(id); // a conversation's box says what it replies to; a card has a box of its own
    setTimeout(() => composerNow()?.focus(), 30);
  };
  effect(() => props.onMenu?.({
    sidebar: !rail(), pending: waiting().length, ideas: ideasOn(hub.status()), settings: () => desk.openSettings(), toggleSidebar: fold,
    go: (p) => show({ name: p }), tasks: () => { uncover(); open({ name: "tasks" }); }, next: () => step(1), previous: () => step(-1), reply,
    bottom: () => conversationNow()?.toEnd(), compose: () => desk.ask(), search: desk.search, shortcuts: desk.help,
  }));
  cleanup(() => props.onMenu?.(null));
  const digits = (mod: string) => Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`${mod}${i + 1}`, () => choose(i)]));
  const here = (keys: Record<string, () => void>) => Object.fromEntries(Object.entries(keys).map(([k, run]) => [k, () => { if (!elsewhere()) run(); }]));
  keymap.bind(here({ "mod+enter": () => composerNow()?.send(), "mod+k": desk.search, "mod+n": () => desk.ask(), "mod+,": () => desk.openSettings(), "mod+b": fold, "mod+shift+l": toggleTheme,
    // the same moves with Alt work while typing, so the cursor never has to leave the field
    "alt+j": () => step(1), "alt+k": () => step(-1), "alt+r": reply, "alt+g": () => conversationNow()?.toEnd(), ...digits("alt+") }), { when: "always" });
  keymap.bind(here({ "/": compose, "shift+/": () => helping.set(!untracked(helping)), j: () => step(1), k: () => step(-1), r: reply, g: () => conversationNow()?.toEnd(), "shift+g": () => conversationNow()?.toEnd(), ...digits("") }), { when: "notEditing" });
  // Mod+Z takes back what the note offers to; in a field it is that field's own undo (an empty message box: see `Composer`).
  effect(() => { if (!layers().length && sender.outbox().some((o) => o.state === "held")) cleanup(keymap.bind("mod+z", () => { sender.undo(); })); });
  // Escape is NSH's: it closes the newest menu, alert or dialog, else leaves the focused field, else goes back a page. A
  // binding takes the key from all of them, so there is one only for what NSH does not do by itself.
  effect(() => {
    const bind = (run: () => void, when: "always" | "notEditing" = "always") => cleanup(keymap.bind("escape", run, { when }));
    const layer = layers().at(-1);
    if (layer) { if (layer.appCloses && layer.close) bind(layer.close); return; }
    const composer = composerNow(), box = composer && boxes.of(composer.box);
    if (composer?.commandsOpen()) return; // the list of commands has the key
    if (news() && !refused() && !sent()) return bind(() => fresh.set(null)); // while it is the one shown
    if (box?.ref()) return bind(() => { box.ref.set(null); box.note.set(null); });
    if (replying()) return bind(() => replying.set(null));
    if (touch) { // with a hardware keyboard, which leaves neither a field nor a page by itself
      bind(() => Keyboard.dismiss());
      if (nav.routes().length > 1) bind(() => nav.pop(), "notEditing");
    }
  });

  // ---- a report opened from a message: a dialog over the window, a sheet over a phone's page
  effect(() => { readerAt.set(JSON.stringify(top())); });
  const doc = () => { const d = reading(); return d && d.at === readerAt() ? d : null; };
  const large = signal(false);
  const enlarge = () => { if (!reduceMotion()) LayoutAnimation.configureNext(LayoutAnimation.create(180, "easeInEaseOut")); large.set(!untracked(large)); };
  const beside = () => !touch && !!doc() && (doc()?.beside || top().name === "chat") && !large() && windowSize().width >= 1024;
  dialogLayer(() => !!doc() && !beside(), () => reading.set(null));
  effect(() => {
    const nav = desk.workspace.navigation(), t = top();
    if (!nav || t.name !== "task" || t.id !== nav.id || doc() || layers().length || menus()) return;
    cleanup(keymap.bind(here({ up: () => nav.step(-1), down: () => nav.step(1) }), { when: "notEditing" }));
  });
  effect(() => {
    if (beside() && !layers().length) cleanup(keymap.bind(here({ escape: () => reading.set(null) }), { when: "notEditing" }));
  });
  keymap.bind(here({ "shift+escape": () => { if (!touch && untracked(doc)) enlarge(); } }), { when: "always" });
  const pane = () => <If when={doc()}>{(d) => <DocPane desk={desk} mode="dialog" doc={d()} wide={!touch} covered={layers().length > (beside() ? 0 : 1)} expanded={large()} onExpand={enlarge} onClose={() => reading.set(null)} />}</If>;

  // ---- the pages
  const Root = () => (
    <If when={wide()} else={<Phone desk={desk} place={place} onPick={(t) => { place.set(t === "noob" ? "skills" : t); keep([]); }} />}>
      <Each of={[place()]} key={(p) => p}>{(p) => (PLACE[p()].List ? PLACE[p()].none?.(desk) ?? <Blank /> : PLACE[p()].page(desk))}</Each>
    </If>
  );
  /** A phone's way back is the page below; in a window what was picked in the list needs none. */
  const backOf = (r: Page) => () => (nav.routes().indexOf(r) > 0 ? desk.back : undefined);
  const list = () => {
    if (place() !== "today") return PLACE[place()].List;
    const r = pages()[0];
    // Reports and the full history both bring their own list.
    return r?.name === "reports" || (r?.name === "tasks" && !r.state) ? undefined : PLACE.today.List;
  };
  // Today owns the same column whether or not the stack has a detail to show.
  const overview = () => wide() && place() === "today" && topPage() === ROOT;
  const todayPane = () => !wide() || place() !== "today" || !list() ? null : overview() ? "overview" : "detail";
  let previous = untracked(todayPane);
  effect(() => {
    const pane = todayPane();
    if (pane && previous && pane !== previous && !reduceMotion()) LayoutAnimation.configureNext(LayoutAnimation.create(duration.settle, "easeInEaseOut"));
    previous = pane;
  });
  const related = () => {
    const [first, second] = pages();
    const task = place() === "chat" ? (first?.name === "chat" ? second : first)
      : place() === "projects" && first?.name === "project" ? second : undefined;
    return task?.name === "task" ? task.id : null;
  };
  const switchTask = (id: string) => {
    const [r] = untracked(pages);
    keep([...(r?.name === "project" || r?.name === "chat" ? [r] : []), { name: "task", id }]);
  };

  /** What the note at the foot says: the last thing sent that could not leave, or can still be taken back; not where it is in sight. */
  const sent = () => {
    const o = sender.last(), t = top();
    if (!o || layers().length) return null;
    if (o.state === "held" && t.name === "card" && (o.text.startsWith(t.id) || o.ref === t.id) && card(t.id) && sender.answered().has(t.id)) return null; // its page offers Undo itself
    const c = conversationNow();
    return c?.atEnd() && c.shows(o.id) ? null : o;
  };
  const says = (o: Outgoing) => {
    if (o.state === "failed") return L(`Not sent: ${o.text}`, `没有发出去：${o.text}`);
    if (!isAnswer(o)) return o.ref && o.mode !== "do" ? L("Sent", "已发出") : L("Handed over", "已交代");
    const [, id, a] = o.text.match(/^(\S+) (\S+)$/)!, e = card(id);
    return L("Answered: ", "已答复：") + (e && e.kind === "decision" ? optionName(e, a) : /^(all|none)$/.test(a) ? choiceLabel(a) : answerText(o.text));
  };

  const project = () => {
    const r = pages()[0];
    return place() === "projects" && (r?.name === "project" || r?.name === "about") ? r.slug : null;
  };
  const dropping = signal<string[] | null>(null); // a file drag over the window: the offered files (empty until the system reports them)
  /** A dialog without a message box takes no file, and neither does the page under it. */
  const drops = () => !covered() || !!composerNow();
  return (
    <View
      testID="drop-window"
      onFileDragEnter={(e?: { uris?: string[] }) => { if (drops()) dropping.set(e?.uris ?? []); }}
      onFileDragLeave={() => dropping.set(null)}
      onFileDrop={({ uris }) => { dropping.set(null); if (!drops()) return; if (!composerNow()) desk.ask(); setTimeout(() => composerNow()?.drop(uris), 50); }}
      style={{ flex: 1, flexDirection: "row", backgroundColor: colors.window, overflow: "hidden" }}
    >
      <If when={wide()}>
        <View onTouchStartCapture={releaseKeyboard} style={{ flexDirection: "row", flexShrink: 0 }}><Sidebar desk={desk} place={place} project={project} rail={rail()} onFold={fold} /></View>
        <Sheet side="left" open={unfolded()} onOpenChange={({ open }) => { if (!open) unfolded.set(false); }} closeOnSwipe={touch} accessibilityLabel={L("Sidebar", "侧栏")} backdropClass="bg-scrim" popupStyle={{ width: size.sidebar, height: "100%" }}>
          <Sidebar desk={desk} place={place} project={project} rail={false} over onFold={fold} onPicked={() => unfolded.set(false)} />
        </Sheet>
      </If>
      <If when={wide() && related()}>
        <View onTouchStartCapture={releaseKeyboard} style={{ flexDirection: "row", flexShrink: 0, display: beside() ? "none" : "flex" }}>
          <RelatedTasks desk={desk} project={desk.projects.list().find((c) => c.slug === project())} id={related()!} pick={switchTask} />
        </View>
      </If>
      <View testID="pane" style={{ flex: 1, minWidth: 0 }}>
        <View style={{ flex: 1, minHeight: 0, flexDirection: "row" }}>
          <If when={wide() && list()}>
            <View onTouchStartCapture={releaseKeyboard} style={{ flexDirection: "row", flexShrink: 0, display: beside() ? "none" : "flex",
              ...(overview() ? { flex: 1, minWidth: 0 } : place() === "today" ? { width: "42%", minWidth: 280, maxWidth: 540, borderRightWidth: 1, borderRightColor: colors.line } : {}) }}>
              <Frame.Provider value={{ back: () => undefined, top: () => !beside() }}>
                <Each of={[place()]} key={(p) => p}>{(p) => PLACE[p()].List!(desk)}</Each>
              </Frame.Provider>
            </View>
          </If>
          <NavStack state={nav} testID="pages" style={{ flex: 1, minWidth: 0, display: overview() ? "none" : "flex" }}>
            {(page, index) => (
              <NavPage testID={`page-${page.name}`} headerVisible={false} animation={wide() && index() <= (listed() ? 0 : 1) ? "none" : "default"} style={{ backgroundColor: colors.window }}>
                <Frame.Provider value={{ back: backOf(page), top: () => topPage() === page }}>{page.name === "root" ? <Root /> : pageOf(desk, page as Route)}</Frame.Provider>
              </NavPage>
            )}
          </NavStack>
        </View>
        <OfflineBar desk={desk} />
      </View>

      <If when={beside()}>
        <View testID="task-reader" onTouchStartCapture={releaseKeyboard} style={{ width: Math.min(508, windowSize().width * 0.4), borderLeftWidth: 1, borderLeftColor: colors.line }}>{pane()}</View>
      </If>
      <If when={!touch && !beside()}>
        <Dialog testID="doc-dialog" open={!!doc()} animation="fade" onOpenChange={({ open }) => { if (!open) reading.set(null); }} backdropClass="bg-scrim" style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: large() ? 0 : 32, pointerEvents: "box-none" }}>
          <View testID="doc-side" style={{ width: large() ? "100%" : Math.min(windowSize().width - 64, READER_WIDTH + 120), height: "100%", maxHeight: large() ? "100%" : 1000, overflow: "hidden", borderCurve: "continuous", ...sheet(), borderRadius: large() ? 0 : corner.dialog }}>{pane()}</View>
        </Dialog>
      </If>
      <If when={touch}>
        <Sheet side="bottom" open={!!doc()} onOpenChange={({ open }) => { if (!open) reading.set(null); }} closeOnSwipe backdropClass="bg-scrim"
          popupStyle={{ height: windowSize().height - safeArea().top - 8, paddingBottom: safeArea().bottom, overflow: "hidden", borderTopLeftRadius: corner.sheet, borderTopRightRadius: corner.sheet, borderCurve: "continuous", ...sheet(), backgroundImage: "none", backgroundColor: readerGround() }}>
          <View testID="doc-sheet" style={{ flex: 1 }}>{pane()}</View>
        </Sheet>
      </If>
      <CallBubble desk={desk} />
      <AskPanel desk={desk} />
      <SearchPanel desk={desk} />
      <HelpSheet open={helping()} onClose={() => helping.set(false)} />
      <SettingsToast state={settings.toast} />
      <If when={sent()} else={<If when={refused()} else={<If when={news()}>{(f) => <Note testID="decision-notification" icon="noob" text={f().text} action={{ label: L("Look", "看看"), onPress: () => { const id = f().id; fresh.set(null); goto(id); } }} onClose={() => fresh.set(null)} />}</If>}><Note testID="offline-note" icon="offline" text={L("No connection: answers can’t leave now", "没有连接，现在发不出答复")} action={{ label: L("Connect now", "现在重连"), onPress: () => { refused.set(false); hub.reconnect(); } }} /></If>}>
        {(o) => <Note testID="sent-note" icon={o().state === "failed" ? "warning" : "check"} text={says(o())} action={o().state === "failed" ? { label: L("Try again", "重试"), onPress: () => sender.resend(o().id) } : { label: L("Undo", "撤回"), onPress: () => sender.undo(o().id) }} />}
      </If>
      <If when={dropping()}>{(files) => <DropTarget files={files()} />}</If>
    </View>
  );
}
/** A window's last column before anything is picked. */
const Blank = () => <View testID="nothing-picked" style={{ flex: 1, backgroundColor: colors.window }}><View desktop={{ windowDrag: true }} style={{ height: size.bar }} /></View>;

/** A phone's root: the page of a tab, and the tabs. */
function Phone(props: { desk: Desk; place: () => Place; onPick: (tab: Tab) => void }) {
  const d = props.desk;
  const tab = () => tabOf(props.place());
  cleanup(() => tabRoom.set(0));
  const page: Record<Tab, () => JSX.Element> = { today: () => PLACE.today.page(d), projects: () => PLACE.projects.page(d), automations: () => PLACE.automations.page(d), noob: () => <NoobPage desk={d} /> };
  return (
    <View style={{ flex: 1 }}>
      <Each of={[tab()]} key={(t) => t}>{(t) => <View style={{ flex: 1 }}>{page[t()]()}</View>}</Each>
      <TabBar<Tab> on={tab()} onPick={props.onPick}
        items={[
          { id: "today", label: L("Today", "今天"), icon: "today", count: d.waits(), countLabel: d.waits() ? L(`Today, ${d.waits()} waiting for you`, `今天，${d.waits()} 件等你`) : undefined },
          { id: "projects", label: L("Projects", "项目"), icon: "project" },
          { id: "automations", label: L("Automations", "自动化"), icon: "automation" },
          { id: "noob", label: "Noob", icon: "noob", dot: d.reads.main().length > 0 },
        ]}
        action={{ icon: "compose", label: L("Hand over a job", "交代一件事"), onPress: () => d.ask() }} />
    </View>
  );
}
