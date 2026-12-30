'use strict';

const assert = require('assert');
const {
  buildDemoInitialState,
  buildDemoCheckpoint,
  buildTradeLayerCairoStateRoot,
  buildTradeLayerTx0ActivationPayload,
  buildTradeLayerTx1TokenIssuePayload,
  buildTradeLayerTx2SendPayload,
  buildTradeLayerTx3UtxoTradePayload,
  buildTradeLayerTx4CommitPayload,
  buildTradeLayerTx5TokenTradePayload,
  buildTradeLayerTx6CancelOrderPayload,
  buildTradeLayerTx7CreateWhitelistPayload,
  buildTradeLayerTx8UpdateAdminPayload,
  buildTradeLayerTx9AttestationPayload,
  buildTradeLayerTx10AmmPoolPayload,
  buildTradeLayerTx11GrantManagedPayload,
  buildTradeLayerTx12RedeemManagedPayload,
  buildTradeLayerTx13CreateOraclePayload,
  buildTradeLayerTx15CloseOraclePayload,
  buildTradeLayerTx16CreateContractPayload,
  buildTradeLayerTx17ExerciseDerivativePayload,
  buildTradeLayerTx18TradeContractOnchainPayload,
  buildTradeLayerTx19TradeContractChannelPayload,
  buildTradeLayerTx20TradeTokensChannelPayload,
  buildTradeLayerTx21WithdrawalPayload,
  buildTradeLayerTx22TransferPayload,
  buildTradeLayerTx23ChannelPnlPayload,
  buildTradeLayerTx30StateRelayPayload,
  buildTradeLayerTx33ColoredCoinPayload,
  encodeTradeLayerPublishOracleData,
  buildRaitoOpReturnInclusionReceipt,
  applyTradeLayerActivationTransition,
  applyTradeLayerTokenIssueTransition,
  applyTradeLayerSendTransition,
  applyTradeLayerUtxoTradeTransition,
  applyTradeLayerCommitTransition,
  applyTradeLayerTokenForTokenTransition,
  applyTradeLayerCancelOrderTransition,
  applyTradeLayerCreateWhitelistTransition,
  applyTradeLayerUpdateAdminTransition,
  applyTradeLayerAttestationTransition,
  applyTradeLayerAmmPoolTransition,
  applyTradeLayerGrantManagedTransition,
  applyTradeLayerRedeemManagedTransition,
  applyTradeLayerCreateOracleTransition,
  applyTradeLayerCloseOracleTransition,
  applyTradeLayerCreateContractTransition,
  applyTradeLayerExerciseDerivativeTransition,
  applyTradeLayerTradeContractOnchainTransition,
  applyTradeLayerTradeContractChannelTransition,
  applyTradeLayerTradeTokensChannelTransition,
  applyTradeLayerWithdrawalTransition,
  applyTradeLayerTransferTransition,
  applyTradeLayerChannelPnlTransition,
  applyTradeLayerStateRelayTransition,
  applyTradeLayerColoredCoinTransition,
  applyTradeLayerOraclePublishTransition,
  verifyTradeLayerCairoBatchCheckpoint,
  buildCairoReplayTraceFromCheckpoint,
  replayTradeLayerCairoEngine,
  verifyCairoReplayTrace,
  MAX_TRADELAYER_TX_TYPE,
  priceToScaledInt
} = require('../src');

function test(name, fn) {
  try {
    fn();
    console.log(`ok - ${name}`);
  } catch (e) {
    console.error(`not ok - ${name}`);
    throw e;
  }
}

test('state roots are deterministic across object insertion order', () => {
  const a = buildDemoInitialState();
  const b = {
    adminAddress: a.adminAddress,
    oracles: a.oracles,
    balances: {
      tb1qtlzkbuyer000000000000000000000000000000: { 1: '0' },
      tb1qtlzkdlcaddress000000000000000000000000: { 1: '0' },
      tb1qtlzkfunder0000000000000000000000000000: { 1: '100000000' },
      tb1qtlzkspotmaker000000000000000000000000: { 1: '2000000' },
      tb1qtlzkspottaker000000000000000000000000: { 5: '4500000000' },
      tb1qtlzkissuer00000000000000000000000000: { 5: '500000000' },
      tb1qtlzkcontractlong000000000000000000000: { 5: '1000000000' },
      tb1qtlzkcontractshort00000000000000000000: { 5: '1000000000' },
      tb1qtlzktapowner0000000000000000000000000: { 1: '3000000' }
    },
    channels: {
      tb1qtlzkchannel00000000000000000000000000: {
        commitAddressA: 'tb1qtlzkchannelpartyA0000000000000000000',
        commitAddressB: 'tb1qtlzkchannelpartyB0000000000000000000',
        A: { 1: '5000000', 5: '10000' },
        B: { 5: '2000' }
      }
    },
    coloredCoins: {},
    orderBooks: a.orderBooks,
    whitelists: {},
    attestations: {},
    ammPools: {},
    marginMaps: {},
    tradeHistory: {},
    withdrawalQueue: {},
    contracts: a.contracts,
    bitvmRoutes: {},
    feeCache: {},
    properties: a.properties,
    activations: {
      tx0_activate_tradelayer: { activatedAt: 1, active: true },
      tx1_token_issue: { activatedAt: 1, active: true },
      tx14_oracle_publish: { activatedAt: 1, active: true },
      tx23_settle_channel_pnl: { activatedAt: 1, active: true },
      tx30_state_oracle_relay: { activatedAt: 1, active: true },
      tx33_colored_coin: { activatedAt: 1, active: true },
      tx5_onchain_token_for_token: { activatedAt: 1, active: true },
      tx6_cancel_order: { activatedAt: 1, active: true },
      tx7_create_whitelist: { activatedAt: 1, active: true },
      tx8_update_admin: { activatedAt: 1, active: true },
      tx9_attestation: { activatedAt: 1, active: true },
      tx10_amm_pool: { activatedAt: 1, active: true },
      tx11_grant_managed_token: { activatedAt: 1, active: true },
      tx12_redeem_managed_token: { activatedAt: 1, active: true },
      tx13_create_oracle: { activatedAt: 1, active: true },
      tx15_close_oracle: { activatedAt: 1, active: true },
      tx16_create_contract_series: { activatedAt: 1, active: true },
      tx17_exercise_derivative: { activatedAt: 1, active: true },
      tx18_trade_contract_onchain: { activatedAt: 1, active: true },
      tx19_trade_contract_channel: { activatedAt: 1, active: true },
      tx20_trade_tokens_channel: { activatedAt: 1, active: true },
      tx21_withdrawal: { activatedAt: 1, active: true },
      tx22_transfer: { activatedAt: 1, active: true },
      tx4_commit_token: { activatedAt: 1, active: true },
      tx3_trade_token_for_utxo: { activatedAt: 1, active: true },
      tx2_send: { activatedAt: 1, active: true }
    },
    txOrdinal: 0,
    height: 132900,
    version: 1
  };
  assert.strictEqual(buildTradeLayerCairoStateRoot(a).stateRoot, buildTradeLayerCairoStateRoot(b).stateRoot);
});

test('tx0 activation marks requested transaction types active from admin', () => {
  const state = buildDemoInitialState();
  delete state.activations.tx4_commit_token;
  const payloadText = buildTradeLayerTx0ActivationPayload({
    txTypesToActivate: [4],
    codeHash: 'abcd1234'
  });
  const transition = applyTradeLayerActivationTransition(state, {
    sender: 'tb1qtlzkadmin0000000000000000000000000000',
    payloadText,
    inclusionReceipt: buildRaitoOpReturnInclusionReceipt({ payloadText, blockHeight: 132900 })
  });
  assert.strictEqual(transition.nextState.activations.tx4_commit_token.active, true);
  assert.strictEqual(transition.nextState.activations.tx4_commit_token.txType, 4);
  assert.strictEqual(transition.transitionCore.activationKeys[0], 'tx4_commit_token');
});

test('tx1 token issue creates a property and credits issuer supply', () => {
  const state = buildDemoInitialState();
  const payloadText = buildTradeLayerTx1TokenIssuePayload({
    initialAmountUnits: 500000000n,
    ticker: 'tlFEE',
    whitelists: [0],
    managed: false,
    backupAddress: 'tb1qtlzkadmin0000000000000000000000000000'
  });
  const transition = applyTradeLayerTokenIssueTransition(state, {
    sender: 'tb1qtlzkissuer00000000000000000000000000',
    propertyId: 6,
    payloadText,
    inclusionReceipt: buildRaitoOpReturnInclusionReceipt({ payloadText, blockHeight: 132900 })
  });
  assert.strictEqual(transition.nextState.properties[6].ticker, 'tlFEE');
  assert.strictEqual(transition.nextState.properties[6].totalSupplyUnits, '500000000');
  assert.strictEqual(transition.nextState.balances.tb1qtlzkissuer00000000000000000000000000[6], '500000000');
});

test('tx2 send debits sender, credits recipient, and preserves supply', () => {
  const state = buildDemoInitialState();
  const payloadText = buildTradeLayerTx2SendPayload({
    propertyId: 1,
    amountUnits: 25000000n,
    recipient: 'tb1qtlzkdlcaddress000000000000000000000000'
  });
  const transition = applyTradeLayerSendTransition(state, {
    sender: 'tb1qtlzkfunder0000000000000000000000000000',
    payloadText,
    inclusionReceipt: buildRaitoOpReturnInclusionReceipt({ payloadText, blockHeight: 132901 })
  });
  assert.strictEqual(transition.nextState.balances.tb1qtlzkfunder0000000000000000000000000000[1], '75000000');
  assert.strictEqual(transition.nextState.balances.tb1qtlzkdlcaddress000000000000000000000000[1], '25000000');
  const total =
    BigInt(transition.nextState.balances.tb1qtlzkfunder0000000000000000000000000000[1]) +
    BigInt(transition.nextState.balances.tb1qtlzkdlcaddress000000000000000000000000[1]);
  assert.strictEqual(total.toString(), '100000000');
});

test('tx3 UTXO spot trade debits channel tokens, credits delivery address, and accrues fees', () => {
  const state = buildDemoInitialState();
  const payloadText = buildTradeLayerTx3UtxoTradePayload({
    propertyId: 1,
    amountUnits: 1000000n,
    columnA: true,
    satsExpected: 25000,
    tokenOutput: 0,
    payToAddress: 1
  });
  const transition = applyTradeLayerUtxoTradeTransition(state, {
    sender: 'tb1qtlzkchannel00000000000000000000000000',
    payloadText,
    outputs: [
      { vout: 0, address: 'tb1qtlzkbuyer000000000000000000000000000000', satoshis: 546 },
      { vout: 1, address: 'tb1qtlzkpayment000000000000000000000000000', satoshis: 25000 }
    ],
    inclusionReceipt: buildRaitoOpReturnInclusionReceipt({ payloadText, blockHeight: 132902 })
  });
  assert.strictEqual(transition.nextState.channels.tb1qtlzkchannel00000000000000000000000000.A[1], '4000000');
  assert.strictEqual(transition.nextState.balances.tb1qtlzkbuyer000000000000000000000000000000[1], '999950');
  assert.strictEqual(transition.nextState.feeCache[1], '50');
  assert.strictEqual(transition.transitionCore.satsReceived, 25000);
  assert.strictEqual(transition.transitionCore.paymentBps, 10000);
});

test('tx3 UTXO spot trade rejects payment outputs above the encoded cap', () => {
  const state = buildDemoInitialState();
  const payloadText = buildTradeLayerTx3UtxoTradePayload({
    propertyId: 1,
    amountUnits: 1000000n,
    columnA: true,
    satsExpected: 25000,
    tokenOutput: 0,
    payToAddress: 1
  });
  assert.throws(
    () =>
      applyTradeLayerUtxoTradeTransition(state, {
        sender: 'tb1qtlzkchannel00000000000000000000000000',
        payloadText,
        outputs: [
          { vout: 0, address: 'tb1qtlzkbuyer000000000000000000000000000000', satoshis: 546 },
          { vout: 1, address: 'tb1qtlzkpayment000000000000000000000000000', satoshis: 25001 }
        ],
        inclusionReceipt: buildRaitoOpReturnInclusionReceipt({ payloadText })
      }),
    /exceeds UTXO trade cap/
  );
});

test('tx4 commit debits holder balance and credits channel column', () => {
  const state = buildDemoInitialState();
  const issuePayload = buildTradeLayerTx1TokenIssuePayload({
    initialAmountUnits: 500000000n,
    ticker: 'tlFEE',
    whitelists: [0],
    backupAddress: 'tb1qtlzkadmin0000000000000000000000000000'
  });
  const issued = applyTradeLayerTokenIssueTransition(state, {
    sender: 'tb1qtlzkissuer00000000000000000000000000',
    propertyId: 6,
    payloadText: issuePayload,
    inclusionReceipt: buildRaitoOpReturnInclusionReceipt({ payloadText: issuePayload, blockHeight: 132900 })
  });
  const payloadText = buildTradeLayerTx4CommitPayload({
    propertyId: 6,
    amountUnits: 100000000n,
    channelAddress: 'tb1qtlzkchannel00000000000000000000000000',
    payEnabled: true,
    clearLists: [0]
  });
  const transition = applyTradeLayerCommitTransition(issued.nextState, {
    sender: 'tb1qtlzkissuer00000000000000000000000000',
    payloadText,
    channelAddress: 'tb1qtlzkchannel00000000000000000000000000',
    inclusionReceipt: buildRaitoOpReturnInclusionReceipt({ payloadText, blockHeight: 132902 })
  });
  assert.strictEqual(transition.nextState.balances.tb1qtlzkissuer00000000000000000000000000[6], '400000000');
  assert.strictEqual(transition.nextState.channels.tb1qtlzkchannel00000000000000000000000000.A[6], '100000000');
  assert.strictEqual(transition.transitionCore.column, 'A');
});

test('tx4 commit rejects insufficient holder balance', () => {
  const state = buildDemoInitialState();
  const payloadText = buildTradeLayerTx4CommitPayload({
    propertyId: 1,
    amountUnits: 1n,
    channelAddress: 'tb1qtlzkchannel00000000000000000000000000'
  });
  assert.throws(
    () =>
      applyTradeLayerCommitTransition(state, {
        sender: 'tb1qtlzkissuer00000000000000000000000000',
        payloadText,
        inclusionReceipt: buildRaitoOpReturnInclusionReceipt({ payloadText })
      }),
    /insufficient token balance/
  );
});

test('tx5 token-token spot settlement moves both token legs atomically', () => {
  const state = buildDemoInitialState();
  const payloadText = buildTradeLayerTx5TokenTradePayload({
    propertyIdOffered: 1,
    propertyIdDesired: 5,
    amountOfferedUnits: 1000000n,
    amountExpectedUnits: 2200000000n
  });
  const transition = applyTradeLayerTokenForTokenTransition(state, {
    sender: 'tb1qtlzkspotmaker000000000000000000000000',
    counterparty: 'tb1qtlzkspottaker000000000000000000000000',
    payloadText,
    inclusionReceipt: buildRaitoOpReturnInclusionReceipt({ payloadText, blockHeight: 132903 })
  });
  assert.strictEqual(transition.nextState.balances.tb1qtlzkspotmaker000000000000000000000000[1], '1000000');
  assert.strictEqual(transition.nextState.balances.tb1qtlzkspotmaker000000000000000000000000[5], '2200000000');
  assert.strictEqual(transition.nextState.balances.tb1qtlzkspottaker000000000000000000000000[1], '1000000');
  assert.strictEqual(transition.nextState.balances.tb1qtlzkspottaker000000000000000000000000[5], '2300000000');
  assert.strictEqual(transition.transitionCore.settlementModel, 'bounded_direct_match_receipt');
  assert.strictEqual(transition.transitionCore.priceDesiredPerOfferedScaled, '220000000000');
});

test('tx5 token-token spot settlement rejects insufficient counterparty balance', () => {
  const state = buildDemoInitialState();
  const payloadText = buildTradeLayerTx5TokenTradePayload({
    propertyIdOffered: 1,
    propertyIdDesired: 5,
    amountOfferedUnits: 1000000n,
    amountExpectedUnits: 4500000001n
  });
  assert.throws(
    () =>
      applyTradeLayerTokenForTokenTransition(state, {
        sender: 'tb1qtlzkspotmaker000000000000000000000000',
        counterparty: 'tb1qtlzkspottaker000000000000000000000000',
        payloadText,
        inclusionReceipt: buildRaitoOpReturnInclusionReceipt({ payloadText })
      }),
    /insufficient counterparty balance/
  );
});

test('tx6 cancel order marks a matching open order canceled', () => {
  const state = buildDemoInitialState();
  const orderTxid = Object.keys(state.orderBooks['token::1-5'].orders)[0];
  const payloadText = buildTradeLayerTx6CancelOrderPayload({
    offeredPropertyId: 1,
    desiredPropertyId: 5,
    cancelParams: { txid: orderTxid }
  });
  const transition = applyTradeLayerCancelOrderTransition(state, {
    sender: 'tb1qtlzkspotmaker000000000000000000000000',
    payloadText,
    inclusionReceipt: buildRaitoOpReturnInclusionReceipt({ payloadText, blockHeight: 132903 })
  });
  assert.strictEqual(transition.nextState.orderBooks['token::1-5'].orders[orderTxid].status, 'canceled');
  assert.deepStrictEqual(transition.transitionCore.canceledOrderIds, [orderTxid]);
});

test('tx7 through tx9 create whitelist, update backup, and issue attestation', () => {
  const state = buildDemoInitialState();
  const admin = 'tb1qtlzkadmin0000000000000000000000000000';
  const createPayload = buildTradeLayerTx7CreateWhitelistPayload({
    backupAddress: admin,
    name: 'Demo Clearlist'
  });
  const created = applyTradeLayerCreateWhitelistTransition(state, {
    sender: admin,
    whitelistId: 1,
    payloadText: createPayload,
    inclusionReceipt: buildRaitoOpReturnInclusionReceipt({ payloadText: createPayload, blockHeight: 132903 })
  });
  const updatePayload = buildTradeLayerTx8UpdateAdminPayload({
    newAddress: 'tb1qtlzkwhitelistbackup000000000000000000',
    whitelist: true,
    id: 1,
    updateBackup: true
  });
  const updated = applyTradeLayerUpdateAdminTransition(created.nextState, {
    sender: admin,
    payloadText: updatePayload,
    inclusionReceipt: buildRaitoOpReturnInclusionReceipt({ payloadText: updatePayload, blockHeight: 132904 })
  });
  const attestationPayload = buildTradeLayerTx9AttestationPayload({
    id: 1,
    targetAddress: 'tb1qtlzkattested000000000000000000000000',
    metaData: 'kyc-ok'
  });
  const attested = applyTradeLayerAttestationTransition(updated.nextState, {
    sender: admin,
    payloadText: attestationPayload,
    inclusionReceipt: buildRaitoOpReturnInclusionReceipt({ payloadText: attestationPayload, blockHeight: 132905 })
  });
  assert.strictEqual(attested.nextState.whitelists[1].backupAddress, 'tb1qtlzkwhitelistbackup000000000000000000');
  assert.strictEqual(attested.nextState.whitelists[1].attestationCount, 1);
  assert.strictEqual(attested.nextState.attestations['1:tb1qtlzkattested000000000000000000000000'].active, true);
});

test('tx10 token-token AMM provision debits both tokens and records pool reserves', () => {
  const state = buildDemoInitialState();
  const issuePayload = buildTradeLayerTx1TokenIssuePayload({
    initialAmountUnits: 500000000n,
    ticker: 'tlFEE',
    whitelists: [0],
    managed: true,
    backupAddress: 'tb1qtlzkadmin0000000000000000000000000000'
  });
  const issued = applyTradeLayerTokenIssueTransition(state, {
    sender: 'tb1qtlzkissuer00000000000000000000000000',
    propertyId: 6,
    payloadText: issuePayload,
    inclusionReceipt: buildRaitoOpReturnInclusionReceipt({ payloadText: issuePayload, blockHeight: 132900 })
  });
  const payloadText = buildTradeLayerTx10AmmPoolPayload({
    id: 6,
    amountUnits: 50000000n,
    id2: 5,
    amount2Units: 100000000n
  });
  const transition = applyTradeLayerAmmPoolTransition(issued.nextState, {
    sender: 'tb1qtlzkissuer00000000000000000000000000',
    payloadText,
    inclusionReceipt: buildRaitoOpReturnInclusionReceipt({ payloadText, blockHeight: 132904 })
  });
  assert.strictEqual(transition.nextState.balances.tb1qtlzkissuer00000000000000000000000000[6], '450000000');
  assert.strictEqual(transition.nextState.balances.tb1qtlzkissuer00000000000000000000000000[5], '400000000');
  assert.strictEqual(transition.nextState.ammPools['token::6-5'].reserves[6], '50000000');
  assert.strictEqual(transition.nextState.ammPools['token::6-5'].reserves[5], '100000000');
});

test('tx11 and tx12 grant then redeem managed token supply', () => {
  const state = buildDemoInitialState();
  const issuePayload = buildTradeLayerTx1TokenIssuePayload({
    initialAmountUnits: 500000000n,
    ticker: 'tlFEE',
    whitelists: [0],
    managed: true,
    backupAddress: 'tb1qtlzkadmin0000000000000000000000000000'
  });
  const issued = applyTradeLayerTokenIssueTransition(state, {
    sender: 'tb1qtlzkissuer00000000000000000000000000',
    propertyId: 6,
    payloadText: issuePayload,
    inclusionReceipt: buildRaitoOpReturnInclusionReceipt({ payloadText: issuePayload, blockHeight: 132900 })
  });
  const grantPayload = buildTradeLayerTx11GrantManagedPayload({
    propertyId: 6,
    amountGrantedUnits: 50000000n,
    addressToGrantTo: 'tb1qtlzkmanagedholder00000000000000000000'
  });
  const granted = applyTradeLayerGrantManagedTransition(issued.nextState, {
    sender: 'tb1qtlzkissuer00000000000000000000000000',
    payloadText: grantPayload,
    inclusionReceipt: buildRaitoOpReturnInclusionReceipt({ payloadText: grantPayload, blockHeight: 132904 })
  });
  const redeemPayload = buildTradeLayerTx12RedeemManagedPayload({
    propertyId: 6,
    amountDestroyedUnits: 10000000n
  });
  const redeemed = applyTradeLayerRedeemManagedTransition(granted.nextState, {
    sender: 'tb1qtlzkmanagedholder00000000000000000000',
    payloadText: redeemPayload,
    inclusionReceipt: buildRaitoOpReturnInclusionReceipt({ payloadText: redeemPayload, blockHeight: 132905 })
  });
  assert.strictEqual(redeemed.nextState.balances.tb1qtlzkmanagedholder00000000000000000000[6], '40000000');
  assert.strictEqual(redeemed.nextState.properties[6].totalSupplyUnits, '540000000');
});

test('tx13 created oracle can receive tx14 price data inside the deviation band', () => {
  const state = buildDemoInitialState();
  const publisher = 'tb1qtlzkoracle000000000000000000000000000';
  const createPayload = buildTradeLayerTx13CreateOraclePayload({
    ticker: 'BTCUSD',
    url: 'https://example.test/oracle',
    backupAddress: 'tb1qtlzkadmin0000000000000000000000000000'
  });
  const created = applyTradeLayerCreateOracleTransition(state, {
    sender: publisher,
    oracleId: 2,
    initialPrice: '2200',
    payloadText: createPayload,
    inclusionReceipt: buildRaitoOpReturnInclusionReceipt({ payloadText: createPayload, blockHeight: 132904 })
  });
  const publishPayload = encodeTradeLayerPublishOracleData({ oracleId: 2, price: '2260' });
  const published = applyTradeLayerOraclePublishTransition(created.nextState, {
    publisherAddress: publisher,
    payloadText: publishPayload,
    inclusionReceipt: buildRaitoOpReturnInclusionReceipt({ payloadText: publishPayload, blockHeight: 132905 })
  });
  assert.strictEqual(published.nextState.oracles[2].lastPrice, '2260');
  assert.strictEqual(published.transitionCore.deviationBps, 272);
});

test('tx15 closes an active oracle from an authorized publisher', () => {
  const state = buildDemoInitialState();
  const payloadText = buildTradeLayerTx15CloseOraclePayload({ oracleId: 1 });
  const transition = applyTradeLayerCloseOracleTransition(state, {
    sender: 'tb1qtlzkoracle000000000000000000000000000',
    payloadText,
    inclusionReceipt: buildRaitoOpReturnInclusionReceipt({ payloadText, blockHeight: 132906 })
  });
  assert.strictEqual(transition.nextState.oracles[1].active, false);
  assert.strictEqual(transition.transitionCore.oracleId, 1);
});

test('tx16, tx18, and tx17 create a contract, match it on-chain, then exercise part of it', () => {
  const state = buildDemoInitialState();
  const createPayload = buildTradeLayerTx16CreateContractPayload({
    native: false,
    underlyingOracleId: 1,
    notionalPropertyId: 1,
    notionalValueUnits: 100000000n,
    collateralPropertyId: 5,
    leverage: 5,
    expiryPeriod: 144,
    series: 1,
    inverse: true
  });
  const created = applyTradeLayerCreateContractTransition(state, {
    sender: 'tb1qtlzkadmin0000000000000000000000000000',
    contractId: 2,
    initialMarginPerContractUnits: '100',
    payloadText: createPayload,
    inclusionReceipt: buildRaitoOpReturnInclusionReceipt({ payloadText: createPayload, blockHeight: 132904 })
  });
  const tradePayload = buildTradeLayerTx18TradeContractOnchainPayload({
    contractId: 2,
    price: '2200',
    amount: 3,
    sell: false,
    post: true
  });
  const traded = applyTradeLayerTradeContractOnchainTransition(created.nextState, {
    sender: 'tb1qtlzkcontractlong000000000000000000000',
    counterparty: 'tb1qtlzkcontractshort00000000000000000000',
    payloadText: tradePayload,
    inclusionReceipt: buildRaitoOpReturnInclusionReceipt({ payloadText: tradePayload, blockHeight: 132905 })
  });
  const exercisePayload = buildTradeLayerTx17ExerciseDerivativePayload({
    derivativeContractId: 2,
    amount: 1
  });
  const exercised = applyTradeLayerExerciseDerivativeTransition(traded.nextState, {
    sender: 'tb1qtlzkcontractlong000000000000000000000',
    payloadText: exercisePayload,
    inclusionReceipt: buildRaitoOpReturnInclusionReceipt({ payloadText: exercisePayload, blockHeight: 132906 })
  });
  assert.strictEqual(exercised.nextState.contracts[2].active, true);
  assert.strictEqual(exercised.nextState.marginMaps['address::2:tb1qtlzkcontractlong000000000000000000000'].contracts, 2);
  assert.strictEqual(exercised.nextState.marginMaps['address::2:tb1qtlzkcontractlong000000000000000000000'].marginUnits, '200');
  assert.strictEqual(exercised.nextState.balances.tb1qtlzkcontractlong000000000000000000000[5], '999999800');
});

test('tx19 through tx22 cover channel contract trade, token trade, withdrawal queue, and transfer', () => {
  const state = buildDemoInitialState();
  state.contracts[2] = {
    contractId: 2,
    ticker: 'DEMO-PERP',
    active: true,
    collateralPropertyId: 5,
    inverse: true,
    leverage: 5,
    lastScaledPrice: priceToScaledInt('2200').toString(),
    maxDeviationBps: 500,
    initialMarginPerContractUnits: '100'
  };
  const channelAddress = 'tb1qtlzkchannel00000000000000000000000000';
  const contractPayload = buildTradeLayerTx19TradeContractChannelPayload({
    contractId: 2,
    price: '2200',
    amount: 2,
    columnAIsSeller: false,
    expiryBlock: 133050,
    columnAIsMaker: true
  });
  const contractTrade = applyTradeLayerTradeContractChannelTransition(state, {
    channelAddress,
    payloadText: contractPayload,
    inclusionReceipt: buildRaitoOpReturnInclusionReceipt({ payloadText: contractPayload, blockHeight: 132905 })
  });
  const tokenPayload = buildTradeLayerTx20TradeTokensChannelPayload({
    propertyId1: 1,
    propertyId2: 5,
    amountOffered1Units: 1000n,
    amountDesired2Units: 500n,
    columnAIsOfferer: true,
    expiryBlock: 133050,
    columnAIsMaker: true
  });
  const tokenTrade = applyTradeLayerTradeTokensChannelTransition(contractTrade.nextState, {
    channelAddress,
    payloadText: tokenPayload,
    inclusionReceipt: buildRaitoOpReturnInclusionReceipt({ payloadText: tokenPayload, blockHeight: 132906 })
  });
  const withdrawalPayload = buildTradeLayerTx21WithdrawalPayload({
    channelAddress,
    propertyId: 5,
    amountUnits: 500n,
    column: 'A'
  });
  const withdrawal = applyTradeLayerWithdrawalTransition(tokenTrade.nextState, {
    sender: 'tb1qtlzkchannelpartyA0000000000000000000',
    payloadText: withdrawalPayload,
    inclusionReceipt: buildRaitoOpReturnInclusionReceipt({ payloadText: withdrawalPayload, blockHeight: 132907 })
  });
  const transferPayload = buildTradeLayerTx22TransferPayload({
    propertyId: 1,
    amountUnits: 1000n,
    destinationAddr: 'tb1qtlzkchannel2000000000000000000000000',
    isColumnA: true
  });
  const transfer = applyTradeLayerTransferTransition(withdrawal.nextState, {
    sender: channelAddress,
    payloadText: transferPayload,
    inclusionReceipt: buildRaitoOpReturnInclusionReceipt({ payloadText: transferPayload, blockHeight: 132908 })
  });
  assert.strictEqual(transfer.nextState.marginMaps[`channel::2:${channelAddress}:A`].contracts, 2);
  assert.strictEqual(transfer.nextState.marginMaps[`channel::2:${channelAddress}:B`].contracts, -2);
  assert.strictEqual(Object.keys(transfer.nextState.withdrawalQueue).length, 1);
  assert.strictEqual(transfer.nextState.channels.tb1qtlzkchannel2000000000000000000000000.A[1], '1000');
});

test('tx23 channel PNL settlement moves collateral and records a BitVM route', () => {
  const state = buildDemoInitialState();
  const payloadText = buildTradeLayerTx23ChannelPnlPayload({
    txidNeutralized1: 'a'.repeat(64),
    txidNeutralized2: 'b'.repeat(64),
    markPrice: '2260',
    settleType: 2,
    columnAIsSeller: true,
    columnAIsMaker: true,
    netAmountUnits: 1000n,
    expiryBlock: 132960,
    blockStart: 132901,
    blockEnd: 132905,
    propertyId: 5,
    aPaysBDirection: true,
    channelRoot: 'channel-root',
    totalContracts: 1,
    neutralizedCount: 2
  });
  const transition = applyTradeLayerChannelPnlTransition(state, {
    channelAddress: 'tb1qtlzkchannel00000000000000000000000000',
    contractId: 1,
    payloadText,
    stateOracleHash: 'state-oracle-hash',
    inclusionReceipt: buildRaitoOpReturnInclusionReceipt({ payloadText, blockHeight: 132905 })
  });
  assert.strictEqual(transition.nextState.channels.tb1qtlzkchannel00000000000000000000000000.A[5], '9000');
  assert.strictEqual(transition.nextState.channels.tb1qtlzkchannel00000000000000000000000000.B[5], '3000');
  assert.strictEqual(transition.transitionCore.settlementModel, 'bounded_channel_pnl_to_bitvm_route');
  assert.strictEqual(transition.transitionCore.toColumn, 'B');
  assert.ok(transition.nextState.bitvmRoutes[transition.transitionCore.routeKey]);
  assert.strictEqual(
    transition.nextState.bitvmRoutes[transition.transitionCore.routeKey].bitvmScriptHash,
    transition.transitionCore.bitvmScriptHash
  );
});

test('tx23 channel PNL settlement rejects marks outside the contract band', () => {
  const state = buildDemoInitialState();
  const payloadText = buildTradeLayerTx23ChannelPnlPayload({
    txidNeutralized1: 'a'.repeat(64),
    markPrice: '2450',
    settleType: 2,
    netAmountUnits: 1000n,
    expiryBlock: 132960,
    propertyId: 5,
    aPaysBDirection: true
  });
  assert.throws(
    () =>
      applyTradeLayerChannelPnlTransition(state, {
        channelAddress: 'tb1qtlzkchannel00000000000000000000000000',
        contractId: 1,
        payloadText,
        inclusionReceipt: buildRaitoOpReturnInclusionReceipt({ payloadText })
      }),
    /mark price deviation/
  );
});

test('tx30 state relay consumes a BitVM route and marks it sweep-ready', () => {
  const state = buildDemoInitialState();
  const pnlPayload = buildTradeLayerTx23ChannelPnlPayload({
    txidNeutralized1: 'a'.repeat(64),
    markPrice: '2260',
    settleType: 2,
    netAmountUnits: 1000n,
    expiryBlock: 132960,
    propertyId: 5,
    aPaysBDirection: true
  });
  const pnl = applyTradeLayerChannelPnlTransition(state, {
    channelAddress: 'tb1qtlzkchannel00000000000000000000000000',
    contractId: 1,
    payloadText: pnlPayload,
    stateOracleHash: 'state-oracle-hash',
    inclusionReceipt: buildRaitoOpReturnInclusionReceipt({ payloadText: pnlPayload, blockHeight: 132905 })
  });
  const routeKey = pnl.transitionCore.routeKey;
  const route = pnl.nextState.bitvmRoutes[routeKey];
  const relayPayload = buildTradeLayerTx30StateRelayPayload({
    oracleId: 1,
    stateHash: route.stateOracleHash,
    dlcRef: routeKey,
    settlementState: 'SWEEP_READY',
    relayBlob: {
      routeKey,
      bitvmScriptHash: route.bitvmScriptHash,
      amountUnits: route.amountUnits
    }
  });
  const relay = applyTradeLayerStateRelayTransition(pnl.nextState, {
    sender: 'tb1qtlzkoracle000000000000000000000000000',
    payloadText: relayPayload,
    inclusionReceipt: buildRaitoOpReturnInclusionReceipt({ payloadText: relayPayload, blockHeight: 132906 })
  });
  assert.strictEqual(relay.nextState.bitvmRoutes[routeKey].status, 'sweep_ready');
  assert.strictEqual(relay.nextState.bitvmRoutes[routeKey].relayStateHash, route.stateOracleHash);
  assert.strictEqual(relay.nextState.oracles[1].lastRelayDlcRef, routeKey);
});

test('tx30 state relay rejects a stale or mismatched route hash', () => {
  const state = buildDemoInitialState();
  const pnlPayload = buildTradeLayerTx23ChannelPnlPayload({
    txidNeutralized1: 'a'.repeat(64),
    markPrice: '2260',
    settleType: 2,
    netAmountUnits: 1000n,
    expiryBlock: 132960,
    propertyId: 5,
    aPaysBDirection: true
  });
  const pnl = applyTradeLayerChannelPnlTransition(state, {
    channelAddress: 'tb1qtlzkchannel00000000000000000000000000',
    contractId: 1,
    payloadText: pnlPayload,
    stateOracleHash: 'state-oracle-hash',
    inclusionReceipt: buildRaitoOpReturnInclusionReceipt({ payloadText: pnlPayload })
  });
  const relayPayload = buildTradeLayerTx30StateRelayPayload({
    oracleId: 1,
    stateHash: 'wrong-state-hash',
    dlcRef: pnl.transitionCore.routeKey,
    settlementState: 'SWEEP_READY'
  });
  assert.throws(
    () =>
      applyTradeLayerStateRelayTransition(pnl.nextState, {
        sender: 'tb1qtlzkoracle000000000000000000000000000',
        payloadText: relayPayload,
        inclusionReceipt: buildRaitoOpReturnInclusionReceipt({ payloadText: relayPayload })
      }),
    /state hash does not match/
  );
});

test('tx33 hybrid colored encode debits balance and records TAP output commitment', () => {
  const state = buildDemoInitialState();
  const payloadText = buildTradeLayerTx33ColoredCoinPayload({
    encodeDecodeRecode: 1,
    propertyId: 1,
    amountUnits: 500000n,
    satsRatio: 1,
    homeAddress: 'tap',
    coloredOutputRef: '0',
    tapAssetId: 'tap-test',
    proofRoot: 'proof-root'
  });
  const transition = applyTradeLayerColoredCoinTransition(state, {
    sender: 'tb1qtlzktapowner0000000000000000000000000',
    payloadText,
    outputs: [{ vout: 0, address: 'tb1ptesttapoutput000000000000000000000000', satoshis: 546, scriptType: 'v1_p2tr' }],
    inclusionReceipt: buildRaitoOpReturnInclusionReceipt({ payloadText, blockHeight: 132904 })
  });
  const commitmentId = transition.transitionCore.commitmentId;
  const outputRef = transition.transitionCore.outputRef;
  assert.strictEqual(transition.nextState.balances.tb1qtlzktapowner0000000000000000000000000[1], '2500000');
  assert.strictEqual(transition.nextState.coloredCoins[`colored::${commitmentId}`].status, 'encoded');
  assert.strictEqual(transition.nextState.coloredCoins[`colored-output::${outputRef}`].commitmentId, commitmentId);
});

test('tx33 hybrid colored encode requires TAP output when TAP metadata is present', () => {
  const state = buildDemoInitialState();
  const payloadText = buildTradeLayerTx33ColoredCoinPayload({
    encodeDecodeRecode: 1,
    propertyId: 1,
    amountUnits: 500000n,
    satsRatio: 1,
    coloredOutputRef: '0',
    tapAssetId: 'tap-test'
  });
  assert.throws(
    () =>
      applyTradeLayerColoredCoinTransition(state, {
        sender: 'tb1qtlzktapowner0000000000000000000000000',
        payloadText,
        outputs: [{ vout: 0, address: 'tb1qplainoutput00000000000000000000000000', satoshis: 546 }],
        inclusionReceipt: buildRaitoOpReturnInclusionReceipt({ payloadText })
      }),
    /must be P2TR/
  );
});

test('tx33 hybrid colored decode credits the balance back once', () => {
  const state = buildDemoInitialState();
  const encodePayload = buildTradeLayerTx33ColoredCoinPayload({
    encodeDecodeRecode: 1,
    propertyId: 1,
    amountUnits: 500000n,
    satsRatio: 1,
    coloredOutputRef: '0'
  });
  const encoded = applyTradeLayerColoredCoinTransition(state, {
    sender: 'tb1qtlzktapowner0000000000000000000000000',
    payloadText: encodePayload,
    outputs: [{ vout: 0, address: 'tb1qcoloredoutput000000000000000000000000', satoshis: 546 }],
    inclusionReceipt: buildRaitoOpReturnInclusionReceipt({ payloadText: encodePayload, blockHeight: 132904 })
  });
  const decodePayload = buildTradeLayerTx33ColoredCoinPayload({
    encodeDecodeRecode: 0,
    propertyId: 1,
    amountUnits: '',
    satsRatio: 1,
    homeAddress: 'tb1qtlzkredeem000000000000000000000000000',
    commitmentId: encoded.transitionCore.commitmentId
  });
  const decoded = applyTradeLayerColoredCoinTransition(encoded.nextState, {
    sender: 'tb1qtlzkredeemer0000000000000000000000000',
    payloadText: decodePayload,
    inclusionReceipt: buildRaitoOpReturnInclusionReceipt({ payloadText: decodePayload, blockHeight: 132905 })
  });
  assert.strictEqual(decoded.nextState.balances.tb1qtlzkredeem000000000000000000000000000[1], '500000');
  assert.strictEqual(decoded.nextState.coloredCoins[`colored::${encoded.transitionCore.commitmentId}`].status, 'decoded');
});

test('tx2 send rejects insufficient balance', () => {
  const state = buildDemoInitialState();
  const payloadText = buildTradeLayerTx2SendPayload({
    propertyId: 1,
    amountUnits: 100000001n,
    recipient: 'tb1qtlzkdlcaddress000000000000000000000000'
  });
  assert.throws(
    () =>
      applyTradeLayerSendTransition(state, {
        sender: 'tb1qtlzkfunder0000000000000000000000000000',
        payloadText,
        inclusionReceipt: buildRaitoOpReturnInclusionReceipt({ payloadText })
      }),
    /insufficient sender balance/
  );
});

test('tx14 oracle publish updates mark when it is within the solvency band', () => {
  const state = buildDemoInitialState();
  const payloadText = encodeTradeLayerPublishOracleData({ oracleId: 1, price: '2260' });
  const transition = applyTradeLayerOraclePublishTransition(state, {
    publisherAddress: 'tb1qtlzkoracle000000000000000000000000000',
    payloadText,
    inclusionReceipt: buildRaitoOpReturnInclusionReceipt({ payloadText, blockHeight: 132902 })
  });
  assert.strictEqual(transition.nextState.oracles[1].lastScaledPrice, priceToScaledInt('2260').toString());
  assert.strictEqual(transition.transitionCore.deviationBps, 272);
});

test('tx14 oracle publish rejects the wrong publisher', () => {
  const state = buildDemoInitialState();
  const payloadText = encodeTradeLayerPublishOracleData({ oracleId: 1, price: '2260' });
  assert.throws(
    () =>
      applyTradeLayerOraclePublishTransition(state, {
        publisherAddress: 'tb1qwrongpublisher000000000000000000000000',
        payloadText,
        inclusionReceipt: buildRaitoOpReturnInclusionReceipt({ payloadText })
      }),
    /wrong designated oracle publisher/
  );
});

test('tx14 oracle publish rejects a price move beyond 5pct', () => {
  const state = buildDemoInitialState();
  const payloadText = encodeTradeLayerPublishOracleData({ oracleId: 1, price: '2450' });
  assert.throws(
    () =>
      applyTradeLayerOraclePublishTransition(state, {
        publisherAddress: 'tb1qtlzkoracle000000000000000000000000000',
        payloadText,
        inclusionReceipt: buildRaitoOpReturnInclusionReceipt({ payloadText })
      }),
    /exceeds 500 bps/
  );
});

test('batch checkpoint verifies and detects tampering', () => {
  const checkpoint = buildDemoCheckpoint();
  assert.deepStrictEqual(verifyTradeLayerCairoBatchCheckpoint(checkpoint), { ok: true });

  const badRoot = JSON.parse(JSON.stringify(checkpoint));
  badRoot.finalRoot.stateRoot = '00'.repeat(32);
  assert.strictEqual(verifyTradeLayerCairoBatchCheckpoint(badRoot).ok, false);

  const badReceipt = JSON.parse(JSON.stringify(checkpoint));
  badReceipt.transitions[0].inclusionReceipt.receiptCore.payloadHash = '11'.repeat(32);
  assert.strictEqual(verifyTradeLayerCairoBatchCheckpoint(badReceipt).ok, false);
});

test('Cairo replay engine recomputes the demo checkpoint final root', () => {
  const checkpoint = buildDemoCheckpoint();
  const replay = buildCairoReplayTraceFromCheckpoint(checkpoint);
  assert.strictEqual(replay.kind, 'tlzk_cairo_replay_trace');
  assert.strictEqual(replay.ok, true);
  assert.strictEqual(replay.finalRoot.stateRoot, checkpoint.finalRoot.stateRoot);
  assert.strictEqual(replay.replayCore.acceptedCount, 26);
  assert.deepStrictEqual(verifyCairoReplayTrace(replay), { ok: true, status: 'complete' });
});

test('Cairo replay engine reports expected-root divergence', () => {
  const checkpoint = buildDemoCheckpoint();
  const replay = replayTradeLayerCairoEngine({
    initialState: checkpoint.initialState,
    txs: checkpoint.transitions.map(t => t.txEnvelope),
    expectedFinalStateRoot: '00'.repeat(32)
  });
  assert.strictEqual(replay.ok, false);
  assert.strictEqual(replay.status, 'diverged');
  assert.strictEqual(replay.divergence.computedFinalStateRoot, checkpoint.finalRoot.stateRoot);
});

test('Cairo replay engine can emit invalid no-op receipts explicitly', () => {
  const state = buildDemoInitialState();
  const payloadText = buildTradeLayerTx2SendPayload({
    propertyId: 1,
    amountUnits: 100000001n,
    recipient: 'tb1qtlzkdlcaddress000000000000000000000000'
  });
  const replay = replayTradeLayerCairoEngine({
    initialState: state,
    onInvalid: 'record-noop',
    txs: [
      {
        txType: 2,
        sender: 'tb1qtlzkfunder0000000000000000000000000000',
        payloadText,
        inclusionReceipt: buildRaitoOpReturnInclusionReceipt({ payloadText })
      }
    ]
  });
  assert.strictEqual(replay.status, 'complete_with_rejections');
  assert.strictEqual(replay.replayCore.rejectedCount, 1);
  assert.strictEqual(replay.replaySteps[0].stepCore.oldStateRoot, replay.replaySteps[0].stepCore.newStateRoot);
  assert.deepStrictEqual(verifyCairoReplayTrace(replay), { ok: true, status: 'complete_with_rejections' });
});

test('Cairo replay engine accepts TradeLayer encoder semicolon tx2 payloads', () => {
  const payloadText = 'tl20;tb1qtlzkdlcaddress000000000000000000000000;1;5';
  const replay = replayTradeLayerCairoEngine({
    initialState: buildDemoInitialState(),
    txs: [
      {
        payloadText,
        sender: 'tb1qtlzkfunder0000000000000000000000000000',
        inclusionReceipt: buildRaitoOpReturnInclusionReceipt({ payloadText })
      }
    ]
  });
  assert.strictEqual(replay.ok, true);
  assert.strictEqual(replay.replayCore.acceptedCount, 1);
  assert.strictEqual(replay.finalState.balances.tb1qtlzkdlcaddress000000000000000000000000[1], '5');
});

test('Cairo replay engine covers all TradeLayer tx types with audit transitions', () => {
  const txs = Array.from({ length: MAX_TRADELAYER_TX_TYPE + 1 }, (_, txType) => {
    const payloadText = `tl${txType.toString(36)}audit-${txType}`;
    return {
      txType,
      payloadText,
      inclusionReceipt: buildRaitoOpReturnInclusionReceipt({
        payloadText,
        blockHeight: 200000 + txType,
        txIndex: txType
      })
    };
  });
  const replay = replayTradeLayerCairoEngine({
    initialState: buildDemoInitialState(),
    onInvalid: 'record-audit',
    onUnsupported: 'record-audit',
    txs
  });
  assert.strictEqual(replay.ok, true);
  assert.strictEqual(replay.replayCore.txCount, 36);
  assert.strictEqual(replay.replayCore.acceptedCount, 36);
  assert.strictEqual(replay.replayCore.rejectedCount, 0);
  assert.strictEqual(replay.replayCore.auditKernelCount, 36);
  assert.strictEqual(replay.finalState.protocolReplay.journal.length, 36);
  for (let txType = 0; txType <= MAX_TRADELAYER_TX_TYPE; txType += 1) {
    assert.strictEqual(replay.finalState.protocolReplay.txCounts[String(txType)], 1);
  }
});

test('tx2 decode preserves >53-bit BigInt precision and rejects trailing base36 garbage', () => {
  const { decodeTradeLayerTx2SendPayload } = require('../src');
  const huge = 100000000000000003n; // > Number.MAX_SAFE_INTEGER (9007199254740991)
  const payload = buildTradeLayerTx2SendPayload({
    propertyId: 1,
    amountUnits: huge,
    recipient: 'tb1qtlzkbuyer000000000000000000000000000000'
  });
  const decoded = decodeTradeLayerTx2SendPayload(payload);
  assert.strictEqual(decoded.amountUnits, huge.toString());

  assert.throws(() => decodeTradeLayerTx2SendPayload('tl21$bad,10,tb1qdest'), /base36/);
  assert.throws(() => decodeTradeLayerTx2SendPayload('tl21,10$bad,tb1qdest'), /base36/);
});

test('Raito inclusion receipt rejects tampered publicInputs even with recomputed receiptId', () => {
  const { verifyRaitoOpReturnInclusionReceipt, hashCanonical } = require('../src');
  const receipt = buildRaitoOpReturnInclusionReceipt({ payloadText: 'tl21,a,tb1qdest' });
  assert.strictEqual(verifyRaitoOpReturnInclusionReceipt(receipt).ok, true);

  const tampered = JSON.parse(JSON.stringify(receipt));
  tampered.receiptCore.publicInputs.txid = 'ff'.repeat(32);
  tampered.receiptId = hashCanonical(tampered.receiptCore);
  assert.strictEqual(verifyRaitoOpReturnInclusionReceipt(tampered).ok, false);
});

test('tx14 oracle publish blocks NaN or oversized tx.maxDeviationBps override', () => {
  const state = buildDemoInitialState();
  const payloadText = encodeTradeLayerPublishOracleData({ oracleId: 1, price: '99999' });
  const inclusionReceipt = buildRaitoOpReturnInclusionReceipt({ payloadText, blockHeight: 132905 });
  assert.throws(
    () => applyTradeLayerOraclePublishTransition(state, {
      publisherAddress: state.oracles['1'].designatedPublisher,
      payloadText,
      inclusionReceipt,
      maxDeviationBps: Number.NaN
    }),
    /non-negative safe integer/
  );
  assert.throws(
    () => applyTradeLayerOraclePublishTransition(state, {
      publisherAddress: state.oracles['1'].designatedPublisher,
      payloadText,
      inclusionReceipt,
      maxDeviationBps: 1000000
    }),
    /exceeds oracle limit/
  );
});

test('Raito fetch jobs reject txid path traversal and safely single-quote PowerShell arguments', () => {
  const { buildRaitoFetchJobs, buildPowerShellRunner } = require('../src/raito_fetch_jobs');
  const badManifest = {
    kind: 'tlzk_raito_tradelayer_txindex_manifest',
    manifestId: 'm1',
    manifestCore: {
      claims: [{
        sequence: 1,
        label: 'test',
        txType: 2,
        txid: '../../evil',
        blockhash: 'aa'.repeat(32),
        confirmations: 1
      }]
    }
  };
  assert.throws(() => buildRaitoFetchJobs(badManifest), /invalid claim txid/);

  const goodManifest = {
    kind: 'tlzk_raito_tradelayer_txindex_manifest',
    manifestId: 'm2',
    manifestCore: {
      claims: [{
        sequence: 1,
        label: 'ok',
        txType: 2,
        txid: 'ab'.repeat(32),
        blockhash: 'cd'.repeat(32),
        confirmations: 1
      }]
    }
  };
  const jobSet = buildRaitoFetchJobs(goodManifest, {
    raitoRepo: 'C:\\tmp\\$(whoami)',
    bitcoinRpcUrl: 'http://127.0.0.1:48332/wallet/$(calc)'
  });
  const ps1 = buildPowerShellRunner(jobSet);
  assert(ps1.includes("$RaitoRepo = 'C:\\tmp\\$(whoami)'"));
  assert(ps1.includes("'http://127.0.0.1:48332/wallet/$(calc)'"));
});
