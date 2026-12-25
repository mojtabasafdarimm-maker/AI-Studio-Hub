# AI Studio Hub keep-alive: run every minute by the scheduled task
# "AI Studio Hub - Keep alive" (through hub-keepalive.vbs, so no window flashes).
# If nothing is listening on the Hub port, start the Hub again and note it in hub-keepalive.log.
$ErrorActionPreference = 'SilentlyContinue'
$hubDir  = Split-Path -Parent $MyInvocation.MyCommand.Path
$port    = 4747
$dataDir = Join-Path $env:LOCALAPPDATA 'AIStudioHub'
$log     = Join-Path $dataDir 'hub-run.log'
$events  = Join-Path $dataDir 'hub-keepalive.log'

# Telegram relay: start it if it is set up and not running.
$tgDir = Join-Path $dataDir 'telegram'
if ((Test-Path (Join-Path $tgDir 'config.json')) -and -not (Get-NetTCPConnection -LocalPort 4749 -State Listen)) {
  $tgNode = (Get-Command node).Source
  if (-not $tgNode) { $tgNode = 'C:\Program Files\nodejs\node.exe' }
  Start-Process -FilePath $tgNode -ArgumentList 'telegram-bridge.mjs' -WorkingDirectory $hubDir -WindowStyle Hidden `
    -RedirectStandardOutput (Join-Path $tgDir 'bridge.log') -RedirectStandardError (Join-Path $tgDir 'bridge.err.log')
}

# Second relay: the khadang Telegram bot (lock port 4750).
$tgDir2 = Join-Path $dataDir 'telegram-khadang'
if ((Test-Path (Join-Path $tgDir2 'config.json')) -and -not (Get-NetTCPConnection -LocalPort 4750 -State Listen)) {
  $tgNode2 = (Get-Command node).Source
  if (-not $tgNode2) { $tgNode2 = 'C:\Program Files\nodejs\node.exe' }
  Start-Process -FilePath $tgNode2 -ArgumentList 'telegram-bridge.mjs','khadang' -WorkingDirectory $hubDir -WindowStyle Hidden `
    -RedirectStandardOutput (Join-Path $tgDir2 'bridge.log') -RedirectStandardError (Join-Path $tgDir2 'bridge.err.log')
}

if (Get-NetTCPConnection -LocalPort $port -State Listen) { exit 0 }

# A Hub that was started under a minute ago may still be booting: leave it alone.
$booting = Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
  Where-Object { $_.CommandLine -match 'server\.js' -and $_.CreationDate -gt (Get-Date).AddSeconds(-60) }
if ($booting) { exit 0 }

New-Item -ItemType Directory -Force $dataDir | Out-Null
# Keep the previous run's output: it holds the reason the Hub stopped.
foreach ($f in @($log, "$log.err")) {
  if (Test-Path $f) { Move-Item $f ($f -replace '\.log', '.prev.log') -Force }
}

$node = (Get-Command node).Source
if (-not $node) { $node = 'C:\Program Files\nodejs\node.exe' }
Start-Process -FilePath $node -ArgumentList 'server.js' -WorkingDirectory $hubDir -WindowStyle Hidden `
  -RedirectStandardOutput $log -RedirectStandardError "$log.err"

Add-Content $events ("{0}  Hub was down; restarted it. Previous output: hub-run.prev.log" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'))
# Keep the event log short.
$lines = Get-Content $events
if ($lines.Count -gt 500) { $lines | Select-Object -Last 300 | Set-Content $events -Encoding utf8 }
