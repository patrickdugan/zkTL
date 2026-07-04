// TLZK Cairo sketch.
//
// This is not intended to compile yet. It pins the public/private boundary for
// the first real Cairo port: tx2 send and tx14 oracle publish.

fn verify_tx2_send(
    old_state_root: felt252,
    new_state_root: felt252,
    txid: felt252,
    payload_hash: felt252,
    sender_key: felt252,
    recipient_key: felt252,
    property_id: felt252,
    amount_units: u128,
    old_sender_balance: u128,
    old_recipient_balance: u128,
    sender_merkle_path: Span<felt252>,
    recipient_merkle_path: Span<felt252>
) -> felt252 {
    assert(old_sender_balance >= amount_units, 'insufficient balance');

    let new_sender_balance = old_sender_balance - amount_units;
    let new_recipient_balance = old_recipient_balance + amount_units;

    // Recompute old_state_root from old leaves and paths.
    // Recompute new_state_root from updated leaves and paths.
    // Bind txid and payload_hash to the Raito inclusion receipt public inputs.

    return new_state_root;
}

fn verify_tx14_oracle_publish(
    old_state_root: felt252,
    new_state_root: felt252,
    txid: felt252,
    payload_hash: felt252,
    oracle_id: felt252,
    designated_publisher_hash: felt252,
    claimed_publisher_hash: felt252,
    old_scaled_price: u128,
    new_scaled_price: u128,
    max_deviation_bps: u128,
    oracle_merkle_path: Span<felt252>
) -> felt252 {
    assert(designated_publisher_hash == claimed_publisher_hash, 'wrong publisher');

    let diff = if old_scaled_price > new_scaled_price {
        old_scaled_price - new_scaled_price
    } else {
        new_scaled_price - old_scaled_price
    };
    let deviation_bps = (diff * 10000) / old_scaled_price;
    assert(deviation_bps <= max_deviation_bps, 'price move too large');

    // Recompute old_state_root from old oracle leaf and path.
    // Recompute new_state_root from updated oracle leaf and path.
    // Bind txid and payload_hash to the Raito inclusion receipt public inputs.

    return new_state_root;
}
