'use strict';

const assert = require('assert');
const {
  buildDemoInitialState,
  buildTradeLayerTx12RedeemManagedPayload,
  applyTradeLayerRedeemManagedTransition,
  buildRaitoOpReturnInclusionReceipt,
  sha256Hex
} = require('../src');
const {
  buildRbtcRedeemDlcSettlementBundle,
  verifyRbtcRedeemDlcSettlementBundle
} = require('../src/rbtc_dlc_zk_settlement');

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
  return {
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
    }
  };
}

test('rBTC redeem DLC settlement bundle verifies', () => {
  const bundle = buildRbtcRedeemDlcSettlementBundle(buildFixture());
  assert.deepStrictEqual(verifyRbtcRedeemDlcSettlementBundle(bundle), { ok: true });
  assert.strictEqual(bundle.claim.claimCore.publicInputs.rbtcPropertyId, 9);
  assert.strictEqual(bundle.claim.claimCore.publicInputs.btcPayoutTotalSats, '100000');
  assert.strictEqual(bundle.challenge.slashable, true);
});

test('rBTC redeem settlement rejects wrong BTC payout amount', () => {
  const fixture = buildFixture();
  fixture.btcPayoutTx.outputs[0].satoshis = 99999;
  assert.throws(
    () => buildRbtcRedeemDlcSettlementBundle(fixture),
    /missing BTC payout/
  );
});

test('rBTC redeem settlement detects wrong observed payout root', () => {
  const bundle = buildRbtcRedeemDlcSettlementBundle(buildFixture());
  const bad = JSON.parse(JSON.stringify(bundle));
  bad.claim.claimCore.publicInputs.observedPayoutRoot = sha256Hex('wrong-payout-root');
  bad.claim.claimId = require('../src/hash_utils').hashCanonical(bad.claim.claimCore);
  bad.bundleCore.claimId = bad.claim.claimId;
  bad.bundleId = require('../src/hash_utils').hashCanonical(bad.bundleCore);
  const result = verifyRbtcRedeemDlcSettlementBundle(bad);
  assert.strictEqual(result.ok, false);
  assert.strictEqual(result.reason, 'observed payout root mismatch');
});
