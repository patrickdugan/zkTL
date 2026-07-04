'use strict';

const fs = require('fs');
const path = require('path');

const tl = require('../src');
const { hashCanonical } = require('../src/hash_utils');

const REPO_ROOT = path.resolve(__dirname, '..');

function repoPath(...parts) {
  return path.join(REPO_ROOT, ...parts);
}

function toRepoRelative(filePath) {
  return path.relative(REPO_ROOT, path.resolve(filePath)).replace(/\\/g, '/');
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function ensureParentDir(filePath) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
}

function encodeHexJson(value) {
  return Buffer.from(tl.canonicalStringify(value), 'utf8').toString('hex');
}

function buildDemo() {
  const checkpoint = readJson(repoPath('artifacts', 'tl_state_checkpoints', 'checkpoint_latest.json'));
  const stateArtifact = readJson(repoPath('artifacts', 'tradelayer_cairo_state_kernel_latest.json'));
  const preState = JSON.parse(JSON.stringify(stateArtifact.finalState));
  preState.activations = preState.activations || {};
  preState.activations.tx34_zk_batch_move = {
    active: true,
    activatedAt: 132908,
    source: 'zk-consensus-demo'
  };
  const preRoot = tl.buildTradeLayerCairoStateRoot(preState);
  const movement = {
    from: 'tb1qtlzkfunder0000000000000000000000000000',
    to: 'tb1qtlzkbuyer000000000000000000000000000000',
    propertyId: 1,
    amountUnits: '1000',
    memo: 'zk wasm verified token movement'
  };
  const l2BatchTx = {
    protocol: 'tlzk_l2_batch_token_move_v1',
    checkpointId: checkpoint.checkpointId,
    preStateRoot: preRoot.stateRoot,
    nonce: 'demo-0001',
    movements: [movement],
    signatures: [
      {
        scheme: 'ed25519-placeholder',
        signer: 'tlzk-l2-batch-demo',
        signatureHash: hashCanonical({
          checkpointId: checkpoint.checkpointId,
          movement
        })
      }
    ]
  };
  const signedL1TxHex = encodeHexJson({
    protocol: 'bitcoin-signed-tx-carrier-placeholder',
    checkpointId: checkpoint.checkpointId,
    carriesWitness: true,
    batchL2TxHash: tl.sha256Hex(encodeHexJson(l2BatchTx))
  });
  const batchL2TxHex = encodeHexJson(l2BatchTx);
  const daBlob = {
    kind: 'zk-batch-movement-da',
    carrier: 'segwit-witness',
    encoding: 'json',
    value: {
      checkpointId: checkpoint.checkpointId,
      signedL1TxHex,
      batchL2TxHex,
      movements: [movement],
      note: 'The signed L1 tx hex and signed L2 batch tx hex are witness/DA inputs bound by hash.'
    }
  };
  const envelope = tl.buildZkConsensusEnvelope({
    verifierId: 'tlzk_rust_wasm_v0',
    proofType: 'stwo-cairo-batch-binding-v1',
    proofHash: checkpoint.checkpointCore.proofBinding.proofSha256,
    programHash: checkpoint.checkpointCore.proofBinding.programSha256,
    publicInputs: {
      checkpointId: checkpoint.checkpointId,
      checkpointStateRoot: checkpoint.checkpointCore.snapshot.stateRoot,
      preStateRoot: preRoot.stateRoot,
      txindexId: checkpoint.checkpointCore.txindexBinding.txindexId,
      proofMode: checkpoint.checkpointCore.proofBinding.status
    },
    daBlob,
    signedL1TxHex,
    batchL2TxHex,
    movements: [movement]
  });
  const payloadText = tl.buildTradeLayerTx34ZkBatchMovePayload({
    envelopeId: envelope.envelopeId,
    movementRoot: envelope.envelopeCore.movementRoot,
    proofHash: envelope.envelopeCore.proofHash,
    verifierId: envelope.envelopeCore.verifierId,
    witnessBlobHash: envelope.envelopeCore.publicInputs.daBlobHash,
    signedL1TxHash: envelope.envelopeCore.publicInputs.signedL1TxHash,
    batchL2TxHash: envelope.envelopeCore.publicInputs.batchL2TxHash
  });
  const transition = tl.applyTradeLayerZkBatchMoveTransition(preState, {
    txType: tl.TX34_ZK_BATCH_MOVE_TYPE,
    payloadText,
    zkEnvelope: envelope,
    inclusionReceipt: tl.buildRaitoOpReturnInclusionReceipt({
      payloadText,
      blockHeight: 132908,
      txIndex: 0,
      vout: 0
    })
  });
  return {
    kind: 'tlzk_zk_consensus_demo',
    demoId: hashCanonical({
      envelopeId: envelope.envelopeId,
      transitionId: transition.transitionId,
      payloadText
    }),
    envelope,
    payloadText,
    signedHex: {
      signedL1TxHex,
      signedL1TxHash: envelope.envelopeCore.publicInputs.signedL1TxHash,
      batchL2TxHex,
      batchL2TxHash: envelope.envelopeCore.publicInputs.batchL2TxHash
    },
    consensusTransition: {
      transitionId: transition.transitionId,
      transitionCore: transition.transitionCore,
      oldBalances: transition.touchedDbWitnesses.filter(row => row.namespace === 'balances').map(row => ({
        key: row.key,
        oldValue: row.oldValue
      })),
      newBalances: transition.touchedDbWitnesses.filter(row => row.namespace === 'balances').map(row => ({
        key: row.key,
        newValue: row.newValue
      }))
    }
  };
}

function writeMarkdownDoc(filePath, demo) {
  const core = demo.envelope.envelopeCore;
  const lines = [
    '# ZK Consensus Envelope',
    '',
    'This is the consensus-facing shape for ZK-driven token movement. TradeLayer consensus does not need a full Rust port: it needs a deterministic envelope, a selected verifier result, and bounded JS state mutation after the verifier accepts the public inputs.',
    '',
    '## Current Demo',
    '',
    `- Demo ID: \`${demo.demoId}\``,
    `- Envelope ID: \`${demo.envelope.envelopeId}\``,
    `- Verifier: \`${core.verifierId}\``,
    `- Proof type: \`${core.proofType}\``,
    `- Proof hash: \`${core.proofHash}\``,
    `- Program hash: \`${core.programHash}\``,
    `- Movement root: \`${core.movementRoot}\``,
    `- Signed L1 tx hash: \`${core.publicInputs.signedL1TxHash}\``,
    `- Batch L2 tx hash: \`${core.publicInputs.batchL2TxHash}\``,
    `- Witness/DA blob hash: \`${core.publicInputs.daBlobHash}\``,
    `- Consensus transition: \`${demo.consensusTransition.transitionId}\``,
    '',
    '## Consensus Rule',
    '',
    '1. Decode tx34 and load the witness envelope.',
    '2. Verify `envelopeId`, `movementRoot`, `proofHash`, verifier ID, signed L1 tx hash, batch L2 tx hash, and DA blob hash.',
    '3. Run the selected verifier, starting with `tlzk_rust_wasm_v0`.',
    '4. Require the verifier result ID to bind the same envelope ID, proof hash, program hash, public-input hash, and DA blob hash.',
    '5. Apply the token movement batch in JS consensus only after the verifier result is accepted.',
    '',
    '## WASM Packaging',
    '',
    '- `wasm/tlzk_verifier` exposes `verify_zk_consensus_envelope_json`.',
    '- `browser/tlzk_consensus_zk_worker.js` is the worker wrapper for Electron/browser embedding.',
    '- JS consensus applies tx34 after the worker result is included and rechecked against the envelope.',
    '',
    '## Boundary',
    '',
    'The current proof type is still `stwo-cairo-batch-binding-v1`. Once the full Cairo transition proof replaces that proof, the same envelope can carry the stronger verifier result without changing the tx34 movement rule.'
  ];
  ensureParentDir(filePath);
  fs.writeFileSync(filePath, `${lines.join('\n')}\n`);
}

function main() {
  const outPath = repoPath('artifacts', 'zk_consensus', 'zk_batch_movement_latest.json');
  const docPath = repoPath('docs', 'ZK_CONSENSUS_ENVELOPE.md');
  const demo = buildDemo();
  ensureParentDir(outPath);
  fs.writeFileSync(outPath, `${JSON.stringify(demo, null, 2)}\n`);
  writeMarkdownDoc(docPath, demo);
  console.log(JSON.stringify({
    kind: 'tlzk_zk_consensus_demo_build',
    demoId: demo.demoId,
    envelopeId: demo.envelope.envelopeId,
    transitionId: demo.consensusTransition.transitionId,
    out: toRepoRelative(outPath),
    doc: toRepoRelative(docPath)
  }, null, 2));
}

if (require.main === module) {
  main();
}
