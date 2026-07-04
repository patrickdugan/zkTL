'use strict';

const { parseArgs, writeRaitoTxIndexManifest } = require('../src/raito_txindex_manifest');

const args = parseArgs(process.argv.slice(2));
const { outPath, manifest } = writeRaitoTxIndexManifest(args);

console.log(JSON.stringify({
  ok: true,
  outPath,
  manifestId: manifest.manifestId,
  claims: manifest.manifestCore.claimCount,
  statuses: manifest.manifestCore.claims.reduce((acc, claim) => {
    acc[claim.status] = (acc[claim.status] || 0) + 1;
    return acc;
  }, {})
}, null, 2));
