use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use ed25519_dalek::{Signature, VerifyingKey};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use wasm_bindgen::prelude::*;

const ANNOUNCEMENT_PROTOCOL: &str = "tlzk_checkpoint_announcement_v1";
const ANNOUNCEMENT_DOMAIN: &str = "tlzk-checkpoint-announcement-v1";
const ZK_VERIFIER_RESULT_PROTOCOL: &str = "tlzk_zk_verifier_result_v1";
const SUPPORTED_VERIFIER_ID: &str = "tlzk_rust_wasm_v0";
const SUPPORTED_PROOF_TYPES: &[&str] = &[
    "stwo-cairo-batch-binding-v1",
    "stwo-cairo-transition-v1",
    "raito-spv-inclusion-v1",
];
const MAX_ANNOUNCEMENT_BYTES: usize = 256 * 1024;
const MAX_SYNC_BUNDLE_BYTES: usize = 16 * 1024 * 1024;
const MAX_ZK_ENVELOPE_BYTES: usize = 2 * 1024 * 1024;
const ED25519_SPKI_PREFIX_HEX: &str = "302a300506032b6570032100";

fn response(ok: bool, reason: &str) -> String {
    json!({ "ok": ok, "reason": reason }).to_string()
}

fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    hex::encode(hasher.finalize())
}

fn canonical_json(value: &Value) -> String {
    match value {
        Value::Null => "null".to_string(),
        Value::Bool(v) => v.to_string(),
        Value::Number(v) => v.to_string(),
        Value::String(v) => serde_json::to_string(v).expect("string serialization"),
        Value::Array(values) => {
            let inner = values.iter().map(canonical_json).collect::<Vec<_>>().join(",");
            format!("[{}]", inner)
        }
        Value::Object(map) => {
            let mut keys = map.keys().collect::<Vec<_>>();
            keys.sort();
            let inner = keys
                .iter()
                .map(|key| {
                    format!(
                        "{}:{}",
                        serde_json::to_string(key).expect("key serialization"),
                        canonical_json(&map[*key])
                    )
                })
                .collect::<Vec<_>>()
                .join(",");
            format!("{{{}}}", inner)
        }
    }
}

fn get_path_string<'a>(value: &'a Value, path: &[&str]) -> Option<&'a str> {
    let mut cursor = value;
    for key in path {
        cursor = cursor.get(*key)?;
    }
    cursor.as_str()
}

fn get_non_empty_path_string<'a>(value: &'a Value, path: &[&str]) -> Option<&'a str> {
    get_path_string(value, path).filter(|s| !s.is_empty())
}

fn is_valid_even_lower_hex(text: &str) -> bool {
    !text.is_empty()
        && text.len() % 2 == 0
        && text
            .bytes()
            .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

fn is_positive_decimal_string(text: &str) -> bool {
    !text.is_empty()
        && text.bytes().all(|b| b.is_ascii_digit())
        && text.bytes().any(|b| b != b'0')
}

fn validate_movements(movements_val: &Value) -> Result<(), &'static str> {
    let movements = movements_val
        .as_array()
        .ok_or("ZK envelope movements must be an array")?;
    if movements.is_empty() {
        return Err("ZK envelope requires at least one token movement");
    }
    for movement in movements {
        let obj = movement
            .as_object()
            .ok_or("ZK movement entry must be an object")?;
        if obj.len() != 5 {
            return Err("ZK movement entry must be canonical");
        }
        let from = obj
            .get("from")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .ok_or("ZK movement missing from address")?;
        let to = obj
            .get("to")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .ok_or("ZK movement missing to address")?;
        if from == to {
            return Err("ZK movement must have distinct from/to addresses");
        }
        let property_id = obj
            .get("propertyId")
            .and_then(Value::as_u64)
            .ok_or("ZK movement has invalid propertyId")?;
        if property_id == 0 || property_id > ((1u64 << 53) - 1) {
            return Err("ZK movement propertyId out of range");
        }
        let amount = obj
            .get("amountUnits")
            .and_then(Value::as_str)
            .ok_or("ZK movement has invalid amountUnits")?;
        if !is_positive_decimal_string(amount) {
            return Err("ZK movement amountUnits must be a positive decimal integer");
        }
        if obj.get("memo").and_then(Value::as_str).is_none() {
            return Err("ZK movement memo must be a string");
        }
    }
    Ok(())
}

fn ed25519_key_from_spki_pem(pem: &str) -> Result<[u8; 32], String> {
    let body = pem
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty() && !line.starts_with("-----"))
        .collect::<Vec<_>>()
        .join("");
    let der = STANDARD
        .decode(body.as_bytes())
        .map_err(|err| format!("public key base64 decode failed: {}", err))?;
    if der.len() == 32 {
        let mut key = [0u8; 32];
        key.copy_from_slice(&der);
        return Ok(key);
    }
    let prefix = hex::decode(ED25519_SPKI_PREFIX_HEX).expect("static Ed25519 SPKI prefix");
    if der.len() == prefix.len() + 32 && der.starts_with(&prefix) {
        let mut key = [0u8; 32];
        key.copy_from_slice(&der[prefix.len()..]);
        return Ok(key);
    }
    Err("unsupported Ed25519 public key encoding".to_string())
}

#[wasm_bindgen]
pub fn verifier_limits_json() -> String {
    json!({
        "maxAnnouncementBytes": MAX_ANNOUNCEMENT_BYTES,
        "maxSyncBundleBytes": MAX_SYNC_BUNDLE_BYTES,
        "maxZkEnvelopeBytes": MAX_ZK_ENVELOPE_BYTES,
        "signatureAlgorithm": "ed25519",
        "hash": "sha256",
        "canonicalJson": "sorted-object-keys"
    })
    .to_string()
}

fn hash_value(value: &Value) -> String {
    sha256_hex(canonical_json(value).as_bytes())
}

fn get_path_bool(value: &Value, path: &[&str]) -> Option<bool> {
    let mut cursor = value;
    for key in path {
        cursor = cursor.get(*key)?;
    }
    cursor.as_bool()
}

#[wasm_bindgen]
pub fn verify_zk_consensus_envelope_json(envelope_json: &str) -> String {
    if envelope_json.len() > MAX_ZK_ENVELOPE_BYTES {
        return response(false, "ZK consensus envelope exceeds deterministic memory limit");
    }

    let envelope: Value = match serde_json::from_str(envelope_json) {
        Ok(value) => value,
        Err(err) => return response(false, &format!("invalid ZK envelope JSON: {}", err)),
    };
    if get_path_string(&envelope, &["kind"]) != Some("tlzk_zk_consensus_envelope") {
        return response(false, "wrong ZK consensus envelope kind");
    }
    let core = match envelope.get("envelopeCore") {
        Some(value) if value.is_object() => value,
        _ => return response(false, "missing ZK envelope core"),
    };
    if get_path_string(core, &["protocol"]) != Some("tlzk_zk_consensus_envelope_v1") {
        return response(false, "wrong ZK consensus envelope protocol");
    }

    let verifier_id = match get_non_empty_path_string(core, &["verifierId"]) {
        Some(value) if value == SUPPORTED_VERIFIER_ID => value,
        _ => return response(false, "unsupported ZK verifier"),
    };
    let proof_type = match get_non_empty_path_string(core, &["proofType"]) {
        Some(value) if SUPPORTED_PROOF_TYPES.contains(&value) => value,
        _ => return response(false, "unsupported ZK proof type"),
    };
    let proof_hash = match get_non_empty_path_string(core, &["proofHash"]) {
        Some(value) => value,
        None => return response(false, "missing ZK proof hash"),
    };
    let program_hash = match get_non_empty_path_string(core, &["programHash"]) {
        Some(value) => value,
        None => return response(false, "missing ZK program hash"),
    };

    let envelope_id = hash_value(core);
    if get_non_empty_path_string(&envelope, &["envelopeId"]) != Some(envelope_id.as_str()) {
        return response(false, "ZK consensus envelope id mismatch");
    }
    let public_inputs = match core.get("publicInputs") {
        Some(value) if value.is_object() => value,
        _ => return response(false, "missing ZK public inputs"),
    };
    let public_input_hash = hash_value(public_inputs);
    if get_non_empty_path_string(core, &["publicInputHash"]) != Some(public_input_hash.as_str()) {
        return response(false, "ZK public input hash mismatch");
    }

    let movements = match core.get("movements") {
        Some(value) => value,
        None => return response(false, "missing ZK movements"),
    };
    if let Err(reason) = validate_movements(movements) {
        return response(false, reason);
    }
    let computed_movement_root = hash_value(movements);
    let movement_root = match get_non_empty_path_string(core, &["movementRoot"]) {
        Some(value) => value,
        None => return response(false, "missing ZK movement root"),
    };
    if movement_root != computed_movement_root
        || get_non_empty_path_string(public_inputs, &["movementRoot"]) != Some(movement_root)
    {
        return response(false, "ZK movement root public input mismatch");
    }

    let da_blob = match core.get("daBlob") {
        Some(value) => value,
        None => return response(false, "missing ZK DA blob"),
    };
    let computed_da_blob_hash = hash_value(da_blob);
    let da_blob_hash = match get_non_empty_path_string(public_inputs, &["daBlobHash"]) {
        Some(value) if value == computed_da_blob_hash => value,
        _ => return response(false, "ZK DA blob public input mismatch"),
    };

    let signed_l1_hash = match get_non_empty_path_string(core, &["signedL1Tx", "hash"]) {
        Some(value) => value,
        None => return response(false, "missing signed L1 transaction hash"),
    };
    if get_non_empty_path_string(public_inputs, &["signedL1TxHash"]) != Some(signed_l1_hash) {
        return response(false, "signed L1 transaction public input mismatch");
    }
    let signed_l1_hex = match get_non_empty_path_string(core, &["signedL1Tx", "hex"]) {
        Some(value) if is_valid_even_lower_hex(value) => value,
        _ => return response(false, "missing or invalid signed L1 transaction hex"),
    };
    if sha256_hex(signed_l1_hex.as_bytes()) != signed_l1_hash {
        return response(false, "signed L1 transaction hash mismatch");
    }

    let batch_l2_hash = match get_non_empty_path_string(core, &["batchL2Tx", "hash"]) {
        Some(value) => value,
        None => return response(false, "missing batch L2 transaction hash"),
    };
    if get_non_empty_path_string(public_inputs, &["batchL2TxHash"]) != Some(batch_l2_hash) {
        return response(false, "batch L2 transaction public input mismatch");
    }
    let batch_l2_hex = match get_non_empty_path_string(core, &["batchL2Tx", "hex"]) {
        Some(value) if is_valid_even_lower_hex(value) => value,
        _ => return response(false, "missing or invalid batch L2 transaction hex"),
    };
    if sha256_hex(batch_l2_hex.as_bytes()) != batch_l2_hash {
        return response(false, "batch L2 transaction hash mismatch");
    }

    let result = match envelope.get("verifierResult") {
        Some(value) if value.is_object() => value,
        _ => return response(false, "missing ZK verifier result"),
    };
    if get_path_string(result, &["kind"]) != Some("tlzk_zk_verifier_result") {
        return response(false, "wrong ZK verifier result kind");
    }
    let result_core = match result.get("resultCore") {
        Some(value) if value.is_object() => value,
        _ => return response(false, "missing ZK verifier result core"),
    };
    if get_path_string(result_core, &["protocol"]) != Some(ZK_VERIFIER_RESULT_PROTOCOL) {
        return response(false, "wrong ZK verifier result protocol");
    }
    let result_id = hash_value(result_core);
    if get_non_empty_path_string(result, &["resultId"]) != Some(result_id.as_str()) {
        return response(false, "ZK verifier result id mismatch");
    }
    if get_path_bool(result_core, &["ok"]) != Some(true) {
        return response(false, "ZK verifier result is not ok");
    }
    if get_non_empty_path_string(result_core, &["envelopeId"]) != Some(envelope_id.as_str()) {
        return response(false, "ZK verifier result envelope mismatch");
    }
    if get_non_empty_path_string(result_core, &["verifierId"]) != Some(verifier_id) {
        return response(false, "ZK verifier result verifier mismatch");
    }
    if get_non_empty_path_string(result_core, &["proofType"]) != Some(proof_type) {
        return response(false, "ZK verifier result proof type mismatch");
    }
    if get_non_empty_path_string(result_core, &["proofHash"]) != Some(proof_hash) {
        return response(false, "ZK verifier result proof hash mismatch");
    }
    if get_non_empty_path_string(result_core, &["programHash"]) != Some(program_hash) {
        return response(false, "ZK verifier result program hash mismatch");
    }
    if get_non_empty_path_string(result_core, &["publicInputHash"])
        != Some(public_input_hash.as_str())
    {
        return response(false, "ZK verifier result public input mismatch");
    }
    if get_non_empty_path_string(result_core, &["daBlobHash"]) != Some(da_blob_hash) {
        return response(false, "ZK verifier result DA blob mismatch");
    }

    json!({
        "ok": true,
        "envelopeId": envelope_id,
        "verifierId": verifier_id,
        "proofType": proof_type,
        "resultId": result_id
    })
    .to_string()
}

#[wasm_bindgen]
pub fn verify_checkpoint_announcement_json(announcement_json: &str) -> String {
    if announcement_json.len() > MAX_ANNOUNCEMENT_BYTES {
        return response(false, "announcement exceeds deterministic memory limit");
    }

    let announcement: Value = match serde_json::from_str(announcement_json) {
        Ok(value) => value,
        Err(err) => return response(false, &format!("invalid announcement JSON: {}", err)),
    };

    if get_path_string(&announcement, &["kind"]) != Some("tlzk_checkpoint_announcement") {
        return response(false, "wrong announcement kind");
    }

    let core = match announcement.get("announcementCore") {
        Some(value) if value.is_object() => value,
        _ => return response(false, "missing announcement core"),
    };
    if get_path_string(core, &["protocol"]) != Some(ANNOUNCEMENT_PROTOCOL) {
        return response(false, "wrong announcement protocol");
    }
    let announcement_id = sha256_hex(canonical_json(core).as_bytes());
    if get_non_empty_path_string(&announcement, &["announcementId"]) != Some(announcement_id.as_str())
    {
        return response(false, "announcement id mismatch");
    }
    if get_non_empty_path_string(&announcement, &["signature", "announcementId"])
        != Some(announcement_id.as_str())
    {
        return response(false, "signature announcement id mismatch");
    }
    if get_path_string(&announcement, &["signature", "algorithm"]) != Some("ed25519") {
        return response(false, "unsupported signature algorithm");
    }
    if get_path_string(&announcement, &["signature", "domain"]) != Some(ANNOUNCEMENT_DOMAIN) {
        return response(false, "signature domain mismatch");
    }

    let public_key_pem = match get_non_empty_path_string(core, &["runner", "publicKeyPem"]) {
        Some(value) => value,
        None => return response(false, "missing runner public key"),
    };
    if let Some(claimed_hash) = get_non_empty_path_string(core, &["runner", "publicKeySha256"]) {
        let normalized_pem = public_key_pem.replace("\\n", "\n");
        let normalized_pem = normalized_pem.trim();
        if sha256_hex(normalized_pem.as_bytes()) != claimed_hash {
            return response(false, "runner public key sha256 mismatch");
        }
    }
    let public_key_bytes = match ed25519_key_from_spki_pem(public_key_pem) {
        Ok(value) => value,
        Err(err) => return response(false, &err),
    };
    let public_key = match VerifyingKey::from_bytes(&public_key_bytes) {
        Ok(value) => value,
        Err(err) => return response(false, &format!("invalid Ed25519 public key: {}", err)),
    };

    let signature_base64 = match get_non_empty_path_string(&announcement, &["signature", "signatureBase64"]) {
        Some(value) => value,
        None => return response(false, "missing signature"),
    };
    let signature_bytes = match STANDARD.decode(signature_base64.as_bytes()) {
        Ok(value) => value,
        Err(err) => return response(false, &format!("signature base64 decode failed: {}", err)),
    };
    if signature_bytes.len() != 64 {
        return response(false, "invalid Ed25519 signature length");
    }
    let signature = match Signature::from_slice(&signature_bytes) {
        Ok(value) => value,
        Err(err) => return response(false, &format!("invalid Ed25519 signature: {}", err)),
    };

    let message = format!("{}:{}", ANNOUNCEMENT_DOMAIN, announcement_id);
    match public_key.verify_strict(message.as_bytes(), &signature) {
        Ok(_) => json!({
            "ok": true,
            "announcementId": announcement_id,
            "checkpointId": get_path_string(core, &["checkpointId"]).unwrap_or("")
        })
        .to_string(),
        Err(err) => response(false, &format!("signature verification failed: {}", err)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn resign_envelope(envelope: &mut Value) {
        let public_input_hash = hash_value(&envelope["envelopeCore"]["publicInputs"]);
        envelope["envelopeCore"]["publicInputHash"] = json!(public_input_hash);
        let envelope_id = hash_value(&envelope["envelopeCore"]);
        envelope["envelopeId"] = json!(envelope_id);
        envelope["verifierResult"]["resultCore"]["envelopeId"] = json!(envelope_id);
        envelope["verifierResult"]["resultCore"]["publicInputHash"] = json!(public_input_hash);
        let result_id = hash_value(&envelope["verifierResult"]["resultCore"]);
        envelope["verifierResult"]["resultId"] = json!(result_id);
    }

    #[test]
    fn verifies_latest_checkpoint_announcement_fixture() {
        let fixture = include_str!("../../../artifacts/tl_state_checkpoints/announcement_latest.json");
        let result: Value =
            serde_json::from_str(&verify_checkpoint_announcement_json(fixture)).expect("result JSON");
        assert_eq!(result["ok"], true);
    }

    #[test]
    fn verifies_latest_zk_consensus_envelope_fixture() {
        let fixture = include_str!("../../../artifacts/zk_consensus/zk_batch_movement_latest.json");
        let demo: Value = serde_json::from_str(fixture).expect("demo JSON");
        let envelope = serde_json::to_string(&demo["envelope"]).expect("envelope JSON");
        let result: Value =
            serde_json::from_str(&verify_zk_consensus_envelope_json(&envelope)).expect("result JSON");
        assert_eq!(result["ok"], true);
    }

    #[test]
    fn rejects_none_equals_none_missing_fields_in_zk_envelope() {
        let fixture = include_str!("../../../artifacts/zk_consensus/zk_batch_movement_latest.json");
        let demo: Value = serde_json::from_str(fixture).expect("demo JSON");

        for field in ["proofHash", "programHash", "verifierId", "proofType"] {
            let mut env = demo["envelope"].clone();
            env["envelopeCore"].as_object_mut().unwrap().remove(field);
            env["verifierResult"]["resultCore"].as_object_mut().unwrap().remove(field);
            resign_envelope(&mut env);
            let res: Value = serde_json::from_str(&verify_zk_consensus_envelope_json(
                &serde_json::to_string(&env).unwrap(),
            ))
            .unwrap();
            assert_eq!(res["ok"], false, "missing {field} must be rejected");
        }
    }

    #[test]
    fn rejects_tampered_movements_and_da_blob_with_recomputed_ids() {
        let fixture = include_str!("../../../artifacts/zk_consensus/zk_batch_movement_latest.json");
        let demo: Value = serde_json::from_str(fixture).expect("demo JSON");

        // Tamper movements without updating movementRoot
        let mut bad_moves = demo["envelope"].clone();
        bad_moves["envelopeCore"]["movements"][0]["amountUnits"] = json!("999999999");
        resign_envelope(&mut bad_moves);
        let res: Value = serde_json::from_str(&verify_zk_consensus_envelope_json(
            &serde_json::to_string(&bad_moves).unwrap(),
        ))
        .unwrap();
        assert_eq!(res["ok"], false);

        // Tamper daBlob without updating daBlobHash
        let mut bad_da = demo["envelope"].clone();
        bad_da["envelopeCore"]["daBlob"]["carrier"] = json!("forged");
        resign_envelope(&mut bad_da);
        let res: Value = serde_json::from_str(&verify_zk_consensus_envelope_json(
            &serde_json::to_string(&bad_da).unwrap(),
        ))
        .unwrap();
        assert_eq!(res["ok"], false);

        // Wrong verifierResult protocol
        let mut bad_proto = demo["envelope"].clone();
        bad_proto["verifierResult"]["resultCore"]["protocol"] = json!("forged_v0");
        resign_envelope(&mut bad_proto);
        let res: Value = serde_json::from_str(&verify_zk_consensus_envelope_json(
            &serde_json::to_string(&bad_proto).unwrap(),
        ))
        .unwrap();
        assert_eq!(res["ok"], false);
    }

    #[test]
    fn rejects_wrong_announcement_protocol_and_mismatched_key_hash() {
        let fixture = include_str!("../../../artifacts/tl_state_checkpoints/announcement_latest.json");
        let mut ann: Value = serde_json::from_str(fixture).unwrap();
        ann["announcementCore"]["protocol"] = json!("wrong_proto");
        let res: Value = serde_json::from_str(&verify_checkpoint_announcement_json(
            &serde_json::to_string(&ann).unwrap(),
        ))
        .unwrap();
        assert_eq!(res["ok"], false);

        let mut ann2: Value = serde_json::from_str(fixture).unwrap();
        ann2["announcementCore"]["runner"]["publicKeySha256"] = json!("00".repeat(32));
        let new_id = sha256_hex(canonical_json(&ann2["announcementCore"]).as_bytes());
        ann2["announcementId"] = json!(new_id);
        ann2["signature"]["announcementId"] = json!(new_id);
        let res2: Value = serde_json::from_str(&verify_checkpoint_announcement_json(
            &serde_json::to_string(&ann2).unwrap(),
        ))
        .unwrap();
        assert_eq!(res2["ok"], false);
    }
}
