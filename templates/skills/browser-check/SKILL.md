---
name: browser-check
description: Use when a web page or app window needs a screenshot, recording, phone-width or dark-mode view, layout or console check, or a preview link as evidence, on a machine without a visible desktop.
---

# Browser check

Goal: evidence that shows the real page in the state you claim, which the owner can open on a phone.
Finished: the pictures come from the final build, you have looked at each one, and what you started is stopped, apart from a
preview the owner still needs.

## Pages: a short script
Bun drives Chrome or Chromium with nothing to install. Save this in the task's scratch folder and adapt it (clicks:
`page.click("<selector>")` waits until the element can be clicked; also `type`, `press`, `scroll`).

```ts
// bun shots.ts <url> <out folder>
const [url, out] = Bun.argv.slice(2);
const ready = "main"; // a selector that exists only once the data is on the page
await using page = new Bun.WebView({ backend: { type: "chrome", url: false }, console, width: 1440, height: 900 });
await page.navigate("about:blank"); // cdp() works only after a first navigation
await page.cdp("Runtime.enable");
await page.cdp("Network.enable");
page.addEventListener("Runtime.exceptionThrown", (e: any) => console.log("page error:", e.data.exceptionDetails.exception?.description));
page.addEventListener("Network.responseReceived", (e: any) => { if (e.data.response.status >= 400) console.log(e.data.response.status, e.data.response.url); });
for (const [name, width, height, mobile] of [["phone", 390, 844, true], ["desktop", 1440, 900, false]] as const)
  for (const scheme of ["light", "dark"]) {
    await page.cdp("Emulation.setDeviceMetricsOverride", { width, height, mobile, deviceScaleFactor: 2 });
    await page.cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }, { name: "prefers-reduced-motion", value: "reduce" }] });
    await page.navigate(url);
    await page.scrollTo(ready, { block: "nearest" }); // waits up to 30 s for the element
    console.log(name, scheme, "past the right edge:", await page.evaluate(`[...document.querySelectorAll("body *")].filter(e => e.getBoundingClientRect().right > document.documentElement.clientWidth + 1).slice(0, 5).map(e => e.tagName + "." + e.className)`));
    await Bun.write(`${out}/${name}-${scheme}.png`, await page.screenshot());
  }
```

- Keep `url: false`. Without it Bun attaches to a browser that already runs with remote debugging, which is the owner's.
- Behind a login: sign in with a test account in the same script, or keep its session in a scratch folder with
  `dataStore: { directory }`. The owner's own browser profile and cookies are credentials; leave them alone.
- No browser found: set `BUN_CHROME_PATH`. If this Bun has no `WebView` (the API is experimental), use
  `chromium --headless --user-data-dir=<scratch folder> --window-size=1440,900 --virtual-time-budget=5000 --screenshot=out.png <url>`.

## Results that lie
- `--window-size=390,844` does not give a phone: headless Chromium lays the page out at least 500 px wide and crops the
  picture. Phone widths need the metrics override above.
- On an emulated phone `innerWidth` grows with content that is too wide, so `scrollWidth - innerWidth` is 0 on a broken
  page. Compare with `documentElement.clientWidth`. Hits inside a carousel or a scrolling table are fine.
- `navigate` returns at the load event. Data, fonts and animations come later: wait for a selector, not for a time.
- The browser uses this machine's time zone and language. Match the owner's with `Emulation.setTimezoneOverride`
  (`timezoneId`) and `Emulation.setLocaleOverride` (`locale`) when dates or numbers are on the page.
- Boxes instead of Chinese, Japanese or Korean text mean a missing font here (`fc-list :lang=zh`), not a page bug.
- A login wall, an error page or a spinner makes a clean picture too. Open every file before you attach it.
- One long picture needs `Page.captureScreenshot` with `captureBeyondViewport` and a `clip`; it misses images that load
  on scroll and lists that scroll inside a fixed page. Scroll to those and take normal shots.

## Compare and record
- Before and after in one picture: `ffmpeg -y -i before.png -i after.png -filter_complex hstack cmp.png`. The heights
  must be equal, so use one viewport for both.
- App windows, native menus and recordings go through `noob visual`:
  [references/visual-session.md](references/visual-session.md), read it before starting a session or working on macOS.
- You cannot watch a recording. Turn it into frames and look at those:
  `ffmpeg -y -i flow.mp4 -vf "fps=1,scale=320:-2,tile=6x5" -frames:v 1 frames.png`. One sheet holds 30 frames, here 30 s; for
  an animation raise `fps` and start near it with `-ss <seconds>` before `-i`.
- In the chat, images and .mp4, .webm or .mov files play in place, up to 30 MB each. They are deleted after some days
  (7 by default). An attached .html only downloads. For anything the owner should click through, send a link:
  [references/preview.md](references/preview.md), read it before you host one.
- A decision card is sent from the primary machine, so files that exist only here are missing on it. The decision-card skill
  says where to put them, and there the limit is 1.5 MB each.
