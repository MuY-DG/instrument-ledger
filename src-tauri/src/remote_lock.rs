//! Zero-server Remote Lock & Signed Offline Lease client engine
//! (backed by Cloudflare Workers + D1 and Ed25519 signature verification).
//!
//! Security & privacy model:
//! - Hardware-derived Device ID is a one-way SHA-256 digest of the OS machine UUID
//!   (macOS `IOPlatformUUID` / Windows `MachineGuid` / Linux `/etc/machine-id`) salted
//!   with an application-specific domain string, formatted as `IL-XXXX-XXXX-XXXX-XXXX`.
//!   It stays identical across app updates and reinstalls without leaking raw hardware IDs.
//! - Every remote policy response is Ed25519-verified using `ring` against the public key
//!   embedded at build time (`REMOTE_LOCK_PUBLIC_KEY`), with domain separation, device ID
//!   binding, per-request random nonce anti-replay, and monotonic `policy_epoch` checking.
//! - Local lease & clock-watermark state is AES-256-GCM sealed with `<data_dir>/.device.key`
//!   and excluded from both Cloud Sync and Local Backup restores.

use std::cmp::Ordering;
use std::fs;
use std::path::Path;
use std::process::Command;
use std::sync::OnceLock;
use std::time::Duration;

use chrono::{DateTime, Utc};
use rand_core::{OsRng, RngCore};
use ring::digest;
use ring::signature::{UnparsedPublicKey, ED25519};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use url::Url;

use crate::db::{get_setting, set_setting};
use crate::sync_crypto::{decode_b64, decrypt_bytes, encode_b64, encrypt_bytes};
use crate::totp;
use crate::updater::{apply_proxy, BUILTIN_PROXY_POOL};

mod built_in_config {
    include!(concat!(env!("OUT_DIR"), "/remote_lock_config.rs"));
}

pub const SIGNING_DOMAIN: &str = "instrument-ledger-remote-lock-v1\n";
pub const BOOTSTRAP_SIGNING_DOMAIN: &str = "instrument-ledger-remote-lock-bootstrap-v1\n";
const STATE_AAD: &[u8] = b"remote-lock-state-v1";
const STATE_SETTING_KEY: &str = "remote_lock_state_enc";
const TOTP_LAST_STEP_KEY: &str = "remote_lock_totp_last_step";
const FALLBACK_DEVICE_ID_FILE: &str = ".device.id";

/// Allowed local wall-clock drift / rollback tolerance (5 minutes).
pub const CLOCK_ROLLBACK_TOLERANCE_SECS: i64 = 300;
const DEFAULT_POLL_INTERVAL_SECS: u64 = 60;
const MIN_POLL_INTERVAL_SECS: u64 = 15;
const MAX_POLL_INTERVAL_SECS: u64 = 3600;
const CHECKIN_CONNECT_TIMEOUT: Duration = Duration::from_secs(8);
const CHECKIN_REQUEST_TIMEOUT: Duration = Duration::from_secs(12);
const BOOTSTRAP_CONNECT_TIMEOUT: Duration = Duration::from_secs(6);
const BOOTSTRAP_REQUEST_TIMEOUT: Duration = Duration::from_secs(8);
const MAX_BOOTSTRAP_ENDPOINTS: usize = 6;

/// Device-local setting keys owned by this module (excluded from cloud sync & backup restores).
pub const REMOTE_LOCK_SETTING_KEYS: &[&str] = &[STATE_SETTING_KEY, TOTP_LAST_STEP_KEY];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LockLevel {
    Normal,
    Readonly,
    SoftTotp,
    HardRemote,
    HardDual,
}

impl Default for LockLevel {
    fn default() -> Self {
        Self::Normal
    }
}

impl LockLevel {
    pub fn as_str(&self) -> &'static str {
        match self {
            LockLevel::Normal => "normal",
            LockLevel::Readonly => "readonly",
            LockLevel::SoftTotp => "soft_totp",
            LockLevel::HardRemote => "hard_remote",
            LockLevel::HardDual => "hard_dual",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum OfflineExpireAction {
    RequireOnline,
    AllowTotpGrace,
}

impl Default for OfflineExpireAction {
    fn default() -> Self {
        Self::AllowTotpGrace
    }
}

impl OfflineExpireAction {
    pub fn as_str(&self) -> &'static str {
        match self {
            OfflineExpireAction::RequireOnline => "require_online",
            OfflineExpireAction::AllowTotpGrace => "allow_totp_grace",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SignedPolicyEnvelope {
    pub payload: String,
    pub signature: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct RemoteLockPolicyPayload {
    pub schema: u32,
    pub device_id: String,
    pub nonce: String,
    pub server_time: i64,
    pub policy_epoch: u64,
    pub lock_level: LockLevel,
    pub source: String,
    pub reason: String,
    pub lease_ttl_hours: u64,
    pub lease_expires_at: i64,
    pub offline_expire_action: OfflineExpireAction,
    pub offline_totp_grace_hours: u64,
    pub poll_interval_seconds: u64,
    pub min_app_version: String,
}

impl Default for RemoteLockPolicyPayload {
    fn default() -> Self {
        Self {
            schema: 1,
            device_id: String::new(),
            nonce: String::new(),
            server_time: 0,
            policy_epoch: 0,
            lock_level: LockLevel::Normal,
            source: "global".to_string(),
            reason: String::new(),
            lease_ttl_hours: 168,
            lease_expires_at: 0,
            offline_expire_action: OfflineExpireAction::AllowTotpGrace,
            offline_totp_grace_hours: 24,
            poll_interval_seconds: DEFAULT_POLL_INTERVAL_SECS,
            min_app_version: String::new(),
        }
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct BootstrapPayload {
    pub schema: u32,
    pub revision: u64,
    pub endpoints: Vec<String>,
    pub updated_at: i64,
    pub note: String,
}

#[derive(Debug, Clone)]
pub struct CheckinOutcome {
    pub payload: RemoteLockPolicyPayload,
    pub winning_endpoint: String,
    pub updated_bootstrap: Option<BootstrapPayload>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct LocalRemoteLockRecord {
    pub bound_device_id: String,
    pub last_signed_policy: Option<RemoteLockPolicyPayload>,
    pub highest_policy_epoch: u64,
    pub last_server_time: i64,
    pub last_seen_utc: i64,
    pub totp_unlocked_epoch: u64,
    pub dual_lock_armed_epoch: u64,
    pub offline_grace_until: Option<i64>,
    pub last_checked_at: Option<i64>,
    pub last_sync_error: Option<String>,
    pub active_endpoints: Vec<String>,
    pub last_working_endpoint: Option<String>,
    pub highest_bootstrap_revision: u64,
    pub last_bootstrap_fetched_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteLockStatus {
    pub configured: bool,
    pub device_id: String,
    pub app_version: String,
    /// One of: "unconfigured" | "normal" | "readonly" | "soft_totp" | "hard_remote"
    /// | "hard_dual" | "dual_totp_pending" | "lease_expired" | "unactivated"
    /// | "clock_tampered" | "version_too_old"
    pub effective_state: String,
    pub lock_level: String,
    pub is_blocking: bool,
    pub is_readonly: bool,
    pub can_unlock_with_totp: bool,
    pub totp_secret_available: bool,
    pub policy_source: String,
    pub policy_epoch: u64,
    pub reason: String,
    pub lease_expires_at: Option<String>,
    pub lease_remaining_seconds: Option<i64>,
    pub offline_expire_action: String,
    pub offline_totp_grace_hours: u64,
    pub in_offline_grace: bool,
    pub poll_interval_seconds: u64,
    pub min_app_version: String,
    pub last_checked_at: Option<String>,
    pub last_sync_error: Option<String>,
    #[serde(default)]
    pub active_endpoint: String,
    #[serde(default)]
    pub bootstrap_revision: u64,
    #[serde(default)]
    pub totp_unlocked_epoch: u64,
    #[serde(default)]
    pub realtime_connected: bool,
}

impl RemoteLockStatus {
    pub fn unconfigured(device_id: String, app_version: String) -> Self {
        Self {
            configured: false,
            device_id,
            app_version,
            effective_state: "unconfigured".to_string(),
            lock_level: "normal".to_string(),
            is_blocking: false,
            is_readonly: false,
            can_unlock_with_totp: false,
            totp_secret_available: remote_lock_totp_secret().is_some(),
            policy_source: "local".to_string(),
            policy_epoch: 0,
            reason: String::new(),
            lease_expires_at: None,
            lease_remaining_seconds: None,
            offline_expire_action: OfflineExpireAction::AllowTotpGrace.as_str().to_string(),
            offline_totp_grace_hours: default_grace_hours(),
            in_offline_grace: false,
            poll_interval_seconds: DEFAULT_POLL_INTERVAL_SECS,
            min_app_version: String::new(),
            last_checked_at: None,
            last_sync_error: None,
            active_endpoint: String::new(),
            bootstrap_revision: 0,
            totp_unlocked_epoch: 0,
            realtime_connected: false,
        }
    }

    pub fn allow_updater_only(&self) -> bool {
        self.effective_state == "version_too_old"
    }

    pub fn blocking_error_message(&self) -> String {
        if !self.reason.trim().is_empty() {
            return self.reason.clone();
        }
        match self.effective_state.as_str() {
            "unactivated" => "首次使用需要联网完成授权激活，或输入管理员动态口令应急激活".to_string(),
            "clock_tampered" => "检测到本机系统时间异常回拨，请校准系统时间后联网验证".to_string(),
            "lease_expired" => "离线授权租约已到期，请联网续租或完成动态口令验证".to_string(),
            "soft_totp" => "管理员已要求重新验证动态口令后方可继续访问".to_string(),
            "hard_remote" => "本设备已被管理员远程锁定，请联系管理员解除锁定".to_string(),
            "hard_dual" => "本设备处于双重硬锁保护状态，需管理员远端放行后再输入动态口令解锁".to_string(),
            "dual_totp_pending" => "管理员已远端放行，请输入管理员动态口令完成最终解锁".to_string(),
            "version_too_old" => format!(
                "当前软件版本过低，请升级至 {} 及以上版本后继续使用",
                self.min_app_version
            ),
            _ => "当前设备处于远程锁定状态，暂无法访问".to_string(),
        }
    }

    pub fn readonly_error_message(&self) -> String {
        if !self.reason.trim().is_empty() {
            format!("当前处于远程只读冻结状态，禁止修改数据（{}）", self.reason)
        } else {
            "当前处于远程只读冻结状态，仅允许查看与导出，禁止修改数据".to_string()
        }
    }
}

// ---------------- Build-time config helpers ----------------

pub fn is_configured() -> bool {
    built_in_config::REMOTE_LOCK_CONFIGURED
        && !built_in_config::REMOTE_LOCK_ENDPOINT.is_empty()
        && built_in_config::REMOTE_LOCK_PUBLIC_KEY.len() == 32
}

pub fn configured_endpoint() -> Option<&'static str> {
    if is_configured() {
        Some(built_in_config::REMOTE_LOCK_ENDPOINT)
    } else {
        None
    }
}

pub fn configured_endpoints() -> Vec<String> {
    if !is_configured() {
        return Vec::new();
    }
    let mut out = Vec::new();
    for ep in built_in_config::REMOTE_LOCK_ENDPOINTS {
        let cleaned = ep.trim().trim_end_matches('/').to_string();
        if !cleaned.is_empty() && !out.contains(&cleaned) {
            out.push(cleaned);
        }
    }
    if out.is_empty() && !built_in_config::REMOTE_LOCK_ENDPOINT.is_empty() {
        out.push(
            built_in_config::REMOTE_LOCK_ENDPOINT
                .trim()
                .trim_end_matches('/')
                .to_string(),
        );
    }
    out
}

pub fn configured_bootstrap_url() -> Option<&'static str> {
    if is_configured() && !built_in_config::REMOTE_LOCK_BOOTSTRAP_URL.is_empty() {
        Some(built_in_config::REMOTE_LOCK_BOOTSTRAP_URL)
    } else {
        None
    }
}

pub fn configured_public_key() -> Option<&'static [u8]> {
    if is_configured() {
        Some(built_in_config::REMOTE_LOCK_PUBLIC_KEY)
    } else {
        None
    }
}

pub fn default_grace_hours() -> u64 {
    built_in_config::REMOTE_LOCK_DEFAULT_GRACE_HOURS.clamp(1, 720)
}

/// Returns `(secret_bytes, shared_with_mandatory_totp)`.
/// Uses `REMOTE_LOCK_TOTP_SECRET` if configured, otherwise falls back to `MANDATORY_TOTP_SECRET`.
pub fn remote_lock_totp_secret() -> Option<(Vec<u8>, bool)> {
    if built_in_config::REMOTE_LOCK_TOTP_CONFIGURED
        && !built_in_config::REMOTE_LOCK_TOTP_MASKED.is_empty()
        && built_in_config::REMOTE_LOCK_TOTP_MASKED.len()
            == built_in_config::REMOTE_LOCK_TOTP_MASK.len()
    {
        let secret = built_in_config::REMOTE_LOCK_TOTP_MASKED
            .iter()
            .zip(built_in_config::REMOTE_LOCK_TOTP_MASK.iter())
            .map(|(m, k)| m ^ k)
            .collect();
        return Some((secret, false));
    }
    totp::mandatory_totp_secret().map(|s| (s, true))
}

// ---------------- Hardware-derived cross-version Device ID ----------------

fn format_hashed_device_id(raw_machine_id: &str) -> String {
    let mut ctx = digest::Context::new(&digest::SHA256);
    ctx.update(b"instrument-ledger-device-id-v1:");
    ctx.update(raw_machine_id.trim().as_bytes());
    let hash = ctx.finish();
    let hex_str = hex::encode_upper(&hash.as_ref()[..8]);
    format!(
        "IL-{}-{}-{}-{}",
        &hex_str[0..4],
        &hex_str[4..8],
        &hex_str[8..12],
        &hex_str[12..16]
    )
}

#[cfg(target_os = "macos")]
fn read_os_machine_id() -> Option<String> {
    let out = Command::new("ioreg")
        .args(["-rd1", "-c", "IOPlatformExpertDevice"])
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&out.stdout);
    for line in text.lines() {
        if line.contains("IOPlatformUUID") {
            if let Some((_, rhs)) = line.split_once('=') {
                let uuid = rhs.trim().trim_matches('"').trim();
                if uuid.len() >= 8 {
                    return Some(uuid.to_string());
                }
            }
        }
    }
    None
}

#[cfg(target_os = "windows")]
fn read_os_machine_id() -> Option<String> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    let out = Command::new("reg")
        .args([
            "query",
            r"HKLM\SOFTWARE\Microsoft\Cryptography",
            "/v",
            "MachineGuid",
        ])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&out.stdout);
    for line in text.lines() {
        let trimmed = line.trim();
        if trimmed.contains("MachineGuid") {
            let parts: Vec<&str> = trimmed.split_whitespace().collect();
            if let Some(last) = parts.last() {
                if last.len() >= 8 {
                    return Some((*last).to_string());
                }
            }
        }
    }
    None
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
fn read_os_machine_id() -> Option<String> {
    for path in ["/etc/machine-id", "/var/lib/dbus/machine-id"] {
        if let Ok(content) = fs::read_to_string(path) {
            let trimmed = content.trim();
            if trimmed.len() >= 8 {
                return Some(trimmed.to_string());
            }
        }
    }
    None
}

/// Resolves a stable, cross-version Device ID (`IL-XXXX-XXXX-XXXX-XXXX`).
/// Prefers hardware-bound OS machine UUID (survives updates & reinstalls),
/// falling back to `<data_dir>/.device.id` only if the OS ID cannot be read.
pub fn resolve_hardware_device_id(data_dir: &Path) -> String {
    if let Some(os_id) = read_os_machine_id() {
        return format_hashed_device_id(&os_id);
    }
    let fallback_path = data_dir.join(FALLBACK_DEVICE_ID_FILE);
    if let Ok(existing) = fs::read_to_string(&fallback_path) {
        let cleaned = existing.trim().to_uppercase();
        if cleaned.starts_with("IL-") && cleaned.len() >= 12 {
            return cleaned;
        }
    }
    let id = format_hashed_device_id(&uuid::Uuid::new_v4().to_string());
    let _ = fs::write(&fallback_path, &id);
    id
}

pub fn detect_device_name() -> String {
    for var in ["COMPUTERNAME", "HOSTNAME"] {
        if let Ok(val) = std::env::var(var) {
            let trimmed = val.trim();
            if !trimmed.is_empty() {
                return trimmed.chars().take(48).collect();
            }
        }
    }
    #[cfg(target_os = "macos")]
    {
        if let Ok(out) = Command::new("scutil").args(["--get", "ComputerName"]).output() {
            if out.status.success() {
                let s = String::from_utf8_lossy(&out.stdout).trim().to_string();
                if !s.is_empty() {
                    return s.chars().take(48).collect();
                }
            }
        }
        "macOS 电脑".to_string()
    }
    #[cfg(target_os = "windows")]
    {
        "Windows 电脑".to_string()
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        "桌面设备".to_string()
    }
}

// ---------------- Sealed local persistence ----------------

pub fn load_local_record(
    conn: &Connection,
    data_dir: &Path,
    device_id: &str,
) -> Result<LocalRemoteLockRecord, String> {
    let raw = get_setting(conn, STATE_SETTING_KEY)?.unwrap_or_default();
    if raw.trim().is_empty() {
        return Ok(LocalRemoteLockRecord {
            bound_device_id: device_id.to_string(),
            ..Default::default()
        });
    }
    let (key, _) = totp::device_key(data_dir)?;
    let Ok(cipher) = decode_b64(raw.trim()) else {
        return Ok(LocalRemoteLockRecord {
            bound_device_id: device_id.to_string(),
            ..Default::default()
        });
    };
    let Ok(plain) = decrypt_bytes(&key, STATE_AAD, &cipher) else {
        return Ok(LocalRemoteLockRecord {
            bound_device_id: device_id.to_string(),
            ..Default::default()
        });
    };
    let Ok(rec) = serde_json::from_slice::<LocalRemoteLockRecord>(&plain) else {
        return Ok(LocalRemoteLockRecord {
            bound_device_id: device_id.to_string(),
            ..Default::default()
        });
    };
    if rec.bound_device_id != device_id {
        return Ok(LocalRemoteLockRecord {
            bound_device_id: device_id.to_string(),
            ..Default::default()
        });
    }
    Ok(rec)
}

pub fn save_local_record(
    conn: &Connection,
    data_dir: &Path,
    device_id: &str,
    record: &LocalRemoteLockRecord,
) -> Result<(), String> {
    let mut to_save = record.clone();
    to_save.bound_device_id = device_id.to_string();
    let (key, _) = totp::device_key(data_dir)?;
    let json = serde_json::to_vec(&to_save)
        .map_err(|e| format!("序列化远程锁状态失败: {}", e))?;
    let sealed = encode_b64(&encrypt_bytes(&key, STATE_AAD, &json)?);
    set_setting(conn, STATE_SETTING_KEY, &sealed)
}

pub fn load_remote_totp_last_step(conn: &Connection) -> Result<Option<u64>, String> {
    Ok(get_setting(conn, TOTP_LAST_STEP_KEY)?.and_then(|s| s.parse::<u64>().ok()))
}

pub fn save_remote_totp_last_step(conn: &Connection, step: u64) -> Result<(), String> {
    set_setting(conn, TOTP_LAST_STEP_KEY, &step.to_string())
}

// ---------------- Signature verification & semver ----------------

pub fn verify_signed_envelope(
    envelope: &SignedPolicyEnvelope,
    public_key_bytes: &[u8],
    expected_device_id: &str,
    expected_nonce: &str,
) -> Result<RemoteLockPolicyPayload, String> {
    if public_key_bytes.len() != 32 {
        return Err("内置远程锁公钥无效".to_string());
    }
    let sig_bytes = decode_b64(envelope.signature.trim())
        .map_err(|_| "远程策略签名解码失败".to_string())?;
    let mut signing_input = Vec::with_capacity(SIGNING_DOMAIN.len() + envelope.payload.len());
    signing_input.extend_from_slice(SIGNING_DOMAIN.as_bytes());
    signing_input.extend_from_slice(envelope.payload.as_bytes());

    let verifier = UnparsedPublicKey::new(&ED25519, public_key_bytes);
    verifier
        .verify(&signing_input, &sig_bytes)
        .map_err(|_| "远程策略数字签名校验失败（响应可能被篡改）".to_string())?;

    let payload: RemoteLockPolicyPayload = serde_json::from_str(&envelope.payload)
        .map_err(|e| format!("远程策略 JSON 解析失败: {}", e))?;

    if payload.schema == 0 {
        return Err("远程策略协议版本无效".to_string());
    }
    if payload.device_id != expected_device_id {
        return Err("远程策略设备 ID 不匹配".to_string());
    }
    if payload.nonce != expected_nonce {
        return Err("远程策略随机挑战码不匹配（防重放校验失败）".to_string());
    }
    if payload.server_time <= 0 || payload.lease_expires_at <= 0 {
        return Err("远程策略时间戳无效".to_string());
    }
    Ok(payload)
}

pub fn compare_semver(current: &str, required: &str) -> Ordering {
    let parse = |s: &str| -> Vec<u64> {
        s.trim()
            .trim_start_matches('v')
            .split(|c: char| !c.is_ascii_digit())
            .filter(|p| !p.is_empty())
            .take(4)
            .filter_map(|p| p.parse::<u64>().ok())
            .collect()
    };
    let a = parse(current);
    let b = parse(required);
    let len = a.len().max(b.len());
    for i in 0..len {
        let av = *a.get(i).unwrap_or(&0);
        let bv = *b.get(i).unwrap_or(&0);
        match av.cmp(&bv) {
            Ordering::Equal => continue,
            ord => return ord,
        }
    }
    Ordering::Equal
}

fn format_unix_rfc3339(ts: i64) -> Option<String> {
    DateTime::<Utc>::from_timestamp(ts, 0).map(|dt| dt.to_rfc3339())
}

// ---------------- State machine evaluation & transitions ----------------

/// Advances monotonic local clock watermark when wall-clock moved forward normally.
/// Returns `true` if `record.last_seen_utc` changed and should be persisted.
pub fn advance_clock_watermark(record: &mut LocalRemoteLockRecord, now_utc: i64) -> bool {
    if now_utc > record.last_seen_utc {
        record.last_seen_utc = now_utc;
        true
    } else {
        false
    }
}

/// Applies a verified server policy payload into `record` with monotonic anti-rollback checks.
pub fn apply_verified_policy(
    record: &mut LocalRemoteLockRecord,
    payload: RemoteLockPolicyPayload,
    local_now_utc: i64,
) -> Result<(), String> {
    if payload.policy_epoch < record.highest_policy_epoch {
        return Err(format!(
            "拒绝回滚的策略版本（收到 epoch {} < 本地已知 {}）",
            payload.policy_epoch, record.highest_policy_epoch
        ));
    }
    if record.last_server_time > 0
        && payload.server_time + CLOCK_ROLLBACK_TOLERANCE_SECS < record.last_server_time
    {
        return Err("拒绝过期的服务端时间戳响应".to_string());
    }

    if payload.lock_level == LockLevel::HardDual {
        record.dual_lock_armed_epoch = record.dual_lock_armed_epoch.max(payload.policy_epoch);
    }

    record.highest_policy_epoch = record.highest_policy_epoch.max(payload.policy_epoch);
    record.last_server_time = payload.server_time;
    record.last_checked_at = Some(payload.server_time);
    record.last_sync_error = None;
    record.offline_grace_until = None;

    // If local OS wall-clock matches authoritative server time within tolerance, resync
    // watermark cleanly (recovers from prior clock-rollback lock once OS clock is fixed).
    // Otherwise advance watermark to authoritative server_time so a backward OS clock stays caught.
    if (local_now_utc - payload.server_time).abs() <= CLOCK_ROLLBACK_TOLERANCE_SECS {
        record.last_seen_utc = payload.server_time.max(local_now_utc);
    } else {
        record.last_seen_utc = record.last_seen_utc.max(payload.server_time);
    }

    record.last_signed_policy = Some(payload);
    Ok(())
}

/// Pure, deterministic state evaluation used at startup, periodic ticks, and tests.
pub fn evaluate_status(
    configured: bool,
    device_id: &str,
    app_version: &str,
    record: &LocalRemoteLockRecord,
    now_utc: i64,
    totp_secret_available: bool,
    default_grace_hrs: u64,
) -> RemoteLockStatus {
    if !configured {
        return RemoteLockStatus::unconfigured(device_id.to_string(), app_version.to_string());
    }

    let policy = record.last_signed_policy.as_ref();
    let poll_interval = policy
        .map(|p| p.poll_interval_seconds.clamp(MIN_POLL_INTERVAL_SECS, MAX_POLL_INTERVAL_SECS))
        .unwrap_or(DEFAULT_POLL_INTERVAL_SECS);
    let offline_action = policy
        .map(|p| p.offline_expire_action)
        .unwrap_or(OfflineExpireAction::AllowTotpGrace);
    let grace_hours = policy
        .map(|p| p.offline_totp_grace_hours.clamp(1, 720))
        .unwrap_or_else(|| default_grace_hrs.clamp(1, 720));
    let policy_epoch = policy.map(|p| p.policy_epoch).unwrap_or(record.highest_policy_epoch);
    let policy_source = policy
        .map(|p| p.source.clone())
        .unwrap_or_else(|| "local".to_string());
    let lock_level = policy.map(|p| p.lock_level).unwrap_or(LockLevel::Normal);
    let reason = policy.map(|p| p.reason.clone()).unwrap_or_default();
    let min_app_version = policy.map(|p| p.min_app_version.clone()).unwrap_or_default();

    let policy_lease_exp = policy.map(|p| p.lease_expires_at).unwrap_or(0);
    let grace_exp = record.offline_grace_until.unwrap_or(0);
    let effective_lease_exp = policy_lease_exp.max(grace_exp);
    let in_offline_grace = grace_exp > policy_lease_exp && grace_exp > now_utc;
    let lease_expires_at = if effective_lease_exp > 0 {
        format_unix_rfc3339(effective_lease_exp)
    } else {
        None
    };
    let lease_remaining_seconds = if effective_lease_exp > 0 {
        Some((effective_lease_exp - now_utc).max(0))
    } else {
        None
    };

    let active_endpoint = record
        .last_working_endpoint
        .clone()
        .or_else(|| record.active_endpoints.first().cloned())
        .or_else(|| configured_endpoint().map(|s| s.to_string()))
        .unwrap_or_default();

    let build = |effective_state: &str,
                 is_blocking: bool,
                 is_readonly: bool,
                 can_totp: bool,
                 override_reason: Option<String>| RemoteLockStatus {
        configured: true,
        device_id: device_id.to_string(),
        app_version: app_version.to_string(),
        effective_state: effective_state.to_string(),
        lock_level: lock_level.as_str().to_string(),
        is_blocking,
        is_readonly,
        can_unlock_with_totp: can_totp && totp_secret_available,
        totp_secret_available,
        policy_source: policy_source.clone(),
        policy_epoch,
        reason: override_reason.unwrap_or_else(|| reason.clone()),
        lease_expires_at: lease_expires_at.clone(),
        lease_remaining_seconds,
        offline_expire_action: offline_action.as_str().to_string(),
        offline_totp_grace_hours: grace_hours,
        in_offline_grace,
        poll_interval_seconds: poll_interval,
        min_app_version: min_app_version.clone(),
        last_checked_at: record.last_checked_at.and_then(format_unix_rfc3339),
        last_sync_error: record.last_sync_error.clone(),
        active_endpoint: active_endpoint.clone(),
        bootstrap_revision: record.highest_bootstrap_revision,
        totp_unlocked_epoch: record.totp_unlocked_epoch,
        realtime_connected: false,
    };

    // 1. Detect backward clock rollback against monotonic watermark.
    if record.last_seen_utc > 0 && now_utc + CLOCK_ROLLBACK_TOLERANCE_SECS < record.last_seen_utc {
        return build(
            "clock_tampered",
            true,
            false,
            false,
            Some("检测到本机系统时间异常回拨，请先校准电脑系统时间后再点击“联网校准”".to_string()),
        );
    }

    // 2. First install / never received a signed policy from Worker yet.
    let Some(pol) = policy else {
        if grace_exp > now_utc {
            return build("normal", false, false, false, None);
        }
        return build(
            "unactivated",
            true,
            false,
            true,
            Some("首次使用需要联网完成授权激活；如处于无网环境，可输入管理员动态口令应急激活".to_string()),
        );
    };

    // 3. Explicit remote blocking lock levels take precedence over lease status.
    match pol.lock_level {
        LockLevel::HardDual => {
            return build("hard_dual", true, false, false, None);
        }
        LockLevel::HardRemote => {
            return build("hard_remote", true, false, false, None);
        }
        LockLevel::SoftTotp => {
            if record.totp_unlocked_epoch < pol.policy_epoch {
                return build("soft_totp", true, false, true, None);
            }
        }
        LockLevel::Normal | LockLevel::Readonly => {}
    }

    // 4. Dual-lock Stage 2: device was previously in `hard_dual` and admin lifted it
    //    to normal/readonly without passing through `soft_totp` — still require 1-time TOTP confirm.
    if record.dual_lock_armed_epoch > 0 {
        return build(
            "dual_totp_pending",
            true,
            false,
            true,
            Some("管理员已解除远端双重硬锁，请输入管理员动态口令完成最终解锁".to_string()),
        );
    }

    // 5. Optional minimum app version enforcement.
    if !pol.min_app_version.trim().is_empty()
        && compare_semver(app_version, &pol.min_app_version) == Ordering::Less
    {
        return build(
            "version_too_old",
            true,
            false,
            false,
            Some(format!(
                "管理员要求使用 v{} 及以上版本（当前版本 v{}），请先更新软件",
                pol.min_app_version.trim().trim_start_matches('v'),
                app_version
            )),
        );
    }

    // 6. Offline lease expiry check.
    if effective_lease_exp <= now_utc {
        let can_totp = pol.offline_expire_action == OfflineExpireAction::AllowTotpGrace;
        let msg = if can_totp {
            format!(
                "离线授权租约已到期，请联网续租；若暂时无法联网，可输入管理员动态口令获取 {} 小时应急宽限期",
                grace_hours
            )
        } else {
            "离线授权租约已到期（后台已设为严格模式），请连接网络后点击刷新续租".to_string()
        };
        return build("lease_expired", true, false, can_totp, Some(msg));
    }

    // 7. Level 1: Read-only freeze.
    if pol.lock_level == LockLevel::Readonly {
        return build("readonly", false, true, false, None);
    }

    // 8. Normal active state.
    build("normal", false, false, false, None)
}

/// Applies a verified owner TOTP code to unlock eligible states (`soft_totp`,
/// `dual_totp_pending`, `unactivated`, or `lease_expired` when `allow_totp_grace`).
pub fn apply_totp_unlock(
    record: &mut LocalRemoteLockRecord,
    status: &RemoteLockStatus,
    now_utc: i64,
    default_grace_hrs: u64,
) -> Result<(), String> {
    if !status.can_unlock_with_totp {
        return Err(match status.effective_state.as_str() {
            "hard_remote" | "hard_dual" => "当前为远端硬锁状态，无法通过动态口令绕过，请联系管理员后台解封".to_string(),
            "clock_tampered" => "系统时间异常，请先校准时间并联网校验".to_string(),
            "lease_expired" => "当前策略禁止离线动态口令续租，请连接网络续租".to_string(),
            _ => "当前状态不需要或不支持动态口令解锁".to_string(),
        });
    }

    let grace_hours = record
        .last_signed_policy
        .as_ref()
        .map(|p| p.offline_totp_grace_hours.clamp(1, 720))
        .unwrap_or_else(|| default_grace_hrs.clamp(1, 720));

    match status.effective_state.as_str() {
        "soft_totp" => {
            if let Some(pol) = &record.last_signed_policy {
                record.totp_unlocked_epoch = record.totp_unlocked_epoch.max(pol.policy_epoch);
            }
            record.dual_lock_armed_epoch = 0;
        }
        "dual_totp_pending" => {
            record.dual_lock_armed_epoch = 0;
            if let Some(pol) = &record.last_signed_policy {
                record.totp_unlocked_epoch = record.totp_unlocked_epoch.max(pol.policy_epoch);
            }
        }
        "unactivated" | "lease_expired" => {
            let grace_until = now_utc + (grace_hours as i64) * 3600;
            record.offline_grace_until = Some(grace_until);
            record.last_seen_utc = record.last_seen_utc.max(now_utc);
        }
        _ => return Err("当前状态不支持动态口令解锁".to_string()),
    }

    Ok(())
}

// ---------------- Signed endpoint failover (bootstrap) ----------------

pub fn sanitize_bootstrap_endpoints(raw: &[String]) -> Vec<String> {
    let mut out = Vec::new();
    for item in raw {
        let trimmed = item.trim().trim_end_matches('/');
        if trimmed.is_empty() {
            continue;
        }
        let Ok(parsed) = Url::parse(trimmed) else {
            continue;
        };
        let host = parsed.host_str().unwrap_or("");
        if host.is_empty() {
            continue;
        }
        let scheme_ok = match parsed.scheme() {
            "https" => true,
            "http" => host.eq_ignore_ascii_case("localhost") || host == "127.0.0.1",
            _ => false,
        };
        if !scheme_ok {
            continue;
        }
        let normalized = trimmed.to_string();
        if !out.contains(&normalized) {
            out.push(normalized);
        }
        if out.len() >= MAX_BOOTSTRAP_ENDPOINTS {
            break;
        }
    }
    out
}

pub fn verify_signed_bootstrap(
    envelope: &SignedPolicyEnvelope,
    public_key_bytes: &[u8],
) -> Result<BootstrapPayload, String> {
    if public_key_bytes.len() != 32 {
        return Err("内置远程锁公钥无效".to_string());
    }
    let sig_bytes = decode_b64(envelope.signature.trim())
        .map_err(|_| "引导文件签名解码失败".to_string())?;
    let mut signing_input =
        Vec::with_capacity(BOOTSTRAP_SIGNING_DOMAIN.len() + envelope.payload.len());
    signing_input.extend_from_slice(BOOTSTRAP_SIGNING_DOMAIN.as_bytes());
    signing_input.extend_from_slice(envelope.payload.as_bytes());

    let verifier = UnparsedPublicKey::new(&ED25519, public_key_bytes);
    verifier
        .verify(&signing_input, &sig_bytes)
        .map_err(|_| "引导文件数字签名校验失败".to_string())?;

    let mut payload: BootstrapPayload = serde_json::from_str(&envelope.payload)
        .map_err(|e| format!("引导文件 JSON 解析失败: {}", e))?;

    if payload.schema == 0 || payload.revision == 0 {
        return Err("引导文件版本号无效".to_string());
    }
    payload.endpoints = sanitize_bootstrap_endpoints(&payload.endpoints);
    if payload.endpoints.is_empty() {
        return Err("引导文件未包含任何有效的 HTTPS 远程锁端点".to_string());
    }
    Ok(payload)
}

pub fn apply_verified_bootstrap(
    record: &mut LocalRemoteLockRecord,
    bootstrap: BootstrapPayload,
    now_utc: i64,
) -> Result<bool, String> {
    if bootstrap.revision < record.highest_bootstrap_revision {
        return Err(format!(
            "拒绝回滚的引导配置（收到 revision {} < 本地已知 {}）",
            bootstrap.revision, record.highest_bootstrap_revision
        ));
    }
    let changed = bootstrap.revision > record.highest_bootstrap_revision
        || record.active_endpoints != bootstrap.endpoints;
    record.highest_bootstrap_revision = bootstrap.revision;
    record.active_endpoints = bootstrap.endpoints;
    record.last_bootstrap_fetched_at = Some(now_utc);
    if let Some(ref last) = record.last_working_endpoint {
        if !record.active_endpoints.contains(last) {
            record.last_working_endpoint = None;
        }
    }
    Ok(changed)
}

/// Resolves ordered candidate Worker endpoints for check-in:
/// 1) Previously verified working endpoint (if still active)
/// 2) Remaining signed bootstrap `active_endpoints` (prioritizes migrated domains!)
/// 3) Built-in compile-time endpoints as tail fallback.
pub fn resolve_candidate_endpoints(
    record: &LocalRemoteLockRecord,
    builtin_endpoints: &[String],
) -> Vec<String> {
    let mut list = Vec::new();
    let mut push_unique = |ep: &str| {
        let cleaned = ep.trim().trim_end_matches('/').to_string();
        if !cleaned.is_empty() && !list.contains(&cleaned) {
            list.push(cleaned);
        }
    };

    if let Some(ref working) = record.last_working_endpoint {
        if record.active_endpoints.is_empty() || record.active_endpoints.contains(working) {
            push_unique(working);
        }
    }
    for ep in &record.active_endpoints {
        push_unique(ep);
    }
    for ep in builtin_endpoints {
        push_unique(ep);
    }
    list
}

fn build_bootstrap_fetch_urls(bootstrap_url: &str, custom_proxy: &str) -> Vec<String> {
    let ts = Utc::now().timestamp();
    let sep = if bootstrap_url.contains('?') { '&' } else { '?' };
    let target = format!("{}{}t={}", bootstrap_url, sep, ts);

    let is_github = bootstrap_url.contains("github.com/")
        || bootstrap_url.contains("raw.githubusercontent.com/");
    if !is_github {
        return vec![target];
    }

    let mut urls = Vec::new();
    let mut push_unique = |u: String| {
        if !u.is_empty() && !urls.contains(&u) {
            urls.push(u);
        }
    };

    for raw_proxy in custom_proxy.split(|c: char| c == '\n' || c == ',' || c == ';') {
        let trimmed = raw_proxy.trim();
        if trimmed.starts_with("https://") || trimmed.starts_with("http://") {
            push_unique(apply_proxy(&target, trimmed));
        }
    }
    for mirror in BUILTIN_PROXY_POOL {
        push_unique(apply_proxy(&target, mirror));
    }
    push_unique(target);
    urls
}

fn shared_http_client() -> Result<&'static reqwest::Client, String> {
    static CLIENT: OnceLock<Result<reqwest::Client, String>> = OnceLock::new();
    let res = CLIENT.get_or_init(|| {
        let _ = rustls::crypto::ring::default_provider().install_default();
        reqwest::Client::builder()
            .connect_timeout(CHECKIN_CONNECT_TIMEOUT)
            .timeout(CHECKIN_REQUEST_TIMEOUT)
            .pool_idle_timeout(Duration::from_secs(90))
            .pool_max_idle_per_host(2)
            .tcp_keepalive(Duration::from_secs(30))
            .build()
            .map_err(|e| format!("初始化网络客户端失败: {}", e))
    });
    res.as_ref().map_err(Clone::clone)
}

fn shared_bootstrap_client() -> Result<&'static reqwest::Client, String> {
    static CLIENT: OnceLock<Result<reqwest::Client, String>> = OnceLock::new();
    let res = CLIENT.get_or_init(|| {
        let _ = rustls::crypto::ring::default_provider().install_default();
        reqwest::Client::builder()
            .connect_timeout(BOOTSTRAP_CONNECT_TIMEOUT)
            .timeout(BOOTSTRAP_REQUEST_TIMEOUT)
            .pool_idle_timeout(Duration::from_secs(60))
            .pool_max_idle_per_host(2)
            .build()
            .map_err(|e| format!("初始化引导网络客户端失败: {}", e))
    });
    res.as_ref().map_err(Clone::clone)
}

pub async fn fetch_signed_bootstrap(
    bootstrap_url: &str,
    custom_proxy: &str,
    public_key: &[u8],
) -> Result<BootstrapPayload, String> {
    let client = shared_bootstrap_client()?;

    let urls = build_bootstrap_fetch_urls(bootstrap_url, custom_proxy);
    let mut last_err = "未能获取有效的签名引导文件".to_string();

    for url in urls {
        let resp = match client
            .get(&url)
            .header("Cache-Control", "no-cache")
            .header("User-Agent", "InstrumentLedger-RemoteLock")
            .send()
            .await
        {
            Ok(r) => r,
            Err(e) => {
                last_err = format!("连接引导镜像失败: {}", e);
                continue;
            }
        };
        if !resp.status().is_success() {
            last_err = format!("引导镜像返回 HTTP {}", resp.status().as_u16());
            continue;
        }
        let Ok(bytes) = resp.bytes().await else {
            last_err = "读取引导文件响应失败".to_string();
            continue;
        };
        let Ok(envelope) = serde_json::from_slice::<SignedPolicyEnvelope>(&bytes) else {
            last_err = "引导文件格式无效".to_string();
            continue;
        };
        match verify_signed_bootstrap(&envelope, public_key) {
            Ok(payload) => return Ok(payload),
            Err(e) => {
                last_err = e;
                continue;
            }
        }
    }

    Err(last_err)
}

// ---------------- Client state snapshot & WebSocket helpers ----------------

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClientStateSnapshot {
    pub client_effective_state: String,
    pub applied_policy_epoch: u64,
    pub totp_unlocked_epoch: u64,
    pub dual_lock_armed_epoch: u64,
    pub in_offline_grace: bool,
    pub client_lease_expires_at: i64,
}

impl ClientStateSnapshot {
    /// Returns true if any operator-visible lock/unlock state changed, ignoring routine
    /// lease renewal timestamp drift so unchanged check-ins do not send redundant ACKs.
    pub fn differs_materially(&self, other: &Self) -> bool {
        self.client_effective_state != other.client_effective_state
            || self.applied_policy_epoch != other.applied_policy_epoch
            || self.totp_unlocked_epoch != other.totp_unlocked_epoch
            || self.dual_lock_armed_epoch != other.dual_lock_armed_epoch
            || self.in_offline_grace != other.in_offline_grace
    }
}

pub fn build_client_state_snapshot(
    record: &LocalRemoteLockRecord,
    status: &RemoteLockStatus,
) -> ClientStateSnapshot {
    let policy_exp = record
        .last_signed_policy
        .as_ref()
        .map(|p| p.lease_expires_at)
        .unwrap_or(0);
    let grace_exp = record.offline_grace_until.unwrap_or(0);
    ClientStateSnapshot {
        client_effective_state: status.effective_state.clone(),
        applied_policy_epoch: status.policy_epoch,
        totp_unlocked_epoch: record.totp_unlocked_epoch,
        dual_lock_armed_epoch: record.dual_lock_armed_epoch,
        in_offline_grace: status.in_offline_grace,
        client_lease_expires_at: policy_exp.max(grace_exp),
    }
}

pub fn build_device_ws_url(endpoint: &str, device_id: &str) -> Result<String, String> {
    let mut parsed =
        Url::parse(endpoint.trim().trim_end_matches('/')).map_err(|e| format!("无效节点 URL: {}", e))?;
    let ws_scheme = match parsed.scheme() {
        "https" => "wss",
        "http" => "ws",
        other => return Err(format!("不支持的协议: {}", other)),
    };
    parsed
        .set_scheme(ws_scheme)
        .map_err(|_| "转换 WebSocket 协议失败".to_string())?;
    parsed.set_path("/api/v1/ws");
    parsed.query_pairs_mut().clear().append_pair("deviceId", device_id);
    Ok(parsed.to_string())
}

pub fn is_ws_sync_message(text: &str) -> bool {
    let Ok(val) = serde_json::from_str::<serde_json::Value>(text) else {
        return false;
    };
    val.get("type").and_then(|v| v.as_str()) == Some("sync")
}

// ---------------- Network check-in & state reporting client ----------------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct CheckinRequestBody<'a> {
    device_id: &'a str,
    nonce: &'a str,
    app_version: &'a str,
    platform: &'a str,
    arch: &'a str,
    device_name: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    client_effective_state: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    applied_policy_epoch: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    totp_unlocked_epoch: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    dual_lock_armed_epoch: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    in_offline_grace: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    client_lease_expires_at: Option<i64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct StateReportRequestBody<'a> {
    device_id: &'a str,
    client_effective_state: &'a str,
    applied_policy_epoch: u64,
    totp_unlocked_epoch: u64,
    dual_lock_armed_epoch: u64,
    in_offline_grace: bool,
    client_lease_expires_at: i64,
}

fn generate_nonce_hex() -> String {
    let mut bytes = [0u8; 16];
    OsRng.fill_bytes(&mut bytes);
    hex::encode(bytes)
}

pub async fn report_client_state(
    endpoint: &str,
    device_id: &str,
    snapshot: &ClientStateSnapshot,
) -> Result<(), String> {
    let client = shared_http_client()?;

    let req_body = StateReportRequestBody {
        device_id,
        client_effective_state: &snapshot.client_effective_state,
        applied_policy_epoch: snapshot.applied_policy_epoch,
        totp_unlocked_epoch: snapshot.totp_unlocked_epoch,
        dual_lock_armed_epoch: snapshot.dual_lock_armed_epoch,
        in_offline_grace: snapshot.in_offline_grace,
        client_lease_expires_at: snapshot.client_lease_expires_at,
    };
    let body_bytes =
        serde_json::to_vec(&req_body).map_err(|e| format!("构造实态回传请求失败: {}", e))?;

    let url = format!("{}/api/v1/state", endpoint.trim_end_matches('/'));
    let resp = client
        .post(&url)
        .header("Content-Type", "application/json")
        .header("Cache-Control", "no-cache")
        .body(body_bytes)
        .send()
        .await
        .map_err(|e| format!("实态回传网络失败: {}", e))?;

    if !resp.status().is_success() {
        return Err(format!("实态回传返回 HTTP {}", resp.status().as_u16()));
    }
    Ok(())
}

/// Reports post-transition client state with short exponential backoff retries across
/// candidate endpoints, reusing the pooled HTTP/2 connection so transient cross-network
/// jitter does not leave `/admin` showing a stale lock/unlock state.
pub async fn report_client_state_with_retry(
    endpoints: &[String],
    device_id: &str,
    snapshot: &ClientStateSnapshot,
) -> bool {
    if endpoints.is_empty() {
        return false;
    }
    const BACKOFF_MS: &[u64] = &[0, 600, 1800, 4000];
    for &delay_ms in BACKOFF_MS {
        if delay_ms > 0 {
            tokio::time::sleep(Duration::from_millis(delay_ms)).await;
        }
        for ep in endpoints {
            if report_client_state(ep, device_id, snapshot).await.is_ok() {
                return true;
            }
        }
    }
    false
}

pub async fn fetch_signed_policy(
    endpoint: &str,
    public_key: &[u8],
    device_id: &str,
    app_version: &str,
    device_name: &str,
    state_snapshot: Option<&ClientStateSnapshot>,
) -> Result<RemoteLockPolicyPayload, String> {
    let client = shared_http_client()?;

    let nonce = generate_nonce_hex();
    let req_body = CheckinRequestBody {
        device_id,
        nonce: &nonce,
        app_version,
        platform: std::env::consts::OS,
        arch: std::env::consts::ARCH,
        device_name,
        client_effective_state: state_snapshot.map(|s| s.client_effective_state.as_str()),
        applied_policy_epoch: state_snapshot.map(|s| s.applied_policy_epoch),
        totp_unlocked_epoch: state_snapshot.map(|s| s.totp_unlocked_epoch),
        dual_lock_armed_epoch: state_snapshot.map(|s| s.dual_lock_armed_epoch),
        in_offline_grace: state_snapshot.map(|s| s.in_offline_grace),
        client_lease_expires_at: state_snapshot.map(|s| s.client_lease_expires_at),
    };
    let body_bytes = serde_json::to_vec(&req_body)
        .map_err(|e| format!("构造检活请求失败: {}", e))?;

    let url = format!("{}/api/v1/checkin", endpoint.trim_end_matches('/'));
    let resp = client
        .post(&url)
        .header("Content-Type", "application/json")
        .header("Cache-Control", "no-cache")
        .body(body_bytes)
        .send()
        .await
        .map_err(|e| format!("无法连接远程授权服务: {}", e))?;

    let status_code = resp.status();
    let resp_bytes = resp
        .bytes()
        .await
        .map_err(|e| format!("读取远程授权响应失败: {}", e))?;

    if !status_code.is_success() {
        let preview = String::from_utf8_lossy(&resp_bytes);
        return Err(format!(
            "远程授权服务返回错误 ({}): {}",
            status_code.as_u16(),
            preview.chars().take(160).collect::<String>()
        ));
    }

    let envelope: SignedPolicyEnvelope = serde_json::from_slice(&resp_bytes)
        .map_err(|e| format!("远程授权响应格式无效: {}", e))?;

    verify_signed_envelope(&envelope, public_key, device_id, &nonce)
}

/// Attempts check-in across current candidate endpoints; if all fail (e.g. primary
/// domain expired), fetches the Ed25519-signed bootstrap file via GitHub multi-mirror
/// pool and seamlessly retries check-in against any newly discovered endpoint(s).
pub async fn fetch_signed_policy_with_failover(
    candidates: &[String],
    bootstrap_url: Option<&str>,
    custom_proxy: &str,
    highest_bootstrap_rev: u64,
    public_key: &[u8],
    device_id: &str,
    app_version: &str,
    device_name: &str,
    state_snapshot: Option<&ClientStateSnapshot>,
) -> Result<CheckinOutcome, String> {
    let mut last_err = "未配置可用的远程授权端点".to_string();

    for ep in candidates {
        match fetch_signed_policy(
            ep,
            public_key,
            device_id,
            app_version,
            device_name,
            state_snapshot,
        )
        .await
        {
            Ok(payload) => {
                return Ok(CheckinOutcome {
                    payload,
                    winning_endpoint: ep.clone(),
                    updated_bootstrap: None,
                });
            }
            Err(err) => {
                last_err = err;
            }
        }
    }

    // All known endpoints failed -> try signed bootstrap discovery for domain migration.
    let Some(boot_url) = bootstrap_url.filter(|u| !u.trim().is_empty()) else {
        return Err(last_err);
    };

    let bootstrap = match fetch_signed_bootstrap(boot_url, custom_proxy, public_key).await {
        Ok(b) if b.revision >= highest_bootstrap_rev => b,
        _ => return Err(last_err),
    };

    let mut new_candidates = Vec::new();
    for ep in &bootstrap.endpoints {
        if !candidates.contains(ep) {
            new_candidates.push(ep.clone());
        }
    }
    if new_candidates.is_empty() {
        return Err(last_err);
    }

    for ep in &new_candidates {
        match fetch_signed_policy(
            ep,
            public_key,
            device_id,
            app_version,
            device_name,
            state_snapshot,
        )
        .await
        {
            Ok(payload) => {
                return Ok(CheckinOutcome {
                    payload,
                    winning_endpoint: ep.clone(),
                    updated_bootstrap: Some(bootstrap),
                });
            }
            Err(err) => {
                last_err = err;
            }
        }
    }

    Err(last_err)
}

pub fn evaluate_from_db(
    conn: &Connection,
    data_dir: &Path,
    device_id: &str,
    app_version: &str,
) -> Result<RemoteLockStatus, String> {
    if !is_configured() {
        return Ok(RemoteLockStatus::unconfigured(
            device_id.to_string(),
            app_version.to_string(),
        ));
    }
    let now_utc = Utc::now().timestamp();
    let mut record = load_local_record(conn, data_dir, device_id)?;
    if advance_clock_watermark(&mut record, now_utc) {
        let _ = save_local_record(conn, data_dir, device_id, &record);
    }
    Ok(evaluate_status(
        true,
        device_id,
        app_version,
        &record,
        now_utc,
        remote_lock_totp_secret().is_some(),
        default_grace_hours(),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::init_db;
    use ring::rand::SystemRandom;
    use ring::signature::{Ed25519KeyPair, KeyPair};

    fn make_keypair() -> (Ed25519KeyPair, Vec<u8>) {
        let rng = SystemRandom::new();
        let pkcs8 = Ed25519KeyPair::generate_pkcs8(&rng).unwrap();
        let kp = Ed25519KeyPair::from_pkcs8(pkcs8.as_ref()).unwrap();
        let pub_bytes = kp.public_key().as_ref().to_vec();
        (kp, pub_bytes)
    }

    fn sign_payload(kp: &Ed25519KeyPair, payload: &RemoteLockPolicyPayload) -> SignedPolicyEnvelope {
        let payload_json = serde_json::to_string(payload).unwrap();
        let mut msg = Vec::new();
        msg.extend_from_slice(SIGNING_DOMAIN.as_bytes());
        msg.extend_from_slice(payload_json.as_bytes());
        let sig = kp.sign(&msg);
        SignedPolicyEnvelope {
            payload: payload_json,
            signature: encode_b64(sig.as_ref()),
        }
    }

    fn sample_payload(device_id: &str, nonce: &str, now: i64, epoch: u64, level: LockLevel) -> RemoteLockPolicyPayload {
        RemoteLockPolicyPayload {
            schema: 1,
            device_id: device_id.to_string(),
            nonce: nonce.to_string(),
            server_time: now,
            policy_epoch: epoch,
            lock_level: level,
            source: "global".to_string(),
            reason: String::new(),
            lease_ttl_hours: 168,
            lease_expires_at: now + 168 * 3600,
            offline_expire_action: OfflineExpireAction::AllowTotpGrace,
            offline_totp_grace_hours: 24,
            poll_interval_seconds: 60,
            min_app_version: String::new(),
        }
    }

    #[test]
    fn ed25519_verification_rejects_tamper_wrong_device_and_wrong_nonce() {
        let (kp, pub_bytes) = make_keypair();
        let p = sample_payload("IL-1111-2222-3333-4444", "nonce-abc", 1_750_000_000, 1, LockLevel::Normal);
        let env = sign_payload(&kp, &p);

        assert!(verify_signed_envelope(&env, &pub_bytes, "IL-1111-2222-3333-4444", "nonce-abc").is_ok());
        assert!(verify_signed_envelope(&env, &pub_bytes, "IL-9999-9999-9999-9999", "nonce-abc").is_err());
        assert!(verify_signed_envelope(&env, &pub_bytes, "IL-1111-2222-3333-4444", "nonce-other").is_err());

        let mut tampered = env.clone();
        tampered.payload.push(' ');
        assert!(verify_signed_envelope(&tampered, &pub_bytes, "IL-1111-2222-3333-4444", "nonce-abc").is_err());
    }

    #[test]
    fn first_install_unactivated_and_emergency_totp_grace() {
        let now = 1_750_000_000i64;
        let mut rec = LocalRemoteLockRecord::default();
        let st = evaluate_status(true, "IL-DEV1", "1.6.2", &rec, now, true, 24);
        assert_eq!(st.effective_state, "unactivated");
        assert!(st.is_blocking);
        assert!(st.can_unlock_with_totp);

        apply_totp_unlock(&mut rec, &st, now, 24).unwrap();
        let st2 = evaluate_status(true, "IL-DEV1", "1.6.2", &rec, now + 3600, true, 24);
        assert_eq!(st2.effective_state, "normal");
        assert!(!st2.is_blocking);
        assert!(st2.in_offline_grace);

        // After 24h grace expires, blocks again as unactivated
        let st3 = evaluate_status(true, "IL-DEV1", "1.6.2", &rec, now + 24 * 3600 + 1, true, 24);
        assert_eq!(st3.effective_state, "unactivated");
        assert!(st3.is_blocking);
    }

    #[test]
    fn all_five_lock_levels_and_dual_lock_two_stage_release() {
        let now = 1_750_000_000i64;
        let mut rec = LocalRemoteLockRecord::default();

        // Level 1: readonly
        apply_verified_policy(&mut rec, sample_payload("IL-DEV1", "n1", now, 1, LockLevel::Readonly), now).unwrap();
        let st = evaluate_status(true, "IL-DEV1", "1.6.2", &rec, now, true, 24);
        assert_eq!(st.effective_state, "readonly");
        assert!(!st.is_blocking);
        assert!(st.is_readonly);

        // Level 2: soft_totp -> unlocked for epoch 2, relocks at epoch 3
        apply_verified_policy(&mut rec, sample_payload("IL-DEV1", "n2", now, 2, LockLevel::SoftTotp), now).unwrap();
        let st2 = evaluate_status(true, "IL-DEV1", "1.6.2", &rec, now, true, 24);
        assert_eq!(st2.effective_state, "soft_totp");
        assert!(st2.is_blocking);
        assert!(st2.can_unlock_with_totp);

        apply_totp_unlock(&mut rec, &st2, now, 24).unwrap();
        assert_eq!(evaluate_status(true, "IL-DEV1", "1.6.2", &rec, now, true, 24).effective_state, "normal");

        // Bumping epoch to 3 forces re-lock even with same soft_totp level
        apply_verified_policy(&mut rec, sample_payload("IL-DEV1", "n3", now, 3, LockLevel::SoftTotp), now).unwrap();
        assert_eq!(evaluate_status(true, "IL-DEV1", "1.6.2", &rec, now, true, 24).effective_state, "soft_totp");

        // Anti-rollback rejects older epoch 2
        assert!(apply_verified_policy(&mut rec, sample_payload("IL-DEV1", "n-old", now, 2, LockLevel::Normal), now).is_err());

        // Level 3: hard_remote forbids TOTP
        apply_verified_policy(&mut rec, sample_payload("IL-DEV1", "n4", now, 4, LockLevel::HardRemote), now).unwrap();
        let st4 = evaluate_status(true, "IL-DEV1", "1.6.2", &rec, now, true, 24);
        assert_eq!(st4.effective_state, "hard_remote");
        assert!(!st4.can_unlock_with_totp);
        assert!(apply_totp_unlock(&mut rec, &st4, now, 24).is_err());

        // Level 4: hard_dual -> arms dual lock -> remote normal transitions to dual_totp_pending -> TOTP clears!
        apply_verified_policy(&mut rec, sample_payload("IL-DEV1", "n5", now, 5, LockLevel::HardDual), now).unwrap();
        let st5 = evaluate_status(true, "IL-DEV1", "1.6.2", &rec, now, true, 24);
        assert_eq!(st5.effective_state, "hard_dual");
        assert!(!st5.can_unlock_with_totp);

        apply_verified_policy(&mut rec, sample_payload("IL-DEV1", "n6", now, 6, LockLevel::Normal), now).unwrap();
        let st6 = evaluate_status(true, "IL-DEV1", "1.6.2", &rec, now, true, 24);
        assert_eq!(st6.effective_state, "dual_totp_pending");
        assert!(st6.is_blocking);
        assert!(st6.can_unlock_with_totp);

        apply_totp_unlock(&mut rec, &st6, now, 24).unwrap();
        assert_eq!(evaluate_status(true, "IL-DEV1", "1.6.2", &rec, now, true, 24).effective_state, "normal");
    }

    #[test]
    fn offline_lease_expiry_and_clock_rollback_protection() {
        let now = 1_750_000_000i64;
        let mut rec = LocalRemoteLockRecord::default();
        let mut p = sample_payload("IL-DEV1", "n1", now, 1, LockLevel::Normal);
        p.lease_ttl_hours = 48;
        p.lease_expires_at = now + 48 * 3600;
        p.offline_expire_action = OfflineExpireAction::RequireOnline;
        apply_verified_policy(&mut rec, p, now).unwrap();

        // Advance time 24h normally
        advance_clock_watermark(&mut rec, now + 24 * 3600);
        assert_eq!(evaluate_status(true, "IL-DEV1", "1.6.2", &rec, now + 24 * 3600, true, 24).effective_state, "normal");

        // Clock rolled back by 2 hours -> clock_tampered!
        let st_tamper = evaluate_status(true, "IL-DEV1", "1.6.2", &rec, now + 22 * 3600, true, 24);
        assert_eq!(st_tamper.effective_state, "clock_tampered");
        assert!(!st_tamper.can_unlock_with_totp);

        // Lease expires at +49h with require_online -> blocks without TOTP
        let st_exp = evaluate_status(true, "IL-DEV1", "1.6.2", &rec, now + 49 * 3600, true, 24);
        assert_eq!(st_exp.effective_state, "lease_expired");
        assert!(!st_exp.can_unlock_with_totp);

        // Switch policy to allow_totp_grace -> expired lease allows 12h TOTP emergency grace
        let mut p2 = sample_payload("IL-DEV1", "n2", now, 2, LockLevel::Normal);
        p2.lease_expires_at = now + 100;
        p2.offline_expire_action = OfflineExpireAction::AllowTotpGrace;
        p2.offline_totp_grace_hours = 12;
        apply_verified_policy(&mut rec, p2, now).unwrap();
        let expired_at = now + 200;
        let st_exp2 = evaluate_status(true, "IL-DEV1", "1.6.2", &rec, expired_at, true, 24);
        assert_eq!(st_exp2.effective_state, "lease_expired");
        assert!(st_exp2.can_unlock_with_totp);
        apply_totp_unlock(&mut rec, &st_exp2, expired_at, 24).unwrap();
        let st_ok = evaluate_status(true, "IL-DEV1", "1.6.2", &rec, expired_at + 60, true, 24);
        assert_eq!(st_ok.effective_state, "normal");
        assert!(st_ok.in_offline_grace);
    }

    #[test]
    fn sealed_persistence_bound_to_device_id() {
        let dir = std::env::temp_dir().join(format!("remote_lock_test_{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let conn = init_db(&dir.join("ledger.db")).unwrap();

        let mut rec = LocalRemoteLockRecord::default();
        rec.highest_policy_epoch = 7;
        rec.last_seen_utc = 1_750_000_000;
        save_local_record(&conn, &dir, "IL-AAAA-BBBB-CCCC-DDDD", &rec).unwrap();

        let loaded = load_local_record(&conn, &dir, "IL-AAAA-BBBB-CCCC-DDDD").unwrap();
        assert_eq!(loaded.highest_policy_epoch, 7);

        // Loading under a different device_id rejects migrated state
        let other = load_local_record(&conn, &dir, "IL-0000-0000-0000-0000").unwrap();
        assert_eq!(other.highest_policy_epoch, 0);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn semver_comparison_works() {
        assert_eq!(compare_semver("1.6.2", "1.6.2"), Ordering::Equal);
        assert_eq!(compare_semver("1.6.2", "1.7.0"), Ordering::Less);
        assert_eq!(compare_semver("1.10.0", "1.7.0"), Ordering::Greater);
        assert_eq!(compare_semver("v2.0.0", "1.9.9"), Ordering::Greater);
    }

    #[test]
    fn verifies_real_cloudflare_worker_webcrypto_signature() {
        // Signed directly by remote-lock-worker/src/crypto.ts (Web Crypto Ed25519)
        let pub_bytes = decode_b64("jkwOhwmgwUZbQphrOArsbLhzIie/pLoH4eZlZp0HHUA=").unwrap();
        let env = SignedPolicyEnvelope {
            payload: r#"{"schema":1,"deviceId":"IL-ABCD-EF01-2345-6789","nonce":"worker_rust_interop_nonce","serverTime":1750000000,"policyEpoch":9,"lockLevel":"readonly","source":"device","reason":"跨语言签名互通验证","leaseTtlHours":72,"leaseExpiresAt":1750259200,"offlineExpireAction":"allow_totp_grace","offlineTotpGraceHours":24,"pollIntervalSeconds":60,"minAppVersion":""}"#.to_string(),
            signature: "RdER3oXbL0TSO/t8LGtCpz+1D2UJppe+k+9zUJhPiRvBqT8mGZRRa72ga7fZga35hnQe+jxzV5rEW+UqQ3W4Cg==".to_string(),
        };
        let verified = verify_signed_envelope(
            &env,
            &pub_bytes,
            "IL-ABCD-EF01-2345-6789",
            "worker_rust_interop_nonce",
        )
        .expect("Worker Web Crypto Ed25519 signature must verify in Rust ring");
        assert_eq!(verified.policy_epoch, 9);
        assert_eq!(verified.lock_level, LockLevel::Readonly);
        assert_eq!(verified.reason, "跨语言签名互通验证");
        assert_eq!(verified.lease_ttl_hours, 72);
    }

    #[test]
    fn bootstrap_verification_sanitization_anti_rollback_and_priority() {
        let (kp, pub_bytes) = make_keypair();
        let sign_boot = |payload: &BootstrapPayload| -> SignedPolicyEnvelope {
            let payload_json = serde_json::to_string(payload).unwrap();
            let mut msg = Vec::new();
            msg.extend_from_slice(BOOTSTRAP_SIGNING_DOMAIN.as_bytes());
            msg.extend_from_slice(payload_json.as_bytes());
            let sig = kp.sign(&msg);
            SignedPolicyEnvelope {
                payload: payload_json,
                signature: encode_b64(sig.as_ref()),
            }
        };

        // Filters out insecure non-localhost HTTP / javascript: URLs while accepting valid HTTPS
        let boot2 = BootstrapPayload {
            schema: 1,
            revision: 2,
            endpoints: vec![
                "http://evil.example.com".to_string(),
                "javascript:alert(1)".to_string(),
                "https://lock.newdomain.com/".to_string(),
                "https://backup.newdomain.com".to_string(),
            ],
            updated_at: 1_750_000_000,
            note: "migrate".to_string(),
        };
        let env2 = sign_boot(&boot2);
        let verified2 = verify_signed_bootstrap(&env2, &pub_bytes).unwrap();
        assert_eq!(
            verified2.endpoints,
            vec![
                "https://lock.newdomain.com".to_string(),
                "https://backup.newdomain.com".to_string(),
            ]
        );

        // Tampered bootstrap rejected
        let mut bad_env = env2.clone();
        bad_env.payload.push(' ');
        assert!(verify_signed_bootstrap(&bad_env, &pub_bytes).is_err());

        // Apply rev 2, then reject rollback to rev 1
        let mut rec = LocalRemoteLockRecord::default();
        rec.last_working_endpoint = Some("https://lock.muybaby.com".to_string());
        assert!(apply_verified_bootstrap(&mut rec, verified2, 1_750_000_010).unwrap());
        assert_eq!(rec.highest_bootstrap_revision, 2);
        assert_eq!(rec.last_working_endpoint, None);

        let boot1 = BootstrapPayload {
            schema: 1,
            revision: 1,
            endpoints: vec!["https://lock.muybaby.com".to_string()],
            updated_at: 1_749_000_000,
            note: String::new(),
        };
        assert!(apply_verified_bootstrap(&mut rec, boot1, 1_750_000_020).is_err());

        // Migrated domains MUST take priority over old compile-time builtin domain
        let candidates = resolve_candidate_endpoints(&rec, &["https://lock.muybaby.com".to_string()]);
        assert_eq!(
            candidates,
            vec![
                "https://lock.newdomain.com".to_string(),
                "https://backup.newdomain.com".to_string(),
                "https://lock.muybaby.com".to_string(),
            ]
        );
    }

    #[test]
    fn verifies_repo_bootstrap_file_if_configured() {
        let Some(pubkey) = configured_public_key() else {
            return;
        };
        let manifest_dir = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let boot_path = manifest_dir.parent().unwrap().join("remote-lock-bootstrap.json");
        if !boot_path.exists() {
            return;
        }
        let raw = fs::read_to_string(&boot_path).expect("read remote-lock-bootstrap.json");
        let env: SignedPolicyEnvelope = serde_json::from_str(&raw).expect("parse bootstrap JSON");
        let verified = verify_signed_bootstrap(&env, pubkey)
            .expect("repo remote-lock-bootstrap.json must verify against compiled REMOTE_LOCK_PUBLIC_KEY");
        assert!(verified.revision >= 1);
        assert!(!verified.endpoints.is_empty());
    }

    #[test]
    fn ws_url_builder_and_sync_message_parser() {
        assert_eq!(
            build_device_ws_url("https://lock.muybaby.com/", "IL-1234-5678").unwrap(),
            "wss://lock.muybaby.com/api/v1/ws?deviceId=IL-1234-5678"
        );
        assert_eq!(
            build_device_ws_url("http://127.0.0.1:8787", "IL-LOCAL").unwrap(),
            "ws://127.0.0.1:8787/api/v1/ws?deviceId=IL-LOCAL"
        );
        assert!(is_ws_sync_message(r#"{"type":"sync","epoch":5}"#));
        assert!(!is_ws_sync_message(r#"{"type":"hello"}"#));
        assert!(!is_ws_sync_message("pong"));
    }

    #[test]
    fn client_state_snapshot_material_diff_ignores_lease_drift() {
        let base = ClientStateSnapshot {
            client_effective_state: "normal".to_string(),
            applied_policy_epoch: 16,
            totp_unlocked_epoch: 11,
            dual_lock_armed_epoch: 0,
            in_offline_grace: false,
            client_lease_expires_at: 1_790_000_000,
        };
        let mut lease_only = base.clone();
        lease_only.client_lease_expires_at += 900;
        assert!(!base.differs_materially(&lease_only));

        let mut epoch_changed = base.clone();
        epoch_changed.applied_policy_epoch = 17;
        assert!(base.differs_materially(&epoch_changed));

        let mut state_changed = base.clone();
        state_changed.client_effective_state = "soft_totp".to_string();
        assert!(base.differs_materially(&state_changed));

        let mut totp_changed = base.clone();
        totp_changed.totp_unlocked_epoch = 16;
        assert!(base.differs_materially(&totp_changed));

        let mut grace_changed = base.clone();
        grace_changed.in_offline_grace = true;
        assert!(base.differs_materially(&grace_changed));

        assert!(shared_http_client().is_ok());
    }
}
