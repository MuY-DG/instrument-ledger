use std::path::Path;

use chrono::{DateTime, Duration, Months, NaiveDate, Utc};
use rusqlite::{params, Connection, OptionalExtension};

use crate::auth::verify_password;
use crate::models::{AppSettings, CalibrationReport, CustomAppIcon, Instrument, WarningThreshold};

pub fn now_iso() -> String {
    Utc::now().to_rfc3339()
}

/// Calculate next calibration date using standard metrology rule:
/// last_cal_date + cal_cycle_months - 1 day (e.g., 2026-06-18 + 12 months => 2027-06-17)
pub fn calc_next_cal_date(last_date: &str, months: i64) -> String {
    let trimmed = last_date.trim();
    if trimmed.is_empty() || months <= 0 {
        return String::new();
    }
    let Ok(date) = NaiveDate::parse_from_str(trimmed, "%Y-%m-%d") else {
        return String::new();
    };
    let Some(added) = date.checked_add_months(Months::new(months as u32)) else {
        return String::new();
    };
    let next = added - Duration::days(1);
    next.format("%Y-%m-%d").to_string()
}

pub fn init_db(db_path: &Path) -> Result<Connection, String> {
    if let Some(parent) = db_path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("创建数据目录失败: {}", e))?;
    }

    let conn = Connection::open(db_path).map_err(|e| format!("打开数据库失败: {}", e))?;
    conn.execute_batch(
        "
        PRAGMA journal_mode = WAL;
        PRAGMA foreign_keys = ON;
        PRAGMA synchronous = NORMAL;

        CREATE TABLE IF NOT EXISTS instruments (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            category TEXT NOT NULL DEFAULT 'gauge',
            seq_no INTEGER NOT NULL DEFAULT 0,
            department TEXT NOT NULL DEFAULT '',
            name TEXT NOT NULL,
            purchase_date TEXT NOT NULL DEFAULT '',
            serial_no TEXT NOT NULL DEFAULT '',
            model_spec TEXT NOT NULL DEFAULT '',
            location TEXT NOT NULL DEFAULT '',
            calibration_type TEXT NOT NULL DEFAULT 'external',
            record_type TEXT NOT NULL DEFAULT '校准报告',
            last_cal_date TEXT NOT NULL DEFAULT '',
            cal_cycle_months INTEGER NOT NULL DEFAULT 12,
            next_cal_date TEXT NOT NULL DEFAULT '',
            exempt_calibration INTEGER NOT NULL DEFAULT 0,
            remark TEXT NOT NULL DEFAULT '',
            supplier TEXT NOT NULL DEFAULT '',
            contact_person TEXT NOT NULL DEFAULT '',
            contact_phone TEXT NOT NULL DEFAULT '',
            cal_agency TEXT NOT NULL DEFAULT '',
            photo_path TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_instruments_category ON instruments(category);
        CREATE INDEX IF NOT EXISTS idx_instruments_serial_no ON instruments(serial_no);
        CREATE INDEX IF NOT EXISTS idx_instruments_next_cal ON instruments(next_cal_date);

        CREATE TABLE IF NOT EXISTS calibration_reports (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            instrument_id INTEGER NOT NULL,
            file_name TEXT NOT NULL,
            stored_path TEXT NOT NULL,
            file_ext TEXT NOT NULL DEFAULT '',
            file_size INTEGER NOT NULL DEFAULT 0,
            cal_date TEXT NOT NULL DEFAULT '',
            cal_agency TEXT NOT NULL DEFAULT '',
            remark TEXT NOT NULL DEFAULT '',
            uploaded_at TEXT NOT NULL,
            FOREIGN KEY (instrument_id) REFERENCES instruments(id) ON DELETE CASCADE
        );

        CREATE INDEX IF NOT EXISTS idx_reports_instrument_id ON calibration_reports(instrument_id);

        CREATE TABLE IF NOT EXISTS app_settings (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS workbench_pdf_drafts (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            source_rel_path TEXT NOT NULL,
            byte_length INTEGER NOT NULL DEFAULT 0,
            page_count INTEGER NOT NULL DEFAULT 0,
            marker_count INTEGER NOT NULL DEFAULT 0,
            markers_json TEXT NOT NULL DEFAULT '[]',
            view_json TEXT NOT NULL DEFAULT '',
            next_number INTEGER NOT NULL DEFAULT 1,
            compatibility INTEGER NOT NULL DEFAULT 0,
            revision INTEGER NOT NULL DEFAULT 1,
            updated_at INTEGER NOT NULL DEFAULT 0
        );

        CREATE INDEX IF NOT EXISTS idx_wb_pdf_drafts_updated
            ON workbench_pdf_drafts(updated_at DESC, id DESC);

        CREATE TABLE IF NOT EXISTS workbench_pdf_state (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );
        ",
    )
    .map_err(|e| format!("初始化数据表失败: {}", e))?;

    seed_default_settings(&conn)?;
    migrate_close_behavior(&conn)?;
    migrate_auth_state(&conn)?;
    Ok(conn)
}

pub const DEFAULT_GITHUB_REPO: &str = "MuY-DG/instrument-ledger";
pub const DEFAULT_UPDATE_PROXY_URL: &str = "https://gh-proxy.com/";
pub const DEFAULT_ALERT_POPUP_FREQUENCY: &str = "every_open";
pub const DEFAULT_CLOSE_BEHAVIOR: &str = "ask";
pub const DEFAULT_UI_LANGUAGE: &str = "system";
pub const DEFAULT_UI_SCALE_MODE: &str = "auto";
pub const DEFAULT_UI_SCALE: f64 = 1.0;
pub const DEFAULT_ADMIN_SESSION_DAYS: i64 = 7;
pub const DEFAULT_ADMIN_TITLE: &str = "系统管理员";

pub fn default_warning_thresholds() -> Vec<WarningThreshold> {
    vec![
        WarningThreshold {
            id: "tier-60".to_string(),
            days: 60,
            color: "#0ea5e9".to_string(),
            label: "60天提醒".to_string(),
        },
        WarningThreshold {
            id: "tier-30".to_string(),
            days: 30,
            color: "#eab308".to_string(),
            label: "30天预警".to_string(),
        },
        WarningThreshold {
            id: "tier-15".to_string(),
            days: 15,
            color: "#f97316".to_string(),
            label: "15天紧急".to_string(),
        },
    ]
}

fn normalize_hex_color(raw: &str, fallback: &str) -> String {
    let trimmed = raw.trim();
    let hex = trimmed.strip_prefix('#').unwrap_or(trimmed);
    if hex.len() == 6 && hex.chars().all(|c| c.is_ascii_hexdigit()) {
        return format!("#{}", hex.to_ascii_lowercase());
    }
    fallback.to_string()
}

pub fn sanitize_warning_thresholds(items: Vec<WarningThreshold>) -> Vec<WarningThreshold> {
    let fallback_colors = ["#0ea5e9", "#eab308", "#f97316", "#ef4444", "#8b5cf6", "#14b8a6"];
    let mut seen_days = std::collections::HashSet::new();
    let mut cleaned = Vec::new();

    for (idx, item) in items.into_iter().enumerate() {
        let days = item.days.clamp(1, 3650);
        if !seen_days.insert(days) {
            continue;
        }
        let fallback_color = fallback_colors[idx % fallback_colors.len()];
        let color = normalize_hex_color(&item.color, fallback_color);
        let label = {
            let trimmed = item.label.trim();
            if trimmed.is_empty() {
                format!("{}天预警", days)
            } else {
                trimmed.chars().take(24).collect()
            }
        };
        let id = {
            let trimmed = item.id.trim();
            if trimmed.is_empty() {
                format!("tier-{}", days)
            } else {
                trimmed.chars().take(48).collect()
            }
        };
        cleaned.push(WarningThreshold {
            id,
            days,
            color,
            label,
        });
    }

    if cleaned.is_empty() {
        return default_warning_thresholds();
    }

    cleaned.sort_by(|a, b| b.days.cmp(&a.days));
    cleaned
}

pub fn sanitize_popup_frequency(raw: &str) -> String {
    match raw.trim() {
        "every_open" | "daily" | "interval" => raw.trim().to_string(),
        _ => DEFAULT_ALERT_POPUP_FREQUENCY.to_string(),
    }
}

pub fn sanitize_close_behavior(raw: &str) -> String {
    match raw.trim() {
        "ask" | "minimize_to_tray" | "exit" => raw.trim().to_string(),
        _ => DEFAULT_CLOSE_BEHAVIOR.to_string(),
    }
}

pub fn load_close_behavior(conn: &Connection) -> String {
    get_setting(conn, "close_behavior")
        .ok()
        .flatten()
        .map(|value| sanitize_close_behavior(&value))
        .unwrap_or_else(|| DEFAULT_CLOSE_BEHAVIOR.to_string())
}

fn migrate_close_behavior(conn: &Connection) -> Result<(), String> {
    let version: i64 = conn
        .pragma_query_value(None, "user_version", |row| row.get(0))
        .map_err(|e| e.to_string())?;
    if version >= 1 {
        return Ok(());
    }

    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    // Older versions used this value as the default before the prompt was wired up.
    tx.execute(
        "UPDATE app_settings SET value = ?1 WHERE key = 'close_behavior' AND value = 'minimize_to_tray'",
        [DEFAULT_CLOSE_BEHAVIOR],
    )
    .map_err(|e| e.to_string())?;
    tx.pragma_update(None, "user_version", 1).map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())
}

pub fn sanitize_ui_language(raw: &str) -> String {
    match raw.trim() {
        "system" | "zh-CN" | "en" => raw.trim().to_string(),
        _ => DEFAULT_UI_LANGUAGE.to_string(),
    }
}

pub fn sanitize_ui_scale_mode(raw: &str) -> String {
    match raw.trim() {
        "auto" | "manual" => raw.trim().to_string(),
        _ => DEFAULT_UI_SCALE_MODE.to_string(),
    }
}

pub fn sanitize_ui_scale(scale: f64) -> f64 {
    if !scale.is_finite() {
        return DEFAULT_UI_SCALE;
    }
    let clamped = scale.clamp(0.75, 1.50);
    (clamped * 100.0).round() / 100.0
}

pub fn load_custom_app_icons(conn: &Connection) -> Vec<CustomAppIcon> {
    get_setting(conn, "custom_app_icons")
        .ok()
        .flatten()
        .and_then(|raw| serde_json::from_str::<Vec<CustomAppIcon>>(&raw).ok())
        .unwrap_or_default()
}

pub fn sanitize_admin_session_days(days: i64) -> i64 {
    days.clamp(1, 365)
}

pub fn resolve_startup_admin_session(
    conn: &Connection,
) -> Result<(bool, Option<DateTime<Utc>>), String> {
    if !is_account_initialized(conn)? {
        return Ok((false, None));
    }
    let keep_admin = get_setting(conn, "keep_admin_session")?.as_deref() != Some("0");
    let admin_active = get_setting(conn, "admin_session_active")?.as_deref() == Some("1");
    if !keep_admin || !admin_active {
        return Ok((false, None));
    }

    let raw_expires = get_setting(conn, "admin_session_expires_at")?.unwrap_or_default();
    if raw_expires.trim().is_empty() {
        // Migrate legacy persisted sessions that had no expiry timestamp yet
        let days = get_setting(conn, "admin_session_days")?
            .and_then(|v| v.parse::<i64>().ok())
            .map(sanitize_admin_session_days)
            .unwrap_or(DEFAULT_ADMIN_SESSION_DAYS);
        let expires_at = Utc::now() + Duration::days(days);
        set_setting(conn, "admin_session_expires_at", &expires_at.to_rfc3339())?;
        return Ok((true, Some(expires_at)));
    }

    match DateTime::parse_from_rfc3339(raw_expires.trim()) {
        Ok(parsed) => {
            let expires_utc = parsed.with_timezone(&Utc);
            if expires_utc > Utc::now() {
                Ok((true, Some(expires_utc)))
            } else {
                set_setting(conn, "admin_session_active", "0")?;
                set_setting(conn, "admin_session_expires_at", "")?;
                Ok((false, None))
            }
        }
        Err(_) => {
            set_setting(conn, "admin_session_active", "0")?;
            set_setting(conn, "admin_session_expires_at", "")?;
            Ok((false, None))
        }
    }
}

pub fn is_app_lock_configured(conn: &Connection) -> Result<(bool, usize), String> {
    let enabled = get_setting(conn, "app_lock_enabled")?.as_deref() == Some("1");
    let pin_hash = get_setting(conn, "app_lock_pin_hash")?.unwrap_or_default();
    let pin_len = get_setting(conn, "app_lock_pin_length")?
        .and_then(|s| s.parse::<usize>().ok())
        .filter(|n| (4..=6).contains(n))
        .unwrap_or(0);
    let ready = enabled && !pin_hash.trim().is_empty() && pin_len >= 4;
    Ok((ready, if ready { pin_len } else { 0 }))
}

fn seed_default_settings(conn: &Connection) -> Result<(), String> {
    let default_thresholds_json = serde_json::to_string(&default_warning_thresholds())
        .map_err(|e| format!("序列化默认预警阈值失败: {}", e))?;
    let defaults = [
        ("warning_days", "60"),
        ("warning_thresholds", default_thresholds_json.as_str()),
        ("alert_popup_enabled", "1"),
        ("alert_popup_frequency", DEFAULT_ALERT_POPUP_FREQUENCY),
        ("alert_popup_interval_hours", "4"),
        ("auto_lock_minutes", "0"),
        ("close_behavior", DEFAULT_CLOSE_BEHAVIOR),
        ("show_tray_icon", "1"),
        ("ui_language", DEFAULT_UI_LANGUAGE),
        ("ui_scale_mode", DEFAULT_UI_SCALE_MODE),
        ("ui_scale", "1.0"),
        ("app_icon_id", "default"),
        ("custom_app_icons", "[]"),
        ("compact_toolbar", "1"),
        ("show_import_button", "0"),
        ("expand_compliance_panel", "0"),
        ("sidebar_nav_config", ""),
        ("keep_admin_session", "1"),
        ("admin_session_days", "7"),
        ("admin_session_active", "0"),
        ("admin_session_expires_at", ""),
        ("app_lock_enabled", "0"),
        ("app_lock_pin_hash", ""),
        ("app_lock_pin_length", "0"),
        ("app_lock_active", "0"),
        ("lock_on_hide", "0"),
        ("lock_on_startup", "0"),
        ("doc_code", "JSSK-MPR-170"),
        ("doc_version", "A"),
        ("doc_title", "监视与测量管理台账"),
        (
            "doc_subtitle",
            "The management record and plan of monitoring and measuring equipment",
        ),
        (
            "weekly_notice",
            "定期核查监视与测量设备校准有效期，确保量值溯源准确可靠",
        ),
        ("auto_check_updates", "1"),
        ("github_repo", ""),
        ("update_proxy_url", ""),
        ("company_logo_path", ""),
        ("admin_title", DEFAULT_ADMIN_TITLE),
        ("admin_avatar_path", ""),
        ("workbench_cache_limit_mb", "1024"),
        ("backup_include_photos", "1"),
        ("backup_include_reports", "1"),
        ("backup_include_settings", "1"),
        ("backup_include_workbench", "0"),
    ];

    for (key, value) in defaults {
        conn.execute(
            "INSERT OR IGNORE INTO app_settings (key, value) VALUES (?1, ?2)",
            params![key, value],
        )
        .map_err(|e| format!("写入默认配置失败: {}", e))?;
    }
    Ok(())
}

/// Ensures no legacy default `admin/admin123` account persists while preserving
/// any genuinely user-initialized admin credentials from earlier versions.
fn migrate_auth_state(conn: &Connection) -> Result<(), String> {
    if get_setting(conn, "account_initialized")?.as_deref() == Some("1") {
        return Ok(());
    }

    let existing_user = get_setting(conn, "admin_username")?.unwrap_or_default();
    let existing_hash = get_setting(conn, "admin_password_hash")?.unwrap_or_default();
    let must_change = get_setting(conn, "must_change_password")?.unwrap_or_default();

    if existing_hash.trim().is_empty() || existing_user.trim().is_empty() {
        return Ok(());
    }

    let is_legacy_default = existing_user.trim() == "admin"
        && must_change == "1"
        && verify_password("admin123", &existing_hash);

    if is_legacy_default {
        conn.execute(
            "DELETE FROM app_settings WHERE key IN ('admin_username', 'admin_password_hash', 'must_change_password', 'account_initialized')",
            [],
        )
        .map_err(|e| format!("清理遗留默认账号失败: {}", e))?;
    } else {
        set_setting(conn, "account_initialized", "1")?;
        set_setting(conn, "must_change_password", "0")?;
    }
    Ok(())
}

pub fn is_account_initialized(conn: &Connection) -> Result<bool, String> {
    let flag = get_setting(conn, "account_initialized")?.unwrap_or_default();
    let user = get_setting(conn, "admin_username")?.unwrap_or_default();
    let hash = get_setting(conn, "admin_password_hash")?.unwrap_or_default();
    Ok(flag == "1" && !user.trim().is_empty() && !hash.trim().is_empty())
}

pub fn get_setting(conn: &Connection, key: &str) -> Result<Option<String>, String> {
    conn.query_row(
        "SELECT value FROM app_settings WHERE key = ?1",
        params![key],
        |row| row.get(0),
    )
    .optional()
    .map_err(|e| format!("读取配置失败: {}", e))
}

pub fn set_setting(conn: &Connection, key: &str, value: &str) -> Result<(), String> {
    conn.execute(
        "INSERT INTO app_settings (key, value) VALUES (?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![key, value],
    )
    .map_err(|e| format!("保存配置失败: {}", e))?;
    Ok(())
}

pub fn load_app_settings(conn: &Connection) -> Result<AppSettings, String> {
    let get_or = |k: &str, d: &str| -> String {
        get_setting(conn, k)
            .ok()
            .flatten()
            .unwrap_or_else(|| d.to_string())
    };
    let warning_thresholds = get_setting(conn, "warning_thresholds")
        .ok()
        .flatten()
        .and_then(|raw| serde_json::from_str::<Vec<WarningThreshold>>(&raw).ok())
        .map(sanitize_warning_thresholds)
        .unwrap_or_else(default_warning_thresholds);
    let max_threshold_days = warning_thresholds
        .iter()
        .map(|t| t.days)
        .max()
        .unwrap_or(60);
    let warning_days = get_or("warning_days", &max_threshold_days.to_string())
        .parse()
        .unwrap_or(max_threshold_days);
    let alert_popup_enabled = get_or("alert_popup_enabled", "1") != "0";
    let alert_popup_frequency =
        sanitize_popup_frequency(&get_or("alert_popup_frequency", DEFAULT_ALERT_POPUP_FREQUENCY));
    let alert_popup_interval_hours = get_or("alert_popup_interval_hours", "4")
        .parse::<i64>()
        .unwrap_or(4)
        .clamp(1, 168);
    let close_behavior = load_close_behavior(conn);
    let show_tray_icon = get_or("show_tray_icon", "1") != "0";
    let ui_language = sanitize_ui_language(&get_or("ui_language", DEFAULT_UI_LANGUAGE));
    let ui_scale_mode = sanitize_ui_scale_mode(&get_or("ui_scale_mode", DEFAULT_UI_SCALE_MODE));
    let ui_scale = get_or("ui_scale", "1.0")
        .parse::<f64>()
        .map(sanitize_ui_scale)
        .unwrap_or(DEFAULT_UI_SCALE);
    let custom_app_icons = load_custom_app_icons(conn);
    let raw_icon_id = get_or("app_icon_id", "default");
    let app_icon_id = if raw_icon_id == "default"
        || raw_icon_id == "obsidian"
        || custom_app_icons.iter().any(|c| c.id == raw_icon_id)
    {
        raw_icon_id
    } else {
        "default".to_string()
    };
    let compact_toolbar = get_or("compact_toolbar", "1") != "0";
    let show_import_button = get_or("show_import_button", "0") == "1";
    let sidebar_nav_config = get_or("sidebar_nav_config", "");
    let keep_admin_session = get_or("keep_admin_session", "1") != "0";
    let admin_session_days = get_or("admin_session_days", &DEFAULT_ADMIN_SESSION_DAYS.to_string())
        .parse::<i64>()
        .map(sanitize_admin_session_days)
        .unwrap_or(DEFAULT_ADMIN_SESSION_DAYS);
    let (app_lock_enabled, app_lock_pin_length) = is_app_lock_configured(conn)?;
    let lock_on_hide = get_or("lock_on_hide", "0") == "1";
    let lock_on_startup = get_or("lock_on_startup", "0") == "1";

    Ok(AppSettings {
        admin_username: get_or("admin_username", ""),
        admin_title: {
            let t = get_or("admin_title", DEFAULT_ADMIN_TITLE);
            if t.trim().is_empty() {
                DEFAULT_ADMIN_TITLE.to_string()
            } else {
                t
            }
        },
        admin_avatar_path: get_or("admin_avatar_path", ""),
        warning_days,
        warning_thresholds,
        alert_popup_enabled,
        alert_popup_frequency,
        alert_popup_interval_hours,
        auto_lock_minutes: get_or("auto_lock_minutes", "0").parse().unwrap_or(0),
        close_behavior,
        show_tray_icon,
        ui_language,
        ui_scale_mode,
        ui_scale,
        app_icon_id,
        custom_app_icons,
        compact_toolbar,
        show_import_button,
        expand_compliance_panel: get_or("expand_compliance_panel", "0") == "1",
        sidebar_nav_config,
        keep_admin_session,
        admin_session_days,
        app_lock_enabled,
        app_lock_pin_length,
        lock_on_hide,
        lock_on_startup,
        doc_code: get_or("doc_code", "JSSK-MPR-170"),
        doc_version: get_or("doc_version", "A"),
        doc_title: get_or("doc_title", "监视与测量管理台账"),
        doc_subtitle: get_or(
            "doc_subtitle",
            "The management record and plan of monitoring and measuring equipment",
        ),
        weekly_notice: get_or(
            "weekly_notice",
            "定期核查监视与测量设备校准有效期，确保量值溯源准确可靠",
        ),
        auto_check_updates: get_or("auto_check_updates", "1") != "0",
        github_repo: {
            let v = get_or("github_repo", "");
            if v.trim().eq_ignore_ascii_case(DEFAULT_GITHUB_REPO) {
                String::new()
            } else {
                v
            }
        },
        update_proxy_url: {
            let v = get_or("update_proxy_url", "");
            let norm_v = v.trim().trim_end_matches('/');
            let norm_def = DEFAULT_UPDATE_PROXY_URL.trim().trim_end_matches('/');
            if norm_v.eq_ignore_ascii_case(norm_def) {
                String::new()
            } else {
                v
            }
        },
        company_logo_path: get_or("company_logo_path", ""),
        workbench_cache_limit_mb: get_or("workbench_cache_limit_mb", "1024")
            .parse::<i64>()
            .unwrap_or(1024)
            .clamp(128, 10240),
        backup_include_photos: get_or("backup_include_photos", "1") != "0",
        backup_include_reports: get_or("backup_include_reports", "1") != "0",
        backup_include_settings: get_or("backup_include_settings", "1") != "0",
        backup_include_workbench: get_or("backup_include_workbench", "0") == "1",
    })
}

pub fn query_instruments(conn: &Connection) -> Result<Vec<Instrument>, String> {
    let sql = "
        SELECT
            i.id, i.category, i.seq_no, i.department, i.name, i.purchase_date,
            i.serial_no, i.model_spec, i.location, i.calibration_type, i.record_type,
            i.last_cal_date, i.cal_cycle_months, i.next_cal_date, i.exempt_calibration,
            i.remark, i.supplier, i.contact_person, i.contact_phone, i.cal_agency,
            i.photo_path, i.created_at, i.updated_at,
            (SELECT COUNT(*) FROM calibration_reports r WHERE r.instrument_id = i.id) AS report_count,
            (SELECT r.id FROM calibration_reports r WHERE r.instrument_id = i.id ORDER BY r.cal_date DESC, r.uploaded_at DESC, r.id DESC LIMIT 1) AS latest_report_id,
            (SELECT r.file_name FROM calibration_reports r WHERE r.instrument_id = i.id ORDER BY r.cal_date DESC, r.uploaded_at DESC, r.id DESC LIMIT 1) AS latest_report_name,
            (SELECT r.file_ext FROM calibration_reports r WHERE r.instrument_id = i.id ORDER BY r.cal_date DESC, r.uploaded_at DESC, r.id DESC LIMIT 1) AS latest_report_ext
        FROM instruments i
        ORDER BY i.category ASC, CASE WHEN i.seq_no > 0 THEN i.seq_no ELSE 999999 END ASC, i.id ASC
    ";

    let mut stmt = conn.prepare(sql).map_err(|e| format!("查询失败: {}", e))?;
    let rows = stmt
        .query_map([], |row| {
            let exempt_int: i64 = row.get(14)?;
            Ok(Instrument {
                id: row.get(0)?,
                category: row.get(1)?,
                seq_no: row.get(2)?,
                department: row.get(3)?,
                name: row.get(4)?,
                purchase_date: row.get(5)?,
                serial_no: row.get(6)?,
                model_spec: row.get(7)?,
                location: row.get(8)?,
                calibration_type: row.get(9)?,
                record_type: row.get(10)?,
                last_cal_date: row.get(11)?,
                cal_cycle_months: row.get(12)?,
                next_cal_date: row.get(13)?,
                exempt_calibration: exempt_int != 0,
                remark: row.get(15)?,
                supplier: row.get(16)?,
                contact_person: row.get(17)?,
                contact_phone: row.get(18)?,
                cal_agency: row.get(19)?,
                photo_path: row.get(20)?,
                created_at: row.get(21)?,
                updated_at: row.get(22)?,
                report_count: row.get(23)?,
                latest_report_id: row.get(24)?,
                latest_report_name: row.get(25)?,
                latest_report_ext: row.get(26)?,
            })
        })
        .map_err(|e| format!("解析数据失败: {}", e))?;

    let mut result = Vec::new();
    for item in rows {
        result.push(item.map_err(|e| format!("读取记录失败: {}", e))?);
    }
    Ok(result)
}

pub fn query_instrument_by_id(conn: &Connection, id: i64) -> Result<Instrument, String> {
    let sql = "
        SELECT
            i.id, i.category, i.seq_no, i.department, i.name, i.purchase_date,
            i.serial_no, i.model_spec, i.location, i.calibration_type, i.record_type,
            i.last_cal_date, i.cal_cycle_months, i.next_cal_date, i.exempt_calibration,
            i.remark, i.supplier, i.contact_person, i.contact_phone, i.cal_agency,
            i.photo_path, i.created_at, i.updated_at,
            (SELECT COUNT(*) FROM calibration_reports r WHERE r.instrument_id = i.id) AS report_count,
            (SELECT r.id FROM calibration_reports r WHERE r.instrument_id = i.id ORDER BY r.cal_date DESC, r.uploaded_at DESC, r.id DESC LIMIT 1) AS latest_report_id,
            (SELECT r.file_name FROM calibration_reports r WHERE r.instrument_id = i.id ORDER BY r.cal_date DESC, r.uploaded_at DESC, r.id DESC LIMIT 1) AS latest_report_name,
            (SELECT r.file_ext FROM calibration_reports r WHERE r.instrument_id = i.id ORDER BY r.cal_date DESC, r.uploaded_at DESC, r.id DESC LIMIT 1) AS latest_report_ext
        FROM instruments i
        WHERE i.id = ?1
    ";
    conn.query_row(sql, params![id], |row| {
        let exempt_int: i64 = row.get(14)?;
        Ok(Instrument {
            id: row.get(0)?,
            category: row.get(1)?,
            seq_no: row.get(2)?,
            department: row.get(3)?,
            name: row.get(4)?,
            purchase_date: row.get(5)?,
            serial_no: row.get(6)?,
            model_spec: row.get(7)?,
            location: row.get(8)?,
            calibration_type: row.get(9)?,
            record_type: row.get(10)?,
            last_cal_date: row.get(11)?,
            cal_cycle_months: row.get(12)?,
            next_cal_date: row.get(13)?,
            exempt_calibration: exempt_int != 0,
            remark: row.get(15)?,
            supplier: row.get(16)?,
            contact_person: row.get(17)?,
            contact_phone: row.get(18)?,
            cal_agency: row.get(19)?,
            photo_path: row.get(20)?,
            created_at: row.get(21)?,
            updated_at: row.get(22)?,
            report_count: row.get(23)?,
            latest_report_id: row.get(24)?,
            latest_report_name: row.get(25)?,
            latest_report_ext: row.get(26)?,
        })
    })
    .map_err(|e| format!("未找到仪器记录: {}", e))
}

pub fn query_reports_for_instrument(
    conn: &Connection,
    instrument_id: i64,
) -> Result<Vec<CalibrationReport>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, instrument_id, file_name, stored_path, file_ext, file_size,
                    cal_date, cal_agency, remark, uploaded_at
             FROM calibration_reports
             WHERE instrument_id = ?1
             ORDER BY cal_date DESC, uploaded_at DESC, id DESC",
        )
        .map_err(|e| format!("查询校验报告失败: {}", e))?;

    let rows = stmt
        .query_map(params![instrument_id], |row| {
            Ok(CalibrationReport {
                id: row.get(0)?,
                instrument_id: row.get(1)?,
                file_name: row.get(2)?,
                stored_path: row.get(3)?,
                file_ext: row.get(4)?,
                file_size: row.get(5)?,
                cal_date: row.get(6)?,
                cal_agency: row.get(7)?,
                remark: row.get(8)?,
                uploaded_at: row.get(9)?,
            })
        })
        .map_err(|e| format!("读取报告列表失败: {}", e))?;

    let mut out = Vec::new();
    for r in rows {
        out.push(r.map_err(|e| format!("解析报告记录失败: {}", e))?);
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_calc_next_cal_date_jssk_rules() {
        assert_eq!(calc_next_cal_date("2026-06-18", 12), "2027-06-17");
        assert_eq!(calc_next_cal_date("2026-03-19", 12), "2027-03-18");
        assert_eq!(calc_next_cal_date("2025-12-25", 12), "2026-12-24");
        assert_eq!(calc_next_cal_date("2026-01-31", 1), "2026-02-27");
        assert_eq!(calc_next_cal_date("", 12), "");
        assert_eq!(calc_next_cal_date("2026-06-18", 0), "");
    }

    #[test]
    fn test_no_default_account_and_legacy_cleanup() {
        use crate::auth::hash_password;
        let root = std::env::temp_dir().join(format!("inst_auth_test_{}", uuid::Uuid::new_v4()));
        let db_path = root.join("ledger.db");

        // 1. Fresh DB must NOT have any default account
        let conn = init_db(&db_path).expect("init_db failed");
        assert!(!is_account_initialized(&conn).unwrap());
        assert_eq!(get_setting(&conn, "admin_username").unwrap(), None);

        // 2. Simulate untouched legacy default admin/admin123 -> cleared on reopen
        let default_hash = hash_password("admin123").unwrap();
        set_setting(&conn, "admin_username", "admin").unwrap();
        set_setting(&conn, "admin_password_hash", &default_hash).unwrap();
        set_setting(&conn, "must_change_password", "1").unwrap();
        drop(conn);

        let conn2 = init_db(&db_path).expect("reopen failed");
        assert!(!is_account_initialized(&conn2).unwrap());
        assert_eq!(get_setting(&conn2, "admin_username").unwrap(), None);

        // 3. Real custom account must persist across reopens
        let custom_hash = hash_password("MySecurePass#99").unwrap();
        set_setting(&conn2, "admin_username", "qa_lead").unwrap();
        set_setting(&conn2, "admin_password_hash", &custom_hash).unwrap();
        set_setting(&conn2, "account_initialized", "1").unwrap();
        drop(conn2);

        let conn3 = init_db(&db_path).expect("reopen 3 failed");
        assert!(is_account_initialized(&conn3).unwrap());
        assert_eq!(
            get_setting(&conn3, "admin_username").unwrap().as_deref(),
            Some("qa_lead")
        );

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn test_default_update_settings_and_override() {
        let root = std::env::temp_dir().join(format!("inst_upd_test_{}", uuid::Uuid::new_v4()));
        let db_path = root.join("ledger.db");

        // Fresh DB leaves custom overrides empty so UI displays built-in defaults as placeholders
        let conn = init_db(&db_path).expect("init_db failed");
        let s1 = load_app_settings(&conn).unwrap();
        assert!(s1.auto_check_updates);
        assert_eq!(s1.github_repo, "");
        assert_eq!(s1.update_proxy_url, "");

        // Legacy untouched default values normalize cleanly to empty overrides
        conn.execute(
            "DELETE FROM app_settings WHERE key = 'auto_check_updates'",
            [],
        )
        .unwrap();
        set_setting(&conn, "github_repo", DEFAULT_GITHUB_REPO).unwrap();
        set_setting(&conn, "update_proxy_url", DEFAULT_UPDATE_PROXY_URL).unwrap();
        let s_legacy = load_app_settings(&conn).unwrap();
        assert!(s_legacy.auto_check_updates);
        assert_eq!(s_legacy.github_repo, "");
        assert_eq!(s_legacy.update_proxy_url, "");

        // Custom overrides must persist across reopen
        set_setting(&conn, "auto_check_updates", "0").unwrap();
        set_setting(&conn, "github_repo", "other/repo").unwrap();
        set_setting(&conn, "update_proxy_url", "https://custom.example.com/").unwrap();
        drop(conn);

        let conn2 = init_db(&db_path).expect("reopen failed");
        let s2 = load_app_settings(&conn2).unwrap();
        assert!(!s2.auto_check_updates);
        assert_eq!(s2.github_repo, "other/repo");
        assert_eq!(s2.update_proxy_url, "https://custom.example.com/");

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn test_warning_thresholds_defaults_and_sanitization() {
        let root = std::env::temp_dir().join(format!("inst_thr_test_{}", uuid::Uuid::new_v4()));
        let db_path = root.join("ledger.db");

        let conn = init_db(&db_path).expect("init_db failed");
        let s1 = load_app_settings(&conn).unwrap();
        assert_eq!(s1.warning_thresholds.len(), 3);
        assert_eq!(s1.warning_thresholds[0].days, 60);
        assert_eq!(s1.warning_thresholds[1].days, 30);
        assert_eq!(s1.warning_thresholds[2].days, 15);
        assert!(s1.alert_popup_enabled);
        assert_eq!(s1.alert_popup_frequency, "every_open");
        assert_eq!(s1.alert_popup_interval_hours, 4);

        // Sanitize unsorted, duplicate, and invalid color thresholds
        let custom = sanitize_warning_thresholds(vec![
            WarningThreshold {
                id: "".to_string(),
                days: 7,
                color: "invalid".to_string(),
                label: "".to_string(),
            },
            WarningThreshold {
                id: "custom-90".to_string(),
                days: 90,
                color: "#8B5CF6".to_string(),
                label: "季度提醒".to_string(),
            },
            WarningThreshold {
                id: "dup-7".to_string(),
                days: 7,
                color: "#ef4444".to_string(),
                label: "重复项".to_string(),
            },
        ]);
        assert_eq!(custom.len(), 2);
        assert_eq!(custom[0].days, 90);
        assert_eq!(custom[0].color, "#8b5cf6");
        assert_eq!(custom[0].label, "季度提醒");
        assert_eq!(custom[1].days, 7);
        assert_eq!(custom[1].label, "7天预警");

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn test_close_behavior_migrates_the_legacy_default_once() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute("CREATE TABLE app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)", [])
            .unwrap();
        set_setting(&conn, "close_behavior", "minimize_to_tray").unwrap();
        migrate_close_behavior(&conn).unwrap();
        assert_eq!(load_close_behavior(&conn), "ask");

        set_setting(&conn, "close_behavior", "minimize_to_tray").unwrap();
        migrate_close_behavior(&conn).unwrap();
        assert_eq!(load_close_behavior(&conn), "minimize_to_tray");

        conn.pragma_update(None, "user_version", 0).unwrap();
        set_setting(&conn, "close_behavior", "exit").unwrap();
        migrate_close_behavior(&conn).unwrap();
        assert_eq!(load_close_behavior(&conn), "exit");
    }

    #[test]
    fn test_window_tray_and_independent_app_lock_defaults() {
        use crate::auth::hash_password;
        let root = std::env::temp_dir().join(format!("inst_lock_test_{}", uuid::Uuid::new_v4()));
        let db_path = root.join("ledger.db");

        let conn = init_db(&db_path).expect("init_db failed");
        let s1 = load_app_settings(&conn).unwrap();
        assert_eq!(s1.close_behavior, "ask");
        assert!(s1.show_tray_icon);
        assert_eq!(s1.ui_language, "system");
        assert_eq!(s1.ui_scale_mode, "auto");
        assert!((s1.ui_scale - 1.0).abs() < 1e-6);
        assert_eq!(s1.app_icon_id, "default");
        assert!(s1.custom_app_icons.is_empty());
        assert!(s1.compact_toolbar);
        assert!(!s1.show_import_button);
        assert!(!s1.expand_compliance_panel);
        assert_eq!(s1.sidebar_nav_config, "");
        assert!(s1.keep_admin_session);
        assert!(!s1.app_lock_enabled);
        assert_eq!(s1.app_lock_pin_length, 0);
        assert!(!s1.lock_on_hide);
        assert!(!s1.lock_on_startup);

        assert_eq!(sanitize_close_behavior("minimize_to_tray"), "minimize_to_tray");
        assert_eq!(sanitize_close_behavior("exit"), "exit");
        assert_eq!(sanitize_close_behavior("bogus"), "ask");
        assert_eq!(sanitize_ui_language("en"), "en");
        assert_eq!(sanitize_ui_language("zh-CN"), "zh-CN");
        assert_eq!(sanitize_ui_language("other"), "system");
        assert_eq!(sanitize_ui_scale_mode("manual"), "manual");
        assert_eq!(sanitize_ui_scale_mode("other"), "auto");
        assert!((sanitize_ui_scale(2.5) - 1.5).abs() < 1e-6);
        assert!((sanitize_ui_scale(0.2) - 0.75).abs() < 1e-6);

        // Enabling app lock without hash must still report not configured
        set_setting(&conn, "app_lock_enabled", "1").unwrap();
        assert_eq!(is_app_lock_configured(&conn).unwrap(), (false, 0));

        // Setting a valid PIN hash + length activates app lock
        let pin_hash = hash_password("2580").unwrap();
        set_setting(&conn, "app_lock_pin_hash", &pin_hash).unwrap();
        set_setting(&conn, "app_lock_pin_length", "4").unwrap();
        assert_eq!(is_app_lock_configured(&conn).unwrap(), (true, 4));
        let s2 = load_app_settings(&conn).unwrap();
        assert!(s2.app_lock_enabled);
        assert_eq!(s2.app_lock_pin_length, 4);
        assert_eq!(s2.admin_session_days, DEFAULT_ADMIN_SESSION_DAYS);
        assert_eq!(s2.admin_title, DEFAULT_ADMIN_TITLE);
        assert_eq!(s2.admin_avatar_path, "");

        set_setting(&conn, "expand_compliance_panel", "1").unwrap();
        drop(conn);
        let conn = init_db(&db_path).expect("reopen failed");
        assert!(load_app_settings(&conn).unwrap().expand_compliance_panel);

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn test_timed_admin_session_restore_and_expiry() {
        use crate::auth::hash_password;
        let root = std::env::temp_dir().join(format!("inst_sess_test_{}", uuid::Uuid::new_v4()));
        let db_path = root.join("ledger.db");

        let conn = init_db(&db_path).expect("init_db failed");
        let hash = hash_password("SecurePass#1").unwrap();
        set_setting(&conn, "admin_username", "qa").unwrap();
        set_setting(&conn, "admin_password_hash", &hash).unwrap();
        set_setting(&conn, "account_initialized", "1").unwrap();
        set_setting(&conn, "keep_admin_session", "1").unwrap();

        // 1. Legacy active session without expiry migrates cleanly to 7 days
        set_setting(&conn, "admin_session_active", "1").unwrap();
        set_setting(&conn, "admin_session_expires_at", "").unwrap();
        let (restored, exp) = resolve_startup_admin_session(&conn).unwrap();
        assert!(restored);
        assert!(exp.is_some());
        assert!(exp.unwrap() > Utc::now() + Duration::days(6));

        // 2. Expired timestamp revokes and clears DB flags
        let past = (Utc::now() - Duration::hours(2)).to_rfc3339();
        set_setting(&conn, "admin_session_active", "1").unwrap();
        set_setting(&conn, "admin_session_expires_at", &past).unwrap();
        let (restored2, exp2) = resolve_startup_admin_session(&conn).unwrap();
        assert!(!restored2);
        assert!(exp2.is_none());
        assert_eq!(
            get_setting(&conn, "admin_session_active").unwrap().as_deref(),
            Some("0")
        );

        // 3. Valid future timestamp restores session
        let future = (Utc::now() + Duration::days(15)).to_rfc3339();
        set_setting(&conn, "admin_session_active", "1").unwrap();
        set_setting(&conn, "admin_session_expires_at", &future).unwrap();
        let (restored3, exp3) = resolve_startup_admin_session(&conn).unwrap();
        assert!(restored3);
        assert!(exp3.is_some());

        let _ = std::fs::remove_dir_all(&root);
    }
}
