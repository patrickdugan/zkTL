'use strict';

const assert = require('assert');
const {
  buildAggregatedBatchCheckpoint,
  buildTlStateBootstrapCheckpoint,
  verifyTlStateBootstrapCheckpoint
} = require('../src/state_checkpoint');

function test(name, fn) {
  try {
    fn();
    console.log(`ok - ${name}`);
  } catch (e) {
    console.error(`not ok - ${name}`);
    throw e;
  }
}

function buildFixtureBatch() {
  return buildAggregatedBatchCheckpoint({
    startHeight: 100,
    endHeight: 101,
    receipts: [
      {
        txid: 'aa',
        txType: 1,
        block: 100,
        oldStateRoot: 'root0',
        newStateRoot: 'root1',
        payloadHash: 'payload-a',
        witnessRoot: 'witness-a',
        supportLevel: 'full-kernel',
        valid: true
      },
      {
        txid: 'bb',
        txType: 2,
        block: 101,
        oldStateRoot: 'root1',
        newStateRoot: 'root2',
        payloadHash: 'payload-b',
        witnessRoot: 'witness-b',
        supportLevel: 'full-kernel',
        valid: true
      }
    ]
  });
}

test('TL bootstrap checkpoint binds state, batch, txindex, and proof metadata', () => {
  const batch = buildFixtureBatch();
  const checkpoint = buildTlStateBootstrapCheckpoint({
    stateSource: {
      kind: 'tlzk_tradelayer_cairo_batch_checkpoint',
      checkpointId: 'state-checkpoint-fixture',
      finalRoot: {
        stateRoot: batch.batchCore.finalStateRoot,
        rootCore: {
          protocol: 'tlzk_tradelayer_state_root_v1',
          balancesRoot: 'balance-root',
          contractsRoot: 'contracts-root',
          protocolReplayRoot: 'replay-root'
        }
      }
    },
    stateArtifactHash: 'state-artifact-hash',
    stateArtifactPath: 'artifacts/state.json',
    replaySource: {
      kind: 'tlzk_cairo_replay_trace',
      replayId: 'replay-fixture',
      replaySteps: [
        { block: 100, supportLevel: 'full-kernel', valid: true },
        { block: 101, supportLevel: 'full-kernel', valid: true }
      ]
    },
    batch,
    manifest: {
      kind: 'tlzk_raito_tradelayer_txindex_manifest',
      manifestId: 'manifest-fixture',
      manifestCore: {
        txindexId: 'txindex-fixture',
        claimCount: 1,
        claims: [
          {
            sequence: 1,
            txType: 1,
            txid: 'aa',
            blockhash: 'blockhash-a',
            payloadHash: 'payload-a',
            status: 'bitcoin-core-proof-ready',
            opReturn: { vout: 0 }
          }
        ]
      }
    },
    proofBinding: {
      mode: 'stwo-cairo',
      status: 'batch-proof-matches',
      batchId: batch.batchId,
      transitionRoot: batch.batchCore.transitionRoot,
      finalStateRoot: batch.batchCore.finalStateRoot,
      receiptCount: batch.batchCore.receiptIds.length,
      validReceiptCount: batch.batchCore.receiptIds.length,
      verified: true
    }
  });

  assert.strictEqual(verifyTlStateBootstrapCheckpoint(checkpoint).ok, true);
  assert.strictEqual(checkpoint.checkpointCore.snapshot.stateRoot, 'root2');
  assert.strictEqual(checkpoint.checkpointCore.batchBinding.batchId, batch.batchId);
  assert.strictEqual(checkpoint.checkpointCore.txindexBinding.bitcoinProofReadyCount, 1);
  assert.strictEqual(checkpoint.checkpointCore.proofBinding.verified, true);
});

test('TL bootstrap checkpoint rejects tampered state roots', () => {
  const batch = buildFixtureBatch();
  const checkpoint = buildTlStateBootstrapCheckpoint({
    stateSource: {
      finalRoot: {
        stateRoot: batch.batchCore.finalStateRoot,
        rootCore: {
          protocol: 'tlzk_tradelayer_state_root_v1',
          balancesRoot: 'balance-root'
        }
      }
    },
    batch
  });
  checkpoint.checkpointCore.snapshot.stateRoot = 'tampered-root';
  checkpoint.checkpointId = require('../src/hash_utils').hashCanonical(checkpoint.checkpointCore);

  const result = verifyTlStateBootstrapCheckpoint(checkpoint);
  assert.strictEqual(result.ok, false);
  assert.strictEqual(result.reason, 'batch final state root does not match snapshot');
});

test('aggregated batch checkpoint rejects forged finalStateRoot even with recomputed batchId', () => {
  const { verifyAggregatedBatchCheckpoint } = require('../src/state_checkpoint');
  const { hashCanonical } = require('../src/hash_utils');
  const batch = buildFixtureBatch();
  assert.strictEqual(verifyAggregatedBatchCheckpoint(batch).ok, true);

  const forged = JSON.parse(JSON.stringify(batch));
  forged.batchCore.finalStateRoot = 'forged-final-root';
  forged.batchId = hashCanonical(forged.batchCore);
  const res = verifyAggregatedBatchCheckpoint(forged);
  assert.strictEqual(res.ok, false);
  assert.strictEqual(res.reason, 'batch final state root mismatch');
});
