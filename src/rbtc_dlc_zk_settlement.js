'use strict';

const fs = require('fs');
const path = require('path');
const { canonicalStringify, hashCanonical, sha256Hex } = require('./hash_utils');

const PROOF_TYPE = 'stwo-cairo-rbtc-redeem-dlc-settlement-v1';
const CAIRO_PROGRAM = 'tradelayer_rbtc_redeem_dlc_settlement_v1';
const VERIFIER_ID = 'tlzk_rust_wasm_v0';

function normalizePositiveBigInt(value, fieldName) {
  const parsed = BigInt(String(value ?? '0'));
  if (parsed <= 0n) throw new Error(`${fieldName} must be positive`);
  return parsed;
}

function normalizeHex32(value, fieldName) {
  const text = String(value || '').trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(text)) throw new Error(`${fieldName} must be a 32-byte hex string`);
  return text;
}

function normalizePayout(output = {}, index = 0) {
  const address = String(output.address || '').trim();
  const scriptPubKey = String(output.scriptPubKey || output.scriptPubKeyHex || '').trim().toLowerCase();
  const sats = normalizePositiveBigInt(output.sats ?? output.satoshis, `payout ${index} sats`);
  if (!address && !scriptPubKey) throw new Error(`payout ${index} requires address or scriptPubKey`);
  return {
    role: String(output.role || `redeem-payout-${index}`),
    address,
    scriptPubKey,
    sats: sats.toString()
  };
}

function normalizeBtcOutput(output = {}, index = 0) {
  const vout = Number(output.vout ?? output.n ?? index);
  if (!Number.isSafeInteger(vout) || vout < 0) throw new Error(`btc output ${index} has invalid vout`);
  const address = String(output.address || output.scriptPubKey?.address || '').trim();
  const scriptPubKey = String(output.scriptPubKeyHex || output.scriptPubKey?.hex || '').trim().toLowerCase();
  const sats = normalizePositiveBigInt(output.sats ?? output.satoshis ?? output.valueSats, `btc output ${index} sats`);
  if (!address && !scriptPubKey) throw new Error(`btc output ${index} requires address or scriptPubKey`);
  return { vout, address, scriptPubKey, sats: sats.toString() };
}

function payoutMatchesOutput(payout, output) {
  if (payout.sats !== output.sats) return false;
  if (payout.address && output.address && payout.address !== output.address) return false;
  if (payout.scriptPubKey && output.scriptPubKey && payout.scriptPubKey !== output.scriptPubKey) return false;
  const addressOk = Boolean(payout.address && output.address && payout.address === output.address);
  const scriptOk = Boolean(payout.scriptPubKey && output.scriptPubKey && payout.scriptPubKey === output.scriptPubKey);
  return addressOk || scriptOk;
}

function sumSats(rows) {
  return rows.reduce((sum, row) => sum + BigInt(row.sats), 0n);
}

function buildPayoutRoot(rows) {
  return hashCanonical(rows.map(row => ({
    role: row.role || null,
    address: row.address || '',
    scriptPubKey: row.scriptPubKey || '',
    sats: String(row.sats)
  })));
}

function buildBtcOutputRoot(rows) {
  return hashCanonical(rows.map(row => ({
    vout: row.vout,
    address: row.address || '',
    scriptPubKey: row.scriptPubKey || '',
    sats: String(row.sats)
  })));
}

function buildRbtcRedeemDlcSettlementClaim(options = {}) {
  const transition = options.redeemTransition;
  if (!transition || transition.kind !== 'tlzk_transition') throw new Error('redeemTransition is required');
  const core = transition.transitionCore || {};
  if (core.protocol !== 'tlzk_tradelayer_tx12_redeem_managed_transition') {
    throw new Error('redeemTransition must be a tx12 managed-token redeem transition');
  }

  const scale = normalizePositiveBigInt(options.btcRedeemScale || options.rbtcRedeemScale || 1n, 'btcRedeemScale');
  const redeemAmountUnits = normalizePositiveBigInt(core.amountUnits, 'redeem amount');
  if (redeemAmountUnits % scale !== 0n) throw new Error('redeem amount is not divisible by btcRedeemScale');
  const requiredPayoutSats = redeemAmountUnits / scale;

  const btcTx = options.btcPayoutTx || {};
  const btcOutputs = (btcTx.outputs || btcTx.vout || []).map(normalizeBtcOutput);
  if (!btcOutputs.length) throw new Error('btcPayoutTx requires outputs');
  const seenVouts = new Set();
  for (const output of btcOutputs) {
    if (seenVouts.has(output.vout)) {
      throw new Error(`duplicate btc output vout ${output.vout}`);
    }
    seenVouts.add(output.vout);
  }
  const expectedPayouts = (options.expectedPayouts || []).map(normalizePayout);
  if (!expectedPayouts.length) throw new Error('expectedPayouts are required');
  const usedOutputIndices = new Set();
  const matchedOutputs = expectedPayouts.map((payout) => {
    const outputIdx = btcOutputs.findIndex(
      (candidate, idx) => !usedOutputIndices.has(idx) && payoutMatchesOutput(payout, candidate)
    );
    if (outputIdx < 0) throw new Error(`missing BTC payout for ${payout.address || payout.scriptPubKey}`);
    usedOutputIndices.add(outputIdx);
    return btcOutputs[outputIdx];
  });

  const payoutTotal = sumSats(expectedPayouts);
  if (payoutTotal !== requiredPayoutSats) {
    throw new Error(`expected payout total ${payoutTotal} does not equal redeemed sats ${requiredPayoutSats}`);
  }

  const expectedPayoutRoot = buildPayoutRoot(expectedPayouts);
  const observedPayoutRoot = buildPayoutRoot(matchedOutputs.map((output, index) => ({
    ...expectedPayouts[index],
    sats: output.sats
  })));
  const btcPayoutOutputRoot = buildBtcOutputRoot(matchedOutputs);
  const txid = String(btcTx.txid || core.txid || '').toLowerCase();
  if (!txid) throw new Error('btcPayoutTx.txid is required');

  const escrowManifest = options.escrowManifest || {};
  const escrowManifestId = String(
    escrowManifest.manifestId ||
    escrowManifest.escrowManifestId ||
    hashCanonical(escrowManifest)
  );
  const selectedEscrowPath = String(options.selectedEscrowPath || escrowManifest.selectedEscrowPath || 'dlc_bitvm_happy_settlement');
  const raitoClaims = options.raitoClaims || [transition.inclusionReceipt].filter(Boolean);
  const raitoOpReturnClaimRoot = hashCanonical(raitoClaims.map(claim => claim.receiptId || claim.claimId || claim));
  const btcPayoutInclusionClaimRoot = hashCanonical(options.btcPayoutInclusionClaims || [{
    txid,
    outputRoot: btcPayoutOutputRoot,
    proofBoundary: 'raito-spv-btc-payout-inclusion'
  }]);

  const publicInputs = {
    oldStateRoot: normalizeHex32(core.oldStateRoot, 'oldStateRoot'),
    newStateRoot: normalizeHex32(core.newStateRoot, 'newStateRoot'),
    tx12TransitionId: normalizeHex32(transition.transitionId, 'tx12TransitionId'),
    tx12PayloadHash: normalizeHex32(core.payloadHash, 'tx12PayloadHash'),
    rbtcPropertyId: Number(core.propertyId),
    redeemerAddress: String(core.sender || ''),
    redeemAmountUnits: redeemAmountUnits.toString(),
    btcRedeemScale: scale.toString(),
    dlcTemplateId: String(core.dlcTemplateId || ''),
    dlcContractId: String(core.dlcContractId || ''),
    settlementState: String(core.settlementState || ''),
    btcPayoutTxid: txid,
    btcPayoutOutputRoot,
    btcPayoutTotalSats: payoutTotal.toString(),
    escrowManifestId,
    selectedEscrowPath,
    expectedPayoutRoot,
    observedPayoutRoot,
    raitoOpReturnClaimRoot,
    btcPayoutInclusionClaimRoot
  };
  const proofBindingCommitment = hashCanonical({
    proofType: PROOF_TYPE,
    cairoProgram: CAIRO_PROGRAM,
    publicInputs
  });
  const claimCore = {
    version: 1,
    protocol: 'tlzk_rbtc_redeem_dlc_settlement_claim',
    proofType: PROOF_TYPE,
    cairoProgram: CAIRO_PROGRAM,
    verifierId: VERIFIER_ID,
    publicInputs: {
      ...publicInputs,
      proofBindingCommitment
    },
    witnessRoot: hashCanonical({
      touchedDbWitnesses: transition.touchedDbWitnesses || [],
      expectedPayouts,
      matchedOutputs,
      escrowManifest
    })
  };

  return {
    kind: 'tlzk_rbtc_redeem_dlc_settlement_claim',
    claimId: hashCanonical(claimCore),
    claimCore,
    expectedPayouts,
    matchedOutputs,
    btcPayoutTx: btcTx,
    redeemTransition: {
      transitionId: transition.transitionId,
      transitionCore: transition.transitionCore
    }
  };
}

function buildRbtcRedeemDlcProofReceipt(claim, options = {}) {
  if (!claim || claim.kind !== 'tlzk_rbtc_redeem_dlc_settlement_claim') throw new Error('claim is required');
  const proofBytes = canonicalStringify({
    proofType: claim.claimCore.proofType,
    cairoProgram: claim.claimCore.cairoProgram,
    claimId: claim.claimId,
    publicInputHash: hashCanonical(claim.claimCore.publicInputs)
  });
  const proofHash = options.proofHash || sha256Hex(proofBytes);
  const receiptCore = {
    version: 1,
    protocol: 'tlzk_rbtc_redeem_dlc_settlement_receipt',
    proofType: claim.claimCore.proofType,
    verifierId: claim.claimCore.verifierId,
    cairoProgram: claim.claimCore.cairoProgram,
    claimId: claim.claimId,
    publicInputHash: hashCanonical(claim.claimCore.publicInputs),
    witnessRoot: claim.claimCore.witnessRoot,
    proofHash,
    programHash: options.programHash || sha256Hex(claim.claimCore.cairoProgram),
    status: options.status || 'accepted-local-full-kernel-claim',
    remote: {
      host: options.remoteHost || 'snacksack',
      proofPath: options.proofPath || null
    },
    ok: options.ok !== false
  };
  return {
    kind: 'tlzk_rbtc_redeem_dlc_settlement_receipt',
    receiptId: hashCanonical(receiptCore),
    receiptCore
  };
}

function buildRbtcRedeemDlcChallenge(claim, options = {}) {
  if (!claim || claim.kind !== 'tlzk_rbtc_redeem_dlc_settlement_claim') throw new Error('claim is required');
  const observedPayoutRoot = options.observedPayoutRoot || sha256Hex(`bad:${claim.claimId}`);
  const expectedPayoutRoot = claim.claimCore.publicInputs.expectedPayoutRoot;
  const violations = [];
  if (observedPayoutRoot !== expectedPayoutRoot) violations.push('wrong_payout_root');
  const challengeCore = {
    version: 1,
    protocol: 'tlzk_rbtc_redeem_dlc_settlement_challenge',
    claimId: claim.claimId,
    expectedPayoutRoot,
    observedPayoutRoot,
    violations
  };
  return {
    kind: 'tlzk_rbtc_redeem_dlc_settlement_challenge',
    challengeId: hashCanonical(challengeCore),
    challengeCore,
    slashable: violations.length > 0
  };
}

function verifyRbtcRedeemDlcSettlementBundle(bundle) {
  try {
    if (!bundle || bundle.kind !== 'tlzk_rbtc_redeem_dlc_settlement_bundle') {
      return { ok: false, reason: 'wrong rBTC settlement bundle kind' };
    }
    const claim = bundle.claim;
    if (!claim || claim.kind !== 'tlzk_rbtc_redeem_dlc_settlement_claim') {
      return { ok: false, reason: 'wrong rBTC settlement claim kind' };
    }
    if (!claim.claimCore || claim.claimId !== hashCanonical(claim.claimCore)) {
      return { ok: false, reason: 'claim id mismatch' };
    }
    if (claim.claimCore.protocol !== 'tlzk_rbtc_redeem_dlc_settlement_claim') {
      return { ok: false, reason: 'wrong rBTC settlement claim protocol' };
    }
    const publicInputs = claim.claimCore.publicInputs || {};
    if (!publicInputs.expectedPayoutRoot || !publicInputs.observedPayoutRoot) {
      return { ok: false, reason: 'missing payout roots' };
    }
    if (publicInputs.expectedPayoutRoot !== publicInputs.observedPayoutRoot) {
      return { ok: false, reason: 'observed payout root mismatch' };
    }

    const { proofBindingCommitment, ...unboundPublicInputs } = publicInputs;
    const expectedBinding = hashCanonical({
      proofType: claim.claimCore.proofType,
      cairoProgram: claim.claimCore.cairoProgram,
      publicInputs: unboundPublicInputs
    });
    if (!proofBindingCommitment || proofBindingCommitment !== expectedBinding) {
      return { ok: false, reason: 'proof binding commitment mismatch' };
    }

    const redeemAmountUnits = normalizePositiveBigInt(publicInputs.redeemAmountUnits, 'redeemAmountUnits');
    const scale = normalizePositiveBigInt(publicInputs.btcRedeemScale, 'btcRedeemScale');
    if (redeemAmountUnits % scale !== 0n) {
      return { ok: false, reason: 'redeem amount not divisible by btcRedeemScale' };
    }
    const totalSats = normalizePositiveBigInt(publicInputs.btcPayoutTotalSats, 'btcPayoutTotalSats');
    if (totalSats !== redeemAmountUnits / scale) {
      return { ok: false, reason: 'btc payout total does not match redeemed amount' };
    }

    if (Array.isArray(claim.expectedPayouts) || Array.isArray(claim.matchedOutputs)) {
      if (!Array.isArray(claim.expectedPayouts) || !Array.isArray(claim.matchedOutputs)) {
        return { ok: false, reason: 'incomplete payout arrays in claim' };
      }
      if (claim.expectedPayouts.length === 0 || claim.expectedPayouts.length !== claim.matchedOutputs.length) {
        return { ok: false, reason: 'payout and matched output count mismatch' };
      }
      const seenMatchedVouts = new Set();
      for (let i = 0; i < claim.expectedPayouts.length; i += 1) {
        const payout = normalizePayout(claim.expectedPayouts[i], i);
        const output = normalizeBtcOutput(claim.matchedOutputs[i], i);
        if (seenMatchedVouts.has(output.vout)) {
          return { ok: false, reason: 'duplicate matched BTC output vout' };
        }
        seenMatchedVouts.add(output.vout);
        if (!payoutMatchesOutput(payout, output)) {
          return { ok: false, reason: `matched output ${i} does not satisfy expected payout` };
        }
      }
      if (buildPayoutRoot(claim.expectedPayouts) !== publicInputs.expectedPayoutRoot) {
        return { ok: false, reason: 'expected payout root does not match expectedPayouts' };
      }
      if (buildBtcOutputRoot(claim.matchedOutputs) !== publicInputs.btcPayoutOutputRoot) {
        return { ok: false, reason: 'btc payout output root mismatch' };
      }
      if (sumSats(claim.matchedOutputs) !== totalSats) {
        return { ok: false, reason: 'matched output sum does not match btcPayoutTotalSats' };
      }
    }

    const receipt = bundle.receipt;
    if (!receipt || receipt.kind !== 'tlzk_rbtc_redeem_dlc_settlement_receipt') {
      return { ok: false, reason: 'wrong rBTC settlement receipt kind' };
    }
    if (!receipt.receiptCore || receipt.receiptId !== hashCanonical(receipt.receiptCore)) {
      return { ok: false, reason: 'receipt id mismatch' };
    }
    const rc = receipt.receiptCore;
    if (rc.protocol !== 'tlzk_rbtc_redeem_dlc_settlement_receipt') {
      return { ok: false, reason: 'wrong rBTC settlement receipt protocol' };
    }
    if (rc.claimId !== claim.claimId) return { ok: false, reason: 'receipt claim mismatch' };
    if (rc.ok !== true) return { ok: false, reason: 'receipt is not ok' };
    if (!rc.proofHash || !rc.programHash) return { ok: false, reason: 'receipt missing proof or program hash' };
    if (rc.proofType !== claim.claimCore.proofType) return { ok: false, reason: 'receipt proof type mismatch' };
    if (rc.verifierId !== claim.claimCore.verifierId) return { ok: false, reason: 'receipt verifier mismatch' };
    if (rc.cairoProgram !== claim.claimCore.cairoProgram) return { ok: false, reason: 'receipt cairo program mismatch' };
    if (rc.publicInputHash !== hashCanonical(claim.claimCore.publicInputs)) {
      return { ok: false, reason: 'receipt public input hash mismatch' };
    }
    if (rc.witnessRoot !== claim.claimCore.witnessRoot) {
      return { ok: false, reason: 'receipt witness root mismatch' };
    }

    if (bundle.challenge) {
      if (bundle.challenge.kind !== 'tlzk_rbtc_redeem_dlc_settlement_challenge') {
        return { ok: false, reason: 'wrong challenge kind' };
      }
      if (!bundle.challenge.challengeCore || bundle.challenge.challengeId !== hashCanonical(bundle.challenge.challengeCore)) {
        return { ok: false, reason: 'challenge id mismatch' };
      }
      if (bundle.challenge.challengeCore.claimId !== claim.claimId) {
        return { ok: false, reason: 'challenge claim mismatch' };
      }
      if (!bundle.challenge.slashable) return { ok: false, reason: 'demo challenge should be slashable' };
    }
    const bundleCore = {
      claimId: claim.claimId,
      receiptId: receipt.receiptId,
      challengeId: bundle.challenge?.challengeId || null
    };
    const expectedBundleId = hashCanonical(bundleCore);
    if (bundle.bundleId !== expectedBundleId || hashCanonical(bundle.bundleCore) !== expectedBundleId) {
      return { ok: false, reason: 'bundle id mismatch' };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, reason: err.message };
  }
}

function buildRbtcRedeemDlcSettlementBundle(options = {}) {
  const claim = options.claim || buildRbtcRedeemDlcSettlementClaim(options);
  const receipt = options.receipt || buildRbtcRedeemDlcProofReceipt(claim, options);
  const challenge = options.challenge || buildRbtcRedeemDlcChallenge(claim, {
    observedPayoutRoot: options.challengeObservedPayoutRoot
  });
  const bundleCore = {
    claimId: claim.claimId,
    receiptId: receipt.receiptId,
    challengeId: challenge.challengeId
  };
  return {
    kind: 'tlzk_rbtc_redeem_dlc_settlement_bundle',
    bundleId: hashCanonical(bundleCore),
    bundleCore,
    claim,
    receipt,
    challenge
  };
}

function writeRbtcRedeemDlcSettlementBundle(bundle, outPath) {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, `${JSON.stringify(bundle, null, 2)}\n`, 'utf8');
  return outPath;
}

module.exports = {
  PROOF_TYPE,
  CAIRO_PROGRAM,
  VERIFIER_ID,
  buildPayoutRoot,
  buildBtcOutputRoot,
  buildRbtcRedeemDlcSettlementClaim,
  buildRbtcRedeemDlcProofReceipt,
  buildRbtcRedeemDlcChallenge,
  buildRbtcRedeemDlcSettlementBundle,
  verifyRbtcRedeemDlcSettlementBundle,
  writeRbtcRedeemDlcSettlementBundle
};
