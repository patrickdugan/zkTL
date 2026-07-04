'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  buildFoundationPlan,
  validateFoundationPlan,
  writeFoundationTxIndex,
  buildRaitoTxIndexManifest,
  buildRaitoFetchJobs,
  buildPowerShellRunner,
  testnet4TxIndex
} = require('../src');
const { parseArgs: parseRaitoJobArgs } = require('../src/raito_fetch_jobs');

function test(name, fn) {
  try {
    fn();
    console.log(`ok - ${name}`);
  } catch (e) {
    console.error(`not ok - ${name}`);
    throw e;
  }
}

test('testnet4 foundation plan covers the requested transaction families', () => {
  const steps = buildFoundationPlan({ repo: 'C:\\projects\\tradelayer.js' });
  validateFoundationPlan(steps);

  const txTypes = new Set(steps.map(step => step.txType));
  for (const txType of [1, 2, 3, 4, 5, 7, 8, 9, 11, 13, 14, 16, 18, 19, 20, 21, 22, 23, 24, 30, 33]) {
    assert(txTypes.has(txType), `missing tx${txType}`);
  }
  assert(steps.length >= 20);
  assert(steps.every(step => step.payload.startsWith(`tl${step.txType.toString(36)}`)));
  assert(steps.every(step => step.payloadBytes <= 80));
});

test('dry-run txindex artifact preserves reference-output requirements', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tlzk-txindex-'));
  const artifact = path.join(dir, 'txindex.json');
  const { txindex } = writeFoundationTxIndex({
    repo: 'C:\\projects\\tradelayer.js',
    dryRun: true,
    maxSteps: 12,
    artifact
  });

  assert.strictEqual(txindex.kind, 'tlzk_tradelayer_testnet4_txindex');
  assert.strictEqual(txindex.indexCore.entries.length, 12);
  assert(fs.existsSync(artifact));
  const utxoTrade = txindex.indexCore.entries.find(entry => entry.label === 'trade-token-for-utxo');
  assert(utxoTrade.referenceOutputCount >= 1);
});

test('Raito txindex manifest can bind dry-run claims before live txids exist', () => {
  const steps = buildFoundationPlan({ repo: 'C:\\projects\\tradelayer.js' }).slice(0, 3).map(step => ({
    ...step,
    txid: null,
    confirmations: 0,
    blockhash: null,
    raitoStatus: 'dry-run'
  }));
  const txindex = {
    kind: 'tlzk_tradelayer_testnet4_txindex',
    txindexId: 'dry-run-id',
    indexCore: {
      entries: steps.map(step => ({
        sequence: step.sequence,
        label: step.label,
        txType: step.txType,
        txid: null,
        blockhash: null,
        confirmations: 0,
        payloadHash: step.payloadHash,
        raitoStatus: 'dry-run'
      }))
    },
    steps
  };
  const manifest = buildRaitoTxIndexManifest(txindex);
  assert.strictEqual(manifest.kind, 'tlzk_raito_tradelayer_txindex_manifest');
  assert.strictEqual(manifest.manifestCore.claimCount, 3);
  assert(manifest.manifestCore.claims.every(claim => claim.status === 'dry-run-no-txid'));
});

test('Raito fetch jobs wait for confirmations unless pending jobs are requested', () => {
  const manifest = {
    kind: 'tlzk_raito_tradelayer_txindex_manifest',
    manifestId: 'manifest-id',
    manifestCore: {
      claims: [
        {
          sequence: 1,
          label: 'pending-op-return',
          txType: 2,
          txid: '00'.repeat(32),
          blockhash: null,
          confirmations: 0
        },
        {
          sequence: 2,
          label: 'confirmed-op-return',
          txType: 14,
          txid: '11'.repeat(32),
          blockhash: '22'.repeat(32),
          confirmations: 1
        }
      ]
    }
  };
  const confirmedOnly = buildRaitoFetchJobs(manifest);
  assert.strictEqual(confirmedOnly.jobCore.jobs.length, 1);
  assert.strictEqual(confirmedOnly.jobCore.jobs[0].status, 'ready-for-raito-spv-fetch');

  const withPending = buildRaitoFetchJobs(manifest, { includePending: true });
  assert.strictEqual(withPending.jobCore.jobs.length, 2);
  assert.strictEqual(withPending.jobCore.jobs[0].status, 'waiting-for-confirmation');
  const runner = buildPowerShellRunner(withPending);
  assert(runner.includes('cargo run -p raito-spv-client'));
  assert(runner.includes('Skipping 1 pending-op-return'));
});

test('Raito job args can target the local testnet4 bridge and wallet RPC endpoint', () => {
  const args = parseRaitoJobArgs(['--include-pending', '--testnet4-local-bridge']);
  assert.strictEqual(args.raitoBridgeRpc, 'http://127.0.0.1:5000');
  assert.strictEqual(args.bitcoinRpcUrl, 'http://127.0.0.1:48332/wallet/utxoref-testnet');
  assert.strictEqual(args.dev, true);
  assert.strictEqual(testnet4TxIndex.DEFAULT_WALLET, 'utxoref-testnet');
});
