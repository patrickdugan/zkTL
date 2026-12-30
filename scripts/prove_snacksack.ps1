param(
    [string]$Batch = "artifacts\cairo_inputs\batch_checkpoint_latest.json",
    [string]$RemoteHost = "snacksack-ms-7d32",
    [string]$RemoteUser = $env:SNACKSACK_USER,
    [string]$RemoteDir = "/home/snacksack/tlzk-proof-runs",
    [string]$ProverCommand = $env:TLZK_REMOTE_PROVER,
    [string]$StwoProverScript = "scripts\tlzk_stwo_batch_prover.sh",
    [switch]$ReceiptOnly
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

$ResolvedBatch = Resolve-Path -LiteralPath $Batch
$ResolvedStwoProverScript = $null
if (-not $ReceiptOnly -and (-not $ProverCommand -or $ProverCommand.Trim() -eq "")) {
    $ResolvedStwoProverScript = Resolve-Path -LiteralPath $StwoProverScript
    $ProverCommand = "bash ./tlzk_stwo_batch_prover.sh"
}
$Target = "${RemoteUser}@${RemoteHost}"
$RunId = "tlzk-" + (Get-Date -Format "yyyyMMdd-HHmmss")
$RemoteRunDir = "$RemoteDir/$RunId"
$RemoteBatch = "$RemoteRunDir/batch.json"

Write-Host "[tlzk-snacksack] target=$Target"
Write-Host "[tlzk-snacksack] batch=$ResolvedBatch"
Write-Host "[tlzk-snacksack] remote=$RemoteRunDir"
if ($ReceiptOnly) {
    Write-Host "[tlzk-snacksack] mode=receipt-only"
} elseif ($ResolvedStwoProverScript) {
    Write-Host "[tlzk-snacksack] mode=stwo-cairo bundled-prover=$ResolvedStwoProverScript"
} else {
    Write-Host "[tlzk-snacksack] mode=custom-prover"
}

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

Invoke-NativeChecked -Exe "ssh" -NativeArgs ($SshOptions + @($Target, "mkdir -p '$RemoteRunDir'"))
Invoke-NativeChecked -Exe "scp" -NativeArgs ($SshOptions + @([string]$ResolvedBatch, "${Target}:${RemoteBatch}"))
if ($ResolvedStwoProverScript) {
    Invoke-NativeChecked -Exe "scp" -NativeArgs ($SshOptions + @([string]$ResolvedStwoProverScript, "${Target}:${RemoteRunDir}/tlzk_stwo_batch_prover.sh"))
}

$EncodedProverCommand = ""
if ($ProverCommand -and $ProverCommand.Trim() -ne "") {
    $EncodedProverCommand = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($ProverCommand))
}
$RemoteScript = @"
set -euo pipefail
cd "$RemoteRunDir"
started_at=`$(date -u +%Y-%m-%dT%H:%M:%SZ)
printf '{"kind":"tlzk_snacksack_proof_run","runId":"$RunId","host":"$RemoteHost","batch":"batch.json","startedAt":"%s"}\n' "`$started_at" > run-start.json
PROVER_COMMAND_B64="$EncodedProverCommand"
if [ -n "`$PROVER_COMMAND_B64" ]; then
  PROVER_COMMAND=`$(printf '%s' "`$PROVER_COMMAND_B64" | base64 -d)
  /usr/bin/time -v sh -lc "`$PROVER_COMMAND batch.json" > prover.log 2> time.log
else
  python3 - <<'PY' | tee prover.log
import json
with open("batch.json", "r", encoding="utf-8") as fh:
    batch = json.load(fh)
print(json.dumps({
    "ok": True,
    "mode": "receipt-only",
    "batchId": batch.get("batchId", ""),
    "receiptCount": len(batch.get("transitionReceipts", []))
}, indent=2))
PY
  /usr/bin/time -v python3 - <<'PY' > parse.log 2> time.log
import json
with open("batch.json", "r", encoding="utf-8") as fh:
    json.load(fh)
print("parsed batch")
PY
fi
{
  printf '%s\n' batch.json prover.log time.log run-start.json run.sh
  if [ -f tlzk_stwo_batch_prover.sh ]; then
    printf '%s\n' tlzk_stwo_batch_prover.sh
  fi
  if [ -d tlzk_stwo ]; then
    find tlzk_stwo -maxdepth 4 -type f | sort
  fi
} > receipts.files

xargs -r sha256sum < receipts.files > receipts.sha256
if [ -d tlzk_stwo ]; then
  find tlzk_stwo -maxdepth 4 -type f -print0 | sort -z | xargs -0 -r sha256sum > tlzk_stwo/receipts.sha256
fi
printf '%s\n' receipts.sha256 receipts.files >> receipts.files
tar -czf receipts.tgz -T receipts.files
"@

$TempScript = Join-Path $env:TEMP "$RunId-run.sh"
$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText($TempScript, ($RemoteScript -replace "`r`n", "`n"), $Utf8NoBom)
Invoke-NativeChecked -Exe "scp" -NativeArgs ($SshOptions + @($TempScript, "${Target}:${RemoteRunDir}/run.sh"))
Invoke-NativeChecked -Exe "ssh" -NativeArgs ($SshOptions + @($Target, "bash '$RemoteRunDir/run.sh'"))

$LocalOut = Join-Path "artifacts\snacksack_proof_runs" $RunId
New-Item -ItemType Directory -Force -Path $LocalOut | Out-Null
Invoke-NativeChecked -Exe "scp" -NativeArgs ($SshOptions + @("${Target}:${RemoteRunDir}/receipts.tgz", $LocalOut))
Invoke-NativeChecked -Exe "scp" -NativeArgs ($SshOptions + @("${Target}:${RemoteRunDir}/prover.log", $LocalOut))
Invoke-NativeChecked -Exe "scp" -NativeArgs ($SshOptions + @("${Target}:${RemoteRunDir}/time.log", $LocalOut))
Invoke-NativeChecked -Exe "scp" -NativeArgs ($SshOptions + @("${Target}:${RemoteRunDir}/receipts.sha256", $LocalOut))

Write-Host "[tlzk-snacksack] receipts copied to $LocalOut"
