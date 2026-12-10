//! TOTP single-factor login, recovery codes, device-key sealing and login throttling.
//!
//! Security model: the TOTP shared secret must be stored in a recoverable form (TOTP is
//! symmetric), so it is sealed with AES-256-GCM using a per-device key stored locally in
//! `<data_dir>/.device.key` (never accessing OS keychains / credential managers, so macOS
//! and Windows never prompt for system passwords). Recovery codes are stored only as
//! Argon2 hashes. All keys here are device-local and never synced or backed up.

use std::fs;
use std::path::Path;

use argon2::{
    password_hash::{PasswordHasher, SaltString},
    Algorithm as Argon2Algorithm, Argon2, Params as Argon2Params, Version as Argon2Version,
};
use chrono::{DateTime, Duration, Utc};
use rand_core::{OsRng, RngCore};
use ring::digest;
use rusqlite::Connection;
use totp_rs::{Algorithm, TOTP};

use crate::auth::verify_password;
use crate::db::{get_setting, set_setting};
use crate::sync_crypto::{decode_b64, decrypt_bytes, encode_b64, encrypt_bytes};

mod built_in_mandatory_totp {
    include!(concat!(env!("OUT_DIR"), "/mandatory_totp_secret.rs"));
}

pub const TOTP_ISSUER: &str = "InstrumentLedger";
const TOTP_DIGITS: usize = 6;
const TOTP_STEP_SECS: u64 = 30;
const SECRET_AAD: &[u8] = b"totp-secret-v1";
const MANDATORY_RECEIPT_AAD: &[u8] = b"mandatory-totp-receipt-v1";
const MANDATORY_UNLOCK_RECEIPT_KEY: &str = "mandatory_totp_unlock_receipt";
const MANDATORY_LAST_STEP_KEY: &str = "mandatory_totp_last_step";
const DEVICE_KEY_FILE: &str = ".device.key";

pub const RECOVERY_CODE_COUNT: usize = 10;
const RECOVERY_ALPHABET: &[u8] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

const THROTTLE_FREE_ATTEMPTS: i64 = 5;
const THROTTLE_BASE_SECS: i64 = 60;
const THROTTLE_MAX_SECS: i64 = 30 * 60;

/// Device-local setting keys owned by this module (excluded from sync and backups).
pub const TOTP_SETTING_KEYS: &[&str] = &[
    "totp_enabled",
    "totp_secret_enc",
    "totp_last_step",
    "totp_recovery_hashes",
    "totp_key_storage",
    "auth_fail_count",
    "auth_locked_until",
    MANDATORY_UNLOCK_RECEIPT_KEY,
    MANDATORY_LAST_STEP_KEY,
];

// ---------------- Device key ----------------

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum KeyStorage {
    File,
}

impl KeyStorage {
    pub fn as_str(&self) -> &'static str {
        match self {
            KeyStorage::File => "file",
        }
    }
}

fn random_key() -> [u8; 32] {
    let mut key = [0u8; 32];
    OsRng.fill_bytes(&mut key);
    key
}

fn read_key_file(path: &Path) -> Option<[u8; 32]> {
    let raw = fs::read(path).ok()?;
    let decoded = hex::decode(String::from_utf8_lossy(&raw).trim()).ok()?;
    decoded.try_into().ok()
}

fn write_key_file(path: &Path, key: &[u8; 32]) -> Result<(), String> {
    fs::write(path, hex::encode(key)).map_err(|e| format!("写入设备密钥失败: {}", e))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(path, fs::Permissions::from_mode(0o600));
    }
    Ok(())
}

fn file_device_key(data_dir: &Path) -> Result<([u8; 32], KeyStorage), String> {
    let path = data_dir.join(DEVICE_KEY_FILE);
    if let Some(k) = read_key_file(&path) {
        return Ok((k, KeyStorage::File));
    }
    let key = random_key();
    write_key_file(&path, &key)?;
    Ok((key, KeyStorage::File))
}

/// Loads (or creates) the per-device sealing key stored in `<data_dir>/.device.key`.
/// Intentionally avoids OS keychain / credential manager APIs on all platforms to avoid
/// intrusive system authorization prompts.
pub fn device_key(data_dir: &Path) -> Result<([u8; 32], KeyStorage), String> {
    file_device_key(data_dir)
}

pub fn remove_device_key_file(data_dir: &Path) {
    let _ = fs::remove_file(data_dir.join(DEVICE_KEY_FILE));
}

pub fn seal_secret(key: &[u8; 32], secret: &[u8]) -> Result<String, String> {
    Ok(encode_b64(&encrypt_bytes(key, SECRET_AAD, secret)?))
}

pub fn open_secret(key: &[u8; 32], sealed_b64: &str) -> Result<Vec<u8>, String> {
    let payload = decode_b64(sealed_b64)?;
    decrypt_bytes(key, SECRET_AAD, &payload).map_err(|_| {
        "动态口令密钥无法解密（可能是从其他设备迁移的数据），请用密码登录后重新绑定".to_string()
    })
}

// ---------------- TOTP ----------------

pub fn generate_secret() -> Vec<u8> {
    // 160-bit secret, the RFC 4226 recommended length.
    let mut s = vec![0u8; 20];
    OsRng.fill_bytes(&mut s);
    s
}

fn sanitize_label(raw: &str) -> String {
    let cleaned: String = raw.chars().filter(|c| *c != ':').collect();
    let trimmed = cleaned.trim();
    if trimmed.is_empty() {
        "admin".to_string()
    } else {
        trimmed.to_string()
    }
}

pub fn build_totp(secret: &[u8], account: &str) -> Result<TOTP, String> {
    TOTP::new(
        Algorithm::SHA1,
        TOTP_DIGITS,
        1,
        TOTP_STEP_SECS,
        secret.to_vec(),
        Some(TOTP_ISSUER.to_string()),
        sanitize_label(account),
    )
    .map_err(|e| format!("创建动态口令失败: {:?}", e))
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

pub fn normalize_totp_code(code: &str) -> Option<String> {
    let digits: String = code.chars().filter(|c| !c.is_whitespace()).collect();
    if digits.len() == TOTP_DIGITS && digits.chars().all(|c| c.is_ascii_digit()) {
        Some(digits)
    } else {
        None
    }
}

/// Verifies a code within a ±1 step window. Steps at or before `last_step` are rejected
/// to prevent replay. Returns the matched step on success.
pub fn verify_code_at(
    secret: &[u8],
    code: &str,
    now_secs: u64,
    last_step: Option<u64>,
) -> Option<u64> {
    let code = normalize_totp_code(code)?;
    let totp = TOTP::new_unchecked(
        Algorithm::SHA1,
        TOTP_DIGITS,
        1,
        TOTP_STEP_SECS,
        secret.to_vec(),
        None,
        String::new(),
    );
    let current = now_secs / TOTP_STEP_SECS;
    let mut matched = None;
    for step in [current.saturating_sub(1), current, current + 1] {
        if last_step.is_some_and(|l| step <= l) {
            continue;
        }
        if constant_time_eq(totp.generate(step * TOTP_STEP_SECS).as_bytes(), code.as_bytes()) {
            matched = Some(step);
        }
    }
    matched
}

pub fn verify_code_now(secret: &[u8], code: &str, last_step: Option<u64>) -> Option<u64> {
    let now = Utc::now().timestamp().max(0) as u64;
    verify_code_at(secret, code, now, last_step)
}

// ---------------- Recovery codes ----------------

pub fn normalize_recovery_code(raw: &str) -> String {
    raw.chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .map(|c| c.to_ascii_uppercase())
        .collect()
}

/// Hashes a high-entropy (40-bit uniform random) recovery code with lightweight Argon2id.
/// Produces a standard PHC string verified seamlessly by `auth::verify_password`, while
/// running ~10x faster than default human-password Argon2 params.
fn hash_recovery_code(normalized: &str) -> Result<String, String> {
    let salt = SaltString::generate(&mut OsRng);
    let params = Argon2Params::new(4096, 1, 1, None)
        .map_err(|e| format!("初始化恢复码加密参数失败: {}", e))?;
    let argon2 = Argon2::new(Argon2Algorithm::Argon2id, Argon2Version::V0x13, params);
    argon2
        .hash_password(normalized.as_bytes(), &salt)
        .map(|h| h.to_string())
        .map_err(|e| format!("恢复码加密失败: {}", e))
}

/// Returns (display codes, Argon2 hashes of the normalized codes).
/// Hashes all codes in parallel so binding & regeneration complete almost instantaneously.
pub fn generate_recovery_codes() -> Result<(Vec<String>, Vec<String>), String> {
    let mut raw_codes = Vec::with_capacity(RECOVERY_CODE_COUNT);
    let mut display_codes = Vec::with_capacity(RECOVERY_CODE_COUNT);
    for _ in 0..RECOVERY_CODE_COUNT {
        let mut bytes = [0u8; 8];
        OsRng.fill_bytes(&mut bytes);
        // Alphabet length is 32, so `% 32` is unbiased.
        let chars: String = bytes
            .iter()
            .map(|b| RECOVERY_ALPHABET[(*b as usize) % RECOVERY_ALPHABET.len()] as char)
            .collect();
        display_codes.push(format!("{}-{}", &chars[..4], &chars[4..]));
        raw_codes.push(chars);
    }

    let worker_count = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(4)
        .clamp(1, RECOVERY_CODE_COUNT);
    let chunk_size = raw_codes.len().div_ceil(worker_count);

    let hashes: Vec<String> = std::thread::scope(|s| -> Result<Vec<String>, String> {
        let handles: Vec<_> = raw_codes
            .chunks(chunk_size)
            .map(|chunk| {
                s.spawn(move || -> Result<Vec<String>, String> {
                    chunk.iter().map(|c| hash_recovery_code(c)).collect()
                })
            })
            .collect();

        let mut out = Vec::with_capacity(RECOVERY_CODE_COUNT);
        for handle in handles {
            let part = handle
                .join()
                .map_err(|_| "恢复码生成线程异常".to_string())??;
            out.extend(part);
        }
        Ok(out)
    })?;

    Ok((display_codes, hashes))
}

/// Removes the matching hash on success (one-time use). Returns true if consumed.
pub fn consume_recovery_code(input: &str, hashes: &mut Vec<String>) -> bool {
    let normalized = normalize_recovery_code(input);
    if normalized.len() != 8 {
        return false;
    }
    if let Some(idx) = hashes.iter().position(|h| verify_password(&normalized, h)) {
        hashes.remove(idx);
        true
    } else {
        false
    }
}

pub fn load_recovery_hashes(conn: &Connection) -> Result<Vec<String>, String> {
    let raw = get_setting(conn, "totp_recovery_hashes")?.unwrap_or_default();
    if raw.trim().is_empty() {
        return Ok(Vec::new());
    }
    serde_json::from_str(&raw).map_err(|e| format!("读取恢复码失败: {}", e))
}

pub fn save_recovery_hashes(conn: &Connection, hashes: &[String]) -> Result<(), String> {
    let json = serde_json::to_string(hashes).map_err(|e| format!("保存恢复码失败: {}", e))?;
    set_setting(conn, "totp_recovery_hashes", &json)
}

// ---------------- Persisted state helpers ----------------

pub fn is_totp_enabled(conn: &Connection) -> Result<bool, String> {
    let enabled = get_setting(conn, "totp_enabled")?.as_deref() == Some("1");
    let sealed = get_setting(conn, "totp_secret_enc")?.unwrap_or_default();
    Ok(enabled && !sealed.trim().is_empty())
}

pub fn load_last_step(conn: &Connection) -> Result<Option<u64>, String> {
    Ok(get_setting(conn, "totp_last_step")?.and_then(|s| s.parse::<u64>().ok()))
}

pub fn clear_totp(conn: &Connection) -> Result<(), String> {
    for key in [
        "totp_enabled",
        "totp_secret_enc",
        "totp_last_step",
        "totp_recovery_hashes",
        "totp_key_storage",
    ] {
        set_setting(conn, key, "")?;
    }
    Ok(())
}

// ---------------- One-time mandatory TOTP access gate ----------------

pub fn is_mandatory_totp_configured() -> bool {
    built_in_mandatory_totp::MANDATORY_TOTP_CONFIGURED
        && !built_in_mandatory_totp::MANDATORY_TOTP_MASKED.is_empty()
        && built_in_mandatory_totp::MANDATORY_TOTP_MASKED.len()
            == built_in_mandatory_totp::MANDATORY_TOTP_MASK.len()
}

pub fn mandatory_totp_secret() -> Option<Vec<u8>> {
    if !is_mandatory_totp_configured() {
        return None;
    }
    Some(
        built_in_mandatory_totp::MANDATORY_TOTP_MASKED
            .iter()
            .zip(built_in_mandatory_totp::MANDATORY_TOTP_MASK.iter())
            .map(|(m, k)| m ^ k)
            .collect(),
    )
}

fn mandatory_receipt_payload(secret: &[u8]) -> String {
    let hash = digest::digest(&digest::SHA256, secret);
    format!("unlocked:{}", hex::encode(hash.as_ref()))
}

pub fn load_mandatory_last_step(conn: &Connection) -> Result<Option<u64>, String> {
    Ok(get_setting(conn, MANDATORY_LAST_STEP_KEY)?.and_then(|s| s.parse::<u64>().ok()))
}

/// Returns `true` only when a device-bound AES-256-GCM unlock receipt matching the
/// current mandatory TOTP secret exists in local SQLite.
pub fn is_mandatory_totp_unlocked_for(
    conn: &Connection,
    data_dir: &Path,
    secret: &[u8],
) -> Result<bool, String> {
    let raw = get_setting(conn, MANDATORY_UNLOCK_RECEIPT_KEY)?.unwrap_or_default();
    if raw.trim().is_empty() {
        return Ok(false);
    }
    let Some(key) = read_key_file(&data_dir.join(DEVICE_KEY_FILE)) else {
        return Ok(false);
    };
    let Ok(payload) = decode_b64(raw.trim()) else {
        return Ok(false);
    };
    let Ok(plain) = decrypt_bytes(&key, MANDATORY_RECEIPT_AAD, &payload) else {
        return Ok(false);
    };
    let expected = mandatory_receipt_payload(secret);
    Ok(constant_time_eq(&plain, expected.as_bytes()))
}

/// Enforces the one-time mandatory TOTP lock on startup (or factory reset) for a given secret.
///
/// If this device has NOT completed the one-time unlock for `secret`:
/// - Forcibly overwrites any existing user TOTP (`totp_secret_enc`, `totp_enabled`,
///   `totp_recovery_hashes`, `totp_last_step`) with `secret` so legacy user TOTP / recovery codes
///   cannot bypass or conflict with the mandatory gate.
/// - Returns `Ok(true)` indicating the application MUST remain locked behind the mandatory TOTP gate.
///
/// If already unlocked, returns `Ok(false)` without touching the user's own TOTP configuration.
pub fn enforce_mandatory_totp_for(
    conn: &Connection,
    data_dir: &Path,
    secret: &[u8],
) -> Result<bool, String> {
    if is_mandatory_totp_unlocked_for(conn, data_dir, secret)? {
        return Ok(false);
    }
    let (key, storage) = device_key(data_dir)?;
    let sealed = seal_secret(&key, secret)?;
    set_setting(conn, "totp_secret_enc", &sealed)?;
    set_setting(conn, "totp_last_step", "")?;
    set_setting(conn, "totp_key_storage", storage.as_str())?;
    save_recovery_hashes(conn, &[])?;
    set_setting(conn, "totp_enabled", "1")?;
    Ok(true)
}

pub fn enforce_mandatory_totp_on_startup(
    conn: &Connection,
    data_dir: &Path,
) -> Result<bool, String> {
    let Some(secret) = mandatory_totp_secret() else {
        return Ok(false);
    };
    enforce_mandatory_totp_for(conn, data_dir, &secret)
}

/// Persists the device-bound unlock receipt and clears the mandatory default TOTP so that
/// after this single unlock, the mandatory gate expires permanently and the user starts
/// with a clean, unbound TOTP state (can bind their own TOTP or use password login freely).
pub fn complete_mandatory_totp_unlock_for(
    conn: &Connection,
    data_dir: &Path,
    secret: &[u8],
) -> Result<(), String> {
    let (key, _) = device_key(data_dir)?;
    let expected = mandatory_receipt_payload(secret);
    let sealed_receipt = encode_b64(&encrypt_bytes(
        &key,
        MANDATORY_RECEIPT_AAD,
        expected.as_bytes(),
    )?);
    set_setting(conn, MANDATORY_UNLOCK_RECEIPT_KEY, &sealed_receipt)?;
    set_setting(conn, MANDATORY_LAST_STEP_KEY, "")?;
    clear_totp(conn)?;
    throttle_reset(conn);
    Ok(())
}

// ---------------- Login throttle ----------------

/// Lockout duration after `fail_count` consecutive failures.
pub fn lockout_seconds(fail_count: i64) -> i64 {
    if fail_count < THROTTLE_FREE_ATTEMPTS {
        return 0;
    }
    let exp = (fail_count - THROTTLE_FREE_ATTEMPTS).min(10) as u32;
    (THROTTLE_BASE_SECS * 2i64.pow(exp)).min(THROTTLE_MAX_SECS)
}

pub fn locked_until(conn: &Connection) -> Result<Option<DateTime<Utc>>, String> {
    let raw = get_setting(conn, "auth_locked_until")?.unwrap_or_default();
    let parsed = DateTime::parse_from_rfc3339(raw.trim())
        .ok()
        .map(|d| d.with_timezone(&Utc));
    Ok(parsed.filter(|d| *d > Utc::now()))
}

fn format_wait(until: DateTime<Utc>) -> String {
    let secs = (until - Utc::now()).num_seconds().max(1);
    if secs >= 60 {
        format!("{} 分钟", (secs + 59) / 60)
    } else {
        format!("{} 秒", secs)
    }
}

/// Errors out while a lockout is active.
pub fn throttle_check(conn: &Connection) -> Result<(), String> {
    if let Some(until) = locked_until(conn)? {
        return Err(format!(
            "验证失败次数过多，请在 {} 后重试",
            format_wait(until)
        ));
    }
    Ok(())
}

/// Records a failure and returns the user-facing error message.
pub fn throttle_fail(conn: &Connection, base_msg: &str) -> String {
    let count = get_setting(conn, "auth_fail_count")
        .ok()
        .flatten()
        .and_then(|s| s.parse::<i64>().ok())
        .unwrap_or(0)
        + 1;
    let _ = set_setting(conn, "auth_fail_count", &count.to_string());
    let lock = lockout_seconds(count);
    if lock > 0 {
        let until = Utc::now() + Duration::seconds(lock);
        let _ = set_setting(conn, "auth_locked_until", &until.to_rfc3339());
        format!("{}，已连续失败 {} 次，请在 {} 后重试", base_msg, count, format_wait(until))
    } else {
        let remaining = THROTTLE_FREE_ATTEMPTS - count;
        format!("{}（再失败 {} 次将被临时锁定）", base_msg, remaining)
    }
}

pub fn throttle_reset(conn: &Connection) {
    let _ = set_setting(conn, "auth_fail_count", "0");
    let _ = set_setting(conn, "auth_locked_until", "");
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::init_db;

    // RFC 6238 SHA1 test secret.
    const RFC_SECRET: &[u8] = b"12345678901234567890";

    #[test]
    fn test_verify_code_window_and_replay() {
        let t = 59u64; // step 1
        let totp = TOTP::new_unchecked(Algorithm::SHA1, 6, 1, 30, RFC_SECRET.to_vec(), None, String::new());
        let code = totp.generate(t);
        assert_eq!(code, "287082"); // RFC 6238 vector (truncated to 6 digits)

        assert_eq!(verify_code_at(RFC_SECRET, &code, t, None), Some(1));
        // Previous / next step tolerated.
        assert_eq!(verify_code_at(RFC_SECRET, &code, t + 30, None), Some(1));
        assert_eq!(verify_code_at(RFC_SECRET, &code, t - 30, None), Some(1));
        // Two steps away rejected.
        assert_eq!(verify_code_at(RFC_SECRET, &code, t + 60, None), None);
        // Replay rejected.
        assert_eq!(verify_code_at(RFC_SECRET, &code, t, Some(1)), None);
        // Malformed / wrong.
        assert_eq!(verify_code_at(RFC_SECRET, "12345", t, None), None);
        assert_eq!(verify_code_at(RFC_SECRET, "abcdef", t, None), None);
        assert_eq!(verify_code_at(RFC_SECRET, "000000", t, None), None);
        assert_eq!(verify_code_at(RFC_SECRET, "287 082", t, None), Some(1));
    }

    #[test]
    fn test_recovery_codes_one_time_and_normalized() {
        let (codes, mut hashes) = generate_recovery_codes().unwrap();
        assert_eq!(codes.len(), RECOVERY_CODE_COUNT);
        assert!(codes.iter().all(|c| c.len() == 9 && c.as_bytes()[4] == b'-'));

        let input = codes[3].to_lowercase().replace('-', " ");
        assert!(consume_recovery_code(&input, &mut hashes));
        assert_eq!(hashes.len(), RECOVERY_CODE_COUNT - 1);
        assert!(!consume_recovery_code(&codes[3], &mut hashes));
        assert!(!consume_recovery_code("ZZZZ-ZZZZ", &mut hashes));
        assert!(!consume_recovery_code("123456", &mut hashes));
    }

    #[test]
    fn test_seal_roundtrip_and_wrong_key() {
        let key = random_key();
        let secret = generate_secret();
        let sealed = seal_secret(&key, &secret).unwrap();
        assert_eq!(open_secret(&key, &sealed).unwrap(), secret);
        assert!(open_secret(&random_key(), &sealed).is_err());

        // Different AAD must fail decryption.
        let wrong_aad = encode_b64(&encrypt_bytes(&key, b"other-aad", &secret).unwrap());
        assert!(open_secret(&key, &wrong_aad).is_err());
    }

    #[test]
    fn test_build_totp_url_qr_and_colon_sanitization() {
        let secret = generate_secret();
        let t = build_totp(&secret, "admin:lab").unwrap();
        let url = t.get_url();
        assert!(url.starts_with("otpauth://totp/"));
        assert!(url.contains(TOTP_ISSUER));
        assert!(!t.get_secret_base32().is_empty());
        let qr = t.get_qr_base64().unwrap();
        assert!(!qr.is_empty());
        // Verify empty / colon-only username falls back cleanly.
        let t_fallback = build_totp(&secret, ":::").unwrap();
        assert!(t_fallback.get_url().contains("admin"));
    }

    #[test]
    fn test_file_device_key_persists() {
        let dir = std::env::temp_dir().join(format!("totp_key_{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let (k1, s1) = file_device_key(&dir).unwrap();
        let (k2, _) = file_device_key(&dir).unwrap();
        assert_eq!(s1, KeyStorage::File);
        assert_eq!(k1, k2);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_lockout_backoff() {
        assert_eq!(lockout_seconds(0), 0);
        assert_eq!(lockout_seconds(4), 0);
        assert_eq!(lockout_seconds(5), 60);
        assert_eq!(lockout_seconds(6), 120);
        assert_eq!(lockout_seconds(7), 240);
        assert_eq!(lockout_seconds(20), THROTTLE_MAX_SECS);
    }

    #[test]
    fn test_throttle_persisted_and_reset() {
        let dir = std::env::temp_dir().join(format!("totp_db_{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let db_path = dir.join("ledger.db");
        {
            let conn = init_db(&db_path).unwrap();
            for _ in 0..4 {
                throttle_fail(&conn, "错误");
            }
            assert!(throttle_check(&conn).is_ok());
            let msg = throttle_fail(&conn, "错误");
            assert!(msg.contains("连续失败 5 次"));
            assert!(throttle_check(&conn).is_err());
        }
        // Survives reopen (app restart).
        let conn = init_db(&db_path).unwrap();
        assert!(throttle_check(&conn).is_err());
        throttle_reset(&conn);
        assert!(throttle_check(&conn).is_ok());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_mandatory_totp_fresh_and_overwrite_and_one_time_unlock() {
        let dir = std::env::temp_dir().join(format!("mandatory_totp_{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let db_path = dir.join("ledger.db");
        let conn = init_db(&db_path).unwrap();

        let mandatory_secret = b"MANDATORY_SECRET_20B";
        let old_user_secret = b"OLD_USER_SECRET_20BY";

        // 1. Simulate existing user who ALREADY bound their own personal TOTP & recovery codes.
        let (dev_key, storage) = device_key(&dir).unwrap();
        let old_sealed = seal_secret(&dev_key, old_user_secret).unwrap();
        let (_old_codes, old_hashes) = generate_recovery_codes().unwrap();
        set_setting(&conn, "totp_enabled", "1").unwrap();
        set_setting(&conn, "totp_secret_enc", &old_sealed).unwrap();
        set_setting(&conn, "totp_key_storage", storage.as_str()).unwrap();
        save_recovery_hashes(&conn, &old_hashes).unwrap();

        // 2. Startup enforcement MUST lock and forcibly overwrite the old user's TOTP & recovery codes.
        assert!(enforce_mandatory_totp_for(&conn, &dir, mandatory_secret).unwrap());
        assert!(is_totp_enabled(&conn).unwrap());
        assert!(load_recovery_hashes(&conn).unwrap().is_empty());
        let current_sealed = get_setting(&conn, "totp_secret_enc").unwrap().unwrap();
        let opened = open_secret(&dev_key, &current_sealed).unwrap();
        assert_eq!(opened, mandatory_secret);

        // 3. Tampering directly with SQLite receipt value must NOT bypass the lock.
        set_setting(&conn, MANDATORY_UNLOCK_RECEIPT_KEY, "1").unwrap();
        assert!(!is_mandatory_totp_unlocked_for(&conn, &dir, mandatory_secret).unwrap());
        assert!(enforce_mandatory_totp_for(&conn, &dir, mandatory_secret).unwrap());

        // 4. Verify with a valid code from mandatory_secret and complete one-time unlock.
        let now = Utc::now().timestamp().max(0) as u64;
        let totp = TOTP::new_unchecked(
            Algorithm::SHA1,
            6,
            1,
            30,
            mandatory_secret.to_vec(),
            None,
            String::new(),
        );
        let good_code = totp.generate(now);
        assert!(verify_code_at(mandatory_secret, &good_code, now, None).is_some());

        complete_mandatory_totp_unlock_for(&conn, &dir, mandatory_secret).unwrap();

        // 5. After single unlock: mandatory gate is permanently inactive AND TOTP is completely clean (unset).
        assert!(is_mandatory_totp_unlocked_for(&conn, &dir, mandatory_secret).unwrap());
        assert!(!enforce_mandatory_totp_for(&conn, &dir, mandatory_secret).unwrap());
        assert!(!is_totp_enabled(&conn).unwrap());
        assert!(load_recovery_hashes(&conn).unwrap().is_empty());

        // 6. User can now bind their own fresh TOTP and subsequent restarts preserve it untouched.
        let new_user_secret = b"NEW_USER_SECRET_20BY";
        let new_sealed = seal_secret(&dev_key, new_user_secret).unwrap();
        set_setting(&conn, "totp_enabled", "1").unwrap();
        set_setting(&conn, "totp_secret_enc", &new_sealed).unwrap();
        assert!(!enforce_mandatory_totp_for(&conn, &dir, mandatory_secret).unwrap());
        let still_sealed = get_setting(&conn, "totp_secret_enc").unwrap().unwrap();
        assert_eq!(open_secret(&dev_key, &still_sealed).unwrap(), new_user_secret);

        // 7. Rotating to a new mandatory secret automatically re-locks and takes over again.
        let rotated_secret = b"ROTATED_SECRET_20BYT";
        assert!(!is_mandatory_totp_unlocked_for(&conn, &dir, rotated_secret).unwrap());
        assert!(enforce_mandatory_totp_for(&conn, &dir, rotated_secret).unwrap());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_compile_time_mandatory_secret_unmask_if_configured() {
        if let Some(secret) = mandatory_totp_secret() {
            assert!(secret.len() >= 10);
            let t = build_totp(&secret, "access").unwrap();
            let now = Utc::now().timestamp().max(0) as u64;
            let code = t.generate(now);
            assert_eq!(code.len(), 6);
            assert!(verify_code_at(&secret, &code, now, None).is_some());
        }
    }
}
