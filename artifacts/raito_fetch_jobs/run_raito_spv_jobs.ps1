$ErrorActionPreference = "Stop"
$RaitoRepo = "C:\\projects\\raito"
$CookiePath = Join-Path "D:\\BitcoinTestnet\\testnet4" ".cookie"
if (!(Test-Path $CookiePath)) { throw "Bitcoin Core cookie not found at $CookiePath" }
$env:USERPWD = Get-Content -Raw $CookiePath
$env:BITCOIN_RPC = "http://127.0.0.1:48332/wallet/utxoref-testnet"
$env:RAITO_BRIDGE_RPC = "http://127.0.0.1:5000"
$env:BTCTEST_WALLET = "utxoref-testnet"
Push-Location $RaitoRepo
try {
  # 1: activate-foundation-types 8028a6d043911a5b3ad12d84e4a8d8ddd6ceefcbc144514b11d66d39e2cc2b82
  cargo run -p raito-spv-client -- --log-level info fetch --txid 8028a6d043911a5b3ad12d84e4a8d8ddd6ceefcbc144514b11d66d39e2cc2b82 --proof-path artifacts\raito_spv_proofs\01_activate-foundation-types_8028a6d043911a5b3ad12d84e4a8d8ddd6ceefcbc144514b11d66d39e2cc2b82.bin.bz2 --raito-rpc-url http://127.0.0.1:5000 --bitcoin-rpc-url http://127.0.0.1:48332/wallet/utxoref-testnet --verify --dev
  # 2: create-custom-whitelist b76e97bfd0b13d3705f29f6541a006012823bb96e0b553a3b7a83d7920c3ad02
  cargo run -p raito-spv-client -- --log-level info fetch --txid b76e97bfd0b13d3705f29f6541a006012823bb96e0b553a3b7a83d7920c3ad02 --proof-path artifacts\raito_spv_proofs\02_create-custom-whitelist_b76e97bfd0b13d3705f29f6541a006012823bb96e0b553a3b7a83d7920c3ad02.bin.bz2 --raito-rpc-url http://127.0.0.1:5000 --bitcoin-rpc-url http://127.0.0.1:48332/wallet/utxoref-testnet --verify --dev
  # 3: issue-custom-attestation e02c624f02b12e663156ecabc4fcfb7be0b10d46c837c331df44763566ceb125
  cargo run -p raito-spv-client -- --log-level info fetch --txid e02c624f02b12e663156ecabc4fcfb7be0b10d46c837c331df44763566ceb125 --proof-path artifacts\raito_spv_proofs\03_issue-custom-attestation_e02c624f02b12e663156ecabc4fcfb7be0b10d46c837c331df44763566ceb125.bin.bz2 --raito-rpc-url http://127.0.0.1:5000 --bitcoin-rpc-url http://127.0.0.1:48332/wallet/utxoref-testnet --verify --dev
  # 4: update-whitelist-admin-backup 28202118726cc429ba3a41885dce2ef7ea7535a1c874ffe47f7f55c957aa62a4
  cargo run -p raito-spv-client -- --log-level info fetch --txid 28202118726cc429ba3a41885dce2ef7ea7535a1c874ffe47f7f55c957aa62a4 --proof-path artifacts\raito_spv_proofs\04_update-whitelist-admin-backup_28202118726cc429ba3a41885dce2ef7ea7535a1c874ffe47f7f55c957aa62a4.bin.bz2 --raito-rpc-url http://127.0.0.1:5000 --bitcoin-rpc-url http://127.0.0.1:48332/wallet/utxoref-testnet --verify --dev
  # 5: create-zkusd-managed-token 550e1695f4eed70fc38ff9ce899f5753a1f50ba65d1b3b8a91a65cccafdf3440
  cargo run -p raito-spv-client -- --log-level info fetch --txid 550e1695f4eed70fc38ff9ce899f5753a1f50ba65d1b3b8a91a65cccafdf3440 --proof-path artifacts\raito_spv_proofs\05_create-zkusd-managed-token_550e1695f4eed70fc38ff9ce899f5753a1f50ba65d1b3b8a91a65cccafdf3440.bin.bz2 --raito-rpc-url http://127.0.0.1:5000 --bitcoin-rpc-url http://127.0.0.1:48332/wallet/utxoref-testnet --verify --dev
  # 6: create-zkbtc-token e03b757a732fbb0647c1b368c13e7a31946048ae966015b3bebad9557ffbeaf0
  cargo run -p raito-spv-client -- --log-level info fetch --txid e03b757a732fbb0647c1b368c13e7a31946048ae966015b3bebad9557ffbeaf0 --proof-path artifacts\raito_spv_proofs\06_create-zkbtc-token_e03b757a732fbb0647c1b368c13e7a31946048ae966015b3bebad9557ffbeaf0.bin.bz2 --raito-rpc-url http://127.0.0.1:5000 --bitcoin-rpc-url http://127.0.0.1:48332/wallet/utxoref-testnet --verify --dev
  # 7: grant-zkusd-to-funder 1a41fa2fd1c76fa0e23c1af6ce588460aeed03d7706dc9b3fdf06ca47522fbd7
  cargo run -p raito-spv-client -- --log-level info fetch --txid 1a41fa2fd1c76fa0e23c1af6ce588460aeed03d7706dc9b3fdf06ca47522fbd7 --proof-path artifacts\raito_spv_proofs\07_grant-zkusd-to-funder_1a41fa2fd1c76fa0e23c1af6ce588460aeed03d7706dc9b3fdf06ca47522fbd7.bin.bz2 --raito-rpc-url http://127.0.0.1:5000 --bitcoin-rpc-url http://127.0.0.1:48332/wallet/utxoref-testnet --verify --dev
  # 8: send-zkusd-to-peer 2f0137780f32e4ce490d6405b0747f34cd2ac9a31b07196bc99776bcb4e0c05f
  cargo run -p raito-spv-client -- --log-level info fetch --txid 2f0137780f32e4ce490d6405b0747f34cd2ac9a31b07196bc99776bcb4e0c05f --proof-path artifacts\raito_spv_proofs\08_send-zkusd-to-peer_2f0137780f32e4ce490d6405b0747f34cd2ac9a31b07196bc99776bcb4e0c05f.bin.bz2 --raito-rpc-url http://127.0.0.1:5000 --bitcoin-rpc-url http://127.0.0.1:48332/wallet/utxoref-testnet --verify --dev
  # 9: trade-token-for-token 85ba0f3f303c2939952e401605ea718c9f60b9788de64ae95f77f506d288ea07
  cargo run -p raito-spv-client -- --log-level info fetch --txid 85ba0f3f303c2939952e401605ea718c9f60b9788de64ae95f77f506d288ea07 --proof-path artifacts\raito_spv_proofs\09_trade-token-for-token_85ba0f3f303c2939952e401605ea718c9f60b9788de64ae95f77f506d288ea07.bin.bz2 --raito-rpc-url http://127.0.0.1:5000 --bitcoin-rpc-url http://127.0.0.1:48332/wallet/utxoref-testnet --verify --dev
  # 10: trade-token-for-utxo 23f84a617f5c217e89f8dc906b2e9ae423d1ac9a7eaaf37acb0c79b6d2c6f682
  cargo run -p raito-spv-client -- --log-level info fetch --txid 23f84a617f5c217e89f8dc906b2e9ae423d1ac9a7eaaf37acb0c79b6d2c6f682 --proof-path artifacts\raito_spv_proofs\10_trade-token-for-utxo_23f84a617f5c217e89f8dc906b2e9ae423d1ac9a7eaaf37acb0c79b6d2c6f682.bin.bz2 --raito-rpc-url http://127.0.0.1:5000 --bitcoin-rpc-url http://127.0.0.1:48332/wallet/utxoref-testnet --verify --dev
  # 11: create-btcusd-oracle 29fc30be29f294c8b301969ab78eff7fe363170d57ef89a6362c3a77e21a1291
  cargo run -p raito-spv-client -- --log-level info fetch --txid 29fc30be29f294c8b301969ab78eff7fe363170d57ef89a6362c3a77e21a1291 --proof-path artifacts\raito_spv_proofs\11_create-btcusd-oracle_29fc30be29f294c8b301969ab78eff7fe363170d57ef89a6362c3a77e21a1291.bin.bz2 --raito-rpc-url http://127.0.0.1:5000 --bitcoin-rpc-url http://127.0.0.1:48332/wallet/utxoref-testnet --verify --dev
  # 12: publish-btcusd-mark 17ffc24c9c310902fcd630b23c7a4e119de81a60e34f3eab1586152982dbae25
  cargo run -p raito-spv-client -- --log-level info fetch --txid 17ffc24c9c310902fcd630b23c7a4e119de81a60e34f3eab1586152982dbae25 --proof-path artifacts\raito_spv_proofs\12_publish-btcusd-mark_17ffc24c9c310902fcd630b23c7a4e119de81a60e34f3eab1586152982dbae25.bin.bz2 --raito-rpc-url http://127.0.0.1:5000 --bitcoin-rpc-url http://127.0.0.1:48332/wallet/utxoref-testnet --verify --dev
  # 13: create-zkusd-collateral-contract 2b9b32c7e8e9d97ce440147fb5c91c2e8415b464e8de0cb8b6bf617ff674c486
  cargo run -p raito-spv-client -- --log-level info fetch --txid 2b9b32c7e8e9d97ce440147fb5c91c2e8415b464e8de0cb8b6bf617ff674c486 --proof-path artifacts\raito_spv_proofs\13_create-zkusd-collateral-contract_2b9b32c7e8e9d97ce440147fb5c91c2e8415b464e8de0cb8b6bf617ff674c486.bin.bz2 --raito-rpc-url http://127.0.0.1:5000 --bitcoin-rpc-url http://127.0.0.1:48332/wallet/utxoref-testnet --verify --dev
  # 14: trade-contract-on-chain b4a5ee625940daa87f906e5f187cde6abf4026dd87139246391ff4e4ddca6086
  cargo run -p raito-spv-client -- --log-level info fetch --txid b4a5ee625940daa87f906e5f187cde6abf4026dd87139246391ff4e4ddca6086 --proof-path artifacts\raito_spv_proofs\14_trade-contract-on-chain_b4a5ee625940daa87f906e5f187cde6abf4026dd87139246391ff4e4ddca6086.bin.bz2 --raito-rpc-url http://127.0.0.1:5000 --bitcoin-rpc-url http://127.0.0.1:48332/wallet/utxoref-testnet --verify --dev
  # 15: commit-token-to-channel ec9add79c78346e7d7fbd20b5ba89100c1802aaa3f1bf952a640e650a935d8d1
  cargo run -p raito-spv-client -- --log-level info fetch --txid ec9add79c78346e7d7fbd20b5ba89100c1802aaa3f1bf952a640e650a935d8d1 --proof-path artifacts\raito_spv_proofs\15_commit-token-to-channel_ec9add79c78346e7d7fbd20b5ba89100c1802aaa3f1bf952a640e650a935d8d1.bin.bz2 --raito-rpc-url http://127.0.0.1:5000 --bitcoin-rpc-url http://127.0.0.1:48332/wallet/utxoref-testnet --verify --dev
  # 16: trade-contract-in-channel 904bb81cc6689e62c4631cde039e920e0fa3ef8ebb48da63373c9e118e7b0154
  cargo run -p raito-spv-client -- --log-level info fetch --txid 904bb81cc6689e62c4631cde039e920e0fa3ef8ebb48da63373c9e118e7b0154 --proof-path artifacts\raito_spv_proofs\16_trade-contract-in-channel_904bb81cc6689e62c4631cde039e920e0fa3ef8ebb48da63373c9e118e7b0154.bin.bz2 --raito-rpc-url http://127.0.0.1:5000 --bitcoin-rpc-url http://127.0.0.1:48332/wallet/utxoref-testnet --verify --dev
  # 17: trade-tokens-in-channel 6f4fc1169714c9c48d8c351a4fd3ae4bb8fa7384e14bcb37efae1c65b781f746
  cargo run -p raito-spv-client -- --log-level info fetch --txid 6f4fc1169714c9c48d8c351a4fd3ae4bb8fa7384e14bcb37efae1c65b781f746 --proof-path artifacts\raito_spv_proofs\17_trade-tokens-in-channel_6f4fc1169714c9c48d8c351a4fd3ae4bb8fa7384e14bcb37efae1c65b781f746.bin.bz2 --raito-rpc-url http://127.0.0.1:5000 --bitcoin-rpc-url http://127.0.0.1:48332/wallet/utxoref-testnet --verify --dev
  # 18: channel-transfer 6203f503a10b93b95df510fc55980f7f5f7fc67aea94845d1c2594591985b47e
  cargo run -p raito-spv-client -- --log-level info fetch --txid 6203f503a10b93b95df510fc55980f7f5f7fc67aea94845d1c2594591985b47e --proof-path artifacts\raito_spv_proofs\18_channel-transfer_6203f503a10b93b95df510fc55980f7f5f7fc67aea94845d1c2594591985b47e.bin.bz2 --raito-rpc-url http://127.0.0.1:5000 --bitcoin-rpc-url http://127.0.0.1:48332/wallet/utxoref-testnet --verify --dev
  # 19: channel-withdrawal 63ebe8c3a216dbed261fa6782e92a08d2242bb8e0ee3389ff4905cd8042c56bd
  cargo run -p raito-spv-client -- --log-level info fetch --txid 63ebe8c3a216dbed261fa6782e92a08d2242bb8e0ee3389ff4905cd8042c56bd --proof-path artifacts\raito_spv_proofs\19_channel-withdrawal_63ebe8c3a216dbed261fa6782e92a08d2242bb8e0ee3389ff4905cd8042c56bd.bin.bz2 --raito-rpc-url http://127.0.0.1:5000 --bitcoin-rpc-url http://127.0.0.1:48332/wallet/utxoref-testnet --verify --dev
  # 20: settle-channel-pnl 95fe3337854d53031842ddb52c052ff400de1fffda1984e7b04caa4e50d7c6f0
  cargo run -p raito-spv-client -- --log-level info fetch --txid 95fe3337854d53031842ddb52c052ff400de1fffda1984e7b04caa4e50d7c6f0 --proof-path artifacts\raito_spv_proofs\20_settle-channel-pnl_95fe3337854d53031842ddb52c052ff400de1fffda1984e7b04caa4e50d7c6f0.bin.bz2 --raito-rpc-url http://127.0.0.1:5000 --bitcoin-rpc-url http://127.0.0.1:48332/wallet/utxoref-testnet --verify --dev
  # 21: mint-synthetic-from-contract d1640c6386068855ab7d2719af359a8780a4052d61171f204627debfcb06d5bf
  cargo run -p raito-spv-client -- --log-level info fetch --txid d1640c6386068855ab7d2719af359a8780a4052d61171f204627debfcb06d5bf --proof-path artifacts\raito_spv_proofs\21_mint-synthetic-from-contract_d1640c6386068855ab7d2719af359a8780a4052d61171f204627debfcb06d5bf.bin.bz2 --raito-rpc-url http://127.0.0.1:5000 --bitcoin-rpc-url http://127.0.0.1:48332/wallet/utxoref-testnet --verify --dev
  # 22: relay-state-root-for-bitvm 16ceb0aba245da00cec72f3c08e108d80b74a708425e62647db993b771093be9
  cargo run -p raito-spv-client -- --log-level info fetch --txid 16ceb0aba245da00cec72f3c08e108d80b74a708425e62647db993b771093be9 --proof-path artifacts\raito_spv_proofs\22_relay-state-root-for-bitvm_16ceb0aba245da00cec72f3c08e108d80b74a708425e62647db993b771093be9.bin.bz2 --raito-rpc-url http://127.0.0.1:5000 --bitcoin-rpc-url http://127.0.0.1:48332/wallet/utxoref-testnet --verify --dev
  # 23: encode-hybrid-colored-coin 39f9a88cd7819b5b677c22a2ea2c78c42c17f29adb3fb9d0bb27a0e3e5dea565
  cargo run -p raito-spv-client -- --log-level info fetch --txid 39f9a88cd7819b5b677c22a2ea2c78c42c17f29adb3fb9d0bb27a0e3e5dea565 --proof-path artifacts\raito_spv_proofs\23_encode-hybrid-colored-coin_39f9a88cd7819b5b677c22a2ea2c78c42c17f29adb3fb9d0bb27a0e3e5dea565.bin.bz2 --raito-rpc-url http://127.0.0.1:5000 --bitcoin-rpc-url http://127.0.0.1:48332/wallet/utxoref-testnet --verify --dev
} finally {
  Pop-Location
}
