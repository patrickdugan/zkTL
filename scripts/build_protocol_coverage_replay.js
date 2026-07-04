'use strict';

const fs = require('fs');
const path = require('path');
const {
  TRADELAYER_MARKER,
  MAX_TRADELAYER_TX_TYPE,
  buildDemoInitialState,
  buildRaitoOpReturnInclusionReceipt,
  replayTradeLayerCairoEngine,
  verifyCairoReplayTrace
} = require('../src');

function parseArgs(argv) {
  const out = {
    out: path.join(__dirname, '..', 'artifacts', 'cairo_replay', 'all_tx_type_coverage_latest.json')
  };
  for (const arg of argv) {
    if (arg.startsWith('--out=')) out.out = arg.slice('--out='.length);
  }
  return out;
}

function buildCoverageTxs() {
  const txs = [];
  for (let txType = 0; txType <= MAX_TRADELAYER_TX_TYPE; txType += 1) {
    const payloadText = `${TRADELAYER_MARKER}${txType.toString(36)}coverage-${txType}`;
    txs.push({
      txType,
      payloadText,
      label: `tx${txType} coverage replay`,
      family: 'protocol_coverage',
      inclusionReceipt: buildRaitoOpReturnInclusionReceipt({
        network: 'bitcoin-testnet4',
        payloadText,
        blockHeight: 240000 + txType,
        txIndex: txType,
        vout: 0
      })
    });
  }
  return txs;
}

const args = parseArgs(process.argv.slice(2));
const replay = replayTradeLayerCairoEngine({
  initialState: buildDemoInitialState(),
  txs: buildCoverageTxs(),
  onInvalid: 'record-audit',
  onUnsupported: 'record-audit'
});
const verification = verifyCairoReplayTrace(replay);
if (!verification.ok) throw new Error(verification.reason || verification.status);

fs.mkdirSync(path.dirname(path.resolve(args.out)), { recursive: true });
fs.writeFileSync(path.resolve(args.out), `${JSON.stringify(replay, null, 2)}\n`);
console.log(
  JSON.stringify(
    {
      ok: replay.ok,
      replayId: replay.replayId,
      txCount: replay.replayCore.txCount,
      fullKernelCount: replay.replayCore.fullKernelCount,
      auditKernelCount: replay.replayCore.auditKernelCount,
      finalStateRoot: replay.finalRoot.stateRoot,
      out: path.resolve(args.out)
    },
    null,
    2
  )
);
