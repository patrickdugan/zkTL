'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const tradeLayerAnalyzer = require('./tradelayer_analyzer');
const stateCheckpoint = require('./state_checkpoint');
const checkpointAnnouncement = require('./checkpoint_announcement');
const webWalletSync = require('./web_wallet_sync');
const zkConsensusEnvelope = require('./zk_consensus_envelope');
const rbtcDlcZkSettlement = require('./rbtc_dlc_zk_settlement');
const testnet4TxIndex = require('./testnet4_txindex_foundation');
const raitoTxIndexManifest = require('./raito_txindex_manifest');
const raitoFetchJobs = require('./raito_fetch_jobs');
const raitoBridgeProbe = require('./raito_bridge_probe');

const TRADELAYER_MARKER = 'tl';
const TX0_ACTIVATION_TYPE = 0;
const TX1_TOKEN_ISSUE_TYPE = 1;
const TX2_SEND_TYPE = 2;
const TX3_UTXO_TRADE_TYPE = 3;
const TX4_COMMIT_TYPE = 4;
const TX5_TOKEN_TRADE_TYPE = 5;
const TX6_CANCEL_ORDER_TYPE = 6;
const TX7_CREATE_WHITELIST_TYPE = 7;
const TX8_UPDATE_ADMIN_TYPE = 8;
const TX9_ATTESTATION_TYPE = 9;
const TX10_AMM_POOL_TYPE = 10;
const TX11_GRANT_MANAGED_TYPE = 11;
const TX12_REDEEM_MANAGED_TYPE = 12;
const TX13_CREATE_ORACLE_TYPE = 13;
const TX14_ORACLE_PUBLISH_TYPE = 14;
const TX15_CLOSE_ORACLE_TYPE = 15;
const TX16_CREATE_CONTRACT_TYPE = 16;
const TX17_EXERCISE_DERIVATIVE_TYPE = 17;
const TX18_TRADE_CONTRACT_ONCHAIN_TYPE = 18;
const TX19_TRADE_CONTRACT_CHANNEL_TYPE = 19;
const TX20_TRADE_TOKENS_CHANNEL_TYPE = 20;
const TX21_WITHDRAWAL_TYPE = 21;
const TX22_TRANSFER_TYPE = 22;
const TX23_CHANNEL_PNL_TYPE = 23;
const TX30_STATE_RELAY_TYPE = 30;
const TX33_COLORED_COIN_TYPE = 33;
const TX34_ZK_BATCH_MOVE_TYPE = 34;
const CAIRO_REPLAY_PROTOCOL = 'tlzk_cairo_replay_engine_v1';
const MAX_TRADELAYER_TX_TYPE = 35;
const PRICE_SCALE = 100000000n;
const ZERO_HASH = sha256Hex('tlzk:zero');
const BASE94_CHARS = Array.from({ length: 94 }, (_, i) => String.fromCharCode(i + 33));
const ACTIVATION_NAMES_BY_TYPE = {
  0: 'tx0_activate_tradelayer',
  1: 'tx1_token_issue',
  2: 'tx2_send',
  3: 'tx3_trade_token_for_utxo',
  4: 'tx4_commit_token',
  5: 'tx5_onchain_token_for_token',
  6: 'tx6_cancel_order',
  7: 'tx7_create_whitelist',
  8: 'tx8_update_admin',
  9: 'tx9_attestation',
  10: 'tx10_amm_pool',
  11: 'tx11_grant_managed_token',
  12: 'tx12_redeem_managed_token',
  13: 'tx13_create_oracle',
  14: 'tx14_oracle_publish',
  15: 'tx15_close_oracle',
  16: 'tx16_create_contract_series',
  17: 'tx17_exercise_derivative',
  18: 'tx18_trade_contract_onchain',
  19: 'tx19_trade_contract_channel',
  20: 'tx20_trade_tokens_channel',
  21: 'tx21_withdrawal',
  22: 'tx22_transfer',
  23: 'tx23_settle_channel_pnl',
  30: 'tx30_state_oracle_relay',
  33: 'tx33_colored_coin',
  34: 'tx34_zk_batch_move'
};

function sha256Hex(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function canonicalStringify(value) {
  if (typeof value === 'bigint') return JSON.stringify(value.toString());
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(v => canonicalStringify(v)).join(',')}]`;

  const keys = Object.keys(value).sort();
  return `{${keys.map(k => `${JSON.stringify(k)}:${canonicalStringify(value[k])}`).join(',')}}`;
}

function hashCanonical(value) {
  return sha256Hex(canonicalStringify(value));
}

function normalizeString(value, fieldName) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`${fieldName} must be a non-empty string`);
  }
  return value.trim();
}

function normalizePositiveInteger(value, fieldName) {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n <= 0) {
    throw new Error(`${fieldName} must be a positive safe integer`);
  }
  return n;
}

function normalizeNonNegativeInteger(value, fieldName) {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 0) {
    throw new Error(`${fieldName} must be a non-negative safe integer`);
  }
  return n;
}

function normalizeAmountUnits(value, fieldName = 'amountUnits') {
  let n;
  try {
    n = BigInt(value);
  } catch (e) {
    throw new Error(`${fieldName} must be bigint-compatible`);
  }
  if (n < 0n) throw new Error(`${fieldName} must be non-negative`);
  return n;
}

function parseBase36BigInt(value, fieldName) {
  const text = normalizeString(String(value), fieldName).toLowerCase();
  if (!/^[0-9a-z]+$/.test(text)) {
    throw new Error(`${fieldName} must be a base36 integer`);
  }
  let result = 0n;
  for (const ch of text) {
    const digit = BigInt(parseInt(ch, 36));
    if (digit < 0n || digit >= 36n) throw new Error(`${fieldName} must be a base36 integer`);
    result = result * 36n + digit;
  }
  return result;
}

function parseBase36SafeInteger(value, fieldName) {
  const parsed = parseBase36BigInt(value, fieldName);
  if (parsed > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error(`${fieldName} exceeds safe integer range`);
  }
  return Number(parsed);
}

function encodeBase94Integer(value, fieldName = 'base94Integer') {
  let n = normalizeAmountUnits(value, fieldName);
  if (n === 0n) return BASE94_CHARS[0];
  const digits = [];
  while (n > 0n) {
    digits.push(BASE94_CHARS[Number(n % 94n)]);
    n /= 94n;
  }
  return digits.reverse().join('');
}

function decodeBase94Integer(value, fieldName = 'base94Integer') {
  const text = String(value || BASE94_CHARS[0]);
  let result = 0n;
  for (const ch of text) {
    const digit = BASE94_CHARS.indexOf(ch);
    if (digit < 0) throw new Error(`${fieldName} contains a non-base94 character`);
    result = result * 94n + BigInt(digit);
  }
  return result;
}

function encodeBase94Decimal(value, fieldName = 'base94Decimal') {
  const text = normalizeString(String(value), fieldName);
  if (!/^\d+(\.\d+)?$/.test(text)) {
    throw new Error(`${fieldName} must be a non-negative decimal string`);
  }
  const [whole, fraction] = text.split('.');
  const wholeEncoded = encodeBase94Integer(BigInt(whole || '0'), `${fieldName}.whole`);
  if (fraction === undefined) return wholeEncoded;
  return `${wholeEncoded}|${encodeBase94Integer(BigInt(fraction || '0'), `${fieldName}.fraction`)}`;
}

function decodeBase94DecimalString(value, fieldName = 'base94Decimal') {
  const text = String(value || BASE94_CHARS[0]);
  const [wholeEncoded, fractionEncoded] = text.split('|');
  const whole = decodeBase94Integer(wholeEncoded || BASE94_CHARS[0], `${fieldName}.whole`).toString();
  if (fractionEncoded === undefined) return whole;
  return `${whole}.${decodeBase94Integer(fractionEncoded, `${fieldName}.fraction`).toString()}`;
}

function cloneCanonical(value) {
  return JSON.parse(canonicalStringify(value));
}

function pushDataHex(buf) {
  if (buf.length <= 0x4b) {
    return Buffer.concat([Buffer.from([buf.length]), buf]).toString('hex');
  }
  if (buf.length <= 0xff) {
    return Buffer.concat([Buffer.from([0x4c, buf.length]), buf]).toString('hex');
  }
  if (buf.length <= 0xffff) {
    const len = Buffer.alloc(2);
    len.writeUInt16LE(buf.length, 0);
    return Buffer.concat([Buffer.from([0x4d]), len, buf]).toString('hex');
  }
  throw new Error('OP_RETURN payload too large for this TLZK prototype');
}

function buildOpReturnScriptHex(payloadText) {
  const payload = Buffer.from(normalizeString(payloadText, 'payloadText'), 'utf8');
  return Buffer.concat([Buffer.from([0x6a]), Buffer.from(pushDataHex(payload), 'hex')]).toString('hex');
}

function priceToScaledInt(price, fieldName = 'price') {
  const text = normalizeString(String(price), fieldName);
  if (!/^\d+(\.\d{1,8})?$/.test(text)) {
    throw new Error(`${fieldName} must be a positive decimal with up to 8 fractional digits`);
  }
  const [whole, fraction = ''] = text.split('.');
  const scaled = BigInt(whole) * PRICE_SCALE + BigInt(fraction.padEnd(8, '0'));
  if (scaled <= 0n) throw new Error(`${fieldName} must be positive`);
  return scaled;
}

function scaledIntToPriceString(scaled) {
  const value = normalizeAmountUnits(scaled, 'scaledPrice');
  const whole = value / PRICE_SCALE;
  const fraction = (value % PRICE_SCALE).toString().padStart(8, '0').replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : whole.toString();
}

function priceDeviationBps(previousScaledPrice, nextScaledPrice) {
  const previous = normalizeAmountUnits(previousScaledPrice, 'previousScaledPrice');
  const next = normalizeAmountUnits(nextScaledPrice, 'nextScaledPrice');
  if (previous === 0n) throw new Error('previousScaledPrice must be positive');
  const diff = previous > next ? previous - next : next - previous;
  return Number((diff * 10000n) / previous);
}

function activationNameForTxType(txType) {
  const normalized = assertReplayableTxType(txType);
  return ACTIVATION_NAMES_BY_TYPE[normalized] || `tx${normalized}_activation`;
}

function buildTradeLayerTx0ActivationPayload({ txTypesToActivate, txTypeToActivate, codeHash }) {
  const rawTypes = txTypesToActivate ?? txTypeToActivate;
  const txTypes = (Array.isArray(rawTypes) ? rawTypes : [rawTypes]).map(txType => assertReplayableTxType(txType));
  if (txTypes.length === 0) throw new Error('tx0 activation requires at least one tx type');
  const code = normalizeString(codeHash || sha256Hex(`tlzk:activation:${txTypes.join(';')}`), 'codeHash');
  const encodedCode = /^[0-9a-f]{8,}$/i.test(code) ? BigInt(`0x${code}`).toString(36) : code;
  return `${TRADELAYER_MARKER}${TX0_ACTIVATION_TYPE.toString(36)}${txTypes.join(';')},${encodedCode}`;
}

function decodeTradeLayerTx0ActivationPayload(payloadText) {
  const payload = normalizeString(payloadText, 'payloadText');
  const prefix = `${TRADELAYER_MARKER}${TX0_ACTIVATION_TYPE.toString(36)}`;
  if (!payload.startsWith(prefix)) {
    throw new Error('payload is not a TradeLayer tx0 activation payload');
  }
  const [txTypesPart, codeHash = ''] = payload.slice(prefix.length).split(',');
  const txTypesToActivate = txTypesPart
    .split(';')
    .filter(part => part !== '')
    .map(part => assertReplayableTxType(Number(part)));
  if (txTypesToActivate.length === 0) throw new Error('invalid TradeLayer tx0 activation body');
  return {
    marker: TRADELAYER_MARKER,
    txType: TX0_ACTIVATION_TYPE,
    txTypesToActivate,
    codeHash: normalizeString(codeHash, 'codeHash')
  };
}

function buildTradeLayerTx1TokenIssuePayload({
  initialAmountUnits,
  initialAmount,
  ticker,
  whitelists = [],
  managed = false,
  backupAddress = '',
  nft = false,
  coloredCoinHybrid = false,
  proceduralType = ''
}) {
  const amount = normalizeAmountUnits(initialAmountUnits ?? initialAmount, 'initialAmountUnits');
  if (amount <= 0n) throw new Error('tx1 initialAmountUnits must be positive');
  const symbol = normalizeString(ticker, 'ticker');
  const whitelistText = (Array.isArray(whitelists) ? whitelists : [whitelists])
    .filter(value => value !== undefined && value !== null && value !== '')
    .map(value => normalizeNonNegativeInteger(value, 'whitelistId').toString(36))
    .join(';');
  const fields = [
    amount.toString(36),
    symbol,
    whitelistText,
    managed ? '1' : '0',
    String(backupAddress || ''),
    nft ? '1' : '0',
    coloredCoinHybrid ? '1' : '0',
    proceduralType === '' || proceduralType === null || proceduralType === undefined
      ? ''
      : normalizeNonNegativeInteger(proceduralType, 'proceduralType').toString(36)
  ];
  return `${TRADELAYER_MARKER}${TX1_TOKEN_ISSUE_TYPE.toString(36)}${fields.join(',')}`;
}

function decodeTradeLayerTx1TokenIssuePayload(payloadText) {
  const payload = normalizeString(payloadText, 'payloadText');
  const prefix = `${TRADELAYER_MARKER}${TX1_TOKEN_ISSUE_TYPE.toString(36)}`;
  if (!payload.startsWith(prefix)) {
    throw new Error('payload is not a TradeLayer tx1 token issue payload');
  }
  const parts = payload.slice(prefix.length).split(',');
  const initialAmountUnits = parseBase36BigInt(parts[0] || '', 'initialAmountUnits');
  const ticker = parts[1] || '';
  const whitelists = parts[2]
    ? parts[2].split(/[;:]/).filter(Boolean).map(value => parseBase36SafeInteger(value, 'whitelistId'))
    : [];
  if (initialAmountUnits <= 0n || ticker === '') throw new Error('invalid TradeLayer tx1 token issue body');
  return {
    marker: TRADELAYER_MARKER,
    txType: TX1_TOKEN_ISSUE_TYPE,
    initialAmountUnits: initialAmountUnits.toString(),
    ticker,
    whitelists,
    managed: parts[3] === '1',
    backupAddress: parts[4] || '',
    nft: parts[5] === '1',
    coloredCoinHybrid: parts[6] === '1',
    proceduralType: parts[7] ? parseBase36SafeInteger(parts[7], 'proceduralType') : null
  };
}

function buildTradeLayerTx2SendPayload({ propertyId, amountUnits, recipient }) {
  const id = normalizePositiveInteger(propertyId, 'propertyId');
  const amount = normalizeAmountUnits(amountUnits, 'amountUnits');
  const to = normalizeString(recipient, 'recipient');
  return `${TRADELAYER_MARKER}${TX2_SEND_TYPE.toString(36)}${id.toString(36)},${amount.toString(36)},${to}`;
}

function decodeTradeLayerTx2SendPayload(payloadText) {
  const payload = normalizeString(payloadText, 'payloadText');
  const prefix = `${TRADELAYER_MARKER}${TX2_SEND_TYPE.toString(36)}`;
  if (!payload.startsWith(prefix)) {
    throw new Error('payload is not a TLZK tx2 send payload');
  }

  const body = payload.slice(prefix.length);
  let propertyId;
  let amountUnits;
  let recipient;
  if (body.includes(';')) {
    const [sendAllPart, recipientPart, propertyPart, amountPart] = body.split(';');
    if (sendAllPart !== '0' && sendAllPart !== 'false') {
      throw new Error('tx2 sendAll replay is not supported by this bounded kernel');
    }
    propertyId = normalizePositiveInteger(propertyPart, 'propertyId');
    amountUnits = normalizeAmountUnits(amountPart || '0', 'amountUnits');
    recipient = recipientPart;
  } else {
    const [propertyPart, amountPart, ...recipientParts] = body.split(',');
    propertyId = parseBase36SafeInteger(propertyPart || '', 'propertyId');
    amountUnits = parseBase36BigInt(amountPart || '', 'amountUnits');
    recipient = recipientParts.join(',');
  }

  if (!Number.isSafeInteger(propertyId) || propertyId <= 0 || amountUnits <= 0n || recipient === '') {
    throw new Error('invalid TLZK tx2 send body');
  }
  return {
    marker: TRADELAYER_MARKER,
    txType: TX2_SEND_TYPE,
    propertyId,
    amountUnits: amountUnits.toString(),
    recipient
  };
}

function buildTradeLayerTx3UtxoTradePayload({
  propertyId,
  amountUnits,
  columnA,
  satsExpected,
  tokenOutput,
  payToAddress,
  isColoredOutput = false,
  tagWithdraw = ''
}) {
  const id = normalizePositiveInteger(propertyId, 'propertyId');
  const amount = normalizeAmountUnits(amountUnits, 'amountUnits');
  const satsCap = normalizeNonNegativeInteger(satsExpected, 'satsExpected');
  const tokenVout = normalizeNonNegativeInteger(tokenOutput, 'tokenOutput');
  const paymentVout = normalizeNonNegativeInteger(payToAddress, 'payToAddress');
  const fields = [
    id.toString(36),
    amount.toString(36),
    columnA ? '1' : '0',
    satsCap.toString(36),
    tokenVout.toString(36),
    paymentVout.toString(36),
    isColoredOutput ? '1' : '0'
  ];
  if (tagWithdraw !== '') fields.push(String(tagWithdraw));
  return `${TRADELAYER_MARKER}${TX3_UTXO_TRADE_TYPE.toString(36)}${fields.join(',')}`;
}

function decodeTradeLayerTx3UtxoTradePayload(payloadText) {
  const payload = normalizeString(payloadText, 'payloadText');
  const prefix = `${TRADELAYER_MARKER}${TX3_UTXO_TRADE_TYPE.toString(36)}`;
  if (!payload.startsWith(prefix)) {
    throw new Error('payload is not a TradeLayer tx3 UTXO trade payload');
  }
  const parts = payload.slice(prefix.length).split(',');
  const propertyId = parseBase36SafeInteger(parts[0] || '', 'propertyId');
  const amountUnits = parseBase36BigInt(parts[1] || '', 'amountUnits');
  const columnFlag = String(parts[2] || '').toLowerCase();
  const satsExpected = parseBase36SafeInteger(parts[3] || '0', 'satsExpected');
  const tokenOutput = parseBase36SafeInteger(parts[4] || '0', 'tokenOutput');
  const payToAddress = parseBase36SafeInteger(parts[5] || '0', 'payToAddress');
  const isColoredOutput = parts[6] === '1';
  if (propertyId <= 0 || amountUnits <= 0n) {
    throw new Error('invalid TradeLayer tx3 UTXO trade body');
  }
  if (columnFlag && !['0', '1', 'false', 'true', 'a', 'b'].includes(columnFlag)) {
    throw new Error('invalid TradeLayer tx3 channel column flag');
  }
  return {
    marker: TRADELAYER_MARKER,
    txType: TX3_UTXO_TRADE_TYPE,
    propertyId,
    amountUnits: amountUnits.toString(),
    columnA: columnFlag === '1' || columnFlag === 'true' || columnFlag === 'a',
    satsExpected,
    tokenOutput,
    payToAddress,
    isColoredOutput,
    tagWithdraw: parts[7] || ''
  };
}

function buildTradeLayerTx4CommitPayload({
  propertyId,
  amountUnits,
  amount,
  channelAddress,
  ref,
  payEnabled = false,
  clearLists = [],
  isColoredOutput = false,
  commitClearlistId = null
}) {
  const id = normalizePositiveInteger(propertyId, 'propertyId');
  const commitAmount = normalizeAmountUnits(amountUnits ?? amount, 'amountUnits');
  if (commitAmount <= 0n) throw new Error('tx4 commit amount must be positive');
  const channelField =
    ref !== undefined && ref !== null && ref !== ''
      ? `ref:${normalizeNonNegativeInteger(ref, 'ref')}`
      : normalizeString(channelAddress, 'channelAddress');
  const clearListValues = (Array.isArray(clearLists) ? clearLists : [clearLists])
    .filter(value => value !== undefined && value !== null && value !== '')
    .map(value => normalizeNonNegativeInteger(value, 'clearListId').toString(36));
  const clearListField =
    clearListValues.length === 0 ? '' : clearListValues.length === 1 ? clearListValues[0] : `[${clearListValues.join(';')}]`;
  const fields = [
    id.toString(36),
    commitAmount.toString(36),
    channelField,
    payEnabled ? '1' : '0',
    clearListField,
    isColoredOutput ? '1' : '0'
  ];
  if (commitClearlistId !== null && commitClearlistId !== undefined) {
    fields.push(normalizeNonNegativeInteger(commitClearlistId, 'commitClearlistId').toString(36));
  }
  return `${TRADELAYER_MARKER}${TX4_COMMIT_TYPE.toString(36)}${fields.join(',')}`;
}

function decodeTradeLayerTx4CommitPayload(payloadText) {
  const payload = normalizeString(payloadText, 'payloadText');
  const prefix = `${TRADELAYER_MARKER}${TX4_COMMIT_TYPE.toString(36)}`;
  if (!payload.startsWith(prefix)) {
    throw new Error('payload is not a TradeLayer tx4 commit payload');
  }
  const parts = payload.slice(prefix.length).split(',');
  const propertyId = parseBase36SafeInteger(parts[0] || '', 'propertyId');
  const amountUnits = parseBase36BigInt(parts[1] || '', 'amountUnits');
  const channelPart = parts[2] || '';
  let channelAddress = channelPart;
  let ref = null;
  if (channelPart.startsWith('ref:')) {
    ref = normalizeNonNegativeInteger(channelPart.slice(4), 'ref');
    channelAddress = '';
  }
  let clearLists = [];
  const clearListPart = parts[4] || '';
  if (clearListPart.startsWith('[') && clearListPart.endsWith(']')) {
    clearLists = clearListPart
      .slice(1, -1)
      .split(/[;:]/)
      .filter(Boolean)
      .map(value => parseBase36SafeInteger(value, 'clearListId'));
  } else if (clearListPart) {
    clearLists = [parseBase36SafeInteger(clearListPart, 'clearListId')];
  }
  if (propertyId <= 0 || amountUnits <= 0n || (!channelAddress && ref === null)) {
    throw new Error('invalid TradeLayer tx4 commit body');
  }
  return {
    marker: TRADELAYER_MARKER,
    txType: TX4_COMMIT_TYPE,
    propertyId,
    amountUnits: amountUnits.toString(),
    channelAddress,
    ref,
    payEnabled: parts[3] === '1',
    clearLists,
    isColoredOutput: parts[5] === '1',
    commitClearlistId: parts[6] ? parseBase36SafeInteger(parts[6], 'commitClearlistId') : null
  };
}

function buildTradeLayerTx5TokenTradePayload({
  propertyIdOffered,
  propertyIdDesired,
  offeredPropertyId,
  desiredPropertyId,
  amountOfferedUnits,
  amountExpectedUnits,
  amountOffered,
  amountExpected,
  stop = false,
  post = false
}) {
  const offeredId = normalizePositiveInteger(propertyIdOffered ?? offeredPropertyId, 'propertyIdOffered');
  const desiredId = normalizePositiveInteger(propertyIdDesired ?? desiredPropertyId, 'propertyIdDesired');
  const offeredAmount = normalizeAmountUnits(amountOfferedUnits ?? amountOffered, 'amountOfferedUnits');
  const expectedAmount = normalizeAmountUnits(amountExpectedUnits ?? amountExpected, 'amountExpectedUnits');
  if (offeredAmount <= 0n || expectedAmount <= 0n) {
    throw new Error('tx5 token trade amounts must be positive');
  }
  const fields = [
    offeredId.toString(36),
    desiredId.toString(36),
    offeredAmount.toString(36),
    expectedAmount.toString(36),
    stop ? '1' : '0',
    post ? '1' : '0'
  ];
  return `${TRADELAYER_MARKER}${TX5_TOKEN_TRADE_TYPE.toString(36)}${fields.join(',')}`;
}

function decodeTradeLayerTx5TokenTradePayload(payloadText) {
  const payload = normalizeString(payloadText, 'payloadText');
  const prefix = `${TRADELAYER_MARKER}${TX5_TOKEN_TRADE_TYPE.toString(36)}`;
  if (!payload.startsWith(prefix)) {
    throw new Error('payload is not a TradeLayer tx5 token-token trade payload');
  }
  const parts = payload.slice(prefix.length).split(',');
  const propertyIdOffered = parseBase36SafeInteger(parts[0] || '', 'propertyIdOffered');
  const propertyIdDesired = parseBase36SafeInteger(parts[1] || '', 'propertyIdDesired');
  const amountOfferedUnits = parseBase36BigInt(parts[2] || '', 'amountOfferedUnits');
  const amountExpectedUnits = parseBase36BigInt(parts[3] || '', 'amountExpectedUnits');
  if (
    propertyIdOffered <= 0 ||
    propertyIdDesired <= 0 ||
    amountOfferedUnits <= 0n ||
    amountExpectedUnits <= 0n
  ) {
    throw new Error('invalid TradeLayer tx5 token-token trade body');
  }
  return {
    marker: TRADELAYER_MARKER,
    txType: TX5_TOKEN_TRADE_TYPE,
    propertyIdOffered,
    propertyIdDesired,
    amountOfferedUnits: amountOfferedUnits.toString(),
    amountExpectedUnits: amountExpectedUnits.toString(),
    stop: parts[4] === '1' || String(parts[4] || '').toLowerCase() === 'true',
    post: parts[5] === '1' || String(parts[5] || '').toLowerCase() === 'true'
  };
}

function buildTradeLayerTx6CancelOrderPayload({
  isContract = false,
  offeredPropertyId,
  desiredPropertyId = 0,
  contractId,
  cancelAll = false,
  cancelParams = {}
}) {
  const contractFlag = isContract ? '1' : '0';
  const id = normalizePositiveInteger(isContract ? contractId ?? offeredPropertyId : offeredPropertyId, 'offeredPropertyId');
  const fields = [contractFlag, id.toString(36)];
  if (!isContract) fields.push(normalizePositiveInteger(desiredPropertyId, 'desiredPropertyId').toString(36));
  fields.push(cancelAll ? '1' : '0');
  if (cancelParams.txid) {
    fields.push(String(cancelParams.txid));
  } else if (cancelParams.price !== undefined || cancelParams.side !== undefined) {
    const price = normalizeNonNegativeInteger(cancelParams.price ?? 0, 'cancelPrice');
    fields.push(price.toString(36), String(cancelParams.side ?? '0'));
  }
  return `${TRADELAYER_MARKER}${TX6_CANCEL_ORDER_TYPE.toString(36)}${fields.join(',')}`;
}

function decodeTradeLayerTx6CancelOrderPayload(payloadText) {
  const payload = normalizeString(payloadText, 'payloadText');
  const prefix = `${TRADELAYER_MARKER}${TX6_CANCEL_ORDER_TYPE.toString(36)}`;
  if (!payload.startsWith(prefix)) throw new Error('payload is not a TradeLayer tx6 cancel order payload');
  const parts = payload.slice(prefix.length).split(',');
  const isContract = parts[0] === '1' || String(parts[0]).toLowerCase() === 'true';
  const offeredPropertyId = parseBase36SafeInteger(parts[1] || '', 'offeredPropertyId');
  let desiredPropertyId = 0;
  let cancelAllIndex = 2;
  if (!isContract) {
    desiredPropertyId = parseBase36SafeInteger(parts[2] || '', 'desiredPropertyId');
    cancelAllIndex = 3;
  }
  const cancelAll = parts[cancelAllIndex] === '1';
  const tail = parts.slice(cancelAllIndex + 1);
  const cancelParams = {};
  if (tail[0]) {
    if (tail[0].length > 20) {
      cancelParams.txid = tail[0];
    } else {
      cancelParams.price = parseBase36SafeInteger(tail[0], 'cancelPrice');
      cancelParams.side = tail[1] || '0';
    }
  }
  return {
    marker: TRADELAYER_MARKER,
    txType: TX6_CANCEL_ORDER_TYPE,
    isContract,
    offeredPropertyId,
    desiredPropertyId,
    cancelAll,
    cancelParams
  };
}

function buildTradeLayerTx7CreateWhitelistPayload({ backupAddress = '', name, url = '', description = '' }) {
  return `${TRADELAYER_MARKER}${TX7_CREATE_WHITELIST_TYPE.toString(36)}${[
    String(backupAddress || ''),
    normalizeString(name, 'name'),
    String(url || ''),
    String(description || '')
  ].join(',')}`;
}

function decodeTradeLayerTx7CreateWhitelistPayload(payloadText) {
  const payload = normalizeString(payloadText, 'payloadText');
  const prefix = `${TRADELAYER_MARKER}${TX7_CREATE_WHITELIST_TYPE.toString(36)}`;
  if (!payload.startsWith(prefix)) throw new Error('payload is not a TradeLayer tx7 whitelist payload');
  const parts = payload.slice(prefix.length).split(',');
  return {
    marker: TRADELAYER_MARKER,
    txType: TX7_CREATE_WHITELIST_TYPE,
    backupAddress: parts[0] || '',
    name: parts[1] || '',
    url: parts[2] || '',
    description: parts.slice(3).join(',') || ''
  };
}

function buildTradeLayerTx8UpdateAdminPayload({
  newAddress,
  whitelist = false,
  oracle = false,
  token = false,
  id,
  updateBackup = false
}) {
  return `${TRADELAYER_MARKER}${TX8_UPDATE_ADMIN_TYPE.toString(36)}${[
    normalizeString(newAddress, 'newAddress'),
    whitelist ? '1' : '0',
    oracle ? '1' : '0',
    token ? '1' : '0',
    normalizePositiveInteger(id, 'id').toString(36),
    updateBackup ? '1' : '0'
  ].join(',')}`;
}

function decodeTradeLayerTx8UpdateAdminPayload(payloadText) {
  const payload = normalizeString(payloadText, 'payloadText');
  const prefix = `${TRADELAYER_MARKER}${TX8_UPDATE_ADMIN_TYPE.toString(36)}`;
  if (!payload.startsWith(prefix)) throw new Error('payload is not a TradeLayer tx8 update admin payload');
  const parts = payload.slice(prefix.length).split(',');
  return {
    marker: TRADELAYER_MARKER,
    txType: TX8_UPDATE_ADMIN_TYPE,
    newAddress: parts[0] || '',
    whitelist: parts[1] === '1',
    oracle: parts[2] === '1',
    token: parts[3] === '1',
    id: parseBase36SafeInteger(parts[4] || '', 'id'),
    updateBackup: parts[5] === '1'
  };
}

function buildTradeLayerTx9AttestationPayload({ revoke = false, id, targetAddress, metaData = '' }) {
  return `${TRADELAYER_MARKER}${TX9_ATTESTATION_TYPE.toString(36)}${[
    revoke ? '1' : '0',
    normalizePositiveInteger(id, 'id').toString(36),
    normalizeString(targetAddress, 'targetAddress'),
    String(metaData || '')
  ].join(',')}`;
}

function decodeTradeLayerTx9AttestationPayload(payloadText) {
  const payload = normalizeString(payloadText, 'payloadText');
  const prefix = `${TRADELAYER_MARKER}${TX9_ATTESTATION_TYPE.toString(36)}`;
  if (!payload.startsWith(prefix)) throw new Error('payload is not a TradeLayer tx9 attestation payload');
  const parts = payload.slice(prefix.length).split(',');
  return {
    marker: TRADELAYER_MARKER,
    txType: TX9_ATTESTATION_TYPE,
    revoke: parts[0] === '1',
    id: parseBase36SafeInteger(parts[1] || '', 'id'),
    targetAddress: parts[2] || '',
    metaData: (parts.slice(3).join(',') || '').toUpperCase()
  };
}

function buildTradeLayerTx10AmmPoolPayload({ isRedeem = false, isContract = false, id, amountUnits, amount, id2 = 0, amount2Units, amount2 = 0 }) {
  return `${TRADELAYER_MARKER}${TX10_AMM_POOL_TYPE.toString(36)}${[
    isRedeem ? '1' : '0',
    isContract ? '1' : '0',
    normalizePositiveInteger(id, 'id').toString(36),
    normalizeAmountUnits(amountUnits ?? amount, 'amountUnits').toString(36),
    normalizeNonNegativeInteger(id2, 'id2').toString(36),
    normalizeAmountUnits(amount2Units ?? amount2, 'amount2Units').toString(36)
  ].join(',')}`;
}

function decodeTradeLayerTx10AmmPoolPayload(payloadText) {
  const payload = normalizeString(payloadText, 'payloadText');
  const prefix = `${TRADELAYER_MARKER}${TX10_AMM_POOL_TYPE.toString(36)}`;
  if (!payload.startsWith(prefix)) throw new Error('payload is not a TradeLayer tx10 AMM payload');
  const parts = payload.slice(prefix.length).split(',');
  return {
    marker: TRADELAYER_MARKER,
    txType: TX10_AMM_POOL_TYPE,
    isRedeem: parts[0] === '1',
    isContract: parts[1] === '1',
    id: parseBase36SafeInteger(parts[2] || '', 'id'),
    amountUnits: parseBase36BigInt(parts[3] || '0', 'amountUnits').toString(),
    id2: parseBase36SafeInteger(parts[4] || '0', 'id2'),
    amount2Units: parseBase36BigInt(parts[5] || '0', 'amount2Units').toString()
  };
}

function buildTradeLayerTx11GrantManagedPayload({
  propertyId,
  amountGrantedUnits,
  amountGranted,
  addressToGrantTo,
  redeemAddress,
  dlcTemplateId = '',
  dlcContractId = '',
  settlementState = '',
  dlcHash = '',
  commitClearlistId = null
}) {
  const fields = [
    normalizePositiveInteger(propertyId, 'propertyId').toString(36),
    normalizeAmountUnits(amountGrantedUnits ?? amountGranted, 'amountGrantedUnits').toString(36),
    normalizeString(addressToGrantTo || redeemAddress, 'addressToGrantTo'),
    '',
    String(dlcTemplateId || ''),
    String(dlcContractId || ''),
    String(settlementState || ''),
    String(dlcHash || '')
  ];
  if (commitClearlistId !== null && commitClearlistId !== undefined) {
    fields.push(normalizeNonNegativeInteger(commitClearlistId, 'commitClearlistId').toString(36));
  }
  return `${TRADELAYER_MARKER}${TX11_GRANT_MANAGED_TYPE.toString(36)}${fields.join(',')}`;
}

function decodeTradeLayerTx11GrantManagedPayload(payloadText) {
  const payload = normalizeString(payloadText, 'payloadText');
  const prefix = `${TRADELAYER_MARKER}${TX11_GRANT_MANAGED_TYPE.toString(36)}`;
  if (!payload.startsWith(prefix)) throw new Error('payload is not a TradeLayer tx11 grant payload');
  const parts = payload.slice(prefix.length).split(',');
  return {
    marker: TRADELAYER_MARKER,
    txType: TX11_GRANT_MANAGED_TYPE,
    propertyId: parseBase36SafeInteger(parts[0] || '', 'propertyId'),
    amountGrantedUnits: parseBase36BigInt(parts[1] || '0', 'amountGrantedUnits').toString(),
    addressToGrantTo: parts[2] || '',
    dlcHash: parts[7] || parts[3] || '',
    dlcTemplateId: parts[4] || '',
    dlcContractId: parts[5] || '',
    settlementState: parts[6] || '',
    commitClearlistId: parts[8] ? parseBase36SafeInteger(parts[8], 'commitClearlistId') : null
  };
}

function buildTradeLayerTx12RedeemManagedPayload({
  propertyId,
  amountDestroyedUnits,
  amountDestroyed,
  dlcTemplateId = '',
  dlcContractId = '',
  settlementState = ''
}) {
  return `${TRADELAYER_MARKER}${TX12_REDEEM_MANAGED_TYPE.toString(36)}${[
    normalizePositiveInteger(propertyId, 'propertyId').toString(36),
    normalizeAmountUnits(amountDestroyedUnits ?? amountDestroyed, 'amountDestroyedUnits').toString(36),
    String(dlcTemplateId || ''),
    String(dlcContractId || ''),
    String(settlementState || '')
  ].join(',')}`;
}

function decodeTradeLayerTx12RedeemManagedPayload(payloadText) {
  const payload = normalizeString(payloadText, 'payloadText');
  const prefix = `${TRADELAYER_MARKER}${TX12_REDEEM_MANAGED_TYPE.toString(36)}`;
  if (!payload.startsWith(prefix)) throw new Error('payload is not a TradeLayer tx12 redeem payload');
  const parts = payload.slice(prefix.length).split(',');
  return {
    marker: TRADELAYER_MARKER,
    txType: TX12_REDEEM_MANAGED_TYPE,
    propertyId: parseBase36SafeInteger(parts[0] || '', 'propertyId'),
    amountDestroyedUnits: parseBase36BigInt(parts[1] || '0', 'amountDestroyedUnits').toString(),
    dlcTemplateId: parts[2] || '',
    dlcContractId: parts[3] || '',
    settlementState: parts[4] || ''
  };
}

function buildTradeLayerTx13CreateOraclePayload({
  ticker,
  url = '',
  backupAddress = '',
  whitelists = [],
  lag = 0,
  oracleRegistry = ''
}) {
  return `${TRADELAYER_MARKER}${TX13_CREATE_ORACLE_TYPE.toString(36)}${[
    normalizeString(ticker, 'ticker'),
    String(url || ''),
    String(backupAddress || ''),
    (Array.isArray(whitelists) ? whitelists : [whitelists])
      .filter(value => value !== undefined && value !== null && value !== '')
      .map(value => normalizeNonNegativeInteger(value, 'whitelistId').toString(36))
      .join(';'),
    normalizeNonNegativeInteger(lag, 'lag').toString(36),
    String(oracleRegistry || '')
  ].join(',')}`;
}

function decodeTradeLayerTx13CreateOraclePayload(payloadText) {
  const payload = normalizeString(payloadText, 'payloadText');
  const prefix = `${TRADELAYER_MARKER}${TX13_CREATE_ORACLE_TYPE.toString(36)}`;
  if (!payload.startsWith(prefix)) throw new Error('payload is not a TradeLayer tx13 oracle-create payload');
  const parts = payload.slice(prefix.length).split(',');
  return {
    marker: TRADELAYER_MARKER,
    txType: TX13_CREATE_ORACLE_TYPE,
    ticker: parts[0] || '',
    url: parts[1] || '',
    backupAddress: parts[2] || '',
    whitelists: parts[3] ? parts[3].split(/[;:]/).filter(Boolean).map(value => parseBase36SafeInteger(value, 'whitelistId')) : [],
    lag: parseBase36SafeInteger(parts[4] || '0', 'lag'),
    oracleRegistry: parts[5] || ''
  };
}

function buildTradeLayerTx23ChannelPnlPayload({
  txidNeutralized1 = '',
  txidNeutralized2 = '',
  markPrice,
  settleType = 2,
  columnAIsSeller = false,
  columnAIsMaker = false,
  netAmountUnits,
  netAmount,
  expiryBlock = 0,
  blockStart,
  blockEnd,
  propertyId,
  aPaysBDirection,
  channelRoot = '',
  totalContracts,
  neutralizedCount
}) {
  const mark = normalizeString(String(markPrice), 'markPrice');
  const amount = normalizeAmountUnits(netAmountUnits ?? netAmount, 'netAmountUnits');
  if (amount <= 0n) throw new Error('tx23 netAmountUnits must be positive');
  const type = normalizeNonNegativeInteger(settleType, 'settleType');
  const fields = [
    String(txidNeutralized1 || ''),
    String(txidNeutralized2 || ''),
    encodeBase94Decimal(mark, 'markPrice'),
    type.toString(),
    columnAIsSeller ? '1' : '0',
    columnAIsMaker ? '1' : '0',
    encodeBase94Integer(amount, 'netAmountUnits'),
    encodeBase94Integer(expiryBlock, 'expiryBlock')
  ];
  if (
    blockStart !== undefined ||
    blockEnd !== undefined ||
    propertyId !== undefined ||
    aPaysBDirection !== undefined ||
    channelRoot ||
    totalContracts !== undefined ||
    neutralizedCount !== undefined
  ) {
    fields.push(
      encodeBase94Integer(blockStart || 0, 'blockStart'),
      encodeBase94Integer(blockEnd || 0, 'blockEnd'),
      encodeBase94Integer(propertyId || 0, 'propertyId'),
      aPaysBDirection ? '1' : '0',
      String(channelRoot || ''),
      encodeBase94Integer(totalContracts || 0, 'totalContracts'),
      encodeBase94Integer(neutralizedCount || 0, 'neutralizedCount')
    );
  }
  return `${TRADELAYER_MARKER}${TX23_CHANNEL_PNL_TYPE.toString(36)}${fields.join(',')}`;
}

function decodeTradeLayerTx23ChannelPnlPayload(payloadText) {
  const payload = normalizeString(payloadText, 'payloadText');
  const prefix = `${TRADELAYER_MARKER}${TX23_CHANNEL_PNL_TYPE.toString(36)}`;
  if (!payload.startsWith(prefix)) {
    throw new Error('payload is not a TradeLayer tx23 channel PNL payload');
  }
  const parts = payload.slice(prefix.length).split(',');
  const markPrice = decodeBase94DecimalString(parts[2] || BASE94_CHARS[0], 'markPrice');
  const netAmountUnits = decodeBase94Integer(parts[6] || BASE94_CHARS[0], 'netAmountUnits');
  const propertyId = parts[10] ? Number(decodeBase94Integer(parts[10], 'propertyId')) : undefined;
  if (netAmountUnits <= 0n) throw new Error('invalid TradeLayer tx23 net amount');
  return {
    marker: TRADELAYER_MARKER,
    txType: TX23_CHANNEL_PNL_TYPE,
    txidNeutralized1: parts[0] || '',
    txidNeutralized2: parts[1] || '',
    markPrice,
    scaledMarkPrice: priceToScaledInt(markPrice).toString(),
    settleType: normalizeNonNegativeInteger(parts[3] || 0, 'settleType'),
    columnAIsSeller: parts[4] === '1',
    columnAIsMaker: parts[5] === '1',
    netAmountUnits: netAmountUnits.toString(),
    expiryBlock: Number(decodeBase94Integer(parts[7] || BASE94_CHARS[0], 'expiryBlock')),
    blockStart: parts[8] ? Number(decodeBase94Integer(parts[8], 'blockStart')) : undefined,
    blockEnd: parts[9] ? Number(decodeBase94Integer(parts[9], 'blockEnd')) : undefined,
    propertyId,
    aPaysBDirection: parts[11] ? parts[11] === '1' : undefined,
    channelRoot: parts[12] || '',
    totalContracts: parts[13] ? Number(decodeBase94Integer(parts[13], 'totalContracts')) : undefined,
    neutralizedCount: parts[14] ? Number(decodeBase94Integer(parts[14], 'neutralizedCount')) : undefined
  };
}

function normalizeRelayBlob(relayBlob) {
  if (relayBlob === undefined || relayBlob === null || relayBlob === '') return '';
  if (typeof relayBlob === 'object') {
    return `b64:${Buffer.from(canonicalStringify(relayBlob), 'utf8').toString('base64')}`;
  }
  const text = String(relayBlob);
  return text.startsWith('b64:') ? text : `b64:${Buffer.from(text, 'utf8').toString('base64')}`;
}

function decodeRelayBlob(relayBlob) {
  const text = String(relayBlob || '');
  if (!text) return null;
  const raw = text.startsWith('b64:') ? Buffer.from(text.slice(4), 'base64').toString('utf8') : text;
  try {
    return JSON.parse(raw);
  } catch (_) {
    return { raw };
  }
}

function buildTradeLayerTx30StateRelayPayload({
  action = 2,
  oracleId,
  stakedPropertyId = 0,
  amountUnits = 0n,
  amount = 0n,
  accusedAddress = '',
  evidenceHash = '',
  relayType = 1,
  stateHash,
  dlcRef,
  settlementState = 'SWEEP_READY',
  relayBlob = '',
  autoRoll = false,
  nextDlcRef = ''
}) {
  const act = normalizeNonNegativeInteger(action, 'action');
  const id = normalizePositiveInteger(oracleId, 'oracleId');
  const stakedId = normalizeNonNegativeInteger(stakedPropertyId, 'stakedPropertyId');
  const amountValue = normalizeAmountUnits(amountUnits ?? amount, 'amountUnits');
  const fields = [
    act.toString(36),
    id.toString(36),
    stakedId.toString(36),
    amountValue.toString(36),
    String(accusedAddress || ''),
    String(evidenceHash || ''),
    normalizeNonNegativeInteger(relayType, 'relayType').toString(36),
    normalizeString(stateHash, 'stateHash'),
    normalizeString(dlcRef, 'dlcRef'),
    normalizeString(settlementState, 'settlementState'),
    normalizeRelayBlob(relayBlob),
    autoRoll ? '1' : '0',
    String(nextDlcRef || '')
  ];
  return `${TRADELAYER_MARKER}${TX30_STATE_RELAY_TYPE.toString(36)}${fields.join(',')}`;
}

function decodeTradeLayerTx30StateRelayPayload(payloadText) {
  const payload = normalizeString(payloadText, 'payloadText');
  const prefix = `${TRADELAYER_MARKER}${TX30_STATE_RELAY_TYPE.toString(36)}`;
  if (!payload.startsWith(prefix)) {
    throw new Error('payload is not a TradeLayer tx30 state relay payload');
  }
  const parts = payload.slice(prefix.length).split(',');
  return {
    marker: TRADELAYER_MARKER,
    txType: TX30_STATE_RELAY_TYPE,
    action: parseBase36SafeInteger(parts[0] || '0', 'action'),
    oracleId: parseBase36SafeInteger(parts[1] || '', 'oracleId'),
    stakedPropertyId: parseBase36SafeInteger(parts[2] || '0', 'stakedPropertyId'),
    amountUnits: parseBase36BigInt(parts[3] || '0', 'amountUnits').toString(),
    accusedAddress: parts[4] || '',
    evidenceHash: parts[5] || '',
    relayType: parseBase36SafeInteger(parts[6] || '0', 'relayType'),
    stateHash: parts[7] || '',
    dlcRef: parts[8] || '',
    settlementState: parts[9] || '',
    relayBlob: parts[10] || '',
    autoRoll: parts[11] === '1',
    nextDlcRef: parts[12] || ''
  };
}

function encodeTx33AmountUnits(amountUnits) {
  return `${normalizeAmountUnits(amountUnits, 'amountUnits').toString(36)}~`;
}

function decodeTx33AmountUnits(encoded) {
  const text = encoded === undefined || encoded === null ? '' : String(encoded).trim();
  if (!text) return 0n;
  const hasDecimalMarker = text.endsWith('~');
  return parseBase36BigInt(hasDecimalMarker ? text.slice(0, -1) : text, 'tx33.amount');
}

function buildTradeLayerTx33ColoredCoinPayload({
  encodeDecodeRecode,
  propertyId,
  amountUnits = 0n,
  satsRatio = 1,
  homeAddress = '',
  coloredOutputRef = '',
  coloredOutput = '',
  outputRef = '',
  tapAssetId = '',
  proofRoot = '',
  rfqId = '',
  bitvmStatusRef = '',
  commitmentId = '',
  previousOutputRef = '',
  newColoredOutputRef = ''
}) {
  const op = normalizeNonNegativeInteger(encodeDecodeRecode, 'encodeDecodeRecode');
  if (![0, 1, 2].includes(op)) throw new Error('encodeDecodeRecode must be 0, 1, or 2');
  const id = normalizePositiveInteger(propertyId, 'propertyId');
  const ratio = normalizePositiveInteger(satsRatio, 'satsRatio');
  const fields = [
    String(op),
    id.toString(36),
    ratio.toString(36),
    String(homeAddress || ''),
    amountUnits === '' ? '' : encodeTx33AmountUnits(amountUnits),
    String(coloredOutputRef || coloredOutput || outputRef || ''),
    String(tapAssetId || ''),
    String(proofRoot || ''),
    String(rfqId || ''),
    String(bitvmStatusRef || ''),
    String(commitmentId || ''),
    String(previousOutputRef || ''),
    String(newColoredOutputRef || '')
  ];
  return `${TRADELAYER_MARKER}${TX33_COLORED_COIN_TYPE.toString(36)}${fields.join(',')}`;
}

function decodeTradeLayerTx33ColoredCoinPayload(payloadText) {
  const payload = normalizeString(payloadText, 'payloadText');
  const prefix = `${TRADELAYER_MARKER}${TX33_COLORED_COIN_TYPE.toString(36)}`;
  if (!payload.startsWith(prefix)) {
    throw new Error('payload is not a TradeLayer tx33 colored coin payload');
  }
  const parts = payload.slice(prefix.length).split(',');
  const op = Number(parts[0]);
  if (![0, 1, 2].includes(op)) throw new Error('invalid TradeLayer tx33 encodeDecodeRecode');
  const propertyId = parseBase36SafeInteger(parts[1] || '', 'propertyId');
  const satsRatio = parseBase36SafeInteger(parts[2] || '1', 'satsRatio');
  if (propertyId <= 0 || satsRatio <= 0) throw new Error('invalid TradeLayer tx33 body');
  return {
    marker: TRADELAYER_MARKER,
    txType: TX33_COLORED_COIN_TYPE,
    encodeDecodeRecode: op,
    propertyId,
    satsRatio,
    homeAddress: parts[3] || '',
    amountUnits: decodeTx33AmountUnits(parts[4]).toString(),
    coloredOutputRef: parts[5] || '',
    coloredOutput: parts[5] || '',
    tapAssetId: parts[6] || '',
    proofRoot: parts[7] || '',
    rfqId: parts[8] || '',
    bitvmStatusRef: parts[9] || '',
    commitmentId: parts[10] || '',
    previousOutputRef: parts[11] || '',
    newColoredOutputRef: parts[12] || ''
  };
}

function encodeTradeLayerPublishOracleData({ oracleId, price }) {
  const id = normalizePositiveInteger(oracleId, 'oracleId');
  const scaledPrice = priceToScaledInt(price);
  return `${TRADELAYER_MARKER}${TX14_ORACLE_PUBLISH_TYPE.toString(36)}${id.toString(36)},${scaledPrice.toString(36)}`;
}

function decodeTradeLayerPublishOracleData(payloadText) {
  const payload = normalizeString(payloadText, 'payloadText');
  const prefix = `${TRADELAYER_MARKER}${TX14_ORACLE_PUBLISH_TYPE.toString(36)}`;
  if (!payload.startsWith(prefix)) {
    throw new Error('payload is not a TradeLayer tx14 oracle publication');
  }
  const [oraclePart, pricePart] = payload.slice(prefix.length).split(',');
  const oracleId = parseInt(oraclePart, 36);
  const scaledPrice = BigInt(parseInt(pricePart || '0', 36));
  if (!Number.isSafeInteger(oracleId) || oracleId <= 0 || scaledPrice <= 0n) {
    throw new Error('invalid TradeLayer oracle publication body');
  }
  return {
    marker: TRADELAYER_MARKER,
    txType: TX14_ORACLE_PUBLISH_TYPE,
    oracleId,
    scaledPrice: scaledPrice.toString(),
    price: scaledIntToPriceString(scaledPrice)
  };
}

function buildTradeLayerTx34ZkBatchMovePayload({
  envelopeId,
  movementRoot,
  proofHash,
  verifierId = zkConsensusEnvelope.DEFAULT_ZK_VERIFIER_ID,
  witnessBlobHash = '',
  signedL1TxHash = '',
  batchL2TxHash = ''
}) {
  const fields = [
    normalizeString(envelopeId, 'envelopeId'),
    normalizeString(movementRoot, 'movementRoot'),
    normalizeString(proofHash, 'proofHash'),
    normalizeString(verifierId, 'verifierId'),
    String(witnessBlobHash || ''),
    String(signedL1TxHash || ''),
    String(batchL2TxHash || '')
  ];
  return `${TRADELAYER_MARKER}${TX34_ZK_BATCH_MOVE_TYPE.toString(36)}${fields.join(',')}`;
}

function decodeTradeLayerTx34ZkBatchMovePayload(payloadText) {
  const payload = normalizeString(payloadText, 'payloadText');
  const prefix = `${TRADELAYER_MARKER}${TX34_ZK_BATCH_MOVE_TYPE.toString(36)}`;
  if (!payload.startsWith(prefix)) {
    throw new Error('payload is not a TradeLayer tx34 ZK batch move payload');
  }
  const parts = payload.slice(prefix.length).split(',');
  return {
    marker: TRADELAYER_MARKER,
    txType: TX34_ZK_BATCH_MOVE_TYPE,
    envelopeId: parts[0] || '',
    movementRoot: parts[1] || '',
    proofHash: parts[2] || '',
    verifierId: parts[3] || '',
    witnessBlobHash: parts[4] || '',
    signedL1TxHash: parts[5] || '',
    batchL2TxHash: parts[6] || ''
  };
}

function buildTradeLayerTx15CloseOraclePayload({ oracleId, id }) {
  return `${TRADELAYER_MARKER}${TX15_CLOSE_ORACLE_TYPE.toString(36)}${normalizePositiveInteger(
    oracleId ?? id,
    'oracleId'
  ).toString(36)}`;
}

function decodeTradeLayerTx15CloseOraclePayload(payloadText) {
  const payload = normalizeString(payloadText, 'payloadText');
  const prefix = `${TRADELAYER_MARKER}${TX15_CLOSE_ORACLE_TYPE.toString(36)}`;
  if (!payload.startsWith(prefix)) throw new Error('payload is not a TradeLayer tx15 close-oracle payload');
  return {
    marker: TRADELAYER_MARKER,
    txType: TX15_CLOSE_ORACLE_TYPE,
    oracleId: parseBase36SafeInteger(payload.slice(prefix.length) || '', 'oracleId')
  };
}

function encodeOnChainDataPairs(onChainData = []) {
  if (!Array.isArray(onChainData) || onChainData.length === 0) return '';
  return onChainData
    .map(pair => {
      const values = Array.isArray(pair?.[0]) ? pair[0] : pair;
      const left = values?.[0] === null || values?.[0] === undefined ? 0 : normalizeNonNegativeInteger(values[0], 'onChainData.left');
      const right = values?.[1] === null || values?.[1] === undefined ? 0 : normalizeNonNegativeInteger(values[1], 'onChainData.right');
      return `${left.toString(36)}:${right.toString(36)}`;
    })
    .join(';');
}

function decodeOnChainDataPairs(value = '') {
  if (!value) return [];
  return value.split(';').filter(Boolean).map(pair => {
    const [left = '0', right = '0'] = pair.split(':');
    return [parseBase36SafeInteger(left || '0', 'onChainData.left'), parseBase36SafeInteger(right || '0', 'onChainData.right')];
  });
}

function buildTradeLayerTx16CreateContractPayload({
  native = false,
  underlyingOracleId = 0,
  onChainData = [],
  notionalPropertyId = 0,
  notionalValue,
  notionalValueUnits,
  collateralPropertyId,
  leverage,
  expiryPeriod = 0,
  series = 0,
  inverse = false,
  fee = false,
  whitelist = 0
}) {
  const notional = normalizeAmountUnits(notionalValueUnits ?? notionalValue, 'notionalValueUnits');
  if (notional <= 0n) throw new Error('tx16 notionalValueUnits must be positive');
  const lev = normalizePositiveInteger(leverage, 'leverage');
  return `${TRADELAYER_MARKER}${TX16_CREATE_CONTRACT_TYPE.toString(36)}${[
    native ? '1' : '0',
    normalizeNonNegativeInteger(underlyingOracleId, 'underlyingOracleId').toString(36),
    encodeOnChainDataPairs(onChainData),
    normalizeNonNegativeInteger(notionalPropertyId, 'notionalPropertyId').toString(36),
    notional.toString(36),
    normalizePositiveInteger(collateralPropertyId, 'collateralPropertyId').toString(36),
    lev.toString(36),
    normalizeNonNegativeInteger(expiryPeriod, 'expiryPeriod').toString(36),
    normalizeNonNegativeInteger(series, 'series').toString(36),
    inverse ? '1' : '0',
    fee ? '1' : '0',
    normalizeNonNegativeInteger(whitelist, 'whitelist').toString(36)
  ].join(',')}`;
}

function decodeTradeLayerTx16CreateContractPayload(payloadText) {
  const payload = normalizeString(payloadText, 'payloadText');
  const prefix = `${TRADELAYER_MARKER}${TX16_CREATE_CONTRACT_TYPE.toString(36)}`;
  if (!payload.startsWith(prefix)) throw new Error('payload is not a TradeLayer tx16 contract-create payload');
  const parts = payload.slice(prefix.length).split(',');
  return {
    marker: TRADELAYER_MARKER,
    txType: TX16_CREATE_CONTRACT_TYPE,
    native: parts[0] === '1',
    underlyingOracleId: parseBase36SafeInteger(parts[1] || '0', 'underlyingOracleId'),
    onChainData: decodeOnChainDataPairs(parts[2] || ''),
    notionalPropertyId: parseBase36SafeInteger(parts[3] || '0', 'notionalPropertyId'),
    notionalValueUnits: parseBase36BigInt(parts[4] || '0', 'notionalValueUnits').toString(),
    collateralPropertyId: parseBase36SafeInteger(parts[5] || '', 'collateralPropertyId'),
    leverage: parseBase36SafeInteger(parts[6] || '', 'leverage'),
    expiryPeriod: parseBase36SafeInteger(parts[7] || '0', 'expiryPeriod'),
    series: parseBase36SafeInteger(parts[8] || '0', 'series'),
    inverse: parts[9] === '1',
    fee: parts[10] === '1',
    whitelist: parseBase36SafeInteger(parts[11] || '0', 'whitelist')
  };
}

function buildTradeLayerTx17ExerciseDerivativePayload({ derivativeContractId, contractId, amount }) {
  return `${TRADELAYER_MARKER}${TX17_EXERCISE_DERIVATIVE_TYPE.toString(36)}${[
    normalizePositiveInteger(derivativeContractId ?? contractId, 'derivativeContractId').toString(36),
    normalizePositiveInteger(amount, 'amount').toString(36)
  ].join(',')}`;
}

function decodeTradeLayerTx17ExerciseDerivativePayload(payloadText) {
  const payload = normalizeString(payloadText, 'payloadText');
  const prefix = `${TRADELAYER_MARKER}${TX17_EXERCISE_DERIVATIVE_TYPE.toString(36)}`;
  if (!payload.startsWith(prefix)) throw new Error('payload is not a TradeLayer tx17 exercise payload');
  const [contractPart, amountPart] = payload.slice(prefix.length).split(',');
  return {
    marker: TRADELAYER_MARKER,
    txType: TX17_EXERCISE_DERIVATIVE_TYPE,
    derivativeContractId: parseBase36SafeInteger(contractPart || '', 'derivativeContractId'),
    amount: parseBase36SafeInteger(amountPart || '', 'amount')
  };
}

function buildTradeLayerTx18TradeContractOnchainPayload({
  contractId,
  price,
  scaledPrice,
  amount,
  sell = false,
  insurance = false,
  reduce = false,
  post = false,
  stop = false
}) {
  const priceValue = scaledPrice !== undefined ? normalizeAmountUnits(scaledPrice, 'scaledPrice') : priceToScaledInt(price);
  return `${TRADELAYER_MARKER}${TX18_TRADE_CONTRACT_ONCHAIN_TYPE.toString(36)}${[
    normalizePositiveInteger(contractId, 'contractId').toString(36),
    priceValue.toString(36),
    normalizePositiveInteger(amount, 'amount').toString(36),
    sell ? '1' : '0',
    insurance ? '1' : '0',
    reduce ? '1' : '0',
    post ? '1' : '0',
    stop ? '1' : '0'
  ].join(',')}`;
}

function decodeTradeLayerTx18TradeContractOnchainPayload(payloadText) {
  const payload = normalizeString(payloadText, 'payloadText');
  const prefix = `${TRADELAYER_MARKER}${TX18_TRADE_CONTRACT_ONCHAIN_TYPE.toString(36)}`;
  if (!payload.startsWith(prefix)) throw new Error('payload is not a TradeLayer tx18 contract trade payload');
  const parts = payload.slice(prefix.length).split(',');
  const scaledPrice = parseBase36BigInt(parts[1] || '0', 'scaledPrice');
  return {
    marker: TRADELAYER_MARKER,
    txType: TX18_TRADE_CONTRACT_ONCHAIN_TYPE,
    contractId: parseBase36SafeInteger(parts[0] || '', 'contractId'),
    scaledPrice: scaledPrice.toString(),
    price: scaledIntToPriceString(scaledPrice),
    amount: parseBase36SafeInteger(parts[2] || '', 'amount'),
    sell: parts[3] === '1',
    insurance: parts[4] === '1',
    reduce: parts[5] === '1',
    post: parts[6] === '1',
    stop: parts[7] === '1'
  };
}

function buildTradeLayerTx19TradeContractChannelPayload({
  contractId,
  price,
  scaledPrice,
  amount,
  columnAIsSeller = false,
  expiryBlock = 0,
  insurance = false,
  columnAIsMaker = false
}) {
  const priceValue = scaledPrice !== undefined ? normalizeAmountUnits(scaledPrice, 'scaledPrice') : priceToScaledInt(price);
  return `${TRADELAYER_MARKER}${TX19_TRADE_CONTRACT_CHANNEL_TYPE.toString(36)}${[
    normalizePositiveInteger(contractId, 'contractId').toString(36),
    priceValue.toString(36),
    normalizePositiveInteger(amount, 'amount').toString(36),
    columnAIsSeller ? '1' : '0',
    normalizeNonNegativeInteger(expiryBlock, 'expiryBlock').toString(36),
    insurance ? '1' : '0',
    columnAIsMaker ? '1' : '0'
  ].join(',')}`;
}

function decodeTradeLayerTx19TradeContractChannelPayload(payloadText) {
  const payload = normalizeString(payloadText, 'payloadText');
  const prefix = `${TRADELAYER_MARKER}${TX19_TRADE_CONTRACT_CHANNEL_TYPE.toString(36)}`;
  if (!payload.startsWith(prefix)) throw new Error('payload is not a TradeLayer tx19 channel contract trade payload');
  const parts = payload.slice(prefix.length).split(',');
  const scaledPrice = parseBase36BigInt(parts[1] || '0', 'scaledPrice');
  return {
    marker: TRADELAYER_MARKER,
    txType: TX19_TRADE_CONTRACT_CHANNEL_TYPE,
    contractId: parseBase36SafeInteger(parts[0] || '', 'contractId'),
    scaledPrice: scaledPrice.toString(),
    price: scaledIntToPriceString(scaledPrice),
    amount: parseBase36SafeInteger(parts[2] || '', 'amount'),
    columnAIsSeller: parts[3] === '1',
    expiryBlock: parseBase36SafeInteger(parts[4] || '0', 'expiryBlock'),
    insurance: parts[5] === '1',
    columnAIsMaker: parts[6] === '1'
  };
}

function buildTradeLayerTx20TradeTokensChannelPayload({
  propertyId1,
  propertyId2,
  amountOffered1Units,
  amountOffered1,
  amountDesired2Units,
  amountDesired2,
  columnAIsOfferer = false,
  expiryBlock = 0,
  columnAIsMaker = false,
  id1ColoredOutput = false,
  id2ColoredOutput = false
}) {
  return `${TRADELAYER_MARKER}${TX20_TRADE_TOKENS_CHANNEL_TYPE.toString(36)}${[
    normalizePositiveInteger(propertyId1, 'propertyId1').toString(36),
    normalizePositiveInteger(propertyId2, 'propertyId2').toString(36),
    normalizeAmountUnits(amountOffered1Units ?? amountOffered1, 'amountOffered1Units').toString(36),
    normalizeAmountUnits(amountDesired2Units ?? amountDesired2, 'amountDesired2Units').toString(36),
    columnAIsOfferer ? '1' : '0',
    normalizeNonNegativeInteger(expiryBlock, 'expiryBlock').toString(36),
    columnAIsMaker ? '1' : '0',
    id1ColoredOutput ? '1' : '0',
    id2ColoredOutput ? '1' : '0'
  ].join(',')}`;
}

function decodeTradeLayerTx20TradeTokensChannelPayload(payloadText) {
  const payload = normalizeString(payloadText, 'payloadText');
  const prefix = `${TRADELAYER_MARKER}${TX20_TRADE_TOKENS_CHANNEL_TYPE.toString(36)}`;
  if (!payload.startsWith(prefix)) throw new Error('payload is not a TradeLayer tx20 channel token trade payload');
  const parts = payload.slice(prefix.length).split(',');
  return {
    marker: TRADELAYER_MARKER,
    txType: TX20_TRADE_TOKENS_CHANNEL_TYPE,
    propertyIdOffered: parseBase36SafeInteger(parts[0] || '', 'propertyIdOffered'),
    propertyIdDesired: parseBase36SafeInteger(parts[1] || '', 'propertyIdDesired'),
    amountOfferedUnits: parseBase36BigInt(parts[2] || '0', 'amountOfferedUnits').toString(),
    amountDesiredUnits: parseBase36BigInt(parts[3] || '0', 'amountDesiredUnits').toString(),
    columnAIsOfferer: parts[4] === '1',
    expiryBlock: parseBase36SafeInteger(parts[5] || '0', 'expiryBlock'),
    columnAIsMaker: parts[6] === '1',
    id1ColoredOutput: parts[7] === '1',
    id2ColoredOutput: parts[8] === '1'
  };
}

function buildTradeLayerTx21WithdrawalPayload({
  withdrawAll = false,
  propertyId = 0,
  amountUnits,
  amountOffered,
  amount = 0,
  column = false,
  channelAddress,
  ref = null
}) {
  const address =
    ref !== null && ref !== undefined
      ? `ref:${normalizeNonNegativeInteger(ref, 'ref').toString(36)}`
      : normalizeString(channelAddress, 'channelAddress');
  return `${TRADELAYER_MARKER}${TX21_WITHDRAWAL_TYPE.toString(36)}${[
    withdrawAll ? '1' : '0',
    normalizeNonNegativeInteger(propertyId, 'propertyId').toString(36),
    normalizeAmountUnits(amountUnits ?? amountOffered ?? amount, 'amountUnits').toString(36),
    column === true || column === 'B' || column === 1 ? '1' : '0',
    address
  ].join(',')}`;
}

function decodeTradeLayerTx21WithdrawalPayload(payloadText) {
  const payload = normalizeString(payloadText, 'payloadText');
  const prefix = `${TRADELAYER_MARKER}${TX21_WITHDRAWAL_TYPE.toString(36)}`;
  if (!payload.startsWith(prefix)) throw new Error('payload is not a TradeLayer tx21 withdrawal payload');
  const parts = payload.slice(prefix.length).split(',');
  const ref = parts[4]?.startsWith('ref:') ? parseBase36SafeInteger(parts[4].slice(4) || '0', 'ref') : null;
  return {
    marker: TRADELAYER_MARKER,
    txType: TX21_WITHDRAWAL_TYPE,
    withdrawAll: parts[0] === '1',
    propertyId: parseBase36SafeInteger(parts[1] || '0', 'propertyId'),
    amountUnits: parseBase36BigInt(parts[2] || '0', 'amountUnits').toString(),
    column: parts[3] === '1' ? 'B' : 'A',
    channelAddress: ref === null ? parts[4] || '' : '',
    ref
  };
}

function buildTradeLayerTx22TransferPayload({
  propertyId,
  amountUnits,
  amount,
  isColumnA = true,
  destinationAddr,
  toChannelAddress,
  pay = false,
  payRef = '',
  ref = null
}) {
  const destination = destinationAddr || toChannelAddress;
  const encodedDestination =
    ref !== null && ref !== undefined
      ? `ref:${normalizeNonNegativeInteger(ref, 'ref').toString(36)}`
      : normalizeString(destination, 'destinationAddr');
  return `${TRADELAYER_MARKER}${TX22_TRANSFER_TYPE.toString(36)}${[
    normalizePositiveInteger(propertyId, 'propertyId').toString(36),
    normalizeAmountUnits(amountUnits ?? amount, 'amountUnits').toString(36),
    isColumnA ? '1' : '0',
    encodedDestination,
    pay ? '1' : '0',
    String(payRef || '')
  ].join(',')}`;
}

function decodeTradeLayerTx22TransferPayload(payloadText) {
  const payload = normalizeString(payloadText, 'payloadText');
  const prefix = `${TRADELAYER_MARKER}${TX22_TRANSFER_TYPE.toString(36)}`;
  if (!payload.startsWith(prefix)) throw new Error('payload is not a TradeLayer tx22 transfer payload');
  const parts = payload.slice(prefix.length).split(',');
  const ref = parts[3]?.startsWith('ref:') ? parseBase36SafeInteger(parts[3].slice(4) || '0', 'ref') : null;
  return {
    marker: TRADELAYER_MARKER,
    txType: TX22_TRANSFER_TYPE,
    propertyId: parseBase36SafeInteger(parts[0] || '', 'propertyId'),
    amountUnits: parseBase36BigInt(parts[1] || '0', 'amountUnits').toString(),
    isColumnA: parts[2] === '1',
    toChannelAddress: ref === null ? parts[3] || '' : '',
    ref,
    pay: parts[4] === '1',
    payRef: parts[5] || ''
  };
}

function normalizeState(inputState) {
  const state = cloneCanonical(inputState || {});
  state.version = Number(state.version || 1);
  state.height = Number(state.height || 0);
  state.txOrdinal = Number(state.txOrdinal || 0);
  state.adminAddress = String(state.adminAddress || '');
  state.activations = state.activations || {};
  state.properties = state.properties || {};
  state.balances = state.balances || {};
  state.channels = state.channels || {};
  state.coloredCoins = state.coloredCoins || {};
  state.contracts = state.contracts || {};
  state.bitvmRoutes = state.bitvmRoutes || {};
  state.orderBooks = state.orderBooks || {};
  state.whitelists = state.whitelists || {};
  state.attestations = state.attestations || {};
  state.ammPools = state.ammPools || {};
  state.marginMaps = state.marginMaps || {};
  state.tradeHistory = state.tradeHistory || {};
  state.withdrawalQueue = state.withdrawalQueue || {};
  state.feeCache = state.feeCache || {};
  state.oracles = state.oracles || {};
  state.protocolReplay = state.protocolReplay || {};
  state.protocolReplay.txCounts = state.protocolReplay.txCounts || {};
  state.protocolReplay.lastByType = state.protocolReplay.lastByType || {};
  state.protocolReplay.journal = Array.isArray(state.protocolReplay.journal) ? state.protocolReplay.journal : [];

  for (const [propertyId, property] of Object.entries(state.properties)) {
    property.propertyId = Number(property.propertyId || propertyId);
    property.active = property.active !== false;
    if (property.totalSupplyUnits !== undefined) {
      property.totalSupplyUnits = normalizeAmountUnits(property.totalSupplyUnits, 'totalSupplyUnits').toString();
    }
  }

  for (const [address, balances] of Object.entries(state.balances)) {
    state.balances[address] = state.balances[address] || {};
    for (const [propertyId, amount] of Object.entries(balances || {})) {
      state.balances[address][propertyId] = normalizeAmountUnits(amount, `balance:${address}:${propertyId}`).toString();
    }
  }

  for (const [channelAddress, channel] of Object.entries(state.channels)) {
    state.channels[channelAddress] = state.channels[channelAddress] || {};
    state.channels[channelAddress].A = state.channels[channelAddress].A || {};
    state.channels[channelAddress].B = state.channels[channelAddress].B || {};
    for (const column of ['A', 'B']) {
      for (const [propertyId, amount] of Object.entries(state.channels[channelAddress][column] || {})) {
        state.channels[channelAddress][column][propertyId] = normalizeAmountUnits(
          amount,
          `channel:${channelAddress}:${column}:${propertyId}`
        ).toString();
      }
    }
  }

  for (const [propertyId, amount] of Object.entries(state.feeCache)) {
    state.feeCache[propertyId] = normalizeAmountUnits(amount, `feeCache:${propertyId}`).toString();
  }

  for (const [contractId, contract] of Object.entries(state.contracts)) {
    state.contracts[contractId] = {
      ...contract,
      contractId: normalizePositiveInteger(contract.contractId || contractId, `contracts:${contractId}:contractId`),
      collateralPropertyId: normalizePositiveInteger(
        contract.collateralPropertyId || 1,
        `contracts:${contractId}:collateralPropertyId`
      ),
      lastScaledPrice: normalizeAmountUnits(contract.lastScaledPrice || 1n, 'contract.lastScaledPrice').toString(),
      maxDeviationBps: normalizeNonNegativeInteger(contract.maxDeviationBps ?? 500, 'contract.maxDeviationBps'),
      active: contract.active !== false
    };
  }

  for (const [bookKey, book] of Object.entries(state.orderBooks)) {
    const normalizedBook = {
      ...book,
      _id: String(book._id || bookKey),
      pairKey: String(book.pairKey || bookKey),
      isContract: Boolean(book.isContract),
      orders: book.orders || {}
    };
    for (const [orderKey, order] of Object.entries(normalizedBook.orders || {})) {
      normalizedBook.orders[orderKey] = {
        ...order,
        _id: String(order._id || orderKey),
        txid: String(order.txid || orderKey),
        owner: String(order.owner || order.sender || order.address || ''),
        status: String(order.status || 'open'),
        side: String(order.side || ''),
        price: String(order.price ?? ''),
        propertyIdOffered:
          order.propertyIdOffered !== undefined
            ? normalizePositiveInteger(order.propertyIdOffered, `orderBooks:${bookKey}:propertyIdOffered`)
            : undefined,
        propertyIdDesired:
          order.propertyIdDesired !== undefined
            ? normalizePositiveInteger(order.propertyIdDesired, `orderBooks:${bookKey}:propertyIdDesired`)
            : undefined,
        contractId:
          order.contractId !== undefined
            ? normalizePositiveInteger(order.contractId, `orderBooks:${bookKey}:contractId`)
            : undefined,
        amountOfferedUnits:
          order.amountOfferedUnits !== undefined
            ? normalizeAmountUnits(order.amountOfferedUnits, `orderBooks:${bookKey}:amountOfferedUnits`).toString()
            : undefined,
        amountExpectedUnits:
          order.amountExpectedUnits !== undefined
            ? normalizeAmountUnits(order.amountExpectedUnits, `orderBooks:${bookKey}:amountExpectedUnits`).toString()
            : undefined
      };
      for (const field of [
        'propertyIdOffered',
        'propertyIdDesired',
        'contractId',
        'amountOfferedUnits',
        'amountExpectedUnits'
      ]) {
        if (normalizedBook.orders[orderKey][field] === undefined) delete normalizedBook.orders[orderKey][field];
      }
    }
    state.orderBooks[bookKey] = normalizedBook;
  }

  for (const [whitelistId, whitelist] of Object.entries(state.whitelists)) {
    const id = normalizePositiveInteger(whitelist.whitelistId || whitelist.id || whitelistId, `whitelists:${whitelistId}:id`);
    state.whitelists[whitelistId] = {
      ...whitelist,
      _id: String(whitelist._id || whitelistId),
      whitelistId: id,
      id,
      adminAddress: String(whitelist.adminAddress || whitelist.admin || ''),
      backupAddress: String(whitelist.backupAddress || ''),
      name: String(whitelist.name || ''),
      url: String(whitelist.url || ''),
      description: String(whitelist.description || ''),
      active: whitelist.active !== false,
      createdBlock: normalizeNonNegativeInteger(whitelist.createdBlock || 0, `whitelists:${whitelistId}:createdBlock`),
      updatedBlock: normalizeNonNegativeInteger(whitelist.updatedBlock || 0, `whitelists:${whitelistId}:updatedBlock`),
      attestationCount: normalizeNonNegativeInteger(
        whitelist.attestationCount || 0,
        `whitelists:${whitelistId}:attestationCount`
      )
    };
  }

  for (const [attestationKey, attestation] of Object.entries(state.attestations)) {
    state.attestations[attestationKey] = {
      ...attestation,
      _id: String(attestation._id || attestationKey),
      whitelistId: normalizePositiveInteger(attestation.whitelistId || 1, `attestations:${attestationKey}:whitelistId`),
      targetAddress: String(attestation.targetAddress || ''),
      issuerAddress: String(attestation.issuerAddress || attestation.issuer || ''),
      metaData: String(attestation.metaData || ''),
      active: attestation.active !== false,
      issuedTxid: String(attestation.issuedTxid || ''),
      revokedTxid: String(attestation.revokedTxid || ''),
      createdBlock: normalizeNonNegativeInteger(attestation.createdBlock || 0, `attestations:${attestationKey}:createdBlock`),
      updatedBlock: normalizeNonNegativeInteger(attestation.updatedBlock || 0, `attestations:${attestationKey}:updatedBlock`)
    };
  }

  for (const [poolKey, pool] of Object.entries(state.ammPools)) {
    const reserves = {};
    for (const [propertyId, amount] of Object.entries(pool.reserves || {})) {
      reserves[String(propertyId)] = normalizeAmountUnits(amount, `ammPools:${poolKey}:reserve:${propertyId}`).toString();
    }
    const lpBalances = {};
    for (const [address, amount] of Object.entries(pool.lpBalances || {})) {
      lpBalances[String(address)] = normalizeAmountUnits(amount, `ammPools:${poolKey}:lp:${address}`).toString();
    }
    state.ammPools[poolKey] = {
      ...pool,
      _id: String(pool._id || poolKey),
      poolKey: String(pool.poolKey || poolKey),
      isContract: Boolean(pool.isContract),
      id: pool.id !== undefined ? normalizePositiveInteger(pool.id, `ammPools:${poolKey}:id`) : undefined,
      id2: pool.id2 !== undefined ? normalizePositiveInteger(pool.id2, `ammPools:${poolKey}:id2`) : undefined,
      reserves,
      lpBalances,
      totalLpUnits: normalizeAmountUnits(pool.totalLpUnits || 0n, `ammPools:${poolKey}:totalLpUnits`).toString(),
      active: pool.active !== false,
      createdBlock: normalizeNonNegativeInteger(pool.createdBlock || 0, `ammPools:${poolKey}:createdBlock`),
      updatedBlock: normalizeNonNegativeInteger(pool.updatedBlock || 0, `ammPools:${poolKey}:updatedBlock`)
    };
    if (state.ammPools[poolKey].id === undefined) delete state.ammPools[poolKey].id;
    if (state.ammPools[poolKey].id2 === undefined) delete state.ammPools[poolKey].id2;
  }

  for (const [marginKey, margin] of Object.entries(state.marginMaps)) {
    state.marginMaps[marginKey] = {
      ...margin,
      _id: String(margin._id || marginKey),
      marginKey: String(margin.marginKey || marginKey),
      contractId: normalizePositiveInteger(margin.contractId || 1, `marginMaps:${marginKey}:contractId`),
      ownerAddress: String(margin.ownerAddress || margin.owner || ''),
      scope: String(margin.scope || 'address'),
      contracts: Number(margin.contracts || 0),
      marginUnits: normalizeAmountUnits(margin.marginUnits || 0n, `marginMaps:${marginKey}:marginUnits`).toString(),
      entryScaledPrice: normalizeAmountUnits(margin.entryScaledPrice || 0n, `marginMaps:${marginKey}:entryScaledPrice`).toString(),
      lastTxid: String(margin.lastTxid || ''),
      updatedBlock: normalizeNonNegativeInteger(margin.updatedBlock || 0, `marginMaps:${marginKey}:updatedBlock`),
      history: Array.isArray(margin.history) ? margin.history : []
    };
  }

  for (const [tradeKey, trade] of Object.entries(state.tradeHistory)) {
    state.tradeHistory[tradeKey] = {
      ...trade,
      _id: String(trade._id || tradeKey),
      tradeKey: String(trade.tradeKey || tradeKey),
      txType: normalizeNonNegativeInteger(trade.txType || 0, `tradeHistory:${tradeKey}:txType`),
      txid: String(trade.txid || ''),
      status: String(trade.status || 'matched'),
      channelAddress: String(trade.channelAddress || ''),
      contractId:
        trade.contractId !== undefined
          ? normalizePositiveInteger(trade.contractId, `tradeHistory:${tradeKey}:contractId`)
          : undefined,
      propertyIdOffered:
        trade.propertyIdOffered !== undefined
          ? normalizePositiveInteger(trade.propertyIdOffered, `tradeHistory:${tradeKey}:propertyIdOffered`)
          : undefined,
      propertyIdDesired:
        trade.propertyIdDesired !== undefined
          ? normalizePositiveInteger(trade.propertyIdDesired, `tradeHistory:${tradeKey}:propertyIdDesired`)
          : undefined,
      amount: trade.amount !== undefined ? normalizeNonNegativeInteger(trade.amount, `tradeHistory:${tradeKey}:amount`) : undefined,
      amountOfferedUnits:
        trade.amountOfferedUnits !== undefined
          ? normalizeAmountUnits(trade.amountOfferedUnits, `tradeHistory:${tradeKey}:amountOfferedUnits`).toString()
          : undefined,
      amountDesiredUnits:
        trade.amountDesiredUnits !== undefined
          ? normalizeAmountUnits(trade.amountDesiredUnits, `tradeHistory:${tradeKey}:amountDesiredUnits`).toString()
          : undefined,
      scaledPrice:
        trade.scaledPrice !== undefined
          ? normalizeAmountUnits(trade.scaledPrice, `tradeHistory:${tradeKey}:scaledPrice`).toString()
          : undefined,
      createdBlock: normalizeNonNegativeInteger(trade.createdBlock || 0, `tradeHistory:${tradeKey}:createdBlock`)
    };
    for (const field of [
      'contractId',
      'propertyIdOffered',
      'propertyIdDesired',
      'amount',
      'amountOfferedUnits',
      'amountDesiredUnits',
      'scaledPrice'
    ]) {
      if (state.tradeHistory[tradeKey][field] === undefined) delete state.tradeHistory[tradeKey][field];
    }
  }

  for (const [withdrawalKey, withdrawal] of Object.entries(state.withdrawalQueue)) {
    state.withdrawalQueue[withdrawalKey] = {
      ...withdrawal,
      _id: String(withdrawal._id || withdrawalKey),
      withdrawalKey: String(withdrawal.withdrawalKey || withdrawalKey),
      channelAddress: String(withdrawal.channelAddress || withdrawal.channel || ''),
      senderAddress: String(withdrawal.senderAddress || withdrawal.sender || ''),
      column: withdrawal.column === 'B' || withdrawal.column === true ? 'B' : 'A',
      propertyId: normalizeNonNegativeInteger(withdrawal.propertyId || 0, `withdrawalQueue:${withdrawalKey}:propertyId`),
      amountUnits: normalizeAmountUnits(withdrawal.amountUnits || 0n, `withdrawalQueue:${withdrawalKey}:amountUnits`).toString(),
      withdrawAll: Boolean(withdrawal.withdrawAll),
      status: String(withdrawal.status || 'pending'),
      unlockBlock: normalizeNonNegativeInteger(withdrawal.unlockBlock || 0, `withdrawalQueue:${withdrawalKey}:unlockBlock`),
      createdTxid: String(withdrawal.createdTxid || ''),
      createdBlock: normalizeNonNegativeInteger(withdrawal.createdBlock || 0, `withdrawalQueue:${withdrawalKey}:createdBlock`)
    };
  }

  for (const [recordKey, record] of Object.entries(state.coloredCoins)) {
    if (String(recordKey).startsWith('colored-output::')) {
      state.coloredCoins[recordKey] = {
        _id: String(record._id || recordKey),
        commitmentId: String(record.commitmentId || ''),
        outputRef: String(record.outputRef || String(recordKey).slice('colored-output::'.length))
      };
    } else {
      state.coloredCoins[recordKey] = {
        ...record,
        _id: String(record._id || recordKey),
        commitmentId: String(record.commitmentId || ''),
        propertyId: normalizePositiveInteger(record.propertyId || 1, `coloredCoins:${recordKey}:propertyId`),
        amountUnits: normalizeAmountUnits(record.amountUnits || 0n, `coloredCoins:${recordKey}:amountUnits`).toString(),
        satsRatio: normalizePositiveInteger(record.satsRatio || 1, `coloredCoins:${recordKey}:satsRatio`),
        status: String(record.status || 'encoded'),
        ownerAddress: String(record.ownerAddress || ''),
        homeAddress: String(record.homeAddress || ''),
        currentOutputRef: String(record.currentOutputRef || ''),
        tapAssetId: String(record.tapAssetId || ''),
        proofRoot: String(record.proofRoot || ''),
        rfqId: String(record.rfqId || ''),
        bitvmStatusRef: String(record.bitvmStatusRef || ''),
        createdTxid: String(record.createdTxid || ''),
        createdBlock: normalizeNonNegativeInteger(record.createdBlock || 0, `coloredCoins:${recordKey}:createdBlock`),
        updatedBlock: normalizeNonNegativeInteger(record.updatedBlock || 0, `coloredCoins:${recordKey}:updatedBlock`),
        decodedTxid: String(record.decodedTxid || ''),
        decodedTo: String(record.decodedTo || ''),
        history: Array.isArray(record.history) ? record.history : []
      };
    }
  }

  for (const [oracleId, oracle] of Object.entries(state.oracles)) {
    oracle.oracleId = Number(oracle.oracleId || oracleId);
    oracle.lastScaledPrice = normalizeAmountUnits(oracle.lastScaledPrice || 1n, 'lastScaledPrice').toString();
    oracle.maxDeviationBps = Number(oracle.maxDeviationBps || 500);
  }

  for (const [txType, count] of Object.entries(state.protocolReplay.txCounts)) {
    state.protocolReplay.txCounts[txType] = normalizeNonNegativeInteger(count, `protocolReplay.txCounts:${txType}`);
  }
  state.protocolReplay.journal = state.protocolReplay.journal.map((entry, index) => ({
    ordinal: normalizeNonNegativeInteger(entry.ordinal ?? index + 1, 'protocolReplay.journal.ordinal'),
    txType: normalizeNonNegativeInteger(entry.txType ?? 0, 'protocolReplay.journal.txType'),
    txid: String(entry.txid || ''),
    payloadHash: String(entry.payloadHash || ''),
    blockHeight: normalizeNonNegativeInteger(entry.blockHeight ?? 0, 'protocolReplay.journal.blockHeight'),
    txIndex: normalizeNonNegativeInteger(entry.txIndex ?? 0, 'protocolReplay.journal.txIndex'),
    vout: normalizeNonNegativeInteger(entry.vout ?? 0, 'protocolReplay.journal.vout'),
    supportLevel: String(entry.supportLevel || 'op_return_audit'),
    economicMutation: Boolean(entry.economicMutation),
    reason: String(entry.reason || ''),
    label: String(entry.label || ''),
    family: String(entry.family || '')
  }));

  return state;
}

function mapMerkleRoot(namespace, entries) {
  const sorted = entries
    .map(entry => ({
      key: normalizeString(entry.key, 'entry.key'),
      value: entry.value
    }))
    .sort((a, b) => a.key.localeCompare(b.key));

  if (sorted.length === 0) {
    return {
      root: sha256Hex(`tlzk:${namespace}:empty`),
      leaves: []
    };
  }

  const leaves = sorted.map(entry => ({
    namespace,
    key: entry.key,
    valueHash: hashCanonical(entry.value),
    leafHash: hashCanonical({ namespace, key: entry.key, value: entry.value })
  }));

  let level = leaves.map(leaf => leaf.leafHash);
  while (level.length > 1) {
    const next = [];
    for (let i = 0; i < level.length; i += 2) {
      const left = level[i];
      const right = level[i + 1] || ZERO_HASH;
      next.push(hashCanonical({ left, right }));
    }
    level = next;
  }

  return {
    root: level[0],
    leaves
  };
}

function stateEntries(state) {
  const normalized = normalizeState(state);
  const balanceEntries = [];
  for (const [address, balances] of Object.entries(normalized.balances)) {
    for (const [propertyId, amountUnits] of Object.entries(balances || {})) {
      if (BigInt(amountUnits) > 0n) {
        balanceEntries.push({
          key: `${address}:${propertyId}`,
          value: { address, propertyId: Number(propertyId), amountUnits }
        });
      }
    }
  }

  const channelEntries = [];
  for (const [channelAddress, channel] of Object.entries(normalized.channels)) {
    for (const column of ['A', 'B']) {
      for (const [propertyId, amountUnits] of Object.entries(channel[column] || {})) {
        if (BigInt(amountUnits) > 0n) {
          channelEntries.push({
            key: `${channelAddress}:${column}:${propertyId}`,
            value: {
              channelAddress,
              column,
              propertyId: Number(propertyId),
              amountUnits
            }
          });
        }
      }
    }
  }

  const feeCacheEntries = [];
  for (const [propertyId, amountUnits] of Object.entries(normalized.feeCache)) {
    if (BigInt(amountUnits) > 0n) {
      feeCacheEntries.push({
        key: String(propertyId),
        value: {
          propertyId: Number(propertyId),
          amountUnits
        }
      });
    }
  }

  const coloredCoinEntries = Object.entries(normalized.coloredCoins).map(([recordKey, record]) => ({
    key: String(recordKey),
    value: record
  }));

  const contractEntries = Object.entries(normalized.contracts).map(([contractId, contract]) => ({
    key: String(contractId),
    value: contract
  }));

  const bitvmRouteEntries = Object.entries(normalized.bitvmRoutes).map(([routeKey, route]) => ({
    key: String(routeKey),
    value: route
  }));

  const orderBookEntries = Object.entries(normalized.orderBooks).map(([bookKey, book]) => ({
    key: String(bookKey),
    value: book
  }));

  const whitelistEntries = Object.entries(normalized.whitelists).map(([whitelistId, whitelist]) => ({
    key: String(whitelistId),
    value: whitelist
  }));

  const attestationEntries = Object.entries(normalized.attestations).map(([attestationKey, attestation]) => ({
    key: String(attestationKey),
    value: attestation
  }));

  const ammPoolEntries = Object.entries(normalized.ammPools).map(([poolKey, pool]) => ({
    key: String(poolKey),
    value: pool
  }));

  const marginMapEntries = Object.entries(normalized.marginMaps).map(([marginKey, margin]) => ({
    key: String(marginKey),
    value: margin
  }));

  const tradeHistoryEntries = Object.entries(normalized.tradeHistory).map(([tradeKey, trade]) => ({
    key: String(tradeKey),
    value: trade
  }));

  const withdrawalQueueEntries = Object.entries(normalized.withdrawalQueue).map(([withdrawalKey, withdrawal]) => ({
    key: String(withdrawalKey),
    value: withdrawal
  }));

  const propertyEntries = Object.entries(normalized.properties).map(([propertyId, property]) => ({
    key: String(propertyId),
    value: property
  }));

  const oracleEntries = Object.entries(normalized.oracles).map(([oracleId, oracle]) => ({
    key: String(oracleId),
    value: oracle
  }));

  const activationEntries = Object.entries(normalized.activations).map(([name, activation]) => ({
    key: String(name),
    value: activation
  }));

  const protocolReplayEntries = [
    {
      key: 'summary:txCounts',
      value: normalized.protocolReplay.txCounts
    },
    ...Object.entries(normalized.protocolReplay.lastByType).map(([txType, entry]) => ({
      key: `last:${txType}`,
      value: entry
    })),
    ...normalized.protocolReplay.journal.map((entry, index) => ({
      key: `journal:${String(entry.ordinal || index + 1).padStart(12, '0')}`,
      value: entry
    }))
  ].filter(entry => {
    if (entry.key === 'summary:txCounts' && Object.keys(entry.value).length === 0) return false;
    return true;
  });

  return {
    balances: balanceEntries,
    channels: channelEntries,
    coloredCoins: coloredCoinEntries,
    contracts: contractEntries,
    bitvmRoutes: bitvmRouteEntries,
    orderBooks: orderBookEntries,
    whitelists: whitelistEntries,
    attestations: attestationEntries,
    ammPools: ammPoolEntries,
    marginMaps: marginMapEntries,
    tradeHistory: tradeHistoryEntries,
    withdrawalQueue: withdrawalQueueEntries,
    feeCache: feeCacheEntries,
    properties: propertyEntries,
    oracles: oracleEntries,
    activations: activationEntries,
    protocolReplay: protocolReplayEntries
  };
}

function buildTradeLayerCairoStateRoot(state) {
  const normalized = normalizeState(state);
  const entries = stateEntries(normalized);
  const balances = mapMerkleRoot('balances', entries.balances);
  const channels = mapMerkleRoot('channels', entries.channels);
  const coloredCoins = mapMerkleRoot('coloredCoins', entries.coloredCoins);
  const contracts = mapMerkleRoot('contracts', entries.contracts);
  const bitvmRoutes = mapMerkleRoot('bitvmRoutes', entries.bitvmRoutes);
  const orderBooks = mapMerkleRoot('orderBooks', entries.orderBooks);
  const whitelists = mapMerkleRoot('whitelists', entries.whitelists);
  const attestations = mapMerkleRoot('attestations', entries.attestations);
  const ammPools = mapMerkleRoot('ammPools', entries.ammPools);
  const marginMaps = mapMerkleRoot('marginMaps', entries.marginMaps);
  const tradeHistory = mapMerkleRoot('tradeHistory', entries.tradeHistory);
  const withdrawalQueue = mapMerkleRoot('withdrawalQueue', entries.withdrawalQueue);
  const feeCache = mapMerkleRoot('feeCache', entries.feeCache);
  const properties = mapMerkleRoot('properties', entries.properties);
  const oracles = mapMerkleRoot('oracles', entries.oracles);
  const activations = mapMerkleRoot('activations', entries.activations);
  const protocolReplay = mapMerkleRoot('protocolReplay', entries.protocolReplay);
  const meta = {
    version: normalized.version,
    height: normalized.height,
    txOrdinal: normalized.txOrdinal,
    adminAddress: normalized.adminAddress
  };
  const metaRoot = hashCanonical(meta);
  const rootCore = {
    protocol: 'tlzk_tradelayer_state_root_v1',
    balancesRoot: balances.root,
    channelsRoot: channels.root,
    coloredCoinsRoot: coloredCoins.root,
    contractsRoot: contracts.root,
    bitvmRoutesRoot: bitvmRoutes.root,
    orderBooksRoot: orderBooks.root,
    whitelistsRoot: whitelists.root,
    attestationsRoot: attestations.root,
    ammPoolsRoot: ammPools.root,
    marginMapsRoot: marginMaps.root,
    tradeHistoryRoot: tradeHistory.root,
    withdrawalQueueRoot: withdrawalQueue.root,
    feeCacheRoot: feeCache.root,
    propertiesRoot: properties.root,
    oraclesRoot: oracles.root,
    activationsRoot: activations.root,
    protocolReplayRoot: protocolReplay.root,
    metaRoot
  };
  return {
    stateRoot: hashCanonical(rootCore),
    rootCore,
    maps: {
      balances,
      channels,
      coloredCoins,
      contracts,
      bitvmRoutes,
      orderBooks,
      whitelists,
      attestations,
      ammPools,
      marginMaps,
      tradeHistory,
      withdrawalQueue,
      feeCache,
      properties,
      oracles,
      activations,
      protocolReplay
    },
    meta
  };
}

function buildRaitoOpReturnInclusionReceipt(options = {}) {
  const payloadText = normalizeString(options.payloadText, 'payloadText');
  const opReturnScriptHex = (options.opReturnScriptHex || buildOpReturnScriptHex(payloadText)).toLowerCase();
  const txid = (options.txid || sha256Hex(`tx:${opReturnScriptHex}`)).toLowerCase();
  const blockHash = (options.blockHash || sha256Hex(`block:${txid}`)).toLowerCase();
  const blockHeight = normalizeNonNegativeInteger(options.blockHeight ?? 0, 'blockHeight');
  const txIndex = normalizeNonNegativeInteger(options.txIndex ?? 0, 'txIndex');
  const vout = normalizeNonNegativeInteger(options.vout ?? 0, 'vout');
  const txMerkleRoot = (options.txMerkleRoot || sha256Hex(`merkle:${blockHash}:${txid}`)).toLowerCase();
  const headerChainCommitment = (
    options.headerChainCommitment || sha256Hex(`headers:${blockHash}:${blockHeight}`)
  ).toLowerCase();
  const payloadHash = sha256Hex(payloadText);
  const opReturnScriptHash = sha256Hex(opReturnScriptHex);

  const receiptCore = {
    version: 1,
    protocol: 'tlzk_raito_op_return_inclusion_receipt',
    proofBoundary: 'raito_spv_op_return_inclusion_placeholder',
    network: normalizeString(options.network || 'bitcoin-testnet4', 'network'),
    txid,
    blockHash,
    blockHeight,
    txIndex,
    vout,
    payloadHash,
    opReturnScriptHex,
    opReturnScriptHash,
    txMerkleRoot,
    headerChainCommitment,
    publicInputs: {
      block_hash: blockHash,
      txid,
      vout,
      payload_hash: payloadHash,
      op_return_script_hash: opReturnScriptHash,
      tx_merkle_root: txMerkleRoot,
      header_chain_commitment: headerChainCommitment
    }
  };

  return {
    kind: 'tlzk_raito_op_return_inclusion_receipt',
    receiptId: hashCanonical(receiptCore),
    payloadText,
    receiptCore
  };
}

function verifyRaitoOpReturnInclusionReceipt(receipt) {
  if (!receipt || receipt.kind !== 'tlzk_raito_op_return_inclusion_receipt') {
    return { ok: false, reason: 'wrong receipt kind' };
  }
  if (!receipt.receiptCore || receipt.receiptId !== hashCanonical(receipt.receiptCore)) {
    return { ok: false, reason: 'receipt id mismatch' };
  }
  const core = receipt.receiptCore;
  if (core.protocol !== 'tlzk_raito_op_return_inclusion_receipt') {
    return { ok: false, reason: 'wrong receipt protocol' };
  }
  if (sha256Hex(receipt.payloadText) !== core.payloadHash) {
    return { ok: false, reason: 'payload hash mismatch' };
  }
  if (buildOpReturnScriptHex(receipt.payloadText).toLowerCase() !== core.opReturnScriptHex) {
    return { ok: false, reason: 'OP_RETURN script mismatch' };
  }
  if (sha256Hex(core.opReturnScriptHex) !== core.opReturnScriptHash) {
    return { ok: false, reason: 'OP_RETURN script hash mismatch' };
  }
  const pi = core.publicInputs;
  if (
    !pi ||
    typeof pi !== 'object' ||
    pi.block_hash !== core.blockHash ||
    pi.txid !== core.txid ||
    pi.vout !== core.vout ||
    pi.payload_hash !== core.payloadHash ||
    pi.op_return_script_hash !== core.opReturnScriptHash ||
    pi.tx_merkle_root !== core.txMerkleRoot ||
    pi.header_chain_commitment !== core.headerChainCommitment
  ) {
    return { ok: false, reason: 'receipt publicInputs mismatch' };
  }
  return { ok: true };
}

function buildInclusionReceiptForTx(tx, payloadText) {
  return (
    tx.inclusionReceipt ||
    buildRaitoOpReturnInclusionReceipt({
      payloadText,
      txid: tx.txid,
      blockHash: tx.blockHash,
      blockHeight: tx.blockHeight,
      txIndex: tx.txIndex,
      vout: tx.vout,
      network: tx.network
    })
  );
}

function verifyStateKernelReceipt(inclusionReceipt, payloadText, payloadLabel) {
  const receiptCheck = verifyRaitoOpReturnInclusionReceipt(inclusionReceipt);
  if (!receiptCheck.ok) throw new Error(`invalid inclusion receipt: ${receiptCheck.reason}`);
  if (inclusionReceipt.receiptCore.payloadHash !== sha256Hex(payloadText)) {
    throw new Error(`inclusion receipt does not bind the ${payloadLabel} payload`);
  }
}

function isActivated(state, activationName) {
  const activation = normalizeState(state).activations[activationName];
  return activation && activation.active !== false;
}

function getBalance(state, address, propertyId) {
  const balances = state.balances[address] || {};
  return normalizeAmountUnits(balances[String(propertyId)] || 0n, `balance:${address}:${propertyId}`);
}

function setBalance(state, address, propertyId, amountUnits) {
  const amount = normalizeAmountUnits(amountUnits, 'amountUnits');
  state.balances[address] = state.balances[address] || {};
  if (amount === 0n) {
    delete state.balances[address][String(propertyId)];
    if (Object.keys(state.balances[address]).length === 0) delete state.balances[address];
    return;
  }
  state.balances[address][String(propertyId)] = amount.toString();
}

function getChannelBalance(state, channelAddress, column, propertyId) {
  const normalizedColumn = column === 'A' ? 'A' : 'B';
  const channel = state.channels[channelAddress] || {};
  const balances = channel[normalizedColumn] || {};
  return normalizeAmountUnits(
    balances[String(propertyId)] || 0n,
    `channel:${channelAddress}:${normalizedColumn}:${propertyId}`
  );
}

function setChannelBalance(state, channelAddress, column, propertyId, amountUnits) {
  const normalizedColumn = column === 'A' ? 'A' : 'B';
  const amount = normalizeAmountUnits(amountUnits, 'channelAmountUnits');
  state.channels[channelAddress] = state.channels[channelAddress] || { A: {}, B: {} };
  state.channels[channelAddress].A = state.channels[channelAddress].A || {};
  state.channels[channelAddress].B = state.channels[channelAddress].B || {};
  if (amount === 0n) {
    delete state.channels[channelAddress][normalizedColumn][String(propertyId)];
    if (
      Object.keys(state.channels[channelAddress].A).length === 0 &&
      Object.keys(state.channels[channelAddress].B).length === 0
    ) {
      delete state.channels[channelAddress];
    }
    return;
  }
  state.channels[channelAddress][normalizedColumn][String(propertyId)] = amount.toString();
}

function getFeeCache(state, propertyId) {
  return normalizeAmountUnits(state.feeCache[String(propertyId)] || 0n, `feeCache:${propertyId}`);
}

function setFeeCache(state, propertyId, amountUnits) {
  const amount = normalizeAmountUnits(amountUnits, 'feeCacheAmountUnits');
  state.feeCache[String(propertyId)] = amount.toString();
  if (amount === 0n) delete state.feeCache[String(propertyId)];
}

function buildTouchedBalanceWitness(oldState, nextState, keys) {
  return keys.map(key => {
    const [address, propertyId] = key.split(':');
    return {
      namespace: 'balances',
      key,
      oldValue: {
        address,
        propertyId: Number(propertyId),
        amountUnits: getBalance(oldState, address, propertyId).toString()
      },
      newValue: {
        address,
        propertyId: Number(propertyId),
        amountUnits: getBalance(nextState, address, propertyId).toString()
      }
    };
  });
}

function buildTouchedChannelWitness(oldState, nextState, keys) {
  return keys.map(key => {
    const [channelAddress, column, propertyId] = key.split(':');
    return {
      namespace: 'channels',
      key,
      oldValue: {
        channelAddress,
        column,
        propertyId: Number(propertyId),
        amountUnits: getChannelBalance(oldState, channelAddress, column, propertyId).toString()
      },
      newValue: {
        channelAddress,
        column,
        propertyId: Number(propertyId),
        amountUnits: getChannelBalance(nextState, channelAddress, column, propertyId).toString()
      }
    };
  });
}

function buildTouchedFeeCacheWitness(oldState, nextState, propertyIds) {
  return propertyIds.map(propertyId => ({
    namespace: 'feeCache',
    key: String(propertyId),
    oldValue: {
      propertyId: Number(propertyId),
      amountUnits: getFeeCache(oldState, propertyId).toString()
    },
    newValue: {
      propertyId: Number(propertyId),
      amountUnits: getFeeCache(nextState, propertyId).toString()
    }
  }));
}

function buildTouchedContractWitness(oldState, nextState, keys) {
  return keys.map(key => ({
    namespace: 'contracts',
    key: String(key),
    oldValue: oldState.contracts[String(key)] || null,
    newValue: nextState.contracts[String(key)] || null
  }));
}

function buildTouchedBitvmRouteWitness(oldState, nextState, keys) {
  return keys.map(key => ({
    namespace: 'bitvmRoutes',
    key,
    oldValue: oldState.bitvmRoutes[key] || null,
    newValue: nextState.bitvmRoutes[key] || null
  }));
}

function buildTouchedActivationWitness(oldState, nextState, keys) {
  return keys.map(key => ({
    namespace: 'activations',
    key,
    oldValue: oldState.activations[key] || null,
    newValue: nextState.activations[key] || null
  }));
}

function buildTouchedPropertyWitness(oldState, nextState, keys) {
  return keys.map(key => ({
    namespace: 'properties',
    key: String(key),
    oldValue: oldState.properties[String(key)] || null,
    newValue: nextState.properties[String(key)] || null
  }));
}

function buildTouchedOracleWitness(oldState, nextState, keys) {
  return keys.map(key => ({
    namespace: 'oracles',
    key: String(key),
    oldValue: oldState.oracles[String(key)] || null,
    newValue: nextState.oracles[String(key)] || null
  }));
}

function buildTouchedOrderBookWitness(oldState, nextState, keys) {
  return keys.map(key => ({
    namespace: 'orderBooks',
    key: String(key),
    oldValue: oldState.orderBooks[String(key)] || null,
    newValue: nextState.orderBooks[String(key)] || null
  }));
}

function buildTouchedWhitelistWitness(oldState, nextState, keys) {
  return keys.map(key => ({
    namespace: 'whitelists',
    key: String(key),
    oldValue: oldState.whitelists[String(key)] || null,
    newValue: nextState.whitelists[String(key)] || null
  }));
}

function buildTouchedAttestationWitness(oldState, nextState, keys) {
  return keys.map(key => ({
    namespace: 'attestations',
    key: String(key),
    oldValue: oldState.attestations[String(key)] || null,
    newValue: nextState.attestations[String(key)] || null
  }));
}

function buildTouchedAmmPoolWitness(oldState, nextState, keys) {
  return keys.map(key => ({
    namespace: 'ammPools',
    key: String(key),
    oldValue: oldState.ammPools[String(key)] || null,
    newValue: nextState.ammPools[String(key)] || null
  }));
}

function buildTouchedMarginMapWitness(oldState, nextState, keys) {
  return keys.map(key => ({
    namespace: 'marginMaps',
    key: String(key),
    oldValue: oldState.marginMaps[String(key)] || null,
    newValue: nextState.marginMaps[String(key)] || null
  }));
}

function buildTouchedTradeHistoryWitness(oldState, nextState, keys) {
  return keys.map(key => ({
    namespace: 'tradeHistory',
    key: String(key),
    oldValue: oldState.tradeHistory[String(key)] || null,
    newValue: nextState.tradeHistory[String(key)] || null
  }));
}

function buildTouchedWithdrawalQueueWitness(oldState, nextState, keys) {
  return keys.map(key => ({
    namespace: 'withdrawalQueue',
    key: String(key),
    oldValue: oldState.withdrawalQueue[String(key)] || null,
    newValue: nextState.withdrawalQueue[String(key)] || null
  }));
}

function appendStateKernelReplayEntry(oldState, nextState, tx, txType, inclusionReceipt) {
  const replayEntry = buildProtocolReplayEntry(
    oldState,
    { ...tx, txType, label: tx.label, family: tx.family },
    inclusionReceipt,
    {
      supportLevel: 'state_kernel',
      economicMutation: true
    }
  );
  appendProtocolReplayEntry(nextState, replayEntry);
  nextState.height = Math.max(nextState.height, inclusionReceipt.receiptCore.blockHeight);
  nextState.txOrdinal = oldState.txOrdinal + 1;
  return replayEntry;
}

function finalizeStateKernelTransition({
  oldState,
  nextState,
  tx,
  txType,
  payloadText,
  inclusionReceipt,
  replayEntry,
  witnessRows,
  protocol,
  cairoProgram,
  coreFields = {},
  txEnvelope = {}
}) {
  const oldRoot = buildTradeLayerCairoStateRoot(oldState);
  const newRoot = buildTradeLayerCairoStateRoot(nextState);
  const touchedDbWitnesses = [
    ...witnessRows,
    ...buildTouchedProtocolReplayWitness(oldState, nextState, replayEntry)
  ];
  const witnessRoot = hashCanonical(touchedDbWitnesses);
  const transitionCore = {
    version: 1,
    protocol,
    cairoProgram,
    txType,
    txid: inclusionReceipt.receiptCore.txid,
    payloadHash: inclusionReceipt.receiptCore.payloadHash,
    inclusionReceiptId: inclusionReceipt.receiptId,
    supportLevel: 'state_kernel',
    economicMutation: true,
    ...coreFields,
    oldStateRoot: oldRoot.stateRoot,
    newStateRoot: newRoot.stateRoot,
    touchedKeys: touchedDbWitnesses.map(row => row.key),
    witnessRoot
  };

  return {
    kind: 'tlzk_transition',
    transitionId: hashCanonical(transitionCore),
    transitionCore,
    oldState,
    nextState,
    oldRoot,
    newRoot,
    inclusionReceipt,
    touchedDbWitnesses,
    txEnvelope: {
      ...tx,
      txType,
      payloadText,
      inclusionReceipt,
      ...txEnvelope
    },
    cairoInput: {
      public: {
        oldStateRoot: oldRoot.stateRoot,
        newStateRoot: newRoot.stateRoot,
        txid: inclusionReceipt.receiptCore.txid,
        payloadHash: inclusionReceipt.receiptCore.payloadHash,
        witnessRoot
      },
      privateWitness: touchedDbWitnesses
    }
  };
}

function assertReplayableTxType(txType) {
  const normalized = Number(txType);
  if (!Number.isSafeInteger(normalized) || normalized < 0 || normalized > MAX_TRADELAYER_TX_TYPE) {
    const err = new Error(`unsupported TradeLayer txType ${txType}`);
    err.replayCategory = 'unsupported';
    throw err;
  }
  return normalized;
}

function buildProtocolReplayEntry(oldState, txEnvelope, inclusionReceipt, options = {}) {
  const txType = assertReplayableTxType(txEnvelope.txType);
  return {
    ordinal: normalizeNonNegativeInteger(oldState.txOrdinal || 0, 'old txOrdinal') + 1,
    txType,
    txid: inclusionReceipt.receiptCore.txid,
    payloadHash: inclusionReceipt.receiptCore.payloadHash,
    blockHeight: inclusionReceipt.receiptCore.blockHeight,
    txIndex: inclusionReceipt.receiptCore.txIndex,
    vout: inclusionReceipt.receiptCore.vout,
    supportLevel: options.supportLevel || 'op_return_audit',
    economicMutation: Boolean(options.economicMutation),
    reason: options.reason || '',
    label: txEnvelope.label || '',
    family: txEnvelope.family || ''
  };
}

function appendProtocolReplayEntry(nextState, entry) {
  nextState.protocolReplay = nextState.protocolReplay || {};
  nextState.protocolReplay.txCounts = nextState.protocolReplay.txCounts || {};
  nextState.protocolReplay.lastByType = nextState.protocolReplay.lastByType || {};
  nextState.protocolReplay.journal = Array.isArray(nextState.protocolReplay.journal)
    ? nextState.protocolReplay.journal
    : [];

  const txTypeKey = String(entry.txType);
  nextState.protocolReplay.txCounts[txTypeKey] = Number(nextState.protocolReplay.txCounts[txTypeKey] || 0) + 1;
  nextState.protocolReplay.lastByType[txTypeKey] = entry;
  nextState.protocolReplay.journal.push(entry);
}

function buildTouchedProtocolReplayWitness(oldState, nextState, entry) {
  const txTypeKey = String(entry.txType);
  return [
    {
      namespace: 'protocolReplay',
      key: `journal:${String(entry.ordinal).padStart(12, '0')}`,
      oldValue: null,
      newValue: entry
    },
    {
      namespace: 'protocolReplay',
      key: `last:${txTypeKey}`,
      oldValue: oldState.protocolReplay.lastByType[txTypeKey] || null,
      newValue: nextState.protocolReplay.lastByType[txTypeKey]
    },
    {
      namespace: 'protocolReplay',
      key: 'summary:txCounts',
      oldValue: oldState.protocolReplay.txCounts,
      newValue: nextState.protocolReplay.txCounts
    }
  ];
}

function applyTradeLayerActivationTransition(inputState, tx = {}) {
  const oldState = normalizeState(inputState);
  const sender = normalizeString(tx.sender || tx.senderAddress || tx.adminAddress, 'sender');
  const payloadText = tx.payloadText || buildTradeLayerTx0ActivationPayload(tx);
  const decoded = decodeTradeLayerTx0ActivationPayload(payloadText);
  const inclusionReceipt =
    tx.inclusionReceipt ||
    buildRaitoOpReturnInclusionReceipt({
      payloadText,
      txid: tx.txid,
      blockHash: tx.blockHash,
      blockHeight: tx.blockHeight,
      txIndex: tx.txIndex,
      vout: tx.vout,
      network: tx.network
    });
  const receiptCheck = verifyRaitoOpReturnInclusionReceipt(inclusionReceipt);
  if (!receiptCheck.ok) throw new Error(`invalid inclusion receipt: ${receiptCheck.reason}`);
  if (inclusionReceipt.receiptCore.payloadHash !== sha256Hex(payloadText)) {
    throw new Error('inclusion receipt does not bind the tx0 payload');
  }
  if (!isActivated(oldState, activationNameForTxType(TX0_ACTIVATION_TYPE))) {
    throw new Error('tx0_activate_tradelayer is not activated');
  }
  if (!oldState.adminAddress || sender !== oldState.adminAddress) {
    throw new Error('tx0 activation must be sent from admin address');
  }

  const nextState = cloneCanonical(oldState);
  const blockHeight = inclusionReceipt.receiptCore.blockHeight;
  const activationKeys = decoded.txTypesToActivate.map(txType => activationNameForTxType(txType));
  for (const txType of decoded.txTypesToActivate) {
    const key = activationNameForTxType(txType);
    nextState.activations[key] = {
      active: true,
      activatedAt: blockHeight,
      activatedBy: sender,
      codeHash: decoded.codeHash,
      txType
    };
  }
  const replayEntry = buildProtocolReplayEntry(
    oldState,
    { ...tx, txType: TX0_ACTIVATION_TYPE, label: tx.label, family: tx.family },
    inclusionReceipt,
    {
      supportLevel: 'state_kernel',
      economicMutation: true
    }
  );
  appendProtocolReplayEntry(nextState, replayEntry);
  nextState.height = Math.max(nextState.height, blockHeight);
  nextState.txOrdinal = oldState.txOrdinal + 1;

  const oldRoot = buildTradeLayerCairoStateRoot(oldState);
  const newRoot = buildTradeLayerCairoStateRoot(nextState);
  const touchedDbWitnesses = [
    ...buildTouchedActivationWitness(oldState, nextState, [...new Set(activationKeys)].sort()),
    ...buildTouchedProtocolReplayWitness(oldState, nextState, replayEntry)
  ];
  const witnessRoot = hashCanonical(touchedDbWitnesses);
  const transitionCore = {
    version: 1,
    protocol: 'tlzk_tradelayer_tx0_activation_transition',
    cairoProgram: 'tradelayer_tx0_activation_v1',
    txType: TX0_ACTIVATION_TYPE,
    txid: inclusionReceipt.receiptCore.txid,
    payloadHash: inclusionReceipt.receiptCore.payloadHash,
    inclusionReceiptId: inclusionReceipt.receiptId,
    supportLevel: 'state_kernel',
    economicMutation: true,
    sender,
    txTypesToActivate: decoded.txTypesToActivate,
    activationKeys,
    codeHash: decoded.codeHash,
    oldStateRoot: oldRoot.stateRoot,
    newStateRoot: newRoot.stateRoot,
    touchedKeys: touchedDbWitnesses.map(row => row.key),
    witnessRoot
  };

  return {
    kind: 'tlzk_transition',
    transitionId: hashCanonical(transitionCore),
    transitionCore,
    oldState,
    nextState,
    oldRoot,
    newRoot,
    inclusionReceipt,
    touchedDbWitnesses,
    txEnvelope: {
      ...tx,
      txType: TX0_ACTIVATION_TYPE,
      sender,
      payloadText,
      inclusionReceipt
    },
    cairoInput: {
      public: {
        oldStateRoot: oldRoot.stateRoot,
        newStateRoot: newRoot.stateRoot,
        txid: inclusionReceipt.receiptCore.txid,
        payloadHash: inclusionReceipt.receiptCore.payloadHash,
        witnessRoot
      },
      privateWitness: touchedDbWitnesses
    }
  };
}

function nextPropertyId(state) {
  const existing = Object.keys(state.properties || {}).map(key => Number(key)).filter(Number.isSafeInteger);
  return existing.length === 0 ? 1 : Math.max(...existing) + 1;
}

function applyTradeLayerTokenIssueTransition(inputState, tx = {}) {
  const oldState = normalizeState(inputState);
  const sender = normalizeString(tx.sender || tx.senderAddress || tx.issuer, 'sender');
  const payloadText = tx.payloadText || buildTradeLayerTx1TokenIssuePayload(tx);
  const decoded = decodeTradeLayerTx1TokenIssuePayload(payloadText);
  const inclusionReceipt =
    tx.inclusionReceipt ||
    buildRaitoOpReturnInclusionReceipt({
      payloadText,
      txid: tx.txid,
      blockHash: tx.blockHash,
      blockHeight: tx.blockHeight,
      txIndex: tx.txIndex,
      vout: tx.vout,
      network: tx.network
    });
  const receiptCheck = verifyRaitoOpReturnInclusionReceipt(inclusionReceipt);
  if (!receiptCheck.ok) throw new Error(`invalid inclusion receipt: ${receiptCheck.reason}`);
  if (inclusionReceipt.receiptCore.payloadHash !== sha256Hex(payloadText)) {
    throw new Error('inclusion receipt does not bind the tx1 payload');
  }
  if (!isActivated(oldState, activationNameForTxType(TX1_TOKEN_ISSUE_TYPE))) {
    throw new Error('tx1_token_issue is not activated');
  }
  if (decoded.ticker.length > 6) throw new Error('tx1 ticker exceeds 6 characters');
  if (decoded.ticker.startsWith('s')) throw new Error('tx1 ticker cannot start with s');
  const tickerExists = Object.values(oldState.properties).some(
    property => String(property.ticker || '').toLowerCase() === decoded.ticker.toLowerCase()
  );
  if (tickerExists) throw new Error(`ticker already exists: ${decoded.ticker}`);
  if (decoded.proceduralType !== null && !decoded.managed) {
    throw new Error('procedural token type requires managed issuance');
  }

  const propertyId = normalizePositiveInteger(tx.propertyId || nextPropertyId(oldState), 'propertyId');
  if (oldState.properties[String(propertyId)]) throw new Error(`property ${propertyId} already exists`);
  const amount = normalizeAmountUnits(decoded.initialAmountUnits, 'initialAmountUnits');
  const nextState = cloneCanonical(oldState);
  nextState.properties[String(propertyId)] = {
    propertyId,
    ticker: decoded.ticker,
    active: true,
    divisible: true,
    totalSupplyUnits: amount.toString(),
    type: decoded.nft ? 'Non-Fungible' : decoded.managed ? 'Managed' : 'Fixed',
    managed: decoded.managed,
    nft: decoded.nft,
    coloredCoinHybrid: decoded.coloredCoinHybrid,
    proceduralType: decoded.proceduralType,
    whitelistId: decoded.whitelists.length === 0 ? 0 : decoded.whitelists,
    issuer: sender,
    backupAddress: decoded.backupAddress,
    issuedTxid: inclusionReceipt.receiptCore.txid
  };
  setBalance(nextState, sender, propertyId, getBalance(nextState, sender, propertyId) + amount);
  const replayEntry = buildProtocolReplayEntry(
    oldState,
    { ...tx, txType: TX1_TOKEN_ISSUE_TYPE, label: tx.label, family: tx.family },
    inclusionReceipt,
    {
      supportLevel: 'state_kernel',
      economicMutation: true
    }
  );
  appendProtocolReplayEntry(nextState, replayEntry);
  nextState.height = Math.max(nextState.height, inclusionReceipt.receiptCore.blockHeight);
  nextState.txOrdinal = oldState.txOrdinal + 1;

  const oldRoot = buildTradeLayerCairoStateRoot(oldState);
  const newRoot = buildTradeLayerCairoStateRoot(nextState);
  const touchedDbWitnesses = [
    ...buildTouchedPropertyWitness(oldState, nextState, [propertyId]),
    ...buildTouchedBalanceWitness(oldState, nextState, [`${sender}:${propertyId}`]),
    ...buildTouchedProtocolReplayWitness(oldState, nextState, replayEntry)
  ];
  const witnessRoot = hashCanonical(touchedDbWitnesses);
  const transitionCore = {
    version: 1,
    protocol: 'tlzk_tradelayer_tx1_token_issue_transition',
    cairoProgram: 'tradelayer_tx1_token_issue_v1',
    txType: TX1_TOKEN_ISSUE_TYPE,
    txid: inclusionReceipt.receiptCore.txid,
    payloadHash: inclusionReceipt.receiptCore.payloadHash,
    inclusionReceiptId: inclusionReceipt.receiptId,
    supportLevel: 'state_kernel',
    economicMutation: true,
    issuer: sender,
    propertyId,
    ticker: decoded.ticker,
    amountUnits: amount.toString(),
    managed: decoded.managed,
    nft: decoded.nft,
    coloredCoinHybrid: decoded.coloredCoinHybrid,
    proceduralType: decoded.proceduralType,
    oldStateRoot: oldRoot.stateRoot,
    newStateRoot: newRoot.stateRoot,
    touchedKeys: touchedDbWitnesses.map(row => row.key),
    witnessRoot
  };

  return {
    kind: 'tlzk_transition',
    transitionId: hashCanonical(transitionCore),
    transitionCore,
    oldState,
    nextState,
    oldRoot,
    newRoot,
    inclusionReceipt,
    touchedDbWitnesses,
    txEnvelope: {
      ...tx,
      txType: TX1_TOKEN_ISSUE_TYPE,
      sender,
      propertyId,
      payloadText,
      inclusionReceipt
    },
    cairoInput: {
      public: {
        oldStateRoot: oldRoot.stateRoot,
        newStateRoot: newRoot.stateRoot,
        txid: inclusionReceipt.receiptCore.txid,
        payloadHash: inclusionReceipt.receiptCore.payloadHash,
        witnessRoot
      },
      privateWitness: touchedDbWitnesses
    }
  };
}

function applyTradeLayerSendTransition(inputState, tx = {}) {
  const oldState = normalizeState(inputState);
  const sender = normalizeString(tx.sender, 'sender');
  const payloadText = tx.payloadText || buildTradeLayerTx2SendPayload(tx);
  const decoded = decodeTradeLayerTx2SendPayload(payloadText);
  const inclusionReceipt =
    tx.inclusionReceipt ||
    buildRaitoOpReturnInclusionReceipt({
      payloadText,
      txid: tx.txid,
      blockHash: tx.blockHash,
      blockHeight: tx.blockHeight,
      txIndex: tx.txIndex,
      vout: tx.vout,
      network: tx.network
    });
  const receiptCheck = verifyRaitoOpReturnInclusionReceipt(inclusionReceipt);
  if (!receiptCheck.ok) throw new Error(`invalid inclusion receipt: ${receiptCheck.reason}`);
  if (inclusionReceipt.receiptCore.payloadHash !== sha256Hex(payloadText)) {
    throw new Error('inclusion receipt does not bind the tx2 payload');
  }
  if (!isActivated(oldState, 'tx2_send')) throw new Error('tx2_send is not activated');

  const property = oldState.properties[String(decoded.propertyId)];
  if (!property || property.active === false) {
    throw new Error(`property ${decoded.propertyId} is not active`);
  }

  const amount = normalizeAmountUnits(decoded.amountUnits, 'amountUnits');
  const senderBalance = getBalance(oldState, sender, decoded.propertyId);
  if (senderBalance < amount) {
    throw new Error('insufficient sender balance');
  }

  const nextState = cloneCanonical(oldState);
  setBalance(nextState, sender, decoded.propertyId, senderBalance - amount);
  const recipientBalance = getBalance(nextState, decoded.recipient, decoded.propertyId);
  setBalance(nextState, decoded.recipient, decoded.propertyId, recipientBalance + amount);
  const replayEntry = buildProtocolReplayEntry(
    oldState,
    { ...tx, txType: TX2_SEND_TYPE, label: tx.label, family: tx.family },
    inclusionReceipt,
    {
      supportLevel: 'state_kernel',
      economicMutation: true
    }
  );
  appendProtocolReplayEntry(nextState, replayEntry);
  nextState.height = Math.max(nextState.height, inclusionReceipt.receiptCore.blockHeight);
  nextState.txOrdinal = oldState.txOrdinal + 1;

  const oldRoot = buildTradeLayerCairoStateRoot(oldState);
  const newRoot = buildTradeLayerCairoStateRoot(nextState);
  const touchedKeys = [`${sender}:${decoded.propertyId}`, `${decoded.recipient}:${decoded.propertyId}`].sort();
  const touchedDbWitnesses = [
    ...buildTouchedBalanceWitness(oldState, nextState, touchedKeys),
    ...buildTouchedProtocolReplayWitness(oldState, nextState, replayEntry)
  ];
  const witnessRoot = hashCanonical(touchedDbWitnesses);

  const transitionCore = {
    version: 1,
    protocol: 'tlzk_tradelayer_tx2_send_transition',
    cairoProgram: 'tradelayer_tx2_send_v1',
    txType: TX2_SEND_TYPE,
    txid: inclusionReceipt.receiptCore.txid,
    payloadHash: inclusionReceipt.receiptCore.payloadHash,
    inclusionReceiptId: inclusionReceipt.receiptId,
    supportLevel: 'state_kernel',
    economicMutation: true,
    sender,
    recipient: decoded.recipient,
    propertyId: decoded.propertyId,
    amountUnits: amount.toString(),
    oldStateRoot: oldRoot.stateRoot,
    newStateRoot: newRoot.stateRoot,
    touchedKeys,
    witnessRoot
  };

  return {
    kind: 'tlzk_transition',
    transitionId: hashCanonical(transitionCore),
    transitionCore,
    oldState,
    nextState,
    oldRoot,
    newRoot,
    inclusionReceipt,
    touchedDbWitnesses,
    txEnvelope: {
      txType: TX2_SEND_TYPE,
      sender,
      payloadText,
      inclusionReceipt
    },
    cairoInput: {
      public: {
        oldStateRoot: oldRoot.stateRoot,
        newStateRoot: newRoot.stateRoot,
        txid: inclusionReceipt.receiptCore.txid,
        payloadHash: inclusionReceipt.receiptCore.payloadHash,
        witnessRoot
      },
      privateWitness: touchedDbWitnesses
    }
  };
}

function normalizeTxOutput(output = {}, fallbackVout = 0) {
  const vout = normalizeNonNegativeInteger(output.vout ?? output.n ?? fallbackVout, 'output.vout');
  const address = normalizeString(
    output.address || output.scriptPubKey?.address || output.scriptPubKey?.addresses?.[0] || `vout:${vout}`,
    'output.address'
  );
  let satoshis;
  if (output.satoshis !== undefined) {
    satoshis = normalizeNonNegativeInteger(output.satoshis, 'output.satoshis');
  } else {
    const value = Number(output.value ?? output.amount ?? 0);
    if (!Number.isFinite(value) || value < 0) throw new Error('output.value must be non-negative');
    satoshis = Math.round(value * 100000000);
  }
  return {
    vout,
    address,
    satoshis
  };
}

function normalizeTxOutputs(tx = {}) {
  const outputs = tx.outputs || tx.reference || tx.references || tx.vouts || [];
  if (!Array.isArray(outputs)) return [];
  return outputs.map((output, index) => normalizeTxOutput(output, index));
}

function findOutputByVout(outputs, vout) {
  return outputs.find(output => output.vout === vout) || outputs[vout] || null;
}

function parseOutputRef(ref, txid = '') {
  const value = ref === undefined || ref === null ? '' : String(ref).trim();
  if (!value) return null;
  if (/^\d+$/.test(value)) {
    return {
      txid,
      vout: normalizeNonNegativeInteger(value, 'outputRef.vout'),
      localVoutOnly: true
    };
  }
  const match = value.match(/^([0-9a-f]{64}):(\d+)$/i);
  if (!match) return null;
  return {
    txid: match[1].toLowerCase(),
    vout: normalizeNonNegativeInteger(match[2], 'outputRef.vout'),
    localVoutOnly: false
  };
}

function normalizeOutputRef(ref, txid = '') {
  const parsed = parseOutputRef(ref, txid);
  if (!parsed) return '';
  if (!parsed.txid) return String(parsed.vout);
  return `${parsed.txid}:${parsed.vout}`;
}

function isTaprootReference(output) {
  const scriptType = String(output?.scriptType || output?.type || '').toLowerCase();
  const address = String(output?.address || '').toLowerCase();
  return (
    scriptType === 'witness_v1_taproot' ||
    scriptType === 'v1_p2tr' ||
    address.startsWith('bc1p') ||
    address.startsWith('tb1p') ||
    address.startsWith('tltc1p')
  );
}

function buildTx33CommitmentCore({ decoded, sender, outputRef }) {
  return {
    version: 1,
    protocol: 'tradelayer_tx33_hybrid_colored_coin',
    propertyId: decoded.propertyId,
    amountUnits: normalizeAmountUnits(decoded.amountUnits, 'amountUnits').toString(),
    satsRatio: decoded.satsRatio,
    homeAddress: decoded.homeAddress || sender,
    coloredOutputRef: outputRef,
    tapAssetId: decoded.tapAssetId,
    proofRoot: decoded.proofRoot,
    rfqId: decoded.rfqId,
    bitvmStatusRef: decoded.bitvmStatusRef,
    mode: 'commitment'
  };
}

function buildTx33CommitmentId({ decoded, sender, outputRef }) {
  if (decoded.commitmentId) return decoded.commitmentId;
  return sha256Hex(canonicalStringify(buildTx33CommitmentCore({ decoded, sender, outputRef })));
}

function getColoredRecord(state, commitmentId) {
  return state.coloredCoins[`colored::${commitmentId}`] || null;
}

function findColoredRecordByOutputRef(state, outputRef) {
  const index = state.coloredCoins[`colored-output::${outputRef}`];
  if (index && index.commitmentId) return getColoredRecord(state, index.commitmentId);
  return null;
}

function setColoredRecord(state, record) {
  state.coloredCoins[`colored::${record.commitmentId}`] = record;
  if (record.currentOutputRef) {
    state.coloredCoins[`colored-output::${record.currentOutputRef}`] = {
      _id: `colored-output::${record.currentOutputRef}`,
      commitmentId: record.commitmentId,
      outputRef: record.currentOutputRef
    };
  }
}

function buildTouchedColoredCoinWitness(oldState, nextState, keys) {
  return keys.map(key => ({
    namespace: 'coloredCoins',
    key,
    oldValue: oldState.coloredCoins[key] || null,
    newValue: nextState.coloredCoins[key] || null
  }));
}

function applyTradeLayerUtxoTradeTransition(inputState, tx = {}) {
  const oldState = normalizeState(inputState);
  const sender = normalizeString(tx.sender || tx.senderAddress, 'sender');
  const payloadText = tx.payloadText || buildTradeLayerTx3UtxoTradePayload(tx);
  const decoded = decodeTradeLayerTx3UtxoTradePayload(payloadText);
  const inclusionReceipt =
    tx.inclusionReceipt ||
    buildRaitoOpReturnInclusionReceipt({
      payloadText,
      txid: tx.txid,
      blockHash: tx.blockHash,
      blockHeight: tx.blockHeight,
      txIndex: tx.txIndex,
      vout: tx.vout,
      network: tx.network
    });
  const receiptCheck = verifyRaitoOpReturnInclusionReceipt(inclusionReceipt);
  if (!receiptCheck.ok) throw new Error(`invalid inclusion receipt: ${receiptCheck.reason}`);
  if (inclusionReceipt.receiptCore.payloadHash !== sha256Hex(payloadText)) {
    throw new Error('inclusion receipt does not bind the tx3 payload');
  }
  if (!isActivated(oldState, 'tx3_trade_token_for_utxo')) {
    throw new Error('tx3_trade_token_for_utxo is not activated');
  }

  const property = oldState.properties[String(decoded.propertyId)];
  if (!property || property.active === false) {
    throw new Error(`property ${decoded.propertyId} is not active`);
  }

  const outputs = normalizeTxOutputs(tx);
  if (outputs.length === 0) throw new Error('tx3 UTXO trade requires transaction outputs');
  const paymentOut = findOutputByVout(outputs, decoded.payToAddress);
  const tokenDeliveryOut = findOutputByVout(outputs, decoded.tokenOutput);
  if (!paymentOut) throw new Error(`missing tx3 payment output vout ${decoded.payToAddress}`);
  if (!tokenDeliveryOut) throw new Error(`missing tx3 token delivery output vout ${decoded.tokenOutput}`);
  if (paymentOut.satoshis <= 0) throw new Error('missing payment output amount');
  if (paymentOut.satoshis > decoded.satsExpected) {
    throw new Error(`payment output ${paymentOut.satoshis} exceeds UTXO trade cap ${decoded.satsExpected}`);
  }

  const preferredColumn = decoded.columnA ? 'A' : 'B';
  const fallbackColumn = preferredColumn === 'A' ? 'B' : 'A';
  const preferredBalance = getChannelBalance(oldState, sender, preferredColumn, decoded.propertyId);
  const fallbackBalance = getChannelBalance(oldState, sender, fallbackColumn, decoded.propertyId);
  const columnUsed = preferredBalance > 0n ? preferredColumn : fallbackColumn;
  const available = columnUsed === preferredColumn ? preferredBalance : fallbackBalance;
  if (available <= 0n) throw new Error(`no channel balance for property ${decoded.propertyId}`);

  const requestedAmount = normalizeAmountUnits(decoded.amountUnits, 'amountUnits');
  const deliveredAmount = requestedAmount > available ? available : requestedAmount;
  if (deliveredAmount <= 0n) throw new Error('invalid tx3 delivered amount');
  const feeUnits = (deliveredAmount * 5n) / 100000n;
  if (feeUnits >= deliveredAmount) throw new Error('tx3 fee exceeds delivered amount');
  const netDelivery = deliveredAmount - feeUnits;
  const paymentBps =
    decoded.satsExpected === 0 ? 0 : Number((BigInt(paymentOut.satoshis) * 10000n) / BigInt(decoded.satsExpected));

  const nextState = cloneCanonical(oldState);
  setChannelBalance(nextState, sender, columnUsed, decoded.propertyId, available - deliveredAmount);
  const tokenDeliveryAddress = tokenDeliveryOut.address;
  const tokenDeliveryBalance = getBalance(nextState, tokenDeliveryAddress, decoded.propertyId);
  setBalance(nextState, tokenDeliveryAddress, decoded.propertyId, tokenDeliveryBalance + netDelivery);
  setFeeCache(nextState, decoded.propertyId, getFeeCache(nextState, decoded.propertyId) + feeUnits);
  const replayEntry = buildProtocolReplayEntry(
    oldState,
    { ...tx, txType: TX3_UTXO_TRADE_TYPE, label: tx.label, family: tx.family },
    inclusionReceipt,
    {
      supportLevel: 'state_kernel',
      economicMutation: true
    }
  );
  appendProtocolReplayEntry(nextState, replayEntry);
  nextState.height = Math.max(nextState.height, inclusionReceipt.receiptCore.blockHeight);
  nextState.txOrdinal = oldState.txOrdinal + 1;

  const oldRoot = buildTradeLayerCairoStateRoot(oldState);
  const newRoot = buildTradeLayerCairoStateRoot(nextState);
  const channelKey = `${sender}:${columnUsed}:${decoded.propertyId}`;
  const balanceKey = `${tokenDeliveryAddress}:${decoded.propertyId}`;
  const touchedDbWitnesses = [
    ...buildTouchedChannelWitness(oldState, nextState, [channelKey]),
    ...buildTouchedBalanceWitness(oldState, nextState, [balanceKey]),
    ...buildTouchedFeeCacheWitness(oldState, nextState, [decoded.propertyId]),
    ...buildTouchedProtocolReplayWitness(oldState, nextState, replayEntry)
  ];
  const witnessRoot = hashCanonical(touchedDbWitnesses);
  const priceSatsPerTokenUnit =
    deliveredAmount === 0n ? '0' : ((BigInt(paymentOut.satoshis) * 100000000n) / deliveredAmount).toString();

  const transitionCore = {
    version: 1,
    protocol: 'tlzk_tradelayer_tx3_utxo_trade_transition',
    cairoProgram: 'tradelayer_tx3_utxo_trade_v1',
    txType: TX3_UTXO_TRADE_TYPE,
    txid: inclusionReceipt.receiptCore.txid,
    payloadHash: inclusionReceipt.receiptCore.payloadHash,
    inclusionReceiptId: inclusionReceipt.receiptId,
    supportLevel: 'state_kernel',
    economicMutation: true,
    sender,
    propertyId: decoded.propertyId,
    requestedAmountUnits: requestedAmount.toString(),
    deliveredAmountUnits: deliveredAmount.toString(),
    amountClipped: deliveredAmount !== requestedAmount,
    feeUnits: feeUnits.toString(),
    netDeliveryUnits: netDelivery.toString(),
    preferredColumn,
    columnUsed,
    paymentAddress: paymentOut.address,
    tokenDeliveryAddress,
    satsExpected: decoded.satsExpected,
    satsReceived: paymentOut.satoshis,
    paymentBps,
    priceSatsPerTokenUnit,
    tokenOutput: decoded.tokenOutput,
    payToAddress: decoded.payToAddress,
    oldStateRoot: oldRoot.stateRoot,
    newStateRoot: newRoot.stateRoot,
    touchedKeys: touchedDbWitnesses.map(row => row.key),
    witnessRoot
  };

  return {
    kind: 'tlzk_transition',
    transitionId: hashCanonical(transitionCore),
    transitionCore,
    oldState,
    nextState,
    oldRoot,
    newRoot,
    inclusionReceipt,
    touchedDbWitnesses,
    txEnvelope: {
      ...tx,
      txType: TX3_UTXO_TRADE_TYPE,
      sender,
      payloadText,
      outputs,
      inclusionReceipt
    },
    cairoInput: {
      public: {
        oldStateRoot: oldRoot.stateRoot,
        newStateRoot: newRoot.stateRoot,
        txid: inclusionReceipt.receiptCore.txid,
        payloadHash: inclusionReceipt.receiptCore.payloadHash,
        witnessRoot
      },
      privateWitness: touchedDbWitnesses
    }
  };
}

function resolveCommitChannelAddress(decoded, tx, inclusionTxid) {
  if (decoded.channelAddress) return decoded.channelAddress;
  if (decoded.ref !== null && decoded.ref !== undefined) {
    const outputs = normalizeTxOutputs(tx);
    const refOut = findOutputByVout(outputs, decoded.ref);
    if (!refOut) throw new Error(`missing tx4 channel reference output vout ${decoded.ref}`);
    return refOut.address;
  }
  return inclusionTxid;
}

function commitColumnForSender(channel, sender, explicitColumn) {
  if (explicitColumn === 'B' || explicitColumn === false) return 'B';
  if (explicitColumn === 'A' || explicitColumn === true) return 'A';
  if (channel?.commitAddressB && channel.commitAddressB === sender) return 'B';
  return 'A';
}

function applyTradeLayerCommitTransition(inputState, tx = {}) {
  const oldState = normalizeState(inputState);
  const sender = normalizeString(tx.sender || tx.senderAddress, 'sender');
  const payloadText = tx.payloadText || buildTradeLayerTx4CommitPayload(tx);
  const decoded = decodeTradeLayerTx4CommitPayload(payloadText);
  const inclusionReceipt =
    tx.inclusionReceipt ||
    buildRaitoOpReturnInclusionReceipt({
      payloadText,
      txid: tx.txid,
      blockHash: tx.blockHash,
      blockHeight: tx.blockHeight,
      txIndex: tx.txIndex,
      vout: tx.vout,
      network: tx.network
    });
  const receiptCheck = verifyRaitoOpReturnInclusionReceipt(inclusionReceipt);
  if (!receiptCheck.ok) throw new Error(`invalid inclusion receipt: ${receiptCheck.reason}`);
  if (inclusionReceipt.receiptCore.payloadHash !== sha256Hex(payloadText)) {
    throw new Error('inclusion receipt does not bind the tx4 payload');
  }
  if (!isActivated(oldState, activationNameForTxType(TX4_COMMIT_TYPE))) {
    throw new Error('tx4_commit_token is not activated');
  }
  if ([2, 3].includes(decoded.propertyId)) throw new Error('tx4 cannot commit vesting token property ids 2 or 3');
  const property = oldState.properties[String(decoded.propertyId)];
  if (!property || property.active === false) throw new Error(`property ${decoded.propertyId} is not active`);

  const amount = normalizeAmountUnits(decoded.amountUnits, 'amountUnits');
  const senderBalance = getBalance(oldState, sender, decoded.propertyId);
  if (senderBalance < amount) throw new Error('insufficient token balance for commitment');
  const channelAddress = resolveCommitChannelAddress(decoded, tx, inclusionReceipt.receiptCore.txid);
  const existingChannel = oldState.channels[channelAddress] || {};
  const column = commitColumnForSender(existingChannel, sender, tx.column);

  const nextState = cloneCanonical(oldState);
  if (!nextState.channels[channelAddress]) {
    nextState.channels[channelAddress] = {
      commitAddressA: column === 'A' ? sender : '',
      commitAddressB: column === 'B' ? sender : '',
      A: {},
      B: {}
    };
  }
  nextState.channels[channelAddress].A = nextState.channels[channelAddress].A || {};
  nextState.channels[channelAddress].B = nextState.channels[channelAddress].B || {};
  if (column === 'A' && !nextState.channels[channelAddress].commitAddressA) {
    nextState.channels[channelAddress].commitAddressA = sender;
  }
  if (column === 'B' && !nextState.channels[channelAddress].commitAddressB) {
    nextState.channels[channelAddress].commitAddressB = sender;
  }
  if (decoded.payEnabled !== undefined) nextState.channels[channelAddress].payEnabled = decoded.payEnabled;
  if (decoded.clearLists.length > 0) {
    nextState.channels[channelAddress].clearLists = nextState.channels[channelAddress].clearLists || {};
    nextState.channels[channelAddress].clearLists[column] = decoded.clearLists;
  }
  if (decoded.commitClearlistId !== null) {
    nextState.channels[channelAddress].commitClearlistId = decoded.commitClearlistId;
  }
  setBalance(nextState, sender, decoded.propertyId, senderBalance - amount);
  setChannelBalance(
    nextState,
    channelAddress,
    column,
    decoded.propertyId,
    getChannelBalance(nextState, channelAddress, column, decoded.propertyId) + amount
  );
  const replayEntry = buildProtocolReplayEntry(
    oldState,
    { ...tx, txType: TX4_COMMIT_TYPE, label: tx.label, family: tx.family },
    inclusionReceipt,
    {
      supportLevel: 'state_kernel',
      economicMutation: true
    }
  );
  appendProtocolReplayEntry(nextState, replayEntry);
  nextState.height = Math.max(nextState.height, inclusionReceipt.receiptCore.blockHeight);
  nextState.txOrdinal = oldState.txOrdinal + 1;

  const oldRoot = buildTradeLayerCairoStateRoot(oldState);
  const newRoot = buildTradeLayerCairoStateRoot(nextState);
  const touchedDbWitnesses = [
    ...buildTouchedBalanceWitness(oldState, nextState, [`${sender}:${decoded.propertyId}`]),
    ...buildTouchedChannelWitness(oldState, nextState, [`${channelAddress}:${column}:${decoded.propertyId}`]),
    ...buildTouchedProtocolReplayWitness(oldState, nextState, replayEntry)
  ];
  const witnessRoot = hashCanonical(touchedDbWitnesses);
  const transitionCore = {
    version: 1,
    protocol: 'tlzk_tradelayer_tx4_commit_transition',
    cairoProgram: 'tradelayer_tx4_commit_v1',
    txType: TX4_COMMIT_TYPE,
    txid: inclusionReceipt.receiptCore.txid,
    payloadHash: inclusionReceipt.receiptCore.payloadHash,
    inclusionReceiptId: inclusionReceipt.receiptId,
    supportLevel: 'state_kernel',
    economicMutation: true,
    sender,
    channelAddress,
    column,
    propertyId: decoded.propertyId,
    amountUnits: amount.toString(),
    payEnabled: decoded.payEnabled,
    clearLists: decoded.clearLists,
    isColoredOutput: decoded.isColoredOutput,
    commitClearlistId: decoded.commitClearlistId,
    oldStateRoot: oldRoot.stateRoot,
    newStateRoot: newRoot.stateRoot,
    touchedKeys: touchedDbWitnesses.map(row => row.key),
    witnessRoot
  };

  return {
    kind: 'tlzk_transition',
    transitionId: hashCanonical(transitionCore),
    transitionCore,
    oldState,
    nextState,
    oldRoot,
    newRoot,
    inclusionReceipt,
    touchedDbWitnesses,
    txEnvelope: {
      ...tx,
      txType: TX4_COMMIT_TYPE,
      sender,
      payloadText,
      channelAddress,
      inclusionReceipt
    },
    cairoInput: {
      public: {
        oldStateRoot: oldRoot.stateRoot,
        newStateRoot: newRoot.stateRoot,
        txid: inclusionReceipt.receiptCore.txid,
        payloadHash: inclusionReceipt.receiptCore.payloadHash,
        witnessRoot
      },
      privateWitness: touchedDbWitnesses
    }
  };
}

function applyTradeLayerTokenForTokenTransition(inputState, tx = {}) {
  const oldState = normalizeState(inputState);
  const sender = normalizeString(tx.sender || tx.senderAddress, 'sender');
  const counterparty = normalizeString(
    tx.counterparty || tx.counterpartyAddress || tx.takerAddress || tx.matchedAddress,
    'counterparty'
  );
  if (sender === counterparty) throw new Error('tx5 counterparty must differ from sender');
  const payloadText = tx.payloadText || buildTradeLayerTx5TokenTradePayload(tx);
  const decoded = decodeTradeLayerTx5TokenTradePayload(payloadText);
  const inclusionReceipt =
    tx.inclusionReceipt ||
    buildRaitoOpReturnInclusionReceipt({
      payloadText,
      txid: tx.txid,
      blockHash: tx.blockHash,
      blockHeight: tx.blockHeight,
      txIndex: tx.txIndex,
      vout: tx.vout,
      network: tx.network
    });
  const receiptCheck = verifyRaitoOpReturnInclusionReceipt(inclusionReceipt);
  if (!receiptCheck.ok) throw new Error(`invalid inclusion receipt: ${receiptCheck.reason}`);
  if (inclusionReceipt.receiptCore.payloadHash !== sha256Hex(payloadText)) {
    throw new Error('inclusion receipt does not bind the tx5 payload');
  }
  if (!isActivated(oldState, 'tx5_onchain_token_for_token')) {
    throw new Error('tx5_onchain_token_for_token is not activated');
  }
  if (decoded.propertyIdOffered === decoded.propertyIdDesired) {
    throw new Error('tx5 cannot trade a token against itself');
  }
  if ([2, 3].includes(decoded.propertyIdOffered) || [2, 3].includes(decoded.propertyIdDesired)) {
    throw new Error('tx5 cannot trade vesting token property ids 2 or 3');
  }

  const offeredProperty = oldState.properties[String(decoded.propertyIdOffered)];
  const desiredProperty = oldState.properties[String(decoded.propertyIdDesired)];
  if (!offeredProperty || offeredProperty.active === false) {
    throw new Error(`property ${decoded.propertyIdOffered} is not active`);
  }
  if (!desiredProperty || desiredProperty.active === false) {
    throw new Error(`property ${decoded.propertyIdDesired} is not active`);
  }
  if (offeredProperty.restrictedProcedural || desiredProperty.restrictedProcedural) {
    throw new Error('restricted procedural token cannot be spot token-traded');
  }

  const amountOffered = normalizeAmountUnits(decoded.amountOfferedUnits, 'amountOfferedUnits');
  const amountExpected = normalizeAmountUnits(decoded.amountExpectedUnits, 'amountExpectedUnits');
  const senderOfferedBalance = getBalance(oldState, sender, decoded.propertyIdOffered);
  const counterpartyDesiredBalance = getBalance(oldState, counterparty, decoded.propertyIdDesired);
  if (senderOfferedBalance < amountOffered) {
    throw new Error('insufficient sender balance for offered token');
  }
  if (counterpartyDesiredBalance < amountExpected) {
    throw new Error('insufficient counterparty balance for desired token');
  }

  const nextState = cloneCanonical(oldState);
  setBalance(nextState, sender, decoded.propertyIdOffered, senderOfferedBalance - amountOffered);
  setBalance(
    nextState,
    counterparty,
    decoded.propertyIdOffered,
    getBalance(nextState, counterparty, decoded.propertyIdOffered) + amountOffered
  );
  setBalance(nextState, counterparty, decoded.propertyIdDesired, counterpartyDesiredBalance - amountExpected);
  setBalance(
    nextState,
    sender,
    decoded.propertyIdDesired,
    getBalance(nextState, sender, decoded.propertyIdDesired) + amountExpected
  );
  const replayEntry = buildProtocolReplayEntry(
    oldState,
    { ...tx, txType: TX5_TOKEN_TRADE_TYPE, label: tx.label, family: tx.family },
    inclusionReceipt,
    {
      supportLevel: 'state_kernel',
      economicMutation: true
    }
  );
  appendProtocolReplayEntry(nextState, replayEntry);
  nextState.height = Math.max(nextState.height, inclusionReceipt.receiptCore.blockHeight);
  nextState.txOrdinal = oldState.txOrdinal + 1;

  const oldRoot = buildTradeLayerCairoStateRoot(oldState);
  const newRoot = buildTradeLayerCairoStateRoot(nextState);
  const touchedKeys = [
    `${sender}:${decoded.propertyIdOffered}`,
    `${counterparty}:${decoded.propertyIdOffered}`,
    `${counterparty}:${decoded.propertyIdDesired}`,
    `${sender}:${decoded.propertyIdDesired}`
  ].sort();
  const touchedDbWitnesses = [
    ...buildTouchedBalanceWitness(oldState, nextState, [...new Set(touchedKeys)]),
    ...buildTouchedProtocolReplayWitness(oldState, nextState, replayEntry)
  ];
  const witnessRoot = hashCanonical(touchedDbWitnesses);
  const priceDesiredPerOfferedScaled = ((amountExpected * PRICE_SCALE) / amountOffered).toString();
  const transitionCore = {
    version: 1,
    protocol: 'tlzk_tradelayer_tx5_token_for_token_transition',
    cairoProgram: 'tradelayer_tx5_token_for_token_v1',
    txType: TX5_TOKEN_TRADE_TYPE,
    txid: inclusionReceipt.receiptCore.txid,
    payloadHash: inclusionReceipt.receiptCore.payloadHash,
    inclusionReceiptId: inclusionReceipt.receiptId,
    supportLevel: 'state_kernel',
    economicMutation: true,
    settlementModel: 'bounded_direct_match_receipt',
    sender,
    counterparty,
    propertyIdOffered: decoded.propertyIdOffered,
    propertyIdDesired: decoded.propertyIdDesired,
    amountOfferedUnits: amountOffered.toString(),
    amountExpectedUnits: amountExpected.toString(),
    priceDesiredPerOfferedScaled,
    stop: decoded.stop,
    post: decoded.post,
    pairKey: `${decoded.propertyIdOffered}-${decoded.propertyIdDesired}`,
    oldStateRoot: oldRoot.stateRoot,
    newStateRoot: newRoot.stateRoot,
    touchedKeys: touchedDbWitnesses.map(row => row.key),
    witnessRoot
  };

  return {
    kind: 'tlzk_transition',
    transitionId: hashCanonical(transitionCore),
    transitionCore,
    oldState,
    nextState,
    oldRoot,
    newRoot,
    inclusionReceipt,
    touchedDbWitnesses,
    txEnvelope: {
      ...tx,
      txType: TX5_TOKEN_TRADE_TYPE,
      sender,
      counterparty,
      payloadText,
      inclusionReceipt
    },
    cairoInput: {
      public: {
        oldStateRoot: oldRoot.stateRoot,
        newStateRoot: newRoot.stateRoot,
        txid: inclusionReceipt.receiptCore.txid,
        payloadHash: inclusionReceipt.receiptCore.payloadHash,
        witnessRoot
      },
      privateWitness: touchedDbWitnesses
    }
  };
}

function tx6OrderBookKey(decoded) {
  if (decoded.isContract) return `contract::${decoded.offeredPropertyId}`;
  return `token::${decoded.offeredPropertyId}-${decoded.desiredPropertyId}`;
}

function cancelOrderMatches(order, decoded, sender) {
  if (!order || order.status !== 'open') return false;
  if (order.owner && order.owner !== sender) return false;
  if (decoded.cancelAll) return true;
  if (decoded.cancelParams.txid) return order.txid === decoded.cancelParams.txid || order._id === decoded.cancelParams.txid;
  if (decoded.cancelParams.price !== undefined) {
    const samePrice = String(order.price ?? '') === String(decoded.cancelParams.price);
    const sameSide = !decoded.cancelParams.side || String(order.side || '') === String(decoded.cancelParams.side);
    return samePrice && sameSide;
  }
  return false;
}

function nextRegistryId(records) {
  const existing = Object.keys(records || {}).map(key => Number(key)).filter(Number.isSafeInteger);
  return existing.length === 0 ? 1 : Math.max(...existing) + 1;
}

function authorizedForRecord(sender, record) {
  return [record.adminAddress, record.designatedPublisher, record.issuer, record.backupAddress]
    .filter(Boolean)
    .includes(sender);
}

function getChannelCommitAddress(channel, column) {
  if (!channel) return '';
  if (column === 'A') return channel.commitAddressA || channel.participants?.A || '';
  return channel.commitAddressB || channel.participants?.B || '';
}

function contractMarginPerContractUnits(contract, scaledPrice) {
  if (contract.initialMarginPerContractUnits !== undefined) {
    return normalizeAmountUnits(contract.initialMarginPerContractUnits, 'initialMarginPerContractUnits');
  }
  const notional = normalizeAmountUnits(contract.notionalValueUnits || PRICE_SCALE, 'notionalValueUnits');
  const leverage = BigInt(Math.max(1, normalizePositiveInteger(contract.leverage || 1, 'contract.leverage')));
  const price = normalizeAmountUnits(scaledPrice || contract.lastScaledPrice || PRICE_SCALE, 'scaledPrice');
  const priceFactor = price > 0n ? price : PRICE_SCALE;
  const valueUnits = contract.native ? notional : (notional * priceFactor) / PRICE_SCALE;
  return (valueUnits + leverage - 1n) / leverage;
}

function marginKeyForAddress(contractId, ownerAddress) {
  return `address::${contractId}:${ownerAddress}`;
}

function marginKeyForChannel(contractId, channelAddress, column) {
  return `channel::${contractId}:${channelAddress}:${column}`;
}

function getMarginPosition(state, key) {
  const record = state.marginMaps[key] || {};
  return {
    contracts: Number(record.contracts || 0),
    marginUnits: normalizeAmountUnits(record.marginUnits || 0n, `margin:${key}:marginUnits`),
    entryScaledPrice: normalizeAmountUnits(record.entryScaledPrice || 0n, `margin:${key}:entryScaledPrice`)
  };
}

function setMarginPosition(state, key, patch) {
  const existing = state.marginMaps[key] || {};
  state.marginMaps[key] = {
    _id: key,
    marginKey: key,
    contractId: normalizePositiveInteger(patch.contractId ?? existing.contractId ?? 1, `marginMaps:${key}:contractId`),
    ownerAddress: String(patch.ownerAddress ?? existing.ownerAddress ?? ''),
    scope: String(patch.scope ?? existing.scope ?? 'address'),
    contracts: Number(patch.contracts ?? existing.contracts ?? 0),
    marginUnits: normalizeAmountUnits(patch.marginUnits ?? existing.marginUnits ?? 0n, `marginMaps:${key}:marginUnits`).toString(),
    entryScaledPrice: normalizeAmountUnits(
      patch.entryScaledPrice ?? existing.entryScaledPrice ?? 0n,
      `marginMaps:${key}:entryScaledPrice`
    ).toString(),
    lastTxid: String(patch.lastTxid ?? existing.lastTxid ?? ''),
    updatedBlock: normalizeNonNegativeInteger(patch.updatedBlock ?? existing.updatedBlock ?? 0, `marginMaps:${key}:updatedBlock`),
    history: patch.history || existing.history || []
  };
}

function updateLinearPosition({ state, key, contractId, ownerAddress, scope, deltaContracts, marginDeltaUnits, scaledPrice, txid, blockHeight }) {
  const previous = getMarginPosition(state, key);
  const nextContracts = previous.contracts + Number(deltaContracts);
  const nextMargin = previous.marginUnits + normalizeAmountUnits(marginDeltaUnits, 'marginDeltaUnits');
  setMarginPosition(state, key, {
    contractId,
    ownerAddress,
    scope,
    contracts: nextContracts,
    marginUnits: nextMargin,
    entryScaledPrice: scaledPrice,
    lastTxid: txid,
    updatedBlock: blockHeight,
    history: [
      ...(state.marginMaps[key]?.history || []),
      {
        txid,
        block: blockHeight,
        deltaContracts: Number(deltaContracts),
        marginDeltaUnits: normalizeAmountUnits(marginDeltaUnits, 'marginDeltaUnits').toString(),
        scaledPrice: String(scaledPrice)
      }
    ]
  });
}

function getAmmReserve(state, poolKey, propertyId) {
  const pool = state.ammPools[poolKey] || {};
  const reserves = pool.reserves || {};
  return normalizeAmountUnits(reserves[String(propertyId)] || 0n, `ammReserve:${poolKey}:${propertyId}`);
}

function setAmmReserve(state, poolKey, propertyId, amountUnits) {
  const amount = normalizeAmountUnits(amountUnits, 'ammReserveAmountUnits');
  state.ammPools[poolKey] = state.ammPools[poolKey] || {
    _id: poolKey,
    poolKey,
    isContract: false,
    reserves: {},
    lpBalances: {},
    totalLpUnits: '0',
    active: true
  };
  state.ammPools[poolKey].reserves = state.ammPools[poolKey].reserves || {};
  state.ammPools[poolKey].reserves[String(propertyId)] = amount.toString();
}

function getAmmLpBalance(state, poolKey, address) {
  const pool = state.ammPools[poolKey] || {};
  const lpBalances = pool.lpBalances || {};
  return normalizeAmountUnits(lpBalances[String(address)] || 0n, `ammLp:${poolKey}:${address}`);
}

function setAmmLpBalance(state, poolKey, address, amountUnits) {
  const amount = normalizeAmountUnits(amountUnits, 'ammLpAmountUnits');
  state.ammPools[poolKey] = state.ammPools[poolKey] || {
    _id: poolKey,
    poolKey,
    isContract: false,
    reserves: {},
    lpBalances: {},
    totalLpUnits: '0',
    active: true
  };
  state.ammPools[poolKey].lpBalances = state.ammPools[poolKey].lpBalances || {};
  if (amount === 0n) {
    delete state.ammPools[poolKey].lpBalances[String(address)];
    return;
  }
  state.ammPools[poolKey].lpBalances[String(address)] = amount.toString();
}

function applyTradeLayerCancelOrderTransition(inputState, tx = {}) {
  const oldState = normalizeState(inputState);
  const sender = normalizeString(tx.sender || tx.senderAddress, 'sender');
  const payloadText = tx.payloadText || buildTradeLayerTx6CancelOrderPayload(tx);
  const decoded = decodeTradeLayerTx6CancelOrderPayload(payloadText);
  const inclusionReceipt = buildInclusionReceiptForTx(tx, payloadText);
  verifyStateKernelReceipt(inclusionReceipt, payloadText, 'tx6');
  if (!isActivated(oldState, activationNameForTxType(TX6_CANCEL_ORDER_TYPE))) {
    throw new Error('tx6_cancel_order is not activated');
  }

  const bookKey = tx.orderBookKey || tx6OrderBookKey(decoded);
  const book = oldState.orderBooks[bookKey];
  if (!book) throw new Error(`order book ${bookKey} not found`);
  const canceledOrderIds = Object.entries(book.orders || {})
    .filter(([, order]) => cancelOrderMatches(order, decoded, sender))
    .map(([orderKey]) => orderKey);
  if (canceledOrderIds.length === 0) throw new Error('no matching open order to cancel');

  const nextState = cloneCanonical(oldState);
  for (const orderKey of canceledOrderIds) {
    nextState.orderBooks[bookKey].orders[orderKey] = {
      ...nextState.orderBooks[bookKey].orders[orderKey],
      status: 'canceled',
      canceledBy: sender,
      canceledTxid: inclusionReceipt.receiptCore.txid,
      canceledBlock: inclusionReceipt.receiptCore.blockHeight
    };
  }
  nextState.orderBooks[bookKey] = {
    ...nextState.orderBooks[bookKey],
    updatedBlock: inclusionReceipt.receiptCore.blockHeight,
    lastCancelTxid: inclusionReceipt.receiptCore.txid
  };
  const replayEntry = appendStateKernelReplayEntry(oldState, nextState, tx, TX6_CANCEL_ORDER_TYPE, inclusionReceipt);

  const oldRoot = buildTradeLayerCairoStateRoot(oldState);
  const newRoot = buildTradeLayerCairoStateRoot(nextState);
  const touchedDbWitnesses = [
    ...buildTouchedOrderBookWitness(oldState, nextState, [bookKey]),
    ...buildTouchedProtocolReplayWitness(oldState, nextState, replayEntry)
  ];
  const witnessRoot = hashCanonical(touchedDbWitnesses);
  const transitionCore = {
    version: 1,
    protocol: 'tlzk_tradelayer_tx6_cancel_order_transition',
    cairoProgram: 'tradelayer_tx6_cancel_order_v1',
    txType: TX6_CANCEL_ORDER_TYPE,
    txid: inclusionReceipt.receiptCore.txid,
    payloadHash: inclusionReceipt.receiptCore.payloadHash,
    inclusionReceiptId: inclusionReceipt.receiptId,
    supportLevel: 'state_kernel',
    economicMutation: true,
    sender,
    bookKey,
    canceledOrderIds,
    cancelAll: decoded.cancelAll,
    cancelParams: decoded.cancelParams,
    oldStateRoot: oldRoot.stateRoot,
    newStateRoot: newRoot.stateRoot,
    touchedKeys: touchedDbWitnesses.map(row => row.key),
    witnessRoot
  };

  return {
    kind: 'tlzk_transition',
    transitionId: hashCanonical(transitionCore),
    transitionCore,
    oldState,
    nextState,
    oldRoot,
    newRoot,
    inclusionReceipt,
    touchedDbWitnesses,
    txEnvelope: { ...tx, txType: TX6_CANCEL_ORDER_TYPE, sender, payloadText, inclusionReceipt },
    cairoInput: {
      public: {
        oldStateRoot: oldRoot.stateRoot,
        newStateRoot: newRoot.stateRoot,
        txid: inclusionReceipt.receiptCore.txid,
        payloadHash: inclusionReceipt.receiptCore.payloadHash,
        witnessRoot
      },
      privateWitness: touchedDbWitnesses
    }
  };
}

function applyTradeLayerCreateWhitelistTransition(inputState, tx = {}) {
  const oldState = normalizeState(inputState);
  const sender = normalizeString(tx.sender || tx.senderAddress, 'sender');
  const payloadText = tx.payloadText || buildTradeLayerTx7CreateWhitelistPayload(tx);
  const decoded = decodeTradeLayerTx7CreateWhitelistPayload(payloadText);
  const inclusionReceipt = buildInclusionReceiptForTx(tx, payloadText);
  verifyStateKernelReceipt(inclusionReceipt, payloadText, 'tx7');
  if (!isActivated(oldState, activationNameForTxType(TX7_CREATE_WHITELIST_TYPE))) {
    throw new Error('tx7_create_whitelist is not activated');
  }
  if (!decoded.name) throw new Error('tx7 whitelist name is required');

  const whitelistId = normalizePositiveInteger(tx.whitelistId || nextRegistryId(oldState.whitelists), 'whitelistId');
  if (oldState.whitelists[String(whitelistId)]) throw new Error(`whitelist ${whitelistId} already exists`);
  const nextState = cloneCanonical(oldState);
  nextState.whitelists[String(whitelistId)] = {
    _id: String(whitelistId),
    whitelistId,
    id: whitelistId,
    adminAddress: sender,
    backupAddress: decoded.backupAddress,
    name: decoded.name,
    url: decoded.url,
    description: decoded.description,
    active: true,
    createdTxid: inclusionReceipt.receiptCore.txid,
    createdBlock: inclusionReceipt.receiptCore.blockHeight,
    updatedBlock: inclusionReceipt.receiptCore.blockHeight,
    attestationCount: 0
  };
  const replayEntry = appendStateKernelReplayEntry(oldState, nextState, tx, TX7_CREATE_WHITELIST_TYPE, inclusionReceipt);

  const oldRoot = buildTradeLayerCairoStateRoot(oldState);
  const newRoot = buildTradeLayerCairoStateRoot(nextState);
  const touchedDbWitnesses = [
    ...buildTouchedWhitelistWitness(oldState, nextState, [whitelistId]),
    ...buildTouchedProtocolReplayWitness(oldState, nextState, replayEntry)
  ];
  const witnessRoot = hashCanonical(touchedDbWitnesses);
  const transitionCore = {
    version: 1,
    protocol: 'tlzk_tradelayer_tx7_create_whitelist_transition',
    cairoProgram: 'tradelayer_tx7_create_whitelist_v1',
    txType: TX7_CREATE_WHITELIST_TYPE,
    txid: inclusionReceipt.receiptCore.txid,
    payloadHash: inclusionReceipt.receiptCore.payloadHash,
    inclusionReceiptId: inclusionReceipt.receiptId,
    supportLevel: 'state_kernel',
    economicMutation: true,
    sender,
    whitelistId,
    name: decoded.name,
    oldStateRoot: oldRoot.stateRoot,
    newStateRoot: newRoot.stateRoot,
    touchedKeys: touchedDbWitnesses.map(row => row.key),
    witnessRoot
  };

  return {
    kind: 'tlzk_transition',
    transitionId: hashCanonical(transitionCore),
    transitionCore,
    oldState,
    nextState,
    oldRoot,
    newRoot,
    inclusionReceipt,
    touchedDbWitnesses,
    txEnvelope: { ...tx, txType: TX7_CREATE_WHITELIST_TYPE, sender, whitelistId, payloadText, inclusionReceipt },
    cairoInput: {
      public: {
        oldStateRoot: oldRoot.stateRoot,
        newStateRoot: newRoot.stateRoot,
        txid: inclusionReceipt.receiptCore.txid,
        payloadHash: inclusionReceipt.receiptCore.payloadHash,
        witnessRoot
      },
      privateWitness: touchedDbWitnesses
    }
  };
}

function applyTradeLayerUpdateAdminTransition(inputState, tx = {}) {
  const oldState = normalizeState(inputState);
  const sender = normalizeString(tx.sender || tx.senderAddress, 'sender');
  const payloadText = tx.payloadText || buildTradeLayerTx8UpdateAdminPayload(tx);
  const decoded = decodeTradeLayerTx8UpdateAdminPayload(payloadText);
  const inclusionReceipt = buildInclusionReceiptForTx(tx, payloadText);
  verifyStateKernelReceipt(inclusionReceipt, payloadText, 'tx8');
  if (!isActivated(oldState, activationNameForTxType(TX8_UPDATE_ADMIN_TYPE))) {
    throw new Error('tx8_update_admin is not activated');
  }
  const targetFlags = [decoded.whitelist, decoded.oracle, decoded.token].filter(Boolean).length;
  if (targetFlags !== 1) throw new Error('tx8 update admin must target exactly one registry');

  const nextState = cloneCanonical(oldState);
  let namespace;
  let key = String(decoded.id);
  let record;
  if (decoded.whitelist) {
    namespace = 'whitelists';
    record = oldState.whitelists[key];
    if (!record || record.active === false) throw new Error(`whitelist ${decoded.id} is not active`);
    if (!authorizedForRecord(sender, record)) throw new Error('sender is not authorized for whitelist admin update');
    nextState.whitelists[key] = {
      ...nextState.whitelists[key],
      [decoded.updateBackup ? 'backupAddress' : 'adminAddress']: decoded.newAddress,
      updatedBy: sender,
      updatedTxid: inclusionReceipt.receiptCore.txid,
      updatedBlock: inclusionReceipt.receiptCore.blockHeight
    };
  } else if (decoded.oracle) {
    namespace = 'oracles';
    record = oldState.oracles[key];
    if (!record || record.active === false) throw new Error(`oracle ${decoded.id} is not active`);
    if (!authorizedForRecord(sender, record)) throw new Error('sender is not authorized for oracle admin update');
    nextState.oracles[key] = {
      ...nextState.oracles[key],
      [decoded.updateBackup ? 'backupAddress' : 'adminAddress']: decoded.newAddress,
      updatedBy: sender,
      updatedTxid: inclusionReceipt.receiptCore.txid,
      updatedBlock: inclusionReceipt.receiptCore.blockHeight
    };
  } else {
    namespace = 'properties';
    record = oldState.properties[key];
    if (!record || record.active === false) throw new Error(`property ${decoded.id} is not active`);
    if (!authorizedForRecord(sender, record)) throw new Error('sender is not authorized for token admin update');
    nextState.properties[key] = {
      ...nextState.properties[key],
      [decoded.updateBackup ? 'backupAddress' : 'issuer']: decoded.newAddress,
      updatedBy: sender,
      updatedTxid: inclusionReceipt.receiptCore.txid,
      updatedBlock: inclusionReceipt.receiptCore.blockHeight
    };
  }
  const replayEntry = appendStateKernelReplayEntry(oldState, nextState, tx, TX8_UPDATE_ADMIN_TYPE, inclusionReceipt);
  const oldRoot = buildTradeLayerCairoStateRoot(oldState);
  const newRoot = buildTradeLayerCairoStateRoot(nextState);
  const registryWitness =
    namespace === 'whitelists'
      ? buildTouchedWhitelistWitness(oldState, nextState, [key])
      : namespace === 'oracles'
        ? buildTouchedOracleWitness(oldState, nextState, [key])
        : buildTouchedPropertyWitness(oldState, nextState, [key]);
  const touchedDbWitnesses = [
    ...registryWitness,
    ...buildTouchedProtocolReplayWitness(oldState, nextState, replayEntry)
  ];
  const witnessRoot = hashCanonical(touchedDbWitnesses);
  const transitionCore = {
    version: 1,
    protocol: 'tlzk_tradelayer_tx8_update_admin_transition',
    cairoProgram: 'tradelayer_tx8_update_admin_v1',
    txType: TX8_UPDATE_ADMIN_TYPE,
    txid: inclusionReceipt.receiptCore.txid,
    payloadHash: inclusionReceipt.receiptCore.payloadHash,
    inclusionReceiptId: inclusionReceipt.receiptId,
    supportLevel: 'state_kernel',
    economicMutation: true,
    sender,
    targetNamespace: namespace,
    targetId: decoded.id,
    updateBackup: decoded.updateBackup,
    newAddress: decoded.newAddress,
    oldStateRoot: oldRoot.stateRoot,
    newStateRoot: newRoot.stateRoot,
    touchedKeys: touchedDbWitnesses.map(row => row.key),
    witnessRoot
  };

  return {
    kind: 'tlzk_transition',
    transitionId: hashCanonical(transitionCore),
    transitionCore,
    oldState,
    nextState,
    oldRoot,
    newRoot,
    inclusionReceipt,
    touchedDbWitnesses,
    txEnvelope: { ...tx, txType: TX8_UPDATE_ADMIN_TYPE, sender, payloadText, inclusionReceipt },
    cairoInput: {
      public: {
        oldStateRoot: oldRoot.stateRoot,
        newStateRoot: newRoot.stateRoot,
        txid: inclusionReceipt.receiptCore.txid,
        payloadHash: inclusionReceipt.receiptCore.payloadHash,
        witnessRoot
      },
      privateWitness: touchedDbWitnesses
    }
  };
}

function applyTradeLayerAttestationTransition(inputState, tx = {}) {
  const oldState = normalizeState(inputState);
  const sender = normalizeString(tx.sender || tx.senderAddress, 'sender');
  const payloadText = tx.payloadText || buildTradeLayerTx9AttestationPayload(tx);
  const decoded = decodeTradeLayerTx9AttestationPayload(payloadText);
  const inclusionReceipt = buildInclusionReceiptForTx(tx, payloadText);
  verifyStateKernelReceipt(inclusionReceipt, payloadText, 'tx9');
  if (!isActivated(oldState, activationNameForTxType(TX9_ATTESTATION_TYPE))) {
    throw new Error('tx9_attestation is not activated');
  }
  const whitelistKey = String(decoded.id);
  const whitelist = oldState.whitelists[whitelistKey];
  if (!whitelist || whitelist.active === false) throw new Error(`whitelist ${decoded.id} is not active`);
  if (!authorizedForRecord(sender, whitelist)) throw new Error('sender is not authorized for whitelist attestation');

  const attestationKey = `${decoded.id}:${decoded.targetAddress}`;
  const nextState = cloneCanonical(oldState);
  if (decoded.revoke) {
    const existing = oldState.attestations[attestationKey];
    if (!existing || existing.active === false) throw new Error('active attestation not found for revoke');
    nextState.attestations[attestationKey] = {
      ...nextState.attestations[attestationKey],
      active: false,
      revokedBy: sender,
      revokedTxid: inclusionReceipt.receiptCore.txid,
      updatedBlock: inclusionReceipt.receiptCore.blockHeight
    };
  } else {
    const wasActive = oldState.attestations[attestationKey]?.active === true;
    nextState.attestations[attestationKey] = {
      _id: attestationKey,
      whitelistId: decoded.id,
      targetAddress: decoded.targetAddress,
      issuerAddress: sender,
      metaData: decoded.metaData,
      active: true,
      issuedTxid: inclusionReceipt.receiptCore.txid,
      createdBlock: oldState.attestations[attestationKey]?.createdBlock || inclusionReceipt.receiptCore.blockHeight,
      updatedBlock: inclusionReceipt.receiptCore.blockHeight
    };
    if (!wasActive) {
      nextState.whitelists[whitelistKey].attestationCount =
        normalizeNonNegativeInteger(nextState.whitelists[whitelistKey].attestationCount || 0, 'attestationCount') + 1;
    }
  }
  nextState.whitelists[whitelistKey] = {
    ...nextState.whitelists[whitelistKey],
    lastAttestationTxid: inclusionReceipt.receiptCore.txid,
    updatedBlock: inclusionReceipt.receiptCore.blockHeight
  };
  const replayEntry = appendStateKernelReplayEntry(oldState, nextState, tx, TX9_ATTESTATION_TYPE, inclusionReceipt);

  const oldRoot = buildTradeLayerCairoStateRoot(oldState);
  const newRoot = buildTradeLayerCairoStateRoot(nextState);
  const touchedDbWitnesses = [
    ...buildTouchedWhitelistWitness(oldState, nextState, [whitelistKey]),
    ...buildTouchedAttestationWitness(oldState, nextState, [attestationKey]),
    ...buildTouchedProtocolReplayWitness(oldState, nextState, replayEntry)
  ];
  const witnessRoot = hashCanonical(touchedDbWitnesses);
  const transitionCore = {
    version: 1,
    protocol: 'tlzk_tradelayer_tx9_attestation_transition',
    cairoProgram: 'tradelayer_tx9_attestation_v1',
    txType: TX9_ATTESTATION_TYPE,
    txid: inclusionReceipt.receiptCore.txid,
    payloadHash: inclusionReceipt.receiptCore.payloadHash,
    inclusionReceiptId: inclusionReceipt.receiptId,
    supportLevel: 'state_kernel',
    economicMutation: true,
    sender,
    whitelistId: decoded.id,
    targetAddress: decoded.targetAddress,
    revoke: decoded.revoke,
    attestationKey,
    oldStateRoot: oldRoot.stateRoot,
    newStateRoot: newRoot.stateRoot,
    touchedKeys: touchedDbWitnesses.map(row => row.key),
    witnessRoot
  };

  return {
    kind: 'tlzk_transition',
    transitionId: hashCanonical(transitionCore),
    transitionCore,
    oldState,
    nextState,
    oldRoot,
    newRoot,
    inclusionReceipt,
    touchedDbWitnesses,
    txEnvelope: { ...tx, txType: TX9_ATTESTATION_TYPE, sender, payloadText, inclusionReceipt },
    cairoInput: {
      public: {
        oldStateRoot: oldRoot.stateRoot,
        newStateRoot: newRoot.stateRoot,
        txid: inclusionReceipt.receiptCore.txid,
        payloadHash: inclusionReceipt.receiptCore.payloadHash,
        witnessRoot
      },
      privateWitness: touchedDbWitnesses
    }
  };
}

function applyTradeLayerAmmPoolTransition(inputState, tx = {}) {
  const oldState = normalizeState(inputState);
  const sender = normalizeString(tx.sender || tx.senderAddress, 'sender');
  const payloadText = tx.payloadText || buildTradeLayerTx10AmmPoolPayload(tx);
  const decoded = decodeTradeLayerTx10AmmPoolPayload(payloadText);
  const inclusionReceipt = buildInclusionReceiptForTx(tx, payloadText);
  verifyStateKernelReceipt(inclusionReceipt, payloadText, 'tx10');
  if (!isActivated(oldState, activationNameForTxType(TX10_AMM_POOL_TYPE))) {
    throw new Error('tx10_amm_pool is not activated');
  }
  if (decoded.isContract) throw new Error('tx10 bounded AMM kernel currently supports token-token pools only');
  if (decoded.id2 <= 0) throw new Error('tx10 token-token AMM requires id2');
  const propertyA = oldState.properties[String(decoded.id)];
  const propertyB = oldState.properties[String(decoded.id2)];
  if (!propertyA || propertyA.active === false) throw new Error(`property ${decoded.id} is not active`);
  if (!propertyB || propertyB.active === false) throw new Error(`property ${decoded.id2} is not active`);

  const amountA = normalizeAmountUnits(decoded.amountUnits, 'amountUnits');
  const amountB = normalizeAmountUnits(decoded.amount2Units, 'amount2Units');
  if (amountA <= 0n) throw new Error('tx10 AMM amount must be positive');
  const poolKey = `token::${decoded.id}-${decoded.id2}`;
  const nextState = cloneCanonical(oldState);
  if (!nextState.ammPools[poolKey]) {
    nextState.ammPools[poolKey] = {
      _id: poolKey,
      poolKey,
      isContract: false,
      id: decoded.id,
      id2: decoded.id2,
      reserves: {},
      lpBalances: {},
      totalLpUnits: '0',
      active: true,
      createdBlock: inclusionReceipt.receiptCore.blockHeight
    };
  }
  nextState.ammPools[poolKey].updatedBlock = inclusionReceipt.receiptCore.blockHeight;

  let lpUnits;
  let amountOutA = 0n;
  let amountOutB = 0n;
  if (decoded.isRedeem) {
    const totalLp = normalizeAmountUnits(oldState.ammPools[poolKey]?.totalLpUnits || 0n, 'totalLpUnits');
    if (totalLp <= 0n) throw new Error('tx10 AMM pool has no LP supply');
    const lpBalance = getAmmLpBalance(oldState, poolKey, sender);
    if (lpBalance < amountA) throw new Error('insufficient AMM LP balance');
    lpUnits = amountA;
    amountOutA = (getAmmReserve(oldState, poolKey, decoded.id) * lpUnits) / totalLp;
    amountOutB = (getAmmReserve(oldState, poolKey, decoded.id2) * lpUnits) / totalLp;
    setAmmReserve(nextState, poolKey, decoded.id, getAmmReserve(oldState, poolKey, decoded.id) - amountOutA);
    setAmmReserve(nextState, poolKey, decoded.id2, getAmmReserve(oldState, poolKey, decoded.id2) - amountOutB);
    setAmmLpBalance(nextState, poolKey, sender, lpBalance - lpUnits);
    nextState.ammPools[poolKey].totalLpUnits = (totalLp - lpUnits).toString();
    setBalance(nextState, sender, decoded.id, getBalance(nextState, sender, decoded.id) + amountOutA);
    setBalance(nextState, sender, decoded.id2, getBalance(nextState, sender, decoded.id2) + amountOutB);
  } else {
    if (amountB <= 0n) throw new Error('tx10 AMM second amount must be positive');
    const balanceA = getBalance(oldState, sender, decoded.id);
    const balanceB = getBalance(oldState, sender, decoded.id2);
    if (balanceA < amountA) throw new Error('insufficient AMM token A balance');
    if (balanceB < amountB) throw new Error('insufficient AMM token B balance');
    lpUnits = amountA + amountB;
    setBalance(nextState, sender, decoded.id, balanceA - amountA);
    setBalance(nextState, sender, decoded.id2, balanceB - amountB);
    setAmmReserve(nextState, poolKey, decoded.id, getAmmReserve(oldState, poolKey, decoded.id) + amountA);
    setAmmReserve(nextState, poolKey, decoded.id2, getAmmReserve(oldState, poolKey, decoded.id2) + amountB);
    setAmmLpBalance(nextState, poolKey, sender, getAmmLpBalance(oldState, poolKey, sender) + lpUnits);
    nextState.ammPools[poolKey].totalLpUnits = (
      normalizeAmountUnits(oldState.ammPools[poolKey]?.totalLpUnits || 0n, 'totalLpUnits') + lpUnits
    ).toString();
  }
  const replayEntry = appendStateKernelReplayEntry(oldState, nextState, tx, TX10_AMM_POOL_TYPE, inclusionReceipt);

  const oldRoot = buildTradeLayerCairoStateRoot(oldState);
  const newRoot = buildTradeLayerCairoStateRoot(nextState);
  const balanceKeys = [`${sender}:${decoded.id}`, `${sender}:${decoded.id2}`].sort();
  const touchedDbWitnesses = [
    ...buildTouchedBalanceWitness(oldState, nextState, balanceKeys),
    ...buildTouchedAmmPoolWitness(oldState, nextState, [poolKey]),
    ...buildTouchedProtocolReplayWitness(oldState, nextState, replayEntry)
  ];
  const witnessRoot = hashCanonical(touchedDbWitnesses);
  const transitionCore = {
    version: 1,
    protocol: 'tlzk_tradelayer_tx10_amm_pool_transition',
    cairoProgram: 'tradelayer_tx10_amm_pool_v1',
    txType: TX10_AMM_POOL_TYPE,
    txid: inclusionReceipt.receiptCore.txid,
    payloadHash: inclusionReceipt.receiptCore.payloadHash,
    inclusionReceiptId: inclusionReceipt.receiptId,
    supportLevel: 'state_kernel',
    economicMutation: true,
    sender,
    poolKey,
    operation: decoded.isRedeem ? 'redeem' : 'provide',
    propertyIdA: decoded.id,
    propertyIdB: decoded.id2,
    amountAUnits: amountA.toString(),
    amountBUnits: amountB.toString(),
    amountOutAUnits: amountOutA.toString(),
    amountOutBUnits: amountOutB.toString(),
    lpUnits: lpUnits.toString(),
    oldStateRoot: oldRoot.stateRoot,
    newStateRoot: newRoot.stateRoot,
    touchedKeys: touchedDbWitnesses.map(row => row.key),
    witnessRoot
  };

  return {
    kind: 'tlzk_transition',
    transitionId: hashCanonical(transitionCore),
    transitionCore,
    oldState,
    nextState,
    oldRoot,
    newRoot,
    inclusionReceipt,
    touchedDbWitnesses,
    txEnvelope: { ...tx, txType: TX10_AMM_POOL_TYPE, sender, payloadText, inclusionReceipt },
    cairoInput: {
      public: {
        oldStateRoot: oldRoot.stateRoot,
        newStateRoot: newRoot.stateRoot,
        txid: inclusionReceipt.receiptCore.txid,
        payloadHash: inclusionReceipt.receiptCore.payloadHash,
        witnessRoot
      },
      privateWitness: touchedDbWitnesses
    }
  };
}

function applyTradeLayerGrantManagedTransition(inputState, tx = {}) {
  const oldState = normalizeState(inputState);
  const sender = normalizeString(tx.sender || tx.senderAddress, 'sender');
  const payloadText = tx.payloadText || buildTradeLayerTx11GrantManagedPayload(tx);
  const decoded = decodeTradeLayerTx11GrantManagedPayload(payloadText);
  const inclusionReceipt = buildInclusionReceiptForTx(tx, payloadText);
  verifyStateKernelReceipt(inclusionReceipt, payloadText, 'tx11');
  if (!isActivated(oldState, activationNameForTxType(TX11_GRANT_MANAGED_TYPE))) {
    throw new Error('tx11_grant_managed_token is not activated');
  }
  const property = oldState.properties[String(decoded.propertyId)];
  if (!property || property.active === false) throw new Error(`property ${decoded.propertyId} is not active`);
  if (!property.managed && property.type !== 'Managed') throw new Error('tx11 property is not managed');
  if (!authorizedForRecord(sender, property)) throw new Error('sender is not authorized to grant managed token');
  const amount = normalizeAmountUnits(decoded.amountGrantedUnits, 'amountGrantedUnits');
  if (amount <= 0n) throw new Error('tx11 grant amount must be positive');

  const nextState = cloneCanonical(oldState);
  setBalance(
    nextState,
    decoded.addressToGrantTo,
    decoded.propertyId,
    getBalance(nextState, decoded.addressToGrantTo, decoded.propertyId) + amount
  );
  nextState.properties[String(decoded.propertyId)] = {
    ...nextState.properties[String(decoded.propertyId)],
    totalSupplyUnits: (
      normalizeAmountUnits(property.totalSupplyUnits || 0n, 'totalSupplyUnits') + amount
    ).toString(),
    lastGrantTxid: inclusionReceipt.receiptCore.txid,
    lastGrantAddress: decoded.addressToGrantTo,
    lastGrantAmountUnits: amount.toString(),
    updatedBlock: inclusionReceipt.receiptCore.blockHeight
  };
  const replayEntry = appendStateKernelReplayEntry(oldState, nextState, tx, TX11_GRANT_MANAGED_TYPE, inclusionReceipt);
  const oldRoot = buildTradeLayerCairoStateRoot(oldState);
  const newRoot = buildTradeLayerCairoStateRoot(nextState);
  const touchedDbWitnesses = [
    ...buildTouchedPropertyWitness(oldState, nextState, [decoded.propertyId]),
    ...buildTouchedBalanceWitness(oldState, nextState, [`${decoded.addressToGrantTo}:${decoded.propertyId}`]),
    ...buildTouchedProtocolReplayWitness(oldState, nextState, replayEntry)
  ];
  const witnessRoot = hashCanonical(touchedDbWitnesses);
  const transitionCore = {
    version: 1,
    protocol: 'tlzk_tradelayer_tx11_grant_managed_transition',
    cairoProgram: 'tradelayer_tx11_grant_managed_v1',
    txType: TX11_GRANT_MANAGED_TYPE,
    txid: inclusionReceipt.receiptCore.txid,
    payloadHash: inclusionReceipt.receiptCore.payloadHash,
    inclusionReceiptId: inclusionReceipt.receiptId,
    supportLevel: 'state_kernel',
    economicMutation: true,
    sender,
    propertyId: decoded.propertyId,
    addressToGrantTo: decoded.addressToGrantTo,
    amountUnits: amount.toString(),
    dlcTemplateId: decoded.dlcTemplateId,
    dlcContractId: decoded.dlcContractId,
    settlementState: decoded.settlementState,
    dlcHash: decoded.dlcHash,
    oldStateRoot: oldRoot.stateRoot,
    newStateRoot: newRoot.stateRoot,
    touchedKeys: touchedDbWitnesses.map(row => row.key),
    witnessRoot
  };

  return {
    kind: 'tlzk_transition',
    transitionId: hashCanonical(transitionCore),
    transitionCore,
    oldState,
    nextState,
    oldRoot,
    newRoot,
    inclusionReceipt,
    touchedDbWitnesses,
    txEnvelope: { ...tx, txType: TX11_GRANT_MANAGED_TYPE, sender, payloadText, inclusionReceipt },
    cairoInput: {
      public: {
        oldStateRoot: oldRoot.stateRoot,
        newStateRoot: newRoot.stateRoot,
        txid: inclusionReceipt.receiptCore.txid,
        payloadHash: inclusionReceipt.receiptCore.payloadHash,
        witnessRoot
      },
      privateWitness: touchedDbWitnesses
    }
  };
}

function applyTradeLayerRedeemManagedTransition(inputState, tx = {}) {
  const oldState = normalizeState(inputState);
  const sender = normalizeString(tx.sender || tx.senderAddress, 'sender');
  const payloadText = tx.payloadText || buildTradeLayerTx12RedeemManagedPayload(tx);
  const decoded = decodeTradeLayerTx12RedeemManagedPayload(payloadText);
  const inclusionReceipt = buildInclusionReceiptForTx(tx, payloadText);
  verifyStateKernelReceipt(inclusionReceipt, payloadText, 'tx12');
  if (!isActivated(oldState, activationNameForTxType(TX12_REDEEM_MANAGED_TYPE))) {
    throw new Error('tx12_redeem_managed_token is not activated');
  }
  const property = oldState.properties[String(decoded.propertyId)];
  if (!property || property.active === false) throw new Error(`property ${decoded.propertyId} is not active`);
  if (!property.managed && property.type !== 'Managed') throw new Error('tx12 property is not managed');
  const amount = normalizeAmountUnits(decoded.amountDestroyedUnits, 'amountDestroyedUnits');
  if (amount <= 0n) throw new Error('tx12 redeem amount must be positive');
  const senderBalance = getBalance(oldState, sender, decoded.propertyId);
  if (senderBalance < amount) throw new Error('insufficient balance to redeem managed token');
  const totalSupply = normalizeAmountUnits(property.totalSupplyUnits || 0n, 'totalSupplyUnits');
  if (totalSupply < amount) throw new Error('managed token supply underflow');

  const nextState = cloneCanonical(oldState);
  setBalance(nextState, sender, decoded.propertyId, senderBalance - amount);
  nextState.properties[String(decoded.propertyId)] = {
    ...nextState.properties[String(decoded.propertyId)],
    totalSupplyUnits: (totalSupply - amount).toString(),
    lastRedeemTxid: inclusionReceipt.receiptCore.txid,
    lastRedeemAddress: sender,
    lastRedeemAmountUnits: amount.toString(),
    updatedBlock: inclusionReceipt.receiptCore.blockHeight
  };
  const replayEntry = appendStateKernelReplayEntry(oldState, nextState, tx, TX12_REDEEM_MANAGED_TYPE, inclusionReceipt);
  const oldRoot = buildTradeLayerCairoStateRoot(oldState);
  const newRoot = buildTradeLayerCairoStateRoot(nextState);
  const touchedDbWitnesses = [
    ...buildTouchedPropertyWitness(oldState, nextState, [decoded.propertyId]),
    ...buildTouchedBalanceWitness(oldState, nextState, [`${sender}:${decoded.propertyId}`]),
    ...buildTouchedProtocolReplayWitness(oldState, nextState, replayEntry)
  ];
  const witnessRoot = hashCanonical(touchedDbWitnesses);
  const transitionCore = {
    version: 1,
    protocol: 'tlzk_tradelayer_tx12_redeem_managed_transition',
    cairoProgram: 'tradelayer_tx12_redeem_managed_v1',
    txType: TX12_REDEEM_MANAGED_TYPE,
    txid: inclusionReceipt.receiptCore.txid,
    payloadHash: inclusionReceipt.receiptCore.payloadHash,
    inclusionReceiptId: inclusionReceipt.receiptId,
    supportLevel: 'state_kernel',
    economicMutation: true,
    sender,
    propertyId: decoded.propertyId,
    amountUnits: amount.toString(),
    dlcTemplateId: decoded.dlcTemplateId,
    dlcContractId: decoded.dlcContractId,
    settlementState: decoded.settlementState,
    oldStateRoot: oldRoot.stateRoot,
    newStateRoot: newRoot.stateRoot,
    touchedKeys: touchedDbWitnesses.map(row => row.key),
    witnessRoot
  };

  return {
    kind: 'tlzk_transition',
    transitionId: hashCanonical(transitionCore),
    transitionCore,
    oldState,
    nextState,
    oldRoot,
    newRoot,
    inclusionReceipt,
    touchedDbWitnesses,
    txEnvelope: { ...tx, txType: TX12_REDEEM_MANAGED_TYPE, sender, payloadText, inclusionReceipt },
    cairoInput: {
      public: {
        oldStateRoot: oldRoot.stateRoot,
        newStateRoot: newRoot.stateRoot,
        txid: inclusionReceipt.receiptCore.txid,
        payloadHash: inclusionReceipt.receiptCore.payloadHash,
        witnessRoot
      },
      privateWitness: touchedDbWitnesses
    }
  };
}

function applyTradeLayerCreateOracleTransition(inputState, tx = {}) {
  const oldState = normalizeState(inputState);
  const sender = normalizeString(tx.sender || tx.senderAddress || tx.publisherAddress, 'sender');
  const payloadText = tx.payloadText || buildTradeLayerTx13CreateOraclePayload(tx);
  const decoded = decodeTradeLayerTx13CreateOraclePayload(payloadText);
  const inclusionReceipt = buildInclusionReceiptForTx(tx, payloadText);
  verifyStateKernelReceipt(inclusionReceipt, payloadText, 'tx13');
  if (!isActivated(oldState, activationNameForTxType(TX13_CREATE_ORACLE_TYPE))) {
    throw new Error('tx13_create_oracle is not activated');
  }
  if (!decoded.ticker) throw new Error('tx13 oracle ticker is required');
  const oracleId = normalizePositiveInteger(tx.oracleId || nextRegistryId(oldState.oracles), 'oracleId');
  if (oldState.oracles[String(oracleId)]) throw new Error(`oracle ${oracleId} already exists`);
  for (const whitelistId of decoded.whitelists) {
    if (!oldState.whitelists[String(whitelistId)]) throw new Error(`oracle whitelist ${whitelistId} not found`);
  }
  const initialScaledPrice = tx.initialScaledPrice
    ? normalizeAmountUnits(tx.initialScaledPrice, 'initialScaledPrice').toString()
    : priceToScaledInt(tx.initialPrice || '2200').toString();
  const initialPrice = scaledIntToPriceString(initialScaledPrice);
  const nextState = cloneCanonical(oldState);
  nextState.oracles[String(oracleId)] = {
    oracleId,
    ticker: decoded.ticker,
    name: decoded.ticker,
    url: decoded.url,
    active: true,
    designatedPublisher: sender,
    adminAddress: sender,
    backupAddress: decoded.backupAddress,
    whitelists: decoded.whitelists,
    lag: decoded.lag,
    oracleRegistry: decoded.oracleRegistry,
    lastScaledPrice: initialScaledPrice,
    lastPrice: initialPrice,
    maxDeviationBps: normalizeNonNegativeInteger(tx.maxDeviationBps ?? 500, 'maxDeviationBps'),
    createdTxid: inclusionReceipt.receiptCore.txid,
    createdBlock: inclusionReceipt.receiptCore.blockHeight,
    updatedBlock: inclusionReceipt.receiptCore.blockHeight
  };
  const replayEntry = appendStateKernelReplayEntry(oldState, nextState, tx, TX13_CREATE_ORACLE_TYPE, inclusionReceipt);
  const oldRoot = buildTradeLayerCairoStateRoot(oldState);
  const newRoot = buildTradeLayerCairoStateRoot(nextState);
  const touchedDbWitnesses = [
    ...buildTouchedOracleWitness(oldState, nextState, [oracleId]),
    ...buildTouchedProtocolReplayWitness(oldState, nextState, replayEntry)
  ];
  const witnessRoot = hashCanonical(touchedDbWitnesses);
  const transitionCore = {
    version: 1,
    protocol: 'tlzk_tradelayer_tx13_create_oracle_transition',
    cairoProgram: 'tradelayer_tx13_create_oracle_v1',
    txType: TX13_CREATE_ORACLE_TYPE,
    txid: inclusionReceipt.receiptCore.txid,
    payloadHash: inclusionReceipt.receiptCore.payloadHash,
    inclusionReceiptId: inclusionReceipt.receiptId,
    supportLevel: 'state_kernel',
    economicMutation: true,
    sender,
    oracleId,
    ticker: decoded.ticker,
    initialScaledPrice,
    oldStateRoot: oldRoot.stateRoot,
    newStateRoot: newRoot.stateRoot,
    touchedKeys: touchedDbWitnesses.map(row => row.key),
    witnessRoot
  };

  return {
    kind: 'tlzk_transition',
    transitionId: hashCanonical(transitionCore),
    transitionCore,
    oldState,
    nextState,
    oldRoot,
    newRoot,
    inclusionReceipt,
    touchedDbWitnesses,
    txEnvelope: { ...tx, txType: TX13_CREATE_ORACLE_TYPE, sender, oracleId, payloadText, inclusionReceipt },
    cairoInput: {
      public: {
        oldStateRoot: oldRoot.stateRoot,
        newStateRoot: newRoot.stateRoot,
        txid: inclusionReceipt.receiptCore.txid,
        payloadHash: inclusionReceipt.receiptCore.payloadHash,
        witnessRoot
      },
      privateWitness: touchedDbWitnesses
    }
  };
}

function resolveReferenceAddress(tx, directAddress, ref, fieldName) {
  if (directAddress) return directAddress;
  if (ref === null || ref === undefined || ref === false) return normalizeString(directAddress, fieldName);
  const outputs = normalizeTxOutputs(tx);
  const output = findOutputByVout(outputs, Number(ref));
  if (!output || !output.address) throw new Error(`missing ${fieldName} reference output vout ${ref}`);
  return output.address;
}

function validateContractTradePrice(oldState, contractId, scaledPrice, txTypeLabel) {
  const contract = oldState.contracts[String(contractId)];
  if (!contract || contract.active === false) throw new Error(`contract ${contractId} is not active`);
  const deviationBps = priceDeviationBps(contract.lastScaledPrice || scaledPrice, scaledPrice);
  const maxDeviationBps = Number(contract.maxDeviationBps ?? 500);
  if (deviationBps > maxDeviationBps) {
    throw new Error(`${txTypeLabel} trade price deviation ${deviationBps} bps exceeds ${maxDeviationBps} bps`);
  }
  return { contract, deviationBps, maxDeviationBps };
}

function applyTradeLayerCloseOracleTransition(inputState, tx = {}) {
  const oldState = normalizeState(inputState);
  const sender = normalizeString(tx.sender || tx.senderAddress || tx.publisherAddress, 'sender');
  const payloadText = tx.payloadText || buildTradeLayerTx15CloseOraclePayload(tx);
  const decoded = decodeTradeLayerTx15CloseOraclePayload(payloadText);
  const inclusionReceipt = buildInclusionReceiptForTx(tx, payloadText);
  verifyStateKernelReceipt(inclusionReceipt, payloadText, 'tx15');
  if (!isActivated(oldState, activationNameForTxType(TX15_CLOSE_ORACLE_TYPE))) {
    throw new Error('tx15_close_oracle is not activated');
  }
  const oracle = oldState.oracles[String(decoded.oracleId)];
  if (!oracle || oracle.active === false) throw new Error(`oracle ${decoded.oracleId} is not active`);
  if (!authorizedForRecord(sender, oracle)) throw new Error('sender is not authorized to close oracle');

  const nextState = cloneCanonical(oldState);
  nextState.oracles[String(decoded.oracleId)] = {
    ...nextState.oracles[String(decoded.oracleId)],
    active: false,
    closedBy: sender,
    closedTxid: inclusionReceipt.receiptCore.txid,
    closedBlock: inclusionReceipt.receiptCore.blockHeight
  };
  const replayEntry = appendStateKernelReplayEntry(oldState, nextState, tx, TX15_CLOSE_ORACLE_TYPE, inclusionReceipt);
  return finalizeStateKernelTransition({
    oldState,
    nextState,
    tx,
    txType: TX15_CLOSE_ORACLE_TYPE,
    payloadText,
    inclusionReceipt,
    replayEntry,
    witnessRows: buildTouchedOracleWitness(oldState, nextState, [decoded.oracleId]),
    protocol: 'tlzk_tradelayer_tx15_close_oracle_transition',
    cairoProgram: 'tradelayer_tx15_close_oracle_v1',
    coreFields: { sender, oracleId: decoded.oracleId },
    txEnvelope: { sender }
  });
}

function applyTradeLayerCreateContractTransition(inputState, tx = {}) {
  const oldState = normalizeState(inputState);
  const sender = normalizeString(tx.sender || tx.senderAddress, 'sender');
  const payloadText = tx.payloadText || buildTradeLayerTx16CreateContractPayload(tx);
  const decoded = decodeTradeLayerTx16CreateContractPayload(payloadText);
  const inclusionReceipt = buildInclusionReceiptForTx(tx, payloadText);
  verifyStateKernelReceipt(inclusionReceipt, payloadText, 'tx16');
  if (!isActivated(oldState, activationNameForTxType(TX16_CREATE_CONTRACT_TYPE))) {
    throw new Error('tx16_create_contract_series is not activated');
  }
  const collateral = oldState.properties[String(decoded.collateralPropertyId)];
  if (!collateral || collateral.active === false) throw new Error(`collateral property ${decoded.collateralPropertyId} is not active`);
  if ([2, 3].includes(decoded.collateralPropertyId) || [2, 3].includes(decoded.notionalPropertyId)) {
    throw new Error('vesting tokens cannot be used in tx16 contract series');
  }
  let oracle = null;
  if (!decoded.native) {
    oracle = oldState.oracles[String(decoded.underlyingOracleId)];
    if (!oracle || oracle.active === false) throw new Error(`underlying oracle ${decoded.underlyingOracleId} is not active`);
  }
  if (decoded.native) {
    for (const pair of decoded.onChainData) {
      for (const propertyId of pair) {
        if (propertyId > 0 && !oldState.properties[String(propertyId)]) {
          throw new Error(`native contract on-chain property ${propertyId} is not active`);
        }
      }
    }
  }
  const contractId = normalizePositiveInteger(tx.contractId || nextRegistryId(oldState.contracts), 'contractId');
  if (oldState.contracts[String(contractId)]) throw new Error(`contract ${contractId} already exists`);
  const lastScaledPrice = tx.initialScaledPrice
    ? normalizeAmountUnits(tx.initialScaledPrice, 'initialScaledPrice').toString()
    : String(oracle?.lastScaledPrice || priceToScaledInt(tx.initialPrice || '1').toString());
  const initialMarginPerContractUnits = tx.initialMarginPerContractUnits
    ? normalizeAmountUnits(tx.initialMarginPerContractUnits, 'initialMarginPerContractUnits')
    : contractMarginPerContractUnits({ ...decoded, lastScaledPrice }, lastScaledPrice);

  const nextState = cloneCanonical(oldState);
  nextState.contracts[String(contractId)] = {
    _id: String(contractId),
    contractId,
    ticker: tx.ticker || `${decoded.native ? 'NATIVE' : oracle?.ticker || 'ORACLE'}-${contractId}`,
    active: true,
    native: decoded.native,
    underlyingOracleId: decoded.underlyingOracleId,
    onChainData: decoded.onChainData,
    notionalPropertyId: decoded.notionalPropertyId,
    notionalValueUnits: decoded.notionalValueUnits,
    collateralPropertyId: decoded.collateralPropertyId,
    leverage: decoded.leverage,
    expiryPeriod: decoded.expiryPeriod,
    series: decoded.series,
    inverse: decoded.inverse,
    fee: decoded.fee,
    whitelist: decoded.whitelist,
    issuer: sender,
    lastScaledPrice,
    lastPrice: scaledIntToPriceString(lastScaledPrice),
    maxDeviationBps: normalizeNonNegativeInteger(tx.maxDeviationBps ?? 500, 'maxDeviationBps'),
    initialMarginPerContractUnits: initialMarginPerContractUnits.toString(),
    createdTxid: inclusionReceipt.receiptCore.txid,
    createdBlock: inclusionReceipt.receiptCore.blockHeight,
    updatedBlock: inclusionReceipt.receiptCore.blockHeight
  };
  const replayEntry = appendStateKernelReplayEntry(oldState, nextState, tx, TX16_CREATE_CONTRACT_TYPE, inclusionReceipt);
  return finalizeStateKernelTransition({
    oldState,
    nextState,
    tx,
    txType: TX16_CREATE_CONTRACT_TYPE,
    payloadText,
    inclusionReceipt,
    replayEntry,
    witnessRows: buildTouchedContractWitness(oldState, nextState, [contractId]),
    protocol: 'tlzk_tradelayer_tx16_create_contract_transition',
    cairoProgram: 'tradelayer_tx16_create_contract_v1',
    coreFields: {
      sender,
      contractId,
      collateralPropertyId: decoded.collateralPropertyId,
      underlyingOracleId: decoded.underlyingOracleId,
      initialMarginPerContractUnits: initialMarginPerContractUnits.toString(),
      lastScaledPrice
    },
    txEnvelope: { sender, contractId }
  });
}

function applyTradeLayerExerciseDerivativeTransition(inputState, tx = {}) {
  const oldState = normalizeState(inputState);
  const sender = normalizeString(tx.sender || tx.senderAddress, 'sender');
  const payloadText = tx.payloadText || buildTradeLayerTx17ExerciseDerivativePayload(tx);
  const decoded = decodeTradeLayerTx17ExerciseDerivativePayload(payloadText);
  const inclusionReceipt = buildInclusionReceiptForTx(tx, payloadText);
  verifyStateKernelReceipt(inclusionReceipt, payloadText, 'tx17');
  if (!isActivated(oldState, activationNameForTxType(TX17_EXERCISE_DERIVATIVE_TYPE))) {
    throw new Error('tx17_exercise_derivative is not activated');
  }
  const contract = oldState.contracts[String(decoded.derivativeContractId)];
  if (!contract || contract.active === false) throw new Error(`contract ${decoded.derivativeContractId} is not active`);
  const marginKey = tx.marginKey || marginKeyForAddress(decoded.derivativeContractId, sender);
  const position = getMarginPosition(oldState, marginKey);
  if (Math.abs(position.contracts) < decoded.amount) throw new Error('insufficient derivative position to exercise');
  const releaseNumerator = BigInt(decoded.amount);
  const releaseDenominator = BigInt(Math.max(1, Math.abs(position.contracts)));
  const releasedMargin = (position.marginUnits * releaseNumerator) / releaseDenominator;
  const nextContracts = position.contracts > 0 ? position.contracts - decoded.amount : position.contracts + decoded.amount;

  const nextState = cloneCanonical(oldState);
  setMarginPosition(nextState, marginKey, {
    contractId: decoded.derivativeContractId,
    ownerAddress: sender,
    scope: oldState.marginMaps[marginKey]?.scope || 'address',
    contracts: nextContracts,
    marginUnits: position.marginUnits - releasedMargin,
    entryScaledPrice: position.entryScaledPrice,
    lastTxid: inclusionReceipt.receiptCore.txid,
    updatedBlock: inclusionReceipt.receiptCore.blockHeight,
    history: [
      ...(oldState.marginMaps[marginKey]?.history || []),
      {
        txid: inclusionReceipt.receiptCore.txid,
        block: inclusionReceipt.receiptCore.blockHeight,
        exerciseAmount: decoded.amount,
        releasedMarginUnits: releasedMargin.toString()
      }
    ]
  });
  setBalance(
    nextState,
    sender,
    contract.collateralPropertyId,
    getBalance(nextState, sender, contract.collateralPropertyId) + releasedMargin
  );
  nextState.contracts[String(decoded.derivativeContractId)] = {
    ...nextState.contracts[String(decoded.derivativeContractId)],
    lastExerciseTxid: inclusionReceipt.receiptCore.txid,
    updatedBlock: inclusionReceipt.receiptCore.blockHeight
  };
  const replayEntry = appendStateKernelReplayEntry(oldState, nextState, tx, TX17_EXERCISE_DERIVATIVE_TYPE, inclusionReceipt);
  return finalizeStateKernelTransition({
    oldState,
    nextState,
    tx,
    txType: TX17_EXERCISE_DERIVATIVE_TYPE,
    payloadText,
    inclusionReceipt,
    replayEntry,
    witnessRows: [
      ...buildTouchedMarginMapWitness(oldState, nextState, [marginKey]),
      ...buildTouchedBalanceWitness(oldState, nextState, [`${sender}:${contract.collateralPropertyId}`]),
      ...buildTouchedContractWitness(oldState, nextState, [decoded.derivativeContractId])
    ],
    protocol: 'tlzk_tradelayer_tx17_exercise_derivative_transition',
    cairoProgram: 'tradelayer_tx17_exercise_derivative_v1',
    coreFields: {
      sender,
      contractId: decoded.derivativeContractId,
      amount: decoded.amount,
      releasedMarginUnits: releasedMargin.toString(),
      nextContracts
    },
    txEnvelope: { sender, marginKey }
  });
}

function applyTradeLayerTradeContractOnchainTransition(inputState, tx = {}) {
  const oldState = normalizeState(inputState);
  const sender = normalizeString(tx.sender || tx.senderAddress, 'sender');
  const counterparty = normalizeString(tx.counterparty || tx.counterpartyAddress || tx.matchedAddress, 'counterparty');
  if (sender === counterparty) throw new Error('tx18 counterparty must differ from sender');
  const payloadText = tx.payloadText || buildTradeLayerTx18TradeContractOnchainPayload(tx);
  const decoded = decodeTradeLayerTx18TradeContractOnchainPayload(payloadText);
  const inclusionReceipt = buildInclusionReceiptForTx(tx, payloadText);
  verifyStateKernelReceipt(inclusionReceipt, payloadText, 'tx18');
  if (!isActivated(oldState, activationNameForTxType(TX18_TRADE_CONTRACT_ONCHAIN_TYPE))) {
    throw new Error('tx18_trade_contract_onchain is not activated');
  }
  const { contract, deviationBps, maxDeviationBps } = validateContractTradePrice(
    oldState,
    decoded.contractId,
    decoded.scaledPrice,
    'tx18'
  );
  const marginPerContract = contractMarginPerContractUnits(contract, decoded.scaledPrice);
  const marginUnits = marginPerContract * BigInt(decoded.amount);
  if (getBalance(oldState, sender, contract.collateralPropertyId) < marginUnits) {
    throw new Error('insufficient sender collateral for tx18 contract margin');
  }
  if (getBalance(oldState, counterparty, contract.collateralPropertyId) < marginUnits) {
    throw new Error('insufficient counterparty collateral for tx18 contract margin');
  }
  const senderDelta = decoded.sell ? -decoded.amount : decoded.amount;
  const counterpartyDelta = -senderDelta;
  const senderMarginKey = marginKeyForAddress(decoded.contractId, sender);
  const counterpartyMarginKey = marginKeyForAddress(decoded.contractId, counterparty);
  const tradeKey = `contract-onchain::${inclusionReceipt.receiptCore.txid}`;

  const nextState = cloneCanonical(oldState);
  setBalance(nextState, sender, contract.collateralPropertyId, getBalance(oldState, sender, contract.collateralPropertyId) - marginUnits);
  setBalance(
    nextState,
    counterparty,
    contract.collateralPropertyId,
    getBalance(oldState, counterparty, contract.collateralPropertyId) - marginUnits
  );
  updateLinearPosition({
    state: nextState,
    key: senderMarginKey,
    contractId: decoded.contractId,
    ownerAddress: sender,
    scope: 'address',
    deltaContracts: senderDelta,
    marginDeltaUnits: marginUnits,
    scaledPrice: decoded.scaledPrice,
    txid: inclusionReceipt.receiptCore.txid,
    blockHeight: inclusionReceipt.receiptCore.blockHeight
  });
  updateLinearPosition({
    state: nextState,
    key: counterpartyMarginKey,
    contractId: decoded.contractId,
    ownerAddress: counterparty,
    scope: 'address',
    deltaContracts: counterpartyDelta,
    marginDeltaUnits: marginUnits,
    scaledPrice: decoded.scaledPrice,
    txid: inclusionReceipt.receiptCore.txid,
    blockHeight: inclusionReceipt.receiptCore.blockHeight
  });
  nextState.tradeHistory[tradeKey] = {
    _id: tradeKey,
    tradeKey,
    txType: TX18_TRADE_CONTRACT_ONCHAIN_TYPE,
    txid: inclusionReceipt.receiptCore.txid,
    status: 'matched',
    contractId: decoded.contractId,
    amount: decoded.amount,
    scaledPrice: decoded.scaledPrice,
    buyerAddress: decoded.sell ? counterparty : sender,
    sellerAddress: decoded.sell ? sender : counterparty,
    marginPerSideUnits: marginUnits.toString(),
    createdBlock: inclusionReceipt.receiptCore.blockHeight
  };
  nextState.contracts[String(decoded.contractId)] = {
    ...nextState.contracts[String(decoded.contractId)],
    lastScaledPrice: decoded.scaledPrice,
    lastPrice: decoded.price,
    lastTradeTxid: inclusionReceipt.receiptCore.txid,
    updatedBlock: inclusionReceipt.receiptCore.blockHeight
  };
  const replayEntry = appendStateKernelReplayEntry(oldState, nextState, tx, TX18_TRADE_CONTRACT_ONCHAIN_TYPE, inclusionReceipt);
  return finalizeStateKernelTransition({
    oldState,
    nextState,
    tx,
    txType: TX18_TRADE_CONTRACT_ONCHAIN_TYPE,
    payloadText,
    inclusionReceipt,
    replayEntry,
    witnessRows: [
      ...buildTouchedBalanceWitness(oldState, nextState, [
        `${sender}:${contract.collateralPropertyId}`,
        `${counterparty}:${contract.collateralPropertyId}`
      ].sort()),
      ...buildTouchedMarginMapWitness(oldState, nextState, [senderMarginKey, counterpartyMarginKey].sort()),
      ...buildTouchedTradeHistoryWitness(oldState, nextState, [tradeKey]),
      ...buildTouchedContractWitness(oldState, nextState, [decoded.contractId])
    ],
    protocol: 'tlzk_tradelayer_tx18_contract_onchain_transition',
    cairoProgram: 'tradelayer_tx18_contract_onchain_v1',
    coreFields: {
      sender,
      counterparty,
      contractId: decoded.contractId,
      amount: decoded.amount,
      scaledPrice: decoded.scaledPrice,
      deviationBps,
      maxDeviationBps,
      marginUnits: marginUnits.toString(),
      tradeKey
    },
    txEnvelope: { sender, counterparty }
  });
}

function applyTradeLayerTradeContractChannelTransition(inputState, tx = {}) {
  const oldState = normalizeState(inputState);
  const channelAddress = normalizeString(tx.channelAddress || tx.sender || tx.senderAddress, 'channelAddress');
  const payloadText = tx.payloadText || buildTradeLayerTx19TradeContractChannelPayload(tx);
  const decoded = decodeTradeLayerTx19TradeContractChannelPayload(payloadText);
  const inclusionReceipt = buildInclusionReceiptForTx(tx, payloadText);
  verifyStateKernelReceipt(inclusionReceipt, payloadText, 'tx19');
  if (!isActivated(oldState, activationNameForTxType(TX19_TRADE_CONTRACT_CHANNEL_TYPE))) {
    throw new Error('tx19_trade_contract_channel is not activated');
  }
  const channel = oldState.channels[channelAddress];
  if (!channel) throw new Error(`channel ${channelAddress} not found`);
  const { contract, deviationBps, maxDeviationBps } = validateContractTradePrice(
    oldState,
    decoded.contractId,
    decoded.scaledPrice,
    'tx19'
  );
  const marginUnits = contractMarginPerContractUnits(contract, decoded.scaledPrice) * BigInt(decoded.amount);
  const sellerColumn = decoded.columnAIsSeller ? 'A' : 'B';
  const buyerColumn = decoded.columnAIsSeller ? 'B' : 'A';
  if (getChannelBalance(oldState, channelAddress, sellerColumn, contract.collateralPropertyId) < marginUnits) {
    throw new Error('insufficient channel seller collateral for tx19 margin');
  }
  if (getChannelBalance(oldState, channelAddress, buyerColumn, contract.collateralPropertyId) < marginUnits) {
    throw new Error('insufficient channel buyer collateral for tx19 margin');
  }
  const sellerKey = marginKeyForChannel(decoded.contractId, channelAddress, sellerColumn);
  const buyerKey = marginKeyForChannel(decoded.contractId, channelAddress, buyerColumn);
  const tradeKey = `contract-channel::${inclusionReceipt.receiptCore.txid}`;

  const nextState = cloneCanonical(oldState);
  setChannelBalance(
    nextState,
    channelAddress,
    sellerColumn,
    contract.collateralPropertyId,
    getChannelBalance(oldState, channelAddress, sellerColumn, contract.collateralPropertyId) - marginUnits
  );
  setChannelBalance(
    nextState,
    channelAddress,
    buyerColumn,
    contract.collateralPropertyId,
    getChannelBalance(oldState, channelAddress, buyerColumn, contract.collateralPropertyId) - marginUnits
  );
  updateLinearPosition({
    state: nextState,
    key: sellerKey,
    contractId: decoded.contractId,
    ownerAddress: getChannelCommitAddress(channel, sellerColumn),
    scope: 'channel',
    deltaContracts: -decoded.amount,
    marginDeltaUnits: marginUnits,
    scaledPrice: decoded.scaledPrice,
    txid: inclusionReceipt.receiptCore.txid,
    blockHeight: inclusionReceipt.receiptCore.blockHeight
  });
  updateLinearPosition({
    state: nextState,
    key: buyerKey,
    contractId: decoded.contractId,
    ownerAddress: getChannelCommitAddress(channel, buyerColumn),
    scope: 'channel',
    deltaContracts: decoded.amount,
    marginDeltaUnits: marginUnits,
    scaledPrice: decoded.scaledPrice,
    txid: inclusionReceipt.receiptCore.txid,
    blockHeight: inclusionReceipt.receiptCore.blockHeight
  });
  nextState.tradeHistory[tradeKey] = {
    _id: tradeKey,
    tradeKey,
    txType: TX19_TRADE_CONTRACT_CHANNEL_TYPE,
    txid: inclusionReceipt.receiptCore.txid,
    status: 'matched_channel',
    channelAddress,
    contractId: decoded.contractId,
    amount: decoded.amount,
    scaledPrice: decoded.scaledPrice,
    sellerColumn,
    buyerColumn,
    marginPerSideUnits: marginUnits.toString(),
    createdBlock: inclusionReceipt.receiptCore.blockHeight
  };
  const replayEntry = appendStateKernelReplayEntry(oldState, nextState, tx, TX19_TRADE_CONTRACT_CHANNEL_TYPE, inclusionReceipt);
  return finalizeStateKernelTransition({
    oldState,
    nextState,
    tx,
    txType: TX19_TRADE_CONTRACT_CHANNEL_TYPE,
    payloadText,
    inclusionReceipt,
    replayEntry,
    witnessRows: [
      ...buildTouchedChannelWitness(oldState, nextState, [
        `${channelAddress}:${sellerColumn}:${contract.collateralPropertyId}`,
        `${channelAddress}:${buyerColumn}:${contract.collateralPropertyId}`
      ].sort()),
      ...buildTouchedMarginMapWitness(oldState, nextState, [sellerKey, buyerKey].sort()),
      ...buildTouchedTradeHistoryWitness(oldState, nextState, [tradeKey])
    ],
    protocol: 'tlzk_tradelayer_tx19_contract_channel_transition',
    cairoProgram: 'tradelayer_tx19_contract_channel_v1',
    coreFields: {
      channelAddress,
      contractId: decoded.contractId,
      amount: decoded.amount,
      scaledPrice: decoded.scaledPrice,
      deviationBps,
      maxDeviationBps,
      sellerColumn,
      buyerColumn,
      marginUnits: marginUnits.toString(),
      tradeKey
    },
    txEnvelope: { channelAddress }
  });
}

function applyTradeLayerTradeTokensChannelTransition(inputState, tx = {}) {
  const oldState = normalizeState(inputState);
  const channelAddress = normalizeString(tx.channelAddress || tx.sender || tx.senderAddress, 'channelAddress');
  const payloadText = tx.payloadText || buildTradeLayerTx20TradeTokensChannelPayload(tx);
  const decoded = decodeTradeLayerTx20TradeTokensChannelPayload(payloadText);
  const inclusionReceipt = buildInclusionReceiptForTx(tx, payloadText);
  verifyStateKernelReceipt(inclusionReceipt, payloadText, 'tx20');
  if (!isActivated(oldState, activationNameForTxType(TX20_TRADE_TOKENS_CHANNEL_TYPE))) {
    throw new Error('tx20_trade_tokens_channel is not activated');
  }
  if (!oldState.channels[channelAddress]) throw new Error(`channel ${channelAddress} not found`);
  if (!oldState.properties[String(decoded.propertyIdOffered)]) throw new Error(`property ${decoded.propertyIdOffered} is not active`);
  if (!oldState.properties[String(decoded.propertyIdDesired)]) throw new Error(`property ${decoded.propertyIdDesired} is not active`);
  const amountOffered = normalizeAmountUnits(decoded.amountOfferedUnits, 'amountOfferedUnits');
  const amountDesired = normalizeAmountUnits(decoded.amountDesiredUnits, 'amountDesiredUnits');
  const offerColumn = decoded.columnAIsOfferer ? 'A' : 'B';
  const desiredColumn = decoded.columnAIsOfferer ? 'B' : 'A';
  if (getChannelBalance(oldState, channelAddress, offerColumn, decoded.propertyIdOffered) < amountOffered) {
    throw new Error('insufficient channel offered-token balance for tx20');
  }
  if (getChannelBalance(oldState, channelAddress, desiredColumn, decoded.propertyIdDesired) < amountDesired) {
    throw new Error('insufficient channel desired-token balance for tx20');
  }
  const tradeKey = `token-channel::${inclusionReceipt.receiptCore.txid}`;
  const nextState = cloneCanonical(oldState);
  setChannelBalance(
    nextState,
    channelAddress,
    offerColumn,
    decoded.propertyIdOffered,
    getChannelBalance(oldState, channelAddress, offerColumn, decoded.propertyIdOffered) - amountOffered
  );
  setChannelBalance(
    nextState,
    channelAddress,
    desiredColumn,
    decoded.propertyIdOffered,
    getChannelBalance(oldState, channelAddress, desiredColumn, decoded.propertyIdOffered) + amountOffered
  );
  setChannelBalance(
    nextState,
    channelAddress,
    desiredColumn,
    decoded.propertyIdDesired,
    getChannelBalance(oldState, channelAddress, desiredColumn, decoded.propertyIdDesired) - amountDesired
  );
  setChannelBalance(
    nextState,
    channelAddress,
    offerColumn,
    decoded.propertyIdDesired,
    getChannelBalance(oldState, channelAddress, offerColumn, decoded.propertyIdDesired) + amountDesired
  );
  nextState.tradeHistory[tradeKey] = {
    _id: tradeKey,
    tradeKey,
    txType: TX20_TRADE_TOKENS_CHANNEL_TYPE,
    txid: inclusionReceipt.receiptCore.txid,
    status: 'matched_channel',
    channelAddress,
    propertyIdOffered: decoded.propertyIdOffered,
    propertyIdDesired: decoded.propertyIdDesired,
    amountOfferedUnits: amountOffered.toString(),
    amountDesiredUnits: amountDesired.toString(),
    offerColumn,
    desiredColumn,
    createdBlock: inclusionReceipt.receiptCore.blockHeight
  };
  const replayEntry = appendStateKernelReplayEntry(oldState, nextState, tx, TX20_TRADE_TOKENS_CHANNEL_TYPE, inclusionReceipt);
  return finalizeStateKernelTransition({
    oldState,
    nextState,
    tx,
    txType: TX20_TRADE_TOKENS_CHANNEL_TYPE,
    payloadText,
    inclusionReceipt,
    replayEntry,
    witnessRows: [
      ...buildTouchedChannelWitness(oldState, nextState, [
        `${channelAddress}:${offerColumn}:${decoded.propertyIdOffered}`,
        `${channelAddress}:${desiredColumn}:${decoded.propertyIdOffered}`,
        `${channelAddress}:${desiredColumn}:${decoded.propertyIdDesired}`,
        `${channelAddress}:${offerColumn}:${decoded.propertyIdDesired}`
      ].sort()),
      ...buildTouchedTradeHistoryWitness(oldState, nextState, [tradeKey])
    ],
    protocol: 'tlzk_tradelayer_tx20_tokens_channel_transition',
    cairoProgram: 'tradelayer_tx20_tokens_channel_v1',
    coreFields: {
      channelAddress,
      propertyIdOffered: decoded.propertyIdOffered,
      propertyIdDesired: decoded.propertyIdDesired,
      amountOfferedUnits: amountOffered.toString(),
      amountDesiredUnits: amountDesired.toString(),
      offerColumn,
      desiredColumn,
      tradeKey
    },
    txEnvelope: { channelAddress }
  });
}

function applyTradeLayerWithdrawalTransition(inputState, tx = {}) {
  const oldState = normalizeState(inputState);
  const sender = normalizeString(tx.sender || tx.senderAddress, 'sender');
  const payloadText = tx.payloadText || buildTradeLayerTx21WithdrawalPayload(tx);
  const decoded = decodeTradeLayerTx21WithdrawalPayload(payloadText);
  const inclusionReceipt = buildInclusionReceiptForTx(tx, payloadText);
  verifyStateKernelReceipt(inclusionReceipt, payloadText, 'tx21');
  if (!isActivated(oldState, activationNameForTxType(TX21_WITHDRAWAL_TYPE))) {
    throw new Error('tx21_withdrawal is not activated');
  }
  const channelAddress = resolveReferenceAddress(tx, decoded.channelAddress, decoded.ref, 'channelAddress');
  const channel = oldState.channels[channelAddress];
  if (!channel) throw new Error(`channel ${channelAddress} not found`);
  const column = decoded.column;
  if (getChannelCommitAddress(channel, column) !== sender) throw new Error('withdrawal sender does not own channel column');
  if (!decoded.withdrawAll && decoded.propertyId <= 0) throw new Error('tx21 propertyId is required unless withdrawAll is true');
  const amount = decoded.withdrawAll
    ? getChannelBalance(oldState, channelAddress, column, decoded.propertyId)
    : normalizeAmountUnits(decoded.amountUnits, 'amountUnits');
  if (amount <= 0n) throw new Error('tx21 withdrawal amount must be positive');
  if (getChannelBalance(oldState, channelAddress, column, decoded.propertyId) < amount) {
    throw new Error('insufficient channel balance for tx21 withdrawal');
  }
  const withdrawalKey = `withdrawal::${inclusionReceipt.receiptCore.txid}`;
  const nextState = cloneCanonical(oldState);
  nextState.withdrawalQueue[withdrawalKey] = {
    _id: withdrawalKey,
    withdrawalKey,
    channelAddress,
    senderAddress: sender,
    column,
    propertyId: decoded.propertyId,
    amountUnits: amount.toString(),
    withdrawAll: decoded.withdrawAll,
    status: 'pending',
    unlockBlock: inclusionReceipt.receiptCore.blockHeight + 7,
    createdTxid: inclusionReceipt.receiptCore.txid,
    createdBlock: inclusionReceipt.receiptCore.blockHeight
  };
  const replayEntry = appendStateKernelReplayEntry(oldState, nextState, tx, TX21_WITHDRAWAL_TYPE, inclusionReceipt);
  return finalizeStateKernelTransition({
    oldState,
    nextState,
    tx,
    txType: TX21_WITHDRAWAL_TYPE,
    payloadText,
    inclusionReceipt,
    replayEntry,
    witnessRows: [
      ...buildTouchedChannelWitness(oldState, nextState, [`${channelAddress}:${column}:${decoded.propertyId}`]),
      ...buildTouchedWithdrawalQueueWitness(oldState, nextState, [withdrawalKey])
    ],
    protocol: 'tlzk_tradelayer_tx21_withdrawal_transition',
    cairoProgram: 'tradelayer_tx21_withdrawal_v1',
    coreFields: {
      sender,
      channelAddress,
      column,
      propertyId: decoded.propertyId,
      amountUnits: amount.toString(),
      withdrawalKey,
      unlockBlock: inclusionReceipt.receiptCore.blockHeight + 7
    },
    txEnvelope: { sender, channelAddress }
  });
}

function destinationColumnForTransfer(destinationChannel, ownerAddress, fallbackColumn) {
  if (getChannelCommitAddress(destinationChannel, 'A') === ownerAddress) return 'A';
  if (getChannelCommitAddress(destinationChannel, 'B') === ownerAddress) return 'B';
  if (!getChannelCommitAddress(destinationChannel, 'A')) return 'A';
  if (!getChannelCommitAddress(destinationChannel, 'B')) return 'B';
  return fallbackColumn;
}

function applyTradeLayerTransferTransition(inputState, tx = {}) {
  const oldState = normalizeState(inputState);
  const fromChannelAddress = normalizeString(tx.sender || tx.senderAddress || tx.fromChannelAddress, 'fromChannelAddress');
  const payloadText = tx.payloadText || buildTradeLayerTx22TransferPayload(tx);
  const decoded = decodeTradeLayerTx22TransferPayload(payloadText);
  const inclusionReceipt = buildInclusionReceiptForTx(tx, payloadText);
  verifyStateKernelReceipt(inclusionReceipt, payloadText, 'tx22');
  if (!isActivated(oldState, activationNameForTxType(TX22_TRANSFER_TYPE))) {
    throw new Error('tx22_transfer is not activated');
  }
  const sourceChannel = oldState.channels[fromChannelAddress];
  if (!sourceChannel) throw new Error(`source channel ${fromChannelAddress} not found`);
  const toChannelAddress = resolveReferenceAddress(tx, decoded.toChannelAddress, decoded.ref, 'toChannelAddress');
  const sourceColumn = decoded.isColumnA ? 'A' : 'B';
  const amount = normalizeAmountUnits(decoded.amountUnits, 'amountUnits');
  if (amount <= 0n) throw new Error('tx22 transfer amount must be positive');
  if (getChannelBalance(oldState, fromChannelAddress, sourceColumn, decoded.propertyId) < amount) {
    throw new Error('insufficient source channel balance for tx22 transfer');
  }
  const ownerAddress =
    tx.payRefAddress ||
    (decoded.pay && decoded.payRef ? findOutputByVout(normalizeTxOutputs(tx), Number(decoded.payRef))?.address : '') ||
    getChannelCommitAddress(sourceChannel, sourceColumn);
  if (!ownerAddress) throw new Error('tx22 cannot resolve source column owner');
  const existingDestination = oldState.channels[toChannelAddress] || {
    commitAddressA: '',
    commitAddressB: '',
    A: {},
    B: {}
  };
  const destinationColumn = tx.destinationColumn || destinationColumnForTransfer(existingDestination, ownerAddress, sourceColumn);

  const nextState = cloneCanonical(oldState);
  if (!nextState.channels[toChannelAddress]) {
    nextState.channels[toChannelAddress] = {
      commitAddressA: '',
      commitAddressB: '',
      A: {},
      B: {}
    };
  }
  nextState.channels[toChannelAddress].A = nextState.channels[toChannelAddress].A || {};
  nextState.channels[toChannelAddress].B = nextState.channels[toChannelAddress].B || {};
  if (destinationColumn === 'A') nextState.channels[toChannelAddress].commitAddressA = ownerAddress;
  if (destinationColumn === 'B') nextState.channels[toChannelAddress].commitAddressB = ownerAddress;
  setChannelBalance(
    nextState,
    fromChannelAddress,
    sourceColumn,
    decoded.propertyId,
    getChannelBalance(oldState, fromChannelAddress, sourceColumn, decoded.propertyId) - amount
  );
  setChannelBalance(
    nextState,
    toChannelAddress,
    destinationColumn,
    decoded.propertyId,
    getChannelBalance(oldState, toChannelAddress, destinationColumn, decoded.propertyId) + amount
  );
  const tradeKey = `channel-transfer::${inclusionReceipt.receiptCore.txid}`;
  nextState.tradeHistory[tradeKey] = {
    _id: tradeKey,
    tradeKey,
    txType: TX22_TRANSFER_TYPE,
    txid: inclusionReceipt.receiptCore.txid,
    status: 'channel_transfer',
    fromChannelAddress,
    toChannelAddress,
    propertyIdOffered: decoded.propertyId,
    amountOfferedUnits: amount.toString(),
    sourceColumn,
    destinationColumn,
    createdBlock: inclusionReceipt.receiptCore.blockHeight
  };
  const replayEntry = appendStateKernelReplayEntry(oldState, nextState, tx, TX22_TRANSFER_TYPE, inclusionReceipt);
  return finalizeStateKernelTransition({
    oldState,
    nextState,
    tx,
    txType: TX22_TRANSFER_TYPE,
    payloadText,
    inclusionReceipt,
    replayEntry,
    witnessRows: [
      ...buildTouchedChannelWitness(oldState, nextState, [
        `${fromChannelAddress}:${sourceColumn}:${decoded.propertyId}`,
        `${toChannelAddress}:${destinationColumn}:${decoded.propertyId}`
      ].sort()),
      ...buildTouchedTradeHistoryWitness(oldState, nextState, [tradeKey])
    ],
    protocol: 'tlzk_tradelayer_tx22_transfer_transition',
    cairoProgram: 'tradelayer_tx22_transfer_v1',
    coreFields: {
      fromChannelAddress,
      toChannelAddress,
      sourceColumn,
      destinationColumn,
      ownerAddress,
      propertyId: decoded.propertyId,
      amountUnits: amount.toString(),
      tradeKey
    },
    txEnvelope: { sender: fromChannelAddress, fromChannelAddress, toChannelAddress, destinationColumn }
  });
}

function applyTradeLayerChannelPnlTransition(inputState, tx = {}) {
  const oldState = normalizeState(inputState);
  const channelAddress = normalizeString(tx.channelAddress || tx.sender || tx.senderAddress, 'channelAddress');
  const payloadText = tx.payloadText || buildTradeLayerTx23ChannelPnlPayload(tx);
  const decoded = decodeTradeLayerTx23ChannelPnlPayload(payloadText);
  const inclusionReceipt =
    tx.inclusionReceipt ||
    buildRaitoOpReturnInclusionReceipt({
      payloadText,
      txid: tx.txid,
      blockHash: tx.blockHash,
      blockHeight: tx.blockHeight,
      txIndex: tx.txIndex,
      vout: tx.vout,
      network: tx.network
    });
  const receiptCheck = verifyRaitoOpReturnInclusionReceipt(inclusionReceipt);
  if (!receiptCheck.ok) throw new Error(`invalid inclusion receipt: ${receiptCheck.reason}`);
  if (inclusionReceipt.receiptCore.payloadHash !== sha256Hex(payloadText)) {
    throw new Error('inclusion receipt does not bind the tx23 payload');
  }
  if (!isActivated(oldState, 'tx23_settle_channel_pnl')) {
    throw new Error('tx23_settle_channel_pnl is not activated');
  }
  if (![1, 2, 3].includes(decoded.settleType)) {
    throw new Error('tx23 PNL route kernel only supports close/net/king settlements');
  }

  const channel = oldState.channels[channelAddress];
  if (!channel) throw new Error(`channel ${channelAddress} not found`);
  const contractId = normalizePositiveInteger(tx.contractId || tx.contract?.contractId || 1, 'contractId');
  const contract = oldState.contracts[String(contractId)];
  if (!contract || contract.active === false) throw new Error(`contract ${contractId} is not active`);
  const propertyId = normalizePositiveInteger(
    decoded.propertyId || tx.propertyId || contract.collateralPropertyId,
    'propertyId'
  );
  if (propertyId !== contract.collateralPropertyId) {
    throw new Error('tx23 collateral property does not match contract');
  }
  const property = oldState.properties[String(propertyId)];
  if (!property || property.active === false) throw new Error(`property ${propertyId} is not active`);

  const deviationBps = priceDeviationBps(contract.lastScaledPrice, decoded.scaledMarkPrice);
  const configuredContractMaxBps = normalizeNonNegativeInteger(contract.maxDeviationBps ?? 500, 'contract.maxDeviationBps');
  const maxDeviationBps = tx.maxDeviationBps !== undefined
    ? normalizeNonNegativeInteger(tx.maxDeviationBps, 'tx.maxDeviationBps')
    : configuredContractMaxBps;
  if (maxDeviationBps > configuredContractMaxBps) {
    throw new Error(`tx23 maxDeviationBps ${maxDeviationBps} exceeds contract limit ${configuredContractMaxBps}`);
  }
  if (!Number.isFinite(deviationBps) || deviationBps > maxDeviationBps) {
    throw new Error(`tx23 mark price deviation ${deviationBps} bps exceeds ${maxDeviationBps} bps`);
  }

  const amountUnits = normalizeAmountUnits(decoded.netAmountUnits, 'netAmountUnits');
  const aPaysB =
    decoded.aPaysBDirection !== undefined
      ? decoded.aPaysBDirection
      : (decoded.columnAIsSeller && amountUnits > 0n) || (!decoded.columnAIsSeller && amountUnits < 0n);
  const fromColumn = aPaysB ? 'A' : 'B';
  const toColumn = aPaysB ? 'B' : 'A';
  const fromBalance = getChannelBalance(oldState, channelAddress, fromColumn, propertyId);
  if (fromBalance < amountUnits) {
    throw new Error(`insufficient channel column ${fromColumn} balance for PNL settlement`);
  }

  const nextState = cloneCanonical(oldState);
  setChannelBalance(nextState, channelAddress, fromColumn, propertyId, fromBalance - amountUnits);
  setChannelBalance(
    nextState,
    channelAddress,
    toColumn,
    propertyId,
    getChannelBalance(nextState, channelAddress, toColumn, propertyId) + amountUnits
  );
  const txid = inclusionReceipt.receiptCore.txid;
  const fromAddress =
    fromColumn === 'A'
      ? tx.commitAddressA || channel.commitAddressA || `${channelAddress}:A`
      : tx.commitAddressB || channel.commitAddressB || `${channelAddress}:B`;
  const toAddress =
    toColumn === 'A'
      ? tx.commitAddressA || channel.commitAddressA || `${channelAddress}:A`
      : tx.commitAddressB || channel.commitAddressB || `${channelAddress}:B`;
  const routeKey = `pnl-route::${txid}`;
  const routeCore = {
    protocol: 'tlzk_bitvm_pnl_route_v1',
    settlementTxid: txid,
    channelAddress,
    contractId,
    propertyId,
    amountUnits: amountUnits.toString(),
    fromColumn,
    toColumn,
    fromAddress,
    toAddress,
    markPrice: decoded.markPrice,
    scaledMarkPrice: decoded.scaledMarkPrice,
    txidNeutralized1: decoded.txidNeutralized1,
    txidNeutralized2: decoded.txidNeutralized2,
    channelRoot: decoded.channelRoot || '',
    stateOracleHash: tx.stateOracleHash || decoded.channelRoot || '',
    bitvmScriptHash: sha256Hex(
      canonicalStringify({
        channelAddress,
        contractId,
        propertyId,
        amountUnits: amountUnits.toString(),
        fromColumn,
        toColumn,
        toAddress
      })
    )
  };
  nextState.bitvmRoutes[routeKey] = {
    _id: routeKey,
    ...routeCore,
    status: 'pending_bitvm_sweep',
    createdBlock: inclusionReceipt.receiptCore.blockHeight
  };
  nextState.contracts[String(contractId)] = {
    ...nextState.contracts[String(contractId)],
    lastSettlementTxid: txid,
    lastSettlementBlock: inclusionReceipt.receiptCore.blockHeight,
    lastSettlementMarkScaledPrice: decoded.scaledMarkPrice
  };
  const replayEntry = buildProtocolReplayEntry(
    oldState,
    { ...tx, txType: TX23_CHANNEL_PNL_TYPE, label: tx.label, family: tx.family },
    inclusionReceipt,
    {
      supportLevel: 'state_kernel',
      economicMutation: true
    }
  );
  appendProtocolReplayEntry(nextState, replayEntry);
  nextState.height = Math.max(nextState.height, inclusionReceipt.receiptCore.blockHeight);
  nextState.txOrdinal = oldState.txOrdinal + 1;

  const oldRoot = buildTradeLayerCairoStateRoot(oldState);
  const newRoot = buildTradeLayerCairoStateRoot(nextState);
  const channelKeys = [
    `${channelAddress}:${fromColumn}:${propertyId}`,
    `${channelAddress}:${toColumn}:${propertyId}`
  ].sort();
  const touchedDbWitnesses = [
    ...buildTouchedChannelWitness(oldState, nextState, channelKeys),
    ...buildTouchedContractWitness(oldState, nextState, [contractId]),
    ...buildTouchedBitvmRouteWitness(oldState, nextState, [routeKey]),
    ...buildTouchedProtocolReplayWitness(oldState, nextState, replayEntry)
  ];
  const witnessRoot = hashCanonical(touchedDbWitnesses);
  const transitionCore = {
    version: 1,
    protocol: 'tlzk_tradelayer_tx23_channel_pnl_transition',
    cairoProgram: 'tradelayer_tx23_channel_pnl_route_v1',
    txType: TX23_CHANNEL_PNL_TYPE,
    txid,
    payloadHash: inclusionReceipt.receiptCore.payloadHash,
    inclusionReceiptId: inclusionReceipt.receiptId,
    supportLevel: 'state_kernel',
    economicMutation: true,
    settlementModel: 'bounded_channel_pnl_to_bitvm_route',
    channelAddress,
    contractId,
    propertyId,
    amountUnits: amountUnits.toString(),
    fromColumn,
    toColumn,
    fromAddress,
    toAddress,
    markPrice: decoded.markPrice,
    deviationBps,
    maxDeviationBps,
    routeKey,
    bitvmScriptHash: routeCore.bitvmScriptHash,
    oldStateRoot: oldRoot.stateRoot,
    newStateRoot: newRoot.stateRoot,
    touchedKeys: touchedDbWitnesses.map(row => row.key),
    witnessRoot
  };

  return {
    kind: 'tlzk_transition',
    transitionId: hashCanonical(transitionCore),
    transitionCore,
    oldState,
    nextState,
    oldRoot,
    newRoot,
    inclusionReceipt,
    touchedDbWitnesses,
    txEnvelope: {
      ...tx,
      txType: TX23_CHANNEL_PNL_TYPE,
      channelAddress,
      contractId,
      payloadText,
      inclusionReceipt
    },
    cairoInput: {
      public: {
        oldStateRoot: oldRoot.stateRoot,
        newStateRoot: newRoot.stateRoot,
        txid,
        payloadHash: inclusionReceipt.receiptCore.payloadHash,
        witnessRoot
      },
      privateWitness: touchedDbWitnesses
    }
  };
}

function applyTradeLayerStateRelayTransition(inputState, tx = {}) {
  const oldState = normalizeState(inputState);
  const sender = normalizeString(tx.sender || tx.senderAddress || tx.publisherAddress, 'sender');
  const payloadText = tx.payloadText || buildTradeLayerTx30StateRelayPayload(tx);
  const decoded = decodeTradeLayerTx30StateRelayPayload(payloadText);
  const inclusionReceipt =
    tx.inclusionReceipt ||
    buildRaitoOpReturnInclusionReceipt({
      payloadText,
      txid: tx.txid,
      blockHash: tx.blockHash,
      blockHeight: tx.blockHeight,
      txIndex: tx.txIndex,
      vout: tx.vout,
      network: tx.network
    });
  const receiptCheck = verifyRaitoOpReturnInclusionReceipt(inclusionReceipt);
  if (!receiptCheck.ok) throw new Error(`invalid inclusion receipt: ${receiptCheck.reason}`);
  if (inclusionReceipt.receiptCore.payloadHash !== sha256Hex(payloadText)) {
    throw new Error('inclusion receipt does not bind the tx30 payload');
  }
  if (!isActivated(oldState, 'tx30_state_oracle_relay')) {
    throw new Error('tx30_state_oracle_relay is not activated');
  }
  if (decoded.action !== 2) {
    throw new Error('tx30 state relay kernel only supports action=2 relay');
  }

  const oracle = oldState.oracles[String(decoded.oracleId)];
  if (!oracle || oracle.active === false) throw new Error(`oracle ${decoded.oracleId} is not active`);
  const authorized = [oracle.designatedPublisher, oracle.adminAddress, oracle.backupAddress].filter(Boolean);
  if (!authorized.includes(sender)) {
    throw new Error('relay sender is not authorized for oracle');
  }
  const routeKey = normalizeString(decoded.dlcRef || tx.routeKey, 'dlcRef');
  const route = oldState.bitvmRoutes[routeKey];
  if (!route) throw new Error(`BitVM route ${routeKey} not found`);
  const expectedStateHash = route.stateOracleHash || route.bitvmScriptHash;
  if (!expectedStateHash || decoded.stateHash !== expectedStateHash) {
    throw new Error('tx30 state hash does not match BitVM route');
  }
  const relayBlob = decodeRelayBlob(decoded.relayBlob);
  if (relayBlob && relayBlob.routeKey && relayBlob.routeKey !== routeKey) {
    throw new Error('tx30 relay blob routeKey mismatch');
  }
  if (relayBlob && relayBlob.bitvmScriptHash && relayBlob.bitvmScriptHash !== route.bitvmScriptHash) {
    throw new Error('tx30 relay blob BitVM script hash mismatch');
  }
  if (relayBlob && relayBlob.amountUnits && String(relayBlob.amountUnits) !== String(route.amountUnits)) {
    throw new Error('tx30 relay blob amount mismatch');
  }

  const settlementState = normalizeString(decoded.settlementState, 'settlementState').toUpperCase();
  if (!['RELAYED', 'SWEEP_READY', 'FUNDED', 'ROLLED'].includes(settlementState)) {
    throw new Error(`unsupported tx30 settlement state ${settlementState}`);
  }
  const txid = inclusionReceipt.receiptCore.txid;
  const nextState = cloneCanonical(oldState);
  nextState.bitvmRoutes[routeKey] = {
    ...nextState.bitvmRoutes[routeKey],
    status: settlementState.toLowerCase(),
    relayTxid: txid,
    relayBlock: inclusionReceipt.receiptCore.blockHeight,
    relayOracleId: decoded.oracleId,
    relaySender: sender,
    relayStateHash: decoded.stateHash,
    relayType: decoded.relayType,
    relayBlobHash: decoded.relayBlob ? sha256Hex(decoded.relayBlob) : ''
  };
  nextState.oracles[String(decoded.oracleId)] = {
    ...nextState.oracles[String(decoded.oracleId)],
    lastRelayTxid: txid,
    lastRelayStateHash: decoded.stateHash,
    lastRelayDlcRef: routeKey,
    lastRelayBlockHeight: inclusionReceipt.receiptCore.blockHeight
  };
  const replayEntry = buildProtocolReplayEntry(
    oldState,
    { ...tx, txType: TX30_STATE_RELAY_TYPE, label: tx.label, family: tx.family },
    inclusionReceipt,
    {
      supportLevel: 'state_kernel',
      economicMutation: true
    }
  );
  appendProtocolReplayEntry(nextState, replayEntry);
  nextState.height = Math.max(nextState.height, inclusionReceipt.receiptCore.blockHeight);
  nextState.txOrdinal = oldState.txOrdinal + 1;

  const oldRoot = buildTradeLayerCairoStateRoot(oldState);
  const newRoot = buildTradeLayerCairoStateRoot(nextState);
  const touchedDbWitnesses = [
    {
      namespace: 'oracles',
      key: String(decoded.oracleId),
      oldValue: oldState.oracles[String(decoded.oracleId)],
      newValue: nextState.oracles[String(decoded.oracleId)]
    },
    ...buildTouchedBitvmRouteWitness(oldState, nextState, [routeKey]),
    ...buildTouchedProtocolReplayWitness(oldState, nextState, replayEntry)
  ];
  const witnessRoot = hashCanonical(touchedDbWitnesses);
  const transitionCore = {
    version: 1,
    protocol: 'tlzk_tradelayer_tx30_state_relay_transition',
    cairoProgram: 'tradelayer_tx30_state_relay_v1',
    txType: TX30_STATE_RELAY_TYPE,
    txid,
    payloadHash: inclusionReceipt.receiptCore.payloadHash,
    inclusionReceiptId: inclusionReceipt.receiptId,
    supportLevel: 'state_kernel',
    economicMutation: true,
    sender,
    oracleId: decoded.oracleId,
    relayType: decoded.relayType,
    routeKey,
    stateHash: decoded.stateHash,
    settlementState,
    bitvmScriptHash: route.bitvmScriptHash,
    oldStateRoot: oldRoot.stateRoot,
    newStateRoot: newRoot.stateRoot,
    touchedKeys: touchedDbWitnesses.map(row => row.key),
    witnessRoot
  };

  return {
    kind: 'tlzk_transition',
    transitionId: hashCanonical(transitionCore),
    transitionCore,
    oldState,
    nextState,
    oldRoot,
    newRoot,
    inclusionReceipt,
    touchedDbWitnesses,
    txEnvelope: {
      ...tx,
      txType: TX30_STATE_RELAY_TYPE,
      sender,
      payloadText,
      inclusionReceipt
    },
    cairoInput: {
      public: {
        oldStateRoot: oldRoot.stateRoot,
        newStateRoot: newRoot.stateRoot,
        txid,
        payloadHash: inclusionReceipt.receiptCore.payloadHash,
        witnessRoot
      },
      privateWitness: touchedDbWitnesses
    }
  };
}

function applyTradeLayerColoredCoinTransition(inputState, tx = {}) {
  const oldState = normalizeState(inputState);
  const sender = normalizeString(tx.sender || tx.senderAddress, 'sender');
  const payloadText = tx.payloadText || buildTradeLayerTx33ColoredCoinPayload(tx);
  const decoded = decodeTradeLayerTx33ColoredCoinPayload(payloadText);
  const inclusionReceipt =
    tx.inclusionReceipt ||
    buildRaitoOpReturnInclusionReceipt({
      payloadText,
      txid: tx.txid,
      blockHash: tx.blockHash,
      blockHeight: tx.blockHeight,
      txIndex: tx.txIndex,
      vout: tx.vout,
      network: tx.network
    });
  const receiptCheck = verifyRaitoOpReturnInclusionReceipt(inclusionReceipt);
  if (!receiptCheck.ok) throw new Error(`invalid inclusion receipt: ${receiptCheck.reason}`);
  if (inclusionReceipt.receiptCore.payloadHash !== sha256Hex(payloadText)) {
    throw new Error('inclusion receipt does not bind the tx33 payload');
  }
  if (!isActivated(oldState, 'tx33_colored_coin')) {
    throw new Error('tx33_colored_coin is not activated');
  }

  const property = oldState.properties[String(decoded.propertyId)];
  if (!property || property.active === false) {
    throw new Error(`property ${decoded.propertyId} is not active`);
  }

  const op = decoded.encodeDecodeRecode;
  const outputs = normalizeTxOutputs(tx);
  const blockHeight = inclusionReceipt.receiptCore.blockHeight;
  const txid = inclusionReceipt.receiptCore.txid;
  const nextState = cloneCanonical(oldState);
  const touchedBalanceKeys = [];
  const touchedColoredKeys = [];
  let commitmentId = decoded.commitmentId;
  let outputRef = '';
  let referenceOutput = null;
  let amountUnits = normalizeAmountUnits(decoded.amountUnits || 0n, 'amountUnits');
  let status = '';
  let targetAddress = '';

  if (op === 1 || op === 2) {
    const referenceField =
      op === 2
        ? decoded.newColoredOutputRef || decoded.coloredOutputRef || decoded.coloredOutput
        : decoded.coloredOutputRef || decoded.coloredOutput;
    const parsed = parseOutputRef(referenceField, txid);
    if (!parsed) {
      throw new Error('tx33 encode/recode requires a concrete reference output');
    }
    referenceOutput = findOutputByVout(outputs, parsed.vout);
    if (!referenceOutput) throw new Error(`missing tx33 reference output vout ${parsed.vout}`);
    if (!referenceOutput.address || referenceOutput.satoshis <= 0) {
      throw new Error('tx33 reference output must be spendable');
    }
    const tapMode = Boolean(decoded.tapAssetId || decoded.proofRoot || decoded.homeAddress === 'tap' || op === 2);
    if (tapMode && !isTaprootReference(referenceOutput)) {
      throw new Error('tx33 TAP asset hybrid reference output must be P2TR');
    }
    outputRef = normalizeOutputRef(referenceField, txid);
  }

  if (op === 1) {
    if (amountUnits <= 0n) throw new Error('invalid tx33 colored amount');
    commitmentId = buildTx33CommitmentId({ decoded, sender, outputRef });
    if (getColoredRecord(oldState, commitmentId)) throw new Error(`colored commitment already exists: ${commitmentId}`);
    const senderBalance = getBalance(oldState, sender, decoded.propertyId);
    if (senderBalance < amountUnits) throw new Error('insufficient balance for colored encode');
    setBalance(nextState, sender, decoded.propertyId, senderBalance - amountUnits);
    touchedBalanceKeys.push(`${sender}:${decoded.propertyId}`);
    const record = {
      _id: `colored::${commitmentId}`,
      commitmentId,
      commitmentCore: buildTx33CommitmentCore({ decoded, sender, outputRef }),
      propertyId: decoded.propertyId,
      propertyType: property.type || 'unknown',
      amountUnits: amountUnits.toString(),
      satsRatio: decoded.satsRatio,
      status: 'encoded',
      ownerAddress: sender,
      homeAddress: decoded.homeAddress || sender,
      currentOutputRef: outputRef,
      referenceAddress: referenceOutput.address,
      referenceSatoshis: referenceOutput.satoshis,
      tapAssetId: decoded.tapAssetId,
      proofRoot: decoded.proofRoot,
      rfqId: decoded.rfqId,
      bitvmStatusRef: decoded.bitvmStatusRef,
      createdTxid: txid,
      createdBlock: blockHeight,
      updatedBlock: blockHeight,
      history: [{ op: 'encode', txid, block: blockHeight, outputRef }]
    };
    setColoredRecord(nextState, record);
    touchedColoredKeys.push(`colored::${commitmentId}`, `colored-output::${outputRef}`);
    status = 'encoded';
    targetAddress = sender;
  } else {
    const lookupOutputRef = normalizeOutputRef(
      decoded.previousOutputRef || decoded.coloredOutputRef || decoded.coloredOutput,
      txid
    );
    const existing =
      (commitmentId ? getColoredRecord(oldState, commitmentId) : null) ||
      (lookupOutputRef ? findColoredRecordByOutputRef(oldState, lookupOutputRef) : null);
    if (!existing) throw new Error('colored commitment not found');
    commitmentId = existing.commitmentId;
    amountUnits = normalizeAmountUnits(existing.amountUnits, 'record.amountUnits');

    if (op === 0) {
      if (existing.status === 'decoded') {
        throw new Error(`colored commitment already decoded: ${existing.commitmentId}`);
      }
      targetAddress = decoded.homeAddress || tx.targetAddress || existing.homeAddress || sender;
      const targetBalance = getBalance(nextState, targetAddress, existing.propertyId);
      setBalance(nextState, targetAddress, existing.propertyId, targetBalance + amountUnits);
      touchedBalanceKeys.push(`${targetAddress}:${existing.propertyId}`);
      const record = {
        ...existing,
        status: 'decoded',
        decodedBy: sender,
        decodedTo: targetAddress,
        decodedTxid: txid,
        updatedBlock: blockHeight,
        decodeProofRoot: decoded.proofRoot || existing.proofRoot || '',
        history: [...(existing.history || []), { op: 'decode', txid, block: blockHeight, targetAddress }]
      };
      setColoredRecord(nextState, record);
      touchedColoredKeys.push(`colored::${commitmentId}`);
      status = 'decoded';
    } else {
      const record = {
        ...existing,
        status: 'recoded',
        recodedBy: sender,
        currentOutputRef: outputRef,
        updatedBlock: blockHeight,
        recodeProofRoot: decoded.proofRoot || existing.recodeProofRoot || '',
        history: [
          ...(existing.history || []),
          {
            op: 'recode',
            txid,
            block: blockHeight,
            previousOutputRef: existing.currentOutputRef,
            outputRef
          }
        ]
      };
      setColoredRecord(nextState, record);
      touchedColoredKeys.push(`colored::${commitmentId}`, `colored-output::${outputRef}`);
      status = 'recoded';
      targetAddress = existing.homeAddress || sender;
    }
  }

  const replayEntry = buildProtocolReplayEntry(
    oldState,
    { ...tx, txType: TX33_COLORED_COIN_TYPE, label: tx.label, family: tx.family },
    inclusionReceipt,
    {
      supportLevel: 'state_kernel',
      economicMutation: true
    }
  );
  appendProtocolReplayEntry(nextState, replayEntry);
  nextState.height = Math.max(nextState.height, blockHeight);
  nextState.txOrdinal = oldState.txOrdinal + 1;

  const oldRoot = buildTradeLayerCairoStateRoot(oldState);
  const newRoot = buildTradeLayerCairoStateRoot(nextState);
  const touchedDbWitnesses = [
    ...buildTouchedBalanceWitness(oldState, nextState, touchedBalanceKeys.sort()),
    ...buildTouchedColoredCoinWitness(oldState, nextState, [...new Set(touchedColoredKeys)].sort()),
    ...buildTouchedProtocolReplayWitness(oldState, nextState, replayEntry)
  ];
  const witnessRoot = hashCanonical(touchedDbWitnesses);
  const transitionCore = {
    version: 1,
    protocol: 'tlzk_tradelayer_tx33_colored_coin_transition',
    cairoProgram: 'tradelayer_tx33_colored_coin_v1',
    txType: TX33_COLORED_COIN_TYPE,
    txid,
    payloadHash: inclusionReceipt.receiptCore.payloadHash,
    inclusionReceiptId: inclusionReceipt.receiptId,
    supportLevel: 'state_kernel',
    economicMutation: true,
    sender,
    operation: op,
    status,
    propertyId: decoded.propertyId,
    amountUnits: amountUnits.toString(),
    commitmentId,
    outputRef,
    targetAddress,
    referenceAddress: referenceOutput?.address || '',
    referenceSatoshis: referenceOutput?.satoshis || 0,
    tapAssetId: decoded.tapAssetId,
    proofRoot: decoded.proofRoot,
    oldStateRoot: oldRoot.stateRoot,
    newStateRoot: newRoot.stateRoot,
    touchedKeys: touchedDbWitnesses.map(row => row.key),
    witnessRoot
  };

  return {
    kind: 'tlzk_transition',
    transitionId: hashCanonical(transitionCore),
    transitionCore,
    oldState,
    nextState,
    oldRoot,
    newRoot,
    inclusionReceipt,
    touchedDbWitnesses,
    txEnvelope: {
      ...tx,
      txType: TX33_COLORED_COIN_TYPE,
      sender,
      payloadText,
      outputs,
      inclusionReceipt
    },
    cairoInput: {
      public: {
        oldStateRoot: oldRoot.stateRoot,
        newStateRoot: newRoot.stateRoot,
        txid,
        payloadHash: inclusionReceipt.receiptCore.payloadHash,
        witnessRoot
      },
      privateWitness: touchedDbWitnesses
    }
  };
}

function applyTradeLayerZkBatchMoveTransition(inputState, tx = {}) {
  const oldState = normalizeState(inputState);
  const zkEnvelope = tx.zkEnvelope || tx.envelope;
  if (!zkEnvelope) throw new Error('tx34 requires a ZK consensus envelope witness');
  const publicInputs = zkEnvelope.envelopeCore?.publicInputs || {};
  const payloadText =
    tx.payloadText ||
    buildTradeLayerTx34ZkBatchMovePayload({
      envelopeId: zkEnvelope.envelopeId,
      movementRoot: zkEnvelope.envelopeCore?.movementRoot,
      proofHash: zkEnvelope.envelopeCore?.proofHash,
      verifierId: zkEnvelope.envelopeCore?.verifierId,
      witnessBlobHash: publicInputs.daBlobHash,
      signedL1TxHash: publicInputs.signedL1TxHash,
      batchL2TxHash: publicInputs.batchL2TxHash
    });
  const decoded = decodeTradeLayerTx34ZkBatchMovePayload(payloadText);
  const inclusionReceipt = buildInclusionReceiptForTx(tx, payloadText);
  verifyStateKernelReceipt(inclusionReceipt, payloadText, 'tx34');
  if (!isActivated(oldState, 'tx34_zk_batch_move')) {
    throw new Error('tx34_zk_batch_move is not activated');
  }

  const envelopeCheck = zkConsensusEnvelope.verifyZkConsensusEnvelope(zkEnvelope);
  if (!envelopeCheck.ok) {
    throw new Error(`invalid ZK consensus envelope: ${envelopeCheck.reason}`);
  }
  const envelopeCore = zkEnvelope.envelopeCore;
  if (decoded.envelopeId !== zkEnvelope.envelopeId) throw new Error('tx34 envelope id mismatch');
  if (decoded.movementRoot !== envelopeCore.movementRoot) throw new Error('tx34 movement root mismatch');
  if (decoded.proofHash !== envelopeCore.proofHash) throw new Error('tx34 proof hash mismatch');
  if (decoded.verifierId !== envelopeCore.verifierId) throw new Error('tx34 verifier id mismatch');
  if (decoded.witnessBlobHash && decoded.witnessBlobHash !== publicInputs.daBlobHash) {
    throw new Error('tx34 witness blob hash mismatch');
  }
  if (decoded.signedL1TxHash && decoded.signedL1TxHash !== publicInputs.signedL1TxHash) {
    throw new Error('tx34 signed L1 transaction hash mismatch');
  }
  if (decoded.batchL2TxHash && decoded.batchL2TxHash !== publicInputs.batchL2TxHash) {
    throw new Error('tx34 batch L2 transaction hash mismatch');
  }

  const oldRoot = buildTradeLayerCairoStateRoot(oldState);
  if (publicInputs.preStateRoot && publicInputs.preStateRoot !== oldRoot.stateRoot) {
    throw new Error('tx34 pre-state root mismatch');
  }

  const nextState = cloneCanonical(oldState);
  const touchedBalanceKeys = new Set();
  for (const movement of envelopeCore.movements) {
    const normalized = zkConsensusEnvelope.normalizeTokenMovement(movement);
    const property = oldState.properties[String(normalized.propertyId)];
    if (!property || property.active === false) {
      throw new Error(`property ${normalized.propertyId} is not active`);
    }
    const amount = normalizeAmountUnits(normalized.amountUnits, 'zkMovement.amountUnits');
    const fromBalance = getBalance(nextState, normalized.from, normalized.propertyId);
    if (fromBalance < amount) {
      throw new Error(`insufficient balance for ZK movement from ${normalized.from}`);
    }
    const toBalance = getBalance(nextState, normalized.to, normalized.propertyId);
    setBalance(nextState, normalized.from, normalized.propertyId, fromBalance - amount);
    setBalance(nextState, normalized.to, normalized.propertyId, toBalance + amount);
    touchedBalanceKeys.add(`${normalized.from}:${normalized.propertyId}`);
    touchedBalanceKeys.add(`${normalized.to}:${normalized.propertyId}`);
  }

  const replayEntry = appendStateKernelReplayEntry(
    oldState,
    nextState,
    { ...tx, txType: TX34_ZK_BATCH_MOVE_TYPE, label: tx.label || 'zk-batch-move', family: tx.family || 'zk' },
    TX34_ZK_BATCH_MOVE_TYPE,
    inclusionReceipt
  );
  const transition = finalizeStateKernelTransition({
    oldState,
    nextState,
    tx,
    txType: TX34_ZK_BATCH_MOVE_TYPE,
    payloadText,
    inclusionReceipt,
    replayEntry,
    witnessRows: buildTouchedBalanceWitness(oldState, nextState, [...touchedBalanceKeys].sort()),
    protocol: 'tlzk_tradelayer_tx34_zk_batch_move_transition',
    cairoProgram: 'tradelayer_tx34_zk_batch_move_v1',
    coreFields: {
      envelopeId: zkEnvelope.envelopeId,
      verifierId: envelopeCore.verifierId,
      proofType: envelopeCore.proofType,
      proofHash: envelopeCore.proofHash,
      programHash: envelopeCore.programHash,
      publicInputHash: envelopeCore.publicInputHash,
      verifierResultId: zkEnvelope.verifierResult.resultId,
      movementRoot: envelopeCore.movementRoot,
      movementCount: envelopeCore.movements.length,
      signedL1TxHash: publicInputs.signedL1TxHash,
      batchL2TxHash: publicInputs.batchL2TxHash,
      witnessBlobHash: publicInputs.daBlobHash
    },
    txEnvelope: {
      zkEnvelope
    }
  });
  if (publicInputs.postStateRoot && publicInputs.postStateRoot !== transition.newRoot.stateRoot) {
    throw new Error('tx34 post-state root mismatch');
  }
  return transition;
}

function applyTradeLayerOraclePublishTransition(inputState, tx = {}) {
  const oldState = normalizeState(inputState);
  const publisherAddress = normalizeString(tx.publisherAddress, 'publisherAddress');
  const payloadText =
    tx.payloadText ||
    encodeTradeLayerPublishOracleData({
      oracleId: tx.oracleId,
      price: tx.price
    });
  const decoded = decodeTradeLayerPublishOracleData(payloadText);
  const inclusionReceipt =
    tx.inclusionReceipt ||
    buildRaitoOpReturnInclusionReceipt({
      payloadText,
      txid: tx.txid,
      blockHash: tx.blockHash,
      blockHeight: tx.blockHeight,
      txIndex: tx.txIndex,
      vout: tx.vout,
      network: tx.network
    });
  const receiptCheck = verifyRaitoOpReturnInclusionReceipt(inclusionReceipt);
  if (!receiptCheck.ok) throw new Error(`invalid inclusion receipt: ${receiptCheck.reason}`);
  if (inclusionReceipt.receiptCore.payloadHash !== sha256Hex(payloadText)) {
    throw new Error('inclusion receipt does not bind the tx14 payload');
  }
  if (!isActivated(oldState, 'tx14_oracle_publish')) {
    throw new Error('tx14_oracle_publish is not activated');
  }

  const oracle = oldState.oracles[String(decoded.oracleId)];
  if (!oracle || oracle.active === false) {
    throw new Error(`oracle ${decoded.oracleId} is not active`);
  }
  if (oracle.designatedPublisher !== publisherAddress) {
    throw new Error('wrong designated oracle publisher');
  }

  const configuredOracleMaxBps = normalizeNonNegativeInteger(oracle.maxDeviationBps ?? 500, 'oracle.maxDeviationBps');
  const maxDeviationBps = tx.maxDeviationBps !== undefined
    ? normalizeNonNegativeInteger(tx.maxDeviationBps, 'tx.maxDeviationBps')
    : configuredOracleMaxBps;
  if (maxDeviationBps > configuredOracleMaxBps) {
    throw new Error(`oracle tx maxDeviationBps ${maxDeviationBps} exceeds oracle limit ${configuredOracleMaxBps}`);
  }
  const deviationBps = priceDeviationBps(oracle.lastScaledPrice, decoded.scaledPrice);
  if (!Number.isFinite(deviationBps) || deviationBps > maxDeviationBps) {
    throw new Error(`oracle price deviation ${deviationBps} bps exceeds ${maxDeviationBps} bps`);
  }

  const nextState = cloneCanonical(oldState);
  nextState.oracles[String(decoded.oracleId)] = {
    ...nextState.oracles[String(decoded.oracleId)],
    lastScaledPrice: decoded.scaledPrice,
    lastPrice: decoded.price,
    lastPublisher: publisherAddress,
    lastPayloadHash: inclusionReceipt.receiptCore.payloadHash,
    lastTxid: inclusionReceipt.receiptCore.txid,
    lastBlockHeight: inclusionReceipt.receiptCore.blockHeight
  };
  const replayEntry = buildProtocolReplayEntry(
    oldState,
    { ...tx, txType: TX14_ORACLE_PUBLISH_TYPE, label: tx.label, family: tx.family },
    inclusionReceipt,
    {
      supportLevel: 'state_kernel',
      economicMutation: true
    }
  );
  appendProtocolReplayEntry(nextState, replayEntry);
  nextState.height = Math.max(nextState.height, inclusionReceipt.receiptCore.blockHeight);
  nextState.txOrdinal = oldState.txOrdinal + 1;

  const oldRoot = buildTradeLayerCairoStateRoot(oldState);
  const newRoot = buildTradeLayerCairoStateRoot(nextState);
  const touchedDbWitnesses = [
    {
      namespace: 'oracles',
      key: String(decoded.oracleId),
      oldValue: oldState.oracles[String(decoded.oracleId)],
      newValue: nextState.oracles[String(decoded.oracleId)]
    },
    ...buildTouchedProtocolReplayWitness(oldState, nextState, replayEntry)
  ];
  const witnessRoot = hashCanonical(touchedDbWitnesses);

  const transitionCore = {
    version: 1,
    protocol: 'tlzk_tradelayer_tx14_oracle_publish_transition',
    cairoProgram: 'tradelayer_tx14_oracle_publish_v1',
    txType: TX14_ORACLE_PUBLISH_TYPE,
    txid: inclusionReceipt.receiptCore.txid,
    payloadHash: inclusionReceipt.receiptCore.payloadHash,
    inclusionReceiptId: inclusionReceipt.receiptId,
    supportLevel: 'state_kernel',
    economicMutation: true,
    oracleId: decoded.oracleId,
    publisherAddress,
    previousScaledPrice: oracle.lastScaledPrice,
    nextScaledPrice: decoded.scaledPrice,
    deviationBps,
    maxDeviationBps,
    oldStateRoot: oldRoot.stateRoot,
    newStateRoot: newRoot.stateRoot,
    touchedKeys: [String(decoded.oracleId)],
    witnessRoot
  };

  return {
    kind: 'tlzk_transition',
    transitionId: hashCanonical(transitionCore),
    transitionCore,
    oldState,
    nextState,
    oldRoot,
    newRoot,
    inclusionReceipt,
    touchedDbWitnesses,
    txEnvelope: {
      txType: TX14_ORACLE_PUBLISH_TYPE,
      publisherAddress,
      payloadText,
      inclusionReceipt
    },
    cairoInput: {
      public: {
        oldStateRoot: oldRoot.stateRoot,
        newStateRoot: newRoot.stateRoot,
        txid: inclusionReceipt.receiptCore.txid,
        payloadHash: inclusionReceipt.receiptCore.payloadHash,
        witnessRoot
      },
      privateWitness: touchedDbWitnesses
    }
  };
}

function applyTransitionByType(state, tx) {
  const txType = Number(tx.txType);
  if (txType === TX0_ACTIVATION_TYPE) return applyTradeLayerActivationTransition(state, tx);
  if (txType === TX1_TOKEN_ISSUE_TYPE) return applyTradeLayerTokenIssueTransition(state, tx);
  if (txType === TX2_SEND_TYPE) return applyTradeLayerSendTransition(state, tx);
  if (txType === TX3_UTXO_TRADE_TYPE) return applyTradeLayerUtxoTradeTransition(state, tx);
  if (txType === TX4_COMMIT_TYPE) return applyTradeLayerCommitTransition(state, tx);
  if (txType === TX5_TOKEN_TRADE_TYPE) return applyTradeLayerTokenForTokenTransition(state, tx);
  if (txType === TX6_CANCEL_ORDER_TYPE) return applyTradeLayerCancelOrderTransition(state, tx);
  if (txType === TX7_CREATE_WHITELIST_TYPE) return applyTradeLayerCreateWhitelistTransition(state, tx);
  if (txType === TX8_UPDATE_ADMIN_TYPE) return applyTradeLayerUpdateAdminTransition(state, tx);
  if (txType === TX9_ATTESTATION_TYPE) return applyTradeLayerAttestationTransition(state, tx);
  if (txType === TX10_AMM_POOL_TYPE) return applyTradeLayerAmmPoolTransition(state, tx);
  if (txType === TX11_GRANT_MANAGED_TYPE) return applyTradeLayerGrantManagedTransition(state, tx);
  if (txType === TX12_REDEEM_MANAGED_TYPE) return applyTradeLayerRedeemManagedTransition(state, tx);
  if (txType === TX13_CREATE_ORACLE_TYPE) return applyTradeLayerCreateOracleTransition(state, tx);
  if (txType === TX14_ORACLE_PUBLISH_TYPE) return applyTradeLayerOraclePublishTransition(state, tx);
  if (txType === TX15_CLOSE_ORACLE_TYPE) return applyTradeLayerCloseOracleTransition(state, tx);
  if (txType === TX16_CREATE_CONTRACT_TYPE) return applyTradeLayerCreateContractTransition(state, tx);
  if (txType === TX17_EXERCISE_DERIVATIVE_TYPE) return applyTradeLayerExerciseDerivativeTransition(state, tx);
  if (txType === TX18_TRADE_CONTRACT_ONCHAIN_TYPE) return applyTradeLayerTradeContractOnchainTransition(state, tx);
  if (txType === TX19_TRADE_CONTRACT_CHANNEL_TYPE) return applyTradeLayerTradeContractChannelTransition(state, tx);
  if (txType === TX20_TRADE_TOKENS_CHANNEL_TYPE) return applyTradeLayerTradeTokensChannelTransition(state, tx);
  if (txType === TX21_WITHDRAWAL_TYPE) return applyTradeLayerWithdrawalTransition(state, tx);
  if (txType === TX22_TRANSFER_TYPE) return applyTradeLayerTransferTransition(state, tx);
  if (txType === TX23_CHANNEL_PNL_TYPE) return applyTradeLayerChannelPnlTransition(state, tx);
  if (txType === TX30_STATE_RELAY_TYPE) return applyTradeLayerStateRelayTransition(state, tx);
  if (txType === TX33_COLORED_COIN_TYPE) return applyTradeLayerColoredCoinTransition(state, tx);
  if (txType === TX34_ZK_BATCH_MOVE_TYPE) return applyTradeLayerZkBatchMoveTransition(state, tx);
  throw new Error(`unsupported TLZK transition txType ${tx.txType}`);
}

function applyTradeLayerAuditTransition(inputState, tx = {}, options = {}) {
  const oldState = normalizeState(inputState);
  const payloadText = normalizeString(tx.payloadText || tx.payload || '', 'payloadText');
  const txType = assertReplayableTxType(tx.txType ?? inferTradeLayerTxTypeFromPayload(payloadText));
  const inclusionReceipt =
    tx.inclusionReceipt ||
    buildRaitoOpReturnInclusionReceipt({
      payloadText,
      txid: tx.txid,
      blockHash: tx.blockHash || tx.blockhash || tx.raitoPublicInputs?.block_hash,
      blockHeight: tx.blockHeight ?? tx.block ?? tx.height,
      txIndex: tx.txIndex ?? tx.index,
      vout:
        tx.vout ??
        tx.opReturnVout ??
        tx.op_return_vout ??
        tx.opReturn?.vout ??
        tx.raitoPublicInputs?.op_return_vout,
      network: tx.network || options.network || 'bitcoin-testnet4'
    });
  const receiptCheck = verifyRaitoOpReturnInclusionReceipt(inclusionReceipt);
  if (!receiptCheck.ok) throw new Error(`invalid inclusion receipt: ${receiptCheck.reason}`);
  if (inclusionReceipt.receiptCore.payloadHash !== sha256Hex(payloadText)) {
    throw new Error('inclusion receipt does not bind the audit payload');
  }

  const nextState = cloneCanonical(oldState);
  const replayEntry = buildProtocolReplayEntry(
    oldState,
    { ...tx, txType, label: tx.label, family: tx.family },
    inclusionReceipt,
    {
      supportLevel: options.supportLevel || 'op_return_audit',
      economicMutation: false,
      reason: options.reason || ''
    }
  );
  appendProtocolReplayEntry(nextState, replayEntry);
  nextState.height = Math.max(nextState.height, inclusionReceipt.receiptCore.blockHeight);
  nextState.txOrdinal = oldState.txOrdinal + 1;

  const oldRoot = buildTradeLayerCairoStateRoot(oldState);
  const newRoot = buildTradeLayerCairoStateRoot(nextState);
  const touchedDbWitnesses = buildTouchedProtocolReplayWitness(oldState, nextState, replayEntry);
  const witnessRoot = hashCanonical(touchedDbWitnesses);
  const transitionCore = {
    version: 1,
    protocol: 'tlzk_tradelayer_audit_transition',
    cairoProgram: `tradelayer_tx${txType}_audit_binding_v1`,
    txType,
    txid: inclusionReceipt.receiptCore.txid,
    payloadHash: inclusionReceipt.receiptCore.payloadHash,
    inclusionReceiptId: inclusionReceipt.receiptId,
    supportLevel: replayEntry.supportLevel,
    economicMutation: false,
    oldStateRoot: oldRoot.stateRoot,
    newStateRoot: newRoot.stateRoot,
    touchedKeys: touchedDbWitnesses.map(row => row.key),
    witnessRoot
  };

  return {
    kind: 'tlzk_transition',
    transitionId: hashCanonical(transitionCore),
    transitionCore,
    oldState,
    nextState,
    oldRoot,
    newRoot,
    inclusionReceipt,
    touchedDbWitnesses,
    txEnvelope: {
      ...tx,
      txType,
      payloadText,
      inclusionReceipt
    },
    cairoInput: {
      public: {
        oldStateRoot: oldRoot.stateRoot,
        newStateRoot: newRoot.stateRoot,
        txid: inclusionReceipt.receiptCore.txid,
        payloadHash: inclusionReceipt.receiptCore.payloadHash,
        witnessRoot
      },
      privateWitness: touchedDbWitnesses
    }
  };
}

function isStateKernelTxType(txType) {
  return (
    Number(txType) === TX0_ACTIVATION_TYPE ||
    Number(txType) === TX1_TOKEN_ISSUE_TYPE ||
    Number(txType) === TX2_SEND_TYPE ||
    Number(txType) === TX3_UTXO_TRADE_TYPE ||
    Number(txType) === TX4_COMMIT_TYPE ||
    Number(txType) === TX5_TOKEN_TRADE_TYPE ||
    Number(txType) === TX6_CANCEL_ORDER_TYPE ||
    Number(txType) === TX7_CREATE_WHITELIST_TYPE ||
    Number(txType) === TX8_UPDATE_ADMIN_TYPE ||
    Number(txType) === TX9_ATTESTATION_TYPE ||
    Number(txType) === TX10_AMM_POOL_TYPE ||
    Number(txType) === TX11_GRANT_MANAGED_TYPE ||
    Number(txType) === TX12_REDEEM_MANAGED_TYPE ||
    Number(txType) === TX13_CREATE_ORACLE_TYPE ||
    Number(txType) === TX14_ORACLE_PUBLISH_TYPE ||
    Number(txType) === TX15_CLOSE_ORACLE_TYPE ||
    Number(txType) === TX16_CREATE_CONTRACT_TYPE ||
    Number(txType) === TX17_EXERCISE_DERIVATIVE_TYPE ||
    Number(txType) === TX18_TRADE_CONTRACT_ONCHAIN_TYPE ||
    Number(txType) === TX19_TRADE_CONTRACT_CHANNEL_TYPE ||
    Number(txType) === TX20_TRADE_TOKENS_CHANNEL_TYPE ||
    Number(txType) === TX21_WITHDRAWAL_TYPE ||
    Number(txType) === TX22_TRANSFER_TYPE ||
    Number(txType) === TX23_CHANNEL_PNL_TYPE ||
    Number(txType) === TX30_STATE_RELAY_TYPE ||
    Number(txType) === TX33_COLORED_COIN_TYPE ||
    Number(txType) === TX34_ZK_BATCH_MOVE_TYPE
  );
}

function inferTradeLayerTxTypeFromPayload(payloadText) {
  const payload = normalizeString(payloadText, 'payloadText');
  if (!payload.startsWith(TRADELAYER_MARKER) || payload.length < 3) {
    throw new Error('payload is not a TradeLayer OP_RETURN payload');
  }
  const txType = parseInt(payload[2], 36);
  if (!Number.isSafeInteger(txType) || txType < 0) {
    throw new Error('payload does not contain a valid TradeLayer tx type');
  }
  return txType;
}

function replayTxSortKey(tx, ordinal) {
  const receipt = tx.inclusionReceipt && tx.inclusionReceipt.receiptCore ? tx.inclusionReceipt.receiptCore : {};
  const blockHeight = Number(tx.blockHeight ?? tx.block ?? tx.height ?? receipt.blockHeight ?? Number.MAX_SAFE_INTEGER);
  const txIndex = Number(tx.txIndex ?? tx.index ?? receipt.txIndex ?? Number.MAX_SAFE_INTEGER);
  const vout =
    Number(
      tx.vout ??
        tx.opReturnVout ??
        tx.op_return_vout ??
        tx.opReturn?.vout ??
        tx.raitoPublicInputs?.op_return_vout ??
        receipt.vout ??
        Number.MAX_SAFE_INTEGER
    );
  return { blockHeight, txIndex, vout, ordinal };
}

function orderReplayTxs(txs = [], options = {}) {
  const preserveOrder = options.preserveOrder !== false;
  const normalized = txs.map((tx, ordinal) => ({ tx, sortKey: replayTxSortKey(tx, ordinal) }));
  if (preserveOrder) return normalized.map(row => ({ ...row.tx, replayOrdinal: row.sortKey.ordinal }));
  return normalized
    .sort((a, b) => {
      for (const key of ['blockHeight', 'txIndex', 'vout', 'ordinal']) {
        if (a.sortKey[key] !== b.sortKey[key]) return a.sortKey[key] - b.sortKey[key];
      }
      return 0;
    })
    .map(row => ({ ...row.tx, replayOrdinal: row.sortKey.ordinal }));
}

function normalizeReplayTxEnvelope(tx = {}, currentState, options = {}) {
  const payloadText = normalizeString(
    tx.payloadText || tx.payload || tx.opReturn?.payloadText || tx.opReturn?.payload || '',
    'payloadText'
  );
  const txType = Number(tx.txType ?? inferTradeLayerTxTypeFromPayload(payloadText));
  const inclusionReceipt =
    tx.inclusionReceipt ||
    buildRaitoOpReturnInclusionReceipt({
      payloadText,
      txid: tx.txid,
      blockHash: tx.blockHash || tx.blockhash || tx.raitoPublicInputs?.block_hash,
      blockHeight: tx.blockHeight ?? tx.block ?? tx.height,
      txIndex: tx.txIndex ?? tx.index,
      vout:
        tx.vout ??
        tx.opReturnVout ??
        tx.op_return_vout ??
        tx.opReturn?.vout ??
        tx.raitoPublicInputs?.op_return_vout,
      network: tx.network || options.network || 'bitcoin-testnet4'
    });

  const envelope = {
    ...tx,
    txType,
    payloadText,
    inclusionReceipt
  };

  if (txType === TX0_ACTIVATION_TYPE && !envelope.sender) {
    envelope.sender = tx.senderAddress || tx.fromAddress || tx.sourceAddress || options.defaultAdmin || options.defaultSender;
  }

  if (txType === TX1_TOKEN_ISSUE_TYPE && !envelope.sender) {
    envelope.sender = tx.senderAddress || tx.issuer || tx.fromAddress || tx.sourceAddress || options.defaultSender;
  }

  if (txType === TX2_SEND_TYPE && !envelope.sender) {
    envelope.sender = tx.fromAddress || tx.sourceAddress || options.defaultSender;
  }

  if (txType === TX3_UTXO_TRADE_TYPE && !envelope.sender) {
    envelope.sender = tx.senderAddress || tx.fromAddress || tx.sourceAddress || options.defaultSender;
  }

  if (txType === TX4_COMMIT_TYPE && !envelope.sender) {
    envelope.sender = tx.senderAddress || tx.fromAddress || tx.sourceAddress || options.defaultSender;
  }

  if (txType === TX5_TOKEN_TRADE_TYPE) {
    if (!envelope.sender) {
      envelope.sender = tx.senderAddress || tx.fromAddress || tx.sourceAddress || options.defaultSender;
    }
    if (!envelope.counterparty) {
      envelope.counterparty =
        tx.counterpartyAddress || tx.takerAddress || tx.matchedAddress || tx.recipientAddress || options.defaultCounterparty;
    }
  }

  if (
    [
      TX6_CANCEL_ORDER_TYPE,
      TX7_CREATE_WHITELIST_TYPE,
      TX8_UPDATE_ADMIN_TYPE,
      TX9_ATTESTATION_TYPE,
      TX10_AMM_POOL_TYPE,
      TX11_GRANT_MANAGED_TYPE,
      TX12_REDEEM_MANAGED_TYPE,
      TX13_CREATE_ORACLE_TYPE,
      TX15_CLOSE_ORACLE_TYPE,
      TX16_CREATE_CONTRACT_TYPE,
      TX17_EXERCISE_DERIVATIVE_TYPE,
      TX18_TRADE_CONTRACT_ONCHAIN_TYPE,
      TX21_WITHDRAWAL_TYPE
    ].includes(txType) &&
    !envelope.sender
  ) {
    envelope.sender = tx.senderAddress || tx.fromAddress || tx.sourceAddress || tx.publisherAddress || options.defaultSender;
  }

  if (txType === TX33_COLORED_COIN_TYPE && !envelope.sender) {
    envelope.sender = tx.senderAddress || tx.fromAddress || tx.sourceAddress || options.defaultSender;
  }

  if ([TX19_TRADE_CONTRACT_CHANNEL_TYPE, TX20_TRADE_TOKENS_CHANNEL_TYPE].includes(txType) && !envelope.channelAddress) {
    envelope.channelAddress = tx.senderAddress || tx.fromAddress || tx.sourceAddress || options.defaultChannelAddress;
  }

  if (txType === TX22_TRANSFER_TYPE && !envelope.sender) {
    envelope.sender = tx.senderAddress || tx.fromAddress || tx.sourceAddress || tx.fromChannelAddress || options.defaultChannelAddress;
  }

  if (txType === TX18_TRADE_CONTRACT_ONCHAIN_TYPE && !envelope.counterparty) {
    envelope.counterparty =
      tx.counterpartyAddress || tx.takerAddress || tx.matchedAddress || tx.recipientAddress || options.defaultCounterparty;
  }

  if (txType === TX14_ORACLE_PUBLISH_TYPE && !envelope.publisherAddress) {
    if (tx.publisher || tx.fromAddress || tx.sourceAddress || options.defaultPublisher) {
      envelope.publisherAddress = tx.publisher || tx.fromAddress || tx.sourceAddress || options.defaultPublisher;
    } else {
      try {
        const decoded = decodeTradeLayerPublishOracleData(payloadText);
        const oracle = normalizeState(currentState).oracles[String(decoded.oracleId)];
        if (oracle && oracle.designatedPublisher) envelope.publisherAddress = oracle.designatedPublisher;
      } catch (_) {
        // Audit replay still binds malformed or placeholder tx14 payloads.
      }
    }
  }

  if (txType === TX23_CHANNEL_PNL_TYPE && !envelope.channelAddress) {
    envelope.channelAddress = tx.senderAddress || tx.fromAddress || tx.sourceAddress || options.defaultChannelAddress;
  }

  if (txType === TX30_STATE_RELAY_TYPE && !envelope.sender) {
    envelope.sender = tx.senderAddress || tx.fromAddress || tx.sourceAddress || tx.publisherAddress || options.defaultSender;
  }

  return envelope;
}

function buildReplayStep({ stepIndex, status, reason = '', txEnvelope, transition, currentRoot }) {
  const txid = transition?.transitionCore?.txid || txEnvelope?.inclusionReceipt?.receiptCore?.txid || '';
  const payloadHash =
    transition?.transitionCore?.payloadHash ||
    txEnvelope?.inclusionReceipt?.receiptCore?.payloadHash ||
    (txEnvelope?.payloadText ? sha256Hex(txEnvelope.payloadText) : '');
  const oldStateRoot = transition?.transitionCore?.oldStateRoot || currentRoot.stateRoot;
  const newStateRoot = transition?.transitionCore?.newStateRoot || currentRoot.stateRoot;
  const witnessRoot = transition?.transitionCore?.witnessRoot || hashCanonical([]);
  const stepCore = {
    protocol: 'tlzk_cairo_replay_step_v1',
    stepIndex,
    status,
    reason,
    txType: Number(txEnvelope?.txType ?? -1),
    txid,
    payloadHash,
    oldStateRoot,
    newStateRoot,
    witnessRoot,
    transitionId: transition?.transitionId || '',
    cairoProgram: transition?.transitionCore?.cairoProgram || '',
    supportLevel: transition?.transitionCore?.supportLevel || '',
    economicMutation: Boolean(transition?.transitionCore?.economicMutation)
  };
  return {
    kind: 'tlzk_cairo_replay_step',
    stepId: hashCanonical(stepCore),
    stepCore,
    txEnvelope,
    transition: transition || null
  };
}

function replayTradeLayerCairoEngine(options = {}) {
  const initialState = normalizeState(options.initialState);
  const policies = {
    invalid: options.onInvalid || 'halt',
    unsupported: options.onUnsupported || 'halt',
    ordering: options.preserveOrder === false ? 'chain-position' : 'source-order'
  };
  const orderedTxs = orderReplayTxs(Array.isArray(options.txs) ? options.txs : [], options);
  let current = initialState;
  let currentRoot = buildTradeLayerCairoStateRoot(current);
  const initialRoot = currentRoot;
  const replaySteps = [];
  const acceptedTransitions = [];
  const rejected = [];
  let fullKernelCount = 0;
  let auditKernelCount = 0;

  for (let i = 0; i < orderedTxs.length; i += 1) {
    let txEnvelope;
    try {
      txEnvelope = normalizeReplayTxEnvelope(orderedTxs[i], current, options);
      assertReplayableTxType(txEnvelope.txType);

      let transition;
      let status = 'audit';
      if (isStateKernelTxType(txEnvelope.txType)) {
        try {
          transition = applyTransitionByType(current, txEnvelope);
          status = 'accepted';
          fullKernelCount += 1;
        } catch (err) {
          if (policies.invalid !== 'record-audit') throw err;
          transition = applyTradeLayerAuditTransition(current, txEnvelope, {
            supportLevel: 'audit_after_invalid_state_kernel',
            reason: err.message
          });
          status = 'audit_fallback';
          auditKernelCount += 1;
        }
      } else {
        transition = applyTradeLayerAuditTransition(current, txEnvelope, {
          supportLevel: 'op_return_audit'
        });
        auditKernelCount += 1;
      }
      const step = buildReplayStep({
        stepIndex: i,
        status,
        txEnvelope,
        transition,
        currentRoot
      });
      replaySteps.push(step);
      acceptedTransitions.push(transition);
      current = transition.nextState;
      currentRoot = transition.newRoot;
    } catch (err) {
      const category = err.replayCategory === 'unsupported' ? 'unsupported' : 'invalid';
      const policy = policies[category];
      if (policy !== 'record-noop') {
        err.message = `replay halted at step ${i}: ${err.message}`;
        throw err;
      }
      if (!txEnvelope) {
        const fallbackPayload = orderedTxs[i]?.payloadText || orderedTxs[i]?.payload || 'tl?';
        txEnvelope = {
          ...orderedTxs[i],
          txType: Number(orderedTxs[i]?.txType ?? -1),
          payloadText: fallbackPayload
        };
      }
      const step = buildReplayStep({
        stepIndex: i,
        status: category,
        reason: err.message,
        txEnvelope,
        currentRoot
      });
      replaySteps.push(step);
      rejected.push(step);
    }
  }

  const finalRoot = buildTradeLayerCairoStateRoot(current);
  const expectedFinalStateRoot = options.expectedFinalStateRoot || options.expectedFinalRoot || '';
  const expectedStepRoots = Array.isArray(options.expectedStepRoots) ? options.expectedStepRoots : [];
  let firstDivergenceStep = expectedStepRoots.findIndex(
    (root, index) => replaySteps[index]?.stepCore.newStateRoot !== root
  );
  if (firstDivergenceStep === -1 && expectedFinalStateRoot && expectedFinalStateRoot !== finalRoot.stateRoot) {
    firstDivergenceStep = replaySteps.length;
  }
  const divergence =
    expectedFinalStateRoot && expectedFinalStateRoot !== finalRoot.stateRoot
      ? {
          expectedFinalStateRoot,
          computedFinalStateRoot: finalRoot.stateRoot,
          firstDivergenceStep
        }
      : null;
  const replayCore = {
    protocol: CAIRO_REPLAY_PROTOCOL,
    initialStateRoot: initialRoot.stateRoot,
    finalStateRoot: finalRoot.stateRoot,
    expectedFinalStateRoot,
    inputTxRoot: hashCanonical(
      orderedTxs.map((tx, index) => ({
        index,
        txType: tx.txType ?? null,
        txid: tx.txid || tx.inclusionReceipt?.receiptCore?.txid || '',
        payloadHash: tx.payloadHash || (tx.payloadText || tx.payload ? sha256Hex(tx.payloadText || tx.payload) : '')
      }))
    ),
    stepRoot: hashCanonical(replaySteps.map(step => step.stepId)),
    txCount: orderedTxs.length,
    acceptedCount: acceptedTransitions.length,
    rejectedCount: rejected.length,
    fullKernelCount,
    auditKernelCount,
    policies,
    cairoPrograms: [...new Set(acceptedTransitions.map(t => t.transitionCore.cairoProgram))]
  };

  return {
    kind: 'tlzk_cairo_replay_trace',
    replayId: hashCanonical(replayCore),
    replayCore,
    ok: rejected.length === 0 && !divergence,
    status: divergence ? 'diverged' : rejected.length > 0 ? 'complete_with_rejections' : 'complete',
    divergence,
    initialState,
    finalState: current,
    initialRoot,
    finalRoot,
    replaySteps,
    transitions: acceptedTransitions,
    cairoInput: {
      public: {
        initialStateRoot: initialRoot.stateRoot,
        finalStateRoot: finalRoot.stateRoot,
        stepRoot: replayCore.stepRoot,
        txCount: replayCore.txCount,
        acceptedCount: replayCore.acceptedCount,
        rejectedCount: replayCore.rejectedCount,
        fullKernelCount: replayCore.fullKernelCount,
        auditKernelCount: replayCore.auditKernelCount
      },
      privateWitness: replaySteps.map(step => ({
        stepId: step.stepId,
        status: step.stepCore.status,
        txEnvelope: step.txEnvelope,
        touchedDbWitnesses: step.transition?.touchedDbWitnesses || []
      }))
    }
  };
}

function buildCairoReplayTraceFromCheckpoint(checkpoint, options = {}) {
  if (!checkpoint || checkpoint.kind !== 'tlzk_tradelayer_cairo_batch_checkpoint') {
    throw new Error('expected a TLZK Cairo batch checkpoint');
  }
  return replayTradeLayerCairoEngine({
    ...options,
    initialState: checkpoint.initialState,
    txs: checkpoint.transitions.map(t => t.txEnvelope),
    expectedFinalStateRoot: checkpoint.finalRoot.stateRoot
  });
}

function verifyCairoReplayTrace(trace) {
  try {
    if (!trace || trace.kind !== 'tlzk_cairo_replay_trace') {
      return { ok: false, reason: 'wrong replay trace kind' };
    }
    if (trace.replayId !== hashCanonical(trace.replayCore)) {
      return { ok: false, reason: 'replay id mismatch' };
    }
    for (const step of trace.replaySteps || []) {
      if (step.stepId !== hashCanonical(step.stepCore)) {
        return { ok: false, reason: `replay step id mismatch at ${step.stepCore?.stepIndex}` };
      }
    }
    const rebuilt = replayTradeLayerCairoEngine({
      initialState: trace.initialState,
      txs: trace.replaySteps.map(step => step.txEnvelope),
      expectedFinalStateRoot: trace.replayCore.expectedFinalStateRoot,
      onInvalid: trace.replayCore.policies.invalid,
      onUnsupported: trace.replayCore.policies.unsupported,
      preserveOrder: trace.replayCore.policies.ordering !== 'chain-position'
    });
    if (rebuilt.replayId !== trace.replayId) {
      return { ok: false, reason: 'rebuilt replay mismatch' };
    }
    return { ok: true, status: trace.status };
  } catch (e) {
    return { ok: false, reason: e.message };
  }
}

function buildTradeLayerCairoBatchCheckpoint(options = {}) {
  const initialState = normalizeState(options.initialState);
  const txs = Array.isArray(options.txs) ? options.txs : [];
  let current = initialState;
  const transitions = [];
  for (const tx of txs) {
    const transition = applyTransitionByType(current, tx);
    transitions.push(transition);
    current = transition.nextState;
  }

  const initialRoot = buildTradeLayerCairoStateRoot(initialState);
  const finalRoot = buildTradeLayerCairoStateRoot(current);
  const cairoPrograms = [...new Set(transitions.map(t => t.transitionCore.cairoProgram))];
  const checkpointCore = {
    version: 1,
    protocol: 'tlzk_tradelayer_cairo_batch_checkpoint',
    initialStateRoot: initialRoot.stateRoot,
    finalStateRoot: finalRoot.stateRoot,
    transitionIds: transitions.map(t => t.transitionId),
    txids: transitions.map(t => t.transitionCore.txid),
    payloadHashes: transitions.map(t => t.transitionCore.payloadHash),
    cairoPrograms,
    proofPlan: {
      raitoLayer:
        'Prove each txid is in a Bitcoin block and that one output is the claimed TradeLayer OP_RETURN payload.',
      tlKernelLayer:
        'Run bounded Cairo transition kernels over Merkleized TradeLayer DB witnesses for tx0 activation, tx1 token issue, tx2 send, tx3 UTXO spot trade, tx4 channel commit, tx5 direct matched token-token settlement, tx6 order cancellation, tx7-tx9 whitelist/admin/attestation registry flow, tx10 AMM provisioning, tx11-tx12 managed token grant/redeem, tx13 oracle creation, tx14 oracle publish, tx15 oracle close, tx16 contract series creation, tx17 derivative exercise, tx18 direct on-chain contract match, tx19 channel contract match, tx20 channel token match, tx21 withdrawal queue, tx22 channel transfer, tx23 channel PNL to BitVM route commitments, tx30 state-oracle relay consumption, and tx33 hybrid colored/TAP export.',
      aggregationLayer:
        'Aggregate per-transition receipts into one checkpoint that BitVM can accept optimistically and challenge by recomputing a disputed step.'
    },
    caveats: [
      'This is a transition-kernel harness, not a full TradeLayer consensus port.',
      'Raito inclusion is represented as a public-input receipt boundary until a real Raito proof verifier is wired in.',
      'Historical validity is carried by the initial state root; expanding coverage means adding more tx kernels and state-witness schemas.'
    ]
  };

  return {
    kind: 'tlzk_tradelayer_cairo_batch_checkpoint',
    checkpointId: hashCanonical(checkpointCore),
    checkpointCore,
    initialState,
    finalState: current,
    initialRoot,
    finalRoot,
    transitions
  };
}

function verifyTradeLayerCairoBatchCheckpoint(checkpoint) {
  try {
    if (!checkpoint || checkpoint.kind !== 'tlzk_tradelayer_cairo_batch_checkpoint') {
      return { ok: false, reason: 'wrong checkpoint kind' };
    }
    if (checkpoint.checkpointId !== hashCanonical(checkpoint.checkpointCore)) {
      return { ok: false, reason: 'checkpoint id mismatch' };
    }
    for (const transition of checkpoint.transitions || []) {
      if (transition.transitionId !== hashCanonical(transition.transitionCore)) {
        return { ok: false, reason: `transition id mismatch: ${transition.transitionCore.txid}` };
      }
      const receiptCheck = verifyRaitoOpReturnInclusionReceipt(transition.inclusionReceipt);
      if (!receiptCheck.ok) return receiptCheck;
    }
    const rebuilt = buildTradeLayerCairoBatchCheckpoint({
      initialState: checkpoint.initialState,
      txs: checkpoint.transitions.map(t => t.txEnvelope)
    });
    if (rebuilt.checkpointId !== checkpoint.checkpointId) {
      return { ok: false, reason: 'rebuilt checkpoint mismatch' };
    }
    if (rebuilt.finalRoot.stateRoot !== checkpoint.finalRoot.stateRoot) {
      return { ok: false, reason: 'final root mismatch' };
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, reason: e.message };
  }
}

function buildDemoInitialState() {
  const demoOpenOrderTxid = sha256Hex('tlzk:open-order');
  return normalizeState({
    version: 1,
    height: 132900,
    txOrdinal: 0,
    adminAddress: 'tb1qtlzkadmin0000000000000000000000000000',
    activations: {
      tx0_activate_tradelayer: { active: true, activatedAt: 1 },
      tx1_token_issue: { active: true, activatedAt: 1 },
      tx2_send: { active: true, activatedAt: 1 },
      tx3_trade_token_for_utxo: { active: true, activatedAt: 1 },
      tx4_commit_token: { active: true, activatedAt: 1 },
      tx5_onchain_token_for_token: { active: true, activatedAt: 1 },
      tx6_cancel_order: { active: true, activatedAt: 1 },
      tx7_create_whitelist: { active: true, activatedAt: 1 },
      tx8_update_admin: { active: true, activatedAt: 1 },
      tx9_attestation: { active: true, activatedAt: 1 },
      tx10_amm_pool: { active: true, activatedAt: 1 },
      tx11_grant_managed_token: { active: true, activatedAt: 1 },
      tx12_redeem_managed_token: { active: true, activatedAt: 1 },
      tx13_create_oracle: { active: true, activatedAt: 1 },
      tx14_oracle_publish: { active: true, activatedAt: 1 },
      tx15_close_oracle: { active: true, activatedAt: 1 },
      tx16_create_contract_series: { active: true, activatedAt: 1 },
      tx17_exercise_derivative: { active: true, activatedAt: 1 },
      tx18_trade_contract_onchain: { active: true, activatedAt: 1 },
      tx19_trade_contract_channel: { active: true, activatedAt: 1 },
      tx20_trade_tokens_channel: { active: true, activatedAt: 1 },
      tx21_withdrawal: { active: true, activatedAt: 1 },
      tx22_transfer: { active: true, activatedAt: 1 },
      tx23_settle_channel_pnl: { active: true, activatedAt: 1 },
      tx30_state_oracle_relay: { active: true, activatedAt: 1 },
      tx33_colored_coin: { active: true, activatedAt: 1 }
    },
    properties: {
      1: {
        propertyId: 1,
        ticker: 'tlBTC',
        active: true,
        divisible: true,
        totalSupplyUnits: '100000000'
      },
      5: {
        propertyId: 5,
        ticker: 'tlUSD',
        active: true,
        divisible: true,
        totalSupplyUnits: '100000000000'
      }
    },
    balances: {
      tb1qtlzkfunder0000000000000000000000000000: {
        1: '100000000'
      },
      tb1qtlzkdlcaddress000000000000000000000000: {
        1: '0'
      },
      tb1qtlzkbuyer000000000000000000000000000000: {
        1: '0'
      },
      tb1qtlzktapowner0000000000000000000000000: {
        1: '3000000'
      },
      tb1qtlzkspotmaker000000000000000000000000: {
        1: '2000000'
      },
      tb1qtlzkspottaker000000000000000000000000: {
        5: '4500000000'
      },
      tb1qtlzkissuer00000000000000000000000000: {
        5: '500000000'
      },
      tb1qtlzkcontractlong000000000000000000000: {
        5: '1000000000'
      },
      tb1qtlzkcontractshort00000000000000000000: {
        5: '1000000000'
      }
    },
    channels: {
      tb1qtlzkchannel00000000000000000000000000: {
        commitAddressA: 'tb1qtlzkchannelpartyA0000000000000000000',
        commitAddressB: 'tb1qtlzkchannelpartyB0000000000000000000',
        A: {
          1: '5000000',
          5: '10000'
        },
        B: {
          5: '2000'
        }
      }
    },
    coloredCoins: {},
    orderBooks: {
      'token::1-5': {
        _id: 'token::1-5',
        pairKey: '1-5',
        isContract: false,
        orders: {
          [demoOpenOrderTxid]: {
            _id: demoOpenOrderTxid,
            txid: demoOpenOrderTxid,
            owner: 'tb1qtlzkspotmaker000000000000000000000000',
            status: 'open',
            side: 'sell',
            price: '2200',
            propertyIdOffered: 1,
            propertyIdDesired: 5,
            amountOfferedUnits: '500000',
            amountExpectedUnits: '1100000000'
          }
        }
      }
    },
    whitelists: {},
    attestations: {},
    ammPools: {},
    marginMaps: {},
    tradeHistory: {},
    withdrawalQueue: {},
    contracts: {
      1: {
        contractId: 1,
        ticker: 'BTCUSD-PERP',
        active: true,
        collateralPropertyId: 5,
        inverse: true,
        leverage: 5,
        lastScaledPrice: priceToScaledInt('2200').toString(),
        maxDeviationBps: 500
      }
    },
    bitvmRoutes: {},
    feeCache: {},
    oracles: {
      1: {
        oracleId: 1,
        name: 'TLZK BTC/USD mark oracle',
        active: true,
        designatedPublisher: 'tb1qtlzkoracle000000000000000000000000000',
        lastScaledPrice: priceToScaledInt('2200').toString(),
        lastPrice: '2200',
        maxDeviationBps: 500
      }
    }
  });
}

function buildDemoCheckpoint() {
  const initialState = buildDemoInitialState();
  const admin = 'tb1qtlzkadmin0000000000000000000000000000';
  const issuer = 'tb1qtlzkissuer00000000000000000000000000';
  const funder = 'tb1qtlzkfunder0000000000000000000000000000';
  const dlcAddress = 'tb1qtlzkdlcaddress000000000000000000000000';
  const channelAddress = 'tb1qtlzkchannel00000000000000000000000000';
  const secondaryChannelAddress = 'tb1qtlzkchannel2000000000000000000000000';
  const buyerAddress = 'tb1qtlzkbuyer000000000000000000000000000000';
  const paymentAddress = 'tb1qtlzkpayment000000000000000000000000000';
  const tapOwner = 'tb1qtlzktapowner0000000000000000000000000';
  const tapOutputAddress = 'tb1ptlzkcoloredoutput0000000000000000000000';
  const spotMaker = 'tb1qtlzkspotmaker000000000000000000000000';
  const spotTaker = 'tb1qtlzkspottaker000000000000000000000000';
  const oraclePublisher = 'tb1qtlzkoracle000000000000000000000000000';
  const whitelistBackup = 'tb1qtlzkwhitelistbackup000000000000000000';
  const whitelistTarget = 'tb1qtlzkattested000000000000000000000000';
  const managedHolder = 'tb1qtlzkmanagedholder00000000000000000000';
  const contractLong = 'tb1qtlzkcontractlong000000000000000000000';
  const contractShort = 'tb1qtlzkcontractshort00000000000000000000';
  const demoOpenOrderTxid = sha256Hex('tlzk:open-order');

  const tx0Payload = buildTradeLayerTx0ActivationPayload({
    txTypesToActivate: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 30, 33],
    codeHash: sha256Hex('tlzk:demo-activation')
  });
  const tx1Payload = buildTradeLayerTx1TokenIssuePayload({
    initialAmountUnits: 500000000n,
    ticker: 'tlFEE',
    whitelists: [0],
    managed: true,
    backupAddress: admin
  });
  const tx2Payload = buildTradeLayerTx2SendPayload({
    propertyId: 1,
    amountUnits: 25000000n,
    recipient: dlcAddress
  });
  const tx4Payload = buildTradeLayerTx4CommitPayload({
    propertyId: 6,
    amountUnits: 100000000n,
    channelAddress,
    payEnabled: true,
    clearLists: [0]
  });
  const tx3Payload = buildTradeLayerTx3UtxoTradePayload({
    propertyId: 1,
    amountUnits: 1000000n,
    columnA: true,
    satsExpected: 25000,
    tokenOutput: 0,
    payToAddress: 1
  });
  const tx5Payload = buildTradeLayerTx5TokenTradePayload({
    propertyIdOffered: 1,
    propertyIdDesired: 5,
    amountOfferedUnits: 1000000n,
    amountExpectedUnits: 2200000000n
  });
  const tx6Payload = buildTradeLayerTx6CancelOrderPayload({
    offeredPropertyId: 1,
    desiredPropertyId: 5,
    cancelParams: { txid: demoOpenOrderTxid }
  });
  const tx7Payload = buildTradeLayerTx7CreateWhitelistPayload({
    backupAddress: admin,
    name: 'TLZK Demo Clearlist',
    url: 'https://example.test/tlzk',
    description: 'bounded whitelist state kernel'
  });
  const tx8Payload = buildTradeLayerTx8UpdateAdminPayload({
    newAddress: whitelistBackup,
    whitelist: true,
    id: 1,
    updateBackup: true
  });
  const tx9Payload = buildTradeLayerTx9AttestationPayload({
    id: 1,
    targetAddress: whitelistTarget,
    metaData: 'kyc-ok'
  });
  const tx10Payload = buildTradeLayerTx10AmmPoolPayload({
    id: 6,
    amountUnits: 50000000n,
    id2: 5,
    amount2Units: 100000000n
  });
  const tx11Payload = buildTradeLayerTx11GrantManagedPayload({
    propertyId: 6,
    amountGrantedUnits: 50000000n,
    addressToGrantTo: managedHolder,
    dlcTemplateId: 'dlc-template-demo',
    dlcContractId: 'dlc-contract-demo',
    settlementState: 'FUNDED',
    dlcHash: sha256Hex('tlzk:managed-grant-dlc')
  });
  const tx12Payload = buildTradeLayerTx12RedeemManagedPayload({
    propertyId: 6,
    amountDestroyedUnits: 10000000n,
    dlcTemplateId: 'dlc-template-demo',
    dlcContractId: 'dlc-contract-demo',
    settlementState: 'REDEEMED'
  });
  const tx13Payload = buildTradeLayerTx13CreateOraclePayload({
    ticker: 'BTCUSD',
    url: 'https://example.test/oracle/btcusd',
    backupAddress: admin,
    whitelists: [1],
    lag: 1,
    oracleRegistry: 'tlzk-registry'
  });
  const tx14CreatedOraclePayload = encodeTradeLayerPublishOracleData({
    oracleId: 2,
    price: '2260'
  });
  const tx16Payload = buildTradeLayerTx16CreateContractPayload({
    native: false,
    underlyingOracleId: 2,
    onChainData: [],
    notionalPropertyId: 1,
    notionalValueUnits: 100000000n,
    collateralPropertyId: 5,
    leverage: 5,
    expiryPeriod: 144,
    series: 1,
    inverse: true,
    fee: false,
    whitelist: 1
  });
  const tx15Payload = buildTradeLayerTx15CloseOraclePayload({ oracleId: 2 });
  const tx18Payload = buildTradeLayerTx18TradeContractOnchainPayload({
    contractId: 2,
    price: '2260',
    amount: 3,
    sell: false,
    post: true
  });
  const tx17Payload = buildTradeLayerTx17ExerciseDerivativePayload({
    derivativeContractId: 2,
    amount: 1
  });
  const tx19Payload = buildTradeLayerTx19TradeContractChannelPayload({
    contractId: 2,
    price: '2260',
    amount: 2,
    columnAIsSeller: false,
    expiryBlock: 133050,
    columnAIsMaker: true
  });
  const tx20Payload = buildTradeLayerTx20TradeTokensChannelPayload({
    propertyId1: 1,
    propertyId2: 5,
    amountOffered1Units: 100000n,
    amountDesired2Units: 500n,
    columnAIsOfferer: true,
    expiryBlock: 133050,
    columnAIsMaker: true
  });
  const tx21Payload = buildTradeLayerTx21WithdrawalPayload({
    withdrawAll: false,
    channelAddress,
    propertyId: 5,
    amountUnits: 1000n,
    column: 'A'
  });
  const tx22Payload = buildTradeLayerTx22TransferPayload({
    propertyId: 1,
    amountUnits: 100000n,
    destinationAddr: secondaryChannelAddress,
    isColumnA: true
  });
  const tx23StateOracleHash = sha256Hex('tlzk:state-oracle:pnl-demo');
  const tx23Payload = buildTradeLayerTx23ChannelPnlPayload({
    txidNeutralized1: sha256Hex('tlzk:contract-open').slice(0, 64),
    txidNeutralized2: sha256Hex('tlzk:contract-close').slice(0, 64),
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
    channelRoot: sha256Hex('tlzk:channel-root:pnl-demo'),
    totalContracts: 1,
    neutralizedCount: 2
  });
  const tx23Receipt = buildRaitoOpReturnInclusionReceipt({
    network: 'bitcoin-testnet4',
    payloadText: tx23Payload,
    blockHeight: 132905,
    txIndex: 8,
    vout: 0
  });
  const tx23RouteKey = `pnl-route::${tx23Receipt.receiptCore.txid}`;
  const tx23BitvmScriptHash = sha256Hex(
    canonicalStringify({
      channelAddress,
      contractId: 1,
      propertyId: 5,
      amountUnits: '1000',
      fromColumn: 'A',
      toColumn: 'B',
      toAddress: 'tb1qtlzkchannelpartyB0000000000000000000'
    })
  );
  const tx30Payload = buildTradeLayerTx30StateRelayPayload({
    oracleId: 1,
    relayType: 1,
    stateHash: tx23StateOracleHash,
    dlcRef: tx23RouteKey,
    settlementState: 'SWEEP_READY',
    relayBlob: {
      routeKey: tx23RouteKey,
      bitvmScriptHash: tx23BitvmScriptHash,
      amountUnits: '1000'
    }
  });
  const tx33Payload = buildTradeLayerTx33ColoredCoinPayload({
    encodeDecodeRecode: 1,
    propertyId: 1,
    satsRatio: 1,
    homeAddress: 'tap',
    amountUnits: 500000n,
    coloredOutputRef: '0',
    tapAssetId: 'tap-tlbtc-demo',
    proofRoot: sha256Hex('tlzk:tx33:demo-proof'),
    rfqId: 'rfq-demo',
    bitvmStatusRef: 'bitvm-demo'
  });

  return buildTradeLayerCairoBatchCheckpoint({
    initialState,
    txs: [
      {
        txType: TX0_ACTIVATION_TYPE,
        sender: admin,
        payloadText: tx0Payload,
        inclusionReceipt: buildRaitoOpReturnInclusionReceipt({
          network: 'bitcoin-testnet4',
          payloadText: tx0Payload,
          blockHeight: 132900,
          txIndex: 0,
          vout: 0
        })
      },
      {
        txType: TX1_TOKEN_ISSUE_TYPE,
        sender: issuer,
        propertyId: 6,
        payloadText: tx1Payload,
        inclusionReceipt: buildRaitoOpReturnInclusionReceipt({
          network: 'bitcoin-testnet4',
          payloadText: tx1Payload,
          blockHeight: 132900,
          txIndex: 1,
          vout: 0
        })
      },
      {
        txType: TX2_SEND_TYPE,
        sender: funder,
        payloadText: tx2Payload,
        inclusionReceipt: buildRaitoOpReturnInclusionReceipt({
          network: 'bitcoin-testnet4',
          payloadText: tx2Payload,
          blockHeight: 132901,
          txIndex: 3,
          vout: 1
        })
      },
      {
        txType: TX3_UTXO_TRADE_TYPE,
        sender: channelAddress,
        payloadText: tx3Payload,
        outputs: [
          { vout: 0, address: buyerAddress, satoshis: 546 },
          { vout: 1, address: paymentAddress, satoshis: 25000 }
        ],
        inclusionReceipt: buildRaitoOpReturnInclusionReceipt({
          network: 'bitcoin-testnet4',
          payloadText: tx3Payload,
          blockHeight: 132902,
          txIndex: 4,
          vout: 1
        })
      },
      {
        txType: TX4_COMMIT_TYPE,
        sender: issuer,
        payloadText: tx4Payload,
        channelAddress,
        inclusionReceipt: buildRaitoOpReturnInclusionReceipt({
          network: 'bitcoin-testnet4',
          payloadText: tx4Payload,
          blockHeight: 132902,
          txIndex: 5,
          vout: 0
        })
      },
      {
        txType: TX5_TOKEN_TRADE_TYPE,
        sender: spotMaker,
        counterparty: spotTaker,
        payloadText: tx5Payload,
        inclusionReceipt: buildRaitoOpReturnInclusionReceipt({
          network: 'bitcoin-testnet4',
          payloadText: tx5Payload,
          blockHeight: 132903,
          txIndex: 5,
          vout: 0
        })
      },
      {
        txType: TX6_CANCEL_ORDER_TYPE,
        sender: spotMaker,
        payloadText: tx6Payload,
        inclusionReceipt: buildRaitoOpReturnInclusionReceipt({
          network: 'bitcoin-testnet4',
          payloadText: tx6Payload,
          blockHeight: 132903,
          txIndex: 6,
          vout: 0
        })
      },
      {
        txType: TX7_CREATE_WHITELIST_TYPE,
        sender: admin,
        whitelistId: 1,
        payloadText: tx7Payload,
        inclusionReceipt: buildRaitoOpReturnInclusionReceipt({
          network: 'bitcoin-testnet4',
          payloadText: tx7Payload,
          blockHeight: 132903,
          txIndex: 7,
          vout: 0
        })
      },
      {
        txType: TX8_UPDATE_ADMIN_TYPE,
        sender: admin,
        payloadText: tx8Payload,
        inclusionReceipt: buildRaitoOpReturnInclusionReceipt({
          network: 'bitcoin-testnet4',
          payloadText: tx8Payload,
          blockHeight: 132903,
          txIndex: 8,
          vout: 0
        })
      },
      {
        txType: TX9_ATTESTATION_TYPE,
        sender: admin,
        payloadText: tx9Payload,
        inclusionReceipt: buildRaitoOpReturnInclusionReceipt({
          network: 'bitcoin-testnet4',
          payloadText: tx9Payload,
          blockHeight: 132903,
          txIndex: 9,
          vout: 0
        })
      },
      {
        txType: TX10_AMM_POOL_TYPE,
        sender: issuer,
        payloadText: tx10Payload,
        inclusionReceipt: buildRaitoOpReturnInclusionReceipt({
          network: 'bitcoin-testnet4',
          payloadText: tx10Payload,
          blockHeight: 132904,
          txIndex: 4,
          vout: 0
        })
      },
      {
        txType: TX11_GRANT_MANAGED_TYPE,
        sender: issuer,
        payloadText: tx11Payload,
        inclusionReceipt: buildRaitoOpReturnInclusionReceipt({
          network: 'bitcoin-testnet4',
          payloadText: tx11Payload,
          blockHeight: 132904,
          txIndex: 5,
          vout: 0
        })
      },
      {
        txType: TX12_REDEEM_MANAGED_TYPE,
        sender: managedHolder,
        payloadText: tx12Payload,
        inclusionReceipt: buildRaitoOpReturnInclusionReceipt({
          network: 'bitcoin-testnet4',
          payloadText: tx12Payload,
          blockHeight: 132904,
          txIndex: 6,
          vout: 0
        })
      },
      {
        txType: TX13_CREATE_ORACLE_TYPE,
        sender: oraclePublisher,
        oracleId: 2,
        initialPrice: '2200',
        payloadText: tx13Payload,
        inclusionReceipt: buildRaitoOpReturnInclusionReceipt({
          network: 'bitcoin-testnet4',
          payloadText: tx13Payload,
          blockHeight: 132904,
          txIndex: 7,
          vout: 0
        })
      },
      {
        txType: TX14_ORACLE_PUBLISH_TYPE,
        publisherAddress: oraclePublisher,
        payloadText: tx14CreatedOraclePayload,
        inclusionReceipt: buildRaitoOpReturnInclusionReceipt({
          network: 'bitcoin-testnet4',
          payloadText: tx14CreatedOraclePayload,
          blockHeight: 132904,
          txIndex: 8,
          vout: 0
        })
      },
      {
        txType: TX16_CREATE_CONTRACT_TYPE,
        sender: admin,
        contractId: 2,
        initialMarginPerContractUnits: '100',
        payloadText: tx16Payload,
        inclusionReceipt: buildRaitoOpReturnInclusionReceipt({
          network: 'bitcoin-testnet4',
          payloadText: tx16Payload,
          blockHeight: 132904,
          txIndex: 9,
          vout: 0
        })
      },
      {
        txType: TX18_TRADE_CONTRACT_ONCHAIN_TYPE,
        sender: contractLong,
        counterparty: contractShort,
        payloadText: tx18Payload,
        inclusionReceipt: buildRaitoOpReturnInclusionReceipt({
          network: 'bitcoin-testnet4',
          payloadText: tx18Payload,
          blockHeight: 132904,
          txIndex: 10,
          vout: 0
        })
      },
      {
        txType: TX17_EXERCISE_DERIVATIVE_TYPE,
        sender: contractLong,
        payloadText: tx17Payload,
        inclusionReceipt: buildRaitoOpReturnInclusionReceipt({
          network: 'bitcoin-testnet4',
          payloadText: tx17Payload,
          blockHeight: 132904,
          txIndex: 11,
          vout: 0
        })
      },
      {
        txType: TX19_TRADE_CONTRACT_CHANNEL_TYPE,
        channelAddress,
        payloadText: tx19Payload,
        inclusionReceipt: buildRaitoOpReturnInclusionReceipt({
          network: 'bitcoin-testnet4',
          payloadText: tx19Payload,
          blockHeight: 132904,
          txIndex: 12,
          vout: 0
        })
      },
      {
        txType: TX20_TRADE_TOKENS_CHANNEL_TYPE,
        channelAddress,
        payloadText: tx20Payload,
        inclusionReceipt: buildRaitoOpReturnInclusionReceipt({
          network: 'bitcoin-testnet4',
          payloadText: tx20Payload,
          blockHeight: 132904,
          txIndex: 13,
          vout: 0
        })
      },
      {
        txType: TX21_WITHDRAWAL_TYPE,
        sender: 'tb1qtlzkchannelpartyA0000000000000000000',
        payloadText: tx21Payload,
        inclusionReceipt: buildRaitoOpReturnInclusionReceipt({
          network: 'bitcoin-testnet4',
          payloadText: tx21Payload,
          blockHeight: 132904,
          txIndex: 14,
          vout: 0
        })
      },
      {
        txType: TX22_TRANSFER_TYPE,
        sender: channelAddress,
        payloadText: tx22Payload,
        inclusionReceipt: buildRaitoOpReturnInclusionReceipt({
          network: 'bitcoin-testnet4',
          payloadText: tx22Payload,
          blockHeight: 132904,
          txIndex: 15,
          vout: 0
        })
      },
      {
        txType: TX15_CLOSE_ORACLE_TYPE,
        sender: oraclePublisher,
        payloadText: tx15Payload,
        inclusionReceipt: buildRaitoOpReturnInclusionReceipt({
          network: 'bitcoin-testnet4',
          payloadText: tx15Payload,
          blockHeight: 132904,
          txIndex: 16,
          vout: 0
        })
      },
      {
        txType: TX23_CHANNEL_PNL_TYPE,
        channelAddress,
        contractId: 1,
        payloadText: tx23Payload,
        stateOracleHash: tx23StateOracleHash,
        inclusionReceipt: tx23Receipt
      },
      {
        txType: TX30_STATE_RELAY_TYPE,
        sender: oraclePublisher,
        payloadText: tx30Payload,
        inclusionReceipt: buildRaitoOpReturnInclusionReceipt({
          network: 'bitcoin-testnet4',
          payloadText: tx30Payload,
          blockHeight: 132906,
          txIndex: 8,
          vout: 1
        })
      },
      {
        txType: TX33_COLORED_COIN_TYPE,
        sender: tapOwner,
        payloadText: tx33Payload,
        outputs: [{ vout: 0, address: tapOutputAddress, satoshis: 546, scriptType: 'witness_v1_taproot' }],
        inclusionReceipt: buildRaitoOpReturnInclusionReceipt({
          network: 'bitcoin-testnet4',
          payloadText: tx33Payload,
          blockHeight: 132907,
          txIndex: 9,
          vout: 1
        })
      }
    ]
  });
}

function buildDemoReport(checkpoint) {
  const activation = checkpoint.transitions.find(t => t.transitionCore.txType === TX0_ACTIVATION_TYPE);
  const issue = checkpoint.transitions.find(t => t.transitionCore.txType === TX1_TOKEN_ISSUE_TYPE);
  const send = checkpoint.transitions.find(t => t.transitionCore.txType === TX2_SEND_TYPE);
  const utxoTrade = checkpoint.transitions.find(t => t.transitionCore.txType === TX3_UTXO_TRADE_TYPE);
  const commit = checkpoint.transitions.find(t => t.transitionCore.txType === TX4_COMMIT_TYPE);
  const tokenTrade = checkpoint.transitions.find(t => t.transitionCore.txType === TX5_TOKEN_TRADE_TYPE);
  const cancelOrder = checkpoint.transitions.find(t => t.transitionCore.txType === TX6_CANCEL_ORDER_TYPE);
  const createWhitelist = checkpoint.transitions.find(t => t.transitionCore.txType === TX7_CREATE_WHITELIST_TYPE);
  const updateAdmin = checkpoint.transitions.find(t => t.transitionCore.txType === TX8_UPDATE_ADMIN_TYPE);
  const attestation = checkpoint.transitions.find(t => t.transitionCore.txType === TX9_ATTESTATION_TYPE);
  const ammPool = checkpoint.transitions.find(t => t.transitionCore.txType === TX10_AMM_POOL_TYPE);
  const grantManaged = checkpoint.transitions.find(t => t.transitionCore.txType === TX11_GRANT_MANAGED_TYPE);
  const redeemManaged = checkpoint.transitions.find(t => t.transitionCore.txType === TX12_REDEEM_MANAGED_TYPE);
  const createOracle = checkpoint.transitions.find(t => t.transitionCore.txType === TX13_CREATE_ORACLE_TYPE);
  const oracle = checkpoint.transitions.find(t => t.transitionCore.txType === TX14_ORACLE_PUBLISH_TYPE);
  const closeOracle = checkpoint.transitions.find(t => t.transitionCore.txType === TX15_CLOSE_ORACLE_TYPE);
  const createContract = checkpoint.transitions.find(t => t.transitionCore.txType === TX16_CREATE_CONTRACT_TYPE);
  const exerciseDerivative = checkpoint.transitions.find(t => t.transitionCore.txType === TX17_EXERCISE_DERIVATIVE_TYPE);
  const contractOnchain = checkpoint.transitions.find(t => t.transitionCore.txType === TX18_TRADE_CONTRACT_ONCHAIN_TYPE);
  const contractChannel = checkpoint.transitions.find(t => t.transitionCore.txType === TX19_TRADE_CONTRACT_CHANNEL_TYPE);
  const tokensChannel = checkpoint.transitions.find(t => t.transitionCore.txType === TX20_TRADE_TOKENS_CHANNEL_TYPE);
  const withdrawal = checkpoint.transitions.find(t => t.transitionCore.txType === TX21_WITHDRAWAL_TYPE);
  const transfer = checkpoint.transitions.find(t => t.transitionCore.txType === TX22_TRANSFER_TYPE);
  const pnlRoute = checkpoint.transitions.find(t => t.transitionCore.txType === TX23_CHANNEL_PNL_TYPE);
  const stateRelay = checkpoint.transitions.find(t => t.transitionCore.txType === TX30_STATE_RELAY_TYPE);
  const coloredCoin = checkpoint.transitions.find(t => t.transitionCore.txType === TX33_COLORED_COIN_TYPE);
  return [
    '# TLZK TradeLayer State Kernel',
    '',
    'TLZK is a standalone prototype for proving bounded TradeLayer state transitions with a Raito-shaped OP_RETURN inclusion receipt and a Cairo/BitVM challenge surface.',
    '',
    '## Demo Checkpoint',
    '',
    `- Checkpoint: \`${checkpoint.checkpointId}\``,
    `- Initial state root: \`${checkpoint.initialRoot.stateRoot}\``,
    `- Final state root: \`${checkpoint.finalRoot.stateRoot}\``,
    `- Protocol replay root: \`${checkpoint.finalRoot.rootCore.protocolReplayRoot}\``,
    `- Transitions: ${checkpoint.transitions.length}`,
    '',
    '## Included Kernels',
    '',
    `- tx0 activation: ${activation ? `\`${activation.transitionId}\`` : 'not included'}`,
    `- tx1 token issue: ${issue ? `\`${issue.transitionId}\`` : 'not included'}`,
    `- tx2 send: ${send ? `\`${send.transitionId}\`` : 'not included'}`,
    `- tx3 UTXO spot trade: ${utxoTrade ? `\`${utxoTrade.transitionId}\`` : 'not included'}`,
    `- tx4 channel commit: ${commit ? `\`${commit.transitionId}\`` : 'not included'}`,
    `- tx5 matched token-token spot settlement: ${tokenTrade ? `\`${tokenTrade.transitionId}\`` : 'not included'}`,
    `- tx6 order cancellation: ${cancelOrder ? `\`${cancelOrder.transitionId}\`` : 'not included'}`,
    `- tx7 whitelist create: ${createWhitelist ? `\`${createWhitelist.transitionId}\`` : 'not included'}`,
    `- tx8 registry admin update: ${updateAdmin ? `\`${updateAdmin.transitionId}\`` : 'not included'}`,
    `- tx9 whitelist attestation: ${attestation ? `\`${attestation.transitionId}\`` : 'not included'}`,
    `- tx10 AMM pool provision: ${ammPool ? `\`${ammPool.transitionId}\`` : 'not included'}`,
    `- tx11 managed token grant: ${grantManaged ? `\`${grantManaged.transitionId}\`` : 'not included'}`,
    `- tx12 managed token redeem: ${redeemManaged ? `\`${redeemManaged.transitionId}\`` : 'not included'}`,
    `- tx13 oracle create: ${createOracle ? `\`${createOracle.transitionId}\`` : 'not included'}`,
    `- tx14 oracle publish: ${oracle ? `\`${oracle.transitionId}\`` : 'not included'}`,
    `- tx15 oracle close: ${closeOracle ? `\`${closeOracle.transitionId}\`` : 'not included'}`,
    `- tx16 contract series create: ${createContract ? `\`${createContract.transitionId}\`` : 'not included'}`,
    `- tx17 derivative exercise: ${exerciseDerivative ? `\`${exerciseDerivative.transitionId}\`` : 'not included'}`,
    `- tx18 on-chain contract match: ${contractOnchain ? `\`${contractOnchain.transitionId}\`` : 'not included'}`,
    `- tx19 channel contract match: ${contractChannel ? `\`${contractChannel.transitionId}\`` : 'not included'}`,
    `- tx20 channel token match: ${tokensChannel ? `\`${tokensChannel.transitionId}\`` : 'not included'}`,
    `- tx21 channel withdrawal queue: ${withdrawal ? `\`${withdrawal.transitionId}\`` : 'not included'}`,
    `- tx22 channel transfer: ${transfer ? `\`${transfer.transitionId}\`` : 'not included'}`,
    `- tx23 channel PNL to BitVM route: ${pnlRoute ? `\`${pnlRoute.transitionId}\`` : 'not included'}`,
    `- tx30 state-oracle route relay: ${stateRelay ? `\`${stateRelay.transitionId}\`` : 'not included'}`,
    `- tx33 hybrid colored/TAP export: ${coloredCoin ? `\`${coloredCoin.transitionId}\`` : 'not included'}`,
    '- tx0-tx35 replay coverage: `npm run cairo:replay:coverage` records every TradeLayer tx type as a replayed OP_RETURN audit binding unless a strict state kernel exists and validates.',
    '',
    '## Proof Boundary',
    '',
    '1. Raito proves that a Bitcoin testnet transaction contained the claimed TradeLayer OP_RETURN.',
    '2. The TLZK replay engine orders the tx envelopes, records a protocol replay journal entry, and computes the next state root.',
    '3. For ported tx types, the TLZK Cairo kernel proves the matching TradeLayer state transition from one Merkleized state root to the next.',
    '4. For unported tx types, audit replay binds the OP_RETURN, txid, block position, and tx type into the protocol replay root without claiming full economic validity.',
    '5. BitVM accepts the aggregate checkpoint optimistically and only needs to open the disputed transition if a watcher challenges.',
    '',
    '## Caveat',
    '',
    'This does not yet prove full TradeLayer consensus history. The first useful boundary is: prior history is committed as an initial state root, ported transactions are proven with typed kernels and touched DB witnesses, tx0 mutates activation records, tx1 creates an issued property and issuer balance, tx3 uses bounded channel/output witnesses, tx4 commits tokens into a channel column, tx5 proves a direct matched spot settlement receipt rather than the full orderbook queue, tx6 cancels bounded open orders, tx7-tx13 cover the whitelist/admin/attestation/AMM/managed-token/oracle registry paths, tx15-tx22 cover oracle closing, contract creation/exercise, direct matched contract trades, channel token trades, withdrawal queueing, and channel transfers, tx23 commits channel PNL movement plus the BitVM route that should sweep the matching UTXORef path, tx30 consumes the designated state-oracle relay for that route, tx33 records colored/TAP output commitments, and all tx0-tx35 payloads can be replayed as explicit audit bindings while the remaining kernels are ported.',
    ''
  ].join('\n');
}

function writeDemoArtifacts(options = {}) {
  const projectRoot = options.projectRoot || path.resolve(__dirname, '..');
  const artifactDir = options.artifactDir || path.join(projectRoot, 'artifacts');
  const docsDir = options.docsDir || path.join(projectRoot, 'docs');
  fs.mkdirSync(artifactDir, { recursive: true });
  fs.mkdirSync(docsDir, { recursive: true });
  const checkpoint = options.checkpoint || buildDemoCheckpoint();
  const artifactPath = path.join(artifactDir, 'tradelayer_cairo_state_kernel_latest.json');
  const reportPath = path.join(docsDir, 'TLZK_KERNEL.md');
  fs.writeFileSync(artifactPath, `${JSON.stringify(checkpoint, null, 2)}\n`);
  fs.writeFileSync(reportPath, buildDemoReport(checkpoint));
  return {
    artifactPath,
    reportPath,
    checkpoint
  };
}

module.exports = {
  TRADELAYER_MARKER,
  TX0_ACTIVATION_TYPE,
  TX1_TOKEN_ISSUE_TYPE,
  TX2_SEND_TYPE,
  TX3_UTXO_TRADE_TYPE,
  TX4_COMMIT_TYPE,
  TX5_TOKEN_TRADE_TYPE,
  TX6_CANCEL_ORDER_TYPE,
  TX7_CREATE_WHITELIST_TYPE,
  TX8_UPDATE_ADMIN_TYPE,
  TX9_ATTESTATION_TYPE,
  TX10_AMM_POOL_TYPE,
  TX11_GRANT_MANAGED_TYPE,
  TX12_REDEEM_MANAGED_TYPE,
  TX13_CREATE_ORACLE_TYPE,
  TX14_ORACLE_PUBLISH_TYPE,
  TX15_CLOSE_ORACLE_TYPE,
  TX16_CREATE_CONTRACT_TYPE,
  TX17_EXERCISE_DERIVATIVE_TYPE,
  TX18_TRADE_CONTRACT_ONCHAIN_TYPE,
  TX19_TRADE_CONTRACT_CHANNEL_TYPE,
  TX20_TRADE_TOKENS_CHANNEL_TYPE,
  TX21_WITHDRAWAL_TYPE,
  TX22_TRANSFER_TYPE,
  TX23_CHANNEL_PNL_TYPE,
  TX30_STATE_RELAY_TYPE,
  TX33_COLORED_COIN_TYPE,
  TX34_ZK_BATCH_MOVE_TYPE,
  CAIRO_REPLAY_PROTOCOL,
  MAX_TRADELAYER_TX_TYPE,
  PRICE_SCALE,
  ZERO_HASH,
  sha256Hex,
  canonicalStringify,
  hashCanonical,
  buildOpReturnScriptHex,
  priceToScaledInt,
  scaledIntToPriceString,
  priceDeviationBps,
  encodeBase94Integer,
  decodeBase94Integer,
  encodeBase94Decimal,
  decodeBase94DecimalString,
  buildTradeLayerTx2SendPayload,
  buildTradeLayerTx0ActivationPayload,
  decodeTradeLayerTx0ActivationPayload,
  buildTradeLayerTx1TokenIssuePayload,
  decodeTradeLayerTx1TokenIssuePayload,
  decodeTradeLayerTx2SendPayload,
  buildTradeLayerTx3UtxoTradePayload,
  decodeTradeLayerTx3UtxoTradePayload,
  buildTradeLayerTx4CommitPayload,
  decodeTradeLayerTx4CommitPayload,
  buildTradeLayerTx5TokenTradePayload,
  decodeTradeLayerTx5TokenTradePayload,
  buildTradeLayerTx6CancelOrderPayload,
  decodeTradeLayerTx6CancelOrderPayload,
  buildTradeLayerTx7CreateWhitelistPayload,
  decodeTradeLayerTx7CreateWhitelistPayload,
  buildTradeLayerTx8UpdateAdminPayload,
  decodeTradeLayerTx8UpdateAdminPayload,
  buildTradeLayerTx9AttestationPayload,
  decodeTradeLayerTx9AttestationPayload,
  buildTradeLayerTx10AmmPoolPayload,
  decodeTradeLayerTx10AmmPoolPayload,
  buildTradeLayerTx11GrantManagedPayload,
  decodeTradeLayerTx11GrantManagedPayload,
  buildTradeLayerTx12RedeemManagedPayload,
  decodeTradeLayerTx12RedeemManagedPayload,
  buildTradeLayerTx13CreateOraclePayload,
  decodeTradeLayerTx13CreateOraclePayload,
  buildTradeLayerTx15CloseOraclePayload,
  decodeTradeLayerTx15CloseOraclePayload,
  buildTradeLayerTx16CreateContractPayload,
  decodeTradeLayerTx16CreateContractPayload,
  buildTradeLayerTx17ExerciseDerivativePayload,
  decodeTradeLayerTx17ExerciseDerivativePayload,
  buildTradeLayerTx18TradeContractOnchainPayload,
  decodeTradeLayerTx18TradeContractOnchainPayload,
  buildTradeLayerTx19TradeContractChannelPayload,
  decodeTradeLayerTx19TradeContractChannelPayload,
  buildTradeLayerTx20TradeTokensChannelPayload,
  decodeTradeLayerTx20TradeTokensChannelPayload,
  buildTradeLayerTx21WithdrawalPayload,
  decodeTradeLayerTx21WithdrawalPayload,
  buildTradeLayerTx22TransferPayload,
  decodeTradeLayerTx22TransferPayload,
  buildTradeLayerTx23ChannelPnlPayload,
  decodeTradeLayerTx23ChannelPnlPayload,
  normalizeRelayBlob,
  decodeRelayBlob,
  buildTradeLayerTx30StateRelayPayload,
  decodeTradeLayerTx30StateRelayPayload,
  buildTradeLayerTx33ColoredCoinPayload,
  decodeTradeLayerTx33ColoredCoinPayload,
  buildTradeLayerTx34ZkBatchMovePayload,
  decodeTradeLayerTx34ZkBatchMovePayload,
  encodeTradeLayerPublishOracleData,
  decodeTradeLayerPublishOracleData,
  normalizeState,
  mapMerkleRoot,
  buildTradeLayerCairoStateRoot,
  buildRaitoOpReturnInclusionReceipt,
  verifyRaitoOpReturnInclusionReceipt,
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
  applyTradeLayerOraclePublishTransition,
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
  applyTradeLayerZkBatchMoveTransition,
  applyTradeLayerAuditTransition,
  applyTransitionByType,
  assertReplayableTxType,
  isStateKernelTxType,
  inferTradeLayerTxTypeFromPayload,
  orderReplayTxs,
  normalizeReplayTxEnvelope,
  replayTradeLayerCairoEngine,
  buildCairoReplayTraceFromCheckpoint,
  verifyCairoReplayTrace,
  buildTradeLayerCairoBatchCheckpoint,
  verifyTradeLayerCairoBatchCheckpoint,
  buildDemoInitialState,
  buildDemoCheckpoint,
  buildDemoReport,
  writeDemoArtifacts,
  buildProtocolInventory: tradeLayerAnalyzer.buildProtocolInventory,
  buildStateNamespaceMap: tradeLayerAnalyzer.buildStateNamespaceMap,
  buildKernelPortMatrix: tradeLayerAnalyzer.buildKernelPortMatrix,
  buildProtocolSweepMarkdown: tradeLayerAnalyzer.buildProtocolSweepMarkdown,
  writeTradeLayerAnalysisArtifacts: tradeLayerAnalyzer.writeTradeLayerAnalysisArtifacts,
  buildNamespaceRoot: stateCheckpoint.buildNamespaceRoot,
  buildGlobalStateCheckpoint: stateCheckpoint.buildGlobalStateCheckpoint,
  buildTransitionReceiptFromTraceStep: stateCheckpoint.buildTransitionReceiptFromTraceStep,
  buildAggregatedBatchCheckpoint: stateCheckpoint.buildAggregatedBatchCheckpoint,
  verifyAggregatedBatchCheckpoint: stateCheckpoint.verifyAggregatedBatchCheckpoint,
  summarizeTlStateSource: stateCheckpoint.summarizeTlStateSource,
  summarizeReplayWindow: stateCheckpoint.summarizeReplayWindow,
  summarizeAggregatedBatchBinding: stateCheckpoint.summarizeAggregatedBatchBinding,
  summarizeTxindexManifest: stateCheckpoint.summarizeTxindexManifest,
  buildTlStateBootstrapCheckpoint: stateCheckpoint.buildTlStateBootstrapCheckpoint,
  verifyTlStateBootstrapCheckpoint: stateCheckpoint.verifyTlStateBootstrapCheckpoint,
  buildSignedCheckpointAnnouncement: checkpointAnnouncement.buildSignedCheckpointAnnouncement,
  buildUnsignedCheckpointAnnouncement: checkpointAnnouncement.buildUnsignedCheckpointAnnouncement,
  verifyCheckpointAnnouncement: checkpointAnnouncement.verifyCheckpointAnnouncement,
  buildCheckpointAnnouncementSet: checkpointAnnouncement.buildCheckpointAnnouncementSet,
  verifyCheckpointAnnouncementSet: checkpointAnnouncement.verifyCheckpointAnnouncementSet,
  createDevCheckpointSigner: checkpointAnnouncement.createDevCheckpointSigner,
  buildWebWalletSyncBundle: webWalletSync.buildWebWalletSyncBundle,
  verifyWebWalletSyncBundle: webWalletSync.verifyWebWalletSyncBundle,
  buildBalanceStateProofs: webWalletSync.buildBalanceStateProofs,
  verifyBalanceStateProofs: webWalletSync.verifyBalanceStateProofs,
  verifyMerkleProof: webWalletSync.verifyMerkleProof,
  buildZkConsensusEnvelope: zkConsensusEnvelope.buildZkConsensusEnvelope,
  verifyZkConsensusEnvelope: zkConsensusEnvelope.verifyZkConsensusEnvelope,
  buildZkVerifierResult: zkConsensusEnvelope.buildZkVerifierResult,
  ZK_VERIFIER_SWITCH: zkConsensusEnvelope.ZK_VERIFIER_SWITCH,
  buildRbtcRedeemDlcSettlementClaim: rbtcDlcZkSettlement.buildRbtcRedeemDlcSettlementClaim,
  buildRbtcRedeemDlcProofReceipt: rbtcDlcZkSettlement.buildRbtcRedeemDlcProofReceipt,
  buildRbtcRedeemDlcChallenge: rbtcDlcZkSettlement.buildRbtcRedeemDlcChallenge,
  buildRbtcRedeemDlcSettlementBundle: rbtcDlcZkSettlement.buildRbtcRedeemDlcSettlementBundle,
  verifyRbtcRedeemDlcSettlementBundle: rbtcDlcZkSettlement.verifyRbtcRedeemDlcSettlementBundle,
  buildFoundationPlan: testnet4TxIndex.buildFoundationPlan,
  validateFoundationPlan: testnet4TxIndex.validateFoundationPlan,
  buildTradeLayerTxIndex: testnet4TxIndex.buildTradeLayerTxIndex,
  writeFoundationTxIndex: testnet4TxIndex.writeFoundationTxIndex,
  buildRaitoTxIndexManifest: raitoTxIndexManifest.buildRaitoTxIndexManifest,
  writeRaitoTxIndexManifest: raitoTxIndexManifest.writeRaitoTxIndexManifest,
  buildRaitoFetchJobs: raitoFetchJobs.buildRaitoFetchJobs,
  buildPowerShellRunner: raitoFetchJobs.buildPowerShellRunner,
  writeRaitoFetchJobs: raitoFetchJobs.writeRaitoFetchJobs,
  probeRaitoBridge: raitoBridgeProbe.probeRaitoBridge,
  writeRaitoBridgeProbe: raitoBridgeProbe.writeRaitoBridgeProbe,
  tradeLayerAnalyzer,
  stateCheckpoint,
  checkpointAnnouncement,
  webWalletSync,
  zkConsensusEnvelope,
  rbtcDlcZkSettlement,
  testnet4TxIndex,
  raitoTxIndexManifest,
  raitoFetchJobs,
  raitoBridgeProbe
};
