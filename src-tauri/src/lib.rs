mod app_icon;
mod auth;
mod backup;
mod commands;
mod db;
mod models;
mod ocr_models;
mod remote_lock;
mod s3_client;
mod storage;
mod sync_crypto;
mod totp;
mod sync_engine;
mod updater;
mod workbench_store;
#[cfg(windows)]
mod windows_icon;

use std::borrow::Cow;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::TrayIconBuilder;
#[cfg(not(target_os = "macos"))]
use tauri::tray::{MouseButton, MouseButtonState, TrayIconEvent};
use tauri::{AppHandle, Emitter, LogicalSize, Manager, PhysicalSize, WebviewWindowBuilder};

use crate::app_icon::{apply_app_icon_by_id, DEFAULT_APP_ICON_ID};
use crate::auth::SessionState;
use crate::commands::{
    hide_main_window_and_maybe_lock, lock_app_from_tray, show_main_window,
    spawn_remote_lock_monitor, trigger_remote_lock_check_debounced, AppState,
};
use crate::db::{
    get_setting, init_db, is_account_initialized, is_app_lock_configured, load_custom_app_icons,
    load_close_behavior, resolve_startup_admin_session, set_setting,
};
use crate::storage::{
    ensure_storage_dirs, migrate_legacy_data_dir_if_needed, resolve_app_paths,
};

const WINDOW_WIDTH_KEY: &str = "window_width";
const WINDOW_HEIGHT_KEY: &str = "window_height";
const WINDOW_MAXIMIZED_KEY: &str = "window_maximized";
const MIN_SAVED_WINDOW_WIDTH: f64 = 1024.0;
const MIN_SAVED_WINDOW_HEIGHT: f64 = 680.0;
const MAX_SAVED_WINDOW_DIMENSION: f64 = 10000.0;
const WINDOW_SIZE_SAVE_DEBOUNCE_MS: u64 = 300;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct WindowSizeSnapshot {
    width: Option<u32>,
    height: Option<u32>,
    maximized: bool,
}

struct WindowSizeTrackerInner {
    current: WindowSizeSnapshot,
    persisted: WindowSizeSnapshot,
}

struct WindowSizeTracker {
    state: Mutex<WindowSizeTrackerInner>,
    save_seq: AtomicU64,
}

impl WindowSizeTracker {
    fn new(initial: WindowSizeSnapshot) -> Self {
        Self {
            state: Mutex::new(WindowSizeTrackerInner {
                current: initial,
                persisted: initial,
            }),
            save_seq: AtomicU64::new(0),
        }
    }
}

fn parse_saved_window_dimension(raw: Option<String>, min_val: f64) -> Option<u32> {
    let val = raw?.trim().parse::<f64>().ok()?;
    if !val.is_finite() || val < min_val || val > MAX_SAVED_WINDOW_DIMENSION {
        return None;
    }
    Some(val.round() as u32)
}

fn clamp_window_size_to_work_area(width: f64, height: f64, work_w: f64, work_h: f64) -> (f64, f64) {
    let min_w = MIN_SAVED_WINDOW_WIDTH.min(work_w);
    let min_h = MIN_SAVED_WINDOW_HEIGHT.min(work_h);
    (
        width.min(work_w).max(min_w).round(),
        height.min(work_h).max(min_h).round(),
    )
}

fn is_binary_static_asset_path(path: &str) -> bool {
    let lower = path.to_ascii_lowercase();
    lower.ends_with(".bcmap")
        || lower.ends_with(".pfb")
        || lower.ends_with(".icc")
        || lower.ends_with(".onnx")
}

fn looks_like_html_document(bytes: &[u8]) -> bool {
    let mut slice = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(bytes);
    loop {
        let trimmed_start = slice
            .iter()
            .position(|b| !matches!(b, b' ' | b'\t' | b'\r' | b'\n' | 0x0C))
            .unwrap_or(slice.len());
        slice = &slice[trimmed_start..];
        if let Some(after_comment) = slice.strip_prefix(b"<!--") {
            if let Some(end_idx) = after_comment.windows(3).position(|w| w == b"-->") {
                slice = &after_comment[end_idx + 3..];
                continue;
            }
            return false;
        }
        break;
    }
    if !slice.starts_with(b"<") {
        return false;
    }
    let prefix_len = slice.len().min(32);
    let prefix = String::from_utf8_lossy(&slice[..prefix_len]).to_ascii_lowercase();
    if let Some(rest) = prefix.strip_prefix("<!doctype") {
        let rest = rest.trim_start();
        if let Some(after_html) = rest.strip_prefix("html") {
            return after_html.is_empty()
                || after_html.starts_with(|c: char| c.is_ascii_whitespace() || c == '>');
        }
        return false;
    }
    for tag in ["<html", "<head", "<body"] {
        if let Some(rest) = prefix.strip_prefix(tag) {
            if rest.is_empty()
                || rest.starts_with(|c: char| c.is_ascii_whitespace() || c == '>' || c == '/')
            {
                return true;
            }
        }
    }
    false
}

/// Tauri's embedded asset protocol falls back to `text/html` for extensions not known to
/// `tauri_utils::mime_type::MimeType::parse` or `infer` (e.g. PDF.js `.bcmap`, `.pfb`, `.icc`).
/// Rewrite those valid binary payloads to `application/octet-stream` while preserving `text/html`
/// if Tauri genuinely fell back to `index.html`.
fn fix_binary_asset_content_type(
    request: &tauri::http::Request<Vec<u8>>,
    response: &mut tauri::http::Response<Cow<'static, [u8]>>,
) {
    if !is_binary_static_asset_path(request.uri().path()) {
        return;
    }
    if response.body().is_empty() || looks_like_html_document(response.body()) {
        return;
    }
    let is_html_header = response
        .headers()
        .get(tauri::http::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .map(|v| v.to_ascii_lowercase().contains("text/html"))
        .unwrap_or(true);
    if is_html_header {
        response.headers_mut().insert(
            tauri::http::header::CONTENT_TYPE,
            tauri::http::HeaderValue::from_static("application/octet-stream"),
        );
    }
}

fn flush_window_size(app: &AppHandle) {
    let Some(tracker) = app.try_state::<WindowSizeTracker>() else {
        return;
    };
    let snapshot = {
        let Ok(guard) = tracker.state.lock() else {
            return;
        };
        if guard.current == guard.persisted {
            return;
        }
        guard.current
    };

    let Some(app_state) = app.try_state::<AppState>() else {
        return;
    };
    let saved_ok = if let Ok(conn) = app_state.db.lock() {
        let mut ok = true;
        if let Some(w) = snapshot.width {
            ok &= set_setting(&conn, WINDOW_WIDTH_KEY, &w.to_string()).is_ok();
        }
        if let Some(h) = snapshot.height {
            ok &= set_setting(&conn, WINDOW_HEIGHT_KEY, &h.to_string()).is_ok();
        }
        ok &= set_setting(
            &conn,
            WINDOW_MAXIMIZED_KEY,
            if snapshot.maximized { "1" } else { "0" },
        )
        .is_ok();
        ok
    } else {
        false
    };

    if saved_ok {
        if let Ok(mut guard) = tracker.state.lock() {
            guard.persisted = snapshot;
        }
    }
}

fn record_window_resize(window: &tauri::Window, physical_size: PhysicalSize<u32>) {
    if !window.is_visible().unwrap_or(false)
        || window.is_minimized().unwrap_or(false)
        || window.is_fullscreen().unwrap_or(false)
    {
        return;
    }

    let app = window.app_handle();
    let Some(tracker) = app.try_state::<WindowSizeTracker>() else {
        return;
    };

    let maximized = window.is_maximized().unwrap_or(false);
    let mut next_size: Option<(u32, u32)> = None;
    if !maximized {
        let scale = window.scale_factor().unwrap_or(1.0);
        if !scale.is_finite() || scale <= 0.0 {
            return;
        }
        let logical = physical_size.to_logical::<f64>(scale);
        if !logical.width.is_finite() || !logical.height.is_finite() {
            return;
        }
        let w = logical.width.round();
        let h = logical.height.round();
        if w < MIN_SAVED_WINDOW_WIDTH
            || h < MIN_SAVED_WINDOW_HEIGHT
            || w > MAX_SAVED_WINDOW_DIMENSION
            || h > MAX_SAVED_WINDOW_DIMENSION
        {
            return;
        }
        next_size = Some((w as u32, h as u32));
    }

    let dirty = {
        let Ok(mut guard) = tracker.state.lock() else {
            return;
        };
        let mut updated = guard.current;
        if maximized {
            updated.maximized = true;
        } else if let Some((w, h)) = next_size {
            updated.width = Some(w);
            updated.height = Some(h);
            updated.maximized = false;
        }
        if updated == guard.current {
            false
        } else {
            guard.current = updated;
            guard.current != guard.persisted
        }
    };

    if dirty {
        let seq = tracker.save_seq.fetch_add(1, Ordering::SeqCst) + 1;
        let app_handle = app.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(WINDOW_SIZE_SAVE_DEBOUNCE_MS));
            if let Some(t) = app_handle.try_state::<WindowSizeTracker>() {
                if t.save_seq.load(Ordering::SeqCst) == seq {
                    flush_window_size(&app_handle);
                }
            }
        });
    }
}

fn build_tray_menu(app: &AppHandle, is_en: bool) -> Result<Menu<tauri::Wry>, tauri::Error> {
    let show_label = if is_en { "Show Window" } else { "显示主窗口" };
    let lock_label = if is_en { "Lock App" } else { "锁定应用" };
    let quit_label = if is_en { "Quit" } else { "退出程序" };
    let show_item = MenuItem::with_id(app, "tray_show", show_label, true, None::<&str>)?;
    let lock_item = MenuItem::with_id(app, "tray_lock", lock_label, true, None::<&str>)?;
    let sep = PredefinedMenuItem::separator(app)?;
    let quit_item = MenuItem::with_id(app, "tray_quit", quit_label, true, None::<&str>)?;
    Menu::with_items(app, &[&show_item, &lock_item, &sep, &quit_item])
}

pub fn apply_tray_visibility(app: &AppHandle, visible: bool) {
    if let Some(tray) = app.tray_by_id("main-tray") {
        let _ = tray.set_visible(visible);
    }
}

pub fn refresh_tray_language(app: &AppHandle, lang: &str) {
    let is_en = lang.trim().eq_ignore_ascii_case("en");
    if let Some(tray) = app.tray_by_id("main-tray") {
        if let Ok(menu) = build_tray_menu(app, is_en) {
            let _ = tray.set_menu(Some(menu));
        }
    }
}

fn setup_tray(
    app: &tauri::App,
    visible: bool,
    is_en: bool,
) -> Result<(), Box<dyn std::error::Error>> {
    let menu = build_tray_menu(app.handle(), is_en)?;

    let mut builder = TrayIconBuilder::with_id("main-tray")
        .menu(&menu)
        .tooltip("InstrumentLedger");

    #[cfg(target_os = "macos")]
    {
        let tray_icon =
            tauri::image::Image::from_bytes(include_bytes!("../icons/tray-template.png"))?;
        builder = builder
            .icon(tray_icon)
            .icon_as_template(true)
            .show_menu_on_left_click(true);
    }

    #[cfg(not(target_os = "macos"))]
    {
        if let Some(icon) = app.default_window_icon().cloned() {
            builder = builder.icon(icon);
        }
        builder = builder.show_menu_on_left_click(false);
    }

    builder
        .on_menu_event(|app, event| match event.id().as_ref() {
            "tray_show" => {
                show_main_window(app);
            }
            "tray_lock" => {
                lock_app_from_tray(app);
            }
            "tray_quit" => {
                flush_window_size(app);
                let state = app.state::<AppState>();
                state.allow_exit.store(true, Ordering::SeqCst);
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            #[cfg(not(target_os = "macos"))]
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main_window(tray.app_handle());
            }
            #[cfg(target_os = "macos")]
            let _ = (tray, event);
        })
        .build(app)?;

    if !visible {
        apply_tray_visibility(app.handle(), false);
    }

    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _, _| {
        show_main_window(app);
    }));

    let app = builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            let app_data_dir = app
                .path()
                .app_data_dir()
                .map_err(|e| format!("获取应用数据目录失败: {}", e))?;
            let resolved_paths = resolve_app_paths(&app_data_dir);
            let data_dir = resolved_paths.data_dir;
            if resolved_paths.using_install_dir {
                let legacy_data_dir = app_data_dir.join("data");
                if let Err(err) = migrate_legacy_data_dir_if_needed(&legacy_data_dir, &data_dir) {
                    eprintln!("迁移旧版数据目录失败（将继续使用安装目录）: {}", err);
                }
            }
            ensure_storage_dirs(&data_dir)?;
            let db_path = data_dir.join("ledger.db");
            let conn = init_db(&db_path)?;
            let mandatory_totp_required = totp::enforce_mandatory_totp_on_startup(&conn, &data_dir)?;
            let hardware_device_id = remote_lock::resolve_hardware_device_id(&data_dir);
            let app_version = app.package_info().version.to_string();
            let startup_remote_lock = remote_lock::evaluate_from_db(
                &conn,
                &data_dir,
                &hardware_device_id,
                &app_version,
            )?;

            // Restore persisted admin session (with expiry validation) and app-lock state independently
            let initialized = is_account_initialized(&conn)?;
            let (restore_admin, admin_expires_at) = resolve_startup_admin_session(&conn)?;

            let (app_lock_ready, _) = is_app_lock_configured(&conn)?;
            let was_locked = get_setting(&conn, "app_lock_active")?.as_deref() == Some("1");
            let lock_on_startup = get_setting(&conn, "lock_on_startup")?.as_deref() == Some("1");
            let start_locked = initialized && app_lock_ready && (was_locked || lock_on_startup);
            if start_locked && !was_locked {
                let _ = set_setting(&conn, "app_lock_active", "1");
            } else if !app_lock_ready && was_locked {
                let _ = set_setting(&conn, "app_lock_active", "0");
            }

            let show_tray_icon = get_setting(&conn, "show_tray_icon")?.as_deref() != Some("0");
            let ui_language = get_setting(&conn, "ui_language")?.unwrap_or_default();
            let is_en_tray = ui_language.trim().eq_ignore_ascii_case("en");
            let startup_icon_id = get_setting(&conn, "app_icon_id")?
                .unwrap_or_else(|| DEFAULT_APP_ICON_ID.to_string());
            let startup_custom_icons = load_custom_app_icons(&conn);
            let saved_window_width = parse_saved_window_dimension(
                get_setting(&conn, WINDOW_WIDTH_KEY)?,
                MIN_SAVED_WINDOW_WIDTH,
            );
            let saved_window_height = parse_saved_window_dimension(
                get_setting(&conn, WINDOW_HEIGHT_KEY)?,
                MIN_SAVED_WINDOW_HEIGHT,
            );
            let saved_window_maximized =
                get_setting(&conn, WINDOW_MAXIMIZED_KEY)?.as_deref() == Some("1");
            let data_dir_for_icon = data_dir.clone();

            #[cfg(windows)]
            if let Err(err) = windows_icon::set_app_id(&app.config().identifier) {
                eprintln!("设置 Windows 应用标识失败: {err}");
            }

            app.manage(WindowSizeTracker::new(WindowSizeSnapshot {
                width: saved_window_width,
                height: saved_window_height,
                maximized: saved_window_maximized,
            }));

            app.manage(AppState {
                db: Mutex::new(conn),
                session: Mutex::new(SessionState {
                    is_admin: restore_admin,
                    is_locked: start_locked,
                    mandatory_totp_required,
                    admin_expires_at,
                    ..Default::default()
                }),
                remote_lock: Mutex::new(startup_remote_lock),
                device_id: hardware_device_id,
                app_version,
                remote_lock_last_attempt_ms: AtomicU64::new(0),
                remote_lock_in_flight: AtomicBool::new(false),
                remote_lock_resync_pending: AtomicBool::new(false),
                remote_lock_state_ack_pending: AtomicBool::new(false),
                remote_lock_ws_connected: AtomicBool::new(false),
                pending_update: Mutex::new(None),
                allow_exit: AtomicBool::new(false),
                sync_in_flight: AtomicBool::new(false),
                data_dir,
                db_path,
            });
            spawn_remote_lock_monitor(app.handle().clone());

            if let Some(win_cfg) = app.config().app.windows.first() {
                if app.get_webview_window(&win_cfg.label).is_none() {
                    let mut builder = WebviewWindowBuilder::from_config(app.handle(), win_cfg)?;
                    if let (Some(w), Some(h)) = (saved_window_width, saved_window_height) {
                        builder = builder.inner_size(w as f64, h as f64).center();
                    }
                    if saved_window_maximized {
                        builder = builder.maximized(true);
                    }
                    #[cfg(windows)]
                    {
                        builder = builder.decorations(false).title("InstrumentLedger");
                    }
                    if let Some(webview_dir) = resolved_paths.webview_data_dir {
                        builder = builder.data_directory(webview_dir);
                    }
                    builder = builder.on_web_resource_request(|request, response| {
                        fix_binary_asset_content_type(&request, response);
                    });
                    let win = builder.build()?;
                    if !saved_window_maximized {
                        if let (Some(w), Some(h)) = (saved_window_width, saved_window_height) {
                            if let Ok(Some(monitor)) = win.current_monitor() {
                                let scale = monitor.scale_factor();
                                if scale.is_finite() && scale > 0.0 {
                                    let work = monitor.work_area().size.to_logical::<f64>(scale);
                                    let (cw, ch) = clamp_window_size_to_work_area(
                                        w as f64,
                                        h as f64,
                                        work.width,
                                        work.height,
                                    );
                                    if (cw - w as f64).abs() >= 1.0
                                        || (ch - h as f64).abs() >= 1.0
                                    {
                                        let _ = win.set_size(LogicalSize::new(cw, ch));
                                        let _ = win.center();
                                    }
                                }
                            }
                        }
                    }
                }
            }

            setup_tray(app, show_tray_icon, is_en_tray)?;
            if cfg!(windows) || startup_icon_id != DEFAULT_APP_ICON_ID {
                if let Err(err) = apply_app_icon_by_id(
                    app.handle(),
                    &data_dir_for_icon,
                    &startup_icon_id,
                    &startup_custom_icons,
                ) {
                    eprintln!("{err}");
                }
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() != "main" {
                return;
            }
            match event {
                tauri::WindowEvent::Resized(size) => {
                    record_window_resize(window, *size);
                }
                tauri::WindowEvent::Focused(true) => {
                    trigger_remote_lock_check_debounced(window.app_handle(), 15);
                }
                tauri::WindowEvent::Destroyed => {
                    flush_window_size(window.app_handle());
                }
                tauri::WindowEvent::CloseRequested { api, .. } => {
                    flush_window_size(window.app_handle());
                    let state = window.state::<AppState>();
                    if state.allow_exit.load(Ordering::SeqCst) {
                        return;
                    }
                    if state
                        .session
                        .lock()
                        .is_ok_and(|s| s.mandatory_totp_required)
                        || state.remote_lock.lock().is_ok_and(|r| r.is_blocking)
                    {
                        state.allow_exit.store(true, Ordering::SeqCst);
                        window.app_handle().exit(0);
                        return;
                    }
                    let close_behavior = state
                        .db
                        .lock()
                        .map(|conn| load_close_behavior(&conn))
                        .unwrap_or_else(|_| "ask".to_string());
                    api.prevent_close();
                    match close_behavior.as_str() {
                        "exit" => {
                            state.allow_exit.store(true, Ordering::SeqCst);
                            window.app_handle().exit(0);
                        }
                        "minimize_to_tray" => hide_main_window_and_maybe_lock(window.app_handle()),
                        _ => {
                            let _ = window.emit("close-requested-prompt", ());
                        }
                    }
                }
                _ => {}
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_remote_lock_status,
            commands::refresh_remote_lock_status,
            commands::unlock_remote_lock_with_totp,
            commands::get_auth_status,
            commands::unlock_mandatory_totp,
            commands::setup_initial_admin,
            commands::admin_login,
            commands::admin_login_totp,
            commands::reset_password_with_factor,
            commands::totp_begin_setup,
            commands::totp_confirm_setup,
            commands::totp_disable,
            commands::totp_regenerate_recovery_codes,
            commands::admin_logout,
            commands::configure_app_lock,
            commands::disable_app_lock,
            commands::lock_app,
            commands::unlock_app,
            commands::unlock_app_with_admin,
            commands::perform_close_action,
            commands::set_close_behavior,
            commands::set_auto_check_updates,
            commands::update_appearance_preferences,
            commands::add_custom_app_icon,
            commands::delete_custom_app_icon,
            commands::change_admin_password,
            commands::list_instruments,
            commands::create_instrument,
            commands::update_instrument,
            commands::delete_instrument,
            commands::batch_delete_instruments,
            commands::batch_update_instruments,
            commands::batch_import_instruments,
            commands::list_reports,
            commands::add_report,
            commands::delete_report,
            commands::open_report_external,
            commands::export_report_to_path,
            commands::read_stored_file_base64,
            commands::read_external_file_base64,
            commands::write_external_file_base64,
            commands::read_workbench_file_raw,
            commands::write_workbench_file_raw,
            commands::workbench_pdf_read_workspace,
            commands::workbench_pdf_write_workspace,
            commands::workbench_pdf_read_draft_meta,
            commands::workbench_pdf_read_source_raw,
            commands::workbench_pdf_list_drafts,
            commands::workbench_pdf_save_source_raw,
            commands::workbench_pdf_save_markers,
            commands::workbench_pdf_delete_draft,
            commands::workbench_pdf_clear_all,
            commands::workbench_pdf_cache_stats,
            commands::workbench_pdf_prune_cache,
            commands::workbench_ocr_list_models,
            commands::workbench_ocr_download_model,
            commands::workbench_ocr_cancel_download,
            commands::workbench_ocr_delete_model,
            commands::workbench_ocr_read_model_file_raw,
            commands::get_settings,
            commands::update_settings,
            commands::upload_company_logo,
            commands::remove_company_logo,
            commands::upload_admin_avatar,
            commands::remove_admin_avatar,
            commands::get_data_dir_info,
            commands::open_data_dir,
            commands::create_local_backup,
            commands::restore_local_backup,
            commands::get_default_downloads_dir,
            commands::open_folder_path,
            commands::reset_app_with_backup,
            commands::check_for_updates,
            commands::download_and_launch_update,
            commands::fetch_release_history,
            commands::get_sync_config,
            commands::save_sync_config,
            commands::test_sync_connection,
            commands::check_sync_status,
            commands::sync_push,
            commands::sync_pull,
            commands::sync_now,
        ])
        .build(tauri::generate_context!())
        .expect("error while building InstrumentLedger application");

    app.run(|app_handle, event| {
        match event {
            tauri::RunEvent::ExitRequested { .. } | tauri::RunEvent::Exit => {
                flush_window_size(app_handle);
            }
            #[cfg(target_os = "macos")]
            tauri::RunEvent::Reopen { .. } => {
                show_main_window(app_handle);
            }
            _ => {}
        }
    });
}

#[cfg(test)]
mod window_size_tests {
    use super::*;

    #[test]
    fn parses_valid_window_dimensions_and_rejects_out_of_range() {
        assert_eq!(
            parse_saved_window_dimension(Some("1280".into()), MIN_SAVED_WINDOW_WIDTH),
            Some(1280)
        );
        assert_eq!(
            parse_saved_window_dimension(Some("1360.6".into()), MIN_SAVED_WINDOW_WIDTH),
            Some(1361)
        );
        assert_eq!(
            parse_saved_window_dimension(Some("600".into()), MIN_SAVED_WINDOW_WIDTH),
            None
        );
        assert_eq!(
            parse_saved_window_dimension(Some("0".into()), MIN_SAVED_WINDOW_HEIGHT),
            None
        );
        assert_eq!(
            parse_saved_window_dimension(Some("NaN".into()), MIN_SAVED_WINDOW_WIDTH),
            None
        );
        assert_eq!(
            parse_saved_window_dimension(Some("99999".into()), MIN_SAVED_WINDOW_WIDTH),
            None
        );
        assert_eq!(
            parse_saved_window_dimension(None, MIN_SAVED_WINDOW_WIDTH),
            None
        );
    }

    #[test]
    fn clamps_saved_size_to_smaller_monitor_work_area() {
        assert_eq!(
            clamp_window_size_to_work_area(1320.0, 820.0, 1512.0, 940.0),
            (1320.0, 820.0)
        );
        assert_eq!(
            clamp_window_size_to_work_area(2200.0, 1200.0, 1512.0, 940.0),
            (1512.0, 940.0)
        );
    }

    #[test]
    fn rewrites_tauri_html_fallback_mime_for_valid_binary_pdfjs_assets() {
        let valid_bcmap: Vec<u8> = b"\x02\xe0RCopyright 1990-2009 Adobe Systems".to_vec();
        for uri in [
            "tauri://localhost/pdfjs/6.5.438/cmaps/UniGB-UTF16-H.bcmap",
            "http://tauri.localhost/pdfjs/6.5.438/cmaps/UniGB-UTF16-H.bcmap?v=1",
            "http://tauri.localhost/pdfjs/6.5.438/standard_fonts/FoxitSerif.pfb",
            "tauri://localhost/pdfjs/6.5.438/iccs/CGATS001Compat-v2-micro.icc",
        ] {
            let req = tauri::http::Request::builder()
                .uri(uri)
                .body(Vec::new())
                .unwrap();
            let mut res = tauri::http::Response::builder()
                .header(tauri::http::header::CONTENT_TYPE, "text/html")
                .body(Cow::Owned(valid_bcmap.clone()))
                .unwrap();

            fix_binary_asset_content_type(&req, &mut res);
            assert_eq!(
                res.headers()
                    .get(tauri::http::header::CONTENT_TYPE)
                    .and_then(|v| v.to_str().ok()),
                Some("application/octet-stream"),
                "expected octet-stream rewrite for {uri}"
            );
        }
    }

    #[test]
    fn preserves_html_mime_when_asset_falls_back_to_index_html_or_is_empty() {
        let req = tauri::http::Request::builder()
            .uri("http://tauri.localhost/pdfjs/6.5.438/cmaps/Missing.bcmap")
            .body(Vec::new())
            .unwrap();

        for html_body in [
            b"<!doctype html>\n<html lang=\"zh-CN\"></html>".to_vec(),
            b"\xEF\xBB\xBF  <!-- fallback -->\n<html><body>404</body></html>".to_vec(),
            Vec::new(),
        ] {
            let mut res = tauri::http::Response::builder()
                .header(tauri::http::header::CONTENT_TYPE, "text/html")
                .body(Cow::Owned(html_body))
                .unwrap();

            fix_binary_asset_content_type(&req, &mut res);
            assert_eq!(
                res.headers()
                    .get(tauri::http::header::CONTENT_TYPE)
                    .and_then(|v| v.to_str().ok()),
                Some("text/html")
            );
        }

        // Non-binary assets (e.g. .wasm or index.html) keep their original headers untouched
        let wasm_req = tauri::http::Request::builder()
            .uri("http://tauri.localhost/pdfjs/6.5.438/wasm/openjpeg.wasm")
            .body(Vec::new())
            .unwrap();
        let mut wasm_res = tauri::http::Response::builder()
            .header(tauri::http::header::CONTENT_TYPE, "application/wasm")
            .body(Cow::Owned(b"\0asm\x01\0\0\0".to_vec()))
            .unwrap();
        fix_binary_asset_content_type(&wasm_req, &mut wasm_res);
        assert_eq!(
            wasm_res
                .headers()
                .get(tauri::http::header::CONTENT_TYPE)
                .and_then(|v| v.to_str().ok()),
            Some("application/wasm")
        );
    }
}
