#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::{AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindowBuilder, WindowEvent};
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
fn restart_desktop_app(app: AppHandle) {
    app.restart();
}

fn annotation_url(query: &str) -> WebviewUrl {
    #[cfg(debug_assertions)]
    {
        WebviewUrl::External(format!("http://127.0.0.1:1420/?{query}").parse().expect("标注窗口地址无效"))
    }
    #[cfg(not(debug_assertions))]
    {
        WebviewUrl::App(format!("/native/index.html?{query}").into())
    }
}

fn fit_overlay(app: &AppHandle) -> Result<(), String> {
    let toolbar = app.get_webview_window("toolbar").ok_or("工具栏窗口不存在")?;
    let overlay = app.get_webview_window("overlay").ok_or("标注窗口不存在")?;
    let monitor = toolbar.current_monitor().map_err(|error| error.to_string())?.ok_or("未找到当前显示器")?;
    let position = monitor.position();
    let size = monitor.size();
    overlay.set_position(PhysicalPosition::new(position.x, position.y)).map_err(|error| error.to_string())?;
    overlay.set_size(PhysicalSize::new(size.width, size.height)).map_err(|error| error.to_string())?;
    overlay.set_ignore_cursor_events(true).map_err(|error| error.to_string())?;
    overlay.show().map_err(|error| error.to_string())
}

#[tauri::command]
fn show_meeting_notification(app: AppHandle, title: String, body: String) -> Result<(), String> {
    app.notification().builder().title(title).body(body).show().map_err(|error| error.to_string())
}

#[tauri::command]
fn fit_overlay_command(app: AppHandle) -> Result<(), String> {
    fit_overlay(&app)
}

#[tauri::command]
fn dock_toolbar(app: AppHandle, force: Option<bool>) -> Result<bool, String> {
    let toolbar = app.get_webview_window("toolbar").ok_or("工具栏窗口不存在")?;
    let monitor = toolbar.current_monitor().map_err(|error| error.to_string())?.ok_or("未找到当前显示器")?;
    let position = toolbar.outer_position().map_err(|error| error.to_string())?;
    let scale = monitor.scale_factor();
    let monitor_position = monitor.position();
    let monitor_right = monitor_position.x + monitor.size().width as i32;
    let threshold = (80.0 * scale) as i32;
    let side = if position.x - monitor_position.x <= threshold {
        "left"
    } else if monitor_right - position.x - toolbar.outer_size().map_err(|error| error.to_string())?.width as i32 <= threshold {
        "right"
    } else if force.unwrap_or(false) {
        "right"
    } else {
        return Ok(false);
    };
    let handle_size = (48.0 * scale) as i32;
    let x = if side == "left" { monitor_position.x } else { monitor_right - handle_size };
    toolbar.set_size(LogicalSize::new(48.0, 48.0)).map_err(|error| error.to_string())?;
    toolbar.set_position(PhysicalPosition::new(x, position.y)).map_err(|error| error.to_string())?;
    app.emit_to("toolbar", "toolbar-docked", side).map_err(|error| error.to_string())?;
    Ok(true)
}

#[tauri::command]
fn undock_toolbar(app: AppHandle, side: String) -> Result<(), String> {
    let toolbar = app.get_webview_window("toolbar").ok_or("工具栏窗口不存在")?;
    let monitor = toolbar.current_monitor().map_err(|error| error.to_string())?.ok_or("未找到当前显示器")?;
    let scale = monitor.scale_factor();
    let monitor_position = monitor.position();
    let monitor_right = monitor_position.x + monitor.size().width as i32;
    let position = toolbar.outer_position().map_err(|error| error.to_string())?;
    let toolbar_width = (248.0 * scale) as i32;
    let handle_size = (48.0 * scale) as i32;
    let x = if side == "left" { monitor_position.x + handle_size } else { monitor_right - handle_size - toolbar_width };
    toolbar.set_size(LogicalSize::new(248.0, 248.0)).map_err(|error| error.to_string())?;
    toolbar.set_position(PhysicalPosition::new(x, position.y)).map_err(|error| error.to_string())?;
    app.emit_to("toolbar", "toolbar-undocked", ()).map_err(|error| error.to_string())
}

#[tauri::command]
fn open_annotation_tools(app: AppHandle) -> Result<(), String> {
    fit_overlay(&app)?;
    let toolbar = app.get_webview_window("toolbar").ok_or("工具栏窗口不存在")?;
    toolbar.show().map_err(|error| error.to_string())?;
    toolbar.set_focus().map_err(|error| error.to_string())
}

#[tauri::command]
fn close_annotation_tools(app: AppHandle) -> Result<(), String> {
    let _ = app.emit_to("overlay", "annotation-command", serde_json::json!({ "action": "clear" }));
    let overlay = app.get_webview_window("overlay").ok_or("标注窗口不存在")?;
    overlay.set_ignore_cursor_events(true).map_err(|error| error.to_string())?;
    overlay.hide().map_err(|error| error.to_string())?;
    let toolbar = app.get_webview_window("toolbar").ok_or("工具栏窗口不存在")?;
    toolbar.hide().map_err(|error| error.to_string())
}

#[tauri::command]
fn set_overlay_interactive(app: AppHandle, enabled: bool) -> Result<(), String> {
    let overlay = app.get_webview_window("overlay").ok_or("标注窗口不存在")?;
    overlay.set_ignore_cursor_events(!enabled).map_err(|error| error.to_string())?;
    if enabled {
        overlay.set_focus().map_err(|error| error.to_string())?;
    }
    let toolbar = app.get_webview_window("toolbar").ok_or("工具栏窗口不存在")?;
    toolbar.set_focus().map_err(|error| error.to_string())?;
    Ok(())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![check_desktop_update, install_desktop_update, restart_desktop_app, show_meeting_notification, fit_overlay_command, dock_toolbar, undock_toolbar, open_annotation_tools, close_annotation_tools, set_overlay_interactive])
        .setup(|app| {
            let main_window = app.get_webview_window("main").ok_or("主窗口不存在")?;
            let handle = app.handle().clone();
            main_window.on_window_event(move |event| {
                if matches!(event, WindowEvent::CloseRequested { .. }) {
                    handle.exit(0);
                }
            });
            WebviewWindowBuilder::new(app, "toolbar", annotation_url("window=toolbar"))
                .title("MeetingRoom 标注助手")
                .inner_size(248.0, 248.0)
                .decorations(false)
                .always_on_top(true)
                .resizable(false)
                .center()
                .visible(false)
                .build()?;
            WebviewWindowBuilder::new(app, "overlay", annotation_url("window=overlay"))
                .title("MeetingRoom 标注层")
                .inner_size(1280.0, 720.0)
                .decorations(false)
                .transparent(true)
                .always_on_top(true)
                .resizable(false)
                .maximizable(false)
                .minimizable(false)
                .skip_taskbar(true)
                .visible(false)
                .build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("MeetingRoom 桌面客户端启动失败");
}
