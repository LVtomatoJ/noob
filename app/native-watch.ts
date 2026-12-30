// The paired watch takes this iPhone's session. Null in the repository: scripts/prepare-client-release.py puts the
// iPhone crate's Watch in for the TestFlight build alone.
export type NativeWatch = {
  share(url: string, token: string, demo: boolean): void;
  clear(): void;
};
export const Watch: NativeWatch | null = null;

export function shareWatch(url: string | null, token = "", demo = false) {
  if (!Watch) return;
  if (!url) Watch.clear();
  else Watch.share(url, token, demo);
}
