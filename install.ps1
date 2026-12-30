# Noob installer (Windows)
#   a machine (joins your Noob):  irm https://raw.githubusercontent.com/LVtomatoJ/noob/main/install.ps1 | iex
#   a guest on a shared machine:  $env:NOOB_GUEST = "<noob-url> <code>"; irm https://raw.githubusercontent.com/LVtomatoJ/noob/main/install.ps1 | iex
#                                 (the line `noob guest invite <label>` prints; no login, no machine key)
$ErrorActionPreference = "Stop"
# Either spelling of the variables works, and a machine installed under an earlier name keeps its folder
if (-not $env:NOOB_HOME) { $env:NOOB_HOME = $env:NOOP_HOME }
if (-not $env:NOOB_GUEST) { $env:NOOB_GUEST = $env:NOOP_GUEST }
$HomeDir = if ($env:NOOB_HOME) { $env:NOOB_HOME } elseif (Test-Path "$HOME\.noop") { "$HOME\.noop" } elseif (Test-Path "$HOME\.agent-hub") { "$HOME\.agent-hub" } else { "$HOME\.noob" }
$App = "$HomeDir\app"
$Log = "$HomeDir\install.log"
New-Item -ItemType Directory -Force -Path $HomeDir | Out-Null
Set-Content -Path $Log -Value ""

function Step($name) { Write-Host ("  {0,-30}" -f $name) -NoNewline -ForegroundColor DarkGray }
function Ok($msg = "") { Write-Host "$([char]0x2713) $msg" -ForegroundColor Green }
# Windows PowerShell 5.1 turns each stderr line of a redirected native command into an error record, and under
# "Stop" the first one aborts the install, even when it is only curl, git or bun printing progress. Run logs
# everything and judges native commands by their exit code instead.
function Run {
  param([scriptblock]$b)
  $ErrorActionPreference = "Continue"
  $global:LASTEXITCODE = 0
  & $b *>> $Log
  if ($LASTEXITCODE) { throw "exit code $LASTEXITCODE (see $Log)" }
}

trap {
  Write-Host ([char]0x2717) -ForegroundColor Red
  Write-Host "`n  Something went wrong. Asking the AI medic to fix it (details: $Log)`n"
  if ((Get-Command bun -ErrorAction SilentlyContinue) -and (Test-Path "$App\src\cli.ts")) { bun "$App\src\cli.ts" fix "install.ps1 failed: $_ . Log: $Log" }
  elseif (Get-Command claude -ErrorAction SilentlyContinue) { claude -p "Noob install.ps1 failed on Windows: $_ . Read $Log, fix the cause, then rerun the installer." }
  break
}

Write-Host "`nNoob - an AI agent on your own machines`n"
Step "bun"
if (-not (Get-Command bun -ErrorAction SilentlyContinue)) {
  # bun's installer sets "Stop" itself, so it gets a PowerShell of its own where nothing redirects its curl.exe.
  Run { powershell -NoProfile -ExecutionPolicy Bypass -Command "irm bun.sh/install.ps1 | iex" }
  $env:Path += ";$HOME\.bun\bin"
  if (-not (Get-Command bun -ErrorAction SilentlyContinue)) { throw "bun did not install (see $Log)" }
} else { Run { bun upgrade } }  # an old bun cannot read a newer bun.lock
Ok (bun --version)
Step "Noob"
# Rerunning updates the checkout: local edits (a medic's hotfix) are stashed, not lost, and a global
# pull.rebase=true must not turn the fast-forward into a rebase that refuses a dirty tree.
if (Test-Path "$App\.git") {
  $dirty = & { $ErrorActionPreference = "Continue"; git -C $App status --porcelain --untracked-files=no 2>$null }
  if ($dirty) { Run { git -C $App stash push -q -m "install: local edits before update" } }
  # As in install.sh: on Nightly the checkout may have left main, and `noob update` moves it on
  try { Run { git -C $App pull -q --ff-only --no-rebase } } catch {}
} else { Run { git clone -q https://github.com/LVtomatoJ/noob.git $App } }
Push-Location $App; Run { bun install --frozen-lockfile }; Pop-Location
# the noob command: bin\noob.cmd, on the user's PATH from the next terminal on and in this one now
$Bin = "$App\bin"
$UserPath = [Environment]::GetEnvironmentVariable("Path", "User")
if (-not (($UserPath -split ";") -contains $Bin)) { [Environment]::SetEnvironmentVariable("Path", (@($UserPath, $Bin) | Where-Object { $_ }) -join ";", "User") }
if (-not (($env:Path -split ";") -contains $Bin)) { $env:Path += ";$Bin" }
Ok (git -C $App rev-parse --short HEAD)

if ($env:NOOB_GUEST) {
  # A guest gets its own revocable token and nothing else: no init, no owner login, no fleet data, no service.
  $Guest = $env:NOOB_GUEST -split "\s+" | Where-Object { $_ }
  Remove-Item Env:NOOB_GUEST, Env:NOOP_GUEST -ErrorAction SilentlyContinue
  if ($Guest.Count -ne 2) { throw "NOOB_GUEST must be `"<noob-url> <code>`", as printed by noob guest invite" }
  Step "AI tools"
  $have = @("claude", "codex", "agy") | Where-Object { Get-Command $_ -ErrorAction SilentlyContinue }
  if ($have) { Ok ($have -join ", ") } else { Write-Host "! install claude, codex or agy and log in; the guest runs tasks with this account's own login" -ForegroundColor Yellow }
  Step "guest"
  Run { bun "$App\src\cli.ts" guest join $Guest[0] $Guest[1] }
  Ok
  Step "background service"; Run { bun "$App\src\cli.ts" guest install }; Ok
  Write-Host "`n  The guest now runs in the background and at every login of this account (log: ~\.noob-guest\guest.log).`n  Stop it with: noob guest uninstall`n"
  return
}

Step "AI tools"
$have = @("claude", "codex", "agy") | Where-Object { Get-Command $_ -ErrorAction SilentlyContinue }
if ($have) { Ok ($have -join ", ") } else { Write-Host "! none found: install claude, codex or agy and log in" -ForegroundColor Yellow }
if (-not (Get-Command gh -ErrorAction SilentlyContinue)) { Write-Host "! gh is missing: install it and log in, to work with GitHub" -ForegroundColor Yellow }
Write-Host ""

$env:NOOB_HOME = $HomeDir
bun "$App\src\cli.ts" init @args   # joins your Noob; the first machine passes --primary
Step "background service"; Run { bun "$App\src\cli.ts" install }; Run { powercfg /change standby-timeout-ac 0 }; Ok
Write-Host ""
bun "$App\src\cli.ts" status --brief
Write-Host ""
