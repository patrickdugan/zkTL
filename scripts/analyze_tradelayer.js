'use strict';

const path = require('path');
const { writeTradeLayerAnalysisArtifacts, DEFAULT_TRADELAYER_REPO } = require('../src/tradelayer_analyzer');

function parseArgs(argv) {
  const out = {
    repo: process.env.TRADELAYER_JS_REPO || DEFAULT_TRADELAYER_REPO,
    outDir: path.join(__dirname, '..', 'artifacts'),
    docsDir: path.join(__dirname, '..', 'docs')
  };
  for (const arg of argv) {
    if (arg.startsWith('--repo=')) out.repo = arg.slice('--repo='.length);
    else if (arg.startsWith('--out-dir=')) out.outDir = arg.slice('--out-dir='.length);
    else if (arg.startsWith('--docs-dir=')) out.docsDir = arg.slice('--docs-dir='.length);
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
const result = writeTradeLayerAnalysisArtifacts({
  repoPath: args.repo,
  outDir: path.resolve(args.outDir),
  docsDir: path.resolve(args.docsDir)
});

console.log(JSON.stringify({
  ok: true,
  inventoryId: result.inventory.inventoryId,
  namespaceMapId: result.namespaceMap.namespaceMapId,
  matrixId: result.portMatrix.matrixId,
  inventoryPath: result.inventoryPath,
  namespaceMapPath: result.namespaceMapPath,
  portMatrixPath: result.portMatrixPath,
  docPath: result.docPath
}, null, 2));
