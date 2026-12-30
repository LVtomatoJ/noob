// Noob's app: one TSX app for the web (served by the hub), macOS, Windows, Linux and phones. Its look is in ui/README.md.
import "./fonts/NoobSans-Regular.woff2";
import "./fonts/NoobSans-Medium.woff2";
import "./fonts/NoobSans-Bold.woff2";
import { cleanup, effect, platform, signal, openUrl, Storage, untracked, View, mount } from "nsh";
import { Scrollbar } from "nsh/base";
import { isAvailable as hasWindow, currentWindow } from "nsh/desktop";
import { type MenuChat, setupAppMenu } from "./app-menu";
import { type Boxes, createBoxes } from "./composer";
import { type Config, createHub, forgetKept, hostCall, loadConfig, KEYS, REAL, setSwitchHub } from "./connect";
import { DEMO_EMAIL, isDemo } from "./demo";
import { signedInTo } from "./desk";
import { lang, L } from "./i18n";
import { themePref, setTheme, toggleTheme, pickLang } from "./look";
import { shareWatch } from "./native-watch";
import { showing, closeNotification, setBadge } from "./push";
import { clearDocCache } from "./reader";
import { Shell } from "./shell";
import { Login } from "./sign-in";
import { type TrayChat, keepMainWindow, setupTray } from "./tray";
import { size, scrollbarTheme, colors, words } from "./ui";
import { watchUpdates, promptForUpdate, askForUpdate, followChannel, updates } from "./updates-view";

// ---------------------------------------------------------------- app

function Connected(props: { config: Config; boxes: Boxes; openRef: string | null; onOpened: () => void; onExpired: () => void; onLogout: () => void; onTray: (chat: TrayChat | null) => void; onMenu: (chat: MenuChat | null) => void }) {
  signedInTo(props.config.url);
  const hub = createHub(props.config);
  cleanup(hub.dispose);
  // The service worker answers decisions from notifications with the session.
  hostCall("setSession", { session: props.config.token, origin: props.config.url });
  shareWatch(props.config.url, props.config.token, isDemo(props.config.url));
  // A 401 on any call: the session is gone, back to the login.
  effect(() => {
    if (hub.conn() === "unauthorized") props.onExpired();
  });
  effect(() => { const s = hub.status(); if (s && !isDemo(props.config.url)) followChannel(s.channel ?? "stable"); });
  return (
    <Shell
      hub={hub}
      boxes={props.boxes}
      openRef={props.openRef}
      onOpened={props.onOpened}
      onExpired={props.onExpired}
      onTray={props.onTray}
      onMenu={props.onMenu}
      onSignOut={async () => {
        const off = await hostCall<{ endpoint: string | null }>("pushDisable");
        if (off?.endpoint) await hub.api("POST", "/api/push/unsubscribe", { endpoint: off.endpoint });
        await hostCall("setSession", { session: null });
        shareWatch(null);
        for (const id of [...showing]) closeNotification(id);
        setBadge(0);
        await hub.logout();
        clearDocCache();
        props.onLogout();
      }}
    />
  );
}

function App() {
  if (hasWindow) {
    // macOS: the traffic lights in line with the sidebar's icons, centred on the bar
    currentWindow().set({ title: "Noob", minSize: { width: 380, height: 480 }, titleBar: { style: "hidden", height: size.bar, ...(platform.os === "macos" ? { controlsOffset: { x: 18, y: (size.bar - 14) / 2 } } : {}) } });
    keepMainWindow();
  }
  Scrollbar.setTheme(scrollbarTheme);
  words.back = () => L("Back", "返回");
  words.close = () => L("Close", "关闭");
  watchUpdates();
  const trayChat = signal<TrayChat | null>(null);
  setupTray(trayChat);
  const menuChat = signal<MenuChat | null>(null);
  setupAppMenu(menuChat, () => ({
    appearance: themePref(),
    setAppearance: setTheme,
    toggleAppearance: toggleTheme,
    lang: lang(),
    setLang: pickLang,
    checkForUpdates: () => void (promptForUpdate ? askForUpdate(false) : updates.check()),
    open: (url) => void openUrl(url).catch(() => {}),
  }));
  const ready = signal(false);
  const config = signal<Config | null>(null);
  const url = signal("");
  const served = signal(false);
  const email = signal("");
  const notice = signal("");
  let openRef: string | null = null;
  /** What is being written, by server and account: it outlives a session that ran out and a look at the demo, not a sign-out. */
  const written = new Map<string, Boxes>();
  const boxesOf = (c: Config) => {
    const key = `${c.url} ${untracked(email).toLowerCase()}`, boxes = written.get(key) ?? createBoxes();
    written.set(key, boxes);
    return boxes;
  };
  loadConfig().then((r) => {
    openRef = r.ref;
    config.set(r.config);
    url.set(r.config?.url ?? r.suggested);
    served.set(r.served);
    email.set(r.email);
    ready.set(true);
  });
  setSwitchHub((c) => {
    openRef = null;
    // Unmount the old hub first so its socket closes, then mount the new one.
    ready.set(false);
    config.set(null);
    setTimeout(() => {
      url.set(c.url);
      config.set(c);
      ready.set(true);
    }, 0);
  });
  async function forget(message: string) {
    const here = untracked(config)?.url, real = await Storage.getItem(REAL.url);
    await Storage.removeItem(KEYS.token);
    await Storage.removeItem(REAL.url);
    await Storage.removeItem(REAL.token);
    if (here && isDemo(here)) { // the next sign-in is to the server the demo stood in for, or to one still to be named
      if (real) await Storage.setItem(KEYS.url, real);
      else await Storage.removeItem(KEYS.url);
      if ((await Storage.getItem(KEYS.email)) === DEMO_EMAIL) await Storage.setItem(KEYS.email, ""); // it only opens the demo again
      url.set((await loadConfig()).suggested);
    }
    email.set((await Storage.getItem(KEYS.email)) ?? untracked(email));
    notice.set(message);
    shareWatch(null);
    config.set(null);
    for (const url of [here, real]) if (url) await forgetKept(url); // the hub is gone by now and keeps nothing more
  }
  return (
    <View style={{ flex: 1, backgroundColor: colors.window }}>
      <If when={ready()}>
        <If
          when={config()}
          else={
            <Login
              url={url()}
              served={served()}
              email={email()}
              notice={notice()}
              onLogin={async (c) => {
                email.set((await Storage.getItem(KEYS.email)) ?? "");
                notice.set("");
                url.set(c.url);
                config.set(c);
              }}
            />
          }
        >
          {(c) => <Connected config={c()} boxes={boxesOf(c())} openRef={openRef} onOpened={() => { openRef = null; }} onExpired={() => forget(L("Your session expired. Please sign in again.", "登录已过期，请重新登录"))} onLogout={() => { written.clear(); void forget(""); }} onTray={(chat) => trayChat.set(chat)} onMenu={(chat) => menuChat.set(chat)} />}
        </If>
      </If>
    </View>
  );
}

mount(App);
