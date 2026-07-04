'use strict';

const { parseArgs, writeFoundationTxIndex } = require('../src/testnet4_txindex_foundation');

const args = parseArgs(process.argv.slice(2));
const { artifactPath, txindex } = writeFoundationTxIndex(args);

console.log(JSON.stringify({
  ok: true,
  artifactPath,
  txindexId: txindex.txindexId,
  dryRun: txindex.indexCore.dryRun,
  entries: txindex.indexCore.entries.length,
  txids: txindex.indexCore.entries.map(entry => entry.txid).filter(Boolean)
}, null, 2));
