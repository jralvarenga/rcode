mod gh;

// Learn more about Tauri commands at https://tauri.app/develop/calling-rust/
#[tauri::command]
fn greet(name: &str) -> String {
    format!("Hello, {}! You've been greeted from Rust!", name)
}

/// Returns the github.com accounts of `gh` and the active one. Runs off the
/// main thread because it spawns `gh`, which can wait on the network.
#[tauri::command]
async fn github_state() -> Result<gh::GithubState, String> {
    tauri::async_runtime::spawn_blocking(gh::current_state)
        .await
        .map_err(|error| {
            eprintln!("GitHub account state task failed: {error}");
            "Couldn't check GitHub accounts.".into()
        })
}

/// Makes `login` the active `gh` account and returns the refreshed state.
#[tauri::command]
async fn switch_github_account(login: String) -> Result<gh::GithubState, String> {
    tauri::async_runtime::spawn_blocking(move || gh::switch_account(&login))
        .await
        .map_err(|error| error.to_string())?
}

/// Opens `gh auth login --web` in the user's terminal.
#[tauri::command]
async fn github_sign_in() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(gh::launch_sign_in)
        .await
        .map_err(|error| error.to_string())?
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            greet,
            github_state,
            switch_github_account,
            github_sign_in
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
