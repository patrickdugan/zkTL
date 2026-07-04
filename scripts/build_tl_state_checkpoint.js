'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const {
  buildTlStateBootstrapCheckpoint,
  verifyAggregatedBatchCheckpoint,
  verifyTlStateBootstrapCheckpoint
} = require('../src/state_checkpoint');

const REPO_ROOT = path.resolve(__dirname, '..');

function repoPath(...parts) {
  return path.join(REPO_ROOT, ...parts);
}

function toRepoRelative(filePath) {
  if (!filePath) return '';
  return path.relative(REPO_ROOT, path.resolve(filePath)).replace(/\\/g, '/');
}

function parseArgs(argv) {
  return argv.reduce((acc, arg) => {
    if (!arg.startsWith('--')) return acc;
    const [rawKey, ...rest] = arg.slice(2).split('=');
    acc[rawKey] = rest.length ? rest.join('=') : 'true';
    return acc;
  }, {});
}

function readJsonIfExists(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return null;
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function sha256FileIfExists(filePath) {
  if (!filePath || !fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) return '';
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function ensureParentDir(filePath) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
}

function findLatestProofRun(baseDir) {
  if (!fs.existsSync(baseDir)) return '';
  const dirs = fs.readdirSync(baseDir, { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .map(entry => {
      const fullPath = path.join(baseDir, entry.name);
      return { fullPath, mtimeMs: fs.statSync(fullPath).mtimeMs };
    })
    .sort((a, b) => b.mtimeMs - a.mtimeMs);
  return dirs[0]?.fullPath || '';
}

function extractJsonObjects(text) {
  const objects = [];
  let depth = 0;
  let start = -1;
  let inString = false;
  let escape = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (escape) {
      escape = false;
      continue;
    }
    if (ch === '\\' && inString) {
      escape = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      continue;
    }
    if (inString) continue;
    if (ch === '{') {
      if (depth === 0) start = i;
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0 && start >= 0) {
        const slice = text.slice(start, i + 1);
        try {
          objects.push(JSON.parse(slice));
        } catch (_) {
          // Ignore non-JSON brace groups in tool output.
        }
        start = -1;
      }
    }
  }

  return objects;
}

function parseProofBinding(proofRun, batch) {
  if (!proofRun) {
    return { mode: 'none', status: 'missing-proof-run' };
  }
  const logPath = path.join(proofRun, 'prover.log');
  if (!fs.existsSync(logPath)) {
    return {
      mode: 'none',
      status: 'missing-prover-log',
      proofRun: toRepoRelative(proofRun)
    };
  }

  const objects = extractJsonObjects(fs.readFileSync(logPath, 'utf8'));
  const claim = objects.reverse().find(entry =>
    entry &&
    entry.kind === 'tlzk_stwo_batch_binding_claim' &&
    (entry.mode === 'stwo-cairo' || entry.proofSha256)
  );

  if (!claim) {
    return {
      mode: 'none',
      status: 'missing-proof-claim',
      proofRun: toRepoRelative(proofRun)
    };
  }

  const batchCore = batch?.batchCore || {};
  const verified = Boolean(
    batch &&
    claim.batchId === batch.batchId &&
    claim.transitionRoot === batchCore.transitionRoot &&
    claim.finalStateRoot === batchCore.finalStateRoot &&
    Number(claim.receiptCount || 0) === (batchCore.receiptIds || []).length
  );

  return {
    mode: String(claim.mode || 'stwo-cairo'),
    status: verified ? 'batch-proof-matches' : 'proof-binding-stale-or-missing',
    proofRun: toRepoRelative(proofRun),
    programSha256: String(claim.programSha256 || ''),
    proofSha256: String(claim.proofSha256 || ''),
    proofBytes: Number(claim.proofBytes || 0),
    batchId: String(claim.batchId || ''),
    transitionRoot: String(claim.transitionRoot || ''),
    finalStateRoot: String(claim.finalStateRoot || ''),
    receiptCount: Number(claim.receiptCount || 0),
    validReceiptCount: Number(claim.validReceiptCount || 0),
    bindingCommitment: String(claim.bindingCommitment || ''),
    field: String(claim.field || ''),
    verified
  };
}

function buildSourceArtifacts(paths) {
  return Object.entries(paths)
    .filter(([, filePath]) => filePath && fs.existsSync(filePath))
    .map(([role, filePath]) => ({
      role,
      path: toRepoRelative(filePath),
      sha256: sha256FileIfExists(filePath),
      kind: fs.statSync(filePath).isDirectory() ? 'directory' : 'file'
    }));
}

function writeMarkdownDoc(filePath, checkpoint) {
  const core = checkpoint.checkpointCore;
  const snapshot = core.snapshot;
  const batch = core.batchBinding;
  const txindex = core.txindexBinding;
  const proof = core.proofBinding;
  const lines = [
    '# TL State Bootstrap Checkpoint',
    '',
    'This artifact turns a fully replayed TradeLayer state into a compact bootstrap anchor. A node can accept the checkpoint root, verify the receipt chain and proof binding, then replay only the tail window from live chain data.',
    '',
    '## Current Checkpoint',
    '',
    `- Checkpoint ID: \`${checkpoint.checkpointId}\``,
    `- Network: \`${core.network}\` / \`${core.tradeLayerNetwork}\``,
    `- Snapshot state root: \`${snapshot.stateRoot}\``,
    `- Protocol replay root: \`${snapshot.protocolReplayRoot}\``,
    `- Namespace root: \`${snapshot.namespaceRoot}\` (${snapshot.namespaceCount} namespaces)`,
    `- Snapshot artifact hash: \`${snapshot.artifactHash || 'n/a'}\``,
    '',
    '## Signed Announcements',
    '',
    'Checkpoint artifacts are not enough by themselves for lightweight bootstrap. Independent runners should sign an announcement over the checkpoint ID, state root, batch root, txindex manifest, and proof hash.',
    '',
    'Use `npm run tl:announce` to emit `artifacts/tl_state_checkpoints/announcement_latest.json` and `announcement_set_latest.json`. The package script emits a 2-of-3 deterministic dev quorum; production runners should set `TLZK_CHECKPOINT_PRIVATE_KEY_PEM` or pass `--private-key=...` from independent machines.',
    '',
    '## Replay Binding',
    '',
    `- Batch ID: \`${batch.batchId || 'n/a'}\``,
    `- Transition root: \`${batch.transitionRoot || 'n/a'}\``,
    `- Receipt count: \`${batch.receiptCount || 0}\``,
    `- Height window: \`${batch.startHeight || 0}..${batch.endHeight || 0}\``,
    '',
    '## Txindex Binding',
    '',
    `- Manifest ID: \`${txindex.manifestId || 'n/a'}\``,
    `- Txindex ID: \`${txindex.txindexId || 'n/a'}\``,
    `- Claims: \`${txindex.bitcoinProofReadyCount || 0}/${txindex.claimCount || 0}\` bitcoin proof ready`,
    `- OP_RETURN payload root: \`${txindex.opReturnPayloadRoot || 'n/a'}\``,
    '',
    '## Proof Binding',
    '',
    `- Mode: \`${proof.mode || 'none'}\``,
    `- Status: \`${proof.status || 'n/a'}\``,
    `- Program SHA256: \`${proof.programSha256 || 'n/a'}\``,
    `- Proof SHA256: \`${proof.proofSha256 || 'n/a'}\``,
    `- Proof bytes: \`${proof.proofBytes || 0}\``,
    `- Binding commitment: \`${proof.bindingCommitment || 'n/a'}\``,
    '',
    '## Bootstrap Flow',
    '',
    '1. Download the latest checkpoint artifact and verify `checkpointId == hashCanonical(checkpointCore)`.',
    '2. Check that `batchBinding.finalStateRoot` equals `snapshot.stateRoot`.',
    '3. Check that the STWO proof binding has the same batch ID, transition root, final state root, and receipt count.',
    '4. Check the txindex manifest root for the OP_RETURN payload sequence used by the replay.',
    '5. Materialize state at `snapshot.stateRoot`, then replay the configured tail window from Bitcoin testnet4 chain data.',
    '',
    '## Why It Matters',
    '',
    'This gives a light TradeLayer node a defensible bootstrap path: the expensive historical replay can be proven and checkpointed once, while live nodes keep validating recent blocks and fraud challenge data.',
    '',
    '## Open Work',
    '',
    '- Replace the batch-binding proof with a full Cairo transition proof for each supported tx type.',
    '- Keep the Raito bridge aligned so the txindex proof can be fetched as a compressed chain inclusion witness.',
    '- Publish signed checkpoint announcements from multiple independent runners before treating this as production bootstrap infrastructure.',
    ''
  ];
  ensureParentDir(filePath);
  fs.writeFileSync(filePath, `${lines.join('\n')}\n`);
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const statePath = path.resolve(args.state || repoPath('artifacts', 'tradelayer_cairo_state_kernel_latest.json'));
  const replayPath = path.resolve(args.replay || repoPath('artifacts', 'cairo_replay', 'replay_latest.json'));
  const batchPath = path.resolve(args.batch || repoPath('artifacts', 'cairo_inputs', 'batch_checkpoint_latest.json'));
  const manifestPath = path.resolve(args.manifest || repoPath('artifacts', 'raito_txindex_manifest_latest.json'));
  const proofRun = args['proof-run']
    ? path.resolve(args['proof-run'])
    : findLatestProofRun(repoPath('artifacts', 'snacksack_proof_runs'));
  const outPath = path.resolve(args.out || repoPath('artifacts', 'tl_state_checkpoints', 'checkpoint_latest.json'));
  const docPath = path.resolve(args.doc || repoPath('docs', 'TL_STATE_BOOTSTRAP_CHECKPOINT.md'));

  const stateSource = readJsonIfExists(statePath);
  const replaySource = readJsonIfExists(replayPath) || stateSource;
  const batch = readJsonIfExists(batchPath);
  const manifest = readJsonIfExists(manifestPath);

  if (!stateSource) {
    throw new Error(`Missing state artifact: ${statePath}`);
  }
  if (!batch) {
    throw new Error(`Missing batch checkpoint: ${batchPath}`);
  }

  const batchVerification = verifyAggregatedBatchCheckpoint(batch);
  if (!batchVerification.ok) {
    throw new Error(`Invalid batch checkpoint: ${batchVerification.reason}`);
  }

  const proofBinding = parseProofBinding(proofRun, batch);
  const checkpoint = buildTlStateBootstrapCheckpoint({
    network: args.network || 'bitcoin-testnet4',
    tradeLayerNetwork: args['tl-network'] || args.tradeLayerNetwork || 'BTCTEST',
    stateSource,
    stateArtifactHash: sha256FileIfExists(statePath),
    stateArtifactPath: toRepoRelative(statePath),
    replaySource,
    batch,
    manifest,
    proofBinding,
    bootstrapPolicy: {
      tailReplayBlocks: Number(args['tail-replay-blocks'] || 144)
    }
  });

  const checkpointVerification = verifyTlStateBootstrapCheckpoint(checkpoint);
  if (!checkpointVerification.ok) {
    throw new Error(`Invalid bootstrap checkpoint: ${checkpointVerification.reason}`);
  }

  const output = {
    ...checkpoint,
    evidence: {
      sourceArtifacts: buildSourceArtifacts({
        state: statePath,
        replay: replayPath,
        batch: batchPath,
        txindexManifest: manifestPath,
        proofRun
      }),
      verification: {
        bootstrapCheckpoint: checkpointVerification,
        aggregatedBatch: batchVerification
      }
    }
  };

  ensureParentDir(outPath);
  fs.writeFileSync(outPath, `${JSON.stringify(output, null, 2)}\n`);
  writeMarkdownDoc(docPath, output);

  console.log(JSON.stringify({
    kind: 'tlzk_tl_state_bootstrap_checkpoint_build',
    checkpointId: output.checkpointId,
    stateRoot: output.checkpointCore.snapshot.stateRoot,
    batchId: output.checkpointCore.batchBinding.batchId,
    proofStatus: output.checkpointCore.proofBinding.status,
    out: toRepoRelative(outPath),
    doc: toRepoRelative(docPath)
  }, null, 2));
}

if (require.main === module) {
  main();
}
