'use strict';

const fs = require('fs');
const path = require('path');
const {
  buildAggregatedBatchCheckpoint,
  buildTransitionReceiptFromTraceStep,
  verifyAggregatedBatchCheckpoint
} = require('../src/state_checkpoint');
const { hashCanonical } = require('../src/hash_utils');
const {
  buildCairoReplayTraceFromCheckpoint,
  replayTradeLayerCairoEngine,
  verifyCairoReplayTrace
} = require('../src');

function parseArgs(argv) {
  const out = {
    checkpoint: path.join(__dirname, '..', 'artifacts', 'tradelayer_cairo_state_kernel_latest.json'),
    out: path.join(__dirname, '..', 'artifacts', 'cairo_inputs', 'batch_checkpoint_latest.json')
  };
  for (const arg of argv) {
    if (arg.startsWith('--checkpoint=')) out.checkpoint = arg.slice('--checkpoint='.length);
    else if (arg.startsWith('--out=')) out.out = arg.slice('--out='.length);
  }
  return out;
}

function transitionToTraceStep(transition) {
  return {
    txid: transition.transitionCore.txid,
    txType: transition.transitionCore.txType,
    block: transition.inclusionReceipt.receiptCore.blockHeight,
    oldStateRoot: transition.transitionCore.oldStateRoot,
    newStateRoot: transition.transitionCore.newStateRoot,
    payloadHash: transition.transitionCore.payloadHash,
    witnessRoot: transition.transitionCore.witnessRoot,
    supportLevel: transition.transitionCore.supportLevel || '',
    economicMutation: Boolean(transition.transitionCore.economicMutation),
    valid: true,
    reads: transition.touchedDbWitnesses.map(row => ({
      namespace: row.namespace,
      key: row.key,
      valueHash: hashCanonical(row.oldValue)
    })),
    writes: transition.touchedDbWitnesses.map(row => ({
      namespace: row.namespace,
      key: row.key,
      valueHash: hashCanonical(row.newValue)
    }))
  };
}

function replayStepToTraceStep(step) {
  if (step.transition) return transitionToTraceStep(step.transition);
  return {
    txid: step.stepCore.txid,
    txType: step.stepCore.txType,
    block: step.txEnvelope?.inclusionReceipt?.receiptCore?.blockHeight || 0,
    oldStateRoot: step.stepCore.oldStateRoot,
    newStateRoot: step.stepCore.newStateRoot,
    payloadHash: step.stepCore.payloadHash,
    witnessRoot: step.stepCore.witnessRoot,
    supportLevel: step.stepCore.supportLevel || '',
    economicMutation: Boolean(step.stepCore.economicMutation),
    valid: false,
    reason: step.stepCore.reason,
    reads: [],
    writes: []
  };
}

function replayFromSource(source) {
  if (source.kind === 'tlzk_cairo_replay_trace') return source;
  if (source.kind === 'tlzk_tradelayer_cairo_batch_checkpoint') return buildCairoReplayTraceFromCheckpoint(source);
  if (source.initialState && Array.isArray(source.txs)) {
    return replayTradeLayerCairoEngine({
      initialState: source.initialState,
      txs: source.txs,
      expectedFinalStateRoot: source.expectedFinalStateRoot || source.expectedFinalRoot || ''
    });
  }
  throw new Error(`unsupported Cairo input source kind: ${source.kind || 'unknown'}`);
}

const args = parseArgs(process.argv.slice(2));
const source = JSON.parse(fs.readFileSync(path.resolve(args.checkpoint), 'utf8'));
const replay = replayFromSource(source);
const replayVerification = verifyCairoReplayTrace(replay);
if (!replayVerification.ok) throw new Error(replayVerification.reason || replayVerification.status);
const receipts = replay.replaySteps.map(step => buildTransitionReceiptFromTraceStep(replayStepToTraceStep(step)));
const batch = buildAggregatedBatchCheckpoint({
  receipts,
  startHeight: replay.replaySteps[0]?.txEnvelope?.inclusionReceipt?.receiptCore?.blockHeight || 0,
  endHeight: replay.replaySteps[replay.replaySteps.length - 1]?.txEnvelope?.inclusionReceipt?.receiptCore?.blockHeight || 0
});
const verification = verifyAggregatedBatchCheckpoint(batch);
if (!verification.ok) throw new Error(verification.reason);

fs.mkdirSync(path.dirname(path.resolve(args.out)), { recursive: true });
fs.writeFileSync(path.resolve(args.out), `${JSON.stringify(batch, null, 2)}\n`);
console.log(JSON.stringify({
  ok: true,
  batchId: batch.batchId,
  out: path.resolve(args.out)
}, null, 2));
