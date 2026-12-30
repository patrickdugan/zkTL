'use strict';

const assert = require('assert');
const { hashCanonical, sha256Hex } = require('../src/hash_utils');
const {
  buildAggregatedBatchCheckpoint,
  buildTlStateBootstrapCheckpoint
} = require('../src/state_checkpoint');
const {
  buildSignedCheckpointAnnouncement,
  buildCheckpointAnnouncementSet,
  createDevCheckpointSigner
} = require('../src/checkpoint_announcement');
const {
  buildBalanceStateProofs,
  verifyBalanceStateProofs,
  buildWebWalletSyncBundle,
  verifyWebWalletSyncBundle
} = require('../src/web_wallet_sync');

function test(name, fn) {
  try {
    fn();
    console.log(`ok - ${name}`);
  } catch (e) {
    console.error(`not ok - ${name}`);
    throw e;
  }
}

function buildFixture() {
  const balanceValue = {
    address: 'tb1qwallet000000000000000000000000000000',
    propertyId: 1,
    amountUnits: '1000'
  };
  const balanceLeaf = {
    namespace: 'balances',
    key: `${balanceValue.address}:1`,
    valueHash: hashCanonical(balanceValue),
    leafHash: hashCanonical({
      namespace: 'balances',
      key: `${balanceValue.address}:1`,
      value: balanceValue
    })
  };
  const balancesMap = {
    root: balanceLeaf.leafHash,
    leaves: [balanceLeaf]
  };
  const rootCore = {
    protocol: 'tlzk_tradelayer_state_root_v1',
    balancesRoot: balancesMap.root,
    protocolReplayRoot: 'protocol-replay-root'
  };
  const stateArtifact = {
    kind: 'tlzk_fixture_state_artifact',
    checkpointId: 'fixture-state',
    finalState: {
      balances: {
        [balanceValue.address]: {
          1: balanceValue.amountUnits
        }
      }
    },
    finalRoot: {
      stateRoot: hashCanonical(rootCore),
      rootCore,
      maps: {
        balances: balancesMap
      }
    }
  };
  const batch = buildAggregatedBatchCheckpoint({
    startHeight: 200,
    endHeight: 201,
    receipts: [
      {
        txid: 'aa',
        txType: 2,
        block: 200,
        oldStateRoot: 'old-root',
        newStateRoot: stateArtifact.finalRoot.stateRoot,
        payloadHash: 'payload-hash',
        witnessRoot: 'witness-root',
        supportLevel: 'full-kernel',
        valid: true
      }
    ]
  });
  const checkpoint = buildTlStateBootstrapCheckpoint({
    stateSource: stateArtifact,
    batch,
    proofBinding: {
      mode: 'stwo-cairo',
      status: 'batch-proof-matches',
      batchId: batch.batchId,
      transitionRoot: batch.batchCore.transitionRoot,
      finalStateRoot: batch.batchCore.finalStateRoot,
      receiptCount: 1,
      validReceiptCount: 1,
      verified: true
    }
  });
  const signer = createDevCheckpointSigner('web-wallet-sync-test');
  const announcement = buildSignedCheckpointAnnouncement({
    checkpoint,
    privateKey: signer.privateKey,
    runner: {
      id: 'runner-a',
      publicKeyPem: signer.publicKeyPem
    },
    issuedAt: '2026-05-08T00:00:00.000Z',
    expiresAt: '2099-01-01T00:00:00.000Z'
  });
  const announcementSet = buildCheckpointAnnouncementSet({
    announcements: [announcement],
    requiredSignatureCount: 1
  });
  const payloadText = 'tl2,1,1000,tb1qwallet000000000000000000000000000000';
  const scriptHex = `6a${Buffer.byteLength(payloadText, 'utf8').toString(16).padStart(2, '0')}${Buffer.from(payloadText, 'utf8').toString('hex')}`;
  const manifest = {
    kind: 'tlzk_raito_tradelayer_txindex_manifest',
    manifestId: 'manifest-fixture',
    manifestCore: {
      txindexId: 'txindex-fixture',
      claims: [
        {
          sequence: 1,
          label: 'send',
          txType: 2,
          txid: 'txid-fixture',
          blockhash: 'blockhash-fixture',
          confirmations: 6,
          payloadHash: sha256Hex(payloadText),
          opReturn: {
            vout: 0,
            scriptHex,
            payloadText
          },
          raitoPublicInputs: {
            op_return_script_hash: hashCanonical(scriptHex)
          },
          status: 'bitcoin-core-proof-ready'
        }
      ]
    }
  };
  return { stateArtifact, checkpoint, announcementSet, manifest, balanceValue };
}

test('balance Merkle branch verifies against checkpoint namespace root', () => {
  const { stateArtifact, checkpoint, balanceValue } = buildFixture();
  const proofs = buildBalanceStateProofs({
    stateArtifact,
    requests: [{ address: balanceValue.address, propertyId: 1 }]
  });
  assert.strictEqual(proofs.length, 1);
  assert.deepStrictEqual(verifyBalanceStateProofs({ proofs, checkpoint }), { ok: true });
});

test('web wallet sync bundle verifies checkpoint, Raito claims, and balance proofs', () => {
  const { stateArtifact, checkpoint, announcementSet, manifest, balanceValue } = buildFixture();
  const bundle = buildWebWalletSyncBundle({
    stateArtifact,
    checkpoint,
    announcementSet,
    manifest,
    balanceRequests: [{ address: balanceValue.address, propertyId: 1 }]
  });

  assert.strictEqual(verifyWebWalletSyncBundle(bundle).ok, true);
  assert.strictEqual(bundle.bundleCore.raitoClaimCount, 1);
  assert.strictEqual(bundle.bundleCore.raitoProofReady, true);
});

test('web wallet sync bundle rejects tampered Raito payloads', () => {
  const { stateArtifact, checkpoint, announcementSet, manifest, balanceValue } = buildFixture();
  const bundle = buildWebWalletSyncBundle({
    stateArtifact,
    checkpoint,
    announcementSet,
    manifest,
    balanceRequests: [{ address: balanceValue.address, propertyId: 1 }]
  });
  bundle.raitoClaims[0].opReturn.payloadText = 'tampered';
  bundle.bundleCore.claimRoot = hashCanonical(bundle.raitoClaims);
  bundle.bundleId = hashCanonical(bundle.bundleCore);

  const result = verifyWebWalletSyncBundle(bundle);
  assert.strictEqual(result.ok, false);
  assert.strictEqual(result.reason, 'Raito claims failed: claim 1 payload hash mismatch');
});

test('balance state proofs reject forged absence proofs without verified neighbor proofs', () => {
  const { stateArtifact, checkpoint, balanceValue } = buildFixture();
  const balancesRoot = checkpoint.checkpointCore.snapshot.namespaceRoots.find(r => r.namespace === 'balances').root;
  // Forged absence proof claiming an existing holder has no leaf.
  const forged = [{
    kind: 'tlzk_state_absence_proof',
    namespace: 'balances',
    key: `${balanceValue.address}:1`,
    root: balancesRoot,
    reason: 'leaf-not-present'
  }];
  assert.strictEqual(verifyBalanceStateProofs({ proofs: forged, checkpoint }).ok, false);

  // Genuine absence proof generated by buildBalanceStateProofs verifies via adjacent neighbor Merkle proof.
  const genuineAbsence = buildBalanceStateProofs({
    stateArtifact,
    requests: [{ address: 'tb1qabsent000000000000000000000000000000', propertyId: 1 }]
  });
  assert.strictEqual(genuineAbsence[0].kind, 'tlzk_state_absence_proof');
  assert.deepStrictEqual(verifyBalanceStateProofs({ proofs: genuineAbsence, checkpoint }), { ok: true });
});

test('web wallet sync bundle rejects omitted script hash or mismatched OP_RETURN scriptHex', () => {
  const { stateArtifact, checkpoint, announcementSet, manifest, balanceValue } = buildFixture();
  const bundle = buildWebWalletSyncBundle({
    stateArtifact,
    checkpoint,
    announcementSet,
    manifest,
    balanceRequests: [{ address: balanceValue.address, propertyId: 1 }]
  });

  // Omitting op_return_script_hash must fail closed.
  const noScriptHash = JSON.parse(JSON.stringify(bundle));
  noScriptHash.raitoClaims[0].raitoPublicInputs.op_return_script_hash = '';
  noScriptHash.bundleCore.claimRoot = hashCanonical(noScriptHash.raitoClaims);
  noScriptHash.bundleId = hashCanonical(noScriptHash.bundleCore);
  assert.strictEqual(verifyWebWalletSyncBundle(noScriptHash).ok, false);

  // Decoupling scriptHex from payloadText must be rejected even with matching op_return_script_hash.
  const decoupled = JSON.parse(JSON.stringify(bundle));
  const otherScript = `6a04${Buffer.from('evil', 'utf8').toString('hex')}`;
  decoupled.raitoClaims[0].opReturn.scriptHex = otherScript;
  decoupled.raitoClaims[0].raitoPublicInputs.op_return_script_hash = hashCanonical(otherScript);
  decoupled.bundleCore.claimRoot = hashCanonical(decoupled.raitoClaims);
  decoupled.bundleId = hashCanonical(decoupled.bundleCore);
  assert.strictEqual(verifyWebWalletSyncBundle(decoupled).ok, false);
});
