//! A thin native shell: start the sidecar if the port is closed, keep it as a child, and kill it on exit.
//! It holds no agent code; the page talks to the sidecar over local HTTP + SSE.

use std::fs::File;
use tauri::Manager;
use std::net::TcpStream;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::thread::sleep;
use std::time::Duration;

const DEFAULT_PORT: u16 = 3210;

/// Mirror the page's session title onto the native window; called from the global Tauri API.
#[tauri::command]
fn set_window_title(window: tauri::Window, title: String) -> Result<(), String> {
    window.set_title(&title).map_err(|error| error.to_string())
}

/// Native "open folder" dialog for the workspace; None when the user cancels.
#[tauri::command]
fn pick_workspace_directory(initial_path: Option<String>) -> Option<String> {
    let mut dialog = rfd::FileDialog::new();
    if let Some(path) = initial_path
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
    {
        dialog = dialog.set_directory(path);
    }
    dialog
        .pick_folder()
        .map(|path| path.to_string_lossy().to_string())
}

fn main() {
    let port = std::env::var("QIMING_PORT")
        .ok()
        .and_then(|value| value.parse::<u16>().ok())
        .unwrap_or(DEFAULT_PORT);
    let child = if reachable(port) { None } else { spawn_sidecar(port) };
    if child.is_none() && !reachable(port) {
        eprintln!(
            "qiming: no reachable sidecar and none could be started. \
             Build it with `bun run build:sidecar` or run `bun run dev` in apps/desktop."
        );
    }
    let child = Arc::new(Mutex::new(child));
    let guard = Arc::clone(&child);
    let app = tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![set_window_title, pick_workspace_directory])
        .setup(move |app| {
            // The window URL in tauri.conf.json is the default; a QIMING_PORT override is applied here.
            if let Some(window) = app.get_webview_window("main") {
                if let Ok(url) = tauri::Url::parse(&format!("http://127.0.0.1:{port}")) {
                    let _ = window.navigate(url);
                }
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building Qiming");
    app.run(move |_app, event| {
        if matches!(event, tauri::RunEvent::Exit) {
            if let Ok(mut slot) = guard.lock() {
                if let Some(mut sidecar) = slot.take() {
                    let _ = sidecar.kill();
                    let _ = sidecar.wait();
                }
            }
        }
    });
}

fn reachable(port: u16) -> bool {
    TcpStream::connect_timeout(
        &format!("127.0.0.1:{port}").parse().expect("valid address"),
        Duration::from_millis(250),
    )
    .is_ok()
}

/// Only called when nothing is listening, so the child is ours to stop when the window closes.
fn spawn_sidecar(port: u16) -> Option<Child> {
    let binary = sidecar_path()?;
    let mut command = Command::new(binary);
    command.env("QIMING_PORT", port.to_string());
    command.env("QIMING_CWD", workspace_dir());
    if let Some(webview) = webview_dir() {
        command.env("QIMING_WEBVIEW", webview);
    }
    match File::create(log_path()) {
        Ok(file) => match file.try_clone() {
            Ok(errors) => {
                command.stdout(Stdio::from(file));
                command.stderr(Stdio::from(errors));
            }
            Err(_) => {
                command.stdout(Stdio::from(file));
                command.stderr(Stdio::null());
            }
        },
        Err(_) => {
            command.stdout(Stdio::null());
            command.stderr(Stdio::null());
        }
    }
    let child = command.spawn().ok()?;
    for _ in 0..100 {
        if reachable(port) {
            break;
        }
        sleep(Duration::from_millis(50));
    }
    Some(child)
}

fn log_path() -> PathBuf {
    std::env::temp_dir().join("qiming-sidecar.log")
}

/// The directory the agent starts in: QIMING_CWD, else the user's home (an installed app may be
/// launched from anywhere). The workspace button switches it for a new session.
fn workspace_dir() -> PathBuf {
    if let Ok(path) = std::env::var("QIMING_CWD") {
        let path = PathBuf::from(path);
        if path.is_dir() {
            return path;
        }
    }
    for name in ["USERPROFILE", "HOME"] {
        if let Ok(path) = std::env::var(name) {
            let path = PathBuf::from(path);
            if path.is_dir() {
                return path;
            }
        }
    }
    std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."))
}

fn sidecar_path() -> Option<PathBuf> {
    if let Ok(path) = std::env::var("QIMING_SIDECAR") {
        if !path.is_empty() {
            return Some(PathBuf::from(path));
        }
    }
    let name = if cfg!(windows) {
        "qiming-sidecar.exe"
    } else {
        "qiming-sidecar"
    };
    let mut candidates = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join(name));
        }
    }
    candidates.push(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("binaries").join(name));
    // `tauri dev` leaves an old copy next to the debug binary while a fresh build lands in
    // binaries/, so pick whichever existing sidecar was written last.
    candidates
        .into_iter()
        .filter(|path| path.is_file())
        .max_by_key(|path| path.metadata().and_then(|meta| meta.modified()).ok())
}

/// The static webview: next to the app, in `resources/`, or `../webview` in a checkout.
fn webview_dir() -> Option<PathBuf> {
    let mut candidates = Vec::new();
    if let Ok(path) = std::env::var("QIMING_WEBVIEW") {
        if !path.is_empty() {
            candidates.push(PathBuf::from(path));
        }
    }
    candidates.push(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../webview"));
    candidates.push(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources/webview"));
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join("webview"));
            candidates.push(dir.join("resources/webview"));
            candidates.push(dir.join("../Resources/webview"));
        }
    }
    candidates
        .into_iter()
        .find(|path| path.join("index.html").is_file())
}
