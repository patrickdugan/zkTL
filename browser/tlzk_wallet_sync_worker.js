'use strict';

/*
 * Browser worker template.
 *
 * Bundle src/web_wallet_sync.js for the browser and expose it as
 * self.TLZKWalletSync before loading this worker. The worker keeps the
 * 9MB-ish STARK verifier/proof path off the UI thread and lets the wallet
 * stream progress stages.
 */

self.onmessage = async event => {
  const { id, type, bundle } = event.data || {};
  try {
    if (type !== 'verify-web-wallet-sync-bundle') {
      throw new Error(`unsupported worker message: ${type}`);
    }
    if (!self.TLZKWalletSync || typeof self.TLZKWalletSync.verifyWebWalletSyncBundle !== 'function') {
      throw new Error('TLZKWalletSync verifier bundle is not loaded');
    }

    self.postMessage({ id, type: 'progress', stage: 'verify-bundle-hash' });
    const result = await self.TLZKWalletSync.verifyWebWalletSyncBundle(bundle);
    self.postMessage({
      id,
      type: 'verified-web-wallet-sync-bundle',
      ok: Boolean(result.ok),
      result
    });
  } catch (err) {
    self.postMessage({
      id,
      type: 'verified-web-wallet-sync-bundle',
      ok: false,
      result: {
        ok: false,
        reason: err.message
      }
    });
  }
};
