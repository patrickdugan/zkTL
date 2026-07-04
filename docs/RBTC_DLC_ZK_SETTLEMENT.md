# rBTC DLC ZK Settlement

This artifact binds a TradeLayer tx12 managed-token redeem to a Bitcoin payout transaction and a DLC/BitVM escrow settlement path.

- Verification: ok
- Bundle ID: `70829fe5a792b51028c745bd96fcab2e2851304c24773bc7ec107ba973de41ef`
- Claim ID: `7387ba14131f5e8aea04120e682a56ac6e7d3b61783116c4ee79870b9e6ac86f`
- Receipt ID: `30a1971afda4345fc1becb085244b849f5ebc48ecebd1878229546528d6b3bc0`
- Challenge ID: `b2cf86639b716630d40dcfc9b412f6a9d12de767758be1d799be87280ea96ceb`
- Proof type: `stwo-cairo-rbtc-redeem-dlc-settlement-v1`
- tx12 transition: `0fa74a0e703f51b05cbf775a8333d03a9043bb94a4d976743e4bce97ef529ff3`
- rBTC property: `9`
- Redeemer: `tb1qrtbcredeemer0000000000000000000000000`
- Redeemed units: `100000`
- BTC payout txid: `710003818dfe7d6ef9660293615c187718fd398c760935d6e8024c5fcb033b1a`
- BTC payout root: `cf2c887a35aba6beb674600f0c9ed4efa24608fa62eb2e4281dec6218a045d99`
- Expected payout root: `988b944b62301cf13166a02ca8f7a5bd275e632064e0d6e67f2a9620cd72fe73`
- Escrow manifest: `6131e9d4343a92e5f9f0d9a16446303a77569fdcb205fa00f46cadb0c54d8468`
- Selected path: `dlc_bitvm_happy_settlement`

Boundary: v1 proves a bounded tx12 redeem transition plus the BTC payout-output commitment and DLC/BitVM escrow-root binding. Raito/SPV inclusion and remote STWO proof files can replace the deterministic local receipt without changing these public inputs.

