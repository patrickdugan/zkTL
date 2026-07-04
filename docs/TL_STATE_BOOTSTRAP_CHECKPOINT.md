# TL State Bootstrap Checkpoint

This artifact turns a fully replayed TradeLayer state into a compact bootstrap anchor. A node can accept the checkpoint root, verify the receipt chain and proof binding, then replay only the tail window from live chain data.

## Current Checkpoint

- Checkpoint ID: `3573f02e0c7ce443e6d52c5a3ffe8a2648438d0a3b39a45350c6ca267010cf86`
- Network: `bitcoin-testnet4` / `BTCTEST`
- Snapshot state root: `3d8b04feb708ab332ca3d45a9d7eeb661a0e5c34a5d899ca3ebba24c58e309be`
- Protocol replay root: `6800bc4623df6439f27e4f833491f14f8b448aeac97c90b493d9f214c55bcea7`
- Namespace root: `b31c7dc95001ee89ef8cf854136cda0d414918e437d9235b0a1b53ab98a08bc2` (18 namespaces)
- Snapshot artifact hash: `57ed3f462043cc92c14ffa0c3679590c59add7cfb7906126e23a48304058a621`

## Signed Announcements

Checkpoint artifacts are not enough by themselves for lightweight bootstrap. Independent runners should sign an announcement over the checkpoint ID, state root, batch root, txindex manifest, and proof hash.

Use `npm run tl:announce` to emit `artifacts/tl_state_checkpoints/announcement_latest.json` and `announcement_set_latest.json`. The package script emits a 2-of-3 deterministic dev quorum; production runners should set `TLZK_CHECKPOINT_PRIVATE_KEY_PEM` or pass `--private-key=...` from independent machines.

## Replay Binding

- Batch ID: `ffa178c4297787ed947e6a2b79816f6f2755f0cb5e249e32ea75817dc514187d`
- Transition root: `d43b21cce056e3ceb29bf356ba668282eb7df775624e09f73c130bfbc2d1b80b`
- Receipt count: `26`
- Height window: `132900..132907`

## Txindex Binding

- Manifest ID: `5d6eb08bf7b6b844213f0f5b6de824c7e7f2fea35f6d1ffc54ff632ba7b5f52e`
- Txindex ID: `0bd431cfcb5e2cc941b27e9a918c5657304a29de40f9e09da9509ed64d736b7c`
- Claims: `23/23` bitcoin proof ready
- OP_RETURN payload root: `0c89c2de650f1130665ae510fd765686f272097f7e1a78f8a036b4a7d2898b8c`

## Proof Binding

- Mode: `stwo-cairo`
- Status: `batch-proof-matches`
- Program SHA256: `5dc1b3cad73639027e02b5da3810b0fee9215d767851d5e4065e7e103679c79e`
- Proof SHA256: `34c79919c10cc0bbb1f468e80cbdbbbb6c0f0adfd2bba963d00f79814581323f`
- Proof bytes: `9067014`
- Binding commitment: `0x19a3392734f2c2043a9a4af5a609415f5f330a`

## Bootstrap Flow

1. Download the latest checkpoint artifact and verify `checkpointId == hashCanonical(checkpointCore)`.
2. Check that `batchBinding.finalStateRoot` equals `snapshot.stateRoot`.
3. Check that the STWO proof binding has the same batch ID, transition root, final state root, and receipt count.
4. Check the txindex manifest root for the OP_RETURN payload sequence used by the replay.
5. Materialize state at `snapshot.stateRoot`, then replay the configured tail window from Bitcoin testnet4 chain data.

## Why It Matters

This gives a light TradeLayer node a defensible bootstrap path: the expensive historical replay can be proven and checkpointed once, while live nodes keep validating recent blocks and fraud challenge data.

## Open Work

- Replace the batch-binding proof with a full Cairo transition proof for each supported tx type.
- Keep the Raito bridge aligned so the txindex proof can be fetched as a compressed chain inclusion witness.
- Publish signed checkpoint announcements from multiple independent runners before treating this as production bootstrap infrastructure.

