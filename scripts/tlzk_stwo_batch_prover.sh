#!/usr/bin/env bash
set -euo pipefail

BATCH_PATH="${1:-batch.json}"
ARK_ROOT="${ARK_SHINIGAMI_REMOTE:-/home/snacksack/ark-shinigami-remote}"
SCARB="${SCARB:-$ARK_ROOT/tools/scarb-v2.18.0/scarb-v2.18.0-x86_64-unknown-linux-gnu/bin/scarb}"
STWO_RUN_AND_PROVE="${STWO_RUN_AND_PROVE:-$ARK_ROOT/tools/bin/run_and_prove}"

if [ ! -f "$BATCH_PATH" ]; then
  echo "missing batch JSON: $BATCH_PATH" >&2
  exit 2
fi
if [ ! -x "$SCARB" ]; then
  echo "missing scarb executable: $SCARB" >&2
  exit 2
fi
if [ ! -x "$STWO_RUN_AND_PROVE" ]; then
  echo "missing STWO run_and_prove executable: $STWO_RUN_AND_PROVE" >&2
  exit 2
fi

WORK_DIR="${TLZK_STWO_WORK_DIR:-$(pwd)/tlzk_stwo}"
PKG_DIR="$WORK_DIR/cairo_batch_binding"
mkdir -p "$PKG_DIR/src"

cat > "$PKG_DIR/Scarb.toml" <<'TOML'
[package]
name = "tlzk_batch_binding"
version = "0.1.0"
edition = "2024_07"

[dependencies]
cairo_execute = "2.18.0"

[cairo]
sierra-replace-ids = true
enable-gas = false

[[target.executable]]
TOML

cat > "$PKG_DIR/src/lib.cairo" <<'CAIRO'
#[derive(Copy, Drop, Serde)]
pub struct TlzkBatchClaim {
    pub batch_id_hi: u128,
    pub batch_id_lo: u128,
    pub transition_root_hi: u128,
    pub transition_root_lo: u128,
    pub final_root_hi: u128,
    pub final_root_lo: u128,
    pub receipt_count: u32,
    pub valid_receipt_count: u32,
}

#[derive(Copy, Drop, Serde)]
pub struct TlzkBatchOutput {
    pub ok: felt252,
    pub batch_id_hi: u128,
    pub batch_id_lo: u128,
    pub transition_root_hi: u128,
    pub transition_root_lo: u128,
    pub final_root_hi: u128,
    pub final_root_lo: u128,
    pub receipt_count: u32,
    pub valid_receipt_count: u32,
}

#[executable]
fn main(claim: TlzkBatchClaim) -> TlzkBatchOutput {
    assert(claim.receipt_count > 0, 'empty batch');
    assert(claim.valid_receipt_count <= claim.receipt_count, 'bad count');

    // Expose every 128-bit limb of all three 256-bit roots directly in the STARK public output
    // rather than compressing them with a non-cryptographic linear affine function.
    TlzkBatchOutput {
        ok: 1,
        batch_id_hi: claim.batch_id_hi,
        batch_id_lo: claim.batch_id_lo,
        transition_root_hi: claim.transition_root_hi,
        transition_root_lo: claim.transition_root_lo,
        final_root_hi: claim.final_root_hi,
        final_root_lo: claim.final_root_lo,
        receipt_count: claim.receipt_count,
        valid_receipt_count: claim.valid_receipt_count,
    }
}
CAIRO

python3 - "$BATCH_PATH" "$WORK_DIR" <<'PY'
import hashlib
import json
import pathlib
import struct
import sys

def require_hex32(value, field):
    text = str(value or "").lower().removeprefix("0x")
    if len(text) != 64:
        raise SystemExit(f"{field} must be a 32-byte hex string, got {value!r}")
    int(text, 16)
    return text

def limbs(hex32):
    return int(hex32[:32], 16), int(hex32[32:], 16)

batch_path = pathlib.Path(sys.argv[1])
work_dir = pathlib.Path(sys.argv[2])
batch = json.loads(batch_path.read_text(encoding="utf-8"))
core = batch.get("batchCore", {})
receipts = batch.get("transitionReceipts", [])

batch_id = require_hex32(batch.get("batchId"), "batchId")
transition_root = require_hex32(core.get("transitionRoot"), "batchCore.transitionRoot")
final_root = require_hex32(core.get("finalStateRoot"), "batchCore.finalStateRoot")
receipt_count = len(receipts)
valid_receipt_count = sum(1 for receipt in receipts if receipt.get("receiptCore", {}).get("valid") is not False)
if receipt_count <= 0 or valid_receipt_count > receipt_count:
    raise SystemExit(f"invalid receipt counts: {valid_receipt_count}/{receipt_count}")

batch_hi, batch_lo = limbs(batch_id)
transition_hi, transition_lo = limbs(transition_root)
final_hi, final_lo = limbs(final_root)

binding_preimage = (
    b"tlzk-stwo-batch-binding-v2"
    + bytes.fromhex(batch_id)
    + bytes.fromhex(transition_root)
    + bytes.fromhex(final_root)
    + struct.pack(">II", receipt_count, valid_receipt_count)
)
binding_sha256 = hashlib.sha256(binding_preimage).hexdigest()

args = [
    hex(batch_hi),
    hex(batch_lo),
    hex(transition_hi),
    hex(transition_lo),
    hex(final_hi),
    hex(final_lo),
    hex(receipt_count),
    hex(valid_receipt_count),
]
claim = {
    "kind": "tlzk_stwo_batch_binding_claim",
    "batchId": batch_id,
    "transitionRoot": transition_root,
    "finalStateRoot": final_root,
    "receiptCount": receipt_count,
    "validReceiptCount": valid_receipt_count,
    "bindingCommitment": binding_sha256,
    "field": "sha256_public_limbs",
}
(work_dir / "args.json").write_text(json.dumps(args, indent=2) + "\n", encoding="utf-8")
(work_dir / "claim.json").write_text(json.dumps(claim, indent=2) + "\n", encoding="utf-8")
print(json.dumps(claim, indent=2))
PY

cd "$PKG_DIR"
"$SCARB" build --no-warnings
PROGRAM="$(find target -type f -name '*.executable.json' | sort | head -1)"
if [ -z "$PROGRAM" ]; then
  echo "scarb did not produce an executable JSON" >&2
  exit 3
fi

PROOF_PATH="$WORK_DIR/proof.json"
STWO_LOG="$WORK_DIR/stwo.log"
STWO_TIME="$WORK_DIR/stwo_time.log"
/usr/bin/time -v "$STWO_RUN_AND_PROVE" \
  --program "$PROGRAM" \
  --program_type executable \
  --program_arguments_file "$WORK_DIR/args.json" \
  --proof_path "$PROOF_PATH" \
  --verify \
  > "$STWO_LOG" 2> "$STWO_TIME"

python3 - "$WORK_DIR" "$PROGRAM" "$PROOF_PATH" <<'PY'
import hashlib
import json
import pathlib
import sys

work_dir = pathlib.Path(sys.argv[1])
program = pathlib.Path(sys.argv[2])
proof = pathlib.Path(sys.argv[3])
claim = json.loads((work_dir / "claim.json").read_text(encoding="utf-8"))
summary = {
    "kind": "tlzk_stwo_batch_proof_summary",
    "mode": "stwo-cairo",
    "program": str(program),
    "programSha256": hashlib.sha256(program.read_bytes()).hexdigest(),
    "proofPath": str(proof),
    "proofSha256": hashlib.sha256(proof.read_bytes()).hexdigest(),
    "proofBytes": proof.stat().st_size,
    **claim,
}
(work_dir / "summary.json").write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")
print(json.dumps(summary, indent=2))
PY
