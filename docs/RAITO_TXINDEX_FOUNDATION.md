# Raito Txindex Foundation

This fixture turns a representative Bitcoin testnet4 TradeLayer transaction set into a Raito-facing inclusion manifest.

## Flow

1. Broadcast or dry-run a TradeLayer txindex fixture:

```powershell
npm run txindex:testnet4:dry
node scripts/stage_testnet4_txindex.js
```

To keep the full 23-step plan without spending sats, write a separate plan artifact:

```powershell
node scripts/stage_testnet4_txindex.js --dry-run --artifact=artifacts/testnet4_tradelayer_txindex_plan_latest.json
```

If a low-balance run stops part-way through, resume without rebroadcasting the
prefix and append the successful suffix into the same txindex artifact:

```powershell
node scripts/stage_testnet4_txindex.js --start-step=10 --append
```

2. Build the Raito manifest:

```powershell
npm run raito:txindex
```

3. Build the Raito SPV fetch job set:

```powershell
node scripts/build_raito_fetch_jobs.js --include-pending
node scripts/build_raito_fetch_jobs.js --include-pending --testnet4-local-bridge
```

4. Start or probe the local testnet4 bridge/MMR:

```powershell
npm run raito:testnet4:bridge
npm run raito:bridge:probe
```

For snacksack to consume your local bridge, bind the bridge on all interfaces and
use your Tailscale IP as the remote bridge URL:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/start_raito_testnet4_bridge.ps1 -RpcHost 0.0.0.0:5000
$env:RAITO_TESTNET4_BRIDGE_URL = "http://<your-tailscale-ip>:5000"
npm run raito:testnet4:snacksack
```

`--dev` mode in `raito-spv-client` only uses the local bridge for the MMR/block
proof side and relaxes strict chain-state equality checks. The heavy Cairo/STWO
chain-state proof is the `raito-assumevalid prove` path; that is what the
snacksack script routes to the larger RAM machine.

The launcher applies `patches/raito-testnet4-pruned-wallet.patch` if needed. It
adds a wallet `gettransaction` blockhash fallback for pruned nodes and a Windows
shutdown path for the bridge node. It also pins `ruint` to `1.17.0` before
building because current dependency resolution pulled `1.18.0`, which failed on
the active Rust toolchain.

5. After transactions confirm, fetch Bitcoin Core txout proofs:

```powershell
node scripts/build_raito_txindex_manifest.js --fetch-proofs
```

6. Once a compatible Raito bridge/MMR source is available for the target
network, run the emitted Raito SPV job script:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File artifacts/raito_fetch_jobs/run_raito_spv_jobs.ps1
```

## Coverage

The fixture covers activation, whitelist/admin/attestation, token creation, token sends, token-token trade, token-for-UTXO trade, oracle creation/publish, contract creation, on-chain contract trading, channel commit, channel trades/transfers/withdrawals/PNL settlement, synthetic minting, BitVM state relay, and tx33 hybrid colored coin encoding.

## Raito Boundary

Raito is the Bitcoin proof side: header chain and transaction inclusion. TLZK is the meta-protocol side: decode the included OP_RETURN payloads, build a TradeLayer txindex, and prove the state transition sequence.

The manifest intentionally carries both:

- Bitcoin fields: `txid`, `blockhash`, `merkle_root`, OP_RETURN vout/script hash, optional `gettxoutproof`.
- TradeLayer fields: `txType`, payload text/hash, sequence, family, and txindex ID.

Unconfirmed transactions are marked `pending-confirmation`. Once a blockhash is available, the same manifest command can be rerun with `--fetch-proofs`.

For Bitcoin testnet4, the generated Raito jobs are a stable handoff boundary.
The upstream Raito bridge defaults to its public service, so a testnet4 run needs
either a compatible bridge endpoint or `--dev` mode with a local bridge.
