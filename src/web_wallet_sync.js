'use strict';

const { hashCanonical, sha256Hex, ZERO_HASH } = require('./hash_utils');
const { verifyTlStateBootstrapCheckpoint } = require('./state_checkpoint');
const { verifyCheckpointAnnouncementSet } = require('./checkpoint_announcement');

const WEB_WALLET_SYNC_PROTOCOL = 'tlzk_web_wallet_sync_bundle_v1';

function sortLeaves(leaves = []) {
  return [...leaves].sort((a, b) => String(a.key || '').localeCompare(String(b.key || '')));
}

function buildMerklePath(leaves, leafIndex) {
  const path = [];
  let index = leafIndex;
  let level = leaves.map(leaf => leaf.leafHash);
  while (level.length > 1) {
    const isLeft = index % 2 === 0;
    const siblingIndex = isLeft ? index + 1 : index - 1;
    path.push({
      direction: isLeft ? 'right' : 'left',
      hash: level[siblingIndex] || ZERO_HASH
    });

    const next = [];
    for (let i = 0; i < level.length; i += 2) {
      next.push(hashCanonical({
        left: level[i],
        right: level[i + 1] || ZERO_HASH
      }));
    }
    level = next;
    index = Math.floor(index / 2);
  }
  return path;
}

function buildLeafProof({ namespace, map, key, value }) {
  if (!map || !Array.isArray(map.leaves)) {
    throw new Error(`missing ${namespace} Merkle map`);
  }
  const leaves = sortLeaves(map.leaves);
  const leafIndex = leaves.findIndex(leaf => String(leaf.key) === String(key));
  if (leafIndex < 0) {
    return {
      kind: 'tlzk_state_absence_proof',
      namespace,
      key: String(key),
      root: String(map.root || ''),
      reason: 'leaf-not-present',
      neighborKeys: leaves
        .map(leaf => String(leaf.key))
        .filter(leafKey => leafKey.localeCompare(String(key)) < 0)
        .slice(-1)
        .concat(leaves.map(leaf => String(leaf.key)).filter(leafKey => leafKey.localeCompare(String(key)) > 0).slice(0, 1))
    };
  }
  const leaf = leaves[leafIndex];
  return {
    kind: 'tlzk_state_merkle_proof',
    namespace,
    key: String(key),
    value,
    valueHash: hashCanonical(value),
    leafHash: leaf.leafHash,
    root: String(map.root || ''),
    leafIndex,
    leafCount: leaves.length,
    path: buildMerklePath(leaves, leafIndex)
  };
}

function verifyMerkleProof(proof) {
  if (!proof || proof.kind !== 'tlzk_state_merkle_proof') {
    return { ok: false, reason: 'wrong Merkle proof kind' };
  }
  const expectedValueHash = hashCanonical(proof.value);
  if (expectedValueHash !== proof.valueHash) {
    return { ok: false, reason: 'value hash mismatch' };
  }
  const expectedLeafHash = hashCanonical({
    namespace: proof.namespace,
    key: proof.key,
    value: proof.value
  });
  if (expectedLeafHash !== proof.leafHash) {
    return { ok: false, reason: 'leaf hash mismatch' };
  }

  let cursor = proof.leafHash;
  for (const sibling of proof.path || []) {
    if (sibling.direction === 'right') {
      cursor = hashCanonical({ left: cursor, right: sibling.hash || ZERO_HASH });
    } else if (sibling.direction === 'left') {
      cursor = hashCanonical({ left: sibling.hash || ZERO_HASH, right: cursor });
    } else {
      return { ok: false, reason: 'bad Merkle sibling direction' };
    }
  }
  if (cursor !== proof.root) {
    return { ok: false, reason: 'Merkle proof root mismatch' };
  }
  return { ok: true };
}

function balanceValueFromState(stateArtifact, address, propertyId) {
  const amountUnits = String(stateArtifact.finalState?.balances?.[address]?.[String(propertyId)] || '0');
  return {
    address: String(address),
    propertyId: Number(propertyId),
    amountUnits
  };
}

function positiveBalanceRequestsFromState(stateArtifact) {
  const balances = stateArtifact.finalState?.balances || {};
  const requests = [];
  for (const [address, properties] of Object.entries(balances)) {
    for (const [propertyId, amountUnits] of Object.entries(properties || {})) {
      if (BigInt(amountUnits) > 0n) {
        requests.push({ address, propertyId: Number(propertyId) });
      }
    }
  }
  return requests;
}

function buildBalanceStateProofs({ stateArtifact, requests = [] } = {}) {
  const balanceMap = stateArtifact.finalRoot?.maps?.balances;
  const proofs = [];
  for (const request of requests) {
    const address = String(request.address);
    const propertyId = Number(request.propertyId);
    const key = `${address}:${propertyId}`;
    const value = balanceValueFromState(stateArtifact, address, propertyId);
    proofs.push(buildLeafProof({
      namespace: 'balances',
      map: balanceMap,
      key,
      value
    }));
  }
  return proofs;
}

function namespaceRootFromCheckpoint(checkpoint, namespace) {
  const roots = checkpoint.checkpointCore?.snapshot?.namespaceRoots || [];
  return roots.find(root => root.namespace === namespace)?.root || '';
}

function verifyBalanceStateProofs({ proofs = [], checkpoint } = {}) {
  const expectedRoot = namespaceRootFromCheckpoint(checkpoint, 'balances');
  if (!expectedRoot) return { ok: false, reason: 'checkpoint is missing balances namespace root' };
  for (const proof of proofs) {
    if (proof.kind === 'tlzk_state_absence_proof') {
      if (proof.root !== expectedRoot) return { ok: false, reason: `absence proof root mismatch for ${proof.key}` };
      continue;
    }
    if (proof.root !== expectedRoot) {
      return { ok: false, reason: `balance proof root mismatch for ${proof.key}` };
    }
    const result = verifyMerkleProof(proof);
    if (!result.ok) return { ok: false, reason: `${proof.key}: ${result.reason}` };
  }
  return { ok: true };
}

function compactRaitoClaims(manifest = {}) {
  const claims = manifest.manifestCore?.claims || [];
  return claims.map(claim => ({
    sequence: Number(claim.sequence || 0),
    label: String(claim.label || ''),
    txType: Number(claim.txType || 0),
    txid: String(claim.txid || ''),
    blockhash: String(claim.blockhash || ''),
    confirmations: Number(claim.confirmations || 0),
    payloadHash: String(claim.payloadHash || ''),
    opReturn: claim.opReturn ? {
      vout: Number(claim.opReturn.vout ?? -1),
      scriptHex: String(claim.opReturn.scriptHex || ''),
      payloadText: String(claim.opReturn.payloadText || '')
    } : null,
    raitoPublicInputs: claim.raitoPublicInputs || {},
    status: String(claim.status || '')
  }));
}

function verifyCompactRaitoClaims(claims = []) {
  for (const claim of claims) {
    if (claim.status !== 'bitcoin-core-proof-ready') {
      return { ok: false, reason: `claim ${claim.sequence} is not proof-ready` };
    }
    if (!claim.txid || !claim.blockhash) {
      return { ok: false, reason: `claim ${claim.sequence} is missing txid or blockhash` };
    }
    if (!claim.opReturn?.payloadText) {
      return { ok: false, reason: `claim ${claim.sequence} is missing OP_RETURN payload` };
    }
    if (sha256Hex(claim.opReturn.payloadText) !== claim.payloadHash) {
      return { ok: false, reason: `claim ${claim.sequence} payload hash mismatch` };
    }
    const expectedScriptHash = claim.raitoPublicInputs?.op_return_script_hash || '';
    if (expectedScriptHash && hashCanonical(claim.opReturn.scriptHex) !== expectedScriptHash) {
      return { ok: false, reason: `claim ${claim.sequence} OP_RETURN script hash mismatch` };
    }
  }
  return { ok: true };
}

function buildWebWalletSyncBundle({
  checkpoint,
  announcementSet,
  manifest,
  stateArtifact,
  balanceRequests = null
} = {}) {
  const checkpointVerification = verifyTlStateBootstrapCheckpoint(checkpoint);
  if (!checkpointVerification.ok) {
    throw new Error(`invalid checkpoint: ${checkpointVerification.reason}`);
  }
  const announcementVerification = verifyCheckpointAnnouncementSet(announcementSet, { checkpoint });
  if (!announcementVerification.ok) {
    throw new Error(`invalid announcement set: ${announcementVerification.reason}`);
  }
  const requests = balanceRequests || positiveBalanceRequestsFromState(stateArtifact);
  const balanceProofs = buildBalanceStateProofs({ stateArtifact, requests });
  const claimDigests = compactRaitoClaims(manifest);
  const claimVerification = verifyCompactRaitoClaims(claimDigests);
  const bundleCore = {
    protocol: WEB_WALLET_SYNC_PROTOCOL,
    checkpointId: checkpoint.checkpointId,
    announcementSetId: announcementSet.announcementSetId,
    manifestId: manifest.manifestId,
    txindexId: manifest.manifestCore?.txindexId || '',
    network: checkpoint.checkpointCore?.network || '',
    tradeLayerNetwork: checkpoint.checkpointCore?.tradeLayerNetwork || '',
    stateRoot: checkpoint.checkpointCore?.snapshot?.stateRoot || '',
    balancesRoot: namespaceRootFromCheckpoint(checkpoint, 'balances'),
    claimRoot: hashCanonical(claimDigests),
    balanceProofRoot: hashCanonical(balanceProofs),
    raitoClaimCount: claimDigests.length,
    raitoProofReady: claimVerification.ok,
    localReplay: {
      engine: 'tradelayer-js',
      mode: 'checkpoint-plus-tail-replay',
      replayFromHeight: Number(checkpoint.checkpointCore?.batchBinding?.endHeight || 0) + 1,
      checkpointTailBlocks: Number(checkpoint.checkpointCore?.bootstrapPolicy?.tailReplayBlocks || 144)
    },
    verifierPlan: {
      checkpointAnnouncement: 'ed25519 quorum in browser',
      stateBranches: 'Merkle proofs against checkpoint namespace roots',
      chainInclusion: 'Raito/SPV OP_RETURN proofs, no local full-node txindex',
      stark: 'Rust/WASM verifier in Web Worker when full Cairo transition proof is available',
      currentProofMode: checkpoint.checkpointCore?.proofBinding?.status || ''
    }
  };

  return {
    kind: 'tlzk_web_wallet_sync_bundle',
    bundleId: hashCanonical(bundleCore),
    bundleCore,
    announcementSet,
    checkpoint,
    balanceProofs,
    raitoClaims: claimDigests
  };
}

function verifyWebWalletSyncBundle(bundle) {
  if (!bundle || bundle.kind !== 'tlzk_web_wallet_sync_bundle') {
    return { ok: false, reason: 'wrong web wallet sync bundle kind' };
  }
  if (!bundle.bundleCore || bundle.bundleId !== hashCanonical(bundle.bundleCore)) {
    return { ok: false, reason: 'bundle id mismatch' };
  }
  const checkpointVerification = verifyTlStateBootstrapCheckpoint(bundle.checkpoint);
  if (!checkpointVerification.ok) {
    return { ok: false, reason: `checkpoint failed: ${checkpointVerification.reason}` };
  }
  if (bundle.bundleCore.checkpointId !== bundle.checkpoint.checkpointId) {
    return { ok: false, reason: 'bundle checkpoint id mismatch' };
  }
  const announcementVerification = verifyCheckpointAnnouncementSet(bundle.announcementSet, {
    checkpoint: bundle.checkpoint
  });
  if (!announcementVerification.ok) {
    return { ok: false, reason: `announcement set failed: ${announcementVerification.reason}` };
  }
  if (bundle.bundleCore.announcementSetId !== bundle.announcementSet.announcementSetId) {
    return { ok: false, reason: 'bundle announcement set id mismatch' };
  }
  if (hashCanonical(bundle.balanceProofs || []) !== bundle.bundleCore.balanceProofRoot) {
    return { ok: false, reason: 'balance proof root mismatch' };
  }
  const balanceProofVerification = verifyBalanceStateProofs({
    proofs: bundle.balanceProofs || [],
    checkpoint: bundle.checkpoint
  });
  if (!balanceProofVerification.ok) {
    return { ok: false, reason: `balance proofs failed: ${balanceProofVerification.reason}` };
  }
  if (hashCanonical(bundle.raitoClaims || []) !== bundle.bundleCore.claimRoot) {
    return { ok: false, reason: 'Raito claim root mismatch' };
  }
  const raitoVerification = verifyCompactRaitoClaims(bundle.raitoClaims || []);
  if (!raitoVerification.ok) {
    return { ok: false, reason: `Raito claims failed: ${raitoVerification.reason}` };
  }
  return { ok: true };
}

module.exports = {
  WEB_WALLET_SYNC_PROTOCOL,
  buildMerklePath,
  buildLeafProof,
  verifyMerkleProof,
  buildBalanceStateProofs,
  verifyBalanceStateProofs,
  compactRaitoClaims,
  verifyCompactRaitoClaims,
  buildWebWalletSyncBundle,
  verifyWebWalletSyncBundle,
  positiveBalanceRequestsFromState
};
