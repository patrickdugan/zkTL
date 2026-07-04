# TLZK

Canonical repo: `https://github.com/patrickdugan/zkTL`

TLZK is a standalone prototype for a TradeLayer proof kernel:

- Raito-shaped Bitcoin OP_RETURN inclusion receipts.
- Canonical TradeLayer state roots over balances, channel balances, margin maps, trade history, withdrawal queues, order books, whitelists, attestations, AMM pools, colored commitments, fee caches, properties, oracles, activations, and parser metadata.
- Typed transition kernels for tx0 activations, tx1 token issues, tx2 sends, tx3 UTXO spot trades, tx4 channel commits, tx5 matched token-token spot settlements, tx6 order cancellations, tx7-tx9 whitelist/admin/attestation flow, tx10 AMM provisioning, tx11-tx12 managed grant/redeem, tx13 oracle creation, tx14 oracle price publications, tx15 oracle close, tx16 contract series creation, tx17 derivative exercise, tx18 on-chain contract trades, tx19 channel contract trades, tx20 channel token trades, tx21 channel withdrawals, tx22 channel transfers, tx23 channel PNL route commitments, tx30 state-oracle route relays, and tx33 hybrid colored/TAP exports.
- Protocol replay coverage for every TradeLayer tx0-tx35 payload as an auditable OP_RETURN binding.
- Batch checkpoints that can be accepted optimistically by BitVM and challenged by opening one disputed transition.
- A TradeLayer.js protocol analyzer for tx0-tx35 Cairo/STWO port planning.

The current version is intentionally bounded. It does not prove full TradeLayer consensus history. It commits prior history as an initial state root, proves ported transactions against touched DB witnesses, and records unported transaction types into a protocol replay root as explicit audit bindings.

## Run

```powershell
npm run analyze:tradelayer
npm test
npm run demo
npm run cairo:replay
npm run cairo:replay:coverage
npm run cairo:inputs
```

Remote workflow, including the snacksack proof handoff:

```powershell
npm run workflow:remote
```

The demo writes:

- `artifacts/tradelayer_cairo_state_kernel_latest.json`
- `artifacts/cairo_replay/replay_latest.json`
- `artifacts/cairo_replay/all_tx_type_coverage_latest.json`
- `docs/TLZK_KERNEL.md`

The analyzer writes:

- `artifacts/protocol_inventory.json`
- `artifacts/state_namespace_map.json`
- `artifacts/kernel_port_matrix.json`
- `docs/PROTOCOL_SWEEP.md`

For a Raito txindex manifest, provide the committed starting state explicitly:

```powershell
npm run cairo:replay -- --source=artifacts\raito_txindex_manifest_latest.json --initial-state=artifacts\tradelayer_cairo_state_kernel_latest.json --default-sender=<wallet-address>
```

To replay that manifest without halting on unported or currently invalid kernels, add `--coverage-all`. This binds each tx envelope into the protocol replay root while marking whether it was handled by a strict state kernel or by audit replay:

```powershell
npm run cairo:replay -- --source=artifacts\raito_txindex_manifest_latest.json --initial-state=artifacts\tradelayer_cairo_state_kernel_latest.json --coverage-all --default-sender=<wallet-address>
```

The current staged manifest coverage output is `artifacts/cairo_replay/manifest_coverage_latest.json`.

## Boundary

Raito should prove that a Bitcoin testnet transaction contained a particular TradeLayer OP_RETURN payload. TLZK then proves the state transition implied by that payload:

1. OP_RETURN payload is included in a confirmed Bitcoin transaction.
2. Payload is decoded as a TradeLayer tx type.
3. The typed TradeLayer kernel checks activation, state witnesses, signatures or publisher authority, and arithmetic.
4. The replay engine computes the next state root from ordered tx envelopes; strict mode halts on missing kernels or invalid transitions.
5. Coverage mode records tx0-tx35 audit transitions for unported or invalid envelopes without claiming they changed balances or oracle state.
6. The Cairo/STWO input is derived from the replay trace, not from a claimed final state.
7. A batch checkpoint chains the roots across transitions.

Next kernels to add are tx24-tx29 synthetic/options/insurance-style flows, tx31-tx32 follow-on governance/commitment flows, fuller contract/orderbook matching history, tx10 contract-pool variants, tx30 stake/fraud actions beyond relay consumption, and the full tx5 orderbook queue/matching engine beyond direct matched settlement receipts.

## Snacksack

Use snacksack for high-memory proof runs over Tailscale:

```powershell
npm run workflow:remote
# or, after an existing local batch has already been built:
npm run prove:snacksack -- --% -Batch artifacts\cairo_inputs\batch_checkpoint_latest.json
```

The workflow runs local syntax checks, tests, demo generation, Cairo replay, Cairo batch input generation, then copies the batch to `snacksack@snacksack-ms-7d32`. By default it uses the bundled STWO Cairo batch-binding prover in `scripts/tlzk_stwo_batch_prover.sh`, which builds a Cairo executable on snacksack, proves it with `run_and_prove --verify`, and pulls the proof bundle back to `artifacts/snacksack_proof_runs`.

The bundled proof binds the batch ID, transition root, final state root, receipt count, and valid receipt count. It is not yet full per-transition Cairo execution of the ported tx0-tx23, tx30, and tx33 kernels; the JS kernels define the current witness boundary for that port. Use `npm run prove:snacksack:receipt` for the old receipt-only parse benchmark, or set `TLZK_REMOTE_PROVER` to override the prover command.
