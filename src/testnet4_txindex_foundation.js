'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { hashCanonical } = require('./hash_utils');

const DEFAULT_TRADELAYER_REPO = 'C:\\projects\\tradelayer.js';
const DEFAULT_BITCOIN_BIN = 'C:\\tools\\bitcoin-core-31.0\\bitcoin-31.0\\bin';
const DEFAULT_DATADIR = 'D:\\BitcoinTestnet';
const DEFAULT_WALLET = 'utxoref-testnet';
const DEFAULT_ADMIN = 'tb1qpg5jvhd32vut07pvxg92dka7pttudjy570auuu';
const DEFAULT_TAP_REFERENCE = '';
const OP_RETURN_LIMIT = 80;
const DUST_BTC = 0.00000546;

function sha256Hex(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

function compactHash(value, bytes = 4) {
  return sha256Hex(value).slice(0, bytes * 2);
}

function asciiHex(value) {
  return Buffer.from(String(value), 'utf8').toString('hex');
}

function btcAmount(value) {
  return Number(value).toFixed(8);
}

function loadTradeLayerEncoder(repoPath = DEFAULT_TRADELAYER_REPO) {
  return require(path.join(repoPath, 'src', 'txEncoder.js'));
}

function ensureTlPayload(txType, encoded) {
  const text = String(encoded);
  if (text.startsWith('tl')) return text;
  return `tl${Number(txType).toString(36)}${text}`;
}

function parseArgs(argv) {
  const out = {
    repo: process.env.TRADELAYER_JS_REPO || DEFAULT_TRADELAYER_REPO,
    bitcoinBin: process.env.BITCOIN_BIN || DEFAULT_BITCOIN_BIN,
    datadir: process.env.BTCTEST_DATADIR || DEFAULT_DATADIR,
    wallet: process.env.BTCTEST_WALLET || DEFAULT_WALLET,
    adminAddress: process.env.TL_ADMIN_ADDRESS || DEFAULT_ADMIN,
    tapReferenceAddress: process.env.TL_TAP_REFERENCE_ADDRESS || DEFAULT_TAP_REFERENCE,
    artifact: path.join('artifacts', 'testnet4_tradelayer_txindex_latest.json'),
    dryRun: false,
    maxSteps: 0,
    startStep: 1,
    appendExisting: false
  };
  for (const arg of argv) {
    if (arg.startsWith('--repo=')) out.repo = arg.slice('--repo='.length);
    else if (arg.startsWith('--bitcoin-bin=')) out.bitcoinBin = arg.slice('--bitcoin-bin='.length);
    else if (arg.startsWith('--datadir=')) out.datadir = arg.slice('--datadir='.length);
    else if (arg.startsWith('--wallet=')) out.wallet = arg.slice('--wallet='.length);
    else if (arg.startsWith('--admin=')) out.adminAddress = arg.slice('--admin='.length);
    else if (arg.startsWith('--tap-ref=')) out.tapReferenceAddress = arg.slice('--tap-ref='.length);
    else if (arg.startsWith('--tap-reference=')) out.tapReferenceAddress = arg.slice('--tap-reference='.length);
    else if (arg.startsWith('--artifact=')) out.artifact = arg.slice('--artifact='.length);
    else if (arg.startsWith('--max-steps=')) out.maxSteps = Number(arg.slice('--max-steps='.length));
    else if (arg.startsWith('--start-step=')) out.startStep = Number(arg.slice('--start-step='.length));
    else if (arg === '--append' || arg === '--append-existing') out.appendExisting = true;
    else if (arg === '--dry-run') out.dryRun = true;
  }
  return out;
}

function cliPath(bitcoinBin, exe) {
  return path.join(bitcoinBin, process.platform === 'win32' ? `${exe}.exe` : exe);
}

function bitcoinCli(config, args) {
  const cli = cliPath(config.bitcoinBin, 'bitcoin-cli');
  const baseArgs = [`-datadir=${config.datadir}`, '-chain=testnet4', ...args];
  return execFileSync(cli, baseArgs, { encoding: 'utf8' }).trim();
}

function walletCli(config, args) {
  return bitcoinCli(config, [`-rpcwallet=${config.wallet}`, ...args]);
}

function buildReferenceOutput(address, amountBtc = DUST_BTC) {
  return {
    address,
    amountBtc
  };
}

function quietEncoderCall(fn) {
  const originalLog = console.log;
  console.log = () => {};
  try {
    return fn();
  } finally {
    console.log = originalLog;
  }
}

function buildFoundationPlan(options = {}) {
  const Encode = loadTradeLayerEncoder(options.repo || DEFAULT_TRADELAYER_REPO);
  const admin = options.adminAddress || DEFAULT_ADMIN;
  const tapReferenceAddress = options.tapReferenceAddress || admin;
  const alt = `tb1q${compactHash('tlzk-alt', 19)}`;
  const channel = `tb1q${compactHash('tlzk-channel', 19)}`;
  const whitelistBackup = `tb1q${compactHash('tlzk-whitelist-backup', 19)}`;
  const oracleBackup = `tb1q${compactHash('tlzk-oracle-backup', 19)}`;
  const stateHash = compactHash('tlzk-testnet4-state-root-foundation', 8);
  const dlcRef = `dlc${compactHash('tlzk-dlc', 3)}`;
  const tapAssetId = `tap${compactHash('tlzk-tap-asset', 4)}`;
  const coloredCommitment = `cc${compactHash('tlzk-colored', 4)}`;

  const steps = [
    {
      label: 'activate-foundation-types',
      family: 'activation',
      txType: 0,
      payload: ensureTlPayload(0, Encode.encodeActivateTradeLayer({
        txTypeToActivate: [1, 2, 3, 4, 7, 8, 9, 11, 13, 14, 16, 18, 19, 20, 21, 22, 23, 24, 30, 33],
        codeHash: compactHash('tlzk-codehash', 8)
      }))
    },
    {
      label: 'create-custom-whitelist',
      family: 'whitelist',
      txType: 7,
      payload: ensureTlPayload(7, Encode.encodeCreateWhitelist({
        backupAddress: whitelistBackup,
        name: 'ZKLIST',
        url: 'zk.li',
        description: 'tlzk'
      }))
    },
    {
      label: 'issue-custom-attestation',
      family: 'whitelist',
      txType: 9,
      payload: ensureTlPayload(9, Encode.encodeIssueOrRevokeAttestation({
        revoke: false,
        id: 1,
        targetAddress: alt,
        metaData: 'US'
      }))
    },
    {
      label: 'update-whitelist-admin-backup',
      family: 'whitelist',
      txType: 8,
      payload: ensureTlPayload(8, Encode.encodeUpdateAdmin({
        newAddress: whitelistBackup,
        whitelist: true,
        oracle: false,
        token: false,
        id: 1,
        updateBackup: true
      }))
    },
    {
      label: 'create-zkusd-managed-token',
      family: 'token',
      txType: 1,
      payload: ensureTlPayload(1, Encode.encodeTokenIssue({
        initialAmount: 1000000,
        ticker: 'ZKUSD',
        whitelists: [1],
        managed: true,
        backupAddress: admin,
        nft: false,
        coloredCoinHybrid: false,
        proceduralType: 0
      }))
    },
    {
      label: 'create-zkbtc-token',
      family: 'token',
      txType: 1,
      payload: ensureTlPayload(1, Encode.encodeTokenIssue({
        initialAmount: 21000000,
        ticker: 'ZKBTC',
        whitelists: [],
        managed: true,
        backupAddress: admin,
        nft: false,
        coloredCoinHybrid: false,
        proceduralType: 0
      }))
    },
    {
      label: 'grant-zkusd-to-funder',
      family: 'token',
      txType: 11,
      payload: ensureTlPayload(11, Encode.encodeGrantManagedToken({
        propertyId: 1,
        amountGranted: 50,
        redeemAddress: admin,
        dlcTemplateId: 't',
        dlcContractId: dlcRef,
        settlementState: 'F',
        dlcHash: compactHash('grant-zkusd', 3)
      }))
    },
    {
      label: 'send-zkusd-to-peer',
      family: 'token',
      txType: 2,
      payload: ensureTlPayload(2, Encode.encodeSend({
        sendAll: false,
        address: alt,
        propertyId: 1,
        amount: 5
      }))
    },
    {
      label: 'trade-token-for-token',
      family: 'spot',
      txType: 5,
      payload: ensureTlPayload(5, Encode.encodeOnChainTokenForToken({
        propertyIdOffered: 1,
        propertyIdDesired: 2,
        amountOffered: 1,
        amountExpected: 1,
        stop: false,
        post: true
      }))
    },
    {
      label: 'trade-token-for-utxo',
      family: 'utxo',
      txType: 3,
      payload: ensureTlPayload(3, Encode.encodeTradeTokenForUTXO({
        propertyId: 1,
        amount: 1,
        columnA: true,
        satsExpected: DUST_BTC,
        tokenOutput: 0,
        payToAddress: 1,
        isColoredOutput: false
      })),
      referenceOutputs: [
        buildReferenceOutput(admin)
      ]
    },
    {
      label: 'create-btcusd-oracle',
      family: 'oracle',
      txType: 13,
      payload: ensureTlPayload(13, Encode.encodeCreateOracle({
        ticker: 'BTCUSD',
        url: 'btc.usd',
        backupAddress: oracleBackup,
        whitelists: [1],
        lag: 1
      }))
    },
    {
      label: 'publish-btcusd-mark',
      family: 'oracle',
      txType: 14,
      payload: ensureTlPayload(14, Encode.encodePublishOracleData({
        oracleid: 1,
        price: 2200
      }))
    },
    {
      label: 'create-zkusd-collateral-contract',
      family: 'contract',
      txType: 16,
      payload: ensureTlPayload(16, Encode.encodeCreateFutureContractSeries({
        native: false,
        underlyingOracleId: 1,
        onChainData: [],
        notionalPropertyId: 2,
        notionalValue: 1,
        collateralPropertyId: 1,
        leverage: 2,
        expiryPeriod: 144,
        series: 1,
        inverse: true,
        fee: false,
        whitelist: 1
      }))
    },
    {
      label: 'trade-contract-on-chain',
      family: 'contract',
      txType: 18,
      payload: ensureTlPayload(18, quietEncoderCall(() => Encode.encodeTradeContractOnchain({
        contractId: 1,
        price: 2200,
        amount: 1,
        sell: false,
        insurance: false,
        reduce: false,
        post: true,
        stop: false
      })))
    },
    {
      label: 'commit-token-to-channel',
      family: 'channel',
      txType: 4,
      payload: ensureTlPayload(4, Encode.encodeCommit({
        propertyId: 1,
        amount: 1,
        channelAddress: channel,
        payEnabled: true,
        clearLists: [1],
        isColoredOutput: false,
        commitClearlistId: 1
      }))
    },
    {
      label: 'trade-contract-in-channel',
      family: 'channel',
      txType: 19,
      payload: ensureTlPayload(19, Encode.encodeTradeContractChannel({
        contractId: 1,
        price: 2200,
        amount: 1,
        columnAIsSeller: false,
        expiryBlock: 144,
        insurance: false,
        columnAIsMaker: true
      }))
    },
    {
      label: 'trade-tokens-in-channel',
      family: 'channel',
      txType: 20,
      payload: ensureTlPayload(20, Encode.encodeTradeTokensChannel({
        propertyId1: 1,
        propertyId2: 2,
        amountOffered1: 1,
        amountDesired2: 1,
        expiryBlock: 144,
        columnAIsOfferer: true,
        columnAIsMaker: true
      }))
    },
    {
      label: 'channel-transfer',
      family: 'channel',
      txType: 22,
      payload: ensureTlPayload(22, Encode.encodeTransfer({
        propertyId: 1,
        amount: 1,
        destinationAddr: channel,
        isColumnA: true,
        pay: false,
        payRef: ''
      }))
    },
    {
      label: 'channel-withdrawal',
      family: 'channel',
      txType: 21,
      payload: ensureTlPayload(21, Encode.encodeWithdrawal({
        withdrawAll: false,
        channelAddress: channel,
        propertyId: 1,
        amountOffered: 1,
        column: 0
      }))
    },
    {
      label: 'settle-channel-pnl',
      family: 'channel',
      txType: 23,
      payload: ensureTlPayload(23, Encode.encodeSettleChannelPNL({
        settleType: 1,
        txidNeutralized1: compactHash('n1', 8),
        txidNeutralized2: compactHash('n2', 8),
        contractId: 1,
        amount: 1,
        price: 2200
      }))
    },
    {
      label: 'mint-synthetic-from-contract',
      family: 'synthetic',
      txType: 24,
      payload: ensureTlPayload(24, Encode.encodeMintSynthetic({
        propertyIdUsed: 1,
        contractIdUsed: 1,
        amount: 5
      }))
    },
    {
      label: 'relay-state-root-for-bitvm',
      family: 'bitvm',
      txType: 30,
      payload: ensureTlPayload(30, Encode.encodeStakeFraudProof({
        action: 2,
        oracleId: 1,
        stakedPropertyId: 1,
        amount: 0,
        relayType: 1,
        stateHash,
        dlcRef,
        settlementState: 'FUNDED',
        relayBlob: '',
        autoRoll: false
      }))
    },
    {
      label: 'encode-hybrid-colored-coin',
      family: 'colored',
      txType: 33,
      payload: ensureTlPayload(33, Encode.encodeColoredCoin({
        encodeDecodeRecode: 1,
        propertyId: 1,
        satsRatio: 1,
        homeAddress: 'ln',
        amount: 2,
        coloredOutputRef: '0',
        tapAssetId,
        proofRoot: `p${compactHash('proof', 3)}`,
        rfqId: 'r1',
        bitvmStatusRef: `b${compactHash(stateHash, 3)}`,
        commitmentId: coloredCommitment
      })),
      referenceOutputs: [
        buildReferenceOutput(tapReferenceAddress)
      ]
    }
  ];

  return steps.map((step, index) => ({
    ...step,
    sequence: index + 1,
    payloadBytes: Buffer.byteLength(step.payload, 'utf8'),
    payloadHex: asciiHex(step.payload),
    payloadHash: sha256Hex(step.payload)
  }));
}

function validateFoundationPlan(steps) {
  for (const step of steps) {
    if (step.payloadBytes > OP_RETURN_LIMIT) {
      throw new Error(`${step.label} payload is ${step.payloadBytes} bytes, above ${OP_RETURN_LIMIT}: ${step.payload}`);
    }
  }
}

function buildOutputs(step) {
  const outputs = [];
  for (const ref of step.referenceOutputs || []) {
    outputs.push({ [ref.address]: Number(btcAmount(ref.amountBtc || DUST_BTC)) });
  }
  outputs.push({ data: step.payloadHex });
  return outputs;
}

function decodeRawTransaction(config, hex) {
  return JSON.parse(bitcoinCli(config, ['decoderawtransaction', hex]));
}

function getTransactionStatus(config, txid) {
  try {
    return JSON.parse(walletCli(config, ['gettransaction', txid, true]));
  } catch (_err) {
    return null;
  }
}

function broadcastStep(config, step) {
  const raw = walletCli(config, ['createrawtransaction', '[]', JSON.stringify(buildOutputs(step))]);
  const options = JSON.stringify({
    fee_rate: 1,
    changeAddress: config.adminAddress,
    include_unsafe: true
  });
  const funded = JSON.parse(walletCli(config, ['fundrawtransaction', raw, options]));
  const signed = JSON.parse(walletCli(config, ['signrawtransactionwithwallet', funded.hex]));
  if (!signed.complete) throw new Error(`wallet did not fully sign ${step.label}`);
  const decoded = decodeRawTransaction(config, signed.hex);
  const txid = walletCli(config, ['sendrawtransaction', signed.hex]);
  const status = getTransactionStatus(config, txid);
  return {
    ...step,
    txid,
    rawHex: signed.hex,
    decoded,
    feeBtc: Number(funded.fee || 0),
    blockhash: status && status.blockhash ? status.blockhash : null,
    confirmations: status ? Number(status.confirmations || 0) : 0,
    explorer: `https://mempool.space/testnet4/tx/${txid}`,
    raitoStatus: status && status.blockhash ? 'ready-for-inclusion-proof' : 'pending-confirmation'
  };
}

function buildTradeLayerTxIndex({ steps, config, dryRun }) {
  const indexCore = {
    protocol: 'tlzk_tradelayer_testnet4_txindex_v1',
    network: 'bitcoin-testnet4',
    tradeLayerNetwork: 'BTCTEST',
    dryRun,
    adminAddress: config.adminAddress,
    generatedAt: new Date().toISOString(),
    entries: steps.map(step => ({
      sequence: step.sequence,
      label: step.label,
      family: step.family,
      txType: step.txType,
      txid: step.txid || null,
      blockhash: step.blockhash || null,
      confirmations: step.confirmations || 0,
      payload: step.payload,
      payloadBytes: step.payloadBytes,
      payloadHash: step.payloadHash,
      referenceOutputCount: (step.referenceOutputs || []).length,
      raitoStatus: step.raitoStatus || 'dry-run'
    })),
    failure: config.failure || null
  };
  return {
    kind: 'tlzk_tradelayer_testnet4_txindex',
    txindexId: hashCanonical(indexCore),
    indexCore,
    steps
  };
}

function writeFoundationTxIndex(options = {}) {
  const config = {
    repo: options.repo || DEFAULT_TRADELAYER_REPO,
    bitcoinBin: options.bitcoinBin || DEFAULT_BITCOIN_BIN,
    datadir: options.datadir || DEFAULT_DATADIR,
    wallet: options.wallet || DEFAULT_WALLET,
    adminAddress: options.adminAddress || DEFAULT_ADMIN,
    tapReferenceAddress: options.tapReferenceAddress || DEFAULT_TAP_REFERENCE
  };
  let steps = buildFoundationPlan(config);
  validateFoundationPlan(steps);
  if (options.startStep && Number(options.startStep) > 1) {
    steps = steps.filter(step => step.sequence >= Number(options.startStep));
  }
  if (options.maxSteps && Number(options.maxSteps) > 0) {
    steps = steps.slice(0, Number(options.maxSteps));
  }

  const sent = [];
  let failure = null;
  if (options.dryRun) {
    for (const step of steps) {
      sent.push({
        ...step,
        txid: null,
        rawHex: null,
        decoded: null,
        feeBtc: 0,
        blockhash: null,
        confirmations: 0,
        explorer: null,
        raitoStatus: 'dry-run',
        outputs: buildOutputs(step)
      });
    }
  } else {
    for (const step of steps) {
      try {
        const result = broadcastStep(config, step);
        sent.push(result);
        console.log(JSON.stringify({
          sequence: result.sequence,
          label: result.label,
          txType: result.txType,
          txid: result.txid,
          feeBtc: result.feeBtc,
          raitoStatus: result.raitoStatus
        }));
      } catch (err) {
        failure = {
          sequence: step.sequence,
          label: step.label,
          txType: step.txType,
          message: err.message
        };
        console.error(JSON.stringify({ ok: false, failure }));
        break;
      }
    }
  }

  const artifactPath = path.resolve(options.artifact || path.join('artifacts', 'testnet4_tradelayer_txindex_latest.json'));
  let indexedSteps = sent;
  if (options.appendExisting && fs.existsSync(artifactPath)) {
    const existing = JSON.parse(fs.readFileSync(artifactPath, 'utf8'));
    const bySequence = new Map();
    for (const step of existing.steps || []) bySequence.set(Number(step.sequence), step);
    for (const step of sent) bySequence.set(Number(step.sequence), step);
    indexedSteps = [...bySequence.values()].sort((a, b) => Number(a.sequence) - Number(b.sequence));
  }

  const txindex = buildTradeLayerTxIndex({
    steps: indexedSteps,
    config: { ...config, failure },
    dryRun: Boolean(options.dryRun)
  });
  fs.mkdirSync(path.dirname(artifactPath), { recursive: true });
  fs.writeFileSync(artifactPath, `${JSON.stringify(txindex, null, 2)}\n`);
  return {
    artifactPath,
    txindex
  };
}

module.exports = {
  DEFAULT_TRADELAYER_REPO,
  DEFAULT_BITCOIN_BIN,
  DEFAULT_DATADIR,
  DEFAULT_WALLET,
  DEFAULT_ADMIN,
  DEFAULT_TAP_REFERENCE,
  OP_RETURN_LIMIT,
  parseArgs,
  bitcoinCli,
  walletCli,
  buildFoundationPlan,
  validateFoundationPlan,
  buildOutputs,
  buildTradeLayerTxIndex,
  writeFoundationTxIndex
};
