use std::env;
use std::fs;
use std::path::{Path, PathBuf};

fn read_secret_from_dotenv(path: &Path) -> Option<String> {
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
        if key.trim() == "MANDATORY_TOTP_SECRET" {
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

fn generate_mandatory_totp_module() {
    println!("cargo:rerun-if-env-changed=MANDATORY_TOTP_SECRET");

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

    let raw_secret = env::var("MANDATORY_TOTP_SECRET")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(|| read_secret_from_dotenv(&env_local))
        .or_else(|| read_secret_from_dotenv(&env_file));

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

fn main() {
    generate_mandatory_totp_module();
    tauri_build::build()
}
