'use strict';

const { hashCanonical, canonicalStringify, ZERO_HASH } = require('./hash_utils');

function normalizeDocument(doc) {
  if (!doc || typeof doc !== 'object') return doc;
  const clone = JSON.parse(canonicalStringify(doc));
  delete clone.$$hashKey;
  return clone;
}

function buildNamespaceRoot(namespace, docs = []) {
  const normalizedDocs = docs
    .map(doc => normalizeDocument(doc))
    .map((doc, index) => ({
      key: String(doc && doc._id !== undefined ? doc._id : index),
      value: doc
    }))
    .sort((a, b) => a.key.localeCompare(b.key));

  if (normalizedDocs.length === 0) {
    return {
      namespace,
      root: hashCanonical({ namespace, empty: true }),
      leaves: []
    };
  }

  const leaves = normalizedDocs.map(entry => ({
    namespace,
    key: entry.key,
    valueHash: hashCanonical(entry.value),
    leafHash: hashCanonical({
      namespace,
      key: entry.key,
      value: entry.value
    })
  }));

  let level = leaves.map(leaf => leaf.leafHash);
  while (level.length > 1) {
    const next = [];
    for (let i = 0; i < level.length; i += 2) {
      next.push(hashCanonical({
        left: level[i],
        right: level[i + 1] || ZERO_HASH
      }));
    }
    level = next;
  }

  return {
    namespace,
    root: level[0],
    leaves
  };
}

function buildGlobalStateCheckpoint({ namespaces = {}, height = 0, txOrdinal = 0, legacyConsensusHash = '' } = {}) {
  const namespaceRoots = Object.keys(namespaces)
    .sort()
    .map(name => buildNamespaceRoot(name, namespaces[name]));
  const rootCore = {
    protocol: 'tlzk_global_state_checkpoint_v1',
    height: Number(height || 0),
    txOrdinal: Number(txOrdinal || 0),
    legacyConsensusHash: String(legacyConsensusHash || ''),
    namespaceRoots: namespaceRoots.map(ns => ({
      namespace: ns.namespace,
      root: ns.root,
      leafCount: ns.leaves.length
    }))
  };

  return {
    kind: 'tlzk_global_state_checkpoint',
    checkpointId: hashCanonical(rootCore),
    rootCore,
    namespaceRoots
  };
}

function buildTransitionReceiptFromTraceStep(step = {}) {
  const receiptCore = {
    protocol: 'tlzk_trace_transition_receipt_v1',
    txid: String(step.txid || ''),
    txType: Number(step.txType),
    block: Number(step.block || 0),
    oldStateRoot: String(step.oldStateRoot || ''),
    newStateRoot: String(step.newStateRoot || ''),
    payloadHash: String(step.payloadHash || ''),
    witnessRoot: String(step.witnessRoot || hashCanonical(step.writes || [])),
    supportLevel: String(step.supportLevel || ''),
    economicMutation: Boolean(step.economicMutation),
    valid: step.valid !== false,
    reason: String(step.reason || '')
  };
  return {
    kind: 'tlzk_trace_transition_receipt',
    receiptId: hashCanonical(receiptCore),
    receiptCore,
    reads: step.reads || [],
    writes: step.writes || []
  };
}

function buildAggregatedBatchCheckpoint({ receipts = [], startHeight = 0, endHeight = 0 } = {}) {
  const transitionReceipts = receipts.map(receipt =>
    receipt.kind === 'tlzk_trace_transition_receipt' ? receipt : buildTransitionReceiptFromTraceStep(receipt)
  );
  const batchCore = {
    protocol: 'tlzk_aggregated_batch_checkpoint_v1',
    startHeight: Number(startHeight || 0),
    endHeight: Number(endHeight || 0),
    transitionRoot: hashCanonical(transitionReceipts.map(receipt => receipt.receiptId)),
    firstStateRoot: transitionReceipts[0]?.receiptCore.oldStateRoot || '',
    finalStateRoot: transitionReceipts[transitionReceipts.length - 1]?.receiptCore.newStateRoot || '',
    receiptIds: transitionReceipts.map(receipt => receipt.receiptId)
  };
  return {
    kind: 'tlzk_aggregated_batch_checkpoint',
    batchId: hashCanonical(batchCore),
    batchCore,
    transitionReceipts
  };
}

function verifyAggregatedBatchCheckpoint(batch) {
  if (!batch || batch.kind !== 'tlzk_aggregated_batch_checkpoint') {
    return { ok: false, reason: 'wrong batch kind' };
  }
  if (!batch.batchCore || batch.batchId !== hashCanonical(batch.batchCore)) {
    return { ok: false, reason: 'batch id mismatch' };
  }
  if (batch.batchCore.protocol !== 'tlzk_aggregated_batch_checkpoint_v1') {
    return { ok: false, reason: 'wrong batch protocol' };
  }
  if (
    !Number.isSafeInteger(batch.batchCore.startHeight) ||
    !Number.isSafeInteger(batch.batchCore.endHeight) ||
    batch.batchCore.startHeight < 0 ||
    batch.batchCore.endHeight < batch.batchCore.startHeight
  ) {
    return { ok: false, reason: 'invalid batch height range' };
  }
  if (!Array.isArray(batch.transitionReceipts)) {
    return { ok: false, reason: 'missing transition receipts array' };
  }
  const receipts = batch.transitionReceipts;
  for (let i = 0; i < receipts.length; i += 1) {
    const receipt = receipts[i];
    if (!receipt || !receipt.receiptCore || receipt.receiptId !== hashCanonical(receipt.receiptCore)) {
      return { ok: false, reason: `receipt id mismatch at ${i}` };
    }
    if (i > 0 && receipts[i - 1].receiptCore.newStateRoot !== receipt.receiptCore.oldStateRoot) {
      return { ok: false, reason: `state root chain break at ${i}` };
    }
  }
  const receiptIds = receipts.map(receipt => receipt.receiptId);
  if (hashCanonical(receiptIds) !== hashCanonical(batch.batchCore.receiptIds || [])) {
    return { ok: false, reason: 'batch receipt ids mismatch' };
  }
  const rebuiltRoot = hashCanonical(receiptIds);
  if (rebuiltRoot !== batch.batchCore.transitionRoot) {
    return { ok: false, reason: 'transition root mismatch' };
  }
  const expectedFirstRoot = receipts[0]?.receiptCore.oldStateRoot || '';
  const expectedFinalRoot = receipts[receipts.length - 1]?.receiptCore.newStateRoot || '';
  if (batch.batchCore.firstStateRoot !== expectedFirstRoot) {
    return { ok: false, reason: 'batch first state root mismatch' };
  }
  if (batch.batchCore.finalStateRoot !== expectedFinalRoot) {
    return { ok: false, reason: 'batch final state root mismatch' };
  }
  return { ok: true };
}

function rootKeyToNamespace(key) {
  return String(key || '')
    .replace(/Root$/, '')
    .replace(/[A-Z]/g, ch => `_${ch.toLowerCase()}`)
    .replace(/^_/, '');
}

function collectNamespaceRoots(rootCore = {}) {
  return Object.keys(rootCore || {})
    .filter(key => key !== 'protocol' && key.endsWith('Root'))
    .sort()
    .map(key => ({
      namespace: rootKeyToNamespace(key),
      key,
      root: String(rootCore[key] || '')
    }));
}

function summarizeTlStateSource(stateSource = {}, { artifactHash = '', artifactPath = '' } = {}) {
  const finalRoot = stateSource.finalRoot || stateSource.root || stateSource;
  const rootCore = finalRoot.rootCore || stateSource.rootCore || {};
  const namespaceRoots = collectNamespaceRoots(rootCore);
  const snapshot = {
    sourceKind: String(stateSource.kind || 'tlzk_state_snapshot'),
    sourceId: String(stateSource.checkpointId || stateSource.replayId || stateSource.id || ''),
    stateRoot: String(
      finalRoot.stateRoot ||
      stateSource.stateRoot ||
      stateSource.checkpointCore?.finalStateRoot ||
      stateSource.finalStateRoot ||
      ''
    ),
    protocolReplayRoot: String(rootCore.protocolReplayRoot || stateSource.protocolReplayRoot || ''),
    namespaceRoot: hashCanonical(namespaceRoots),
    namespaceCount: namespaceRoots.length,
    namespaceRoots
  };
  if (stateSource.checkpointCore?.initialStateRoot) {
    snapshot.initialStateRoot = String(stateSource.checkpointCore.initialStateRoot);
  }
  if (artifactHash) snapshot.artifactHash = String(artifactHash);
  if (artifactPath) snapshot.artifactPath = String(artifactPath);
  return snapshot;
}

function summarizeReplayWindow(replaySource = {}) {
  const steps = replaySource.replaySteps || replaySource.transitions || [];
  const blocks = steps
    .map(step => Number(step.block || step.blockHeight || 0))
    .filter(block => Number.isFinite(block) && block > 0);
  const supportCounts = steps.reduce((acc, step) => {
    const supportLevel = String(step.supportLevel || step.program?.supportLevel || 'unknown');
    acc[supportLevel] = (acc[supportLevel] || 0) + 1;
    return acc;
  }, {});

  return {
    sourceKind: String(replaySource.kind || ''),
    replayId: String(replaySource.replayId || replaySource.checkpointId || ''),
    startHeight: blocks.length ? Math.min(...blocks) : 0,
    endHeight: blocks.length ? Math.max(...blocks) : 0,
    txCount: steps.length,
    acceptedCount: steps.filter(step => step.valid !== false).length,
    rejectedCount: steps.filter(step => step.valid === false).length,
    supportCounts
  };
}

function summarizeAggregatedBatchBinding(batch = {}) {
  const batchCore = batch.batchCore || {};
  return {
    batchId: String(batch.batchId || ''),
    batchCoreHash: batchCore ? hashCanonical(batchCore) : '',
    transitionRoot: String(batchCore.transitionRoot || ''),
    firstStateRoot: String(batchCore.firstStateRoot || ''),
    finalStateRoot: String(batchCore.finalStateRoot || ''),
    startHeight: Number(batchCore.startHeight || 0),
    endHeight: Number(batchCore.endHeight || 0),
    receiptCount: Array.isArray(batchCore.receiptIds) ? batchCore.receiptIds.length : 0
  };
}

function summarizeTxindexManifest(manifest = {}) {
  const manifestCore = manifest.manifestCore || {};
  const claims = manifestCore.claims || [];
  const opReturnPayloadRoot = hashCanonical(claims.map(claim => ({
    sequence: Number(claim.sequence || 0),
    txType: Number(claim.txType || 0),
    txid: String(claim.txid || ''),
    blockhash: String(claim.blockhash || ''),
    payloadHash: String(claim.payloadHash || ''),
    opReturnVout: Number(claim.opReturn?.vout ?? -1),
    status: String(claim.status || '')
  })));
  return {
    manifestId: String(manifest.manifestId || ''),
    txindexId: String(manifestCore.txindexId || ''),
    raitoRepo: String(manifestCore.raitoRepo || ''),
    raitoCommitReference: String(manifestCore.raitoCommitReference || ''),
    proofBoundary: manifestCore.proofBoundary || {},
    claimCount: Number(manifestCore.claimCount || claims.length),
    bitcoinProofReadyCount: claims.filter(claim =>
      claim.status === 'bitcoin-core-proof-ready' ||
      (claim.rawTxHash && claim.txoutProof && claim.raitoPublicInputs)
    ).length,
    opReturnPayloadRoot,
    txTypeRoot: hashCanonical(claims.map(claim => ({
      sequence: Number(claim.sequence || 0),
      txType: Number(claim.txType || 0),
      txid: String(claim.txid || '')
    })))
  };
}

function normalizeProofBinding(proofBinding = {}) {
  const normalized = {
    mode: String(proofBinding.mode || 'none'),
    status: String(proofBinding.status || ''),
    proofRun: String(proofBinding.proofRun || ''),
    programSha256: String(proofBinding.programSha256 || ''),
    proofSha256: String(proofBinding.proofSha256 || ''),
    proofBytes: Number(proofBinding.proofBytes || 0),
    batchId: String(proofBinding.batchId || ''),
    transitionRoot: String(proofBinding.transitionRoot || ''),
    finalStateRoot: String(proofBinding.finalStateRoot || ''),
    receiptCount: Number(proofBinding.receiptCount || 0),
    validReceiptCount: Number(proofBinding.validReceiptCount || 0),
    bindingCommitment: String(proofBinding.bindingCommitment || ''),
    field: String(proofBinding.field || ''),
    verified: Boolean(proofBinding.verified)
  };
  return normalized;
}

function normalizeBootstrapPolicy(policy = {}) {
  return {
    tailReplayBlocks: Number(policy.tailReplayBlocks || 144),
    checkpointUse: String(policy.checkpointUse || 'bootstrap-then-tail-replay'),
    requiredEvidence: policy.requiredEvidence || [
      'checkpoint-id',
      'batch-transition-root',
      'txindex-op-return-root',
      'stwo-proof-binding'
    ],
    trustBoundary: String(policy.trustBoundary || 'checkpoint root is accepted only with matching replay/proof evidence')
  };
}

function buildTlStateBootstrapCheckpoint({
  network = 'bitcoin-testnet4',
  tradeLayerNetwork = 'BTCTEST',
  stateSource = {},
  stateArtifactHash = '',
  stateArtifactPath = '',
  replaySource = {},
  batch = null,
  manifest = null,
  proofBinding = {},
  bootstrapPolicy = {}
} = {}) {
  const snapshot = summarizeTlStateSource(stateSource, {
    artifactHash: stateArtifactHash,
    artifactPath: stateArtifactPath
  });
  const replayWindow = summarizeReplayWindow(replaySource);
  const batchBinding = batch ? summarizeAggregatedBatchBinding(batch) : {};
  const txindexBinding = manifest ? summarizeTxindexManifest(manifest) : {};
  const normalizedProofBinding = normalizeProofBinding(proofBinding);
  const checkpointCore = {
    protocol: 'tlzk_tl_state_bootstrap_checkpoint_v1',
    network: String(network || ''),
    tradeLayerNetwork: String(tradeLayerNetwork || ''),
    checkpointRole: 'bootstrap_snapshot',
    snapshot,
    replayWindow,
    batchBinding,
    txindexBinding,
    proofBinding: normalizedProofBinding,
    bootstrapPolicy: normalizeBootstrapPolicy(bootstrapPolicy)
  };

  return {
    kind: 'tlzk_tl_state_bootstrap_checkpoint',
    checkpointId: hashCanonical(checkpointCore),
    checkpointCore
  };
}

function verifyTlStateBootstrapCheckpoint(checkpoint) {
  if (!checkpoint || checkpoint.kind !== 'tlzk_tl_state_bootstrap_checkpoint') {
    return { ok: false, reason: 'wrong bootstrap checkpoint kind' };
  }
  if (!checkpoint.checkpointCore || checkpoint.checkpointId !== hashCanonical(checkpoint.checkpointCore)) {
    return { ok: false, reason: 'checkpoint id mismatch' };
  }
  if (checkpoint.checkpointCore.protocol !== 'tlzk_tl_state_bootstrap_checkpoint_v1') {
    return { ok: false, reason: 'wrong bootstrap checkpoint protocol' };
  }

  const { snapshot = {}, batchBinding = {}, proofBinding = {}, txindexBinding = {} } = checkpoint.checkpointCore;
  if (!snapshot.stateRoot) {
    return { ok: false, reason: 'missing snapshot state root' };
  }
  if (Array.isArray(snapshot.namespaceRoots)) {
    if (snapshot.namespaceCount !== snapshot.namespaceRoots.length) {
      return { ok: false, reason: 'snapshot namespace count mismatch' };
    }
    if (snapshot.namespaceRoot && snapshot.namespaceRoot !== hashCanonical(snapshot.namespaceRoots)) {
      return { ok: false, reason: 'snapshot namespace root mismatch' };
    }
  }
  if (batchBinding.finalStateRoot && batchBinding.finalStateRoot !== snapshot.stateRoot) {
    return { ok: false, reason: 'batch final state root does not match snapshot' };
  }
  if (proofBinding.finalStateRoot && proofBinding.finalStateRoot !== snapshot.stateRoot) {
    return { ok: false, reason: 'proof final state root does not match snapshot' };
  }
  if (proofBinding.batchId && batchBinding.batchId && proofBinding.batchId !== batchBinding.batchId) {
    return { ok: false, reason: 'proof batch id does not match batch binding' };
  }
  if (
    proofBinding.transitionRoot &&
    batchBinding.transitionRoot &&
    proofBinding.transitionRoot !== batchBinding.transitionRoot
  ) {
    return { ok: false, reason: 'proof transition root does not match batch binding' };
  }
  if (proofBinding.receiptCount && batchBinding.receiptCount && proofBinding.receiptCount !== batchBinding.receiptCount) {
    return { ok: false, reason: 'proof receipt count does not match batch binding' };
  }
  if (
    Number(proofBinding.validReceiptCount || 0) < 0 ||
    Number(proofBinding.receiptCount || 0) < 0 ||
    (proofBinding.receiptCount !== undefined && Number(proofBinding.validReceiptCount || 0) > Number(proofBinding.receiptCount || 0))
  ) {
    return { ok: false, reason: 'proof valid receipt count exceeds receipt count' };
  }
  if (
    Number(txindexBinding.bitcoinProofReadyCount || 0) < 0 ||
    Number(txindexBinding.claimCount || 0) < 0 ||
    txindexBinding.bitcoinProofReadyCount > txindexBinding.claimCount
  ) {
    return { ok: false, reason: 'txindex proof-ready count exceeds claim count' };
  }
  return { ok: true };
}

module.exports = {
  normalizeDocument,
  buildNamespaceRoot,
  buildGlobalStateCheckpoint,
  buildTransitionReceiptFromTraceStep,
  buildAggregatedBatchCheckpoint,
  verifyAggregatedBatchCheckpoint,
  summarizeTlStateSource,
  summarizeReplayWindow,
  summarizeAggregatedBatchBinding,
  summarizeTxindexManifest,
  buildTlStateBootstrapCheckpoint,
  verifyTlStateBootstrapCheckpoint
};
