#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const {
  buildDemoInitialState,
  buildTradeLayerTx12RedeemManagedPayload,
  applyTradeLayerRedeemManagedTransition,
  buildRaitoOpReturnInclusionReceipt,
  sha256Hex
} = require('../src');
const {
  buildRbtcRedeemDlcSettlementBundle,
  verifyRbtcRedeemDlcSettlementBundle,
  writeRbtcRedeemDlcSettlementBundle
} = require('../src/rbtc_dlc_zk_settlement');

const OUT = path.join(__dirname, '..', 'artifacts', 'rbtc_dlc_zk', 'rbtc_dlc_zk_settlement_latest.json');
const DOC = path.join(__dirname, '..', 'docs', 'RBTC_DLC_ZK_SETTLEMENT.md');

function buildDemoBundle() {
  const state = buildDemoInitialState();
  state.properties[9] = {
    propertyId: 9,
    ticker: 'rBTC',
    active: true,
    managed: true,
    divisible: true,
    totalSupplyUnits: '200000'
  };
  state.balances.tb1qrtbcredeemer0000000000000000000000000 = { 9: '125000' };
  const payloadText = buildTradeLayerTx12RedeemManagedPayload({
    propertyId: 9,
    amountDestroyedUnits: '100000',
    dlcTemplateId: 'dlc-bitvm-rbtc-template-v1',
    dlcContractId: 'dlc-rbtc-redeem-1',
    settlementState: 'oracle-selected-happy-path'
  });
  const redeemTransition = applyTradeLayerRedeemManagedTransition(state, {
    sender: 'tb1qrtbcredeemer0000000000000000000000000',
    payloadText,
    inclusionReceipt: buildRaitoOpReturnInclusionReceipt({
      payloadText,
      txid: sha256Hex('rbtc-redeem-tx12'),
      blockHeight: 800001,
      vout: 0
    })
  });

  return buildRbtcRedeemDlcSettlementBundle({
    redeemTransition,
    btcPayoutTx: {
      txid: sha256Hex('btc-payout-rbtc-redeem'),
      outputs: [
        {
          vout: 0,
          address: 'tb1qrtbcredeemer0000000000000000000000000',
          satoshis: 100000
        },
        {
          vout: 1,
          address: 'tb1qchange000000000000000000000000000000',
          satoshis: 9000
        }
      ]
    },
    expectedPayouts: [
      {
        role: 'rbtc-redeemer',
        address: 'tb1qrtbcredeemer0000000000000000000000000',
        sats: 100000
      }
    ],
    escrowManifest: {
      manifestId: sha256Hex('dlc-bitvm-rbtc-template-v1'),
      dlcContractId: 'dlc-rbtc-redeem-1',
      selectedEscrowPath: 'dlc_bitvm_happy_settlement'
    },
    challengeObservedPayoutRoot: sha256Hex('wrong-rbtc-payout-root')
  });
}

function writeDoc(bundle, verification) {
  const input = bundle.claim.claimCore.publicInputs;
  const lines = [
    '# rBTC DLC ZK Settlement',
    '',
    'This artifact binds a TradeLayer tx12 managed-token redeem to a Bitcoin payout transaction and a DLC/BitVM escrow settlement path.',
    '',
    `- Verification: ${verification.ok ? 'ok' : verification.reason}`,
    `- Bundle ID: \`${bundle.bundleId}\``,
    `- Claim ID: \`${bundle.claim.claimId}\``,
    `- Receipt ID: \`${bundle.receipt.receiptId}\``,
    `- Challenge ID: \`${bundle.challenge.challengeId}\``,
    `- Proof type: \`${bundle.receipt.receiptCore.proofType}\``,
    `- tx12 transition: \`${input.tx12TransitionId}\``,
    `- rBTC property: \`${input.rbtcPropertyId}\``,
    `- Redeemer: \`${input.redeemerAddress}\``,
    `- Redeemed units: \`${input.redeemAmountUnits}\``,
    `- BTC payout txid: \`${input.btcPayoutTxid}\``,
    `- BTC payout root: \`${input.btcPayoutOutputRoot}\``,
    `- Expected payout root: \`${input.expectedPayoutRoot}\``,
    `- Escrow manifest: \`${input.escrowManifestId}\``,
    `- Selected path: \`${input.selectedEscrowPath}\``,
    '',
    'Boundary: v1 proves a bounded tx12 redeem transition plus the BTC payout-output commitment and DLC/BitVM escrow-root binding. Raito/SPV inclusion and remote STWO proof files can replace the deterministic local receipt without changing these public inputs.',
    ''
  ];
  fs.mkdirSync(path.dirname(DOC), { recursive: true });
  fs.writeFileSync(DOC, `${lines.join('\n')}\n`, 'utf8');
}

function main() {
  const bundle = buildDemoBundle();
  const verification = verifyRbtcRedeemDlcSettlementBundle(bundle);
  writeRbtcRedeemDlcSettlementBundle(bundle, OUT);
  writeDoc(bundle, verification);
  console.log(`rBTC DLC ZK settlement artifact: ${OUT}`);
  console.log(`docs: ${DOC}`);
  console.log(`verification=${verification.ok ? 'ok' : verification.reason}`);
  console.log(`bundleId=${bundle.bundleId}`);
  if (!verification.ok) process.exitCode = 1;
}

if (require.main === module) main();

module.exports = {
  buildDemoBundle
};
