'use strict';

const assert = require('assert');
const {
  buildProtocolInventory,
  buildStateNamespaceMap,
  buildKernelPortMatrix
} = require('../src/tradelayer_analyzer');
const {
  buildNamespaceRoot,
  buildGlobalStateCheckpoint,
  buildTransitionReceiptFromTraceStep,
  buildAggregatedBatchCheckpoint,
  verifyAggregatedBatchCheckpoint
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

test('protocol inventory covers tx0 through tx35', () => {
  const inventory = buildProtocolInventory('C:\\projects\\tradelayer.js');
  assert.strictEqual(inventory.kind, 'tlzk_tradelayer_protocol_inventory');
  assert.strictEqual(inventory.inventoryCore.txTypes.length, 36);
  assert.deepStrictEqual(inventory.inventoryCore.txTypes.map(tx => tx.txType), [...Array(36).keys()]);
  const tx2 = inventory.inventoryCore.txTypes.find(tx => tx.txType === 2);
  assert.strictEqual(tx2.encoder, 'encodeSend');
  assert.strictEqual(tx2.decoder, 'decodeSend');
  assert(tx2.validators.includes('validateSend'));
  assert.strictEqual(tx2.logicHandler, 'sendToken');
});

test('state namespace map reflects TradeLayer NeDB categories', () => {
  const namespaceMap = buildStateNamespaceMap('C:\\projects\\tradelayer.js');
  const names = namespaceMap.mapCore.namespaces.map(ns => ns.name);
  assert(names.includes('tallyMap'));
  assert(names.includes('marginMaps'));
  assert(names.includes('oracleData'));
  assert(names.includes('coloredCoins'));
  assert(namespaceMap.mapCore.namespaceCount >= 30);
});

test('kernel port matrix marks existing prototype kernels', () => {
  const inventory = buildProtocolInventory('C:\\projects\\tradelayer.js');
  const matrix = buildKernelPortMatrix(inventory);
  assert.strictEqual(matrix.matrixCore.rows.length, 36);
  const tx2 = matrix.matrixCore.rows.find(row => row.txType === 2);
  const tx14 = matrix.matrixCore.rows.find(row => row.txType === 14);
  assert.strictEqual(tx2.implementationStage, 'prototype_js_kernel');
  assert.strictEqual(tx14.cairoStatus, 'pseudocode_boundary');
});

test('namespace and global checkpoints are deterministic', () => {
  const docsA = [
    { _id: 'b', value: 2 },
    { _id: 'a', value: 1 }
  ];
  const docsB = [
    { _id: 'a', value: 1 },
    { _id: 'b', value: 2 }
  ];
  assert.strictEqual(buildNamespaceRoot('demo', docsA).root, buildNamespaceRoot('demo', docsB).root);
  const rootA = buildGlobalStateCheckpoint({ namespaces: { demo: docsA }, height: 1 });
  const rootB = buildGlobalStateCheckpoint({ namespaces: { demo: docsB }, height: 1 });
  assert.strictEqual(rootA.checkpointId, rootB.checkpointId);
});

test('aggregated batch checkpoint verifies chained roots and rejects chain breaks', () => {
  const r1 = buildTransitionReceiptFromTraceStep({
    txid: 'a',
    txType: 2,
    oldStateRoot: 'root0',
    newStateRoot: 'root1',
    payloadHash: 'payload-a'
  });
  const r2 = buildTransitionReceiptFromTraceStep({
    txid: 'b',
    txType: 14,
    oldStateRoot: 'root1',
    newStateRoot: 'root2',
    payloadHash: 'payload-b'
  });
  const batch = buildAggregatedBatchCheckpoint({ receipts: [r1, r2], startHeight: 1, endHeight: 2 });
  assert.deepStrictEqual(verifyAggregatedBatchCheckpoint(batch), { ok: true });

  const broken = JSON.parse(JSON.stringify(batch));
  broken.transitionReceipts[1].receiptCore.oldStateRoot = 'wrong';
  broken.transitionReceipts[1].receiptId = require('../src/hash_utils').hashCanonical(broken.transitionReceipts[1].receiptCore);
  broken.batchCore.transitionRoot = require('../src/hash_utils').hashCanonical(broken.transitionReceipts.map(r => r.receiptId));
  broken.batchId = require('../src/hash_utils').hashCanonical(broken.batchCore);
  assert.strictEqual(verifyAggregatedBatchCheckpoint(broken).ok, false);
});
