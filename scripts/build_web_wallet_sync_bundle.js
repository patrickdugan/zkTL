'use strict';

const fs = require('fs');
const path = require('path');

const {
  buildWebWalletSyncBundle,
  verifyWebWalletSyncBundle
} = require('../src/web_wallet_sync');

const REPO_ROOT = path.resolve(__dirname, '..');

function repoPath(...parts) {
  return path.join(REPO_ROOT, ...parts);
}

function toRepoRelative(filePath) {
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

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function parseBalanceRequests(raw) {
  if (!raw) return null;
  return String(raw)
    .split(',')
    .map(part => part.trim())
    .filter(Boolean)
    .map(part => {
      const [address, propertyId] = part.split(':');
      if (!address || propertyId === undefined) {
        throw new Error(`Balance request must be address:propertyId, got ${part}`);
      }
      return { address, propertyId: Number(propertyId) };
    });
}

function ensureParentDir(filePath) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
}

function writeMarkdownDoc(filePath, bundle) {
  const core = bundle.bundleCore;
  const lines = [
    '# Web Wallet Sync Bundle',
    '',
    'This artifact is the browser-oriented bootstrap path for a TradeLayer wallet. It combines a signed checkpoint announcement set, a TL state checkpoint, Raito-backed OP_RETURN claims, and balance Merkle branches.',
    '',
    '## Current Bundle',
    '',
    `- Bundle ID: \`${bundle.bundleId}\``,
    `- Checkpoint ID: \`${core.checkpointId}\``,
    `- Announcement set ID: \`${core.announcementSetId}\``,
    `- State root: \`${core.stateRoot}\``,
    `- Balances root: \`${core.balancesRoot}\``,
    `- Raito claims: \`${core.raitoClaimCount}\``,
    `- Raito proof-ready: \`${core.raitoProofReady}\``,
    `- Balance proofs: \`${bundle.balanceProofs.length}\``,
    '',
    '## Wallet Flow',
    '',
    '1. Fetch `web_wallet_sync_bundle_latest.json`.',
    '2. Verify the bundle hash, checkpoint hash, and checkpoint announcement signatures.',
    '3. Verify each balance Merkle branch against the balances namespace root inside the checkpoint.',
    '4. Verify each OP_RETURN claim payload hash and script hash, then ask Raito for compressed inclusion evidence instead of syncing Bitcoin Core to the checkpoint height.',
    '5. Run TradeLayer replay in JavaScript from the checkpoint tail boundary forward.',
    '6. Run the STARK verifier in a Web Worker once the full Cairo transition proof replaces the current batch-binding proof.',
    '',
    '## Worker And WASM Path',
    '',
    '- `browser/tlzk_wallet_sync_worker.js` is the UI-thread isolation template.',
    '- `wasm/tlzk_verifier` is the Rust verifier crate with bounded announcement and sync-bundle memory limits.',
    '- `npm run wasm:check` verifies the Rust crate locally; install `wasm-pack` or add the `wasm32-unknown-unknown` target to emit browser artifacts.',
    '',
    '## Reliability Boundary',
    '',
    'The current bundle is enough to prototype fast verified sync. It still treats the STWO proof as a batch-binding proof, so production wallets should keep local replay/fallback enabled until full Cairo transition proofs and Raito compressed inclusion proofs are wired end to end.'
  ];
  ensureParentDir(filePath);
  fs.writeFileSync(filePath, `${lines.join('\n')}\n`);
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const checkpointPath = path.resolve(args.checkpoint || repoPath('artifacts', 'tl_state_checkpoints', 'checkpoint_latest.json'));
  const announcementSetPath = path.resolve(args.announcements || repoPath('artifacts', 'tl_state_checkpoints', 'announcement_set_latest.json'));
  const manifestPath = path.resolve(args.manifest || repoPath('artifacts', 'raito_txindex_manifest_latest.json'));
  const statePath = path.resolve(args.state || repoPath('artifacts', 'tradelayer_cairo_state_kernel_latest.json'));
  const outPath = path.resolve(args.out || repoPath('artifacts', 'web_wallet_sync', 'web_wallet_sync_bundle_latest.json'));
  const docPath = path.resolve(args.doc || repoPath('docs', 'WEB_WALLET_SYNC.md'));

  const bundle = buildWebWalletSyncBundle({
    checkpoint: readJson(checkpointPath),
    announcementSet: readJson(announcementSetPath),
    manifest: readJson(manifestPath),
    stateArtifact: readJson(statePath),
    balanceRequests: parseBalanceRequests(args.balances)
  });

  const verification = verifyWebWalletSyncBundle(bundle);
  if (!verification.ok) {
    throw new Error(`Invalid web wallet sync bundle: ${verification.reason}`);
  }

  ensureParentDir(outPath);
  fs.writeFileSync(outPath, `${JSON.stringify(bundle, null, 2)}\n`);
  writeMarkdownDoc(docPath, bundle);

  console.log(JSON.stringify({
    kind: 'tlzk_web_wallet_sync_bundle_build',
    bundleId: bundle.bundleId,
    checkpointId: bundle.bundleCore.checkpointId,
    raitoClaimCount: bundle.bundleCore.raitoClaimCount,
    balanceProofCount: bundle.balanceProofs.length,
    out: toRepoRelative(outPath),
    doc: toRepoRelative(docPath)
  }, null, 2));
}

if (require.main === module) {
  main();
}
