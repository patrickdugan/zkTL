'use strict';

const assert = require('assert');
const {
  TX34_ZK_BATCH_MOVE_TYPE,
  buildDemoInitialState,
  buildTradeLayerCairoStateRoot,
  buildRaitoOpReturnInclusionReceipt,
  buildTradeLayerTx34ZkBatchMovePayload,
  applyTradeLayerZkBatchMoveTransition,
  buildZkConsensusEnvelope,
  verifyZkConsensusEnvelope,
  sha256Hex,
  canonicalStringify
} = require('../src');

function test(name, fn) {
  try {
    fn();
    console.log(`ok - ${name}`);
  } catch (e) {
    console.error(`not ok - ${name}`);
    throw e;
  }
}

function hexJson(value) {
  return Buffer.from(canonicalStringify(value), 'utf8').toString('hex');
}

function buildFixture() {
  const state = buildDemoInitialState();
  state.activations.tx34_zk_batch_move = { active: true, activatedAt: 1 };
  const preRoot = buildTradeLayerCairoStateRoot(state);
  const movements = [
    {
      from: 'tb1qtlzkfunder0000000000000000000000000000',
      to: 'tb1qtlzkbuyer000000000000000000000000000000',
      propertyId: 1,
      amountUnits: '12345',
      memo: 'fixture zk move'
    }
  ];
  const l2Batch = {
    protocol: 'tlzk_l2_batch_token_move_v1',
    preStateRoot: preRoot.stateRoot,
    movements
  };
  const batchL2TxHex = hexJson(l2Batch);
  const signedL1TxHex = hexJson({
    protocol: 'bitcoin-signed-tx-carrier-placeholder',
    batchL2TxHash: sha256Hex(batchL2TxHex)
  });
  const envelope = buildZkConsensusEnvelope({
    verifierId: 'tlzk_rust_wasm_v0',
    proofType: 'stwo-cairo-batch-binding-v1',
    proofHash: sha256Hex('fixture-proof'),
    programHash: sha256Hex('fixture-program'),
    publicInputs: {
      checkpointId: 'checkpoint-fixture',
      preStateRoot: preRoot.stateRoot,
      txindexId: 'txindex-fixture'
    },
    daBlob: {
      kind: 'zk-batch-movement-da',
      carrier: 'segwit-witness',
      value: {
        signedL1TxHex,
        batchL2TxHex
      }
    },
    signedL1TxHex,
    batchL2TxHex,
    movements
  });
  const payloadText = buildTradeLayerTx34ZkBatchMovePayload({
    envelopeId: envelope.envelopeId,
    movementRoot: envelope.envelopeCore.movementRoot,
    proofHash: envelope.envelopeCore.proofHash,
    verifierId: envelope.envelopeCore.verifierId,
    witnessBlobHash: envelope.envelopeCore.publicInputs.daBlobHash,
    signedL1TxHash: envelope.envelopeCore.publicInputs.signedL1TxHash,
    batchL2TxHash: envelope.envelopeCore.publicInputs.batchL2TxHash
  });
  return { state, movements, envelope, payloadText };
}

test('ZK consensus envelope verifies signed L1 tx and L2 batch tx bindings', () => {
  const { envelope } = buildFixture();
  assert.deepStrictEqual(verifyZkConsensusEnvelope(envelope), { ok: true });
  assert.strictEqual(envelope.envelopeCore.publicInputs.signedL1TxHash, envelope.envelopeCore.signedL1Tx.hash);
  assert.strictEqual(envelope.envelopeCore.publicInputs.batchL2TxHash, envelope.envelopeCore.batchL2Tx.hash);
});

test('tx34 applies token movement only after verifier result is accepted', () => {
  const { state, envelope, payloadText } = buildFixture();
  const transition = applyTradeLayerZkBatchMoveTransition(state, {
    txType: TX34_ZK_BATCH_MOVE_TYPE,
    payloadText,
    zkEnvelope: envelope,
    inclusionReceipt: buildRaitoOpReturnInclusionReceipt({ payloadText, blockHeight: 10 })
  });
  assert.strictEqual(
    transition.nextState.balances.tb1qtlzkfunder0000000000000000000000000000[1],
    '99987655'
  );
  assert.strictEqual(
    transition.nextState.balances.tb1qtlzkbuyer000000000000000000000000000000[1],
    '12345'
  );
  assert.strictEqual(transition.transitionCore.verifierResultId, envelope.verifierResult.resultId);
  assert.strictEqual(transition.transitionCore.signedL1TxHash, envelope.envelopeCore.publicInputs.signedL1TxHash);
  assert.strictEqual(transition.transitionCore.batchL2TxHash, envelope.envelopeCore.publicInputs.batchL2TxHash);
});

test('tx34 rejects tampered signed L1 tx hex', () => {
  const { state, envelope, payloadText } = buildFixture();
  const tampered = JSON.parse(JSON.stringify(envelope));
  tampered.envelopeCore.signedL1Tx.hex = `${tampered.envelopeCore.signedL1Tx.hex.slice(0, -2)}00`;
  assert.throws(
    () => applyTradeLayerZkBatchMoveTransition(state, {
      txType: TX34_ZK_BATCH_MOVE_TYPE,
      payloadText,
      zkEnvelope: tampered,
      inclusionReceipt: buildRaitoOpReturnInclusionReceipt({ payloadText, blockHeight: 10 })
    }),
    /invalid ZK consensus envelope/
  );
});

test('ZK consensus envelope rejects wrong verifierResult protocol and non-canonical movements', () => {
  const { hashCanonical } = require('../src/hash_utils');
  const { envelope } = buildFixture();

  const badProto = JSON.parse(JSON.stringify(envelope));
  badProto.verifierResult.resultCore.protocol = 'forged-protocol';
  badProto.verifierResult.resultId = hashCanonical(badProto.verifierResult.resultCore);
  assert.strictEqual(verifyZkConsensusEnvelope(badProto).ok, false);

  const nonCanonical = JSON.parse(JSON.stringify(envelope));
  nonCanonical.envelopeCore.movements[0].extra = 'injected';
  nonCanonical.envelopeId = hashCanonical(nonCanonical.envelopeCore);
  nonCanonical.verifierResult.resultCore.envelopeId = nonCanonical.envelopeId;
  nonCanonical.verifierResult.resultId = hashCanonical(nonCanonical.verifierResult.resultCore);
  assert.strictEqual(verifyZkConsensusEnvelope(nonCanonical).ok, false);
});
