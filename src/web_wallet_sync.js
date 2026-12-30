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

function buildLeafProof({ namespace, map, key, value, valueForKey = null }) {
  if (!map || !Array.isArray(map.leaves)) {
    throw new Error(`missing ${namespace} Merkle map`);
  }
  const leaves = sortLeaves(map.leaves);
  const keyStr = String(key);
  const leafIndex = leaves.findIndex(leaf => String(leaf.key) === keyStr);
  if (leafIndex < 0) {
    const leftIndex = leaves.reduce((best, leaf, idx) => (String(leaf.key).localeCompare(keyStr) < 0 ? idx : best), -1);
    const rightIndex = leaves.findIndex(leaf => String(leaf.key).localeCompare(keyStr) > 0);
    const neighborIndices = [leftIndex, rightIndex].filter(idx => idx >= 0);
    const neighborKeys = neighborIndices.map(idx => String(leaves[idx].key));
    const neighborProofs = typeof valueForKey === 'function'
      ? neighborIndices.map(idx => {
        const neighborLeaf = leaves[idx];
        const neighborValue = valueForKey(String(neighborLeaf.key));
        return {
          kind: 'tlzk_state_merkle_proof',
          namespace,
          key: String(neighborLeaf.key),
          value: neighborValue,
          valueHash: hashCanonical(neighborValue),
          leafHash: neighborLeaf.leafHash,
          root: String(map.root || ''),
          leafIndex: idx,
          leafCount: leaves.length,
          path: buildMerklePath(leaves, idx)
        };
      })
      : [];
    return {
      kind: 'tlzk_state_absence_proof',
      namespace,
      key: keyStr,
      root: String(map.root || ''),
      reason: 'leaf-not-present',
      neighborKeys,
      neighborProofs
    };
  }
  const leaf = leaves[leafIndex];
  return {
    kind: 'tlzk_state_merkle_proof',
    namespace,
    key: keyStr,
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
  if (!proof.root || typeof proof.root !== 'string') {
    return { ok: false, reason: 'missing Merkle proof root' };
  }
  if (!Array.isArray(proof.path)) {
    return { ok: false, reason: 'Merkle proof path must be an array' };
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
  if (proof.leafCount !== undefined || proof.leafIndex !== undefined) {
    if (!Number.isSafeInteger(proof.leafCount) || proof.leafCount < 1) {
      return { ok: false, reason: 'invalid Merkle leafCount' };
    }
    if (!Number.isSafeInteger(proof.leafIndex) || proof.leafIndex < 0 || proof.leafIndex >= proof.leafCount) {
      return { ok: false, reason: 'invalid Merkle leafIndex' };
    }
    const expectedDepth = proof.leafCount <= 1 ? 0 : Math.ceil(Math.log2(proof.leafCount));
    if (proof.path.length !== expectedDepth) {
      return { ok: false, reason: 'Merkle proof path depth mismatch' };
    }
  }

  let cursor = proof.leafHash;
  let idx = proof.leafIndex;
  for (const sibling of proof.path) {
    if (!sibling || typeof sibling !== 'object') {
      return { ok: false, reason: 'invalid Merkle sibling entry' };
    }
    if (proof.leafIndex !== undefined) {
      const expectedDir = idx % 2 === 0 ? 'right' : 'left';
      if (sibling.direction !== expectedDir) {
        return { ok: false, reason: 'Merkle sibling direction disagrees with leafIndex' };
      }
      idx = Math.floor(idx / 2);
    }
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
  const valueForKey = key => {
    const splitIdx = key.lastIndexOf(':');
    const addr = splitIdx >= 0 ? key.slice(0, splitIdx) : key;
    const propId = splitIdx >= 0 ? Number(key.slice(splitIdx + 1)) : 0;
    return balanceValueFromState(stateArtifact, addr, propId);
  };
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
      value,
      valueForKey
    }));
  }
  return proofs;
}

function namespaceRootFromCheckpoint(checkpoint, namespace) {
  const roots = checkpoint.checkpointCore?.snapshot?.namespaceRoots || [];
  return roots.find(root => root.namespace === namespace)?.root || '';
}

function verifyAbsenceProof(proof, expectedRoot, expectedNamespace) {
  if (proof.namespace !== expectedNamespace) {
    return { ok: false, reason: `absence proof namespace mismatch for ${proof.key}` };
  }
  if (proof.root !== expectedRoot) {
    return { ok: false, reason: `absence proof root mismatch for ${proof.key}` };
  }
  const emptyRoot = hashCanonical({ namespace: expectedNamespace, empty: true });
  if (expectedRoot === emptyRoot) {
    return { ok: true };
  }
  const neighbors = proof.neighborProofs;
  if (!Array.isArray(neighbors) || neighbors.length < 1 || neighbors.length > 2) {
    return { ok: false, reason: `absence proof missing verified neighbor proofs for ${proof.key}` };
  }
  for (const neighbor of neighbors) {
    if (!neighbor || neighbor.namespace !== expectedNamespace || neighbor.root !== expectedRoot) {
      return { ok: false, reason: `absence proof neighbor root/namespace mismatch for ${proof.key}` };
    }
    if (!Number.isSafeInteger(neighbor.leafIndex) || !Number.isSafeInteger(neighbor.leafCount)) {
      return { ok: false, reason: `absence proof neighbor missing index metadata for ${proof.key}` };
    }
    const res = verifyMerkleProof(neighbor);
    if (!res.ok) {
      return { ok: false, reason: `absence proof neighbor invalid for ${proof.key}: ${res.reason}` };
    }
  }
  const targetKey = String(proof.key || '');
  if (neighbors.length === 1) {
    const n = neighbors[0];
    const beforeFirst = n.leafIndex === 0 && targetKey.localeCompare(String(n.key)) < 0;
    const afterLast = n.leafIndex === n.leafCount - 1 && targetKey.localeCompare(String(n.key)) > 0;
    if (!beforeFirst && !afterLast) {
      return { ok: false, reason: `absence proof single neighbor does not bound ${proof.key}` };
    }
    return { ok: true };
  }
  const [left, right] = neighbors;
  if (
    left.leafCount !== right.leafCount ||
    left.leafIndex + 1 !== right.leafIndex ||
    String(left.key).localeCompare(targetKey) >= 0 ||
    targetKey.localeCompare(String(right.key)) >= 0
  ) {
    return { ok: false, reason: `absence proof neighbors are not adjacent bounds for ${proof.key}` };
  }
  return { ok: true };
}

function verifyBalanceStateProofs({ proofs = [], checkpoint } = {}) {
  const expectedRoot = namespaceRootFromCheckpoint(checkpoint, 'balances');
  if (!expectedRoot) return { ok: false, reason: 'checkpoint is missing balances namespace root' };
  if (!Array.isArray(proofs)) return { ok: false, reason: 'balance proofs must be an array' };
  for (const proof of proofs) {
    if (!proof || typeof proof !== 'object') {
      return { ok: false, reason: 'invalid balance proof entry' };
    }
    if (proof.kind === 'tlzk_state_absence_proof') {
      const absenceCheck = verifyAbsenceProof(proof, expectedRoot, 'balances');
      if (!absenceCheck.ok) return absenceCheck;
      continue;
    }
    if (proof.namespace !== 'balances') {
      return { ok: false, reason: `balance proof namespace mismatch for ${proof.key}` };
    }
    if (proof.root !== expectedRoot) {
      return { ok: false, reason: `balance proof root mismatch for ${proof.key}` };
    }
    if (proof.value && proof.key !== `${proof.value.address}:${proof.value.propertyId}`) {
      return { ok: false, reason: `balance proof key/value mismatch for ${proof.key}` };
    }
    const result = verifyMerkleProof(proof);
    if (!result.ok) return { ok: false, reason: `${proof.key}: ${result.reason}` };
  }
  return { ok: true };
}

function parseStrictOpReturnPayloadHex(scriptHex) {
  if (typeof scriptHex !== 'string') return null;
  const hex = scriptHex.trim().toLowerCase();
  if (hex.length < 4 || hex.length % 2 !== 0 || !/^[0-9a-f]+$/.test(hex) || !hex.startsWith('6a')) {
    return null;
  }
  let offset = 2;
  const opcode = parseInt(hex.slice(offset, offset + 2), 16);
  offset += 2;
  let length;
  if (opcode <= 75) {
    length = opcode;
  } else if (opcode === 76) {
    if (offset + 2 > hex.length) return null;
    length = parseInt(hex.slice(offset, offset + 2), 16);
    offset += 2;
  } else if (opcode === 77) {
    if (offset + 4 > hex.length) return null;
    const lo = parseInt(hex.slice(offset, offset + 2), 16);
    const hi = parseInt(hex.slice(offset + 2, offset + 4), 16);
    length = lo + (hi << 8);
    offset += 4;
  } else {
    return null;
  }
  if (offset + length * 2 !== hex.length) return null;
  return hex.slice(offset);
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
  if (!Array.isArray(claims)) {
    return { ok: false, reason: 'Raito claims must be an array' };
  }
  for (const claim of claims) {
    if (!claim || typeof claim !== 'object') {
      return { ok: false, reason: 'invalid Raito claim entry' };
    }
    if (claim.status !== 'bitcoin-core-proof-ready') {
      return { ok: false, reason: `claim ${claim.sequence} is not proof-ready` };
    }
    if (!claim.txid || !claim.blockhash) {
      return { ok: false, reason: `claim ${claim.sequence} is missing txid or blockhash` };
    }
    if (!claim.opReturn?.payloadText || !claim.opReturn?.scriptHex) {
      return { ok: false, reason: `claim ${claim.sequence} is missing OP_RETURN payload` };
    }
    if (sha256Hex(claim.opReturn.payloadText) !== claim.payloadHash) {
      return { ok: false, reason: `claim ${claim.sequence} payload hash mismatch` };
    }
    const decodedHex = parseStrictOpReturnPayloadHex(claim.opReturn.scriptHex);
    if (decodedHex === null || Buffer.from(decodedHex, 'hex').toString('utf8') !== claim.opReturn.payloadText) {
      return { ok: false, reason: `claim ${claim.sequence} OP_RETURN script does not match payload` };
    }
    const expectedScriptHash = claim.raitoPublicInputs?.op_return_script_hash || '';
    if (!expectedScriptHash || hashCanonical(claim.opReturn.scriptHex) !== expectedScriptHash) {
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
  if (bundle.bundleCore.protocol !== WEB_WALLET_SYNC_PROTOCOL) {
    return { ok: false, reason: 'wrong web wallet sync bundle protocol' };
  }
  const checkpointVerification = verifyTlStateBootstrapCheckpoint(bundle.checkpoint);
  if (!checkpointVerification.ok) {
    return { ok: false, reason: `checkpoint failed: ${checkpointVerification.reason}` };
  }
  if (bundle.bundleCore.checkpointId !== bundle.checkpoint.checkpointId) {
    return { ok: false, reason: 'bundle checkpoint id mismatch' };
  }
  if (bundle.bundleCore.stateRoot !== bundle.checkpoint.checkpointCore?.snapshot?.stateRoot) {
    return { ok: false, reason: 'bundle state root mismatch' };
  }
  if (bundle.bundleCore.balancesRoot !== namespaceRootFromCheckpoint(bundle.checkpoint, 'balances')) {
    return { ok: false, reason: 'bundle balances root mismatch' };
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
  const raitoClaims = bundle.raitoClaims || [];
  if (bundle.bundleCore.raitoClaimCount !== raitoClaims.length) {
    return { ok: false, reason: 'Raito claim count mismatch' };
  }
  if (hashCanonical(raitoClaims) !== bundle.bundleCore.claimRoot) {
    return { ok: false, reason: 'Raito claim root mismatch' };
  }
  const raitoVerification = verifyCompactRaitoClaims(raitoClaims);
  if (!raitoVerification.ok) {
    return { ok: false, reason: `Raito claims failed: ${raitoVerification.reason}` };
  }
  if (bundle.bundleCore.raitoProofReady !== true) {
    return { ok: false, reason: 'bundle claims are not marked proof-ready' };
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
