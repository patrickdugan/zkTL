'use strict';

const crypto = require('crypto');

const { canonicalStringify, hashCanonical } = require('./hash_utils');
const { verifyTlStateBootstrapCheckpoint } = require('./state_checkpoint');

const CHECKPOINT_ANNOUNCEMENT_PROTOCOL = 'tlzk_checkpoint_announcement_v1';
const CHECKPOINT_ANNOUNCEMENT_DOMAIN = 'tlzk-checkpoint-announcement-v1';
const ED25519_PKCS8_SEED_PREFIX = '302e020100300506032b657004220420';

function normalizePem(pem = '') {
  return String(pem || '').replace(/\\n/g, '\n').trim();
}

function sha256Hex(input) {
  return crypto.createHash('sha256').update(input).digest('hex');
}

function createEd25519PrivateKeyFromSeed(seed) {
  const seedBuffer = Buffer.isBuffer(seed) ? seed : Buffer.from(String(seed || ''), 'hex');
  if (seedBuffer.length !== 32) {
    throw new Error('ed25519 seed must be 32 bytes');
  }
  const der = Buffer.concat([
    Buffer.from(ED25519_PKCS8_SEED_PREFIX, 'hex'),
    seedBuffer
  ]);
  return crypto.createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });
}

function createDevCheckpointSigner(seedLabel = 'tlzk-dev-checkpoint-runner') {
  const seed = crypto.createHash('sha256').update(String(seedLabel)).digest();
  const privateKey = createEd25519PrivateKeyFromSeed(seed);
  const publicKey = crypto.createPublicKey(privateKey);
  return {
    keyMode: 'deterministic-dev-ed25519',
    seedLabel,
    privateKey,
    publicKeyPem: publicKey.export({ format: 'pem', type: 'spki' }).toString()
  };
}

function loadEd25519PrivateKeyFromPem(privateKeyPem) {
  return crypto.createPrivateKey(normalizePem(privateKeyPem));
}

function signingPayloadForAnnouncementId(announcementId) {
  return Buffer.from(`${CHECKPOINT_ANNOUNCEMENT_DOMAIN}:${announcementId}`, 'utf8');
}

function buildAnnouncementCore({
  checkpoint,
  runner = {},
  issuedAt = new Date().toISOString(),
  expiresAt = '',
  policy = {}
} = {}) {
  if (!checkpoint || checkpoint.kind !== 'tlzk_tl_state_bootstrap_checkpoint') {
    throw new Error('checkpoint announcement requires a TL state bootstrap checkpoint');
  }
  const verification = verifyTlStateBootstrapCheckpoint(checkpoint);
  if (!verification.ok) {
    throw new Error(`invalid checkpoint: ${verification.reason}`);
  }

  const checkpointCore = checkpoint.checkpointCore || {};
  const snapshot = checkpointCore.snapshot || {};
  const batchBinding = checkpointCore.batchBinding || {};
  const txindexBinding = checkpointCore.txindexBinding || {};
  const proofBinding = checkpointCore.proofBinding || {};
  const publicKeyPem = normalizePem(runner.publicKeyPem || '');

  return {
    protocol: CHECKPOINT_ANNOUNCEMENT_PROTOCOL,
    checkpointId: String(checkpoint.checkpointId || ''),
    network: String(checkpointCore.network || ''),
    tradeLayerNetwork: String(checkpointCore.tradeLayerNetwork || ''),
    stateRoot: String(snapshot.stateRoot || ''),
    namespaceRoot: String(snapshot.namespaceRoot || ''),
    protocolReplayRoot: String(snapshot.protocolReplayRoot || ''),
    batchId: String(batchBinding.batchId || ''),
    transitionRoot: String(batchBinding.transitionRoot || ''),
    txindexId: String(txindexBinding.txindexId || ''),
    manifestId: String(txindexBinding.manifestId || ''),
    proofSha256: String(proofBinding.proofSha256 || ''),
    proofStatus: String(proofBinding.status || ''),
    proofVerified: Boolean(proofBinding.verified),
    issuedAt: String(issuedAt || ''),
    expiresAt: String(expiresAt || ''),
    runner: {
      id: String(runner.id || ''),
      name: String(runner.name || runner.id || ''),
      endpoint: String(runner.endpoint || ''),
      contact: String(runner.contact || ''),
      publicKeyPem,
      publicKeySha256: publicKeyPem ? sha256Hex(publicKeyPem) : ''
    },
    policy: {
      purpose: String(policy.purpose || 'tl-state-bootstrap'),
      minIndependentSignatures: Number(policy.minIndependentSignatures || 1),
      tailReplayBlocks: Number(policy.tailReplayBlocks || checkpointCore.bootstrapPolicy?.tailReplayBlocks || 144),
      allowedUse: String(policy.allowedUse || 'bootstrap-then-tail-replay')
    }
  };
}

function signAnnouncementCore(announcementCore, privateKey) {
  const announcementId = hashCanonical(announcementCore);
  const signature = crypto.sign(null, signingPayloadForAnnouncementId(announcementId), privateKey);
  return {
    algorithm: 'ed25519',
    domain: CHECKPOINT_ANNOUNCEMENT_DOMAIN,
    announcementId,
    signatureBase64: signature.toString('base64')
  };
}

function buildSignedCheckpointAnnouncement({
  checkpoint,
  runner = {},
  privateKey,
  issuedAt,
  expiresAt,
  policy = {}
} = {}) {
  if (!privateKey) {
    throw new Error('privateKey is required to sign checkpoint announcement');
  }
  const publicKeyPem = runner.publicKeyPem ||
    crypto.createPublicKey(privateKey).export({ format: 'pem', type: 'spki' }).toString();
  const announcementCore = buildAnnouncementCore({
    checkpoint,
    runner: { ...runner, publicKeyPem },
    issuedAt,
    expiresAt,
    policy
  });
  const signature = signAnnouncementCore(announcementCore, privateKey);
  return {
    kind: 'tlzk_checkpoint_announcement',
    announcementId: signature.announcementId,
    announcementCore,
    signature
  };
}

function buildUnsignedCheckpointAnnouncement({ checkpoint, runner = {}, issuedAt, expiresAt, policy = {} } = {}) {
  const announcementCore = buildAnnouncementCore({ checkpoint, runner, issuedAt, expiresAt, policy });
  return {
    kind: 'tlzk_checkpoint_announcement',
    announcementId: hashCanonical(announcementCore),
    announcementCore,
    signature: {
      algorithm: 'none',
      domain: CHECKPOINT_ANNOUNCEMENT_DOMAIN,
      announcementId: hashCanonical(announcementCore),
      signatureBase64: ''
    }
  };
}

function verifyCheckpointAnnouncement(announcement, {
  checkpoint = null,
  allowUnsigned = false,
  now = new Date()
} = {}) {
  if (!announcement || announcement.kind !== 'tlzk_checkpoint_announcement') {
    return { ok: false, reason: 'wrong announcement kind' };
  }
  if (!announcement.announcementCore || announcement.announcementId !== hashCanonical(announcement.announcementCore)) {
    return { ok: false, reason: 'announcement id mismatch' };
  }
  if (!announcement.signature || announcement.signature.announcementId !== announcement.announcementId) {
    return { ok: false, reason: 'signature announcement id mismatch' };
  }
  if (announcement.signature.domain !== CHECKPOINT_ANNOUNCEMENT_DOMAIN) {
    return { ok: false, reason: 'signature domain mismatch' };
  }

  const core = announcement.announcementCore;
  if (core.protocol !== CHECKPOINT_ANNOUNCEMENT_PROTOCOL) {
    return { ok: false, reason: 'wrong announcement protocol' };
  }
  if (checkpoint) {
    const checkpointVerification = verifyTlStateBootstrapCheckpoint(checkpoint);
    if (!checkpointVerification.ok) {
      return { ok: false, reason: `invalid referenced checkpoint: ${checkpointVerification.reason}` };
    }
    const checkpointCore = checkpoint.checkpointCore || {};
    const snapshot = checkpointCore.snapshot || {};
    const batchBinding = checkpointCore.batchBinding || {};
    if (core.checkpointId !== checkpoint.checkpointId) {
      return { ok: false, reason: 'announcement checkpoint id does not match checkpoint' };
    }
    if (core.stateRoot !== snapshot.stateRoot) {
      return { ok: false, reason: 'announcement state root does not match checkpoint' };
    }
    if (core.batchId !== batchBinding.batchId) {
      return { ok: false, reason: 'announcement batch id does not match checkpoint' };
    }
  }
  const nowMs = now instanceof Date ? now.getTime() : new Date(now).getTime();
  if (Number.isNaN(nowMs)) {
    return { ok: false, reason: 'invalid verification timestamp' };
  }
  if (core.expiresAt) {
    const expiresMs = new Date(core.expiresAt).getTime();
    if (Number.isNaN(expiresMs)) {
      return { ok: false, reason: 'invalid announcement expiresAt' };
    }
    if (expiresMs <= nowMs) {
      return { ok: false, reason: 'announcement expired' };
    }
  }
  if (announcement.signature.algorithm === 'none') {
    return allowUnsigned ? { ok: true, unsigned: true } : { ok: false, reason: 'unsigned announcement' };
  }
  if (announcement.signature.algorithm !== 'ed25519') {
    return { ok: false, reason: 'unsupported signature algorithm' };
  }
  if (!core.runner?.publicKeyPem) {
    return { ok: false, reason: 'missing runner public key' };
  }
  const normalizedPem = normalizePem(core.runner.publicKeyPem);
  if (core.runner.publicKeySha256 && sha256Hex(normalizedPem) !== core.runner.publicKeySha256) {
    return { ok: false, reason: 'runner public key sha256 mismatch' };
  }
  const sigBase64 = String(announcement.signature.signatureBase64 || '');
  const sigBytes = Buffer.from(sigBase64, 'base64');
  if (sigBytes.length !== 64) {
    return { ok: false, reason: 'invalid ed25519 signature length' };
  }

  let verified = false;
  let signerKeyFingerprint = '';
  try {
    const keyObj = crypto.createPublicKey(normalizedPem);
    if (keyObj.asymmetricKeyType !== 'ed25519') {
      return { ok: false, reason: 'runner public key is not ed25519' };
    }
    signerKeyFingerprint = sha256Hex(keyObj.export({ format: 'der', type: 'spki' }));
    verified = crypto.verify(
      null,
      signingPayloadForAnnouncementId(announcement.announcementId),
      keyObj,
      sigBytes
    );
  } catch (e) {
    return { ok: false, reason: `signature verification error: ${e.message}` };
  }
  if (!verified) {
    return { ok: false, reason: 'signature verification failed' };
  }
  return { ok: true, signerKeyFingerprint };
}

function buildCheckpointAnnouncementSet({ announcements = [], requiredSignatureCount = 1 } = {}) {
  const announcementIds = announcements.map(announcement => announcement.announcementId);
  const checkpointIds = [...new Set(announcements.map(announcement => announcement.announcementCore?.checkpointId || ''))];
  const setCore = {
    protocol: 'tlzk_checkpoint_announcement_set_v1',
    checkpointId: checkpointIds.length === 1 ? checkpointIds[0] : '',
    requiredSignatureCount: Number(requiredSignatureCount || 1),
    announcementIds
  };
  return {
    kind: 'tlzk_checkpoint_announcement_set',
    announcementSetId: hashCanonical(setCore),
    setCore,
    announcements
  };
}

function verifyCheckpointAnnouncementSet(set, options = {}) {
  if (!set || set.kind !== 'tlzk_checkpoint_announcement_set') {
    return { ok: false, reason: 'wrong announcement set kind' };
  }
  if (!set.setCore || set.announcementSetId !== hashCanonical(set.setCore)) {
    return { ok: false, reason: 'announcement set id mismatch' };
  }
  if (set.setCore.protocol !== 'tlzk_checkpoint_announcement_set_v1') {
    return { ok: false, reason: 'wrong announcement set protocol' };
  }
  const required = set.setCore.requiredSignatureCount;
  if (!Number.isSafeInteger(required) || required < 1) {
    return { ok: false, reason: 'invalid required signature count' };
  }
  if (!Array.isArray(set.announcements)) {
    return { ok: false, reason: 'announcement set missing announcements array' };
  }
  const announcements = set.announcements;
  const ids = announcements.map(announcement => announcement?.announcementId);
  if (hashCanonical(ids) !== hashCanonical(set.setCore.announcementIds || [])) {
    return { ok: false, reason: 'announcement set ids mismatch' };
  }
  if (new Set(ids).size !== ids.length) {
    return { ok: false, reason: 'announcement set contains duplicate announcement ids' };
  }
  const checkpointIds = [...new Set(announcements.map(announcement => announcement?.announcementCore?.checkpointId || ''))];
  if (checkpointIds.length !== 1 || !checkpointIds[0] || checkpointIds[0] !== set.setCore.checkpointId) {
    return { ok: false, reason: 'announcement set mixes checkpoint ids' };
  }
  const uniqueSigners = new Set();
  for (const announcement of announcements) {
    const result = verifyCheckpointAnnouncement(announcement, options);
    if (!result.ok) continue;
    const signerId = result.signerKeyFingerprint
      ? `ed25519:${result.signerKeyFingerprint}`
      : `unsigned:${announcement.announcementCore?.runner?.id || announcement.announcementId}`;
    uniqueSigners.add(signerId);
  }
  if (uniqueSigners.size < required) {
    return {
      ok: false,
      reason: 'not enough valid checkpoint announcements',
      validSignatureCount: uniqueSigners.size
    };
  }
  return { ok: true, validSignatureCount: uniqueSigners.size };
}

module.exports = {
  CHECKPOINT_ANNOUNCEMENT_PROTOCOL,
  CHECKPOINT_ANNOUNCEMENT_DOMAIN,
  createEd25519PrivateKeyFromSeed,
  createDevCheckpointSigner,
  loadEd25519PrivateKeyFromPem,
  signingPayloadForAnnouncementId,
  buildAnnouncementCore,
  signAnnouncementCore,
  buildSignedCheckpointAnnouncement,
  buildUnsignedCheckpointAnnouncement,
  verifyCheckpointAnnouncement,
  buildCheckpointAnnouncementSet,
  verifyCheckpointAnnouncementSet,
  canonicalAnnouncementPayload: canonicalStringify
};
