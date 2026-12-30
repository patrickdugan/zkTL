'use strict';

const fs = require('fs');
const path = require('path');
const { hashCanonical } = require('./hash_utils');
const {
  DEFAULT_BITCOIN_BIN,
  DEFAULT_DATADIR,
  DEFAULT_WALLET
} = require('./testnet4_txindex_foundation');

const DEFAULT_RAITO_REPO = 'C:\\projects\\raito';
const DEFAULT_BITCOIN_RPC_URL = 'http://127.0.0.1:48332/wallet/utxoref-testnet';
const DEFAULT_RAITO_BRIDGE_RPC = 'https://api.raito.wtf';
const DEFAULT_TESTNET4_BRIDGE_RPC = 'http://127.0.0.1:5000';

function parseArgs(argv) {
  const out = {
    manifest: path.join('artifacts', 'raito_txindex_manifest_latest.json'),
    out: path.join('artifacts', 'raito_fetch_jobs_latest.json'),
    scriptOut: path.join('artifacts', 'raito_fetch_jobs', 'run_raito_spv_jobs.ps1'),
    raitoRepo: process.env.RAITO_REPO || DEFAULT_RAITO_REPO,
    bitcoinRpcUrl: process.env.BITCOIN_RPC || DEFAULT_BITCOIN_RPC_URL,
    raitoBridgeRpc: process.env.RAITO_BRIDGE_RPC || DEFAULT_RAITO_BRIDGE_RPC,
    datadir: process.env.BTCTEST_DATADIR || DEFAULT_DATADIR,
    wallet: process.env.BTCTEST_WALLET || DEFAULT_WALLET,
    includePending: false,
    dev: true
  };
  for (const arg of argv) {
    if (arg.startsWith('--manifest=')) out.manifest = arg.slice('--manifest='.length);
    else if (arg.startsWith('--out=')) out.out = arg.slice('--out='.length);
    else if (arg.startsWith('--script-out=')) out.scriptOut = arg.slice('--script-out='.length);
    else if (arg.startsWith('--raito-repo=')) out.raitoRepo = arg.slice('--raito-repo='.length);
    else if (arg.startsWith('--bitcoin-rpc-url=')) out.bitcoinRpcUrl = arg.slice('--bitcoin-rpc-url='.length);
    else if (arg.startsWith('--raito-bridge-rpc=')) out.raitoBridgeRpc = arg.slice('--raito-bridge-rpc='.length);
    else if (arg.startsWith('--datadir=')) out.datadir = arg.slice('--datadir='.length);
    else if (arg.startsWith('--wallet=')) out.wallet = arg.slice('--wallet='.length);
    else if (arg === '--include-pending') out.includePending = true;
    else if (arg === '--testnet4-local-bridge') {
      out.raitoBridgeRpc = DEFAULT_TESTNET4_BRIDGE_RPC;
      out.dev = true;
    }
    else if (arg === '--mainnet-bridge') out.dev = false;
  }
  return out;
}

function sanitizePsControlChars(value, fieldName) {
  const text = String(value ?? '');
  if (/[\r\n\0]/.test(text)) {
    throw new Error(`${fieldName} must not contain control characters or newlines`);
  }
  return text;
}

function psSingleQuote(value, fieldName = 'value') {
  const text = sanitizePsControlChars(value, fieldName);
  return `'${text.replace(/'/g, "''")}'`;
}

function psArgToken(value, fieldName = 'cargoArg') {
  const text = sanitizePsControlChars(value, fieldName);
  if (/^[A-Za-z0-9._:/\\-]+$/.test(text)) return text;
  return psSingleQuote(text, fieldName);
}

function proofPathForClaim(claim) {
  const sequence = Number(claim.sequence);
  if (!Number.isSafeInteger(sequence) || sequence < 0) {
    throw new Error(`invalid claim sequence: ${claim.sequence}`);
  }
  const txid = String(claim.txid || '').trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(txid)) {
    throw new Error(`invalid claim txid: ${claim.txid}`);
  }
  const label = String(claim.label || `tx${claim.txType}`).replace(/[^a-z0-9_-]/gi, '_').toLowerCase();
  return path.join('artifacts', 'raito_spv_proofs', `${String(sequence).padStart(2, '0')}_${label}_${txid}.bin.bz2`);
}

function buildRaitoFetchJobs(manifest, options = {}) {
  const claims = manifest.manifestCore.claims || [];
  const eligible = claims.filter(claim => claim.txid && (options.includePending || claim.blockhash));
  const jobs = eligible.map(claim => {
    const proofPath = proofPathForClaim(claim);
    const args = [
      'run',
      '-p',
      'raito-spv-client',
      '--',
      '--log-level',
      'info',
      'fetch',
      '--txid',
      claim.txid,
      '--proof-path',
      proofPath,
      '--raito-rpc-url',
      options.raitoBridgeRpc || DEFAULT_RAITO_BRIDGE_RPC,
      '--bitcoin-rpc-url',
      options.bitcoinRpcUrl || DEFAULT_BITCOIN_RPC_URL,
      '--verify'
    ];
    if (options.dev !== false) args.push('--dev');

    return {
      sequence: claim.sequence,
      label: claim.label,
      txType: claim.txType,
      txid: claim.txid,
      blockhash: claim.blockhash || null,
      confirmations: Number(claim.confirmations || 0),
      status: claim.blockhash ? 'ready-for-raito-spv-fetch' : 'waiting-for-confirmation',
      proofPath,
      cargoArgs: args,
      command: `cargo ${args.map(arg => (/\s/.test(arg) ? JSON.stringify(arg) : arg)).join(' ')}`
    };
  });

  const jobCore = {
    protocol: 'tlzk_raito_fetch_jobs_v1',
    manifestId: manifest.manifestId,
    raitoRepo: options.raitoRepo || DEFAULT_RAITO_REPO,
    bitcoinRpcUrl: options.bitcoinRpcUrl || DEFAULT_BITCOIN_RPC_URL,
    raitoBridgeRpc: options.raitoBridgeRpc || DEFAULT_RAITO_BRIDGE_RPC,
    devMode: options.dev !== false,
    includePending: Boolean(options.includePending),
    note:
      'Pending jobs are emitted for scheduling only. Raito SPV fetch requires confirmed transactions plus a bridge/MMR source compatible with the target network.',
    jobs
  };

  return {
    kind: 'tlzk_raito_fetch_jobs',
    jobSetId: hashCanonical(jobCore),
    jobCore
  };
}

function buildPowerShellRunner(jobSet, options = {}) {
  const datadir = options.datadir || DEFAULT_DATADIR;
  const wallet = options.wallet || DEFAULT_WALLET;
  const raitoRepo = jobSet.jobCore.raitoRepo;
  const lines = [
    '$ErrorActionPreference = "Stop"',
    `$RaitoRepo = ${psSingleQuote(raitoRepo, 'raitoRepo')}`,
    `$CookiePath = Join-Path ${psSingleQuote(path.join(datadir, 'testnet4'), 'datadir')} '.cookie'`,
    'if (!(Test-Path -LiteralPath $CookiePath)) { throw "Bitcoin Core cookie not found at $CookiePath" }',
    '$env:USERPWD = (Get-Content -Raw -LiteralPath $CookiePath).Trim()',
    `$env:BITCOIN_RPC = ${psSingleQuote(jobSet.jobCore.bitcoinRpcUrl, 'bitcoinRpcUrl')}`,
    `$env:RAITO_BRIDGE_RPC = ${psSingleQuote(jobSet.jobCore.raitoBridgeRpc, 'raitoBridgeRpc')}`,
    `$env:BTCTEST_WALLET = ${psSingleQuote(wallet, 'wallet')}`,
    'Push-Location -LiteralPath $RaitoRepo',
    'try {'
  ];
  for (const job of jobSet.jobCore.jobs) {
    const safeLabel = sanitizePsControlChars(job.label, 'job.label');
    const safeTxid = sanitizePsControlChars(job.txid, 'job.txid');
    const safeStatus = sanitizePsControlChars(job.status, 'job.status');
    lines.push(`  # ${job.sequence}: ${safeLabel} ${safeTxid}`);
    if (job.status !== 'ready-for-raito-spv-fetch') {
      lines.push(`  Write-Host ${psSingleQuote(`Skipping ${job.sequence} ${safeLabel}: ${safeStatus}`, 'skipMessage')}`);
      continue;
    }
    lines.push(`  cargo ${job.cargoArgs.map((arg, idx) => psArgToken(arg, `cargoArgs[${idx}]`)).join(' ')}`);
  }
  lines.push('} finally {');
  lines.push('  Pop-Location');
  lines.push('}');
  return `${lines.join('\n')}\n`;
}

function writeRaitoFetchJobs(options = {}) {
  const manifest = JSON.parse(fs.readFileSync(path.resolve(options.manifest), 'utf8'));
  const jobSet = buildRaitoFetchJobs(manifest, options);
  const outPath = path.resolve(options.out || path.join('artifacts', 'raito_fetch_jobs_latest.json'));
  const scriptPath = path.resolve(options.scriptOut || path.join('artifacts', 'raito_fetch_jobs', 'run_raito_spv_jobs.ps1'));
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.mkdirSync(path.dirname(scriptPath), { recursive: true });
  fs.writeFileSync(outPath, `${JSON.stringify(jobSet, null, 2)}\n`);
  fs.writeFileSync(scriptPath, buildPowerShellRunner(jobSet, options));
  return {
    outPath,
    scriptPath,
    jobSet
  };
}

module.exports = {
  DEFAULT_RAITO_REPO,
  DEFAULT_BITCOIN_RPC_URL,
  DEFAULT_RAITO_BRIDGE_RPC,
  DEFAULT_TESTNET4_BRIDGE_RPC,
  parseArgs,
  buildRaitoFetchJobs,
  buildPowerShellRunner,
  writeRaitoFetchJobs
};
