'use strict';

const fs = require('fs');
const path = require('path');

const {
  buildSignedCheckpointAnnouncement,
  buildCheckpointAnnouncementSet,
  createDevCheckpointSigner,
  loadEd25519PrivateKeyFromPem,
  verifyCheckpointAnnouncement,
  verifyCheckpointAnnouncementSet
} = require('../src/checkpoint_announcement');
const { verifyTlStateBootstrapCheckpoint } = require('../src/state_checkpoint');

const REPO_ROOT = path.resolve(__dirname, '..');

function repoPath(...parts) {
  return path.join(REPO_ROOT, ...parts);
}

function toRepoRelative(filePath) {
  return path.relative(REPO_ROOT, path.resolve(filePath)).replace(/\\/g, '/');
}

function parseArgs(argv) {
  return argv.reduce((acc, arg) => {
    if (!arg.startsWith('--')) return acc;
    const [rawKey, ...rest] = arg.slice(2).split('=');
    acc[rawKey] = rest.length ? rest.join('=') : 'true';
    return acc;
  }, {});
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function readPrivateKeyPem(args) {
  if (args['private-key']) {
    return fs.readFileSync(path.resolve(args['private-key']), 'utf8');
  }
  if (process.env.TLZK_CHECKPOINT_PRIVATE_KEY_PEM) {
    return process.env.TLZK_CHECKPOINT_PRIVATE_KEY_PEM.replace(/\\n/g, '\n');
  }
  if (process.env.TLZK_CHECKPOINT_PRIVATE_KEY_FILE) {
    return fs.readFileSync(path.resolve(process.env.TLZK_CHECKPOINT_PRIVATE_KEY_FILE), 'utf8');
  }
  return '';
}

function addDays(isoDate, days) {
  const date = new Date(isoDate);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString();
}

function ensureParentDir(filePath) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
}

function buildRunner(args, publicKeyPem, keyMode, index = 0, total = 1) {
  const publicKeyFingerprint = require('crypto')
    .createHash('sha256')
    .update(String(publicKeyPem || '').trim())
    .digest('hex')
    .slice(0, 16);
  const requestedId = args.runner || args['runner-id'] || '';
  return {
    id: requestedId
      ? total === 1 ? requestedId : `${requestedId}-${index + 1}`
      : `tlzk-runner-${publicKeyFingerprint}`,
    name: args['runner-name'] || requestedId || `TLZK local checkpoint runner ${index + 1}`,
    endpoint: args.endpoint || '',
    contact: args.contact || '',
    publicKeyPem,
    keyMode
  };
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const checkpointPath = path.resolve(args.checkpoint || repoPath('artifacts', 'tl_state_checkpoints', 'checkpoint_latest.json'));
  const outPath = path.resolve(args.out || repoPath('artifacts', 'tl_state_checkpoints', 'announcement_latest.json'));
  const setOutPath = path.resolve(args.set || repoPath('artifacts', 'tl_state_checkpoints', 'announcement_set_latest.json'));
  const checkpoint = readJson(checkpointPath);
  const checkpointVerification = verifyTlStateBootstrapCheckpoint(checkpoint);
  if (!checkpointVerification.ok) {
    throw new Error(`Invalid checkpoint: ${checkpointVerification.reason}`);
  }

  const privateKeyPem = readPrivateKeyPem(args);
  const signers = [];
  if (privateKeyPem) {
    const privateKey = loadEd25519PrivateKeyFromPem(privateKeyPem);
    signers.push({
      keyMode: 'env-or-file-ed25519',
      privateKey,
      publicKeyPem: require('crypto').createPublicKey(privateKey).export({ format: 'pem', type: 'spki' }).toString()
    });
  } else {
    const devSignerCount = Number(args['dev-signers'] || 1);
    const seedLabel = args['dev-seed-label'] || 'tlzk-dev-checkpoint-runner';
    for (let i = 0; i < devSignerCount; i += 1) {
      const signer = createDevCheckpointSigner(devSignerCount === 1 ? seedLabel : `${seedLabel}:${i + 1}`);
      signers.push(signer);
    }
  }

  const issuedAt = args['issued-at'] || new Date().toISOString();
  const expiresAt = args['expires-at'] || addDays(issuedAt, Number(args['expires-days'] || 30));
  const minSignatures = Number(args['min-signatures'] || 1);
  const announcements = signers.map((signer, index) => {
    const runner = buildRunner(args, signer.publicKeyPem, signer.keyMode, index, signers.length);
    const announcement = buildSignedCheckpointAnnouncement({
      checkpoint,
      privateKey: signer.privateKey,
      runner,
      issuedAt,
      expiresAt,
      policy: {
        minIndependentSignatures: minSignatures,
        tailReplayBlocks: Number(args['tail-replay-blocks'] || checkpoint.checkpointCore?.bootstrapPolicy?.tailReplayBlocks || 144)
      }
    });
    announcement.signerMode = signer.keyMode;
    announcement.sourceCheckpoint = toRepoRelative(checkpointPath);
    const verification = verifyCheckpointAnnouncement(announcement, { checkpoint, now: new Date(issuedAt) });
    if (!verification.ok) {
      throw new Error(`Invalid announcement ${index + 1}: ${verification.reason}`);
    }
    return announcement;
  });

  const announcementSet = buildCheckpointAnnouncementSet({
    announcements,
    requiredSignatureCount: minSignatures
  });
  const setVerification = verifyCheckpointAnnouncementSet(announcementSet, { checkpoint, now: new Date(issuedAt) });
  if (!setVerification.ok) {
    throw new Error(`Invalid announcement set: ${setVerification.reason}`);
  }

  ensureParentDir(outPath);
  fs.writeFileSync(outPath, `${JSON.stringify(announcements[0], null, 2)}\n`);
  ensureParentDir(setOutPath);
  fs.writeFileSync(setOutPath, `${JSON.stringify(announcementSet, null, 2)}\n`);

  console.log(JSON.stringify({
    kind: 'tlzk_checkpoint_announcement_build',
    announcementId: announcements[0].announcementId,
    announcementSetId: announcementSet.announcementSetId,
    checkpointId: checkpoint.checkpointId,
    signerMode: announcements[0].signerMode,
    signatureCount: announcements.length,
    requiredSignatureCount: minSignatures,
    runner: announcements[0].announcementCore.runner.id,
    out: toRepoRelative(outPath),
    set: toRepoRelative(setOutPath)
  }, null, 2));
}

if (require.main === module) {
  main();
}
