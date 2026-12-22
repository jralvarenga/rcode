mod accounts;
mod agents;
mod cli;

// Learn more about Tauri commands at https://tauri.app/develop/calling-rust/
#[tauri::command]
fn greet(name: &str) -> String {
    format!("Hello, {}! You've been greeted from Rust!", name)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(agents::TaskState::default())
        .manage(accounts::TaskState::default())
        .invoke_handler(tauri::generate_handler![
            greet,
            accounts::account_status,
            accounts::switch_account,
            accounts::sign_out_account,
            accounts::tasks::account_tasks,
            accounts::tasks::start_account_task,
            accounts::tasks::cancel_account_task,
            agents::agent_status,
            agents::agent_models,
            agents::agent_usage,
            agents::tasks::agent_tasks,
            agents::tasks::start_agent_task,
            agents::tasks::cancel_agent_task,
            agents::test_agent_connection
        ])
        .build(tauri::generate_context!())
        .expect("error while running tauri application")
        .run(|_, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                agents::shutdown();
            }
        });
}
