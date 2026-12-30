param(
    [string]$RemoteHost = "snacksack-ms-7d32",
    [string]$RemoteUser = $env:SNACKSACK_USER,
    [string]$RemoteDir = "/home/snacksack/raito-testnet4-proof-runs",
    [string]$RaitoRepoUrl = "https://github.com/starkware-bitcoin/raito.git",
    [string]$RaitoRef = "48c237ac941d8061a857ecd111d7e81107912556",
    [string]$PatchPath = (Join-Path $PSScriptRoot "..\patches\raito-testnet4-pruned-wallet.patch"),
    [string]$RuintVersion = "1.17.0",
    [string]$BridgeUrl = $env:RAITO_TESTNET4_BRIDGE_URL,
    [int]$TotalBlocks = 1,
    [int]$StepSize = 1,
    [switch]$KeepRemote
)

$ErrorActionPreference = "Stop"

if (-not $RemoteUser -or $RemoteUser.Trim() -eq "") {
    $RemoteUser = "snacksack"
}
if ($RemoteUser -notmatch '^[A-Za-z0-9._-]+$') {
    throw "Invalid RemoteUser: $RemoteUser"
}
if ($RemoteHost -notmatch '^[A-Za-z0-9._:-]+$') {
    throw "Invalid RemoteHost: $RemoteHost"
}
if ($RemoteDir -notmatch '^/[A-Za-z0-9._/-]+$' -or $RemoteDir -match '(^|/)\.\.(/|$)') {
    throw "Invalid RemoteDir: $RemoteDir"
}
if ($RaitoRepoUrl -notmatch '^https?://[A-Za-z0-9._/:@+-]+$') {
    throw "Invalid RaitoRepoUrl: $RaitoRepoUrl"
}
if ($RaitoRef -notmatch '^[A-Za-z0-9._/-]+$' -or $RaitoRef -match '(^|/)\.\.(/|$)') {
    throw "Invalid RaitoRef: $RaitoRef"
}
if ($RuintVersion -notmatch '^[0-9A-Za-z.+-]+$') {
    throw "Invalid RuintVersion: $RuintVersion"
}
if ($TotalBlocks -lt 1 -or $StepSize -lt 1) {
    throw "TotalBlocks and StepSize must be >= 1"
}

if (-not $BridgeUrl -or $BridgeUrl.Trim() -eq "") {
    throw "Set RAITO_TESTNET4_BRIDGE_URL to a bridge URL reachable from snacksack, e.g. http://<your-tailscale-ip>:5000"
}
if ($BridgeUrl -notmatch '^https?://[^\s''"`$\\;|&<>]+$') {
    throw "Invalid BridgeUrl: $BridgeUrl"
}

$Target = "${RemoteUser}@${RemoteHost}"
$RunId = "raito-testnet4-" + (Get-Date -Format "yyyyMMdd-HHmmss")
$RemoteRunDir = "$RemoteDir/$RunId"
$RemoteRepo = "$RemoteRunDir/raito"
$RemoteProofs = "$RemoteRunDir/proofs"
$RemotePatch = "$RemoteRunDir/raito-testnet4-pruned-wallet.patch"
$LocalOut = Join-Path "artifacts\snacksack_raito_runs" $RunId
$SshOptions = @("-o", "BatchMode=yes", "-o", "PasswordAuthentication=no")

function Invoke-NativeChecked {
    param(
        [string]$Exe,
        [object[]]$NativeArgs
    )
    & $Exe @NativeArgs
    if ($LASTEXITCODE -ne 0) {
        throw "$Exe failed with exit code $LASTEXITCODE"
    }
}

Write-Host "[raito-snacksack] target=$Target"
Write-Host "[raito-snacksack] bridge=$BridgeUrl"
Write-Host "[raito-snacksack] remote=$RemoteRunDir"

Invoke-NativeChecked -Exe "ssh" -NativeArgs ($SshOptions + @($Target, "mkdir -p '$RemoteRunDir'"))
if (Test-Path -LiteralPath $PatchPath) {
    Invoke-NativeChecked -Exe "scp" -NativeArgs ($SshOptions + @((Resolve-Path -LiteralPath $PatchPath), "${Target}:${RemotePatch}"))
}

$EncodedBridgeUrl = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($BridgeUrl))
$RemoteScript = @"
set -euo pipefail
cd "$RemoteRunDir"
BRIDGE_URL=`$(printf '%s' "$EncodedBridgeUrl" | base64 -d)
started_at=`$(date -u +%Y-%m-%dT%H:%M:%SZ)
python3 - "$RunId" "`$BRIDGE_URL" "`$started_at" <<'PY' > run-start.json
import json, sys
print(json.dumps({
    "kind": "tlzk_snacksack_raito_run",
    "runId": sys.argv[1],
    "bridgeUrl": sys.argv[2],
    "startedAt": sys.argv[3],
}))
PY
free -h | tee memory-before.log
if [ ! -d "$RemoteRepo/.git" ]; then
  git clone -- "$RaitoRepoUrl" "$RemoteRepo"
fi
cd "$RemoteRepo"
git fetch --all --tags --prune
git checkout "$RaitoRef"
if [ -f "$RemotePatch" ]; then
  if git apply --reverse --check "$RemotePatch" >/dev/null 2>&1; then
    echo "Raito patch already applied"
  else
    git apply --check "$RemotePatch"
    git apply "$RemotePatch"
  fi
fi
cargo update -p ruint --precise "$RuintVersion"
cargo build -p raito-assumevalid 2>&1 | tee "$RemoteRunDir/build.log"
mkdir -p "$RemoteProofs"
/usr/bin/time -v cargo run -p raito-assumevalid -- --bridge-url "`$BRIDGE_URL" --log-level info prove --total-blocks $TotalBlocks --step-size $StepSize --output-dir "$RemoteProofs" --keep-temp-files > "$RemoteRunDir/prove.log" 2> "$RemoteRunDir/time.log"
cd "$RemoteRunDir"
free -h | tee memory-after.log
find proofs -maxdepth 3 -type f | sort > proof-files.txt
sha256sum run-start.json build.log prove.log time.log memory-before.log memory-after.log proof-files.txt > receipts.sha256
tar -czf receipts.tgz run-start.json build.log prove.log time.log memory-before.log memory-after.log proof-files.txt receipts.sha256 proofs
"@

$TempScript = Join-Path $env:TEMP "$RunId-run.sh"
$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText($TempScript, ($RemoteScript -replace "`r`n", "`n"), $Utf8NoBom)
Invoke-NativeChecked -Exe "scp" -NativeArgs ($SshOptions + @($TempScript, "${Target}:${RemoteRunDir}/run.sh"))
Invoke-NativeChecked -Exe "ssh" -NativeArgs ($SshOptions + @($Target, "bash '$RemoteRunDir/run.sh'"))

New-Item -ItemType Directory -Force -Path $LocalOut | Out-Null
Invoke-NativeChecked -Exe "scp" -NativeArgs ($SshOptions + @("${Target}:${RemoteRunDir}/receipts.tgz", $LocalOut))
Invoke-NativeChecked -Exe "scp" -NativeArgs ($SshOptions + @("${Target}:${RemoteRunDir}/prove.log", $LocalOut))
Invoke-NativeChecked -Exe "scp" -NativeArgs ($SshOptions + @("${Target}:${RemoteRunDir}/time.log", $LocalOut))
Invoke-NativeChecked -Exe "scp" -NativeArgs ($SshOptions + @("${Target}:${RemoteRunDir}/receipts.sha256", $LocalOut))

if (-not $KeepRemote) {
    Write-Host "[raito-snacksack] remote run retained at $RemoteRunDir for proof artifacts"
}

Write-Host "[raito-snacksack] receipts copied to $LocalOut"
