# TLZK Proof Benchmarks

## 2026-05-08 Snacksack STWO Cairo Batch-Binding Run With tx15-tx22 Kernels

- Host: `snacksack@snacksack-ms-7d32`
- Command: `npm run workflow:remote`
- Batch: `artifacts/cairo_inputs/batch_checkpoint_latest.json`
- Batch ID: `ffa178c4297787ed947e6a2b79816f6f2755f0cb5e249e32ea75817dc514187d`
- Transition root: `d43b21cce056e3ceb29bf356ba668282eb7df775624e09f73c130bfbc2d1b80b`
- Final state root: `3d8b04feb708ab332ca3d45a9d7eeb661a0e5c34a5d899ca3ebba24c58e309be`
- Receipts: `26`
- Mode: `stwo-cairo`
- Binding commitment: `0x19a3392734f2c2043a9a4af5a609415f5f330a`
- Program SHA256: `5dc1b3cad73639027e02b5da3810b0fee9215d767851d5e4065e7e103679c79e`
- Proof SHA256: `34c79919c10cc0bbb1f468e80cbdbbbb6c0f0adfd2bba963d00f79814581323f`
- Proof bytes: `9067014`
- Max RSS: `12625448 KB`
- Wall time: `0:09.27`
- Local receipts: `artifacts/snacksack_proof_runs/tlzk-20260508-102951`

This run adds strict JS kernels for tx15 oracle close, tx16 contract series creation, tx17 derivative exercise, tx18 on-chain contract trading, tx19 channel contract trading, tx20 channel token trading, tx21 channel withdrawal queueing, and tx22 channel-to-channel transfer. The demo checkpoint now runs 26 accepted full-kernel transitions before STWO binds the batch public data.

## 2026-05-08 Snacksack STWO Cairo Batch-Binding Run With tx6-tx13 Kernels

- Host: `snacksack@snacksack-ms-7d32`
- Command: `npm run workflow:remote`
- Batch: `artifacts/cairo_inputs/batch_checkpoint_latest.json`
- Batch ID: `6399e00753daa217f31fa17b29e4c2c8ab394d61127a369edbd9cfce4e64370d`
- Transition root: `71218d53678ba49a710ddad6635cf791aac8ab8da87e346df5844290e4ce498c`
- Final state root: `0661f461d1aea01b8db7a20039d6fe1b9405bd168937c0c33e49b380d26019bd`
- Receipts: `18`
- Mode: `stwo-cairo`
- Binding commitment: `0x10fa9058aca1cb66baa2e9734f2c77d877e89b`
- Program SHA256: `5dc1b3cad73639027e02b5da3810b0fee9215d767851d5e4065e7e103679c79e`
- Proof SHA256: `08325a69dd549508381fd7d91c8e602494ade7b42d0c4ff4c9dcd48baf1ca2d8`
- Proof bytes: `9213006`
- Max RSS: `12657228 KB`
- Wall time: `0:09.64`
- Local receipts: `artifacts/snacksack_proof_runs/tlzk-20260508-065650`

This run adds strict JS kernels for tx6 order cancellation, tx7 whitelist creation, tx8 registry admin update, tx9 attestation, tx10 token-token AMM provisioning, tx11 managed token grant, tx12 managed token redeem, and tx13 oracle creation. The demo checkpoint now runs 18 accepted full-kernel transitions before STWO binds the batch public data.

## 2026-05-08 Snacksack STWO Cairo Batch-Binding Run With tx0/tx1/tx4 Kernels

- Host: `snacksack@snacksack-ms-7d32`
- Command: `npm run workflow:remote`
- Batch: `artifacts/cairo_inputs/batch_checkpoint_latest.json`
- Batch ID: `c8e47318d36ba366f2613e65dc56c4bef4745ec27e275fe04136304bc047ad5f`
- Transition root: `a84069450b2d79cd50dc67bbb03bccff2925b0cf81532976a10f15706de652ad`
- Final state root: `6e86f8d02c76cb3551e8ba6f02e72aaf0a16f96cd72c8b38b6c4f56a25ea0729`
- Receipts: `10`
- Mode: `stwo-cairo`
- Binding commitment: `0x184f8a8a6312b1b6271ddfd04807cb26ab2fba`
- Program SHA256: `5dc1b3cad73639027e02b5da3810b0fee9215d767851d5e4065e7e103679c79e`
- Proof SHA256: `8602ada18c03df07f5dc9532f3c07a246ace01fa22107535cd7b111d1c7f86fa`
- Proof bytes: `9117743`
- Max RSS: `12666880 KB`
- Wall time: `0:08.42`
- Local receipts: `artifacts/snacksack_proof_runs/tlzk-20260508-062934`

This run adds tx0 activation, tx1 token issue, and tx4 channel commit as strict JS kernels. The demo checkpoint now proves activation mutation, property creation and issuer crediting, and a holder-to-channel token commitment before the existing UTXO, matched spot, oracle, PNL route, state relay, and colored/TAP transitions.

## 2026-05-08 Snacksack STWO Cairo Batch-Binding Run With tx30 State Relay Kernel

- Host: `snacksack@snacksack-ms-7d32`
- Command: `npm run workflow:remote`
- Batch: `artifacts/cairo_inputs/batch_checkpoint_latest.json`
- Batch ID: `91e4851961a6862828790490863b8189834cfe6ad19d7f50ecc641da3f906ccb`
- Transition root: `77e390d424ceb4edf72e00902db372f844ddc29cfdaf96dc7d4928fd04e60124`
- Final state root: `14c8ff720cc1ef06f792b37b17c862bd8ddebc037a8222cda17e7a33e7a8af2f`
- Receipts: `7`
- Mode: `stwo-cairo`
- Binding commitment: `0x10d971ea0c8a4486c38962eed9472a5728cb9f`
- Program SHA256: `5dc1b3cad73639027e02b5da3810b0fee9215d767851d5e4065e7e103679c79e`
- Proof SHA256: `4383ec45b19feb07a1ddcea4f67eb24a5414a9f4432f7b31ff20f066e1bc6147`
- Proof bytes: `9220145`
- Max RSS: `12641236 KB`
- Wall time: `0:08.53`
- Local receipts: `artifacts/snacksack_proof_runs/tlzk-20260508-054055`

This run adds tx30 state-oracle relay consumption as a strict JS kernel. The relay verifies the designated oracle sender, checks the relay state hash against the pending BitVM route produced by tx23, validates optional relay blob fields, and marks the route sweep-ready.

## 2026-05-08 Snacksack STWO Cairo Batch-Binding Run With tx23 PNL BitVM Route Kernel

- Host: `snacksack@snacksack-ms-7d32`
- Command: `npm run workflow:remote`
- Batch: `artifacts/cairo_inputs/batch_checkpoint_latest.json`
- Batch ID: `7c9ffdf1e5b0b8c824f3540cb65cb20bbc96634b3831ab19eb71f189a37aaf06`
- Transition root: `c842c33d4d32e9db8a02bd91ba78f822d1b9401018dbff078c63f69acd4d7e57`
- Final state root: `1188f583b3008780c15ea827ca74e48c9d0c041a11e772a3413980a6b700a873`
- Receipts: `6`
- Mode: `stwo-cairo`
- Binding commitment: `0x162bbaae3cda52475eedd754f18e4a8ed80daa`
- Program SHA256: `5dc1b3cad73639027e02b5da3810b0fee9215d767851d5e4065e7e103679c79e`
- Proof SHA256: `b02546dc1d149c83a9c04873626bd0d81872111029bcbef7f4f2cf9ff06d712f`
- Proof bytes: `9097827`
- Max RSS: `12666288 KB`
- Wall time: `0:08.73`
- Local receipts: `artifacts/snacksack_proof_runs/tlzk-20260508-053602`

This run adds tx23 channel PNL settlement as a strict JS kernel. The kernel debits one channel column, credits the other, checks the contract mark is within the configured deviation band, and commits a BitVM route record for the matching UTXORef sweep path.

## 2026-05-08 Snacksack STWO Cairo Batch-Binding Run With tx5 Matched Token Spot Kernel

- Host: `snacksack@snacksack-ms-7d32`
- Command: `npm run workflow:remote`
- Batch: `artifacts/cairo_inputs/batch_checkpoint_latest.json`
- Batch ID: `1200f0be636e2c3d54aedbb168dbe9e1b3b6cc49ca1c942d5ad68f44b88d7b37`
- Transition root: `b8675d33eda29691dce860b86035d7359a4beacb117574a1edcca3f1786c1d39`
- Final state root: `bf4d33c96a73109423a1ccb1419841a018fa55274c63ffdcd68ea5c19179f360`
- Receipts: `5`
- Mode: `stwo-cairo`
- Binding commitment: `0xebc811dc523c07ad5713dfd641f69f5474b55`
- Program SHA256: `5dc1b3cad73639027e02b5da3810b0fee9215d767851d5e4065e7e103679c79e`
- Proof SHA256: `63c998f6ab1b1ce21f8d84082bae0c5689f15b7ac349ae1653e4972a5c0859eb`
- Proof bytes: `9175380`
- Max RSS: `12655840 KB`
- Wall time: `0:08.19`
- Local receipts: `artifacts/snacksack_proof_runs/tlzk-20260508-052906`

This run extends the demo checkpoint to five strict JS transition kernels: tx2 token send, tx3 UTXO spot trade, tx5 direct matched token-token settlement, tx14 oracle publish, and tx33 hybrid colored/TAP export. The tx5 kernel proves the atomic settlement leg of a matched order receipt; it does not yet prove the full TradeLayer orderbook queue and matching engine.

## 2026-05-08 Snacksack STWO Cairo Batch-Binding Run With tx33 Hybrid Colored Kernel

- Host: `snacksack@snacksack-ms-7d32`
- Command: `npm run workflow:remote`
- Batch: `artifacts/cairo_inputs/batch_checkpoint_latest.json`
- Batch ID: `7717cc84c30fcd47463084084eba86f8bbfab895de861b08883f6516aaa2274c`
- Transition root: `01805eae5c0f044d1720c02c974a49510231c4d3674f210c72673a488f28a618`
- Final state root: `b21aa5463aa858e650a30e6119b38418f1304c26c9ac25c572097d05179f64a7`
- Receipts: `4`
- Mode: `stwo-cairo`
- Binding commitment: `0xc9d2b2b35616e25b9c6c878951058d4030c8b`
- Program SHA256: `5dc1b3cad73639027e02b5da3810b0fee9215d767851d5e4065e7e103679c79e`
- Proof SHA256: `70b74fa030a362748b8661089274f7be83b16f9edfb0fc4918063b40388d3a0c`
- Proof bytes: `9219648`
- Max RSS: `12663144 KB`
- Wall time: `0:08.98`
- Local receipts: `artifacts/snacksack_proof_runs/tlzk-20260508-052312`

This run extends the demo checkpoint to four strict JS transition kernels: tx2 token send, tx3 UTXO spot trade, tx14 oracle publish, and tx33 hybrid colored/TAP export. The STWO proof binds the aggregate batch public data; full Cairo execution of each economic transition remains the next porting boundary.

## 2026-05-08 Snacksack STWO Cairo Batch-Binding Run With tx3 UTXO Spot Kernel

- Host: `snacksack@snacksack-ms-7d32`
- Command: `npm run workflow:remote`
- Batch: `artifacts/cairo_inputs/batch_checkpoint_latest.json`
- Batch ID: `70a2476cb171c567a26e4606ffcbbe2758b0ce8418bcde556b96bdf4515a4b39`
- Transition root: `51acb6c3a730e566d0967ff190ce9dc74f5c8c31332e61ca00b04e3f8c85bdd0`
- Final state root: `29f92c9c78d966e603f60385e6e56fbdf2b95a890c82e3ca24683a575d65f5cd`
- Receipts: `3`
- Mode: `stwo-cairo`
- Binding commitment: `0xcd3b905d1d3a627c0244cc1089f79d91ebbde`
- Program SHA256: `5dc1b3cad73639027e02b5da3810b0fee9215d767851d5e4065e7e103679c79e`
- Proof SHA256: `13536a986aeeea851ff3ace1a67dfee5a788b409b084c448efa9044d58692efd`
- Proof bytes: `9069440`
- Max RSS: `12649460 KB`
- Wall time: `0:08.41`
- Local receipts: `artifacts/snacksack_proof_runs/tlzk-20260508-051159`

This run extends the demo checkpoint to three strict JS transition kernels: tx2 token send, tx3 UTXO spot trade, and tx14 oracle publish. The STWO proof continues to bind the aggregate batch public data; full Cairo execution of each economic transition remains the next porting boundary.

## 2026-05-07 Snacksack STWO Cairo Batch-Binding Run With Protocol Replay Root

- Host: `snacksack@snacksack-ms-7d32`
- Command: `npm run workflow:remote`
- Batch: `artifacts/cairo_inputs/batch_checkpoint_latest.json`
- Batch ID: `56af62bae668ae89533ebc37ffe4b473658fa1b2d5f1eb1ba818eb98fe5043b6`
- Transition root: `704101bc4b3d7783c31a6db5cc016bd2290a30ca33890f9e7c3035cd9bf9022f`
- Final state root: `c1bef84c44b45dfd59f2ab6c39945fc71a8e480b1a636aaeb994b49068007224`
- Receipts: `2`
- Mode: `stwo-cairo`
- Binding commitment: `0xc1bb59e7f05fb0cc26669c213be999aa2ef44`
- Program SHA256: `5dc1b3cad73639027e02b5da3810b0fee9215d767851d5e4065e7e103679c79e`
- Proof SHA256: `13c11e86b96d1ca45984372bc8af3232a3dfcedd3ecd6c193116e2ba9fd38490`
- Proof bytes: `9202724`
- Max RSS: `12604200 KB`
- Wall time: `0:08.48`
- Local receipts: `artifacts/snacksack_proof_runs/tlzk-20260507-193549`

This run includes the protocol replay root in the TradeLayer state root and adds `supportLevel` / `economicMutation` to transition receipts. The STWO proof still binds the batch public data, not the full per-tx Cairo transition logic. The all-type replay coverage artifact is generated separately at `artifacts/cairo_replay/all_tx_type_coverage_latest.json`.

## 2026-05-07 Snacksack STWO Cairo Batch-Binding Run

- Host: `snacksack@snacksack-ms-7d32`
- Command: `npm run workflow:remote`
- Batch: `artifacts/cairo_inputs/batch_checkpoint_latest.json`
- Batch ID: `5e1b18b71fbab2036d81f3b83874f22cbbeb4fd6af397c3a3edf22f733deb016`
- Transition root: `4920c7541574fbb2cc9c386d8ff0ce2696b0300b8b35e12afed3f9c439ecd3da`
- Final state root: `0d83559254029c6a8a3ba492d55dd846879f3efc4106273acc074627ee88790e`
- Receipts: `2`
- Mode: `stwo-cairo`
- Binding commitment: `0xfa3ee432f76dd8c7a5007235950ea93912d19`
- Program SHA256: `5dc1b3cad73639027e02b5da3810b0fee9215d767851d5e4065e7e103679c79e`
- Proof SHA256: `61e5f3b3b118cfee50ab4223e2f935110bd6b487068d0a4550656eec7037fd94`
- Proof bytes: `9176061`
- Max RSS: `12655384 KB`
- Wall time: `0:08.32`
- Local receipts: `artifacts/snacksack_proof_runs/tlzk-20260507-185438`

This run verifies the full local-to-remote workflow plus an actual STWO Cairo proof and verification on snacksack. The Cairo program currently binds the TLZK batch public data: batch ID, transition root, final state root, receipt count, and valid receipt count. It is not yet the full TradeLayer tx2/tx14 transition kernel; that remains the next Cairo port.

## 2026-05-07 Remote Workflow Receipt-Only Run

- Host: `snacksack@snacksack-ms-7d32`
- Command: `npm run workflow:remote`
- Batch: `artifacts/cairo_inputs/batch_checkpoint_latest.json`
- Batch ID: `5e1b18b71fbab2036d81f3b83874f22cbbeb4fd6af397c3a3edf22f733deb016`
- Receipts: `2`
- Mode: `receipt-only`
- Max RSS: `10552 KB`
- Wall time: `0:00.02`
- Local receipts: `artifacts/snacksack_proof_runs/tlzk-20260507-184312`

This run verifies the full local-to-remote workflow: syntax checks, tests, demo regeneration, Cairo replay, Cairo batch input generation, remote snacksack transfer, remote parse/timing capture, and receipt pullback. It is not a STWO proof. Set `TLZK_REMOTE_PROVER` to run the real Cairo/STWO prover on snacksack.

## 2026-05-07 Snacksack Receipt-Only Run

- Host: `snacksack@snacksack-ms-7d32`
- Batch: `artifacts/cairo_inputs/batch_checkpoint_latest.json`
- Batch ID: `5e1b18b71fbab2036d81f3b83874f22cbbeb4fd6af397c3a3edf22f733deb016`
- Receipts: `2`
- Mode: `receipt-only`
- Max RSS: `10832 KB`
- Wall time: `0:00.01`
- Local receipts: `artifacts/snacksack_proof_runs/tlzk-20260507-120738`

This run verifies the remote transfer, no-password SSH path, remote batch parse, timing capture, and receipt pullback. It is not a STWO proof. Set `TLZK_REMOTE_PROVER` to run the real Cairo/STWO prover on snacksack.
