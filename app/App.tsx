// noob chat client: one TSX app for the web (served by the hub), macOS, Linux and phones.
// Design: the NSH gallery's (~/work/nsh/examples/gallery): its theme tokens (theme.json is the
// gallery's), its shared UI layer (nsh-gallery-ui: palette, icons, tooltips, scroll bars), its
// sidebar + toolbar layout; sized up for reading a chat all day (16 pt text, 40 pt controls).
import { cleanup, effect, platform, signal, openUrl, Storage, untracked, View, safeArea, mount } from "nsh";
import { Scrollbar } from "nsh/base";
import { isAvailable as hasWindow, currentWindow } from "nsh/desktop";
import { type MenuChat, setupAppMenu } from "./app-menu";
import { Chat } from "./chat";
import { type Config, createHub, hostCall, loadConfig, KEYS, REAL, systemHeader, setSwitchHub } from "./connect";
import { signedInTo } from "./desk";
import { lang, L } from "./i18n";
import { windowMaterial, themePref, setTheme, toggleTheme, pickLang } from "./look";
import { showing, closeNotification, setBadge } from "./push";
import { clearDocCache } from "./reader";
import { Login } from "./sign-in";
import { type TrayChat, keepMainWindow, setupTray } from "./tray";
import { size, scrollbarTheme, colors, touch } from "./ui";
import { watchUpdates, promptForUpdate, askForUpdate, updates } from "./updates-view";

// ---------------------------------------------------------------- app

function Connected(props: { config: Config; openRef: string | null; onExpired: () => void; onLogout: () => void; onTray: (chat: TrayChat | null) => void; onMenu: (chat: MenuChat | null) => void }) {
  signedInTo(props.config.url);
  const hub = createHub(props.config);
  cleanup(hub.dispose);
  // The service worker answers decisions from notifications with the session.
  hostCall("setSession", { session: props.config.token, origin: props.config.url });
  // A 401 on any call: the session is gone, back to the login.
  effect(() => {
    if (hub.conn() === "unauthorized") props.onExpired();
  });
  return (
    <Chat
      hub={hub}
      openRef={props.openRef}
      onConnection={props.onExpired}
      onTray={props.onTray}
      onMenu={props.onMenu}
      onDisconnect={async () => {
        const off = await hostCall<{ endpoint: string | null }>("pushDisable");
        if (off?.endpoint) await hub.api("POST", "/api/push/unsubscribe", { endpoint: off.endpoint });
        await hostCall("setSession", { session: null });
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
    // macOS: the traffic lights in line with the sidebar rows' icons (a row's 10 pt margin and 10 pt padding), shown or
    // folded sidebar alike, so they also sit inside the chat card's corner when it is folded; centred on the header
    // row (26 pt down).
    currentWindow().set({ title: "Noob", titleBar: { style: "hidden", height: size.bar, ...(platform.os === "macos" ? { controlsOffset: { x: 20, y: 19 } } : {}) } });
    // The window's background is the system's material (`nsh.json` `window.backdrop`, which Windows needs when the
    // window is made): macOS's sidebar material and Windows 11's Acrylic, what is behind the window blurred through it
    // (Mica only tints the window with the wallpaper).
    if (windowMaterial) currentWindow().set({ backdrop: platform.os === "windows" ? "popover" : "sidebar" });
    keepMainWindow();
  }
  Scrollbar.setTheme(scrollbarTheme);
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
  // Analytics: a screen view per page (login, chat, a task...), flushed in batches and when the app goes to the background.
  loadConfig().then((r) => {
    openRef = r.ref;
    config.set(r.config);
    url.set(r.config?.url ?? r.suggested);
    served.set(r.served);
    email.set(r.email);
    ready.set(true);
  });
  setSwitchHub((c) => {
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
    await Storage.removeItem(KEYS.token);
    await Storage.removeItem(REAL.url);
    await Storage.removeItem(REAL.token);
    email.set((await Storage.getItem(KEYS.email)) ?? untracked(email));
    notice.set(message);
    config.set(null);
  }
  return (
    // Windows, signed in: the chat's own tint lies over the window's Acrylic, which an opaque fill here would hide.
    <View style={{ flex: 1, backgroundColor: platform.os === "windows" && windowMaterial && config() ? "transparent" : colors.background, paddingTop: touch && !(systemHeader && config()) ? safeArea().top : 0 }}>
      <If when={ready()}>
        <If
          when={config()}
          else={
            <Login
              url={url()}
              served={served()}
              email={email()}
              notice={notice()}
              onLogin={(c) => {
                notice.set("");
                url.set(c.url);
                config.set(c);
              }}
            />
          }
        >
          {(c) => <Connected config={c()} openRef={openRef} onExpired={() => forget(L("Your session expired. Please sign in again.", "登录已过期，请重新登录"))} onLogout={() => forget("")} onTray={(chat) => trayChat.set(chat)} onMenu={(chat) => menuChat.set(chat)} />}
        </If>
      </If>
    </View>
  );
}

mount(App);
