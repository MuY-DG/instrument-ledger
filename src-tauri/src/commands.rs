use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration as StdDuration, Instant, SystemTime, UNIX_EPOCH};

use base64::Engine;
use chrono::{Duration, Utc};
use futures_util::{SinkExt, StreamExt};
use rusqlite::{params, Connection};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_opener::OpenerExt;
use tokio_tungstenite::tungstenite::Message as WsMessage;

use crate::app_icon::{apply_app_icon_by_id, DEFAULT_APP_ICON_ID, OBSIDIAN_APP_ICON_ID};
use crate::auth::{hash_password, validate_pin, verify_password, SessionState};
use crate::backup::{
    create_backup_with_scope, get_backup_scope_options, reset_app_data_with_backup, restore_backup,
};
use crate::db::{
    calc_next_cal_date, get_setting, is_account_initialized, is_app_lock_configured,
    load_app_settings, load_custom_app_icons, now_iso, query_instrument_by_id, query_instruments,
    query_reports_for_instrument, sanitize_admin_session_days, sanitize_close_behavior,
    sanitize_popup_frequency, sanitize_ui_language, sanitize_ui_scale, sanitize_ui_scale_mode,
    sanitize_warning_thresholds, set_setting, DEFAULT_ADMIN_SESSION_DAYS, DEFAULT_ADMIN_TITLE,
    DEFAULT_GITHUB_REPO,
};
use crate::models::{
    AddReportInput, AppSettings, AppearancePreferencesInput, AuthStatus, BackupResult,
    BatchOperationResult, BatchUpdateInstrumentsInput, CalibrationReport, CustomAppIcon,
    DataDirInfo, ImportResult, Instrument, InstrumentInput, ReleaseHistoryItem, ResetAppResult,
    RestoreResult, SaveSyncConfigInput, SettingsUpdateInput, SyncActionResult, SyncConfigView,
    SyncProgressEvent, SyncStatusResult, SyncTestResult, TestSyncConfigInput, TotpRecoveryCodesResult,
    TotpSetupInfo, UpdateCheckResult,
};
use crate::ocr_models::{
    cancel_ocr_model_download, delete_ocr_model, download_ocr_model, list_ocr_models,
    read_ocr_model_file, OcrModelInfo,
};
use crate::remote_lock::{self, RemoteLockStatus};
use crate::totp;
use crate::storage::{
    dir_total_size, mime_from_ext, remove_stored_file, resolve_stored_path,
    save_app_icon_from_base64, save_image_from_base64, save_image_from_path,
    save_report_from_base64, save_report_from_path,
};
use crate::{apply_tray_visibility, refresh_tray_language};
use crate::sync_engine::{
    apply_pulled_snapshot_locally_with_scope, apply_sync_config_update,
    build_clean_sync_db_snapshot_with_scope, check_remote_sync_status,
    compute_local_ledger_summary_with_scope, download_pull_payload, execute_push, load_sync_config,
    resolve_test_config, save_sync_config_file, test_s3_sync_connection,
};
use crate::updater::{
    check_github_release, download_and_install_update, fetch_github_release_history, PendingUpdate,
};
use crate::workbench_store::{
    clear_all_pdf_drafts, delete_pdf_draft, enforce_pdf_cache_limit,
    get_workbench_cache_limit_mb, get_workbench_cache_stats, list_pdf_drafts, read_pdf_draft_meta,
    read_pdf_source_bytes, read_pdf_workspace_state, save_pdf_markers, save_pdf_source,
    set_workbench_cache_limit_and_prune, write_pdf_workspace_state, SavePdfMarkersInput,
    SavePdfSourceMeta, WorkbenchCachePruneResult, WorkbenchCacheStats, WorkbenchPdfDraftMeta,
    WorkbenchPdfPage, WorkbenchPdfSaveResult, WorkbenchPdfWorkspaceState,
};

pub struct AppState {
    pub db: Mutex<Connection>,
    pub session: Mutex<SessionState>,
    pub remote_lock: Mutex<RemoteLockStatus>,
    pub device_id: String,
    pub app_version: String,
    pub remote_lock_last_attempt_ms: AtomicU64,
    pub remote_lock_in_flight: AtomicBool,
    pub remote_lock_resync_pending: AtomicBool,
    pub remote_lock_state_ack_pending: AtomicBool,
    pub remote_lock_ws_connected: AtomicBool,
    pub pending_update: Mutex<Option<PendingUpdate>>,
    pub allow_exit: AtomicBool,
    pub sync_in_flight: AtomicBool,
    pub data_dir: PathBuf,
    pub db_path: PathBuf,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Base64FilePayload {
    pub mime: String,
    pub base64: String,
    pub file_name: String,
    pub size: usize,
}

fn current_epoch_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn emit_remote_lock_status(app: &AppHandle, status: &RemoteLockStatus) {
    let _ = app.emit("remote-lock-status-changed", status);
}

fn refresh_cached_remote_lock_from_db(state: &AppState) -> Result<RemoteLockStatus, String> {
    let mut status = {
        let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
        remote_lock::evaluate_from_db(&conn, &state.data_dir, &state.device_id, &state.app_version)?
    };
    status.realtime_connected = state.remote_lock_ws_connected.load(Ordering::SeqCst);
    if let Ok(mut guard) = state.remote_lock.lock() {
        *guard = status.clone();
    }
    Ok(status)
}

fn check_remote_lock_access(state: &State<'_, AppState>, allow_updater: bool) -> Result<(), String> {
    if !remote_lock::is_configured() {
        return Ok(());
    }
    let status = refresh_cached_remote_lock_from_db(state.inner())?;
    if status.is_blocking {
        if allow_updater && status.allow_updater_only() {
            return Ok(());
        }
        return Err(status.blocking_error_message());
    }
    Ok(())
}

fn check_remote_lock_write_allowed(state: &State<'_, AppState>) -> Result<(), String> {
    if !remote_lock::is_configured() {
        return Ok(());
    }
    let status = refresh_cached_remote_lock_from_db(state.inner())?;
    if status.is_blocking {
        return Err(status.blocking_error_message());
    }
    if status.is_readonly {
        return Err(status.readonly_error_message());
    }
    Ok(())
}

fn check_mandatory_unlocked(state: &State<'_, AppState>) -> Result<(), String> {
    check_remote_lock_access(state, false)?;
    let session = state.session.lock().map_err(|_| "状态锁异常".to_string())?;
    if session.mandatory_totp_required {
        return Err("请先完成动态口令验证解锁后再访问应用".to_string());
    }
    Ok(())
}

fn check_mandatory_unlocked_allow_updater(state: &State<'_, AppState>) -> Result<(), String> {
    check_remote_lock_access(state, true)?;
    let session = state.session.lock().map_err(|_| "状态锁异常".to_string())?;
    if session.mandatory_totp_required {
        return Err("请先完成动态口令验证解锁后再访问应用".to_string());
    }
    Ok(())
}

fn check_unlocked(state: &State<'_, AppState>) -> Result<(), String> {
    check_remote_lock_access(state, false)?;
    let session = state.session.lock().map_err(|_| "状态锁异常".to_string())?;
    if session.mandatory_totp_required {
        return Err("请先完成动态口令验证解锁后再访问应用".to_string());
    }
    if session.is_locked {
        return Err("应用当前处于锁屏保护状态".to_string());
    }
    Ok(())
}

fn check_admin_internal(state: &State<'_, AppState>, allow_readonly: bool) -> Result<(), String> {
    if allow_readonly {
        check_remote_lock_access(state, false)?;
    } else {
        check_remote_lock_write_allowed(state)?;
    }
    let mut session = state.session.lock().map_err(|_| "状态锁异常".to_string())?;
    if session.check_and_expire() {
        if let Ok(conn) = state.db.lock() {
            let _ = set_setting(&conn, "admin_session_active", "0");
            let _ = set_setting(&conn, "admin_session_expires_at", "");
        }
        return Err("管理员登录已过期，请重新登录".to_string());
    }
    session.require_admin()
}

fn check_admin(state: &State<'_, AppState>) -> Result<(), String> {
    check_admin_internal(state, false)
}

fn check_admin_readonly_ok(state: &State<'_, AppState>) -> Result<(), String> {
    check_admin_internal(state, true)
}

pub fn build_auth_status(conn: &Connection, session: &SessionState) -> Result<AuthStatus, String> {
    let initialized = is_account_initialized(conn)?;
    let auth_locked_until = totp::locked_until(conn)?.map(|d| d.to_rfc3339());

    if session.mandatory_totp_required {
        return Ok(AuthStatus {
            is_initialized: initialized,
            is_admin: false,
            username: String::new(),
            is_locked: false,
            app_lock_enabled: false,
            app_lock_pin_length: 0,
            admin_session_expires_at: None,
            totp_enabled: true,
            recovery_codes_remaining: 0,
            totp_key_storage: "file".to_string(),
            auth_locked_until,
            mandatory_totp_required: true,
        });
    }

    let username = if initialized {
        get_setting(conn, "admin_username")?.unwrap_or_default()
    } else {
        String::new()
    };
    let (app_lock_enabled, app_lock_pin_length) = if initialized {
        is_app_lock_configured(conn)?
    } else {
        (false, 0)
    };
    let is_admin = initialized && session.is_admin;
    let totp_enabled = initialized && totp::is_totp_enabled(conn)?;
    let recovery_codes_remaining = if totp_enabled {
        totp::load_recovery_hashes(conn)?.len()
    } else {
        0
    };
    let totp_key_storage = if totp_enabled {
        get_setting(conn, "totp_key_storage")?.unwrap_or_default()
    } else {
        String::new()
    };

    Ok(AuthStatus {
        is_initialized: initialized,
        is_admin,
        username,
        is_locked: initialized && app_lock_enabled && session.is_locked,
        app_lock_enabled,
        app_lock_pin_length,
        admin_session_expires_at: if is_admin {
            session.admin_expires_at.map(|dt| dt.to_rfc3339())
        } else {
            None
        },
        totp_enabled,
        recovery_codes_remaining,
        totp_key_storage,
        auth_locked_until,
        mandatory_totp_required: false,
    })
}

fn emit_auth_status(app: &AppHandle, status: &AuthStatus) {
    let _ = app.emit("auth-status-changed", status);
}

pub fn show_main_window(app: &AppHandle) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let state = app.state::<AppState>();
    let expired_status = (|| -> Option<AuthStatus> {
        let mut session = state.session.lock().ok()?;
        if !session.check_and_expire() {
            return None;
        }
        let conn = state.db.lock().ok()?;
        let _ = set_setting(&conn, "admin_session_active", "0");
        let _ = set_setting(&conn, "admin_session_expires_at", "");
        build_auth_status(&conn, &session).ok()
    })();
    if let Some(status) = expired_status {
        emit_auth_status(app, &status);
    }

    if window.is_minimized().unwrap_or(false) {
        let _ = window.unminimize();
    }
    let _ = window.show();
    let _ = window.set_focus();
    let _ = window.emit("window-shown", ());

    let show_tray_icon = state.db.lock().ok().is_none_or(|conn| {
        get_setting(&conn, "show_tray_icon").ok().flatten().as_deref() != Some("0")
    });
    apply_tray_visibility(app, show_tray_icon);
    trigger_remote_lock_check_debounced(app, 15);
}

pub fn hide_main_window_and_maybe_lock(app: &AppHandle) {
    let state = app.state::<AppState>();
    let maybe_locked_status = (|| -> Option<AuthStatus> {
        let mut session = state.session.lock().ok()?;
        if session.mandatory_totp_required {
            return None;
        }
        let conn = state.db.lock().ok()?;
        let initialized = is_account_initialized(&conn).ok()?;
        if !initialized {
            return None;
        }
        let (app_lock_enabled, _) = is_app_lock_configured(&conn).ok()?;
        let lock_on_hide = get_setting(&conn, "lock_on_hide").ok()?.as_deref() == Some("1");
        if app_lock_enabled && lock_on_hide {
            session.is_locked = true;
            let _ = set_setting(&conn, "app_lock_active", "1");
            return build_auth_status(&conn, &session).ok();
        }
        None
    })();

    if let Some(status) = maybe_locked_status {
        emit_auth_status(app, &status);
    }

    if let Some(window) = app.get_webview_window("main") {
        apply_tray_visibility(app, true);
        let _ = window.hide();
    }
}

pub fn lock_app_from_tray(app: &AppHandle) {
    let state = app.state::<AppState>();
    if state
        .session
        .lock()
        .is_ok_and(|s| s.mandatory_totp_required)
        || state
            .remote_lock
            .lock()
            .is_ok_and(|r| r.is_blocking)
    {
        show_main_window(app);
        return;
    }
    let result = (|| -> Result<Option<AuthStatus>, String> {
        let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
        if !is_account_initialized(&conn)? {
            return Ok(None);
        }
        let (app_lock_enabled, _) = is_app_lock_configured(&conn)?;
        if !app_lock_enabled {
            return Ok(None);
        }
        let mut session = state.session.lock().map_err(|_| "状态锁异常".to_string())?;
        session.is_locked = true;
        set_setting(&conn, "app_lock_active", "1")?;
        let status = build_auth_status(&conn, &session)?;
        Ok(Some(status))
    })();

    match result {
        Ok(Some(status)) => {
            emit_auth_status(app, &status);
        }
        _ => {
            show_main_window(app);
            let _ = app.emit("open-app-lock-setup", ());
        }
    }
}

// ---------------- Remote Lock & Signed Lease ----------------

struct RemoteLockFlightGuard<'a>(&'a AtomicBool);

impl Drop for RemoteLockFlightGuard<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

pub async fn run_remote_lock_checkin(app: &AppHandle, manual: bool) -> Result<RemoteLockStatus, String> {
    let state = app.state::<AppState>();
    if !remote_lock::is_configured() {
        let status = RemoteLockStatus::unconfigured(
            state.device_id.clone(),
            state.app_version.clone(),
        );
        return Ok(status);
    }

    if state
        .remote_lock_in_flight
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        state.remote_lock_resync_pending.store(true, Ordering::SeqCst);
        return refresh_cached_remote_lock_from_db(state.inner());
    }
    let _guard = RemoteLockFlightGuard(&state.remote_lock_in_flight);
    let builtin_endpoints = remote_lock::configured_endpoints();
    if builtin_endpoints.is_empty() {
        return Err("未配置远程锁服务端点".to_string());
    }
    let pubkey = remote_lock::configured_public_key()
        .ok_or_else(|| "未配置远程锁验证公钥".to_string())?;
    let bootstrap_url = remote_lock::configured_bootstrap_url();
    let device_id = state.device_id.clone();
    let app_version = state.app_version.clone();
    let device_name = remote_lock::detect_device_name();

    let mut is_manual = manual;
    loop {
        state.remote_lock_resync_pending.store(false, Ordering::SeqCst);
        state
            .remote_lock_last_attempt_ms
            .store(current_epoch_millis(), Ordering::SeqCst);

    let (candidates, highest_bootstrap_rev, custom_proxy, pre_snapshot) = {
        let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
        let record = remote_lock::load_local_record(&conn, &state.data_dir, &device_id)?;
        let now_pre = Utc::now().timestamp();
        let pre_status = remote_lock::evaluate_status(
            true,
            &device_id,
            &app_version,
            &record,
            now_pre,
            remote_lock::remote_lock_totp_secret().is_some(),
            remote_lock::default_grace_hours(),
        );
        let snap = remote_lock::build_client_state_snapshot(&record, &pre_status);
        let candidates = remote_lock::resolve_candidate_endpoints(&record, &builtin_endpoints);
        let proxy = get_setting(&conn, "update_proxy_url")?.unwrap_or_default();
        (candidates, record.highest_bootstrap_revision, proxy, snap)
    };

    let fetched = remote_lock::fetch_signed_policy_with_failover(
        &candidates,
        bootstrap_url,
        &custom_proxy,
        highest_bootstrap_rev,
        pubkey,
        &device_id,
        &app_version,
        &device_name,
        Some(&pre_snapshot),
    )
    .await;

    let ws_connected = state.remote_lock_ws_connected.load(Ordering::SeqCst);
    let now_utc = Utc::now().timestamp();
    let (next_status, err_to_return, ack_target) = {
        let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
        let mut record = remote_lock::load_local_record(&conn, &state.data_dir, &device_id)?;
        match fetched {
            Ok(outcome) => {
                if let Some(bootstrap) = outcome.updated_bootstrap {
                    let _ = remote_lock::apply_verified_bootstrap(&mut record, bootstrap, now_utc);
                }
                match remote_lock::apply_verified_policy(&mut record, outcome.payload, now_utc) {
                    Ok(()) => {
                        let win_ep = outcome.winning_endpoint.clone();
                        record.last_working_endpoint = Some(outcome.winning_endpoint);
                        remote_lock::save_local_record(&conn, &state.data_dir, &device_id, &record)?;
                        let mut st = remote_lock::evaluate_status(
                            true,
                            &device_id,
                            &app_version,
                            &record,
                            now_utc,
                            remote_lock::remote_lock_totp_secret().is_some(),
                            remote_lock::default_grace_hours(),
                        );
                        st.realtime_connected = ws_connected;
                        let post_snap = remote_lock::build_client_state_snapshot(&record, &st);
                        let ack = if post_snap.differs_materially(&pre_snapshot) {
                            let mut ack_endpoints = vec![win_ep];
                            for ep in remote_lock::resolve_candidate_endpoints(
                                &record,
                                &builtin_endpoints,
                            ) {
                                if !ack_endpoints.contains(&ep) {
                                    ack_endpoints.push(ep);
                                }
                            }
                            Some((ack_endpoints, post_snap))
                        } else {
                            None
                        };
                        (st, None, ack)
                    }
                    Err(apply_err) => {
                        record.last_sync_error = Some(apply_err.clone());
                        let _ = remote_lock::save_local_record(
                            &conn,
                            &state.data_dir,
                            &device_id,
                            &record,
                        );
                        let mut st = remote_lock::evaluate_status(
                            true,
                            &device_id,
                            &app_version,
                            &record,
                            now_utc,
                            remote_lock::remote_lock_totp_secret().is_some(),
                            remote_lock::default_grace_hours(),
                        );
                        st.realtime_connected = ws_connected;
                        (st, Some(apply_err), None)
                    }
                }
            }
            Err(net_err) => {
                remote_lock::advance_clock_watermark(&mut record, now_utc);
                record.last_sync_error = Some(net_err.clone());
                let _ = remote_lock::save_local_record(&conn, &state.data_dir, &device_id, &record);
                let mut st = remote_lock::evaluate_status(
                    true,
                    &device_id,
                    &app_version,
                    &record,
                    now_utc,
                    remote_lock::remote_lock_totp_secret().is_some(),
                    remote_lock::default_grace_hours(),
                );
                st.realtime_connected = ws_connected;
                (st, Some(net_err), None)
            }
        }
    };

    if let Ok(mut guard) = state.remote_lock.lock() {
        *guard = next_status.clone();
    }
    emit_remote_lock_status(app, &next_status);

        let will_resync = err_to_return.is_none()
            && state.remote_lock_resync_pending.load(Ordering::SeqCst);

        // Immediately acknowledge post-transition client state to backend so `/admin`
        // reflects the exact applied lock/unlock state in < 1 second, with automatic
        // retries & monitor-loop fallback if transient network jitter drops the ACK.
        if !will_resync {
            if let Some((ack_endpoints, ack_snap)) = ack_target {
                state.remote_lock_state_ack_pending.store(false, Ordering::SeqCst);
                let dev_id = device_id.clone();
                let ack_app = app.clone();
                tauri::async_runtime::spawn(async move {
                    let ok = remote_lock::report_client_state_with_retry(
                        &ack_endpoints,
                        &dev_id,
                        &ack_snap,
                    )
                    .await;
                    if !ok {
                        ack_app
                            .state::<AppState>()
                            .remote_lock_state_ack_pending
                            .store(true, Ordering::SeqCst);
                    }
                });
            } else if err_to_return.is_none() {
                // Check-in succeeded and material state already matched what `/api/v1/checkin` reported.
                state.remote_lock_state_ack_pending.store(false, Ordering::SeqCst);
            }
        }

        if will_resync {
            is_manual = false;
            continue;
        }
        state.remote_lock_resync_pending.store(false, Ordering::SeqCst);

        if is_manual {
            if let Some(err) = err_to_return {
                return Err(err);
            }
        }
        return Ok(next_status);
    }
}

fn set_ws_connected_and_emit(app: &AppHandle, connected: bool) {
    let state = app.state::<AppState>();
    let prev = state.remote_lock_ws_connected.swap(connected, Ordering::SeqCst);
    if prev != connected {
        if let Ok(mut guard) = state.remote_lock.lock() {
            guard.realtime_connected = connected;
            let snap = guard.clone();
            drop(guard);
            emit_remote_lock_status(app, &snap);
        }
    }
}

fn spawn_remote_lock_ws_listener(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let _ = rustls::crypto::ring::default_provider().install_default();
        let mut backoff_secs: u64 = 2;
        let mut had_disconnected = false;
        let mut endpoint_cursor: usize = 0;
        let mut last_primary_ep = String::new();

        loop {
            let (ws_url, device_id) = {
                let state = app.state::<AppState>();
                let builtin = remote_lock::configured_endpoints();
                let candidates = state
                    .db
                    .lock()
                    .ok()
                    .and_then(|conn| {
                        remote_lock::load_local_record(&conn, &state.data_dir, &state.device_id)
                            .ok()
                    })
                    .map(|rec| remote_lock::resolve_candidate_endpoints(&rec, &builtin))
                    .unwrap_or(builtin);
                let primary = candidates.first().cloned().unwrap_or_default();
                if primary != last_primary_ep {
                    last_primary_ep = primary;
                    endpoint_cursor = 0;
                }
                let ep = if candidates.is_empty() {
                    String::new()
                } else {
                    candidates[endpoint_cursor % candidates.len()].clone()
                };
                let url = if ep.is_empty() {
                    Err("无可用端点".to_string())
                } else {
                    remote_lock::build_device_ws_url(&ep, &state.device_id)
                };
                (url, state.device_id.clone())
            };

            let Ok(url) = ws_url else {
                tokio::time::sleep(StdDuration::from_secs(15)).await;
                continue;
            };

            let connect_res = tokio::time::timeout(
                StdDuration::from_secs(10),
                tokio_tungstenite::connect_async(&url),
            )
            .await;

            match connect_res {
                Ok(Ok((ws_stream, _))) => {
                    backoff_secs = 2;
                    endpoint_cursor = 0;
                    set_ws_connected_and_emit(&app, true);

                    // After reconnecting from an outage/sleep, sync immediately to catch missed
                    // policy edits and flush any offline TOTP unlocks.
                    if had_disconnected {
                        let sync_app = app.clone();
                        tauri::async_runtime::spawn(async move {
                            let _ = run_remote_lock_checkin(&sync_app, false).await;
                        });
                    }

                    let (mut writer, mut reader) = ws_stream.split();
                    let mut ping_ticker = tokio::time::interval(StdDuration::from_secs(45));
                    ping_ticker.tick().await; // skip immediate first tick
                    let mut last_rx = Instant::now();

                    loop {
                        tokio::select! {
                            _ = ping_ticker.tick() => {
                                if last_rx.elapsed() > StdDuration::from_secs(110) {
                                    break;
                                }
                                if writer.send(WsMessage::Text("ping".into())).await.is_err() {
                                    break;
                                }
                            }
                            next_msg = reader.next() => {
                                match next_msg {
                                    Some(Ok(WsMessage::Text(txt))) => {
                                        last_rx = Instant::now();
                                        let trimmed = txt.trim();
                                        if trimmed == "pong" {
                                            continue;
                                        }
                                        if remote_lock::is_ws_sync_message(trimmed) {
                                            let sync_app = app.clone();
                                            tauri::async_runtime::spawn(async move {
                                                let _ = run_remote_lock_checkin(&sync_app, false).await;
                                            });
                                        }
                                    }
                                    Some(Ok(WsMessage::Ping(payload))) => {
                                        last_rx = Instant::now();
                                        let _ = writer.send(WsMessage::Pong(payload)).await;
                                    }
                                    Some(Ok(WsMessage::Pong(_))) => {
                                        last_rx = Instant::now();
                                    }
                                    Some(Ok(WsMessage::Close(_))) | Some(Err(_)) | None => {
                                        break;
                                    }
                                    _ => {}
                                }
                            }
                        }
                    }

                    had_disconnected = true;
                    set_ws_connected_and_emit(&app, false);
                }
                _ => {
                    let _ = &device_id;
                    endpoint_cursor = endpoint_cursor.wrapping_add(1);
                    had_disconnected = true;
                    set_ws_connected_and_emit(&app, false);
                }
            }

            tokio::time::sleep(StdDuration::from_secs(backoff_secs)).await;
            backoff_secs = (backoff_secs * 2).min(30);
        }
    });
}

const WS_CONNECTED_FOCUS_DEBOUNCE_SECS: u64 = 300;
const WS_CONNECTED_POLL_INTERVAL_SECS: u64 = 1800;
const LEASE_RENEWAL_URGENT_THRESHOLD_SECS: i64 = 1800;

fn effective_focus_debounce_secs(
    min_gap_secs: u64,
    ws_live: bool,
    is_blocking: bool,
    has_sync_error: bool,
    lease_remaining_seconds: Option<i64>,
) -> u64 {
    if min_gap_secs == 0 {
        return 0;
    }
    let lease_healthy =
        lease_remaining_seconds.is_none_or(|rem| rem > LEASE_RENEWAL_URGENT_THRESHOLD_SECS);
    if ws_live && !is_blocking && !has_sync_error && lease_healthy {
        min_gap_secs.max(WS_CONNECTED_FOCUS_DEBOUNCE_SECS)
    } else {
        min_gap_secs
    }
}

fn effective_remote_lock_poll_secs(
    configured_poll_secs: u64,
    ws_live: bool,
    has_sync_error: bool,
    lease_remaining_seconds: Option<i64>,
) -> u64 {
    let configured = configured_poll_secs.clamp(15, 3600);
    let lease_healthy =
        lease_remaining_seconds.is_none_or(|rem| rem > LEASE_RENEWAL_URGENT_THRESHOLD_SECS);
    if ws_live && !has_sync_error && lease_healthy {
        configured.max(WS_CONNECTED_POLL_INTERVAL_SECS)
    } else {
        configured
    }
}

pub fn trigger_remote_lock_check_debounced(app: &AppHandle, min_gap_secs: u64) {
    if !remote_lock::is_configured() {
        return;
    }
    let state = app.state::<AppState>();
    let ws_live = state.remote_lock_ws_connected.load(Ordering::SeqCst);
    let (is_blocking, has_sync_error, lease_remaining_seconds) = state
        .remote_lock
        .lock()
        .map(|s| {
            (
                s.is_blocking,
                s.last_sync_error.is_some(),
                s.lease_remaining_seconds,
            )
        })
        .unwrap_or((false, false, None));
    let effective_gap_secs = effective_focus_debounce_secs(
        min_gap_secs,
        ws_live,
        is_blocking,
        has_sync_error,
        lease_remaining_seconds,
    );
    let last_ms = state.remote_lock_last_attempt_ms.load(Ordering::SeqCst);
    let now_ms = current_epoch_millis();
    if effective_gap_secs > 0
        && last_ms > 0
        && now_ms.saturating_sub(last_ms) < effective_gap_secs * 1000
    {
        return;
    }
    let app_cloned = app.clone();
    tauri::async_runtime::spawn(async move {
        let _ = run_remote_lock_checkin(&app_cloned, false).await;
    });
}

pub fn spawn_remote_lock_monitor(app: AppHandle) {
    if !remote_lock::is_configured() {
        return;
    }

    // Start low-cost WebSocket Hibernation real-time listener (< 1s push notifications).
    spawn_remote_lock_ws_listener(app.clone());

    std::thread::spawn(move || {
        // Immediate check-in on startup so newly installed devices activate without waiting
        // and freshly locked devices react immediately.
        let initial_app = app.clone();
        tauri::async_runtime::spawn(async move {
            let _ = run_remote_lock_checkin(&initial_app, false).await;
        });

        loop {
            std::thread::sleep(StdDuration::from_secs(30));

            let state = app.state::<AppState>();
            let prev_snapshot = state.remote_lock.lock().ok().map(|s| {
                (
                    s.effective_state.clone(),
                    s.policy_epoch,
                    s.is_blocking,
                    s.is_readonly,
                    s.poll_interval_seconds,
                )
            });

            // Offline lease expiry & clock rollback check every 30s even with no internet.
            if let Ok(local_status) = refresh_cached_remote_lock_from_db(state.inner()) {
                let changed = prev_snapshot.as_ref().is_none_or(|p| {
                    p.0 != local_status.effective_state
                        || p.1 != local_status.policy_epoch
                        || p.2 != local_status.is_blocking
                        || p.3 != local_status.is_readonly
                });
                if changed {
                    emit_remote_lock_status(&app, &local_status);
                    state
                        .remote_lock_state_ack_pending
                        .store(true, Ordering::SeqCst);
                }

                // When real-time WebSocket is connected and healthy, relax periodic HTTP
                // check-ins to 30 min (safely below the 1h minimum lease TTL); otherwise
                // fall back to the server-configured poll interval seamlessly.
                let ws_live = state.remote_lock_ws_connected.load(Ordering::SeqCst);
                let effective_poll_secs = effective_remote_lock_poll_secs(
                    local_status.poll_interval_seconds,
                    ws_live,
                    local_status.last_sync_error.is_some(),
                    local_status.lease_remaining_seconds,
                );

                let last_ms = state.remote_lock_last_attempt_ms.load(Ordering::SeqCst);
                let elapsed_ms = current_epoch_millis().saturating_sub(last_ms);
                if last_ms == 0 || elapsed_ms >= effective_poll_secs * 1000 {
                    let tick_app = app.clone();
                    tauri::async_runtime::spawn(async move {
                        let _ = run_remote_lock_checkin(&tick_app, false).await;
                    });
                } else if !state.remote_lock_in_flight.load(Ordering::SeqCst)
                    && state.remote_lock_state_ack_pending.swap(false, Ordering::SeqCst)
                {
                    let flush_payload = state.db.lock().ok().and_then(|conn| {
                        let rec = remote_lock::load_local_record(
                            &conn,
                            &state.data_dir,
                            &state.device_id,
                        )
                        .ok()?;
                        let snap = remote_lock::build_client_state_snapshot(&rec, &local_status);
                        let eps = remote_lock::resolve_candidate_endpoints(
                            &rec,
                            &remote_lock::configured_endpoints(),
                        );
                        Some((eps, state.device_id.clone(), snap))
                    });
                    if let Some((eps, dev_id, snap)) = flush_payload {
                        let flush_app = app.clone();
                        tauri::async_runtime::spawn(async move {
                            let mut ok = false;
                            for ep in &eps {
                                if remote_lock::report_client_state(ep, &dev_id, &snap)
                                    .await
                                    .is_ok()
                                {
                                    ok = true;
                                    break;
                                }
                            }
                            if !ok {
                                flush_app
                                    .state::<AppState>()
                                    .remote_lock_state_ack_pending
                                    .store(true, Ordering::SeqCst);
                            }
                        });
                    }
                }
            }
        }
    });
}

#[tauri::command]
pub fn get_remote_lock_status(state: State<'_, AppState>) -> Result<RemoteLockStatus, String> {
    refresh_cached_remote_lock_from_db(state.inner())
}

#[tauri::command]
pub async fn refresh_remote_lock_status(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<RemoteLockStatus, String> {
    let _ = &state;
    run_remote_lock_checkin(&app, true).await
}

#[tauri::command]
pub async fn unlock_remote_lock_with_totp(
    app: AppHandle,
    state: State<'_, AppState>,
    code: String,
) -> Result<RemoteLockStatus, String> {
    if !remote_lock::is_configured() {
        return refresh_cached_remote_lock_from_db(state.inner());
    }
    let Some((secret, shared_with_mandatory)) = remote_lock::remote_lock_totp_secret() else {
        return Err("当前安装包未内置管理员动态口令密钥，请联网等待远端解封".to_string());
    };

    let (current_status, last_step) = {
        let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
        totp::throttle_check(&conn)?;
        let st = remote_lock::evaluate_from_db(
            &conn,
            &state.data_dir,
            &state.device_id,
            &state.app_version,
        )?;
        if !st.can_unlock_with_totp {
            return Err(match st.effective_state.as_str() {
                "hard_remote" | "hard_dual" => {
                    "当前为远端硬锁状态，无法通过动态口令解锁，请联系管理员后台解封".to_string()
                }
                "clock_tampered" => "检测到本机系统时间异常，请先校准系统时间并联网校验".to_string(),
                "lease_expired" => "当前策略禁止离线动态口令续租，请连接网络续租".to_string(),
                _ => "当前状态不需要或不支持动态口令解锁".to_string(),
            });
        }
        let step = remote_lock::load_remote_totp_last_step(&conn)?;
        (st, step)
    };

    let matched = totp::verify_code_now(&secret, &code, last_step);

    let (new_status, maybe_auth_status, post_unlock_report) = {
        let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
        totp::throttle_check(&conn)?;
        let Some(step) = matched else {
            return Err(record_throttle_fail_and_emit(
                &app,
                &state,
                &conn,
                "动态码错误，请核对后重试",
            ));
        };

        let now_utc = Utc::now().timestamp();
        let mut record =
            remote_lock::load_local_record(&conn, &state.data_dir, &state.device_id)?;
        remote_lock::apply_totp_unlock(
            &mut record,
            &current_status,
            now_utc,
            remote_lock::default_grace_hours(),
        )?;
        remote_lock::save_local_record(&conn, &state.data_dir, &state.device_id, &record)?;
        remote_lock::save_remote_totp_last_step(&conn, step)?;
        totp::throttle_reset(&conn);

        // If built-in mandatory TOTP shares the same owner secret and is still blocking
        // first launch, unlock it in the same step to avoid asking the user for two 30s codes.
        let mut updated_auth = None;
        if shared_with_mandatory {
            let mut session = state.session.lock().map_err(|_| "状态锁异常".to_string())?;
            if session.mandatory_totp_required {
                totp::complete_mandatory_totp_unlock_for(&conn, &state.data_dir, &secret)?;
                session.mandatory_totp_required = false;
                session.pending_totp_secret = None;
                updated_auth = build_auth_status(&conn, &session).ok();
            }
        }

        let mut next_st = remote_lock::evaluate_status(
            true,
            &state.device_id,
            &state.app_version,
            &record,
            now_utc,
            true,
            remote_lock::default_grace_hours(),
        );
        next_st.realtime_connected = state.remote_lock_ws_connected.load(Ordering::SeqCst);
        let snap = remote_lock::build_client_state_snapshot(&record, &next_st);
        let endpoints =
            remote_lock::resolve_candidate_endpoints(&record, &remote_lock::configured_endpoints());
        (next_st, updated_auth, (endpoints, snap))
    };

    if let Ok(mut guard) = state.remote_lock.lock() {
        *guard = new_status.clone();
    }
    emit_remote_lock_status(&app, &new_status);
    if let Some(auth_st) = maybe_auth_status {
        emit_auth_status(&app, &auth_st);
    }

    // Immediately report the TOTP unlock (`totpUnlockedEpoch` + `normal`) to the backend
    // so the Admin Console reflects `✅ 已核验解锁` in < 1 second, retrying on transient errors.
    state.remote_lock_state_ack_pending.store(false, Ordering::SeqCst);
    let (report_endpoints, report_snap) = post_unlock_report;
    let report_device_id = state.device_id.clone();
    let report_app = app.clone();
    tauri::async_runtime::spawn(async move {
        let ok = remote_lock::report_client_state_with_retry(
            &report_endpoints,
            &report_device_id,
            &report_snap,
        )
        .await;
        if !ok {
            report_app
                .state::<AppState>()
                .remote_lock_state_ack_pending
                .store(true, Ordering::SeqCst);
        }
    });

    Ok(new_status)
}

// ---------------- Auth & Lock ----------------

#[tauri::command]
pub fn get_auth_status(state: State<'_, AppState>) -> Result<AuthStatus, String> {
    let mut session = state.session.lock().map_err(|_| "状态锁异常".to_string())?;
    let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
    if session.check_and_expire() {
        let _ = set_setting(&conn, "admin_session_active", "0");
        let _ = set_setting(&conn, "admin_session_expires_at", "");
    }
    build_auth_status(&conn, &session)
}

#[tauri::command]
pub async fn unlock_mandatory_totp(
    app: AppHandle,
    state: State<'_, AppState>,
    code: String,
) -> Result<AuthStatus, String> {
    let Some(secret) = totp::mandatory_totp_secret() else {
        let mut session = state.session.lock().map_err(|_| "状态锁异常".to_string())?;
        session.mandatory_totp_required = false;
        let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
        return build_auth_status(&conn, &session);
    };

    let last_step = {
        let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
        let session = state.session.lock().map_err(|_| "状态锁异常".to_string())?;
        if !session.mandatory_totp_required {
            return build_auth_status(&conn, &session);
        }
        totp::throttle_check(&conn)?;
        totp::load_mandatory_last_step(&conn)?
    };

    let matched = totp::verify_code_now(&secret, &code, last_step);

    let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
    totp::throttle_check(&conn)?;
    let Some(_step) = matched else {
        return Err(record_throttle_fail_and_emit(
            &app,
            &state,
            &conn,
            "动态码错误，请核对后重试",
        ));
    };

    totp::complete_mandatory_totp_unlock_for(&conn, &state.data_dir, &secret)?;

    let mut session = state.session.lock().map_err(|_| "状态锁异常".to_string())?;
    session.mandatory_totp_required = false;
    session.pending_totp_secret = None;
    let status = build_auth_status(&conn, &session)?;
    emit_auth_status(&app, &status);
    Ok(status)
}

#[tauri::command]
pub async fn setup_initial_admin(
    state: State<'_, AppState>,
    username: String,
    password: String,
    doc_title: Option<String>,
    doc_code: Option<String>,
) -> Result<AuthStatus, String> {
    check_mandatory_unlocked(&state)?;
    let clean_user = username.trim().to_string();
    let user_len = clean_user.chars().count();
    if !(2..=32).contains(&user_len) {
        return Err("管理员用户名长度需在 2 到 32 个字符之间".to_string());
    }
    if password.chars().count() < 6 {
        return Err("管理员密码长度不能少于 6 位".to_string());
    }

    {
        let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
        if is_account_initialized(&conn)? {
            return Err("管理员账号已完成初始化，请直接登录".to_string());
        }
    }

    let pwd_hash = tauri::async_runtime::spawn_blocking(move || hash_password(&password))
        .await
        .map_err(|e| format!("后台任务异常: {}", e))??;

    let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
    if is_account_initialized(&conn)? {
        return Err("管理员账号已完成初始化，请直接登录".to_string());
    }

    let expires_at = Utc::now() + Duration::days(DEFAULT_ADMIN_SESSION_DAYS);
    set_setting(&conn, "admin_username", &clean_user)?;
    set_setting(&conn, "admin_password_hash", &pwd_hash)?;
    set_setting(&conn, "account_initialized", "1")?;
    set_setting(&conn, "must_change_password", "0")?;
    set_setting(&conn, "keep_admin_session", "1")?;
    set_setting(
        &conn,
        "admin_session_days",
        &DEFAULT_ADMIN_SESSION_DAYS.to_string(),
    )?;
    set_setting(&conn, "admin_session_active", "1")?;
    set_setting(&conn, "admin_session_expires_at", &expires_at.to_rfc3339())?;

    if let Some(title) = doc_title {
        let t = title.trim();
        if !t.is_empty() {
            set_setting(&conn, "doc_title", t)?;
        }
    }
    if let Some(code) = doc_code {
        let c = code.trim();
        if !c.is_empty() {
            set_setting(&conn, "doc_code", c)?;
        }
    }

    let mut session = state.session.lock().map_err(|_| "状态锁异常".to_string())?;
    session.is_admin = true;
    session.is_locked = false;
    session.admin_expires_at = Some(expires_at);
    session.pending_totp_secret = None;

    build_auth_status(&conn, &session)
}

/// Persists the "remember me" preference and marks the in-memory session as admin.
fn establish_admin_session(
    conn: &Connection,
    session: &mut SessionState,
    remember: Option<bool>,
    remember_days: Option<i64>,
) -> Result<(), String> {
    let keep = match remember {
        Some(flag) => {
            set_setting(conn, "keep_admin_session", if flag { "1" } else { "0" })?;
            flag
        }
        None => get_setting(conn, "keep_admin_session")?.as_deref() != Some("0"),
    };

    let days = match remember_days {
        Some(d) => {
            let clean = sanitize_admin_session_days(d);
            set_setting(conn, "admin_session_days", &clean.to_string())?;
            clean
        }
        None => get_setting(conn, "admin_session_days")?
            .and_then(|s| s.parse::<i64>().ok())
            .map(sanitize_admin_session_days)
            .unwrap_or(DEFAULT_ADMIN_SESSION_DAYS),
    };

    let expires_at = if keep {
        let exp = Utc::now() + Duration::days(days);
        set_setting(conn, "admin_session_active", "1")?;
        set_setting(conn, "admin_session_expires_at", &exp.to_rfc3339())?;
        Some(exp)
    } else {
        set_setting(conn, "admin_session_active", "0")?;
        set_setting(conn, "admin_session_expires_at", "")?;
        None
    };

    session.is_admin = true;
    session.admin_expires_at = expires_at;
    Ok(())
}

fn record_throttle_fail_and_emit(
    app: &AppHandle,
    state: &State<'_, AppState>,
    conn: &Connection,
    base_msg: &str,
) -> String {
    let msg = totp::throttle_fail(conn, base_msg);
    if totp::locked_until(conn).ok().flatten().is_some() {
        if let Ok(session) = state.session.lock() {
            if let Ok(status) = build_auth_status(conn, &session) {
                emit_auth_status(app, &status);
            }
        }
    }
    msg
}

#[tauri::command]
pub async fn admin_login(
    app: AppHandle,
    state: State<'_, AppState>,
    username: String,
    password: String,
    remember: Option<bool>,
    remember_days: Option<i64>,
) -> Result<AuthStatus, String> {
    check_mandatory_unlocked(&state)?;
    let (stored_user, stored_hash) = {
        let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
        if !is_account_initialized(&conn)? {
            return Err("管理员账号尚未初始化，请先完成首次安装向导".to_string());
        }
        totp::throttle_check(&conn)?;
        let stored_user = get_setting(&conn, "admin_username")?.unwrap_or_default();
        let stored_hash = get_setting(&conn, "admin_password_hash")?
            .ok_or_else(|| "管理员密码未初始化".to_string())?;
        (stored_user, stored_hash)
    };

    let user_matches = username.trim() == stored_user;
    let password_ok = if user_matches {
        tauri::async_runtime::spawn_blocking(move || verify_password(&password, &stored_hash))
            .await
            .map_err(|e| format!("后台任务异常: {}", e))?
    } else {
        false
    };

    let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
    totp::throttle_check(&conn)?;
    if !password_ok {
        return Err(record_throttle_fail_and_emit(&app, &state, &conn, "账号或密码错误"));
    }
    totp::throttle_reset(&conn);

    let mut session = state.session.lock().map_err(|_| "状态锁异常".to_string())?;
    establish_admin_session(&conn, &mut session, remember, remember_days)?;
    build_auth_status(&conn, &session)
}

#[tauri::command]
pub async fn admin_login_totp(
    app: AppHandle,
    state: State<'_, AppState>,
    username: String,
    code: String,
    remember: Option<bool>,
    remember_days: Option<i64>,
) -> Result<AuthStatus, String> {
    check_mandatory_unlocked(&state)?;
    let (stored_user, sealed, last_step) = {
        let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
        if !is_account_initialized(&conn)? {
            return Err("管理员账号尚未初始化，请先完成首次安装向导".to_string());
        }
        if !totp::is_totp_enabled(&conn)? {
            return Err("此设备尚未绑定动态口令，请使用密码登录".to_string());
        }
        totp::throttle_check(&conn)?;
        let stored_user = get_setting(&conn, "admin_username")?.unwrap_or_default();
        let sealed = get_setting(&conn, "totp_secret_enc")?.unwrap_or_default();
        let last_step = totp::load_last_step(&conn)?;
        (stored_user, sealed, last_step)
    };

    let user_matches = username.trim() == stored_user;
    let data_dir = state.data_dir.clone();
    let matched = if user_matches {
        tauri::async_runtime::spawn_blocking(move || -> Result<Option<u64>, String> {
            let (key, _) = totp::device_key(&data_dir)?;
            let secret = totp::open_secret(&key, &sealed)?;
            Ok(totp::verify_code_now(&secret, &code, last_step))
        })
        .await
        .map_err(|e| format!("后台任务异常: {}", e))??
    } else {
        None
    };

    let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
    totp::throttle_check(&conn)?;
    let Some(step) = matched else {
        return Err(record_throttle_fail_and_emit(&app, &state, &conn, "账号或动态码错误"));
    };
    set_setting(&conn, "totp_last_step", &step.to_string())?;
    totp::throttle_reset(&conn);

    let mut session = state.session.lock().map_err(|_| "状态锁异常".to_string())?;
    establish_admin_session(&conn, &mut session, remember, remember_days)?;
    build_auth_status(&conn, &session)
}

/// Forgot-password flow: accepts a 6-digit TOTP code or a one-time recovery code.
#[tauri::command]
pub async fn reset_password_with_factor(
    app: AppHandle,
    state: State<'_, AppState>,
    username: String,
    code: String,
    new_password: String,
) -> Result<AuthStatus, String> {
    check_mandatory_unlocked(&state)?;
    if new_password.chars().count() < 6 {
        return Err("新密码长度不能少于 6 位".to_string());
    }
    let (stored_user, sealed, last_step, hashes) = {
        let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
        if !is_account_initialized(&conn)? {
            return Err("管理员账号尚未初始化".to_string());
        }
        if !totp::is_totp_enabled(&conn)? {
            return Err("此设备尚未绑定动态口令，无法通过动态码找回密码".to_string());
        }
        totp::throttle_check(&conn)?;
        let stored_user = get_setting(&conn, "admin_username")?.unwrap_or_default();
        let sealed = get_setting(&conn, "totp_secret_enc")?.unwrap_or_default();
        let last_step = totp::load_last_step(&conn)?;
        let hashes = totp::load_recovery_hashes(&conn)?;
        (stored_user, sealed, last_step, hashes)
    };

    let user_ok = username.trim() == stored_user;
    let data_dir = state.data_dir.clone();

    enum FactorOutcome {
        Failed,
        Totp { step: u64, new_hash: String },
        Recovery { remaining_hashes: Vec<String>, new_hash: String },
    }

    let outcome = tauri::async_runtime::spawn_blocking(move || -> Result<FactorOutcome, String> {
        if !user_ok {
            return Ok(FactorOutcome::Failed);
        }
        if totp::normalize_totp_code(&code).is_some() {
            let (key, _) = totp::device_key(&data_dir)?;
            let secret = totp::open_secret(&key, &sealed)?;
            match totp::verify_code_now(&secret, &code, last_step) {
                Some(step) => {
                    let new_hash = hash_password(&new_password)?;
                    Ok(FactorOutcome::Totp { step, new_hash })
                }
                None => Ok(FactorOutcome::Failed),
            }
        } else {
            let mut remaining = hashes;
            if totp::consume_recovery_code(&code, &mut remaining) {
                let new_hash = hash_password(&new_password)?;
                Ok(FactorOutcome::Recovery {
                    remaining_hashes: remaining,
                    new_hash,
                })
            } else {
                Ok(FactorOutcome::Failed)
            }
        }
    })
    .await
    .map_err(|e| format!("后台任务异常: {}", e))??;

    let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
    totp::throttle_check(&conn)?;
    let new_hash = match outcome {
        FactorOutcome::Failed => {
            return Err(record_throttle_fail_and_emit(
                &app,
                &state,
                &conn,
                "账号、动态码或恢复码错误",
            ));
        }
        FactorOutcome::Totp { step, new_hash } => {
            set_setting(&conn, "totp_last_step", &step.to_string())?;
            new_hash
        }
        FactorOutcome::Recovery {
            remaining_hashes,
            new_hash,
        } => {
            totp::save_recovery_hashes(&conn, &remaining_hashes)?;
            new_hash
        }
    };
    totp::throttle_reset(&conn);

    set_setting(&conn, "admin_password_hash", &new_hash)?;
    set_setting(&conn, "must_change_password", "0")?;

    let mut session = state.session.lock().map_err(|_| "状态锁异常".to_string())?;
    establish_admin_session(&conn, &mut session, None, None)?;
    // Proving account ownership also clears an active app lock.
    session.is_locked = false;
    set_setting(&conn, "app_lock_active", "0")?;
    let status = build_auth_status(&conn, &session)?;
    emit_auth_status(&app, &status);
    Ok(status)
}

#[tauri::command]
pub async fn totp_begin_setup(state: State<'_, AppState>) -> Result<TotpSetupInfo, String> {
    check_admin(&state)?;
    let username = {
        let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
        if totp::is_totp_enabled(&conn)? {
            return Err("已绑定动态口令，如需重新绑定请先解除原绑定".to_string());
        }
        get_setting(&conn, "admin_username")?.unwrap_or_default()
    };
    let data_dir = state.data_dir.clone();
    let (secret, info) =
        tauri::async_runtime::spawn_blocking(move || -> Result<(Vec<u8>, TotpSetupInfo), String> {
            let (_, storage) = totp::device_key(&data_dir)?;
            let secret = totp::generate_secret();
            let t = totp::build_totp(&secret, &username)?;
            let info = TotpSetupInfo {
                otpauth_url: t.get_url(),
                qr_png_base64: t.get_qr_base64()?,
                secret_base32: t.get_secret_base32(),
                key_storage: storage.as_str().to_string(),
            };
            Ok((secret, info))
        })
        .await
        .map_err(|e| format!("后台任务异常: {}", e))??;

    let mut session = state.session.lock().map_err(|_| "状态锁异常".to_string())?;
    session.pending_totp_secret = Some(secret);
    Ok(info)
}

#[tauri::command]
pub async fn totp_confirm_setup(
    app: AppHandle,
    state: State<'_, AppState>,
    code: String,
) -> Result<TotpRecoveryCodesResult, String> {
    check_admin(&state)?;
    let secret = {
        let session = state.session.lock().map_err(|_| "状态锁异常".to_string())?;
        session
            .pending_totp_secret
            .clone()
            .ok_or_else(|| "绑定会话已失效，请重新开始绑定".to_string())?
    };
    {
        let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
        if totp::is_totp_enabled(&conn)? {
            return Err("已绑定动态口令，如需重新绑定请先解除原绑定".to_string());
        }
    }
    let step = totp::verify_code_now(&secret, &code, None)
        .ok_or_else(|| "动态码不正确，请确认手机时间准确后重试".to_string())?;

    let data_dir = state.data_dir.clone();
    let (storage, sealed, codes, hashes) = tauri::async_runtime::spawn_blocking(
        move || -> Result<(totp::KeyStorage, String, Vec<String>, Vec<String>), String> {
            let (key, storage) = totp::device_key(&data_dir)?;
            let sealed = totp::seal_secret(&key, &secret)?;
            let (codes, hashes) = totp::generate_recovery_codes()?;
            Ok((storage, sealed, codes, hashes))
        },
    )
    .await
    .map_err(|e| format!("后台任务异常: {}", e))??;

    let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
    if totp::is_totp_enabled(&conn)? {
        return Err("已绑定动态口令，如需重新绑定请先解除原绑定".to_string());
    }
    set_setting(&conn, "totp_secret_enc", &sealed)?;
    set_setting(&conn, "totp_last_step", &step.to_string())?;
    set_setting(&conn, "totp_key_storage", storage.as_str())?;
    totp::save_recovery_hashes(&conn, &hashes)?;
    set_setting(&conn, "totp_enabled", "1")?;

    let mut session = state.session.lock().map_err(|_| "状态锁异常".to_string())?;
    session.pending_totp_secret = None;
    let status = build_auth_status(&conn, &session)?;
    emit_auth_status(&app, &status);
    Ok(TotpRecoveryCodesResult {
        recovery_codes: codes,
        auth: status,
    })
}

fn verify_admin_password_throttled(
    conn: &Connection,
    password: &str,
    err_msg: &str,
) -> Result<(), String> {
    totp::throttle_check(conn)?;
    let stored_hash = get_setting(conn, "admin_password_hash")?
        .ok_or_else(|| "管理员密码未初始化".to_string())?;
    if !verify_password(password, &stored_hash) {
        return Err(totp::throttle_fail(conn, err_msg));
    }
    totp::throttle_reset(conn);
    Ok(())
}

#[tauri::command]
pub async fn totp_disable(
    app: AppHandle,
    state: State<'_, AppState>,
    password: String,
) -> Result<AuthStatus, String> {
    check_admin(&state)?;
    let stored_hash = {
        let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
        totp::throttle_check(&conn)?;
        get_setting(&conn, "admin_password_hash")?
            .ok_or_else(|| "管理员密码未初始化".to_string())?
    };
    let ok = tauri::async_runtime::spawn_blocking(move || verify_password(&password, &stored_hash))
        .await
        .map_err(|e| format!("后台任务异常: {}", e))?;

    let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
    totp::throttle_check(&conn)?;
    if !ok {
        return Err(totp::throttle_fail(&conn, "管理员密码错误"));
    }
    totp::throttle_reset(&conn);
    totp::clear_totp(&conn)?;
    let mut session = state.session.lock().map_err(|_| "状态锁异常".to_string())?;
    session.pending_totp_secret = None;
    let status = build_auth_status(&conn, &session)?;
    emit_auth_status(&app, &status);
    Ok(status)
}

#[tauri::command]
pub async fn totp_regenerate_recovery_codes(
    app: AppHandle,
    state: State<'_, AppState>,
    password: String,
) -> Result<TotpRecoveryCodesResult, String> {
    check_admin(&state)?;
    let stored_hash = {
        let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
        if !totp::is_totp_enabled(&conn)? {
            return Err("尚未绑定动态口令".to_string());
        }
        totp::throttle_check(&conn)?;
        get_setting(&conn, "admin_password_hash")?
            .ok_or_else(|| "管理员密码未初始化".to_string())?
    };
    let (ok, generated) = tauri::async_runtime::spawn_blocking(move || {
        if !verify_password(&password, &stored_hash) {
            return Ok((false, None));
        }
        let pair = totp::generate_recovery_codes()?;
        Ok::<_, String>((true, Some(pair)))
    })
    .await
    .map_err(|e| format!("后台任务异常: {}", e))??;

    let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
    totp::throttle_check(&conn)?;
    if !ok {
        return Err(totp::throttle_fail(&conn, "管理员密码错误"));
    }
    totp::throttle_reset(&conn);
    let (codes, hashes) = generated.ok_or_else(|| "生成恢复码失败".to_string())?;
    totp::save_recovery_hashes(&conn, &hashes)?;
    let session = state.session.lock().map_err(|_| "状态锁异常".to_string())?;
    let status = build_auth_status(&conn, &session)?;
    emit_auth_status(&app, &status);
    Ok(TotpRecoveryCodesResult {
        recovery_codes: codes,
        auth: status,
    })
}

#[tauri::command]
pub fn admin_logout(state: State<'_, AppState>) -> Result<AuthStatus, String> {
    check_mandatory_unlocked(&state)?;
    let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
    set_setting(&conn, "admin_session_active", "0")?;
    set_setting(&conn, "admin_session_expires_at", "")?;

    let mut session = state.session.lock().map_err(|_| "状态锁异常".to_string())?;
    session.is_admin = false;
    session.admin_expires_at = None;
    session.pending_totp_secret = None;

    build_auth_status(&conn, &session)
}

#[tauri::command]
pub fn configure_app_lock(
    app: AppHandle,
    state: State<'_, AppState>,
    pin: String,
    auto_lock_minutes: Option<i64>,
    lock_on_hide: Option<bool>,
    lock_on_startup: Option<bool>,
) -> Result<AuthStatus, String> {
    check_admin(&state)?;
    let pin_len = validate_pin(&pin)?;
    let pin_hash = hash_password(&pin)?;

    let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
    set_setting(&conn, "app_lock_pin_hash", &pin_hash)?;
    set_setting(&conn, "app_lock_pin_length", &pin_len.to_string())?;
    set_setting(&conn, "app_lock_enabled", "1")?;

    if let Some(m) = auto_lock_minutes {
        set_setting(&conn, "auto_lock_minutes", &m.clamp(0, 240).to_string())?;
    }
    if let Some(v) = lock_on_hide {
        set_setting(&conn, "lock_on_hide", if v { "1" } else { "0" })?;
    }
    if let Some(v) = lock_on_startup {
        set_setting(&conn, "lock_on_startup", if v { "1" } else { "0" })?;
    }

    let session = state.session.lock().map_err(|_| "状态锁异常".to_string())?;
    let status = build_auth_status(&conn, &session)?;
    emit_auth_status(&app, &status);
    Ok(status)
}

#[tauri::command]
pub fn disable_app_lock(app: AppHandle, state: State<'_, AppState>) -> Result<AuthStatus, String> {
    check_admin(&state)?;
    let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
    set_setting(&conn, "app_lock_enabled", "0")?;
    set_setting(&conn, "app_lock_pin_hash", "")?;
    set_setting(&conn, "app_lock_pin_length", "0")?;
    set_setting(&conn, "app_lock_active", "0")?;

    let mut session = state.session.lock().map_err(|_| "状态锁异常".to_string())?;
    session.is_locked = false;
    let status = build_auth_status(&conn, &session)?;
    emit_auth_status(&app, &status);
    Ok(status)
}

#[tauri::command]
pub fn lock_app(app: AppHandle, state: State<'_, AppState>) -> Result<AuthStatus, String> {
    check_mandatory_unlocked(&state)?;
    let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
    if !is_account_initialized(&conn)? {
        return Err("请先完成管理员账号初始化后再启用应用锁".to_string());
    }
    let (app_lock_enabled, _) = is_app_lock_configured(&conn)?;
    if !app_lock_enabled {
        return Err("应用锁尚未开启，请先设置 4~6 位独立 PIN 码".to_string());
    }
    let mut session = state.session.lock().map_err(|_| "状态锁异常".to_string())?;
    session.is_locked = true;
    set_setting(&conn, "app_lock_active", "1")?;

    let status = build_auth_status(&conn, &session)?;
    emit_auth_status(&app, &status);
    Ok(status)
}

#[tauri::command]
pub fn unlock_app(
    app: AppHandle,
    state: State<'_, AppState>,
    pin: String,
) -> Result<AuthStatus, String> {
    check_mandatory_unlocked(&state)?;
    let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
    if !is_account_initialized(&conn)? {
        return Err("管理员账号尚未初始化".to_string());
    }
    let stored_hash = get_setting(&conn, "app_lock_pin_hash")?.unwrap_or_default();
    if stored_hash.trim().is_empty() {
        return Err("应用锁未配置 PIN 码，请使用管理员密码解锁".to_string());
    }
    if !verify_password(&pin, &stored_hash) {
        return Err("PIN 码错误，请重试".to_string());
    }

    let mut session = state.session.lock().map_err(|_| "状态锁异常".to_string())?;
    session.is_locked = false;
    set_setting(&conn, "app_lock_active", "0")?;

    let status = build_auth_status(&conn, &session)?;
    emit_auth_status(&app, &status);
    Ok(status)
}

#[tauri::command]
pub fn unlock_app_with_admin(
    app: AppHandle,
    state: State<'_, AppState>,
    admin_password: String,
    new_pin: Option<String>,
    disable_lock: Option<bool>,
) -> Result<AuthStatus, String> {
    check_mandatory_unlocked(&state)?;
    let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
    if !is_account_initialized(&conn)? {
        return Err("管理员账号尚未初始化".to_string());
    }
    verify_admin_password_throttled(&conn, &admin_password, "管理员密码错误")?;

    if disable_lock == Some(true) {
        set_setting(&conn, "app_lock_enabled", "0")?;
        set_setting(&conn, "app_lock_pin_hash", "")?;
        set_setting(&conn, "app_lock_pin_length", "0")?;
    } else if let Some(pin) = new_pin {
        if !pin.is_empty() {
            let pin_len = validate_pin(&pin)?;
            let pin_hash = hash_password(&pin)?;
            set_setting(&conn, "app_lock_pin_hash", &pin_hash)?;
            set_setting(&conn, "app_lock_pin_length", &pin_len.to_string())?;
            set_setting(&conn, "app_lock_enabled", "1")?;
        }
    }

    let mut session = state.session.lock().map_err(|_| "状态锁异常".to_string())?;
    session.is_locked = false;
    set_setting(&conn, "app_lock_active", "0")?;

    let status = build_auth_status(&conn, &session)?;
    emit_auth_status(&app, &status);
    Ok(status)
}

#[tauri::command]
pub fn perform_close_action(
    app: AppHandle,
    state: State<'_, AppState>,
    action: String,
    remember: bool,
) -> Result<(), String> {
    let normalized = match action.as_str() {
        "exit" | "minimize_to_tray" => action.as_str(),
        _ => return Err("无效的窗口关闭操作".to_string()),
    };
    if remember {
        let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
        set_setting(&conn, "close_behavior", normalized)?;
    }
    if normalized == "exit" {
        state.allow_exit.store(true, Ordering::SeqCst);
        app.exit(0);
    } else {
        hide_main_window_and_maybe_lock(&app);
    }
    Ok(())
}

#[tauri::command]
pub fn set_close_behavior(
    state: State<'_, AppState>,
    close_behavior: String,
) -> Result<AppSettings, String> {
    check_unlocked(&state)?;
    let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
    set_setting(&conn, "close_behavior", &sanitize_close_behavior(&close_behavior))?;
    load_app_settings(&conn)
}

#[tauri::command]
pub fn set_auto_check_updates(
    state: State<'_, AppState>,
    enabled: bool,
) -> Result<AppSettings, String> {
    check_unlocked(&state)?;
    let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
    set_setting(&conn, "auto_check_updates", if enabled { "1" } else { "0" })?;
    load_app_settings(&conn)
}

#[tauri::command]
pub fn update_appearance_preferences(
    app: AppHandle,
    state: State<'_, AppState>,
    input: AppearancePreferencesInput,
) -> Result<AppSettings, String> {
    check_unlocked(&state)?;
    let (settings, tray_vis, tray_lang, apply_icon) = {
        let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
        if let Some(behavior) = input.close_behavior {
            set_setting(&conn, "close_behavior", &sanitize_close_behavior(&behavior))?;
        }
        let mut tray_vis = None;
        if let Some(show) = input.show_tray_icon {
            set_setting(&conn, "show_tray_icon", if show { "1" } else { "0" })?;
            tray_vis = Some(show);
        }
        let mut tray_lang = None;
        if let Some(lang) = input.ui_language {
            let cleaned = sanitize_ui_language(&lang);
            set_setting(&conn, "ui_language", &cleaned)?;
            tray_lang = Some(cleaned);
        }
        if let Some(mode) = input.ui_scale_mode {
            set_setting(&conn, "ui_scale_mode", &sanitize_ui_scale_mode(&mode))?;
        }
        if let Some(scale) = input.ui_scale {
            set_setting(&conn, "ui_scale", &format!("{:.2}", sanitize_ui_scale(scale)))?;
        }
        let mut apply_icon = None;
        if let Some(icon_id) = input.app_icon_id {
            let trimmed = icon_id.trim().to_string();
            let custom_icons = load_custom_app_icons(&conn);
            let valid = trimmed == DEFAULT_APP_ICON_ID
                || trimmed == OBSIDIAN_APP_ICON_ID
                || custom_icons.iter().any(|c| c.id == trimmed);
            if !valid {
                return Err("所选应用图标不存在".to_string());
            }
            set_setting(&conn, "app_icon_id", &trimmed)?;
            apply_icon = Some((trimmed, custom_icons));
        }
        if let Some(compact) = input.compact_toolbar {
            set_setting(&conn, "compact_toolbar", if compact { "1" } else { "0" })?;
        }
        if let Some(show_imp) = input.show_import_button {
            set_setting(&conn, "show_import_button", if show_imp { "1" } else { "0" })?;
        }
        if let Some(nav_cfg) = input.sidebar_nav_config {
            set_setting(&conn, "sidebar_nav_config", nav_cfg.trim())?;
        }
        (load_app_settings(&conn)?, tray_vis, tray_lang, apply_icon)
    };

    if let Some(show) = tray_vis {
        apply_tray_visibility(&app, show);
    }
    if let Some(lang) = tray_lang {
        refresh_tray_language(&app, &lang);
    }
    if let Some((icon_id, custom_icons)) = apply_icon {
        apply_app_icon_by_id(&app, &state.data_dir, &icon_id, &custom_icons)?;
    }
    Ok(settings)
}

#[tauri::command]
pub fn add_custom_app_icon(
    app: AppHandle,
    state: State<'_, AppState>,
    name: String,
    png_base64: String,
) -> Result<AppSettings, String> {
    check_unlocked(&state)?;
    let stored_path = save_app_icon_from_base64(&state.data_dir, &png_base64)?;
    let icon_id = format!("custom:{}", uuid::Uuid::new_v4());
    let clean_name: String = {
        let t = name.trim();
        if t.is_empty() {
            "自定义图标".to_string()
        } else {
            t.chars().take(24).collect()
        }
    };

    let (settings, custom_icons) = {
        let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
        let mut icons = load_custom_app_icons(&conn);
        icons.push(CustomAppIcon {
            id: icon_id.clone(),
            name: clean_name,
            stored_path,
        });
        let serialized = serde_json::to_string(&icons)
            .map_err(|e| format!("序列化自定义图标列表失败: {}", e))?;
        set_setting(&conn, "custom_app_icons", &serialized)?;
        set_setting(&conn, "app_icon_id", &icon_id)?;
        (load_app_settings(&conn)?, icons)
    };

    apply_app_icon_by_id(&app, &state.data_dir, &icon_id, &custom_icons)?;
    Ok(settings)
}

#[tauri::command]
pub fn delete_custom_app_icon(
    app: AppHandle,
    state: State<'_, AppState>,
    icon_id: String,
) -> Result<AppSettings, String> {
    check_unlocked(&state)?;
    let target = icon_id.trim().to_string();
    let (settings, should_reapply, next_icon_id, next_icons) = {
        let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
        let mut icons = load_custom_app_icons(&conn);
        let Some(pos) = icons.iter().position(|c| c.id == target) else {
            return Err("未找到对应的自定义图标".to_string());
        };
        let removed = icons.remove(pos);
        remove_stored_file(&state.data_dir, &removed.stored_path);

        let serialized = serde_json::to_string(&icons)
            .map_err(|e| format!("序列化自定义图标列表失败: {}", e))?;
        set_setting(&conn, "custom_app_icons", &serialized)?;

        let current_active = get_setting(&conn, "app_icon_id")?
            .unwrap_or_else(|| DEFAULT_APP_ICON_ID.to_string());
        let reapply = current_active == target;
        let active_after = if reapply {
            set_setting(&conn, "app_icon_id", DEFAULT_APP_ICON_ID)?;
            DEFAULT_APP_ICON_ID.to_string()
        } else {
            current_active
        };
        (load_app_settings(&conn)?, reapply, active_after, icons)
    };

    if should_reapply {
        apply_app_icon_by_id(&app, &state.data_dir, &next_icon_id, &next_icons)?;
    }
    Ok(settings)
}

#[tauri::command]
pub fn change_admin_password(
    state: State<'_, AppState>,
    old_password: String,
    new_password: String,
    new_username: Option<String>,
) -> Result<(), String> {
    check_admin(&state)?;
    if new_password.chars().count() < 6 {
        return Err("新密码长度不能少于 6 位".to_string());
    }
    let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
    verify_admin_password_throttled(&conn, &old_password, "原密码不正确")?;
    let new_hash = hash_password(&new_password)?;
    set_setting(&conn, "admin_password_hash", &new_hash)?;
    set_setting(&conn, "account_initialized", "1")?;
    set_setting(&conn, "must_change_password", "0")?;
    if let Some(u) = new_username {
        let trimmed = u.trim();
        let len = trimmed.chars().count();
        if (2..=32).contains(&len) {
            set_setting(&conn, "admin_username", trimmed)?;
        }
    }
    Ok(())
}

// ---------------- Instruments CRUD ----------------

#[tauri::command]
pub fn list_instruments(state: State<'_, AppState>) -> Result<Vec<Instrument>, String> {
    check_unlocked(&state)?;
    let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
    query_instruments(&conn)
}

#[tauri::command]
pub fn create_instrument(
    state: State<'_, AppState>,
    input: InstrumentInput,
) -> Result<Instrument, String> {
    check_admin(&state)?;
    if input.name.trim().is_empty() {
        return Err("仪器/检具名称不能为空".to_string());
    }

    let photo_path = if let Some(ref src) = input.photo_source_path {
        if !src.trim().is_empty() {
            save_image_from_path(&state.data_dir, Path::new(src.trim()))?
        } else {
            String::new()
        }
    } else if let Some(ref b64) = input.photo_base64 {
        if !b64.trim().is_empty() {
            save_image_from_base64(&state.data_dir, b64, input.photo_filename.as_deref())?
        } else {
            String::new()
        }
    } else {
        String::new()
    };

    let category = if input.category == "fixture" {
        "fixture"
    } else {
        "gauge"
    };

    let next_cal = if input.exempt_calibration {
        String::new()
    } else {
        let manual = input.next_cal_date.clone().unwrap_or_default();
        if !manual.trim().is_empty() {
            manual.trim().to_string()
        } else {
            calc_next_cal_date(&input.last_cal_date, input.cal_cycle_months)
        }
    };

    let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
    let next_seq: i64 = match input.seq_no {
        Some(n) if n > 0 => n,
        _ => conn
            .query_row(
                "SELECT COALESCE(MAX(seq_no), 0) + 1 FROM instruments WHERE category = ?1",
                params![category],
                |r| r.get(0),
            )
            .unwrap_or(1),
    };

    let now = now_iso();
    conn.execute(
        "INSERT INTO instruments (
            category, seq_no, department, name, purchase_date, serial_no, model_spec,
            location, calibration_type, record_type, last_cal_date, cal_cycle_months,
            next_cal_date, exempt_calibration, remark, supplier, contact_person,
            contact_phone, cal_agency, photo_path, created_at, updated_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22)",
        params![
            category,
            next_seq,
            input.department.trim(),
            input.name.trim(),
            input.purchase_date.trim(),
            input.serial_no.trim(),
            input.model_spec.trim(),
            input.location.trim(),
            input.calibration_type.trim(),
            input.record_type.trim(),
            input.last_cal_date.trim(),
            input.cal_cycle_months,
            next_cal,
            if input.exempt_calibration { 1 } else { 0 },
            input.remark.trim(),
            input.supplier.trim(),
            input.contact_person.trim(),
            input.contact_phone.trim(),
            input.cal_agency.trim(),
            photo_path,
            now,
            now,
        ],
    )
    .map_err(|e| format!("新增仪器失败: {}", e))?;

    let new_id = conn.last_insert_rowid();
    query_instrument_by_id(&conn, new_id)
}

#[tauri::command]
pub fn update_instrument(
    state: State<'_, AppState>,
    id: i64,
    input: InstrumentInput,
) -> Result<Instrument, String> {
    check_admin(&state)?;
    if input.name.trim().is_empty() {
        return Err("仪器/检具名称不能为空".to_string());
    }

    let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
    let existing = query_instrument_by_id(&conn, id)?;

    // Preserve original photo unless explicitly removed or replaced
    let mut final_photo_path = existing.photo_path.clone();
    if input.remove_photo.unwrap_or(false) {
        remove_stored_file(&state.data_dir, &existing.photo_path);
        final_photo_path.clear();
    } else if let Some(ref src) = input.photo_source_path {
        if !src.trim().is_empty() {
            let new_rel = save_image_from_path(&state.data_dir, Path::new(src.trim()))?;
            remove_stored_file(&state.data_dir, &existing.photo_path);
            final_photo_path = new_rel;
        }
    } else if let Some(ref b64) = input.photo_base64 {
        if !b64.trim().is_empty() {
            let new_rel =
                save_image_from_base64(&state.data_dir, b64, input.photo_filename.as_deref())?;
            remove_stored_file(&state.data_dir, &existing.photo_path);
            final_photo_path = new_rel;
        }
    }

    let category = if input.category == "fixture" {
        "fixture"
    } else {
        "gauge"
    };

    let next_cal = if input.exempt_calibration {
        String::new()
    } else {
        let manual = input.next_cal_date.clone().unwrap_or_default();
        if !manual.trim().is_empty() {
            manual.trim().to_string()
        } else {
            calc_next_cal_date(&input.last_cal_date, input.cal_cycle_months)
        }
    };

    let seq_no = input.seq_no.unwrap_or(existing.seq_no);
    let now = now_iso();

    conn.execute(
        "UPDATE instruments SET
            category = ?1, seq_no = ?2, department = ?3, name = ?4, purchase_date = ?5,
            serial_no = ?6, model_spec = ?7, location = ?8, calibration_type = ?9,
            record_type = ?10, last_cal_date = ?11, cal_cycle_months = ?12,
            next_cal_date = ?13, exempt_calibration = ?14, remark = ?15, supplier = ?16,
            contact_person = ?17, contact_phone = ?18, cal_agency = ?19, photo_path = ?20,
            updated_at = ?21
         WHERE id = ?22",
        params![
            category,
            seq_no,
            input.department.trim(),
            input.name.trim(),
            input.purchase_date.trim(),
            input.serial_no.trim(),
            input.model_spec.trim(),
            input.location.trim(),
            input.calibration_type.trim(),
            input.record_type.trim(),
            input.last_cal_date.trim(),
            input.cal_cycle_months,
            next_cal,
            if input.exempt_calibration { 1 } else { 0 },
            input.remark.trim(),
            input.supplier.trim(),
            input.contact_person.trim(),
            input.contact_phone.trim(),
            input.cal_agency.trim(),
            final_photo_path,
            now,
            id,
        ],
    )
    .map_err(|e| format!("更新仪器记录失败: {}", e))?;

    query_instrument_by_id(&conn, id)
}

#[tauri::command]
pub fn delete_instrument(state: State<'_, AppState>, id: i64) -> Result<(), String> {
    check_admin(&state)?;
    let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
    let existing = query_instrument_by_id(&conn, id)?;
    let reports = query_reports_for_instrument(&conn, id)?;

    conn.execute("DELETE FROM instruments WHERE id = ?1", params![id])
        .map_err(|e| format!("删除仪器失败: {}", e))?;

    remove_stored_file(&state.data_dir, &existing.photo_path);
    for r in reports {
        remove_stored_file(&state.data_dir, &r.stored_path);
    }
    let inst_report_dir = state.data_dir.join("reports").join(id.to_string());
    let _ = fs::remove_dir_all(inst_report_dir);

    Ok(())
}

#[tauri::command]
pub fn batch_delete_instruments(
    state: State<'_, AppState>,
    ids: Vec<i64>,
) -> Result<BatchOperationResult, String> {
    check_admin(&state)?;

    let mut unique_ids = Vec::with_capacity(ids.len());
    let mut seen = std::collections::HashSet::with_capacity(ids.len());
    for id in ids {
        if id > 0 && seen.insert(id) {
            unique_ids.push(id);
        }
    }
    if unique_ids.is_empty() {
        return Ok(BatchOperationResult { affected_count: 0 });
    }

    let mut conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
    let mut files_to_remove: Vec<String> = Vec::new();
    let mut deleted_ids: Vec<i64> = Vec::new();

    {
        let tx = conn
            .transaction()
            .map_err(|e| format!("开启批量删除事务失败: {}", e))?;

        for id in &unique_ids {
            let Ok(existing) = query_instrument_by_id(&tx, *id) else {
                continue;
            };
            let reports = query_reports_for_instrument(&tx, *id)?;
            tx.execute("DELETE FROM instruments WHERE id = ?1", params![id])
                .map_err(|e| format!("批量删除仪器失败: {}", e))?;

            if !existing.photo_path.trim().is_empty() {
                files_to_remove.push(existing.photo_path);
            }
            for r in reports {
                if !r.stored_path.trim().is_empty() {
                    files_to_remove.push(r.stored_path);
                }
            }
            deleted_ids.push(*id);
        }

        tx.commit()
            .map_err(|e| format!("提交批量删除事务失败: {}", e))?;
    }

    for rel in files_to_remove {
        remove_stored_file(&state.data_dir, &rel);
    }
    for id in &deleted_ids {
        let inst_report_dir = state.data_dir.join("reports").join(id.to_string());
        let _ = fs::remove_dir_all(inst_report_dir);
    }

    Ok(BatchOperationResult {
        affected_count: deleted_ids.len(),
    })
}

#[tauri::command]
pub fn batch_update_instruments(
    state: State<'_, AppState>,
    input: BatchUpdateInstrumentsInput,
) -> Result<BatchOperationResult, String> {
    check_admin(&state)?;

    let mut unique_ids = Vec::with_capacity(input.ids.len());
    let mut seen = std::collections::HashSet::with_capacity(input.ids.len());
    for id in &input.ids {
        if *id > 0 && seen.insert(*id) {
            unique_ids.push(*id);
        }
    }
    if unique_ids.is_empty() {
        return Ok(BatchOperationResult { affected_count: 0 });
    }

    let mut conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
    let tx = conn
        .transaction()
        .map_err(|e| format!("开启批量编辑事务失败: {}", e))?;

    let mut next_gauge_seq: i64 = tx
        .query_row(
            "SELECT COALESCE(MAX(seq_no), 0) FROM instruments WHERE category = 'gauge'",
            [],
            |r| r.get(0),
        )
        .unwrap_or(0);
    let mut next_fixture_seq: i64 = tx
        .query_row(
            "SELECT COALESCE(MAX(seq_no), 0) FROM instruments WHERE category = 'fixture'",
            [],
            |r| r.get(0),
        )
        .unwrap_or(0);

    let now = now_iso();
    let mut affected = 0usize;

    for id in unique_ids {
        let Ok(existing) = query_instrument_by_id(&tx, id) else {
            continue;
        };

        let new_category = match input.category.as_deref().map(str::trim) {
            Some("fixture") => "fixture".to_string(),
            Some("gauge") => "gauge".to_string(),
            _ => existing.category.clone(),
        };

        let new_seq_no = if new_category != existing.category {
            if new_category == "fixture" {
                next_fixture_seq += 1;
                next_fixture_seq
            } else {
                next_gauge_seq += 1;
                next_gauge_seq
            }
        } else {
            existing.seq_no
        };

        let new_department = input
            .department
            .as_deref()
            .map(|v| v.trim().to_string())
            .unwrap_or(existing.department);

        let new_location = input
            .location
            .as_deref()
            .map(|v| v.trim().to_string())
            .unwrap_or(existing.location);

        let new_cal_agency = input
            .cal_agency
            .as_deref()
            .map(|v| v.trim().to_string())
            .unwrap_or(existing.cal_agency);

        let (new_cal_type, new_exempt) = match input.calibration_type.as_deref().map(str::trim) {
            Some("exempt") => ("exempt".to_string(), true),
            Some("internal") => (
                "internal".to_string(),
                input.exempt_calibration.unwrap_or(false),
            ),
            Some("external") => (
                "external".to_string(),
                input.exempt_calibration.unwrap_or(false),
            ),
            _ => match input.exempt_calibration {
                Some(true) => ("exempt".to_string(), true),
                Some(false) => {
                    let ct = if existing.calibration_type == "exempt" {
                        "external".to_string()
                    } else {
                        existing.calibration_type.clone()
                    };
                    (ct, false)
                }
                None => (existing.calibration_type.clone(), existing.exempt_calibration),
            },
        };

        let new_last_cal = input
            .last_cal_date
            .as_deref()
            .map(|v| v.trim().to_string())
            .unwrap_or_else(|| existing.last_cal_date.clone());

        let new_cycle = input
            .cal_cycle_months
            .map(|m| m.max(0))
            .unwrap_or(existing.cal_cycle_months);

        let recalc_needed = input.last_cal_date.is_some()
            || input.cal_cycle_months.is_some()
            || (existing.exempt_calibration && !new_exempt);

        let new_next_cal = if new_exempt {
            String::new()
        } else if recalc_needed {
            calc_next_cal_date(&new_last_cal, new_cycle)
        } else {
            existing.next_cal_date
        };

        let new_remark = match input.remark_mode.as_deref().map(str::trim) {
            Some("clear") => String::new(),
            Some("replace") => input
                .remark
                .as_deref()
                .map(|v| v.trim().to_string())
                .unwrap_or_default(),
            Some("append") => {
                let addition = input.remark.as_deref().map(str::trim).unwrap_or("");
                let current = existing.remark.trim();
                if addition.is_empty() {
                    existing.remark
                } else if current.is_empty() {
                    addition.to_string()
                } else {
                    format!("{}；{}", current, addition)
                }
            }
            _ => existing.remark,
        };

        tx.execute(
            "UPDATE instruments SET
                category = ?1, seq_no = ?2, department = ?3, location = ?4,
                calibration_type = ?5, last_cal_date = ?6, cal_cycle_months = ?7,
                next_cal_date = ?8, exempt_calibration = ?9, remark = ?10,
                cal_agency = ?11, updated_at = ?12
             WHERE id = ?13",
            params![
                new_category,
                new_seq_no,
                new_department,
                new_location,
                new_cal_type,
                new_last_cal,
                new_cycle,
                new_next_cal,
                if new_exempt { 1 } else { 0 },
                new_remark,
                new_cal_agency,
                now,
                id,
            ],
        )
        .map_err(|e| format!("批量更新仪器失败: {}", e))?;

        affected += 1;
    }

    tx.commit()
        .map_err(|e| format!("提交批量编辑事务失败: {}", e))?;

    Ok(BatchOperationResult {
        affected_count: affected,
    })
}

#[tauri::command]
pub fn batch_import_instruments(
    state: State<'_, AppState>,
    rows: Vec<InstrumentInput>,
    replace_existing: bool,
) -> Result<ImportResult, String> {
    check_admin(&state)?;
    let mut conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;

    if replace_existing {
        // Also clean up old report/photo files if replacing entire ledger
        let old_instruments = query_instruments(&conn)?;
        for inst in &old_instruments {
            remove_stored_file(&state.data_dir, &inst.photo_path);
            let _ = fs::remove_dir_all(state.data_dir.join("reports").join(inst.id.to_string()));
        }
    }

    let tx = conn
        .transaction()
        .map_err(|e| format!("开启事务失败: {}", e))?;

    if replace_existing {
        tx.execute("DELETE FROM calibration_reports", [])
            .map_err(|e| format!("清空旧报告记录失败: {}", e))?;
        tx.execute("DELETE FROM instruments", [])
            .map_err(|e| format!("清空旧台账失败: {}", e))?;
    }

    let now = now_iso();
    let mut gauge_seq: i64 = tx
        .query_row(
            "SELECT COALESCE(MAX(seq_no), 0) FROM instruments WHERE category = 'gauge'",
            [],
            |r| r.get(0),
        )
        .unwrap_or(0);
    let mut fixture_seq: i64 = tx
        .query_row(
            "SELECT COALESCE(MAX(seq_no), 0) FROM instruments WHERE category = 'fixture'",
            [],
            |r| r.get(0),
        )
        .unwrap_or(0);

    let mut gauge_count = 0usize;
    let mut fixture_count = 0usize;

    {
        let mut stmt = tx
            .prepare(
                "INSERT INTO instruments (
                    category, seq_no, department, name, purchase_date, serial_no, model_spec,
                    location, calibration_type, record_type, last_cal_date, cal_cycle_months,
                    next_cal_date, exempt_calibration, remark, supplier, contact_person,
                    contact_phone, cal_agency, photo_path, created_at, updated_at
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, '', ?20, ?21)",
            )
            .map_err(|e| format!("准备导入语句失败: {}", e))?;

        for row in rows {
            if row.name.trim().is_empty() {
                continue;
            }
            let is_fixture = row.category == "fixture";
            let category = if is_fixture { "fixture" } else { "gauge" };
            let seq = if is_fixture {
                fixture_seq += 1;
                fixture_count += 1;
                if replace_existing {
                    row.seq_no.filter(|&n| n > 0).unwrap_or(fixture_seq)
                } else {
                    fixture_seq
                }
            } else {
                gauge_seq += 1;
                gauge_count += 1;
                if replace_existing {
                    row.seq_no.filter(|&n| n > 0).unwrap_or(gauge_seq)
                } else {
                    gauge_seq
                }
            };

            let next_cal = if row.exempt_calibration {
                String::new()
            } else {
                let manual = row.next_cal_date.clone().unwrap_or_default();
                if !manual.trim().is_empty() {
                    manual.trim().to_string()
                } else {
                    calc_next_cal_date(&row.last_cal_date, row.cal_cycle_months)
                }
            };

            stmt.execute(params![
                category,
                seq,
                row.department.trim(),
                row.name.trim(),
                row.purchase_date.trim(),
                row.serial_no.trim(),
                row.model_spec.trim(),
                row.location.trim(),
                row.calibration_type.trim(),
                row.record_type.trim(),
                row.last_cal_date.trim(),
                row.cal_cycle_months,
                next_cal,
                if row.exempt_calibration { 1 } else { 0 },
                row.remark.trim(),
                row.supplier.trim(),
                row.contact_person.trim(),
                row.contact_phone.trim(),
                row.cal_agency.trim(),
                now,
                now,
            ])
            .map_err(|e| format!("导入行 [{}] 失败: {}", row.name, e))?;
        }
    }

    tx.commit().map_err(|e| format!("提交导入事务失败: {}", e))?;

    Ok(ImportResult {
        imported_count: gauge_count + fixture_count,
        gauge_count,
        fixture_count,
        mode: if replace_existing {
            "replace".to_string()
        } else {
            "append".to_string()
        },
    })
}

// ---------------- Calibration Report Attachments ----------------

#[tauri::command]
pub fn list_reports(
    state: State<'_, AppState>,
    instrument_id: i64,
) -> Result<Vec<CalibrationReport>, String> {
    check_unlocked(&state)?;
    let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
    query_reports_for_instrument(&conn, instrument_id)
}

#[tauri::command]
pub fn add_report(
    state: State<'_, AppState>,
    input: AddReportInput,
) -> Result<CalibrationReport, String> {
    check_admin(&state)?;

    let (file_name, stored_path, file_ext, file_size) = if let Some(ref src) = input.source_path {
        if !src.trim().is_empty() {
            save_report_from_path(&state.data_dir, input.instrument_id, Path::new(src.trim()))?
        } else {
            return Err("请选择要上传的校验报告文件".to_string());
        }
    } else if let Some(ref b64) = input.file_base64 {
        let orig = input
            .file_name
            .as_deref()
            .unwrap_or("校准报告.pdf");
        save_report_from_base64(&state.data_dir, input.instrument_id, b64, orig)?
    } else {
        return Err("请选择要上传的校验报告文件".to_string());
    };

    let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
    let instrument = query_instrument_by_id(&conn, input.instrument_id)?;
    let now = now_iso();

    conn.execute(
        "INSERT INTO calibration_reports (
            instrument_id, file_name, stored_path, file_ext, file_size,
            cal_date, cal_agency, remark, uploaded_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        params![
            input.instrument_id,
            file_name,
            stored_path,
            file_ext,
            file_size,
            input.cal_date.trim(),
            input.cal_agency.trim(),
            input.remark.trim(),
            now,
        ],
    )
    .map_err(|e| format!("保存报告记录失败: {}", e))?;

    let report_id = conn.last_insert_rowid();

    // Optionally sync instrument calibration date & recalculate next calibration date
    if input.sync_instrument_cal_date && !input.cal_date.trim().is_empty() {
        let cycle = if instrument.cal_cycle_months > 0 {
            instrument.cal_cycle_months
        } else {
            12
        };
        let next_cal = calc_next_cal_date(input.cal_date.trim(), cycle);
        let agency = if !input.cal_agency.trim().is_empty() {
            input.cal_agency.trim().to_string()
        } else {
            instrument.cal_agency.clone()
        };
        conn.execute(
            "UPDATE instruments
             SET last_cal_date = ?1, next_cal_date = ?2, cal_agency = ?3,
                 exempt_calibration = 0, updated_at = ?4
             WHERE id = ?5",
            params![input.cal_date.trim(), next_cal, agency, now, input.instrument_id],
        )
        .map_err(|e| format!("同步更新仪器校验日期失败: {}", e))?;
    }

    Ok(CalibrationReport {
        id: report_id,
        instrument_id: input.instrument_id,
        file_name,
        stored_path,
        file_ext,
        file_size,
        cal_date: input.cal_date.trim().to_string(),
        cal_agency: input.cal_agency.trim().to_string(),
        remark: input.remark.trim().to_string(),
        uploaded_at: now,
    })
}

#[tauri::command]
pub fn delete_report(state: State<'_, AppState>, report_id: i64) -> Result<(), String> {
    check_admin(&state)?;
    let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
    let stored_path: String = conn
        .query_row(
            "SELECT stored_path FROM calibration_reports WHERE id = ?1",
            params![report_id],
            |r| r.get(0),
        )
        .map_err(|e| format!("未找到该校验报告: {}", e))?;

    conn.execute("DELETE FROM calibration_reports WHERE id = ?1", params![report_id])
        .map_err(|e| format!("删除校验报告失败: {}", e))?;

    remove_stored_file(&state.data_dir, &stored_path);
    Ok(())
}

#[tauri::command]
pub fn open_report_external(
    app: AppHandle,
    state: State<'_, AppState>,
    report_id: i64,
) -> Result<(), String> {
    check_unlocked(&state)?;
    let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
    let stored_path: String = conn
        .query_row(
            "SELECT stored_path FROM calibration_reports WHERE id = ?1",
            params![report_id],
            |r| r.get(0),
        )
        .map_err(|e| format!("未找到报告记录: {}", e))?;

    let full_path = resolve_stored_path(&state.data_dir, &stored_path)?;
    if !full_path.exists() {
        return Err("报告文件不存在，可能已被手动删除".to_string());
    }
    app.opener()
        .open_path(full_path.to_string_lossy().as_ref(), None::<&str>)
        .map_err(|e| format!("调用系统软件打开报告失败: {}", e))
}

#[tauri::command]
pub fn export_report_to_path(
    state: State<'_, AppState>,
    report_id: i64,
    dest_path: String,
) -> Result<(), String> {
    check_unlocked(&state)?;
    let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
    let stored_path: String = conn
        .query_row(
            "SELECT stored_path FROM calibration_reports WHERE id = ?1",
            params![report_id],
            |r| r.get(0),
        )
        .map_err(|e| format!("未找到报告记录: {}", e))?;

    let full_path = resolve_stored_path(&state.data_dir, &stored_path)?;
    fs::copy(&full_path, Path::new(dest_path.trim()))
        .map_err(|e| format!("另存为报告失败: {}", e))?;
    Ok(())
}

// ---------------- Managed File & External File Helpers ----------------

#[tauri::command]
pub fn read_stored_file_base64(
    state: State<'_, AppState>,
    rel_path: String,
) -> Result<Base64FilePayload, String> {
    check_unlocked(&state)?;
    let full = resolve_stored_path(&state.data_dir, &rel_path)?;
    let bytes = fs::read(&full).map_err(|e| format!("读取本地文件失败: {}", e))?;
    let ext = full
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("");
    let file_name = full
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("file")
        .to_string();

    Ok(Base64FilePayload {
        mime: mime_from_ext(ext).to_string(),
        size: bytes.len(),
        base64: base64::engine::general_purpose::STANDARD.encode(&bytes),
        file_name,
    })
}

#[tauri::command]
pub fn read_external_file_base64(
    state: State<'_, AppState>,
    path: String,
) -> Result<Base64FilePayload, String> {
    check_admin(&state)?;
    let p = Path::new(path.trim());
    let bytes = fs::read(p).map_err(|e| format!("读取文件失败: {}", e))?;
    let ext = p.extension().and_then(|s| s.to_str()).unwrap_or("");
    let file_name = p
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("file")
        .to_string();

    Ok(Base64FilePayload {
        mime: mime_from_ext(ext).to_string(),
        size: bytes.len(),
        base64: base64::engine::general_purpose::STANDARD.encode(&bytes),
        file_name,
    })
}

#[tauri::command]
pub fn write_external_file_base64(
    state: State<'_, AppState>,
    path: String,
    base64_data: String,
) -> Result<(), String> {
    check_unlocked(&state)?;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(base64_data.trim())
        .map_err(|e| format!("解码导出数据失败: {}", e))?;
    let dest = Path::new(path.trim());
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("创建目标目录失败: {}", e))?;
    }
    fs::write(dest, bytes).map_err(|e| format!("保存导出文件失败: {}", e))
}

fn decode_base64_utf8_path(encoded: &str) -> Result<String, String> {
    let raw = base64::engine::general_purpose::STANDARD
        .decode(encoded.trim())
        .map_err(|e| format!("目标路径编码无效: {}", e))?;
    let decoded =
        String::from_utf8(raw).map_err(|e| format!("目标路径 UTF-8 解码失败: {}", e))?;
    let trimmed = decoded.trim();
    if trimmed.is_empty() {
        return Err("目标路径不能为空".to_string());
    }
    Ok(trimmed.to_string())
}

/// Raw binary read for QI/QC workbench tools (works in both read-only and admin modes once unlocked).
#[tauri::command]
pub fn read_workbench_file_raw(
    state: State<'_, AppState>,
    path: String,
) -> Result<tauri::ipc::Response, String> {
    check_unlocked(&state)?;
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("文件路径不能为空".to_string());
    }
    let bytes = fs::read(Path::new(trimmed)).map_err(|e| format!("读取文件失败: {}", e))?;
    Ok(tauri::ipc::Response::new(bytes))
}

/// Raw binary write for QI/QC workbench exports (avoids Base64 overhead for large PDF/image/ZIP files).
#[tauri::command]
pub fn write_workbench_file_raw(
    state: State<'_, AppState>,
    request: tauri::ipc::Request<'_>,
) -> Result<(), String> {
    check_unlocked(&state)?;
    let encoded_path = request
        .headers()
        .get("x-dest-path-b64")
        .and_then(|v| v.to_str().ok())
        .ok_or_else(|| "缺少导出目标路径".to_string())?;
    let dest_str = decode_base64_utf8_path(encoded_path)?;
    let bytes = match request.body() {
        tauri::ipc::InvokeBody::Raw(data) => data,
        _ => return Err("导出数据格式无效".to_string()),
    };
    let dest = Path::new(&dest_str);
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("创建目标目录失败: {}", e))?;
    }
    fs::write(dest, bytes).map_err(|e| format!("保存导出文件失败: {}", e))
}

// ---------------- QI/QC Workbench Native Disk Draft Store (Content-Addressed + LRU) ----------------

#[tauri::command]
pub fn workbench_pdf_read_workspace(
    state: State<'_, AppState>,
) -> Result<WorkbenchPdfWorkspaceState, String> {
    check_unlocked(&state)?;
    let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
    read_pdf_workspace_state(&conn)
}

#[tauri::command]
pub fn workbench_pdf_write_workspace(
    state: State<'_, AppState>,
    active_id: Option<String>,
    screen: String,
) -> Result<(), String> {
    check_unlocked(&state)?;
    check_remote_lock_write_allowed(&state)?;
    let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
    write_pdf_workspace_state(&conn, &WorkbenchPdfWorkspaceState { active_id, screen })
}

#[tauri::command]
pub fn workbench_pdf_read_draft_meta(
    state: State<'_, AppState>,
    id: String,
) -> Result<Option<WorkbenchPdfDraftMeta>, String> {
    check_unlocked(&state)?;
    let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
    read_pdf_draft_meta(&conn, &state.data_dir, &id)
}

#[tauri::command]
pub fn workbench_pdf_read_source_raw(
    state: State<'_, AppState>,
    id: String,
) -> Result<tauri::ipc::Response, String> {
    check_unlocked(&state)?;
    let bytes = read_pdf_source_bytes(&state.data_dir, &id)?;
    Ok(tauri::ipc::Response::new(bytes))
}

#[tauri::command]
pub fn workbench_pdf_list_drafts(
    state: State<'_, AppState>,
    cursor_updated_at: Option<i64>,
    cursor_id: Option<String>,
    limit: Option<usize>,
    query: Option<String>,
) -> Result<WorkbenchPdfPage, String> {
    check_unlocked(&state)?;
    let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
    list_pdf_drafts(
        &conn,
        cursor_updated_at,
        cursor_id.as_deref(),
        limit.unwrap_or(12),
        query.as_deref().unwrap_or(""),
    )
}

#[tauri::command]
pub fn workbench_pdf_save_source_raw(
    state: State<'_, AppState>,
    request: tauri::ipc::Request<'_>,
) -> Result<WorkbenchPdfSaveResult, String> {
    check_unlocked(&state)?;
    check_remote_lock_write_allowed(&state)?;
    let encoded_meta = request
        .headers()
        .get("x-draft-meta-b64")
        .and_then(|v| v.to_str().ok())
        .ok_or_else(|| "缺少图纸草稿元数据".to_string())?;
    let meta_json = decode_base64_utf8_path(encoded_meta)?;
    let meta: SavePdfSourceMeta =
        serde_json::from_str(&meta_json).map_err(|e| format!("草稿元数据解析失败: {}", e))?;
    let bytes = match request.body() {
        tauri::ipc::InvokeBody::Raw(data) => {
            if data.is_empty() {
                None
            } else {
                Some(data.as_slice())
            }
        }
        _ => return Err("草稿二进制负载格式无效".to_string()),
    };
    let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
    save_pdf_source(&conn, &state.data_dir, &meta, bytes)
}

#[tauri::command]
pub fn workbench_pdf_save_markers(
    state: State<'_, AppState>,
    input: SavePdfMarkersInput,
) -> Result<i64, String> {
    check_unlocked(&state)?;
    check_remote_lock_write_allowed(&state)?;
    let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
    save_pdf_markers(&conn, &input)
}

#[tauri::command]
pub fn workbench_pdf_delete_draft(state: State<'_, AppState>, id: String) -> Result<(), String> {
    check_unlocked(&state)?;
    check_remote_lock_write_allowed(&state)?;
    let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
    delete_pdf_draft(&conn, &state.data_dir, &id)
}

#[tauri::command]
pub fn workbench_pdf_clear_all(
    state: State<'_, AppState>,
) -> Result<WorkbenchCachePruneResult, String> {
    check_unlocked(&state)?;
    check_remote_lock_write_allowed(&state)?;
    let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
    clear_all_pdf_drafts(&conn, &state.data_dir)
}

#[tauri::command]
pub fn workbench_pdf_cache_stats(
    state: State<'_, AppState>,
) -> Result<WorkbenchCacheStats, String> {
    check_unlocked(&state)?;
    let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
    Ok(get_workbench_cache_stats(&conn, &state.data_dir))
}

#[tauri::command]
pub fn workbench_pdf_prune_cache(
    state: State<'_, AppState>,
    limit_mb: Option<i64>,
    protected_id: Option<String>,
) -> Result<WorkbenchCachePruneResult, String> {
    check_unlocked(&state)?;
    check_remote_lock_write_allowed(&state)?;
    let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
    if let Some(mb) = limit_mb {
        set_workbench_cache_limit_and_prune(&conn, &state.data_dir, mb, protected_id.as_deref())
    } else {
        let current_mb = get_workbench_cache_limit_mb(&conn);
        enforce_pdf_cache_limit(
            &conn,
            &state.data_dir,
            (current_mb as u64) * 1024 * 1024,
            protected_id.as_deref(),
        )
    }
}

// ---------------- QI/QC Workbench On-Demand OCR Model Store ----------------

#[tauri::command]
pub fn workbench_ocr_list_models(state: State<'_, AppState>) -> Result<Vec<OcrModelInfo>, String> {
    check_unlocked(&state)?;
    Ok(list_ocr_models(&state.data_dir))
}

#[tauri::command]
pub async fn workbench_ocr_download_model(
    app: AppHandle,
    state: State<'_, AppState>,
    model_id: String,
) -> Result<OcrModelInfo, String> {
    check_unlocked(&state)?;
    let data_dir = state.data_dir.clone();
    download_ocr_model(&app, &data_dir, &model_id).await
}

#[tauri::command]
pub fn workbench_ocr_cancel_download(state: State<'_, AppState>) -> Result<(), String> {
    check_unlocked(&state)?;
    cancel_ocr_model_download();
    Ok(())
}

#[tauri::command]
pub fn workbench_ocr_delete_model(
    state: State<'_, AppState>,
    model_id: String,
) -> Result<OcrModelInfo, String> {
    check_unlocked(&state)?;
    delete_ocr_model(&state.data_dir, &model_id)
}

#[tauri::command]
pub fn workbench_ocr_read_model_file_raw(
    state: State<'_, AppState>,
    model_id: String,
    file_name: String,
) -> Result<tauri::ipc::Response, String> {
    check_unlocked(&state)?;
    let bytes = read_ocr_model_file(&state.data_dir, &model_id, &file_name)?;
    Ok(tauri::ipc::Response::new(bytes))
}

// ---------------- Settings, Logo, Data Dir, Backup & Restore ----------------

#[tauri::command]
pub fn get_settings(state: State<'_, AppState>) -> Result<AppSettings, String> {
    check_mandatory_unlocked(&state)?;
    let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
    load_app_settings(&conn)
}

#[tauri::command]
pub fn update_settings(
    state: State<'_, AppState>,
    input: SettingsUpdateInput,
) -> Result<AppSettings, String> {
    check_admin(&state)?;
    let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
    if let Some(u) = input.admin_username {
        let trimmed = u.trim();
        let len = trimmed.chars().count();
        if !(2..=32).contains(&len) {
            return Err("用户名长度需在 2 到 32 个字符之间".to_string());
        }
        set_setting(&conn, "admin_username", trimmed)?;
    }
    if let Some(t) = input.admin_title {
        let trimmed = t.trim();
        let final_title: String = if trimmed.is_empty() {
            DEFAULT_ADMIN_TITLE.to_string()
        } else {
            trimmed.chars().take(24).collect()
        };
        set_setting(&conn, "admin_title", &final_title)?;
    }
    if let Some(w) = input.warning_days {
        set_setting(&conn, "warning_days", &w.clamp(1, 3650).to_string())?;
    }
    if let Some(thresholds) = input.warning_thresholds {
        let cleaned = sanitize_warning_thresholds(thresholds);
        let max_days = cleaned.iter().map(|t| t.days).max().unwrap_or(60);
        let serialized = serde_json::to_string(&cleaned)
            .map_err(|e| format!("序列化预警阈值失败: {}", e))?;
        set_setting(&conn, "warning_thresholds", &serialized)?;
        set_setting(&conn, "warning_days", &max_days.to_string())?;
    }
    if let Some(enabled) = input.alert_popup_enabled {
        set_setting(&conn, "alert_popup_enabled", if enabled { "1" } else { "0" })?;
    }
    if let Some(freq) = input.alert_popup_frequency {
        set_setting(&conn, "alert_popup_frequency", &sanitize_popup_frequency(&freq))?;
    }
    if let Some(hours) = input.alert_popup_interval_hours {
        set_setting(
            &conn,
            "alert_popup_interval_hours",
            &hours.clamp(1, 168).to_string(),
        )?;
    }
    if let Some(m) = input.auto_lock_minutes {
        set_setting(&conn, "auto_lock_minutes", &m.clamp(0, 240).to_string())?;
    }
    if let Some(behavior) = input.close_behavior {
        set_setting(&conn, "close_behavior", &sanitize_close_behavior(&behavior))?;
    }
    if let Some(show) = input.show_tray_icon {
        set_setting(&conn, "show_tray_icon", if show { "1" } else { "0" })?;
    }
    if let Some(lang) = input.ui_language {
        set_setting(&conn, "ui_language", &sanitize_ui_language(&lang))?;
    }
    if let Some(mode) = input.ui_scale_mode {
        set_setting(&conn, "ui_scale_mode", &sanitize_ui_scale_mode(&mode))?;
    }
    if let Some(scale) = input.ui_scale {
        set_setting(&conn, "ui_scale", &format!("{:.2}", sanitize_ui_scale(scale)))?;
    }
    if let Some(icon_id) = input.app_icon_id {
        set_setting(&conn, "app_icon_id", icon_id.trim())?;
    }
    if let Some(compact) = input.compact_toolbar {
        set_setting(&conn, "compact_toolbar", if compact { "1" } else { "0" })?;
    }
    if let Some(show_imp) = input.show_import_button {
        set_setting(&conn, "show_import_button", if show_imp { "1" } else { "0" })?;
    }
    if let Some(nav_cfg) = input.sidebar_nav_config {
        set_setting(&conn, "sidebar_nav_config", nav_cfg.trim())?;
    }
    if let Some(days) = input.admin_session_days {
        set_setting(
            &conn,
            "admin_session_days",
            &sanitize_admin_session_days(days).to_string(),
        )?;
    }
    if let Some(keep) = input.keep_admin_session {
        set_setting(&conn, "keep_admin_session", if keep { "1" } else { "0" })?;
        if !keep {
            set_setting(&conn, "admin_session_active", "0")?;
            set_setting(&conn, "admin_session_expires_at", "")?;
            if let Ok(mut s) = state.session.lock() {
                s.admin_expires_at = None;
            }
        }
    }
    if let Some(v) = input.lock_on_hide {
        set_setting(&conn, "lock_on_hide", if v { "1" } else { "0" })?;
    }
    if let Some(v) = input.lock_on_startup {
        set_setting(&conn, "lock_on_startup", if v { "1" } else { "0" })?;
    }
    if let Some(v) = input.doc_code {
        set_setting(&conn, "doc_code", v.trim())?;
    }
    if let Some(v) = input.doc_version {
        set_setting(&conn, "doc_version", v.trim())?;
    }
    if let Some(v) = input.doc_title {
        set_setting(&conn, "doc_title", v.trim())?;
    }
    if let Some(v) = input.doc_subtitle {
        set_setting(&conn, "doc_subtitle", v.trim())?;
    }
    if let Some(v) = input.weekly_notice {
        set_setting(&conn, "weekly_notice", v.trim())?;
    }
    if let Some(v) = input.github_repo {
        set_setting(&conn, "github_repo", v.trim())?;
    }
    if let Some(v) = input.update_proxy_url {
        set_setting(&conn, "update_proxy_url", v.trim())?;
    }
    if let Some(limit_mb) = input.workbench_cache_limit_mb {
        let _ = set_workbench_cache_limit_and_prune(&conn, &state.data_dir, limit_mb, None)?;
    }
    if let Some(include_photos) = input.backup_include_photos {
        set_setting(
            &conn,
            "backup_include_photos",
            if include_photos { "1" } else { "0" },
        )?;
    }
    if let Some(include_reports) = input.backup_include_reports {
        set_setting(
            &conn,
            "backup_include_reports",
            if include_reports { "1" } else { "0" },
        )?;
    }
    if let Some(include_settings) = input.backup_include_settings {
        set_setting(
            &conn,
            "backup_include_settings",
            if include_settings { "1" } else { "0" },
        )?;
    }
    if let Some(include_wb) = input.backup_include_workbench {
        set_setting(
            &conn,
            "backup_include_workbench",
            if include_wb { "1" } else { "0" },
        )?;
    }
    load_app_settings(&conn)
}

#[tauri::command]
pub fn upload_company_logo(
    state: State<'_, AppState>,
    source_path: String,
) -> Result<String, String> {
    check_admin(&state)?;
    let new_rel = save_image_from_path(&state.data_dir, Path::new(source_path.trim()))?;
    let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
    if let Ok(Some(old)) = get_setting(&conn, "company_logo_path") {
        remove_stored_file(&state.data_dir, &old);
    }
    set_setting(&conn, "company_logo_path", &new_rel)?;
    Ok(new_rel)
}

#[tauri::command]
pub fn remove_company_logo(state: State<'_, AppState>) -> Result<(), String> {
    check_admin(&state)?;
    let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
    if let Ok(Some(old)) = get_setting(&conn, "company_logo_path") {
        remove_stored_file(&state.data_dir, &old);
    }
    set_setting(&conn, "company_logo_path", "")?;
    Ok(())
}

#[tauri::command]
pub fn upload_admin_avatar(
    state: State<'_, AppState>,
    source_path: String,
) -> Result<String, String> {
    check_admin(&state)?;
    let new_rel = save_image_from_path(&state.data_dir, Path::new(source_path.trim()))?;
    let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
    if let Ok(Some(old)) = get_setting(&conn, "admin_avatar_path") {
        remove_stored_file(&state.data_dir, &old);
    }
    set_setting(&conn, "admin_avatar_path", &new_rel)?;
    Ok(new_rel)
}

#[tauri::command]
pub fn remove_admin_avatar(state: State<'_, AppState>) -> Result<(), String> {
    check_admin(&state)?;
    let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
    if let Ok(Some(old)) = get_setting(&conn, "admin_avatar_path") {
        remove_stored_file(&state.data_dir, &old);
    }
    set_setting(&conn, "admin_avatar_path", "")?;
    Ok(())
}

#[tauri::command]
pub fn get_data_dir_info(state: State<'_, AppState>) -> Result<DataDirInfo, String> {
    check_mandatory_unlocked(&state)?;
    let db_size = fs::metadata(&state.db_path).map(|m| m.len()).unwrap_or(0);
    let img_size = dir_total_size(&state.data_dir.join("images"));
    let rep_size = dir_total_size(&state.data_dir.join("reports"));
    let (instrument_count, report_count, wb_stats) = if let Ok(conn) = state.db.lock() {
        let ic: usize = conn
            .query_row("SELECT COUNT(*) FROM instruments", [], |r| r.get(0))
            .unwrap_or(0);
        let rc: usize = conn
            .query_row("SELECT COUNT(*) FROM calibration_reports", [], |r| r.get(0))
            .unwrap_or(0);
        let wb = get_workbench_cache_stats(&conn, &state.data_dir);
        (ic, rc, wb)
    } else {
        (
            0,
            0,
            WorkbenchCacheStats {
                total_bytes: 0,
                draft_count: 0,
                limit_bytes: 1024 * 1024 * 1024,
                limit_mb: 1024,
            },
        )
    };

    Ok(DataDirInfo {
        data_dir: state.data_dir.to_string_lossy().to_string(),
        db_size_bytes: db_size,
        attachments_size_bytes: img_size + rep_size,
        workbench_cache_bytes: wb_stats.total_bytes,
        workbench_draft_count: wb_stats.draft_count,
        workbench_cache_limit_mb: wb_stats.limit_mb,
        instrument_count,
        report_count,
        app_version: env!("CARGO_PKG_VERSION").to_string(),
    })
}

#[tauri::command]
pub fn open_data_dir(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    check_admin_readonly_ok(&state)?;
    app.opener()
        .open_path(state.data_dir.to_string_lossy().as_ref(), None::<&str>)
        .map_err(|e| format!("打开数据目录失败: {}", e))
}

#[tauri::command]
pub fn create_local_backup(
    state: State<'_, AppState>,
    dest_zip_path: String,
    include_workbench: Option<bool>,
) -> Result<BackupResult, String> {
    check_admin_readonly_ok(&state)?;
    let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
    let mut scope = get_backup_scope_options(&conn);
    if let Some(wb) = include_workbench {
        scope.include_workbench = wb;
    }
    create_backup_with_scope(&conn, &state.data_dir, Path::new(dest_zip_path.trim()), scope)
}

#[tauri::command]
pub fn restore_local_backup(
    state: State<'_, AppState>,
    src_zip_path: String,
) -> Result<RestoreResult, String> {
    check_admin(&state)?;
    let mut conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
    restore_backup(
        &mut conn,
        &state.db_path,
        &state.data_dir,
        Path::new(src_zip_path.trim()),
    )
}

fn resolve_default_downloads_dir(app: &AppHandle) -> Result<PathBuf, String> {
    if let Ok(dir) = app.path().download_dir() {
        return Ok(dir);
    }
    if let Ok(home) = app.path().home_dir() {
        return Ok(home.join("Downloads"));
    }
    Err("无法获取系统默认下载目录".to_string())
}

#[tauri::command]
pub fn get_default_downloads_dir(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<String, String> {
    check_mandatory_unlocked(&state)?;
    let dir = resolve_default_downloads_dir(&app)?;
    Ok(dir.to_string_lossy().to_string())
}

#[tauri::command]
pub fn open_folder_path(
    app: AppHandle,
    state: State<'_, AppState>,
    folder_path: String,
) -> Result<(), String> {
    check_mandatory_unlocked(&state)?;
    let trimmed = folder_path.trim();
    if trimmed.is_empty() {
        return Err("目录路径为空".to_string());
    }
    let path = Path::new(trimmed);
    let target = if path.is_file() {
        path.parent().unwrap_or(path)
    } else {
        path
    };
    app.opener()
        .open_path(target.to_string_lossy().as_ref(), None::<&str>)
        .map_err(|e| format!("打开目录失败: {}", e))
}

#[tauri::command]
pub fn reset_app_with_backup(
    app: AppHandle,
    state: State<'_, AppState>,
    admin_password: String,
    backup_dir: Option<String>,
) -> Result<ResetAppResult, String> {
    check_admin(&state)?;

    let mut conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
    let stored_hash = get_setting(&conn, "admin_password_hash")?
        .ok_or_else(|| "管理员密码未初始化".to_string())?;
    if !verify_password(&admin_password, &stored_hash) {
        return Err("管理员密码错误，已取消初始化".to_string());
    }

    let instrument_count: usize = conn
        .query_row("SELECT COUNT(*) FROM instruments", [], |r| r.get(0))
        .unwrap_or(0);
    let report_count: usize = conn
        .query_row("SELECT COUNT(*) FROM calibration_reports", [], |r| r.get(0))
        .unwrap_or(0);

    let target_backup_dir = if instrument_count > 0 || report_count > 0 {
        let dir = match backup_dir {
            Some(ref raw) if !raw.trim().is_empty() => PathBuf::from(raw.trim()),
            _ => resolve_default_downloads_dir(&app)?,
        };
        Some(dir)
    } else {
        None
    };

    let backup = reset_app_data_with_backup(
        &mut conn,
        &state.db_path,
        &state.data_dir,
        target_backup_dir.as_deref(),
    )?;

    let mandatory_required = totp::enforce_mandatory_totp_on_startup(&conn, &state.data_dir)?;

    let mut session = state.session.lock().map_err(|_| "状态锁异常".to_string())?;
    session.is_admin = false;
    session.is_locked = false;
    session.mandatory_totp_required = mandatory_required;
    session.admin_expires_at = None;
    session.pending_totp_secret = None;

    let auth = build_auth_status(&conn, &session)?;
    emit_auth_status(&app, &auth);
    drop(session);
    drop(conn);

    if let Ok(rl_status) = refresh_cached_remote_lock_from_db(state.inner()) {
        emit_remote_lock_status(&app, &rl_status);
    }
    trigger_remote_lock_check_debounced(&app, 0);

    Ok(ResetAppResult { backup, auth })
}

// ---------------- Updates ----------------

fn resolve_effective_repo(override_val: Option<String>, saved_val: &str) -> String {
    match override_val {
        Some(v) => {
            let trimmed = v.trim();
            if trimmed.is_empty() {
                DEFAULT_GITHUB_REPO.to_string()
            } else {
                trimmed.to_string()
            }
        }
        None => {
            let saved = saved_val.trim();
            if saved.is_empty() {
                DEFAULT_GITHUB_REPO.to_string()
            } else {
                saved.to_string()
            }
        }
    }
}

#[tauri::command]
pub async fn check_for_updates(
    app: AppHandle,
    state: State<'_, AppState>,
    github_repo_override: Option<String>,
    proxy_override: Option<String>,
) -> Result<UpdateCheckResult, String> {
    check_mandatory_unlocked_allow_updater(&state)?;
    let (repo, proxy) = {
        let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
        let settings = load_app_settings(&conn)?;
        (
            resolve_effective_repo(github_repo_override, &settings.github_repo),
            proxy_override.unwrap_or(settings.update_proxy_url),
        )
    };
    let (result, pending) = check_github_release(&app, &repo, &proxy).await?;
    if let Ok(mut guard) = state.pending_update.lock() {
        *guard = pending;
    }
    Ok(result)
}

#[tauri::command]
pub async fn download_and_launch_update(
    app: AppHandle,
    state: State<'_, AppState>,
    github_repo_override: Option<String>,
    proxy_override: Option<String>,
) -> Result<String, String> {
    check_mandatory_unlocked_allow_updater(&state)?;
    let (repo, proxy) = {
        let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
        let settings = load_app_settings(&conn)?;
        (
            resolve_effective_repo(github_repo_override, &settings.github_repo),
            proxy_override.unwrap_or(settings.update_proxy_url),
        )
    };
    let pending = state
        .pending_update
        .lock()
        .ok()
        .and_then(|guard| guard.clone());

    state.allow_exit.store(true, Ordering::SeqCst);
    let res = download_and_install_update(&app, pending, &repo, &proxy).await;
    if res.is_err() {
        state.allow_exit.store(false, Ordering::SeqCst);
    }
    res
}

#[tauri::command]
pub async fn fetch_release_history(
    state: State<'_, AppState>,
    github_repo_override: Option<String>,
    proxy_override: Option<String>,
) -> Result<Vec<ReleaseHistoryItem>, String> {
    check_mandatory_unlocked_allow_updater(&state)?;
    let (repo, proxy) = {
        let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
        let settings = load_app_settings(&conn)?;
        (
            resolve_effective_repo(github_repo_override, &settings.github_repo),
            proxy_override.unwrap_or(settings.update_proxy_url),
        )
    };
    fetch_github_release_history(&repo, &proxy).await
}

// ---------------- S3-Compatible Cloud Sync (Optional E2EE) ----------------

struct SyncBusyGuard<'a>(&'a AtomicBool);

impl<'a> SyncBusyGuard<'a> {
    fn acquire(flag: &'a AtomicBool) -> Result<Self, String> {
        if flag
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .is_err()
        {
            return Err("已有同步任务正在进行中，请稍候".to_string());
        }
        Ok(Self(flag))
    }
}

impl Drop for SyncBusyGuard<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

#[tauri::command]
pub fn get_sync_config(state: State<'_, AppState>) -> Result<SyncConfigView, String> {
    check_unlocked(&state)?;
    let cfg = load_sync_config(&state.data_dir);
    Ok(cfg.to_view())
}

#[tauri::command]
pub fn save_sync_config(
    state: State<'_, AppState>,
    input: SaveSyncConfigInput,
) -> Result<SyncConfigView, String> {
    check_admin(&state)?;
    let existing = load_sync_config(&state.data_dir);
    let updated = apply_sync_config_update(&existing, input)?;
    save_sync_config_file(&state.data_dir, &updated)?;
    Ok(updated.to_view())
}

#[tauri::command]
pub async fn test_sync_connection(
    state: State<'_, AppState>,
    input: TestSyncConfigInput,
) -> Result<SyncTestResult, String> {
    check_admin(&state)?;
    let stored = load_sync_config(&state.data_dir);
    let (creds, e2ee_enabled, passphrase) = resolve_test_config(&stored, input)?;
    test_s3_sync_connection(creds, e2ee_enabled, &passphrase).await
}

#[tauri::command]
pub async fn check_sync_status(state: State<'_, AppState>) -> Result<SyncStatusResult, String> {
    check_unlocked(&state)?;
    let cfg = load_sync_config(&state.data_dir);
    let scope = cfg.sync_scope();
    let local = {
        let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
        compute_local_ledger_summary_with_scope(&conn, scope)?
    };
    check_remote_sync_status(&cfg, &local).await
}

async fn run_push_internal(
    app: &AppHandle,
    state: &State<'_, AppState>,
    force: bool,
) -> Result<SyncActionResult, String> {
    let mut cfg = load_sync_config(&state.data_dir);
    let scope = cfg.sync_scope();
    let (db_bytes, local) = {
        let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
        build_clean_sync_db_snapshot_with_scope(&conn, scope)?
    };
    execute_push(app, &mut cfg, &state.data_dir, db_bytes, local, force).await
}

async fn run_pull_internal(
    app: &AppHandle,
    state: &State<'_, AppState>,
    force: bool,
) -> Result<SyncActionResult, String> {
    let mut cfg = load_sync_config(&state.data_dir);
    let local_scope = cfg.sync_scope();
    let local = {
        let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
        compute_local_ledger_summary_with_scope(&conn, local_scope)?
    };

    let prepared = download_pull_payload(app, &cfg, &state.data_dir, &local, force).await?;
    let effective_scope = local_scope.intersect(prepared.manifest.sync_scope());

    let _ = app.emit(
        "sync-progress",
        SyncProgressEvent {
            phase: "applying".to_string(),
            message: "正在安全应用云端台账与附件...".to_string(),
            current: 1,
            total: 1,
            percent: 94.0,
        },
    );

    let create_safety_backup = local.instrument_count > 0 || local.report_count > 0;
    let apply_res = {
        let mut conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
        apply_pulled_snapshot_locally_with_scope(
            &mut conn,
            &state.db_path,
            &state.data_dir,
            &prepared.staged_db_path,
            &prepared.staged_blobs_dir,
            &prepared.manifest.blobs,
            create_safety_backup,
            effective_scope,
        )
    };
    let _ = fs::remove_dir_all(&prepared.staging_root);
    let safety_backup_path = apply_res?;

    // Compute exact post-apply canonical hash and update local sync cursor
    let (final_hash, final_ic, final_rc) = {
        let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
        let s = compute_local_ledger_summary_with_scope(&conn, local_scope)?;
        (s.canonical_hash, s.instrument_count, s.report_count)
    };

    let now = now_iso();
    cfg.last_synced_rev = prepared.manifest.revision;
    cfg.last_synced_db_hash = final_hash;
    cfg.last_synced_at = now.clone();
    save_sync_config_file(&state.data_dir, &cfg)?;

    let _ = app.emit(
        "sync-progress",
        SyncProgressEvent {
            phase: "done".to_string(),
            message: "拉取完成".to_string(),
            current: 1,
            total: 1,
            percent: 100.0,
        },
    );

    Ok(SyncActionResult {
        direction: "pull".to_string(),
        revision: prepared.manifest.revision,
        instrument_count: final_ic,
        report_count: final_rc,
        transferred_blobs: prepared.downloaded_blobs,
        skipped_blobs: prepared.skipped_blobs,
        db_bytes: prepared.manifest.db_compressed_bytes,
        encrypted: prepared.manifest.encryption.is_some(),
        synced_at: now,
        safety_backup_path,
        message: format!(
            "拉取成功（版本 r{}，下载 {} 个附件，复用 {} 个本地附件）",
            prepared.manifest.revision, prepared.downloaded_blobs, prepared.skipped_blobs
        ),
    })
}

#[tauri::command]
pub async fn sync_push(
    app: AppHandle,
    state: State<'_, AppState>,
    force: Option<bool>,
) -> Result<SyncActionResult, String> {
    check_admin(&state)?;
    let _guard = SyncBusyGuard::acquire(&state.sync_in_flight)?;
    run_push_internal(&app, &state, force.unwrap_or(false)).await
}

#[tauri::command]
pub async fn sync_pull(
    app: AppHandle,
    state: State<'_, AppState>,
    force: Option<bool>,
) -> Result<SyncActionResult, String> {
    check_admin(&state)?;
    let _guard = SyncBusyGuard::acquire(&state.sync_in_flight)?;
    run_pull_internal(&app, &state, force.unwrap_or(false)).await
}

#[tauri::command]
pub async fn sync_now(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<SyncActionResult, String> {
    check_admin(&state)?;
    let _guard = SyncBusyGuard::acquire(&state.sync_in_flight)?;

    let cfg = load_sync_config(&state.data_dir);
    if !cfg.is_configured() || !cfg.enabled {
        return Err("请先配置并启用 S3 云端同步".to_string());
    }

    let local_scope = cfg.sync_scope();
    let local = {
        let conn = state.db.lock().map_err(|_| "数据库锁异常".to_string())?;
        compute_local_ledger_summary_with_scope(&conn, local_scope)?
    };
    let status = check_remote_sync_status(&cfg, &local).await?;

    if let Some(ref pwd_err) = status.passphrase_error {
        return Err(pwd_err.clone());
    }

    match status.state.as_str() {
        "up_to_date" => {
            let synced_at = if let Some(remote_rev) = status.remote_revision {
                if cfg.last_synced_rev != remote_rev || cfg.last_synced_db_hash != local.canonical_hash {
                    let mut updated_cfg = cfg.clone();
                    let now = now_iso();
                    updated_cfg.last_synced_rev = remote_rev;
                    updated_cfg.last_synced_db_hash = local.canonical_hash.clone();
                    updated_cfg.last_synced_at = now.clone();
                    let _ = save_sync_config_file(&state.data_dir, &updated_cfg);
                    now
                } else if cfg.last_synced_at.is_empty() {
                    now_iso()
                } else {
                    cfg.last_synced_at.clone()
                }
            } else if cfg.last_synced_at.is_empty() {
                now_iso()
            } else {
                cfg.last_synced_at.clone()
            };
            Ok(SyncActionResult {
                direction: "noop".to_string(),
                revision: status.remote_revision.unwrap_or(cfg.last_synced_rev),
                instrument_count: local.instrument_count,
                report_count: local.report_count,
                transferred_blobs: 0,
                skipped_blobs: local.referenced_blobs.len(),
                db_bytes: 0,
                encrypted: status.remote_encrypted,
                synced_at,
                safety_backup_path: None,
                message: status.summary,
            })
        }
        "local_ahead" => run_push_internal(&app, &state, false).await,
        "remote_ahead" => run_pull_internal(&app, &state, false).await,
        "conflict" => Err(format!("CONFLICT:{}", status.summary)),
        _ => Err(status.summary),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decode_base64_utf8_path_handles_unicode_and_spaces() {
        let sample = "/Users/demo/工程图纸/10008420-AD-气泡图 (已标记).pdf";
        let encoded = base64::engine::general_purpose::STANDARD.encode(sample.as_bytes());
        assert_eq!(decode_base64_utf8_path(&encoded).unwrap(), sample);
    }

    #[test]
    fn decode_base64_utf8_path_rejects_empty() {
        let encoded = base64::engine::general_purpose::STANDARD.encode("   ".as_bytes());
        assert!(decode_base64_utf8_path(&encoded).is_err());
    }

    #[test]
    fn focus_debounce_relaxes_only_when_ws_healthy_and_non_blocking() {
        // Immediate callers (e.g. reset_app) always stay at 0s.
        assert_eq!(effective_focus_debounce_secs(0, true, false, false, Some(7200)), 0);
        // Healthy WS + normal state relaxes 15s focus trigger to 5 min.
        assert_eq!(effective_focus_debounce_secs(15, true, false, false, Some(7200)), 300);
        // WS offline, blocking lock, sync error, or expiring lease keeps snappy 15s fallback.
        assert_eq!(effective_focus_debounce_secs(15, false, false, false, Some(7200)), 15);
        assert_eq!(effective_focus_debounce_secs(15, true, true, false, Some(7200)), 15);
        assert_eq!(effective_focus_debounce_secs(15, true, false, true, Some(7200)), 15);
        assert_eq!(effective_focus_debounce_secs(15, true, false, false, Some(1200)), 15);
    }

    #[test]
    fn periodic_poll_relaxes_to_30_min_when_ws_healthy() {
        assert_eq!(effective_remote_lock_poll_secs(60, true, false, Some(7200)), 1800);
        // Respects larger server-configured interval (e.g. 3600s).
        assert_eq!(effective_remote_lock_poll_secs(3600, true, false, Some(7200)), 3600);
        // Falls back to server interval if WS offline, sync failed, or lease nearly expired.
        assert_eq!(effective_remote_lock_poll_secs(60, false, false, Some(7200)), 60);
        assert_eq!(effective_remote_lock_poll_secs(60, true, true, Some(7200)), 60);
        assert_eq!(effective_remote_lock_poll_secs(60, true, false, Some(900)), 60);
    }
}
