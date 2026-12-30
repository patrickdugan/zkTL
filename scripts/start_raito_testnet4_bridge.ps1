param(
  [string]$RaitoRepo = "C:\projects\raito",
  [string]$BitcoinDatadir = "D:\BitcoinTestnet",
  [string]$BitcoinRpcUrl = "http://127.0.0.1:48332/wallet/utxoref-testnet",
  [string]$RpcHost = "127.0.0.1:5000",
  [string]$DbPath = "C:\projects\TLZK\artifacts\raito_testnet4_mmr\mmr.db",
  [string]$MmrId = "btctest4-blocks",
  [string]$PatchPath = (Join-Path $PSScriptRoot "..\patches\raito-testnet4-pruned-wallet.patch"),
  [string]$RuintVersion = "1.17.0",
  [int]$MmrBlockLag = 1,
  [switch]$Build,
  [switch]$Foreground
)

$ErrorActionPreference = "Stop"

if (!(Test-Path -LiteralPath $RaitoRepo)) {
  throw "Raito repo not found at $RaitoRepo"
}

$cookiePath = Join-Path (Join-Path $BitcoinDatadir "testnet4") ".cookie"
if (!(Test-Path -LiteralPath $cookiePath)) {
  throw "Bitcoin Core testnet4 cookie not found at $cookiePath"
}

$dbDir = Split-Path -Parent $DbPath
$logDir = Join-Path (Split-Path -Parent $dbDir) "raito_testnet4_bridge"
New-Item -ItemType Directory -Force -Path $dbDir, $logDir | Out-Null

$env:USERPWD = (Get-Content -Raw -LiteralPath $cookiePath).Trim()
$env:BITCOIN_RPC = $BitcoinRpcUrl
$env:RAITO_BRIDGE_RPC = "http://$RpcHost"

function Apply-RaitoPatchIfNeeded {
  if (!(Test-Path -LiteralPath $PatchPath)) {
    return
  }
  Push-Location $RaitoRepo
  try {
    & git apply --reverse --check $PatchPath 2>$null
    if ($LASTEXITCODE -eq 0) {
      Write-Host "[raito-testnet4] patch already applied"
      return
    }
    & git apply --check $PatchPath
    if ($LASTEXITCODE -ne 0) {
      throw "Raito patch check failed: $PatchPath"
    }
    & git apply $PatchPath
    if ($LASTEXITCODE -ne 0) {
      throw "Raito patch apply failed: $PatchPath"
    }
    Write-Host "[raito-testnet4] patch applied: $PatchPath"
  } finally {
    Pop-Location
  }
}

Apply-RaitoPatchIfNeeded

if ($Build) {
  Push-Location $RaitoRepo
  try {
    cargo update -p ruint --precise $RuintVersion
    cargo build -p raito-bridge-node
  } finally {
    Pop-Location
  }
}

$cargoArgs = @(
  "run", "-p", "raito-bridge-node", "--",
  "--rpc-host", $RpcHost,
  "--bitcoin-rpc-url", $BitcoinRpcUrl,
  "--db-path", $DbPath,
  "--mmr-id", $MmrId,
  "--mmr-block-lag", "$MmrBlockLag",
  "--log-level", "info"
)

if ($Foreground) {
  Push-Location $RaitoRepo
  try {
    cargo update -p ruint --precise $RuintVersion
    & cargo @cargoArgs
  } finally {
    Pop-Location
  }
  exit $LASTEXITCODE
}

if ($RuintVersion -notmatch '^[0-9A-Za-z.+-]+$') {
  throw "Invalid RuintVersion: $RuintVersion"
}
if ($RpcHost -notmatch '^[A-Za-z0-9._:-]+$') {
  throw "Invalid RpcHost: $RpcHost"
}
if ($MmrId -notmatch '^[A-Za-z0-9._-]+$') {
  throw "Invalid MmrId: $MmrId"
}

$stdout = Join-Path $logDir "bridge.stdout.log"
$stderr = Join-Path $logDir "bridge.stderr.log"
Push-Location -LiteralPath $RaitoRepo
try {
  & cargo update -p ruint --precise $RuintVersion
  if ($LASTEXITCODE -ne 0) {
    throw "cargo update failed with exit code $LASTEXITCODE"
  }
} finally {
  Pop-Location
}
$process = Start-Process `
  -FilePath "cargo" `
  -ArgumentList $cargoArgs `
  -WorkingDirectory $RaitoRepo `
  -RedirectStandardOutput $stdout `
  -RedirectStandardError $stderr `
  -WindowStyle Hidden `
  -PassThru

Start-Sleep -Seconds 3

$probe = @{
  ready = $false
  error = $null
  head = $null
}
try {
  $probe.head = Invoke-RestMethod -Uri "http://$RpcHost/head" -TimeoutSec 5
  $probe.ready = $true
} catch {
  $probe.error = $_.Exception.Message
}

$status = [ordered]@{
  kind = "tlzk_raito_testnet4_bridge_process"
  raitoRepo = $RaitoRepo
  bitcoinRpcUrl = $BitcoinRpcUrl
  raitoBridgeRpc = "http://$RpcHost"
  dbPath = $DbPath
  mmrId = $MmrId
  mmrBlockLag = $MmrBlockLag
  pid = $process.Id
  startedAt = (Get-Date).ToUniversalTime().ToString("o")
  stdout = $stdout
  stderr = $stderr
  probe = $probe
}

$statusPath = Join-Path $logDir "bridge_process_latest.json"
$status | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $statusPath -Encoding utf8
$status | ConvertTo-Json -Depth 8
