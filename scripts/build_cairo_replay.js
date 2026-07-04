'use strict';

const fs = require('fs');
const path = require('path');
const {
  buildCairoReplayTraceFromCheckpoint,
  replayTradeLayerCairoEngine,
  verifyCairoReplayTrace
} = require('../src');

function parseArgs(argv) {
  const out = {
    source: path.join(__dirname, '..', 'artifacts', 'tradelayer_cairo_state_kernel_latest.json'),
    out: path.join(__dirname, '..', 'artifacts', 'cairo_replay', 'replay_latest.json'),
    onInvalid: 'halt',
    onUnsupported: 'halt',
    preserveOrder: true,
    defaultSender: '',
    defaultPublisher: '',
    initialState: '',
    expectedFinalStateRoot: '',
    coverageAll: false
  };
  for (const arg of argv) {
    if (arg.startsWith('--source=')) out.source = arg.slice('--source='.length);
    else if (arg.startsWith('--out=')) out.out = arg.slice('--out='.length);
    else if (arg.startsWith('--on-invalid=')) out.onInvalid = arg.slice('--on-invalid='.length);
    else if (arg.startsWith('--on-unsupported=')) out.onUnsupported = arg.slice('--on-unsupported='.length);
    else if (arg === '--sort-chain-position') out.preserveOrder = false;
    else if (arg.startsWith('--default-sender=')) out.defaultSender = arg.slice('--default-sender='.length);
    else if (arg.startsWith('--default-publisher=')) out.defaultPublisher = arg.slice('--default-publisher='.length);
    else if (arg.startsWith('--initial-state=')) out.initialState = arg.slice('--initial-state='.length);
    else if (arg.startsWith('--expected-final-root=')) out.expectedFinalStateRoot = arg.slice('--expected-final-root='.length);
    else if (arg === '--coverage-all') {
      out.coverageAll = true;
      out.onInvalid = 'record-audit';
      out.onUnsupported = 'record-audit';
    }
  }
  return out;
}

function readInitialState(args) {
  if (!args.initialState) return null;
  const stateSource = JSON.parse(fs.readFileSync(path.resolve(args.initialState), 'utf8'));
  if (stateSource.kind === 'tlzk_tradelayer_cairo_batch_checkpoint') return stateSource.initialState;
  if (stateSource.kind === 'tlzk_cairo_replay_trace') return stateSource.initialState;
  return stateSource.initialState || stateSource;
}

function manifestClaimsToTxs(source) {
  return (source.manifestCore?.claims || []).map(claim => ({
    txType: claim.txType,
    txid: claim.txid,
    blockHash: claim.blockhash || claim.raitoPublicInputs?.block_hash,
    blockHeight: claim.blockHeight || claim.height || 0,
    txIndex: claim.txIndex || claim.sequence || 0,
    vout: claim.opReturn?.vout ?? claim.raitoPublicInputs?.op_return_vout ?? 0,
    payloadText: claim.opReturn?.payloadText,
    payloadHash: claim.payloadHash,
    network: 'bitcoin-testnet4'
  }));
}

function buildReplayFromSource(source, args) {
  const initialState = readInitialState(args);
  const replayOptions = {
    onInvalid: args.onInvalid,
    onUnsupported: args.onUnsupported,
    preserveOrder: args.preserveOrder,
    defaultSender: args.defaultSender || undefined,
    defaultPublisher: args.defaultPublisher || undefined,
    expectedFinalStateRoot: args.expectedFinalStateRoot || undefined,
    coverageAll: args.coverageAll
  };
  if (source.kind === 'tlzk_tradelayer_cairo_batch_checkpoint') {
    return buildCairoReplayTraceFromCheckpoint(source, replayOptions);
  }
  if (source.kind === 'tlzk_cairo_replay_trace') return source;
  if (source.initialState && Array.isArray(source.txs)) {
    return replayTradeLayerCairoEngine({
      ...replayOptions,
      initialState: source.initialState,
      txs: source.txs,
      expectedFinalStateRoot: source.expectedFinalStateRoot || source.expectedFinalRoot || args.expectedFinalStateRoot || ''
    });
  }
  if (source.kind === 'tlzk_raito_tradelayer_txindex_manifest') {
    if (!initialState) throw new Error('manifest replay requires --initial-state=<state-or-checkpoint-json>');
    return replayTradeLayerCairoEngine({
      ...replayOptions,
      initialState,
      txs: manifestClaimsToTxs(source)
    });
  }
  throw new Error(`unsupported replay source kind: ${source.kind || 'unknown'}`);
}

const args = parseArgs(process.argv.slice(2));
const source = JSON.parse(fs.readFileSync(path.resolve(args.source), 'utf8'));
const replay = buildReplayFromSource(source, args);
const verification = verifyCairoReplayTrace(replay);
if (!verification.ok) throw new Error(verification.reason || verification.status);

fs.mkdirSync(path.dirname(path.resolve(args.out)), { recursive: true });
fs.writeFileSync(path.resolve(args.out), `${JSON.stringify(replay, null, 2)}\n`);
console.log(
  JSON.stringify(
    {
      ok: replay.ok,
      status: replay.status,
      replayId: replay.replayId,
      finalStateRoot: replay.finalRoot.stateRoot,
      txCount: replay.replayCore.txCount,
      acceptedCount: replay.replayCore.acceptedCount,
      rejectedCount: replay.replayCore.rejectedCount,
      fullKernelCount: replay.replayCore.fullKernelCount,
      auditKernelCount: replay.replayCore.auditKernelCount,
      out: path.resolve(args.out)
    },
    null,
    2
  )
);
