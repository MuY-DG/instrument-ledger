use std::env;
use std::fs;
use std::path::{Path, PathBuf};

fn read_env_from_dotenv(path: &Path, target_key: &str) -> Option<String> {
    let content = fs::read_to_string(path).ok()?;
    for raw_line in content.lines() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let line = line.strip_prefix("export ").map(str::trim).unwrap_or(line);
        let Some((key, val)) = line.split_once('=') else {
            continue;
        };
        if key.trim() == target_key {
            let mut value = val.trim();
            if (value.starts_with('"') && value.ends_with('"') && value.len() >= 2)
                || (value.starts_with('\'') && value.ends_with('\'') && value.len() >= 2)
            {
                value = &value[1..value.len() - 1];
            }
            let trimmed = value.trim();
            if !trimmed.is_empty() {
                return Some(trimmed.to_string());
            }
        }
    }
    None
}

fn read_build_var(key: &str, env_local: &Path, env_file: &Path) -> Option<String> {
    println!("cargo:rerun-if-env-changed={}", key);
    env::var(key)
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(|| read_env_from_dotenv(env_local, key))
        .or_else(|| read_env_from_dotenv(env_file, key))
}

fn decode_hex(input: &str) -> Result<Vec<u8>, String> {
    let s = input.trim();
    if s.len() % 2 != 0 {
        return Err("十六进制长度必须为偶数".to_string());
    }
    let mut out = Vec::with_capacity(s.len() / 2);
    let bytes = s.as_bytes();
    let hex_val = |b: u8| -> Option<u8> {
        match b {
            b'0'..=b'9' => Some(b - b'0'),
            b'a'..=b'f' => Some(b - b'a' + 10),
            b'A'..=b'F' => Some(b - b'A' + 10),
            _ => None,
        }
    };
    let mut i = 0;
    while i < bytes.len() {
        let hi = hex_val(bytes[i]).ok_or_else(|| "包含非法十六进制字符".to_string())?;
        let lo = hex_val(bytes[i + 1]).ok_or_else(|| "包含非法十六进制字符".to_string())?;
        out.push((hi << 4) | lo);
        i += 2;
    }
    Ok(out)
}

fn decode_base64_std_or_url(input: &str) -> Result<Vec<u8>, String> {
    let cleaned: Vec<u8> = input
        .bytes()
        .filter(|b| !b.is_ascii_whitespace() && *b != b'=')
        .collect();
    let mut out = Vec::with_capacity((cleaned.len() * 3) / 4);
    let mut buf: u32 = 0;
    let mut bits: u8 = 0;
    for b in cleaned {
        let val: u32 = match b {
            b'A'..=b'Z' => (b - b'A') as u32,
            b'a'..=b'z' => (b - b'a' + 26) as u32,
            b'0'..=b'9' => (b - b'0' + 52) as u32,
            b'+' | b'-' => 62,
            b'/' | b'_' => 63,
            _ => return Err(format!("包含非法 Base64 字符: {:?}", b as char)),
        };
        buf = (buf << 6) | val;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push(((buf >> bits) & 0xFF) as u8);
        }
    }
    Ok(out)
}

fn decode_ed25519_public_key(raw: &str) -> Result<[u8; 32], String> {
    let trimmed = raw.trim();
    let bytes = if trimmed.len() == 64 && trimmed.bytes().all(|b| b.is_ascii_hexdigit()) {
        decode_hex(trimmed)?
    } else {
        decode_base64_std_or_url(trimmed)?
    };
    // Accept either raw 32-byte Ed25519 public key or 44-byte RFC 8410 SPKI DER prefix.
    const ED25519_SPKI_PREFIX: &[u8] = &[
        0x30, 0x2A, 0x30, 0x05, 0x06, 0x03, 0x2B, 0x65, 0x70, 0x03, 0x21, 0x00,
    ];
    let slice = if bytes.len() == 32 {
        bytes.as_slice()
    } else if bytes.len() == 44 && bytes.starts_with(ED25519_SPKI_PREFIX) {
        &bytes[12..]
    } else {
        return Err(format!(
            "REMOTE_LOCK_PUBLIC_KEY 长度无效（解码后 {} 字节，需为 32 字节原始公钥或 44 字节 SPKI 公钥）",
            bytes.len()
        ));
    };
    let mut key = [0u8; 32];
    key.copy_from_slice(slice);
    Ok(key)
}

fn decode_base32_rfc4648(input: &str) -> Result<Vec<u8>, String> {
    let cleaned: String = input
        .chars()
        .filter(|c| !c.is_whitespace() && *c != '-')
        .map(|c| c.to_ascii_uppercase())
        .collect();
    let trimmed = cleaned.trim_end_matches('=');
    if trimmed.is_empty() {
        return Err("MANDATORY_TOTP_SECRET 不能为空".to_string());
    }

    let mut out = Vec::with_capacity((trimmed.len() * 5) / 8);
    let mut buffer: u32 = 0;
    let mut bits_left: u8 = 0;

    for ch in trimmed.chars() {
        let val: u32 = match ch {
            'A'..='Z' => (ch as u32) - ('A' as u32),
            '2'..='7' => (ch as u32) - ('2' as u32) + 26,
            _ => {
                return Err(format!(
                    "MANDATORY_TOTP_SECRET 包含非法 Base32 字符: {:?}",
                    ch
                ))
            }
        };
        buffer = (buffer << 5) | val;
        bits_left += 5;
        if bits_left >= 8 {
            bits_left -= 8;
            out.push(((buffer >> bits_left) & 0xFF) as u8);
        }
    }

    if out.len() < 10 {
        return Err(format!(
            "MANDATORY_TOTP_SECRET 解码长度过短（{} 字节，至少需要 10 字节 / 80 位）",
            out.len()
        ));
    }

    Ok(out)
}

fn derive_mask(secret: &[u8]) -> Vec<u8> {
    // Deterministic SplitMix64 mask seeded from the secret + fixed domain salt so builds stay
    // reproducible while avoiding plaintext secret bytes in compiled binaries.
    let mut state: u64 = 0x9E37_79B9_7F4A_7C15;
    for &b in secret {
        state = state.wrapping_mul(0x0000_0100_0000_01B3) ^ (b as u64);
    }
    state ^= 0xD1B5_4A32_D192_ED03;

    let mut mask = Vec::with_capacity(secret.len());
    for _ in 0..secret.len() {
        state = state.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = state;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^= z >> 31;
        mask.push((z & 0xFF) as u8);
    }
    mask
}

fn format_byte_array(bytes: &[u8]) -> String {
    let parts: Vec<String> = bytes.iter().map(|b| format!("0x{:02X}", b)).collect();
    format!("&[{}]", parts.join(", "))
}

fn generate_mandatory_totp_module(env_local: &Path, env_file: &Path) {
    let raw_secret = read_build_var("MANDATORY_TOTP_SECRET", env_local, env_file);

    let out_dir = PathBuf::from(env::var("OUT_DIR").expect("OUT_DIR missing"));
    let dest = out_dir.join("mandatory_totp_secret.rs");

    let code = match raw_secret {
        Some(secret_str) => {
            let secret_bytes = decode_base32_rfc4648(&secret_str)
                .unwrap_or_else(|e| panic!("无效的 MANDATORY_TOTP_SECRET 配置: {}", e));
            let mask = derive_mask(&secret_bytes);
            let masked: Vec<u8> = secret_bytes
                .iter()
                .zip(mask.iter())
                .map(|(s, m)| s ^ m)
                .collect();
            format!(
                "pub const MANDATORY_TOTP_CONFIGURED: bool = true;\n\
                 pub const MANDATORY_TOTP_MASKED: &[u8] = {};\n\
                 pub const MANDATORY_TOTP_MASK: &[u8] = {};\n",
                format_byte_array(&masked),
                format_byte_array(&mask),
            )
        }
        None => {
            "pub const MANDATORY_TOTP_CONFIGURED: bool = false;\n\
             pub const MANDATORY_TOTP_MASKED: &[u8] = &[];\n\
             pub const MANDATORY_TOTP_MASK: &[u8] = &[];\n"
                .to_string()
        }
    };

    fs::write(&dest, code).expect("写入 mandatory_totp_secret.rs 失败");
}

fn generate_remote_lock_module(env_local: &Path, env_file: &Path) {
    let raw_endpoint = read_build_var("REMOTE_LOCK_ENDPOINT", env_local, env_file);
    let raw_pubkey = read_build_var("REMOTE_LOCK_PUBLIC_KEY", env_local, env_file);
    let raw_bootstrap = read_build_var("REMOTE_LOCK_BOOTSTRAP_URL", env_local, env_file);
    let raw_grace = read_build_var("REMOTE_LOCK_DEFAULT_GRACE_HOURS", env_local, env_file);
    let raw_totp = read_build_var("REMOTE_LOCK_TOTP_SECRET", env_local, env_file);

    const DEFAULT_BOOTSTRAP_URL: &str =
        "https://raw.githubusercontent.com/MuY-DG/instrument-ledger/main/remote-lock-bootstrap.json";

    let default_grace_hours: u64 = raw_grace
        .as_deref()
        .and_then(|s| s.parse::<u64>().ok())
        .map(|h| h.clamp(1, 720))
        .unwrap_or(24);

    let (totp_configured, totp_masked, totp_mask) = match raw_totp {
        Some(secret_str) => {
            let secret_bytes = decode_base32_rfc4648(&secret_str)
                .unwrap_or_else(|e| panic!("无效的 REMOTE_LOCK_TOTP_SECRET 配置: {}", e));
            let mask = derive_mask(&secret_bytes);
            let masked: Vec<u8> = secret_bytes
                .iter()
                .zip(mask.iter())
                .map(|(s, m)| s ^ m)
                .collect();
            (true, masked, mask)
        }
        None => (false, Vec::new(), Vec::new()),
    };

    let (configured, endpoints, pubkey_bytes, bootstrap_url) = match (raw_endpoint, raw_pubkey) {
        (Some(ep), Some(pk)) => {
            let mut list = Vec::new();
            for part in ep.split(|c: char| c == ',' || c == ';' || c.is_whitespace()) {
                let cleaned = part.trim().trim_end_matches('/').to_string();
                if cleaned.is_empty() {
                    continue;
                }
                if !(cleaned.starts_with("https://") || cleaned.starts_with("http://")) {
                    panic!(
                        "REMOTE_LOCK_ENDPOINT 每项必须以 https:// 或 http:// 开头，当前值: {}",
                        cleaned
                    );
                }
                if !list.contains(&cleaned) {
                    list.push(cleaned);
                }
            }
            if list.is_empty() {
                panic!("REMOTE_LOCK_ENDPOINT 至少需要包含一个有效地址");
            }
            let key = decode_ed25519_public_key(&pk)
                .unwrap_or_else(|e| panic!("无效的 REMOTE_LOCK_PUBLIC_KEY 配置: {}", e));
            let boot = match raw_bootstrap {
                Some(b) => {
                    let trimmed = b.trim().to_string();
                    if !(trimmed.starts_with("https://") || trimmed.starts_with("http://")) {
                        panic!(
                            "REMOTE_LOCK_BOOTSTRAP_URL 必须以 https:// 或 http:// 开头，当前值: {}",
                            trimmed
                        );
                    }
                    trimmed
                }
                None => DEFAULT_BOOTSTRAP_URL.to_string(),
            };
            (true, list, key.to_vec(), boot)
        }
        (None, None) => (false, Vec::new(), Vec::new(), String::new()),
        _ => panic!(
            "REMOTE_LOCK_ENDPOINT 与 REMOTE_LOCK_PUBLIC_KEY 必须同时配置（或同时留空以禁用远程锁）"
        ),
    };

    let primary_endpoint = endpoints.first().cloned().unwrap_or_default();
    let endpoints_literal = format!(
        "&[{}]",
        endpoints
            .iter()
            .map(|e| format!("{:?}", e))
            .collect::<Vec<_>>()
            .join(", ")
    );

    let out_dir = PathBuf::from(env::var("OUT_DIR").expect("OUT_DIR missing"));
    let dest = out_dir.join("remote_lock_config.rs");
    let code = format!(
        "pub const REMOTE_LOCK_CONFIGURED: bool = {};\n\
         pub const REMOTE_LOCK_ENDPOINT: &str = {:?};\n\
         pub const REMOTE_LOCK_ENDPOINTS: &[&str] = {};\n\
         pub const REMOTE_LOCK_BOOTSTRAP_URL: &str = {:?};\n\
         pub const REMOTE_LOCK_PUBLIC_KEY: &[u8] = {};\n\
         pub const REMOTE_LOCK_DEFAULT_GRACE_HOURS: u64 = {};\n\
         pub const REMOTE_LOCK_TOTP_CONFIGURED: bool = {};\n\
         pub const REMOTE_LOCK_TOTP_MASKED: &[u8] = {};\n\
         pub const REMOTE_LOCK_TOTP_MASK: &[u8] = {};\n",
        configured,
        primary_endpoint,
        endpoints_literal,
        bootstrap_url,
        format_byte_array(&pubkey_bytes),
        default_grace_hours,
        totp_configured,
        format_byte_array(&totp_masked),
        format_byte_array(&totp_mask),
    );
    fs::write(&dest, code).expect("写入 remote_lock_config.rs 失败");
}

fn main() {
    let manifest_dir = PathBuf::from(env::var("CARGO_MANIFEST_DIR").unwrap_or_default());
    let repo_root = manifest_dir.parent().unwrap_or(&manifest_dir);
    let env_local = repo_root.join(".env.local");
    let env_file = repo_root.join(".env");

    if env_local.exists() {
        println!("cargo:rerun-if-changed={}", env_local.display());
    }
    if env_file.exists() {
        println!("cargo:rerun-if-changed={}", env_file.display());
    }

    generate_mandatory_totp_module(&env_local, &env_file);
    generate_remote_lock_module(&env_local, &env_file);
    tauri_build::build()
}
