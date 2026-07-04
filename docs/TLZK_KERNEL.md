# TLZK TradeLayer State Kernel

TLZK is a standalone prototype for proving bounded TradeLayer state transitions with a Raito-shaped OP_RETURN inclusion receipt and a Cairo/BitVM challenge surface.

## Demo Checkpoint

- Checkpoint: `21c35aa2154e74e376a99a92680ad6eea8970b1c1d2f4bd9e1927906235732cb`
- Initial state root: `fd502a94ab6d322b152c86d84da0937e7b150a0e0188cbff066319f61cc7fd45`
- Final state root: `3d8b04feb708ab332ca3d45a9d7eeb661a0e5c34a5d899ca3ebba24c58e309be`
- Protocol replay root: `6800bc4623df6439f27e4f833491f14f8b448aeac97c90b493d9f214c55bcea7`
- Transitions: 26

## Included Kernels

- tx0 activation: `828599c97700b245f27f094628ba4a83f56d4bb4cd916177a157408d528b239b`
- tx1 token issue: `dda8d9c84b21402060076b1c8e199f9041d010ee2845770f2218d0f54abd5c5d`
- tx2 send: `dbf7cc4c893b01474cf34c271561d4b64d0e9eb87b32c5b080128b36fafad419`
- tx3 UTXO spot trade: `7358b591270c571ec5aa9310afc4c7f961925476411570fe235760c91ff26574`
- tx4 channel commit: `bd72733468c588a2424276eb2fe904d8d6f888f3ef28cba88b72b3db1e1f8123`
- tx5 matched token-token spot settlement: `b9400b2f5d09c349e464bafcf5c67c7816c5b6b45e7df8db5027c64b6306fc3d`
- tx6 order cancellation: `8a0bdb5b3e296bb4bf190bcad838f7e44ea11658cf9520377dc4a8796d1dbd1c`
- tx7 whitelist create: `0c039be5da875ae173261d25459a534875e39ee334548f6059ee8ada733b1639`
- tx8 registry admin update: `8cac468ce29ec0e49a614f17d279cbf6561f78ae58b2abe33eb901e14633a4e8`
- tx9 whitelist attestation: `9f717bc882c044caba33c7115d584432edd38f0ebddec4b914a8278877817e42`
- tx10 AMM pool provision: `154a6a723650a07e91a3ac82c99b9f942e1db7d2ef8adf06a0a2d7a029630cff`
- tx11 managed token grant: `ac06686c5f647f30549bae8f1ee98e6bb3906122a67b8f9c8f718159fd9d3fcf`
- tx12 managed token redeem: `1ed138187a4075f259c757eaccf8a214e9488bcf97d2e1bbf70334ae2cce4000`
- tx13 oracle create: `4774df30d69dcf0b3056ad809e387643f91a222029f9c92e7d140d9161cad7de`
- tx14 oracle publish: `e2e00c5dd12b33403da0028503813d3e9381440649c64a7ccfbf1d0c8a6ea4d4`
- tx15 oracle close: `aa91ab062fd7b075b2b85bf4981b805e61df79d1bc522de013350a15aa2e756a`
- tx16 contract series create: `b92ef13dfbc3fb5ceab30a89577067e04d1ca0fc33789a19d0a4fea7d1b772cb`
- tx17 derivative exercise: `2d6af780cdd02c3e46e6839ff6942396ddb317bd8fe34c2c2132f92210002fcb`
- tx18 on-chain contract match: `fd638eeebd8a28844015cc825871ee051be6af2daa93f71f697bab1ca1085d78`
- tx19 channel contract match: `6711eedea3b9b7b9a5c5a1fde1ca89e40fc99756a9620db7a115000bd34bf9b5`
- tx20 channel token match: `5b92a25fee3ba49c7677c5dd8d4d950f30cf740fcaa5e97489e050c9ecf2d870`
- tx21 channel withdrawal queue: `30dedfdbe1fc0cb59ee2a7c38397b34c47eb3d492582080936e4f2d55ec430bd`
- tx22 channel transfer: `be8e588d12f5f02726193ddf8602211208f4ba9f764d2c27a2ce8e9faaccabac`
- tx23 channel PNL to BitVM route: `790cc72d13586f5bb7e6d65859de5778731210a2ced455979e1c15cf70c18aa4`
- tx30 state-oracle route relay: `0f42ffc9deb69cd7fc80a92f22fbaa448d9db5aeb1ed97af6bc6736754595942`
- tx33 hybrid colored/TAP export: `868e51430b616dcb315f0b2872fbd93b95e326e117dfc2c4d4f62c22908740a1`
- tx0-tx35 replay coverage: `npm run cairo:replay:coverage` records every TradeLayer tx type as a replayed OP_RETURN audit binding unless a strict state kernel exists and validates.

## Proof Boundary

1. Raito proves that a Bitcoin testnet transaction contained the claimed TradeLayer OP_RETURN.
2. The TLZK replay engine orders the tx envelopes, records a protocol replay journal entry, and computes the next state root.
3. For ported tx types, the TLZK Cairo kernel proves the matching TradeLayer state transition from one Merkleized state root to the next.
4. For unported tx types, audit replay binds the OP_RETURN, txid, block position, and tx type into the protocol replay root without claiming full economic validity.
5. BitVM accepts the aggregate checkpoint optimistically and only needs to open the disputed transition if a watcher challenges.

## Caveat

This does not yet prove full TradeLayer consensus history. The first useful boundary is: prior history is committed as an initial state root, ported transactions are proven with typed kernels and touched DB witnesses, tx0 mutates activation records, tx1 creates an issued property and issuer balance, tx3 uses bounded channel/output witnesses, tx4 commits tokens into a channel column, tx5 proves a direct matched spot settlement receipt rather than the full orderbook queue, tx6 cancels bounded open orders, tx7-tx13 cover the whitelist/admin/attestation/AMM/managed-token/oracle registry paths, tx15-tx22 cover oracle closing, contract creation/exercise, direct matched contract trades, channel token trades, withdrawal queueing, and channel transfers, tx23 commits channel PNL movement plus the BitVM route that should sweep the matching UTXORef path, tx30 consumes the designated state-oracle relay for that route, tx33 records colored/TAP output commitments, and all tx0-tx35 payloads can be replayed as explicit audit bindings while the remaining kernels are ported.
