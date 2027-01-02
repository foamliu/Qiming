fn main() {
    // The page is served by the sidecar at http://127.0.0.1:<port>, a remote origin for Tauri's ACL,
    // so the app's own commands need generated permissions; capabilities/default.json grants them.
    let attributes = tauri_build::Attributes::new()
        .app_manifest(tauri_build::AppManifest::new().commands(&[
            "set_window_title",
            "pick_workspace_directory",
        ]));
    tauri_build::try_build(attributes).expect("failed to run tauri-build");
}
