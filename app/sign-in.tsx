// Signing in: the email and the server, then the code from the mail with the one from the authenticator app.
import { cleanup, createMotion, type JSX, keyboardFrame, safeArea, Scroll, signal, Storage, untracked, View, windowSize } from "nsh";
import { Input } from "nsh/base";
import { isAvailable as hasWindow } from "nsh/desktop";
import { Beam, BigCap, createBlade, Lamp, Room } from "./big-cap";
import { type Config, ipBlocked, KEYS, CODE_LEN } from "./connect";
import { hubFetch, DEMO_EMAIL, DEMO_URL, DEMO_TOKEN, DEMO_CODE, DEMO_TOTP } from "./demo";
import { normalizeUrl } from "./hub";
import { L } from "./i18n";
import { Field, FieldLabel, openPrivacy } from "./parts";
import { BarButton, CodeField, colors, focusRing, ground, H, hovered, Icon, isDark, isWide, key, press, raise, RowLine, size, Spinner, T, tints, touch, V, well } from "./ui";

// ---------------------------------------------------------------- connect

const RESEND = 60;

async function postJson(url: string, body: unknown): Promise<{ status: number; data: Record<string, unknown> }> {
  let r: Awaited<ReturnType<typeof hubFetch>>;
  try {
    r = await hubFetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  } catch {
    throw new Error("unreachable");
  }
  let data: Record<string, unknown> = {};
  try {
    data = ((await r.json()) ?? {}) as Record<string, unknown>;
  } catch {
    /* no body */
  }
  return { status: r.status, data };
}

/** Login: the email gets a one-time code. On the web served by the hub the server is the page's own origin. */
export function Login(props: { url: string; served: boolean; email: string; notice?: string; onLogin: (c: Config) => void }) {
  const url = signal(props.url);
  const editUrl = signal(!props.served);
  const email = signal(props.email);
  const code = signal("");
  const totp = signal(""); // the authenticator app's 6 digits: every sign-in needs it (bound on the host: noob 2fa setup)
  const step = signal<"email" | "code">("email");
  const error = signal(props.notice ?? "");
  const busy = signal(false);
  const wait = signal(0);
  let timer: ReturnType<typeof setInterval> | undefined;
  cleanup(() => clearInterval(timer));
  const server = () => normalizeUrl(url());
  const unreachable = () => L(`Can’t reach ${server()}. Check the address and your network.`, `连不上服务器 ${server()}，请检查地址和网络`);

  const viaCli = signal(false); // email not set up yet: the code is shown by `noob login` on the owner's machine
  const viaDemo = signal(false); // the demo server (address "demo"): any code works
  let sentTo = ""; // whom the last code went to
  const turnedAway = (ip: string) => new Error(L(`This device's public IP ${ip} isn't on the allow-list (HUB_ALLOW_IPS). Add it under Settings › Account & connection › IP allow-list on a device that can connect, then try again.`, `这台设备的出口 IP ${ip} 不在允许名单（HUB_ALLOW_IPS）里，在能连上的设备的 设置 › 账号与连接 › IP 白名单 里加进去后再试。`));
  async function sendCode() {
    const e = email().trim();
    // The test account (App Review): straight into the on-device demo, whatever the server.
    if (!props.served && e.toLowerCase() === DEMO_EMAIL) return enterDemo();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) return error.set(L("Enter a valid email address", "请填写有效的邮箱地址"));
    if (!server()) return error.set(L("Enter the server address", "请填写服务器地址"));
    const to = `${server()} ${e.toLowerCase()}`;
    error.set("");
    if (wait() && to === sentTo) return step.set("code"); // back from there: that code still counts, and another is refused for now
    busy.set(true);
    try {
      const r = await postJson(`${server()}/api/auth/start`, { email: e });
      if (r.status === 429) throw new Error(String(r.data.error ?? L("Too many requests. Try again later.", "请求太频繁，请稍后再试")));
      const ip = ipBlocked(r.status, r.data);
      if (ip) throw turnedAway(ip);
      if (r.data.error === "totp_not_setup") throw new Error(L("Two-step verification isn’t set up yet, so nobody can sign in. Run noob 2fa setup on your host first.", "还没有绑定两步验证，任何人都无法登录：先在你的主机上运行 noob 2fa setup"));
      if (r.status === 403) throw new Error(L("This email isn’t allowed to sign in", "这个邮箱不允许登录"));
      if (r.status === 503) throw new Error(L("The server can’t send email yet, so email sign-in isn’t available", "服务器还没有配置发信，暂时无法用邮箱登录"));
      if (r.status >= 400) throw new Error(typeof r.data.error === "string" && r.status !== 404 ? r.data.error : L(`The server returned ${r.status}. This address may not be a Noob server.`, `服务器返回 ${r.status}，这个地址可能不是 Noob`));
      await Storage.setItem(KEYS.email, e);
      viaCli.set(r.data.delivery === "cli");
      viaDemo.set(r.data.delivery === "demo");
      code.set("");
      sentTo = to;
      step.set("code");
      wait.set(RESEND);
      clearInterval(timer);
      timer = setInterval(() => {
        wait.update((w) => Math.max(0, w - 1));
        if (untracked(wait) === 0) clearInterval(timer);
      }, 1000);
    } catch (err) {
      error.set(err instanceof Error && err.message !== "unreachable" ? err.message : unreachable());
    } finally {
      busy.set(false);
    }
  }

  async function verify() {
    const c = code().toUpperCase().replace(/[^A-Z0-9]/g, ""), t = totp().replace(/\D/g, "");
    if (c.length !== CODE_LEN || t.length !== 6 || busy()) return;
    busy.set(true);
    error.set("");
    try {
      const r = await postJson(`${server()}/api/auth/verify`, { email: email().trim(), code: c, totp: t });
      if (r.status === 401) throw new Error(typeof r.data.error === "string" ? r.data.error : L("The code is wrong or expired. Enter it again.", "验证码不对或已过期，请重新输入"));
      const ip = ipBlocked(r.status, r.data);
      if (ip) throw turnedAway(ip);
      if (r.status === 403 && typeof r.data.error === "string") throw new Error(r.data.error);
      if (r.status === 429) throw new Error(String(r.data.error ?? L("Too many attempts. Try again later.", "尝试太频繁，请稍后再试")));
      if (r.status >= 400 || typeof r.data.session !== "string") throw new Error(L(`The server returned ${r.status}`, `服务器返回 ${r.status}`));
      await Storage.setItem(KEYS.url, server());
      await Storage.setItem(KEYS.token, r.data.session);
      props.onLogin({ url: server(), token: r.data.session });
    } catch (err) {
      totp.set(""); // a TOTP is good for 30 s: retype it; the email code stays (it survives a wrong TOTP)
      error.set(err instanceof Error && err.message !== "unreachable" ? err.message : unreachable());
    } finally {
      busy.set(false);
    }
  }
  /** The in-app demo server: a simulated team, nothing leaves the device (app/demo.ts). */
  async function enterDemo() {
    await Storage.setItem(KEYS.email, DEMO_EMAIL);
    await Storage.setItem(KEYS.url, DEMO_URL);
    await Storage.setItem(KEYS.token, DEMO_TOKEN);
    props.onLogin({ url: DEMO_URL, token: DEMO_TOKEN });
  }
  const onCode = (v: string) => {
    const c = v.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, CODE_LEN);
    code.set(c);
    if (c.length === CODE_LEN && totp().length === 6) verify();
  };
  const onTotp = (v: string) => {
    const t = v.replace(/\D/g, "").slice(0, 6);
    totp.set(t);
    if (t.length === 6 && code().length === CODE_LEN) verify();
  };

  const blade = createBlade(busy);
  const ready = () => code().length === CODE_LEN && totp().length === 6;
  const title = () => (step() === "email" ? L("Sign in to Noob", "登录 Noob") : L("Enter the codes", "输入验证码"));
  const says = () =>
    step() === "email" ? L("We’ll email you an 8-character code.", "我们会发一个 8 位验证码到你的邮箱。")
      : viaDemo() ? L(`Demo server: enter ${DEMO_CODE} and ${DEMO_TOTP}.`, `演示服务器：验证码填 ${DEMO_CODE}，两步验证码填 ${DEMO_TOTP}。`)
        : viaCli() ? L("Email isn’t set up yet. Run noob login in your host’s terminal to see the code.", "还没配置发信邮箱：在你的主机终端运行 noob login 查看验证码。")
          : L(`We sent a code to ${email().trim()}. Check your email.`, `验证码已发到 ${email().trim()}，请查收邮件。`);
  const leave = () => { step.set("email"); error.set(""); };
  const again = () => { if (wait() === 0 && !busy()) void sendCode(); };
  const askUrl = L("https://noob.<your-account>.workers.dev", "https://noob.<你的账号>.workers.dev");
  const hint = () => (url().trim() ? undefined : L("Your Noob address. It’s shown after install, or run noob status --brief on the host.", "你的 Noob 地址：安装完成时显示，也可以在主机上运行 noob status --brief 查看"));

  const Codes = () => (
    <V gap={16}>
      <V gap={7}>
        <FieldLabel label={L("Code", "验证码")} />
        <CodeField length={CODE_LEN} validationType="alphanumeric" groups={2} value={code()} onChange={onCode} autoFocus accessibilityLabel={L(`Email code, ${CODE_LEN} letters and digits`, `邮箱验证码，${CODE_LEN} 位字母和数字`)} testID="code" />
      </V>
      <V gap={7}>
        <FieldLabel label={L("Authenticator code", "两步验证码（验证器 App）")} />
        <CodeField length={6} groups={2} value={totp()} onChange={onTotp} accessibilityLabel={L("Authenticator code, 6 digits", "两步验证码，6 位数字")} testID="totp" />
      </V>
    </V>
  );
  const Problem = () => (
    <If when={error()}>
      <View role="alert" accessibilityLiveRegion="polite" style={{ flexDirection: "row", gap: 8, alignItems: "flex-start", ...(isWide() ? { borderRadius: 12, paddingVertical: 9, paddingHorizontal: 12, backgroundColor: tints.warn } : {}) }}>
        <View style={{ marginTop: isWide() ? 1 : 2 }}><Icon name="warning" size={isWide() ? 17 : 18} weight={2} tint={colors.warn} /></View>
        <T testID="login-error" t={isWide() ? "row" : "subh"} w={500} c={colors.warn} style={{ flex: 1 }}>{error()}</T>
      </View>
    </If>
  );
  const Send = () => <Key testID="send-code" label={busy() ? L("Sending…", "发送中…") : props.served ? L("Send code", "发送验证码") : L("Agree and send code", "同意并发送验证码")} busy={busy()} onPress={sendCode} />;
  const Enter = () => <Key testID="verify" label={busy() ? L("Signing in…", "登录中…") : L("Sign in", "登录")} busy={busy()} disabled={!ready()} onPress={verify} />;
  const Resend = () => <Quiet testID="resend" name={L("Resend", "重新发送")} label={wait() ? L(`Resend (${wait()}s)`, `重新发送（${wait()}s）`) : L("Resend", "重新发送")} disabled={wait() > 0} onPress={again} />;
  const Demo = () => (
    <If when={!props.served && step() === "email"}>
      <H gap={2} style={{ justifyContent: "center" }}>
        <T t={isWide() ? "body" : "subh"} c={colors.muted}>{L("No Noob server yet?", "还没有 Noob 服务器？")}</T>
        <Quiet testID="try-demo" strong go={isWide()} label={L("Try the demo", "试用演示")} onPress={enterDemo} />
      </H>
    </If>
  );
  /** What agreeing means. The web page comes from the owner's own server, which they set up with these services. */
  const Consent = () => (
    <If when={!props.served && step() === "email"}>
      <View role="link" testID="privacy" onPress={openPrivacy} focusStyle={focusRing()} activeStyle={{ opacity: 0.6 }} style={{ borderRadius: 8, cursor: "default" }}>
        <T t="foot" c={colors.muted} align="center">
          {L("What you write goes to your Noob server, and from there to the AI services you signed in to on your machines, such as Anthropic, OpenAI or Google. ", "你写的内容会发到你的 Noob 服务器，再由你的机器交给你在上面登录的 AI 服务，例如 Anthropic、OpenAI 或 Google。")}
          <T t="foot" w={600} c={colors.text}>{L("Privacy policy", "隐私政策")}</T>
        </T>
      </View>
    </If>
  );
  const change = () => <Quiet strong name={L("Change server", "更改服务器")} label={L("Change", "更改")} onPress={() => editUrl.set(true)} />;

  // ---- a phone: the cap under its lamp, and the form under the thumb. The cap takes the room the form and the keyboard leave.
  const form = signal(370);
  const edge = () => safeArea().top || 24;
  const under = () => (keyboardFrame().height ? keyboardFrame().height + 14 : Math.max(30, safeArea().bottom));
  const room = () => windowSize().height - edge() - under() - form();
  const cap = (most: number) => { const h = room() - 44; return h < 90 ? 0 : Math.min(most, (h * 22) / 21); };
  const Stage = (p: { size: number; dim?: number; at: number }) => (
    <If when={p.size}>
      <Lamp floor={p.at + (p.size * 18) / 22 + 21} dim={p.dim} />
      <View style={{ position: "absolute", left: 0, right: 0, top: p.at, alignItems: "center", paddingLeft: 12, pointerEvents: "none" }}><BigCap size={p.size} blade={blade} /></View>
    </If>
  );
  const measured = (p: { children: JSX.Element; gap: number }) => <View onLayout={({ bounds }) => form.set(bounds.size.height)} style={{ gap: p.gap, width: "100%", maxWidth: 440, alignSelf: "center", paddingHorizontal: 16 }}>{p.children}</View>;
  const Phone = () => (
    <View style={{ minHeight: windowSize().height, paddingTop: edge(), paddingBottom: under(), overflow: "hidden", justifyContent: step() === "email" ? "flex-end" : "flex-start" }}>
      <If when={step() === "email"} else={<>
        <Stage size={cap(250)} dim={0.6} at={edge() + form() + Math.max(24, (room() - (cap(250) * 21) / 22) / 2)} />
        <Rise>{measured({ gap: 16, children: <>
          <View>
            <View style={{ flexDirection: "row", paddingTop: 6 }}><BarButton icon="back" label={L("Use another email", "换个邮箱")} onPress={leave} /></View>
            <T t="huge" header style={{ marginTop: 6 }}>{title()}</T>
            <T t="subh" c={colors.muted} style={{ marginTop: 2 }}>{says()}</T>
          </View>
          <Codes />
          <Problem />
          <H gap={8} style={{ justifyContent: "space-between" }}><View style={{ marginLeft: -8 }}><Resend /></View><View style={{ width: 172 }}><Enter /></View></H>
        </> })}</Rise>
      </>}>
        <Stage size={cap(272)} at={edge() + Math.max(0, (room() - (cap(272) * 21) / 22) / 2)} />
        {measured({ gap: 14, children: <>
          <View style={{ alignItems: "center", paddingBottom: 4 }}>
            <T t="huge" header align="center">{title()}</T>
            <T c={colors.muted} align="center" style={{ marginTop: 2 }}>{says()}</T>
          </View>
          <Field label={L("Email", "邮箱")} value={email()} onChange={(v) => email.set(v)} onSubmit={sendCode} placeholder="you@example.com" keyboardType="email-address" autoComplete="email" testID="email" />
          <If when={editUrl()} else={<H gap={2} style={{ justifyContent: "center", marginVertical: -6 }}><T t="subh" c={colors.muted} lines={1} style={{ flexShrink: 1 }}>{L(`Server: ${server()}`, `服务器：${server()}`)}</T>{change()}</H>}>
            <Field label={L("Server address", "服务器地址")} value={url()} onChange={(v) => url.set(v)} onSubmit={sendCode} placeholder={askUrl} keyboardType="url" autoComplete="url" testID="url" hint={hint()} />
          </If>
          <Problem />
          <View style={{ marginTop: 4 }}><Send /></View>
          <View style={{ marginTop: -6 }}><Demo /></View>
          <View style={{ marginTop: -8 }}><Consent /></View>
        </> })}
      </If>
    </View>
  );

  // ---- a window: one card, with the cap standing on its edge
  const Window = () => (
    <View style={{ minHeight: windowSize().height, alignItems: "center", paddingTop: Math.max(28, windowSize().height / 2 - 284), paddingBottom: 28 + keyboardFrame().height, overflow: "hidden" }}>
      <Beam />
      <View style={{ width: 408 }}>
        <View style={{ marginLeft: 21, marginBottom: -27 }}><BigCap size={192} blade={blade} /></View>
        <View style={{ borderRadius: 32, borderCurve: "continuous", paddingTop: 26, paddingHorizontal: 28, paddingBottom: 28, ...raise(), ...(isDark()
          ? { backgroundColor: "#161618", backgroundImage: "linear-gradient(180deg, #232327 0%, #161618 46%, #131315 100%)", boxShadow: "inset 0 1px 0 rgba(255,255,255,0.30), inset 0 0 0 0.75px rgba(255,255,255,0.07), 0 60px 70px -40px #000000" }
          : { boxShadow: "inset 0 1px 0 #ffffff, 0 0 0 0.75px rgba(24,24,36,0.08), 0 2px 4px rgba(24,24,36,0.05), 0 60px 60px -44px rgba(24,24,46,0.34)" }) }}>
          <Each of={[step()]} key={(x) => x}>{() => <Rise><V gap={20}>
            <View>
              <T t="large" header style={{ fontSize: 34, lineHeight: 41 }}>{title()}</T>
              <T c={colors.muted} style={{ marginTop: 2 }}>{says()}</T>
            </View>
            <If when={step() === "email"} else={<>
              <Codes />
              <Problem />
              <V gap={8}>
                <Enter />
                <H style={{ justifyContent: "space-between", marginHorizontal: -10, marginBottom: -14 }}><Quiet icon="back" label={L("Use another email", "换个邮箱")} onPress={leave} /><Resend /></H>
              </V>
            </>}>
              <V gap={6}>
                <View style={{ borderRadius: 16, borderCurve: "continuous", ...well() }}>
                  <Line label={L("Email", "邮箱")} value={email()} onChange={email.set} onSubmit={sendCode} placeholder="you@example.com" kind="email" autoFocus={!touch} testID="email" />
                  <If when={editUrl()} else={<H style={{ height: 48, paddingLeft: 16, paddingRight: 6 }}><RowLine inset={16} /><T w={500} c={colors.muted} style={{ width: LABEL }}>{L("Server", "服务器")}</T><T c={colors.muted} lines={1} style={{ flex: 1, fontSize: 16 }}>{server()}</T>{change()}</H>}>
                    <Line label={L("Server", "服务器")} name={L("Server address", "服务器地址")} value={url()} onChange={url.set} onSubmit={sendCode} placeholder={askUrl} kind="url" line testID="url" />
                  </If>
                </View>
                <If when={editUrl() && hint()}><T t="foot" c={colors.muted} style={{ paddingHorizontal: 2 }}>{hint()!}</T></If>
              </V>
              <Problem />
              <Send />
              <Consent />
            </If>
          </V></Rise>}</Each>
        </View>
        <View style={{ marginTop: 18 }}><Demo /></View>
      </View>
    </View>
  );

  return (
    <View testID="sign-in" style={{ flex: 1, ...ground() }}>
      <Room wide={isWide()} />
      <Scroll style={{ flex: 1 }} contentStyle={{ overflow: "hidden" }} keyboardShouldPersistTaps="handled"><If when={isWide()} else={<Phone />}><Window /></If></Scroll>
      <If when={hasWindow}><View desktop={{ windowDrag: true }} style={{ position: "absolute", top: 0, left: 0, right: 0, height: size.bar }} /></If>
    </View>
  );
}

/** The width of a window's field labels. */
const LABEL = 70;
function Line(props: { label: string; name?: string; value: string; onChange: (v: string) => void; onSubmit: () => void; placeholder: string; kind: "email" | "url"; line?: boolean; autoFocus?: boolean; testID: string }) {
  return (
    <H style={{ height: 48, paddingLeft: 16 }}>
      <If when={props.line}><RowLine inset={16} /></If>
      <T w={500} c={colors.muted} style={{ width: LABEL }}>{props.label}</T>
      <Input testID={props.testID} value={props.value} placeholder={props.placeholder} accessibilityLabel={props.name ?? props.label} autoFocus={props.autoFocus} keyboardType={props.kind === "email" ? "email-address" : "url"} autoComplete={props.kind}
        autoCapitalize="none" autoCorrect={false} submitBehavior="submit" class="placeholder:text-faint" onSubmit={() => props.onSubmit()} onChange={({ value }) => props.onChange(value)}
        style={{ flex: 1, minWidth: 0, height: 48, paddingRight: 14, fontSize: 16, color: colors.text, backgroundColor: "transparent", borderWidth: 0 }} />
    </H>
  );
}
/** The one main key, as wide as the form. */
function Key(props: { label: string; busy: boolean; disabled?: boolean; onPress: () => void; testID: string }) {
  const off = () => props.busy || !!props.disabled, h = () => (isWide() ? 46 : size.controlLg);
  return (
    <View role="button" testID={props.testID} accessibilityLabel={props.label} accessibilityState={{ disabled: off() }} onPress={() => { if (!off()) props.onPress(); }}
      hoverStyle={off() ? undefined : { opacity: 0.86 }} activeStyle={off() ? undefined : { opacity: 0.78, transform: [{ scale: press.control }] }} focusStyle={focusRing()}
      style={{ height: h(), borderRadius: h() / 2, borderCurve: "continuous", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, cursor: "default", opacity: props.disabled ? 0.4 : 1, ...key() }}>
      <If when={props.busy}><Spinner size={16} tint={colors.onAccent} /></If>
      <T t="head" c={colors.onAccent}>{props.label}</T>
    </View>
  );
}
/** A quiet action in words. */
function Quiet(props: { label: string; name?: string; icon?: "back"; strong?: boolean; go?: boolean; disabled?: boolean; onPress: () => void; testID?: string }) {
  const c = () => (props.disabled || !(props.strong || !props.icon) ? colors.muted : colors.text);
  return (
    <View role="button" testID={props.testID} accessibilityLabel={props.name ?? props.label} accessibilityState={props.disabled ? { disabled: true } : undefined} onPress={() => { if (!props.disabled) props.onPress(); }}
      hoverStyle={props.disabled ? undefined : hovered()} activeStyle={props.disabled ? undefined : { opacity: 0.6 }} focusStyle={focusRing()}
      style={{ height: touch ? 44 : 32, flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: touch ? 8 : 10, borderRadius: touch ? 22 : 10, borderCurve: "continuous", flexShrink: 0, cursor: "default" }}>
      <If when={props.icon}><Icon name={props.icon!} size={14} weight={2.2} tint={colors.muted} /></If>
      <T t={isWide() ? "body" : "subh"} w={props.disabled ? 400 : props.strong ? 600 : 500} c={c()} num>{props.label}</T>
      <If when={props.go}><Icon name="chevron" size={14} weight={2.4} tint={colors.text} /></If>
    </View>
  );
}
/** The next step comes up into its place. */
function Rise(props: { children: JSX.Element }) {
  const m = createMotion({ enter: { keyframes: { opacity: [0, 1], translateY: [10, 0] }, duration: 240, easing: "easeOut" } });
  return <View style={m.style}>{props.children}</View>;
}
