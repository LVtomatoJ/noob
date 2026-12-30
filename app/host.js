// The web page's host (nsh.json `web.host`): what the app asks of the browser it runs in.
// - page: where the app was served from (it talks to the hub that serves it), `?theme=`, `?ref=`
//   (a notification opened the app on an event), and `?idea=` with `&call=1` (a desktop app hands a call over).
// - Web Push: the service worker (sw.js, next to index.html), the permission, the subscription,
//   the login session kept in IndexedDB for the worker, the app badge and the document title.
// - The browser's end of a call (app/call.ts): microphone, WebRTC line and sound.
// Events to the app: `open` { ref } when a notification is clicked while the app is open, `call` (`LineEvent`) from a line.

const DB = "noop"; // the old name: a browser with notifications on keeps its login session in it
const STORE = "kv";

function db() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
async function put(key, value) {
  const d = await db();
  return new Promise((resolve) => {
    const t = d.transaction(STORE, "readwrite");
    value == null ? t.objectStore(STORE).delete(key) : t.objectStore(STORE).put(value, key);
    t.oncomplete = () => resolve(true);
    t.onerror = () => resolve(false);
  });
}

const ua = () => (typeof navigator === "undefined" ? "" : navigator.userAgent);
const isIos = () => /iPhone|iPad|iPod/.test(ua()) || (/Macintosh/.test(ua()) && navigator.maxTouchPoints > 1);
const standalone = () =>
  (typeof matchMedia !== "undefined" && matchMedia("(display-mode: standalone)").matches) || navigator.standalone === true;
const supported = () =>
  typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

function deviceLabel() {
  const u = ua();
  const ZH = /^zh/i.test(navigator.language ?? "");
  const device = /iPhone/.test(u) ? "iPhone" : /iPad/.test(u) || (isIos() && /Macintosh/.test(u)) ? "iPad" : /Android/.test(u) ? "Android" : /Mac OS X/.test(u) ? "Mac" : /Windows/.test(u) ? "Windows" : /Linux/.test(u) ? "Linux" : ZH ? "设备" : "Device";
  const browser = /Edg\//.test(u) ? "Edge" : /Firefox\//.test(u) ? "Firefox" : /Chrome\//.test(u) ? "Chrome" : /Safari\//.test(u) ? "Safari" : ZH ? "浏览器" : "Browser";
  return `${device} · ${standalone() ? (ZH ? "主屏幕应用" : "Home screen app") : browser}`;
}

function urlBase64ToUint8Array(base64) {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

let registration = null;
async function sw() {
  if (registration) return registration;
  registration = await navigator.serviceWorker.register(new URL("sw.js", location.href).href, { scope: "./" });
  await navigator.serviceWorker.ready;
  return registration;
}

async function pushState() {
  const state = {
    supported: supported(),
    ios: isIos(),
    standalone: standalone(),
    permission: typeof Notification === "undefined" ? "unsupported" : Notification.permission,
    subscribed: false,
    endpoint: null,
    device: deviceLabel(),
    answers: typeof Notification !== "undefined" && Notification.maxActions > 0, // Safari shows no buttons
  };
  if (!state.supported) return state;
  try {
    const reg = await navigator.serviceWorker.getRegistration("./");
    const sub = reg && (await reg.pushManager.getSubscription());
    state.subscribed = !!sub && state.permission === "granted";
    state.endpoint = sub ? sub.endpoint : null;
  } catch {}
  return state;
}

// ---- a call: one line at a time. The sound goes straight between this page and OpenAI; nothing is recorded.
const callReady = () => window.isSecureContext && !!navigator.mediaDevices?.getUserMedia && "RTCPeerConnection" in window && "AudioContext" in window;
/** Louder than this is somebody speaking. */
const LOUD = 0.02;

function createCalls(tell) {
  let line = null;
  function end() {
    const l = line;
    if (!l) return;
    line = null;
    l.gone.abort();
    clearInterval(l.tick);
    clearTimeout(l.lost);
    l.mic?.getTracks().forEach((t) => t.stop()); // the microphone's light goes out
    l.pc.close();
    l.audio.pause();
    l.audio.srcObject = null;
    l.ac.close().catch(() => {});
    l.awake?.release().catch(() => {});
  }
  const over = (l, why) => {
    if (l !== line) return;
    end();
    tell(why ? { type: "over", why } : { type: "over" });
  };
  /** How loud a stream is now: its highest sample, 0 to 1. */
  function meter(l, stream) {
    const a = l.ac.createAnalyser(), d = new Float32Array(a.fftSize);
    l.ac.createMediaStreamSource(stream).connect(a);
    return () => { a.getFloatTimeDomainData(d); return Math.min(1, d.reduce((m, x) => Math.max(m, Math.abs(x)), 0)); };
  }
  /** The voice goes on for a second or two after it is cut in on. It is silenced here once two bits of the owner's words
   *  have arrived (words, not loudness: a noisy room must not silence it), until it has paused: what it says next is its
   *  answer. The words come up to three seconds late: in that pause they count for nothing. On the iPhone: `Quiet` in line.rs. */
  function hush(l) {
    const now = Date.now();
    if (now - l.spoke >= 800) l.words = [];
    const last = l.words.at(-1) ?? 0;
    l.audio.muted = l.audio.muted ? now - last < 2500 : now - last < 300 && l.words.filter((t) => now - t < 1200).length > 1;
  }
  function beat(l) {
    const me = l.me(), noob = l.noob?.() ?? 0;
    if (noob > LOUD) l.spoke = Date.now();
    hush(l);
    if (l.live) tell({ type: "level", me, noob: l.audio.muted ? 0 : noob });
  }

  function offer() {
    end();
    const l = (line = { pc: new RTCPeerConnection(), ac: new AudioContext(), audio: new Audio(), gone: new AbortController(), words: [], spoke: 0 });
    const heard = { signal: l.gone.signal };
    // Safari plays only what a press has started: this runs within the one that called, any later one tries again.
    const play = () => { l.ac.resume().catch(() => {}); l.audio.play().catch(() => {}); };
    l.audio.srcObject = new MediaStream();
    play();
    addEventListener("pointerdown", play, heard);
    addEventListener("pagehide", () => over(l), heard);
    const awake = () => {
      if (document.visibilityState === "visible") navigator.wakeLock?.request("screen").then((w) => { if (l === line) l.awake = w; else w.release(); }).catch(() => {});
    };
    document.addEventListener("visibilitychange", awake, heard); // a hidden page loses it
    // A closed connection leaves what it was doing without an answer.
    return Promise.race([describe(l, play, awake), new Promise((_, no) => l.gone.signal.addEventListener("abort", () => no(new Error("over"))))]);
  }
  async function describe(l, play, awake) {
    let mic;
    try {
      mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    } catch (e) { // the app ends the line, as after any offer that failed
      throw new Error(e.name === "NotAllowedError" || e.name === "SecurityError" ? "denied" : e.name === "NotFoundError" ? "missing" : "busy");
    }
    // hung up while the browser was still asking
    if (l !== line) { mic.getTracks().forEach((t) => t.stop()); throw new Error("over"); }
    l.mic = mic;
    const [track] = mic.getAudioTracks();
    track.onended = () => over(l, "microphone"); // unplugged, or no longer allowed
    play();
    awake();
    l.me = meter(l, mic);
    l.tick = setInterval(() => beat(l), 100);
    l.pc.addTrack(track, mic);
    l.pc.createDataChannel("oai-events").onmessage = (e) => {
      try { if (JSON.parse(e.data).type !== "input_transcript.added") return; } catch { return; }
      l.words = [...l.words.slice(-3), Date.now()];
      hush(l);
    };
    l.pc.ontrack = (e) => {
      const stream = e.streams[0] ?? new MediaStream([e.track]);
      l.audio.srcObject = stream;
      play();
      l.noob = meter(l, stream);
    };
    l.pc.onconnectionstatechange = () => {
      const s = l.pc.connectionState;
      clearTimeout(l.lost);
      if (s === "connected" && !l.live) { l.live = true; tell({ type: "live" }); }
      if (s === "disconnected") l.lost = setTimeout(() => over(l, "network"), 5000); // it often comes back by itself
      if (s === "failed") over(l, "network");
    };
    await l.pc.setLocalDescription(await l.pc.createOffer());
    // The offer leaves once, so with the ways to this device in it.
    await new Promise((ok) => {
      const all = () => l.pc.iceGatheringState === "complete" && ok();
      l.pc.onicegatheringstatechange = all;
      setTimeout(ok, 2000);
      all();
    });
    return l.pc.localDescription.sdp;
  }
  return {
    offer, end,
    async answer(sdp) {
      if (!line) throw new Error("over");
      await line.pc.setRemoteDescription({ type: "answer", sdp });
    },
    mute(on) {
      const [track] = line?.mic?.getAudioTracks() ?? [];
      if (!track) return;
      track.enabled = !on;
      tell({ type: "muted", on });
    },
  };
}

export function createHost(player) {
  const calls = createCalls((e) => player.hostEvent("call", e));
  const title = typeof document === "undefined" ? "" : document.title || "noob";
  if (supported()) {
    navigator.serviceWorker.addEventListener("message", (e) => {
      if (e.data && e.data.type === "open") player.hostEvent("open", { ref: e.data.ref ?? null });
    });
    // Keep the worker current (a new sw.js takes over at once: it skips waiting).
    navigator.serviceWorker.getRegistration("./").then((reg) => reg && reg.update()).catch(() => {});
  }
  return {
    async call(name, args = {}) {
      if (typeof location === "undefined") return {}; // headless test runs have no page
      switch (name) {
        case "page": {
          const q = new URLSearchParams(location.search);
          const ref = q.get("ref"), idea = q.get("idea");
          if (ref || idea !== null) history.replaceState(null, "", location.pathname); // opened from a notification or for a call: once
          return { origin: location.origin, theme: q.get("theme"), ref, idea, call: q.get("call") === "1" };
        }
        case "pushState":
          return pushState();
        case "pushEnable": {
          // Called from the button's press: the permission prompt needs the user's gesture.
          if (!supported()) throw new Error("unsupported");
          const permission = await Notification.requestPermission();
          if (permission !== "granted") return { permission, subscription: null };
          const reg = await sw();
          let sub = await reg.pushManager.getSubscription();
          if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(args.publicKey) });
          return { permission, subscription: sub.toJSON(), device: deviceLabel() };
        }
        case "pushDisable": {
          const reg = supported() ? await navigator.serviceWorker.getRegistration("./") : null;
          const sub = reg && (await reg.pushManager.getSubscription());
          const endpoint = sub ? sub.endpoint : null;
          if (sub) await sub.unsubscribe();
          return { endpoint };
        }
        case "setSession":
          // The worker answers decisions from a notification with it.
          await put("session", args.session ?? null);
          await put("origin", args.origin ?? null);
          return {};
        case "setBadge": {
          const n = Number(args.count) || 0;
          document.title = n > 0 ? `(${n}) ${title}` : title;
          try {
            if (navigator.setAppBadge) n > 0 ? await navigator.setAppBadge(n) : await navigator.clearAppBadge();
          } catch {}
          return {};
        }
        case "clearNotifications": {
          const reg = supported() ? await navigator.serviceWorker.getRegistration("./") : null;
          reg?.active?.postMessage({ type: "clear", ref: args.ref ?? null });
          return {};
        }
        case "vibrate":
          try {
            navigator.vibrate?.(args.pattern ?? [40, 60, 40]);
          } catch {}
          return {};
        case "callReady":
          return callReady();
        case "callOffer":
          return calls.offer();
        case "callAnswer":
          await calls.answer(args.sdp);
          return {};
        case "callMute":
          calls.mute(!!args.on);
          return {};
        case "callEnd":
          calls.end();
          return {};
        default:
          throw new Error(`unknown host function ${name}`);
      }
    },
  };
}
