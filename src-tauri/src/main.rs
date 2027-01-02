#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod agent;
mod settings;

use tauri::Manager;

use std::path::Path;

#[tauri::command]
async fn validate_directory(directory: String) -> Result<(), &'static str> {
    let path = Path::new(&directory);
    if !path.is_absolute() {
        return Err("Enter the full path to a folder.");
    }
    tauri::async_runtime::spawn_blocking(move || match std::fs::metadata(directory) {
        Ok(info) if info.is_dir() => Ok(()),
        Ok(_) => Err("Select a folder, not a file."),
        Err(error) => match error.kind() {
            std::io::ErrorKind::NotFound => {
                Err("Folder not found. Check the path or browse for a folder.")
            }
            std::io::ErrorKind::PermissionDenied => {
                Err("Access denied. Choose a folder you can access.")
            }
            _ => Err("Cannot open this folder. Check the path and try again."),
        },
    })
    .await
    .map_err(|_| "Could not check the folder. Please try again.")?
}

#[tauri::command]
async fn quit_app(app: tauri::AppHandle) {
    app.state::<agent::Sessions>().stop_all().await;
    app.exit(0);
}

fn main() {
    let mut context = tauri::generate_context!();
    if cfg!(windows) {
        for window in &mut context.config_mut().app.windows {
            window.decorations = false;
            window.shadow = true;
        }
    }
    if cfg!(target_os = "macos") {
        for window in &mut context.config_mut().app.windows {
            window.title_bar_style = tauri::TitleBarStyle::Overlay;
            window.hidden_title = true;
            window.traffic_light_position =
                Some(tauri::utils::config::LogicalPosition { x: 12.0, y: 20.0 });
        }
    }
    tauri::Builder::default()
        .manage(agent::Sessions::default())
        .on_window_event(|window, event| {
            if matches!(event, tauri::WindowEvent::Destroyed) {
                window.state::<agent::Sessions>().shutdown();
            }
        })
        .on_page_load(|webview, payload| {
            if matches!(payload.event(), tauri::webview::PageLoadEvent::Started) {
                webview.state::<agent::Sessions>().shutdown();
            }
        })
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            validate_directory,
            quit_app,
            agent::start_agent,
            agent::load_session,
            agent::end_agent,
            agent::configure_session,
            agent::send_prompt,
            agent::cancel_prompt,
            agent::choose_permission,
            settings::load_settings,
            settings::check_proxy,
            settings::save_settings,
            settings::load_state,
            settings::remember_directory
        ])
        .run(context)
        .expect("Failed to run Cap");
}
