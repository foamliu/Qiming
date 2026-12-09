//! A thin native shell: start the sidecar if it is not already running, then open the webview.
//! It holds no agent code; the page talks to the sidecar over local HTTP + SSE.

use std::net::TcpStream;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::thread::sleep;
use std::time::Duration;

const PORT: u16 = 3126;

fn main() {
    ensure_sidecar();
    tauri::Builder::default()
        .run(tauri::generate_context!())
        .expect("error while running Qiming");
}

fn reachable() -> bool {
    TcpStream::connect_timeout(
        &format!("127.0.0.1:{PORT}").parse().expect("valid address"),
        Duration::from_millis(250),
    )
    .is_ok()
}

fn ensure_sidecar() {
    if reachable() {
        return;
    }
    match sidecar_path() {
        Some(binary) => {
            let mut command = Command::new(binary);
            command
                .env("QIMING_PORT", PORT.to_string())
                .stdout(Stdio::null())
                .stderr(Stdio::null());
            if let Some(webview) = webview_dir() {
                command.env("QIMING_WEBVIEW", webview);
            }
            let _ = command.spawn();
        }
        None => {
            eprintln!(
                "qiming: no sidecar binary found. Build it with `bun run build:sidecar` \
                 or start `bun run dev` in apps/desktop first."
            );
        }
    }
    // Give the sidecar a moment to bind; the window can load and reconnect on its own after that.
    for _ in 0..100 {
        if reachable() {
            return;
        }
        sleep(Duration::from_millis(50));
    }
}

fn sidecar_path() -> Option<PathBuf> {
    if let Ok(path) = std::env::var("QIMING_SIDECAR") {
        if !path.is_empty() {
            return Some(PathBuf::from(path));
        }
    }
    let name = if cfg!(windows) { "qiming-sidecar.exe" } else { "qiming-sidecar" };
    let mut candidates = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join(name));
        }
    }
    candidates.push(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("binaries").join(name));
    candidates.into_iter().find(|path| path.is_file())
}

/// The static webview: next to the app in a bundle, or `../webview` in a checkout.
fn webview_dir() -> Option<PathBuf> {
    let mut candidates = Vec::new();
    if let Ok(path) = std::env::var("QIMING_WEBVIEW") {
        if !path.is_empty() {
            candidates.push(PathBuf::from(path));
        }
    }
    candidates.push(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../webview"));
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join("webview"));
            candidates.push(dir.join("../Resources/webview"));
        }
    }
    candidates.into_iter().find(|path| path.join("index.html").is_file())
}
