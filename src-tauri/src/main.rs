#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod files;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{Emitter, Manager};
use tauri_plugin_clipboard_manager::ClipboardExt;
use tauri_plugin_dialog::DialogExt;

#[derive(Clone, Serialize)]
struct LoadedFile {
    path: String,
    name: String,
    text: String,
}

#[derive(Clone, Serialize)]
#[serde(untagged)]
enum OpenResult {
    File { ok: bool, file: LoadedFile },
    Canceled { ok: bool, canceled: bool },
    Error { ok: bool, error: String },
}

fn opened(path: &std::path::Path) -> OpenResult {
    match files::read_config(path) {
        Ok(text) => OpenResult::File {
            ok: true,
            file: LoadedFile {
                path: path.to_string_lossy().into_owned(),
                name: path
                    .file_name()
                    .unwrap_or_default()
                    .to_string_lossy()
                    .into_owned(),
                text,
            },
        },
        Err(error) => OpenResult::Error { ok: false, error },
    }
}

#[tauri::command]
async fn migrate_config(text: String, options: Value, choices: Value) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        opencode_migrator_core::migrate_config(&text, &options, &choices)
    })
    .await
    .map_err(|e| e.to_string())
}

// Native dialogs are serialized even if a caller invokes a command twice.
static DIALOG_OPEN: AtomicBool = AtomicBool::new(false);
struct DialogGuard;
impl DialogGuard {
    fn acquire() -> Result<Self, String> {
        DIALOG_OPEN
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .map(|_| Self)
            .map_err(|_| "A file dialog is already open.".into())
    }
}
impl Drop for DialogGuard {
    fn drop(&mut self) {
        DIALOG_OPEN.store(false, Ordering::Release);
    }
}

#[tauri::command]
async fn open_file(app: tauri::AppHandle) -> Result<OpenResult, String> {
    let guard = DialogGuard::acquire()?;
    let selected = tauri::async_runtime::spawn_blocking(move || {
        let _guard = guard;
        app.dialog()
            .file()
            .add_filter("OpenCode config", &["json", "jsonc"])
            .blocking_pick_file()
    })
    .await
    .map_err(|e| e.to_string())?;
    Ok(match selected {
        Some(path) => match path.into_path() {
            Ok(path) => opened(&path),
            Err(e) => OpenResult::Error {
                ok: false,
                error: e.to_string(),
            },
        },
        None => OpenResult::Canceled {
            ok: true,
            canceled: true,
        },
    })
}

fn global_path(app: &tauri::AppHandle) -> Option<std::path::PathBuf> {
    let dir = app.path().home_dir().ok()?.join(".config/opencode");
    ["opencode.json", "opencode.jsonc"]
        .iter()
        .map(|name| dir.join(name))
        .find(|path| files::is_config(path))
}

#[tauri::command]
fn has_global(app: tauri::AppHandle) -> bool {
    global_path(&app).is_some()
}

#[tauri::command]
fn open_global(app: tauri::AppHandle) -> OpenResult {
    global_path(&app)
        .map(|path| opened(&path))
        .unwrap_or(OpenResult::Canceled {
            ok: true,
            canceled: true,
        })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SaveRequest {
    content: String,
    source_path: Option<String>,
}

#[derive(Serialize)]
#[serde(untagged)]
enum SaveResult {
    Saved {
        ok: bool,
        path: String,
        #[serde(rename = "backupPath", skip_serializing_if = "Option::is_none")]
        backup_path: Option<String>,
    },
    Canceled {
        ok: bool,
        canceled: bool,
    },
    Error {
        ok: bool,
        error: String,
    },
}

#[tauri::command]
async fn save_file(app: tauri::AppHandle, request: SaveRequest) -> Result<SaveResult, String> {
    let guard = DialogGuard::acquire()?;
    let suggested = files::suggest_path(
        request.source_path.as_deref(),
        app.path().home_dir().ok().as_deref(),
    );
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = guard;
        let mut dialog = app
            .dialog()
            .file()
            .add_filter("OpenCode config", &["json", "jsonc"]);
        if let Some(path) = suggested {
            if let Some(parent) = path.parent() {
                dialog = dialog.set_directory(parent);
            }
            if let Some(name) = path.file_name() {
                dialog = dialog.set_file_name(name.to_string_lossy().into_owned());
            }
        }
        let Some(selected) = dialog.blocking_save_file() else {
            return SaveResult::Canceled {
                ok: true,
                canceled: true,
            };
        };
        let path = match selected.into_path() {
            Ok(path) => path,
            Err(e) => {
                return SaveResult::Error {
                    ok: false,
                    error: e.to_string(),
                }
            }
        };
        match files::write_with_backup(&path, &request.content) {
            Ok(backup) => SaveResult::Saved {
                ok: true,
                path: path.to_string_lossy().into_owned(),
                backup_path: backup.map(|p| p.to_string_lossy().into_owned()),
            },
            Err(error) => SaveResult::Error { ok: false, error },
        }
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
fn copy_text(app: tauri::AppHandle, text: String) -> Result<(), String> {
    app.clipboard().write_text(text).map_err(|e| e.to_string())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .invoke_handler(tauri::generate_handler![
            migrate_config,
            open_file,
            has_global,
            open_global,
            save_file,
            copy_text
        ])
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::DragDrop(tauri::DragDropEvent::Drop { paths, .. }) = event {
                if let Some(path) = paths.first() {
                    let _ = window.emit("config-drop", opened(path));
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running the OpenCode config migrator");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dialogs_are_exclusive_until_closed() {
        let guard = DialogGuard::acquire().unwrap();
        assert!(DialogGuard::acquire().is_err());
        drop(guard);
        assert!(DialogGuard::acquire().is_ok());
    }
}
