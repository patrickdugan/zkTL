'use strict';

const assert = require('assert');
const {
  buildAggregatedBatchCheckpoint,
  buildTlStateBootstrapCheckpoint
} = require('../src/state_checkpoint');
const {
  buildSignedCheckpointAnnouncement,
  buildCheckpointAnnouncementSet,
  createDevCheckpointSigner,
  verifyCheckpointAnnouncement,
  verifyCheckpointAnnouncementSet
} = require('../src/checkpoint_announcement');

function test(name, fn) {
  try {
    fn();
    console.log(`ok - ${name}`);
  } catch (e) {
    console.error(`not ok - ${name}`);
    throw e;
  }
}

function buildFixtureCheckpoint() {
  const batch = buildAggregatedBatchCheckpoint({
    startHeight: 10,
    endHeight: 10,
    receipts: [
      {
        txid: 'aa',
        txType: 2,
        block: 10,
        oldStateRoot: 'root-a',
        newStateRoot: 'root-b',
        payloadHash: 'payload-a',
        witnessRoot: 'witness-a',
        supportLevel: 'full-kernel',
        valid: true
      }
    ]
  });
  return buildTlStateBootstrapCheckpoint({
    stateSource: {
      checkpointId: 'fixture-state',
      finalRoot: {
        stateRoot: batch.batchCore.finalStateRoot,
        rootCore: {
          protocol: 'tlzk_tradelayer_state_root_v1',
          balancesRoot: 'balances-root',
          protocolReplayRoot: 'protocol-replay-root'
        }
      }
    },
    batch,
    proofBinding: {
      mode: 'stwo-cairo',
      status: 'batch-proof-matches',
      batchId: batch.batchId,
      transitionRoot: batch.batchCore.transitionRoot,
      finalStateRoot: batch.batchCore.finalStateRoot,
      receiptCount: 1,
      validReceiptCount: 1,
      proofSha256: 'proof-hash',
      verified: true
    }
  });
}

test('signed checkpoint announcement verifies against checkpoint and public key', () => {
  const checkpoint = buildFixtureCheckpoint();
  const signer = createDevCheckpointSigner('announcement-test');
  const announcement = buildSignedCheckpointAnnouncement({
    checkpoint,
    privateKey: signer.privateKey,
    runner: {
      id: 'runner-a',
      name: 'Runner A',
      publicKeyPem: signer.publicKeyPem
    },
    issuedAt: '2026-05-08T00:00:00.000Z',
    expiresAt: '2026-05-15T00:00:00.000Z'
  });

  const result = verifyCheckpointAnnouncement(announcement, {
    checkpoint,
    now: new Date('2026-05-09T00:00:00.000Z')
  });
  assert.strictEqual(result.ok, true);
  assert.strictEqual(announcement.announcementCore.checkpointId, checkpoint.checkpointId);
});

test('checkpoint announcement verification rejects tampered payloads', () => {
  const checkpoint = buildFixtureCheckpoint();
  const signer = createDevCheckpointSigner('announcement-test');
  const announcement = buildSignedCheckpointAnnouncement({
    checkpoint,
    privateKey: signer.privateKey,
    runner: { id: 'runner-a', publicKeyPem: signer.publicKeyPem },
    issuedAt: '2026-05-08T00:00:00.000Z',
    expiresAt: '2026-05-15T00:00:00.000Z'
  });
  announcement.announcementCore.stateRoot = 'tampered-root';

  const result = verifyCheckpointAnnouncement(announcement, {
    checkpoint,
    now: new Date('2026-05-09T00:00:00.000Z')
  });
  assert.strictEqual(result.ok, false);
  assert.strictEqual(result.reason, 'announcement id mismatch');
});

test('checkpoint announcement set enforces signature quorum', () => {
  const checkpoint = buildFixtureCheckpoint();
  const signer = createDevCheckpointSigner('announcement-test');
  const announcement = buildSignedCheckpointAnnouncement({
    checkpoint,
    privateKey: signer.privateKey,
    runner: { id: 'runner-a', publicKeyPem: signer.publicKeyPem },
    issuedAt: '2026-05-08T00:00:00.000Z',
    expiresAt: '2026-05-15T00:00:00.000Z'
  });
  const set = buildCheckpointAnnouncementSet({
    announcements: [announcement],
    requiredSignatureCount: 2
  });

  const result = verifyCheckpointAnnouncementSet(set, {
    checkpoint,
    now: new Date('2026-05-09T00:00:00.000Z')
  });
  assert.strictEqual(result.ok, false);
  assert.strictEqual(result.reason, 'not enough valid checkpoint announcements');
  assert.strictEqual(result.validSignatureCount, 1);
});

test('checkpoint announcement set rejects duplicate signers trying to forge quorum', () => {
  const checkpoint = buildFixtureCheckpoint();
  const signer = createDevCheckpointSigner('duplicate-signer');
  const ann1 = buildSignedCheckpointAnnouncement({
    checkpoint,
    privateKey: signer.privateKey,
    runner: { id: 'runner-1', publicKeyPem: signer.publicKeyPem },
    issuedAt: '2026-05-08T00:00:00.000Z',
    expiresAt: '2026-05-15T00:00:00.000Z'
  });
  const ann2 = buildSignedCheckpointAnnouncement({
    checkpoint,
    privateKey: signer.privateKey,
    runner: { id: 'runner-2', publicKeyPem: signer.publicKeyPem },
    issuedAt: '2026-05-08T00:01:00.000Z',
    expiresAt: '2026-05-15T00:00:00.000Z'
  });
  const set = buildCheckpointAnnouncementSet({
    announcements: [ann1, ann2],
    requiredSignatureCount: 2
  });
  const result = verifyCheckpointAnnouncementSet(set, {
    checkpoint,
    now: new Date('2026-05-09T00:00:00.000Z')
  });
  assert.strictEqual(result.ok, false);
  assert.strictEqual(result.validSignatureCount, 1);
});

test('checkpoint announcement rejects invalid expiresAt, wrong domain, and negative quorum', () => {
  const checkpoint = buildFixtureCheckpoint();
  const signer = createDevCheckpointSigner('edge-cases');
  const badExpiry = buildSignedCheckpointAnnouncement({
    checkpoint,
    privateKey: signer.privateKey,
    runner: { id: 'runner-a', publicKeyPem: signer.publicKeyPem },
    issuedAt: '2026-05-08T00:00:00.000Z',
    expiresAt: 'not-a-valid-date'
  });
  const expRes = verifyCheckpointAnnouncement(badExpiry, { checkpoint, now: new Date('2026-05-09T00:00:00.000Z') });
  assert.strictEqual(expRes.ok, false);

  const badDomain = buildSignedCheckpointAnnouncement({
    checkpoint,
    privateKey: signer.privateKey,
    runner: { id: 'runner-a', publicKeyPem: signer.publicKeyPem },
    issuedAt: '2026-05-08T00:00:00.000Z',
    expiresAt: '2026-05-15T00:00:00.000Z'
  });
  badDomain.signature.domain = 'wrong-domain';
  assert.strictEqual(verifyCheckpointAnnouncement(badDomain, { checkpoint, now: new Date('2026-05-09T00:00:00.000Z') }).ok, false);

  const badSet = buildCheckpointAnnouncementSet({ announcements: [], requiredSignatureCount: -1 });
  assert.strictEqual(verifyCheckpointAnnouncementSet(badSet, { checkpoint }).ok, false);
});
