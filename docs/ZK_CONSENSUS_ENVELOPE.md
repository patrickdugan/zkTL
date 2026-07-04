# ZK Consensus Envelope

This is the consensus-facing shape for ZK-driven token movement. TradeLayer consensus does not need a full Rust port: it needs a deterministic envelope, a selected verifier result, and bounded JS state mutation after the verifier accepts the public inputs.

## Current Demo

- Demo ID: `010faa7a6b69e384ac6bd59b6e8e47d68f1cb93ab6b6a2d70f2a73e0d4934ae6`
- Envelope ID: `150cb8fd78cc170325fa4093d7868229f4195da85c43333b9c8ca570d60b2271`
- Verifier: `tlzk_rust_wasm_v0`
- Proof type: `stwo-cairo-batch-binding-v1`
- Proof hash: `34c79919c10cc0bbb1f468e80cbdbbbb6c0f0adfd2bba963d00f79814581323f`
- Program hash: `5dc1b3cad73639027e02b5da3810b0fee9215d767851d5e4065e7e103679c79e`
- Movement root: `f0e7cbc770702198d63441db1c061a732da89710cee682f7c5cac24f3451dab0`
- Signed L1 tx hash: `8802f7660163abcf9b9457ac246fb313e7c152e9fc65a273d396a204fc544913`
- Batch L2 tx hash: `0e8dca2af30cca15d98a79a23b7d9b569a0badb7d81b7524d1da66689c364d56`
- Witness/DA blob hash: `9a46b45239b9da4967b6db45634a43e841b834e54165f43d1163f13997b386a5`
- Consensus transition: `4502689faa43d5223a6449e6e7939f2bfead6e56aea097aa18ea437443e7401f`

## Consensus Rule

1. Decode tx34 and load the witness envelope.
2. Verify `envelopeId`, `movementRoot`, `proofHash`, verifier ID, signed L1 tx hash, batch L2 tx hash, and DA blob hash.
3. Run the selected verifier, starting with `tlzk_rust_wasm_v0`.
4. Require the verifier result ID to bind the same envelope ID, proof hash, program hash, public-input hash, and DA blob hash.
5. Apply the token movement batch in JS consensus only after the verifier result is accepted.

## WASM Packaging

- `wasm/tlzk_verifier` exposes `verify_zk_consensus_envelope_json`.
- `browser/tlzk_consensus_zk_worker.js` is the worker wrapper for Electron/browser embedding.
- JS consensus applies tx34 after the worker result is included and rechecked against the envelope.

## Boundary

The current proof type is still `stwo-cairo-batch-binding-v1`. Once the full Cairo transition proof replaces that proof, the same envelope can carry the stronger verifier result without changing the tx34 movement rule.
