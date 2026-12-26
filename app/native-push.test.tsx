// The iPhone app's pushes, with nsh-extra's `Push` and the system's permission replaced: neither is here.
import { Notifications, Storage } from "nsh";
import { describe, expect, test } from "nsh/test";
import { KEYS } from "./connect";
import { lang } from "./i18n";
import { type Hub } from "./look";
import { type NativePush } from "./native-push";
import { createPush, notifyModel } from "./push";

const settled = () => new Promise((r) => setTimeout(r, 30));
async function phone(o: { token?: () => Promise<{ token: string }>; reply?: () => { ok: boolean; status: number; data: Record<string, unknown> } } = {}) {
  lang.set("en");
  Object.assign(Notifications, { permission: async () => "granted", requestPermission: async () => "granted", show: async () => true });
  await Storage.removeItem(KEYS.notifyOff);
  const calls: [string, unknown][] = [], said: string[] = [];
  const hub = { api: async (_: string, path: string, body?: unknown) => { calls.push([path, body]); return (o.reply ?? (() => ({ ok: true, status: 200, data: { ok: true, ready: true, sent: 1 } })))(); } } as unknown as Hub;
  const native: NativePush = { register: o.token ?? (async () => ({ token: "ab12" })), setForegroundPresentation: () => {}, on: () => () => {} };
  const push = createPush(hub, (m) => said.push(m), native);
  await settled();
  return { push, calls, said, model: notifyModel(push, () => null, () => {}) };
}

describe("pushes to the iPhone app", () => {
  test("a phone with the permission registers once, and turning it off tells the server", async () => {
    const { push, calls, model } = await phone();
    expect(calls).toEqual([["/api/push/phone", { token: "ab12", device_label: "iPhone" }]]);
    expect(model.state()).toBe("On");
    await push.refresh();
    await settled();
    expect(calls.length).toBe(1);
    await push.test();
    expect(calls[1][0]).toBe("/api/push/test");
    await push.disable();
    expect(calls[2]).toEqual(["/api/push/unsubscribe", { endpoint: "apns:ab12" }]);
    expect(model.state()).toBe("Off");
    await push.enable();
    expect(calls[3][0]).toBe("/api/push/phone");
    expect(push.remote()).toBe("on");
  });

  test("without a key on the server, an older server or the app's entitlement it says push is not set up", async () => {
    for (const o of [
      { reply: () => ({ ok: true, status: 200, data: { ok: true, ready: false } }) },
      { reply: () => ({ ok: false, status: 404, data: {} }) },
      { token: () => Promise.reject(new Error("no valid aps-environment entitlement")) },
    ]) {
      const { push, model } = await phone(o);
      expect(push.remote()).toBe("unset");
      expect(model.short()).toBe("Push not set up yet");
      expect(push.note()).toBe(null);
    }
  });

  test("a server out of reach is asked again, and is no reason to say push is off when it is not", async () => {
    let up = false;
    const { push, calls } = await phone({ reply: () => (up ? { ok: true, status: 200, data: { ready: true } } : { ok: false, status: 0, data: {} }) });
    expect(push.remote()).toBe(null);
    up = true;
    await push.refresh();
    await settled();
    expect(push.remote()).toBe("on");
    expect(calls.length).toBe(2);
    up = false;
    await push.disable();
    expect(push.note()).toContain("Couldn’t turn off pushes");
    expect(push.info()?.subscribed).toBe(true);
  });
});
