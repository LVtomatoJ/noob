# Commands for the host check

All run as a normal user and change nothing. A command that is missing or refuses: write "not checked" and go on.

## Linux

- Updates. Debian, Ubuntu: `apt list --upgradable 2>/dev/null | grep -i security` (from the last `apt update`, so note how old /var/lib/apt/lists is). Fedora: `dnf -q check-update --security` (exit 100 means updates exist). Arch: `checkupdates` (exit 2 means none). Never `pacman -Sy`: it leaves the system half upgraded.
- Reboot waiting. Debian, Ubuntu: /var/run/reboot-required exists. Arch: `test -d "/usr/lib/modules/$(uname -r)"` fails. Last boot: `uptime -s`.
- Firewall: `systemctl is-active ufw firewalld nftables`. An active ufw unit does not mean ufw filters: look for `ENABLED=yes` in /etc/ufw/ufw.conf. The rules themselves need root. Ports published by Docker bypass ufw, so judge those by their listen address.
- Listeners: `ss -Hltn` for all, `ss -Hltnp` for owners. Without root it names only your own processes. For the rest try `docker ps` and `systemctl list-units --type=service --state=running`.
- SSH password login. The config files alone mislead: password login is on when no line mentions it, the first match wins, and files in sshd_config.d may be unreadable. Ask the server what it offers:
  `ssh -o BatchMode=yes -o PreferredAuthentications=none -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null nobody@127.0.0.1 true`
  The answer lists the methods, such as `Permission denied (publickey,password)`. `keyboard-interactive` usually asks for the password too. This leaves one failed login from 127.0.0.1 in the log. Root login: `grep -Ri PermitRootLogin /etc/ssh/sshd_config /etc/ssh/sshd_config.d`. The default is keys only.
- Logins: `last -n 20 -i` (missing on some newer systems), `journalctl -u ssh -u sshd --since -8d --no-pager | grep Accepted`. The journal shows system units only to some groups. No lines at all, not even failures, means not checked.
- New startup items: `find ~/.config/systemd/user ~/.config/autostart /etc/systemd/system /etc/cron* -type f -mtime -8`, `crontab -l`, `systemctl --user list-timers`. Package upgrades write to /usr/lib/systemd instead.
- Disk encryption: `lsblk -o NAME,FSTYPE,MOUNTPOINTS` shows `crypto_LUKS` above the root volume.
- Automatic login: `grep -Ris autologin /etc/sddm.conf /etc/sddm.conf.d /etc/gdm* /etc/lightdm /etc/systemd/system/getty@*`.

## macOS

- Updates: `softwareupdate -l` (can take a minute).
- Firewall: `/usr/libexec/ApplicationFirewall/socketfilterfw --getglobalstate`.
- Listeners: `lsof -nP -iTCP -sTCP:LISTEN` for your own processes, `netstat -anv -p tcp | grep LISTEN` for all.
- SSH: `nc -z 127.0.0.1 22` tells whether Remote Login is on (`systemsetup` wants an administrator). Then use the `ssh` line above.
- Disk encryption: `fdesetup status`. Screen lock: `sysadminctl -screenLock status`. Automatic login: `defaults read /Library/Preferences/com.apple.loginwindow autoLoginUser`, where an error means off.
- Logins: `last -20`. `log show` over a week takes minutes, so give it a short `--last` and a `--predicate`.
- New startup items: `ls -lt ~/Library/LaunchAgents /Library/LaunchAgents /Library/LaunchDaemons`, `crontab -l`.

## Windows (PowerShell)

- Updates: `Get-HotFix | Sort-Object InstalledOn -Descending | Select-Object -First 5` shows when it was last patched.
- Firewall: `Get-NetFirewallProfile | Select-Object Name,Enabled`. Listeners: `Get-NetTCPConnection -State Listen`. SSH: `Get-Service sshd`.
- Disk encryption: `Get-BitLockerVolume` needs an administrator.
- Startup: `Get-ScheduledTask`, `Get-CimInstance Win32_StartupCommand`. File permissions: `icacls <file>`.

## Files others can read (Linux and macOS)

Check the home folder first: `ls -ld ~`. With `drwx------` no other account gets in, whatever the files say. Otherwise:

```sh
find ~/.noop ~/.claude ~/.codex ~/.config/gh ~/.aws ~/.ssh ~/work -maxdepth 4 -type f \
  \( -name '*cred*' -o -name 'hosts.yml' -o -name 'auth.json' -o -name '*.local.toml' -o -name 'noop.toml' \
     -o -name '.env*' -o -name '*.pem' -o -name '*.key' -o -name 'id_*' \) ! -name '*.pub' ! -name '*.example' \
  \( -perm -040 -o -perm -004 \) -exec ls -l {} + 2>/dev/null
```

Replace ~/work with the folders in `[resources] work_dirs`. Group-readable matters when the group has other members: on macOS the group `staff` is every local account.
