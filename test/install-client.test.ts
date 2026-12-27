import { afterEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

// The archives are made with zip and, off macOS, unpacked with unzip: a machine without them skips.
const mac = test.skipIf(process.platform === "win32" || !Bun.which("zip") || (process.platform !== "darwin" && !Bun.which("unzip")));
const installer = join(import.meta.dir, "../install-client.sh");
const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { force: true, recursive: true }); });

function bundle(path: string, version: string, id = "dev.noop.app", exe = "Noob") {
  const dir = join(path, "Contents");
  mkdirSync(join(dir, "MacOS"), { recursive: true });
  writeFileSync(join(dir, "Info.plist"), `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>${id}</string>
<key>CFBundleExecutable</key><string>${exe}</string>
</dict></plist>`);
  if (exe) writeFileSync(join(dir, "MacOS", exe), version, { mode: 0o755 });
}

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "noob-client-"));
  roots.push(root);
  const apps = join(root, "Installed apps"), bin = join(root, "bin"), home = join(root, "home");
  const target = join(apps, "Noob.app"), old = join(apps, "Noop.app");
  for (const dir of [apps, home, bin]) mkdirSync(dir);
  const stub = (name: string, script: string) => writeFileSync(join(bin, name), "#!/bin/sh\n" + script + "\n", { mode: 0o755 });
  stub("uname", 'if [ "$1" = -s ]; then echo Darwin; else echo x86_64; fi');
  stub("sysctl", 'echo "$ARM"'); // 1 under Rosetta, 0 on Intel
  stub("sw_vers", "echo 14.5");
  if (process.platform !== "darwin") {
    stub("ditto", 'unzip -q "$3" -d "$4"');
    stub("plutil", 'sed -n "s|<key>$2</key><string>\\(.*\\)</string>|\\1|p" "$6"');
  }
  const pack = (name: string, arch: string, id?: string, exe = name) => {
    const asset = `noop-macos-${arch}.zip`, file = join(root, asset);
    rmSync(file, { force: true });
    rmSync(join(root, name + ".app"), { force: true, recursive: true });
    bundle(join(root, name + ".app"), "updated", id, exe);
    expect(Bun.spawnSync(["zip", "-qr", file, name + ".app"], { cwd: root }).exitCode).toBe(0);
    writeFileSync(join(root, "sha256sums"), createHash("sha256").update(readFileSync(file)).digest("hex") + "  " + asset + "\n");
  };
  const install = (arm = "1") => Bun.spawnSync(["bash", installer], { cwd: root, env: {
    PATH: bin + ":/usr/bin:/bin:/usr/sbin", HOME: home, TMPDIR: root, ARM: arm,
    NOOP_CLIENT_BASE_URL: pathToFileURL(root).href, NOOB_CLIENT_APPS_DIR: apps,
  } });
  return { apps, old, target, home, root, pack, install, stub };
}
const version = (p: string, exe = "Noob") => readFileSync(join(p, "Contents/MacOS", exe), "utf8");

mac("Rosetta and Intel use their own archives, both installed as Noob.app without changing the contents", () => {
  const { apps, target, old, home, pack, install } = fixture();
  const personal = join(home, "Applications/Noop.app"), data = join(home, "Library/Application Support/dev.noop.app");
  bundle(personal, "personal");
  mkdirSync(data, { recursive: true });
  writeFileSync(join(data, "preferences"), "kept");
  pack("Noop", "arm64");
  expect(install().exitCode).toBe(0);
  expect(version(target, "Noop")).toBe("updated");
  bundle(old, "legacy");
  pack("Noob", "x86_64");
  expect(install("0").exitCode).toBe(0);
  expect(readdirSync(apps)).toEqual(["Noob.app"]);
  expect(version(target)).toBe("updated");
  expect(existsSync(join(target, "Contents/MacOS/Noop"))).toBe(false);
  expect(version(personal)).toBe("personal");
  expect(readFileSync(join(data, "preferences"), "utf8")).toBe("kept");
});

mac("an unrelated old app stays, and a file, different app or symlink at the destination stops the install", () => {
  const { old, target, root, pack, install } = fixture();
  bundle(old, "different", "other.app");
  pack("Noob", "arm64");
  expect(install().exitCode).toBe(0);
  expect(version(old)).toBe("different");
  bundle(target, "other", "other.app");
  expect(install().exitCode).not.toBe(0);
  expect(version(target)).toBe("other");
  rmSync(target, { recursive: true });
  writeFileSync(target, "not an app");
  expect(install().exitCode).not.toBe(0);
  expect(readFileSync(target, "utf8")).toBe("not an app");
  rmSync(target);
  symlinkSync(join(root, "Noob.app"), target);
  expect(install().exitCode).not.toBe(0);
  expect(readlinkSync(target)).toBe(join(root, "Noob.app"));
});

mac("invalid packages and a failed final rename keep the working installation", () => {
  const { apps, old, target, root, pack, install, stub } = fixture();
  stub("uname", 'if [ "$1" = -s ]; then echo Darwin; else echo arm64; fi');
  stub("sysctl", "exit 1");
  bundle(old, "original");
  pack("Noob", "arm64");
  writeFileSync(join(root, "sha256sums"), "bad  noop-macos-arm64.zip\n");
  expect(install().exitCode).not.toBe(0);
  pack("Noob", "arm64", "other.app");
  expect(install().exitCode).not.toBe(0);
  pack("Noob", "arm64", "dev.noop.app", "");
  expect(install().exitCode).not.toBe(0);
  expect(version(old)).toBe("original");
  pack("Noob", "arm64");
  expect(install().exitCode).toBe(0);
  expect(readdirSync(apps)).toEqual(["Noob.app"]);
  bundle(target, "current");
  bundle(old, "legacy");
  stub("mv", 'case "$1" in */unpacked/*) exit 4;; esac\nexec /bin/mv "$@"');
  expect(install().exitCode).toBe(4);
  expect(readdirSync(apps).sort()).toEqual(["Noob.app", "Noop.app"]);
  expect(version(old)).toBe("legacy");
  expect(version(target)).toBe("current");
});
