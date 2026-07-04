# Web Wallet Sync Bundle

This artifact is the browser-oriented bootstrap path for a TradeLayer wallet. It combines a signed checkpoint announcement set, a TL state checkpoint, Raito-backed OP_RETURN claims, and balance Merkle branches.

## Current Bundle

- Bundle ID: `63f0920439b4967c24aeda751727ca7fe9a1972059b3134b5e345a743a5d82d1`
- Checkpoint ID: `3573f02e0c7ce443e6d52c5a3ffe8a2648438d0a3b39a45350c6ca267010cf86`
- Announcement set ID: `840be4a25a5830aa5ae78c31cfb65340cdd4c2302b80a2c6c6e0f44744e6b6f2`
- State root: `3d8b04feb708ab332ca3d45a9d7eeb661a0e5c34a5d899ca3ebba24c58e309be`
- Balances root: `8a5e0d309865d252e247133aa31c7e6fc0af264c08019453500365deb6595432`
- Raito claims: `23`
- Raito proof-ready: `true`
- Balance proofs: `13`

## Wallet Flow

1. Fetch `web_wallet_sync_bundle_latest.json`.
2. Verify the bundle hash, checkpoint hash, and checkpoint announcement signatures.
3. Verify each balance Merkle branch against the balances namespace root inside the checkpoint.
4. Verify each OP_RETURN claim payload hash and script hash, then ask Raito for compressed inclusion evidence instead of syncing Bitcoin Core to the checkpoint height.
5. Run TradeLayer replay in JavaScript from the checkpoint tail boundary forward.
6. Run the STARK verifier in a Web Worker once the full Cairo transition proof replaces the current batch-binding proof.

## Worker And WASM Path

- `browser/tlzk_wallet_sync_worker.js` is the UI-thread isolation template.
- `wasm/tlzk_verifier` is the Rust verifier crate with bounded announcement and sync-bundle memory limits.
- `npm run wasm:check` verifies the Rust crate locally; install `wasm-pack` or add the `wasm32-unknown-unknown` target to emit browser artifacts.

## Reliability Boundary

The current bundle is enough to prototype fast verified sync. It still treats the STWO proof as a batch-binding proof, so production wallets should keep local replay/fallback enabled until full Cairo transition proofs and Raito compressed inclusion proofs are wired end to end.
