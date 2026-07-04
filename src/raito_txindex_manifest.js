'use strict';

const fs = require('fs');
const path = require('path');
const { hashCanonical } = require('./hash_utils');
const {
  DEFAULT_BITCOIN_BIN,
  DEFAULT_DATADIR,
  DEFAULT_WALLET,
  bitcoinCli,
  walletCli
} = require('./testnet4_txindex_foundation');

function parseArgs(argv) {
  const out = {
    txindex: path.join('artifacts', 'testnet4_tradelayer_txindex_latest.json'),
    out: path.join('artifacts', 'raito_txindex_manifest_latest.json'),
    bitcoinBin: process.env.BITCOIN_BIN || DEFAULT_BITCOIN_BIN,
    datadir: process.env.BTCTEST_DATADIR || DEFAULT_DATADIR,
    wallet: process.env.BTCTEST_WALLET || DEFAULT_WALLET,
    fetchProofs: false
  };
  for (const arg of argv) {
    if (arg.startsWith('--txindex=')) out.txindex = arg.slice('--txindex='.length);
    else if (arg.startsWith('--out=')) out.out = arg.slice('--out='.length);
    else if (arg.startsWith('--bitcoin-bin=')) out.bitcoinBin = arg.slice('--bitcoin-bin='.length);
    else if (arg.startsWith('--datadir=')) out.datadir = arg.slice('--datadir='.length);
    else if (arg.startsWith('--wallet=')) out.wallet = arg.slice('--wallet='.length);
    else if (arg === '--fetch-proofs') out.fetchProofs = true;
  }
  return out;
}

function parseOpReturnPush(scriptHex) {
  if (!scriptHex || !scriptHex.startsWith('6a')) return null;
  let offset = 2;
  const opcode = parseInt(scriptHex.slice(offset, offset + 2), 16);
  offset += 2;
  let length;
  if (opcode <= 75) {
    length = opcode;
  } else if (opcode === 76) {
    length = parseInt(scriptHex.slice(offset, offset + 2), 16);
    offset += 2;
  } else if (opcode === 77) {
    const lo = parseInt(scriptHex.slice(offset, offset + 2), 16);
    const hi = parseInt(scriptHex.slice(offset + 2, offset + 4), 16);
    length = lo + (hi << 8);
    offset += 4;
  } else {
    return null;
  }
  return scriptHex.slice(offset, offset + length * 2);
}

function extractOpReturn(decodedTx) {
  const output = (decodedTx.vout || []).find(vout => {
    const type = vout.scriptPubKey && vout.scriptPubKey.type;
    return type === 'nulldata' || type === 'op_return';
  });
  if (!output) return null;
  const payloadHex = parseOpReturnPush(output.scriptPubKey.hex);
  return {
    vout: output.n,
    scriptHex: output.scriptPubKey.hex,
    payloadHex,
    payloadText: payloadHex ? Buffer.from(payloadHex, 'hex').toString('utf8') : ''
  };
}

function getWalletTransaction(config, txid) {
  try {
    return JSON.parse(walletCli(config, ['gettransaction', txid, true]));
  } catch (_err) {
    return null;
  }
}

function getRawVerbose(config, txid, blockhash) {
  try {
    const args = ['getrawtransaction', txid, 'true'];
    if (blockhash) args.push(blockhash);
    return JSON.parse(bitcoinCli(config, args));
  } catch (_err) {
    return null;
  }
}

function getTxOutProof(config, txid, blockhash) {
  if (!blockhash) return null;
  try {
    return bitcoinCli(config, ['gettxoutproof', JSON.stringify([txid]), blockhash]);
  } catch (_err) {
    return null;
  }
}

function getBlockHeader(config, blockhash) {
  if (!blockhash) return null;
  try {
    return JSON.parse(bitcoinCli(config, ['getblockheader', blockhash, 'true']));
  } catch (_err) {
    return null;
  }
}

function buildRaitoTxIndexManifest(txindex, options = {}) {
  const config = {
    bitcoinBin: options.bitcoinBin || DEFAULT_BITCOIN_BIN,
    datadir: options.datadir || DEFAULT_DATADIR,
    wallet: options.wallet || DEFAULT_WALLET
  };
  const claims = [];
  for (const entry of txindex.indexCore.entries) {
    if (!entry.txid) {
      claims.push({
        sequence: entry.sequence,
        label: entry.label,
        txType: entry.txType,
        payloadHash: entry.payloadHash,
        status: 'dry-run-no-txid'
      });
      continue;
    }
    const step = (txindex.steps || []).find(s => s.txid === entry.txid) || {};
    const walletTx = getWalletTransaction(config, entry.txid);
    const blockhash = entry.blockhash || walletTx?.blockhash || null;
    const rawVerbose = getRawVerbose(config, entry.txid, blockhash);
    const decoded = rawVerbose || step.decoded || null;
    const opReturn = decoded ? extractOpReturn(decoded) : null;
    const txOutProof = options.fetchProofs ? getTxOutProof(config, entry.txid, blockhash) : null;
    const blockHeader = blockhash ? getBlockHeader(config, blockhash) : null;

    claims.push({
      sequence: entry.sequence,
      label: entry.label,
      txType: entry.txType,
      txid: entry.txid,
      blockhash,
      confirmations: Number(walletTx?.confirmations ?? entry.confirmations ?? 0),
      payloadHash: entry.payloadHash,
      opReturn,
      rawTxHash: decoded ? hashCanonical(decoded) : '',
      raitoPublicInputs: {
        txid: entry.txid,
        block_hash: blockhash,
        payload_hash: entry.payloadHash,
        op_return_vout: opReturn ? opReturn.vout : null,
        op_return_script_hash: opReturn ? hashCanonical(opReturn.scriptHex) : '',
        merkle_root: blockHeader ? blockHeader.merkleroot : null,
        header_hash: blockhash
      },
      bitcoinCoreTxOutProof: txOutProof,
      status: blockhash && txOutProof
        ? 'bitcoin-core-proof-ready'
        : blockhash
          ? 'confirmed-proof-fetch-pending'
          : 'pending-confirmation'
    });
  }

  const manifestCore = {
    protocol: 'tlzk_raito_tradelayer_txindex_manifest_v1',
    raitoRepo: 'https://github.com/starkware-bitcoin/raito',
    raitoCommitReference: '48c237ac941d8061a857ecd111d7e81107912556',
    txindexId: txindex.txindexId,
    proofBoundary:
      'Raito validates Bitcoin headers/consensus and supplies compressed SPV-style transaction inclusion; TLZK proves TradeLayer txindex state transitions over those included OP_RETURN payloads.',
    claimCount: claims.length,
    claims
  };

  return {
    kind: 'tlzk_raito_tradelayer_txindex_manifest',
    manifestId: hashCanonical(manifestCore),
    manifestCore
  };
}

function writeRaitoTxIndexManifest(options = {}) {
  const txindexPath = path.resolve(options.txindex);
  const txindex = JSON.parse(fs.readFileSync(txindexPath, 'utf8'));
  const manifest = buildRaitoTxIndexManifest(txindex, options);
  const outPath = path.resolve(options.out || path.join('artifacts', 'raito_txindex_manifest_latest.json'));
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, `${JSON.stringify(manifest, null, 2)}\n`);
  return {
    outPath,
    manifest
  };
}

module.exports = {
  parseArgs,
  parseOpReturnPush,
  extractOpReturn,
  buildRaitoTxIndexManifest,
  writeRaitoTxIndexManifest
};
