'use strict';

const fs = require('fs');
const path = require('path');
const { hashCanonical } = require('./hash_utils');

const DEFAULT_TRADELAYER_REPO = 'C:\\projects\\tradelayer.js';
const TX_TYPE_COUNT = 36;

const TX_TYPE_NAMES = Object.freeze({
  0: 'Activate TradeLayer',
  1: 'Token Issue',
  2: 'Send',
  3: 'Trade Token For UTXO',
  4: 'Commit Token',
  5: 'On-chain Token For Token',
  6: 'Cancel Order',
  7: 'Create Whitelist',
  8: 'Update Admin',
  9: 'Issue Or Revoke Attestation',
  10: 'AMM Pool',
  11: 'Grant Managed Token',
  12: 'Redeem Managed Token',
  13: 'Create Oracle',
  14: 'Publish Oracle Data',
  15: 'Close Oracle',
  16: 'Create Future Contract Series',
  17: 'Exercise Derivative',
  18: 'Trade Contract On-chain',
  19: 'Trade Contract Channel',
  20: 'Trade Tokens Channel',
  21: 'Withdrawal',
  22: 'Transfer',
  23: 'Settle Channel PNL',
  24: 'Mint Synthetic',
  25: 'Redeem Synthetic',
  26: 'Pay To Tokens',
  27: 'Option Trade',
  28: 'Trade Bai Urbun',
  29: 'Trade Murabaha',
  30: 'Stake Fraud Proof',
  31: 'King Settle',
  32: 'Batch Move ZK Rollup',
  33: 'Colored Coin',
  34: 'Cross Layer Bridge',
  35: 'Smart Contract Bind'
});

const TX_FAMILIES = Object.freeze({
  registry_admin: [0, 7, 8, 9, 13, 15],
  fungible_token: [1, 2, 11, 12, 24, 25, 26],
  utxo_colored_bitvm: [3, 4, 5, 30, 33, 34, 35],
  contract_margin_market: [6, 10, 16, 17, 18, 27, 28, 29],
  channel_scaling_batch: [19, 20, 21, 22, 23, 31, 32],
  oracle_market_data: [14]
});

const TX_STATE_HINTS = Object.freeze({
  0: ['activations', 'consensus'],
  1: ['propertyList', 'tallyMap', 'tallyMapDelta'],
  2: ['tallyMap', 'tallyMapDelta'],
  3: ['tallyMap', 'tallyMapDelta', 'txIndex', 'coloredCoins'],
  4: ['tallyMap', 'tallyMapDelta', 'channels', 'channelDelta'],
  5: ['orderBooks', 'tallyMap', 'tallyMapDelta', 'tradeHistory'],
  6: ['orderBooks'],
  7: ['clearlists'],
  8: ['propertyList', 'oracleList', 'clearlists'],
  9: ['attestations', 'clearlists'],
  10: ['ammRegistry', 'ammState', 'tallyMap', 'tallyMapDelta', 'contractList'],
  11: ['propertyList', 'tallyMap', 'tallyMapDelta', 'procedural'],
  12: ['propertyList', 'tallyMap', 'tallyMapDelta', 'procedural'],
  13: ['oracleList'],
  14: ['oracleData', 'oracleList'],
  15: ['oracleList'],
  16: ['contractList', 'oracleList', 'propertyList', 'marginMaps'],
  17: ['contractList', 'marginMaps', 'marginMapDelta', 'tallyMap', 'tallyMapDelta'],
  18: ['contractList', 'marginMaps', 'marginMapDelta', 'orderBooks', 'tradeHistory', 'tallyMap', 'tallyMapDelta'],
  19: ['channels', 'channelDelta', 'marginMaps', 'marginMapDelta', 'orderBooks'],
  20: ['channels', 'channelDelta', 'orderBooks', 'tallyMap', 'tallyMapDelta'],
  21: ['channels', 'channelDelta', 'withdrawQueue', 'tallyMap', 'tallyMapDelta'],
  22: ['channels', 'channelDelta'],
  23: ['channels', 'channelDelta', 'marginMaps', 'marginMapDelta', 'scaling'],
  24: ['vaults', 'syntheticTokens', 'marginMaps', 'tallyMap', 'tallyMapDelta'],
  25: ['vaults', 'syntheticTokens', 'marginMaps', 'tallyMap', 'tallyMapDelta'],
  26: ['tallyMap', 'tallyMapDelta'],
  27: ['contractList', 'marginMaps', 'marginMapDelta', 'orderBooks', 'tradeHistory'],
  28: ['channels', 'iou', 'tallyMap', 'tallyMapDelta'],
  29: ['channels', 'iou', 'tallyMap', 'tallyMapDelta'],
  30: ['oracleData', 'oracleList', 'procedural', 'bitvmCache', 'tallyMap', 'tallyMapDelta'],
  31: ['scaling', 'channels', 'channelDelta', 'tallyMap', 'tallyMapDelta'],
  32: ['scaling', 'consensus'],
  33: ['coloredCoins', 'tallyMap', 'tallyMapDelta', 'propertyList'],
  34: ['consensus'],
  35: ['consensus']
});

function resolveTradeLayerRepoPath(repoPath = DEFAULT_TRADELAYER_REPO) {
  const resolved = path.resolve(repoPath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`TradeLayer.js repo not found: ${resolved}`);
  }
  return resolved;
}

function readRepoFile(repoPath, relativePath) {
  const filePath = path.join(repoPath, relativePath);
  if (!fs.existsSync(filePath)) {
    throw new Error(`missing TradeLayer source file: ${filePath}`);
  }
  return fs.readFileSync(filePath, 'utf8');
}

function extractFunctionBody(content, anchorRegex) {
  const anchorMatch = content.match(anchorRegex);
  if (!anchorMatch) return '';
  const start = anchorMatch.index;
  const open = content.indexOf('{', start);
  if (open < 0) return '';
  let depth = 0;
  for (let i = open; i < content.length; i += 1) {
    const ch = content[i];
    if (ch === '{') depth += 1;
    if (ch === '}') {
      depth -= 1;
      if (depth === 0) return content.slice(open, i + 1);
    }
  }
  return '';
}

function extractSwitchCases(functionBody) {
  const cases = new Map();
  const re = /case\s+(\d+)\s*:/g;
  const matches = [];
  let match;
  while ((match = re.exec(functionBody)) !== null) {
    matches.push({ txType: Number(match[1]), start: match.index, bodyStart: re.lastIndex });
  }
  for (let i = 0; i < matches.length; i += 1) {
    const current = matches[i];
    const next = matches[i + 1];
    cases.set(current.txType, functionBody.slice(current.bodyStart, next ? next.start : functionBody.length));
  }
  return cases;
}

function extractCalledMember(caseBody, objectName) {
  const re = new RegExp(`${objectName}\\.([A-Za-z0-9_]+)`, 'g');
  const out = [];
  let match;
  while ((match = re.exec(caseBody)) !== null) {
    if (!out.includes(match[1])) out.push(match[1]);
  }
  return out;
}

function familyForTxType(txType) {
  for (const [family, members] of Object.entries(TX_FAMILIES)) {
    if (members.includes(Number(txType))) return family;
  }
  return 'unclassified';
}

function parseCategoriesFromDb(dbSource) {
  const match = dbSource.match(/const\s+categories\s*=\s*\[([\s\S]*?)\]\s*;/);
  if (!match) return [];
  const re = /'([^']+)'|"([^"]+)"/g;
  const categories = [];
  let item;
  while ((item = re.exec(match[1])) !== null) {
    categories.push(item[1] || item[2]);
  }
  return categories;
}

function sourceDigestForFiles(repoPath, files) {
  const inputs = files.map(relativePath => ({
    path: relativePath,
    sha256: hashCanonical(readRepoFile(repoPath, relativePath))
  }));
  return {
    files: inputs,
    digest: hashCanonical(inputs)
  };
}

function buildProtocolInventory(repoPathInput = DEFAULT_TRADELAYER_REPO) {
  const repoPath = resolveTradeLayerRepoPath(repoPathInput);
  const typesSource = readRepoFile(repoPath, 'src/types.js');
  const encoderSource = readRepoFile(repoPath, 'src/txEncoder.js');
  const decoderSource = readRepoFile(repoPath, 'src/txDecoder.js');
  const validitySource = readRepoFile(repoPath, 'src/validity.js');
  const logicSource = readRepoFile(repoPath, 'src/logic.js');

  const encodeCases = extractSwitchCases(extractFunctionBody(typesSource, /encodePayload\s*:\s*\(/));
  const decodeCases = extractSwitchCases(extractFunctionBody(typesSource, /decodePayload\s*:\s*async\s*\(/));
  const logicCases = extractSwitchCases(extractFunctionBody(logicSource, /async\s+typeSwitch\s*\(/));

  const txTypes = [];
  for (let txType = 0; txType < TX_TYPE_COUNT; txType += 1) {
    const encodeCaseBody = encodeCases.get(txType) || '';
    const decodeCaseBody = decodeCases.get(txType) || '';
    const logicCaseBody = logicCases.get(txType) || '';
    const encoders = extractCalledMember(encodeCaseBody, 'Encode');
    const decoders = extractCalledMember(decodeCaseBody, 'Decode');
    const validators = extractCalledMember(decodeCaseBody, 'Validity');
    const logicHandlers = extractCalledMember(logicCaseBody, 'Logic');
    const status = {
      encodeCasePresent: encodeCases.has(txType),
      decodeCasePresent: decodeCases.has(txType),
      logicCasePresent: logicCases.has(txType),
      encoderDefined: encoders.every(name => new RegExp(`${name}\\s*[:(]`).test(encoderSource)),
      decoderDefined: decoders.every(name => new RegExp(`${name}\\s*[:(]`).test(decoderSource)),
      validatorReferenced: validators.length > 0,
      validatorDefined: validators.every(name => new RegExp(`${name}\\s*[:(]`).test(validitySource)),
      logicHandlerReferenced: logicHandlers.length > 0
    };

    txTypes.push({
      txType,
      name: TX_TYPE_NAMES[txType] || `Unknown ${txType}`,
      family: familyForTxType(txType),
      encoder: encoders[0] || null,
      decoder: decoders[0] || null,
      validators,
      logicHandler: logicHandlers[0] || null,
      stateNamespaces: TX_STATE_HINTS[txType] || [],
      status,
      gaps: Object.entries(status)
        .filter(([, ok]) => ok === false)
        .map(([key]) => key)
    });
  }

  const sources = sourceDigestForFiles(repoPath, [
    'src/types.js',
    'src/txEncoder.js',
    'src/txDecoder.js',
    'src/validity.js',
    'src/logic.js',
    'src/db.js',
    'src/consensus.js'
  ]);

  const inventoryCore = {
    protocol: 'tlzk_tradelayer_protocol_inventory_v1',
    tradeLayerRepo: repoPath,
    txTypeCount: TX_TYPE_COUNT,
    sourcesDigest: sources.digest,
    txTypes
  };

  return {
    kind: 'tlzk_tradelayer_protocol_inventory',
    inventoryId: hashCanonical(inventoryCore),
    inventoryCore,
    sourceFiles: sources.files
  };
}

function buildStateNamespaceMap(repoPathInput = DEFAULT_TRADELAYER_REPO) {
  const repoPath = resolveTradeLayerRepoPath(repoPathInput);
  const dbSource = readRepoFile(repoPath, 'src/db.js');
  const categories = parseCategoriesFromDb(dbSource);
  const namespaces = categories.map(name => ({
    name,
    rootName: `${name}Root`,
    leafKey: '_id',
    canonicalValue: 'NeDB document with volatile loader fields stripped, keys sorted, numeric values normalized before Cairo use.',
    proofRole: name.endsWith('Delta') || ['tallyMapDelta', 'marginMapDelta', 'channelDelta'].includes(name)
      ? 'append_delta_log'
      : 'state_namespace'
  }));

  const mapCore = {
    protocol: 'tlzk_state_namespace_map_v1',
    tradeLayerRepo: repoPath,
    namespaceCount: namespaces.length,
    namespaces
  };

  return {
    kind: 'tlzk_state_namespace_map',
    namespaceMapId: hashCanonical(mapCore),
    mapCore
  };
}

function buildKernelPortMatrix(inventory = buildProtocolInventory()) {
  const implementedJsKernels = new Set([
    0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 30, 33
  ]);
  const pseudocodeCairo = new Set([
    0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 30, 33
  ]);
  const priorityOne = new Set([0, 1, 2, 11, 12, 13, 14, 30, 33]);
  const priorityTwo = new Set([3, 4, 5, 16, 18, 23, 24, 25, 27, 31, 32]);

  const rows = inventory.inventoryCore.txTypes.map(tx => {
    let implementationStage = 'analyzed_only';
    if (implementedJsKernels.has(tx.txType)) implementationStage = 'prototype_js_kernel';
    if (tx.gaps.length > 0 && !implementedJsKernels.has(tx.txType)) implementationStage = 'needs_source_reconciliation';

    return {
      txType: tx.txType,
      name: tx.name,
      family: tx.family,
      implementationStage,
      portPriority: priorityOne.has(tx.txType) ? 1 : priorityTwo.has(tx.txType) ? 2 : 3,
      cairoStatus: pseudocodeCairo.has(tx.txType) ? 'pseudocode_boundary' : 'not_started',
      stwoStatus: implementedJsKernels.has(tx.txType) ? 'receipt_shape_only' : 'not_started',
      requiredNamespaces: tx.stateNamespaces,
      sourceGaps: tx.gaps
    };
  });

  const matrixCore = {
    protocol: 'tlzk_kernel_port_matrix_v1',
    inventoryId: inventory.inventoryId,
    rows
  };

  return {
    kind: 'tlzk_kernel_port_matrix',
    matrixId: hashCanonical(matrixCore),
    matrixCore
  };
}

function writeJson(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`);
}

function buildProtocolSweepMarkdown({ inventory, namespaceMap, portMatrix }) {
  const txRows = inventory.inventoryCore.txTypes.map(tx => {
    const matrixRow = portMatrix.matrixCore.rows.find(row => row.txType === tx.txType);
    const gaps = tx.gaps.length ? tx.gaps.join(', ') : 'none';
    return `| ${tx.txType} | ${tx.name} | ${tx.family} | ${tx.encoder || ''} | ${tx.decoder || ''} | ${(tx.validators || []).join(', ')} | ${tx.logicHandler || ''} | ${matrixRow.implementationStage} | ${gaps} |`;
  });

  return [
    '# TradeLayer Cairo Protocol Sweep',
    '',
    'This document is generated by TLZK from the local TradeLayer.js source tree. It is the working inventory for porting tx0-tx35 into Cairo kernels and STWO-aggregated batch checkpoints.',
    '',
    `- Inventory ID: \`${inventory.inventoryId}\``,
    `- Namespace map ID: \`${namespaceMap.namespaceMapId}\``,
    `- Port matrix ID: \`${portMatrix.matrixId}\``,
    `- State namespaces: ${namespaceMap.mapCore.namespaceCount}`,
    '',
    '## Port Strategy',
    '',
    '1. Keep TradeLayer.js as the source of truth and produce deterministic JS traces before each Cairo port.',
    '2. Prove a bounded transition from one canonical state root to the next, not the whole chain history at once.',
    '3. Chain per-tx receipts into a batch checkpoint and aggregate with STWO on snacksack for large batches.',
    '',
    '## Transaction Inventory',
    '',
    '| Tx | Name | Family | Encoder | Decoder | Validators | Logic | Stage | Gaps |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...txRows,
    '',
    '## Namespace Roots',
    '',
    ...namespaceMap.mapCore.namespaces.map(ns => `- \`${ns.name}\` -> \`${ns.rootName}\` (${ns.proofRole})`),
    ''
  ].join('\n');
}

function writeTradeLayerAnalysisArtifacts(options = {}) {
  const repoPath = resolveTradeLayerRepoPath(options.repoPath || DEFAULT_TRADELAYER_REPO);
  const outDir = options.outDir || path.join(path.resolve(__dirname, '..'), 'artifacts');
  const docsDir = options.docsDir || path.join(path.resolve(__dirname, '..'), 'docs');
  const inventory = buildProtocolInventory(repoPath);
  const namespaceMap = buildStateNamespaceMap(repoPath);
  const portMatrix = buildKernelPortMatrix(inventory);

  const inventoryPath = path.join(outDir, 'protocol_inventory.json');
  const namespaceMapPath = path.join(outDir, 'state_namespace_map.json');
  const portMatrixPath = path.join(outDir, 'kernel_port_matrix.json');
  const docPath = path.join(docsDir, 'PROTOCOL_SWEEP.md');

  writeJson(inventoryPath, inventory);
  writeJson(namespaceMapPath, namespaceMap);
  writeJson(portMatrixPath, portMatrix);
  fs.mkdirSync(docsDir, { recursive: true });
  fs.writeFileSync(docPath, buildProtocolSweepMarkdown({ inventory, namespaceMap, portMatrix }));

  return {
    inventoryPath,
    namespaceMapPath,
    portMatrixPath,
    docPath,
    inventory,
    namespaceMap,
    portMatrix
  };
}

module.exports = {
  DEFAULT_TRADELAYER_REPO,
  TX_TYPE_COUNT,
  TX_TYPE_NAMES,
  TX_FAMILIES,
  TX_STATE_HINTS,
  resolveTradeLayerRepoPath,
  extractFunctionBody,
  extractSwitchCases,
  buildProtocolInventory,
  buildStateNamespaceMap,
  buildKernelPortMatrix,
  buildProtocolSweepMarkdown,
  writeTradeLayerAnalysisArtifacts
};
