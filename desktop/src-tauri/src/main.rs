#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::{AppHandle, Emitter, Manager, WindowEvent};
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_updater::UpdaterExt;

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct DesktopUpdateInfo {
    version: String,
    current_version: String,
    notes: String,
}

#[tauri::command]
async fn check_desktop_update(app: AppHandle) -> Result<Option<DesktopUpdateInfo>, String> {
    let updater = app.updater_builder().build().map_err(|error| error.to_string())?;
    let update = updater.check().await.map_err(|error| error.to_string())?;
    Ok(update.map(|item| DesktopUpdateInfo {
        version: item.version,
        current_version: item.current_version,
        notes: item.body.unwrap_or_default(),
    }))
}

#[tauri::command]
async fn install_desktop_update(app: AppHandle) -> Result<(), String> {
    let updater = app.updater_builder().build().map_err(|error| error.to_string())?;
    let update = updater.check().await.map_err(|error| error.to_string())?.ok_or("当前已是最新版本")?;
    let progress_app = app.clone();
    let finished_app = app.clone();
    update.download_and_install(
        move |chunk_length, content_length| {
            let _ = progress_app.emit("desktop-update-progress", serde_json::json!({ "chunkLength": chunk_length, "contentLength": content_length }));
        },
        move || {
            let _ = finished_app.emit("desktop-update-finished", ());
        },
    ).await.map_err(|error| error.to_string())
}

#[tauri::command]
fn desktop_version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}

#[tauri::command]
fn restart_desktop_app(app: AppHandle) {
    app.restart();
}

#[tauri::command]
fn show_meeting_notification(app: AppHandle, title: String, body: String) -> Result<(), String> {
    app.notification().builder().title(title).body(body).show().map_err(|error| error.to_string())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![check_desktop_update, install_desktop_update, restart_desktop_app, desktop_version, show_meeting_notification])
        .setup(|app| {
            let main_window = app.get_webview_window("main").ok_or("主窗口不存在")?;
            let handle = app.handle().clone();
            main_window.on_window_event(move |event| {
                if matches!(event, WindowEvent::CloseRequested { .. }) {
                    handle.exit(0);
                }
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("MeetingRoom 桌面客户端启动失败");
}
