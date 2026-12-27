// The browser engine an agent's HTML page is shown in. It has a file of its own because the Linux package goes without
// one (WebKitGTK is a large system library): there scripts/prepare-client-release.py writes a version without it.
import { signal, WebView } from "nsh";

/** Whether this device shows pages in the app. Elsewhere one is opened like any other file. */
export const showsPages = signal(false);
void WebView.available().then((yes) => showsPages.set(yes), () => {});

/** `html` with no address, no storage that stays and nothing to say to the app. A native app also keeps it from every other
 *  page; a browser has no such rule for a frame, only an origin of its own for it. */
export const WebPage = (props: { html: string; onFail: () => void }) => (
  <WebView
    testID="web-page" html={props.html} incognito allowNavigation={[]} style={{ flex: 1 }}
    onError={(e) => { if (e.code === "ERR_FEATURE_UNAVAILABLE_ON_PLATFORM") props.onFail(); }}
  />
);
