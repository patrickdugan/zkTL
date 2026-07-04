# Snacksack Proof Bench

TLZK uses snacksack for memory-heavy Cairo/STWO proving runs.

- Tailscale host: `snacksack-ms-7d32`
- Tailscale IP observed locally: `100.104.29.97`
- SSH user: `snacksack`
- Default mode: bundled STWO Cairo batch-binding proof.

Run:

```powershell
npm run workflow:remote
```

After an existing local replay/batch already exists, run only the remote leg:

```powershell
npm run prove:snacksack -- --% -Batch artifacts\cairo_inputs\batch_checkpoint_latest.json
```

For the old lightweight parse benchmark:

```powershell
npm run prove:snacksack:receipt
```

The default prover is `scripts/tlzk_stwo_batch_prover.sh`. It builds a small Cairo executable on snacksack, converts `batch.json` into Cairo arguments, runs StarkWare's STWO Cairo `run_and_prove --verify`, and packages the proof, executable, claim, logs, and hashes into `receipts.tgz`.

Set `TLZK_REMOTE_PROVER` to a shell command that accepts `batch.json` as its first argument to override the bundled prover.

Current caveat: the bundled proof binds the TLZK batch public data. It is a real STWO Cairo proof, but not yet the full TradeLayer tx2/tx14 transition kernel in Cairo.

Each run copies back:

- `receipts.tgz`
- `prover.log`
- `time.log`
- `receipts.sha256`

Benchmark summaries live in `docs/PROOF_BENCHMARKS.md`.
