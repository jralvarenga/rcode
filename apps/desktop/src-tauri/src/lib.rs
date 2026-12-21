mod gh;

// Learn more about Tauri commands at https://tauri.app/develop/calling-rust/
#[tauri::command]
fn greet(name: &str) -> String {
    format!("Hello, {}! You've been greeted from Rust!", name)
}

/// Returns the GitHub user `gh` is signed in to, or `None`. Runs off the main
/// thread because it spawns `gh`, which can wait on the network.
#[tauri::command]
async fn github_user() -> Option<gh::GithubUser> {
    tauri::async_runtime::spawn_blocking(gh::current_user)
        .await
        .ok()
        .flatten()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![greet, github_user])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
