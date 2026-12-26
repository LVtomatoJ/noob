// Pushes from Apple to the iPhone app: they arrive when it is closed, too.
/** What is used of nsh-extra's `Push`. */
export type NativePush = {
  register(): Promise<{ token: string }>;
  setForegroundPresentation(how: { banner: boolean; list: boolean; sound: boolean; badge: boolean }, thread?: { threadId: string }): void;
  on(event: "press", listener: (n: { payload: unknown }) => void): () => void;
};
// Null in the repository: scripts/prepare-client-release.py puts nsh-extra's in for the iPhone build alone. Imported
// here it would be a part the installed desktop apps lack, and they could no longer take an update as a package.
export const Push: NativePush | null = null;

/** Hands this phone to the server. "unset": there is no push here yet (the app is signed without it, the server has no
 *  key or does not know the route); null: the server was not reached. */
export async function registerPhone(push: NativePush, api: (method: string, path: string, body: unknown) => Promise<{ ok: boolean; status: number; data: Record<string, unknown> }>): Promise<{ state: "on" | "unset" | null; endpoint: string | null }> {
  let token: string;
  try { ({ token } = await push.register()); } catch { return { state: "unset", endpoint: null }; }
  const r = await api("POST", "/api/push/phone", { token, device_label: "iPhone" });
  if (!r.ok) return { state: r.status === 404 ? "unset" : null, endpoint: null };
  return { state: r.data.ready === true ? "on" : "unset", endpoint: `apns:${token}` };
}
