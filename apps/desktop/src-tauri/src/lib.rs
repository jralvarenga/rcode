mod accounts;
mod agents;
mod background;
mod checkouts;
mod cli;
mod context_maps;
mod descriptions;
mod devices;
mod editors;
mod git_actions;
mod github_activity;
mod history;
mod mcp;
#[cfg(target_os = "macos")]
mod menu;
mod projects;
mod pull_request_view;
mod pull_requests;
mod remote;
mod storage;
mod terminals;
mod usage;
mod watches;
mod workspace_changes;
mod workspace_files;
mod workspaces;
mod worktrees;

// Learn more about Tauri commands at https://tauri.app/develop/calling-rust/
#[tauri::command]
fn greet(name: &str) -> String {
    format!("Hello, {}! You've been greeted from Rust!", name)
}

fn app_updates_enabled(app: &tauri::AppHandle) -> bool {
    if tauri::is_dev() || !app.config().plugins.0.contains_key("updater") {
        return false;
    }
    #[cfg(target_os = "linux")]
    {
        use tauri::Manager;
        // The updater replaces the AppImage that launched the process.
        app.env().appimage.is_some()
    }
    #[cfg(not(target_os = "linux"))]
    {
        cfg!(any(target_os = "macos", target_os = "windows"))
    }
}

#[tauri::command]
fn can_update_app(app: tauri::AppHandle) -> bool {
    app_updates_enabled(&app)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    #[cfg(target_os = "macos")]
    let builder = builder.menu(menu::build).on_menu_event(menu::handle);
    builder
        .on_menu_event(background::handle_menu)
        .on_window_event(background::handle_window)
        .on_page_load(|webview, load| {
            use tauri::Manager;
            if load.event() == tauri::webview::PageLoadEvent::Started && webview.label() == "main" {
                terminals::forget_page(webview.app_handle());
            }
        })
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_process::init())
        .setup(|app| {
            if app_updates_enabled(app.handle()) {
                app.handle()
                    .plugin(tauri_plugin_updater::Builder::new().build())?;
            }
            background::set_up(app.handle());
            Ok(())
        })
        .manage(background::Background::default())
        .manage(agents::TaskState::default())
        .manage(agents::sessions::SessionState::default())
        .manage(agents::tools::AgentTools::default())
        .manage(mcp::McpState::default())
        .manage(accounts::TaskState::default())
        .manage(history::HistoryState::default())
        .manage(context_maps::ContextMaps::default())
        .manage(projects::CloneState::default())
        .manage(usage::UsageState::default())
        .manage(terminals::Terminals::default())
        .manage(remote::Remote::default())
        .invoke_handler(tauri::generate_handler![
            greet,
            can_update_app,
            accounts::account_status,
            accounts::switch_account,
            accounts::sign_out_account,
            accounts::tasks::account_tasks,
            accounts::tasks::start_account_task,
            accounts::tasks::cancel_account_task,
            agents::agent_status,
            agents::agent_extras,
            agents::agent_models,
            agents::agent_servers,
            agents::agent_usage,
            usage::token_usage,
            agents::tasks::agent_tasks,
            agents::tasks::start_agent_task,
            agents::tasks::cancel_agent_task,
            agents::test_agent_connection,
            agents::tools::offer_agent_tools,
            agents::tools::answer_agent_tool,
            agents::sessions::open_session,
            agents::sessions::send_turn,
            agents::sessions::interrupt_turn,
            agents::sessions::answer_request,
            agents::sessions::close_session,
            agents::sessions::close_all_sessions,
            agents::sessions::save_attachment,
            agents::sessions::read_attachment,
            agents::sessions::delete_attachment,
            agents::sessions::undo_changes,
            agents::sessions::show_file,
            agents::sessions::find_file,
            agents::sessions::video_file,
            agents::sessions::page_file,
            mcp::mcp_servers,
            mcp::save_mcp_server,
            mcp::enable_mcp_server,
            mcp::remove_mcp_server,
            mcp::check_mcp_server,
            mcp::mcp_server_icon,
            mcp::mcp_site_icon,
            mcp::sign_in_mcp_server,
            mcp::cancel_mcp_sign_in,
            mcp::sign_out_mcp_server,
            mcp::found_mcp_servers,
            mcp::leave_out_agent_server,
            background::set_background_work,
            context_maps::context_index,
            context_maps::context_graph,
            context_maps::context_note,
            context_maps::context_for_folder,
            context_maps::refresh_context,
            context_maps::reveal_context,
            history::load_history,
            history::load_chat,
            history::chat_heads,
            history::chat_storage,
            storage::disk_space,
            storage::storage_usage,
            storage::clear_storage,
            history::save_chat,
            history::update_chat,
            history::delete_chat,
            history::save_draft,
            history::delete_draft,
            history::save_project,
            history::delete_project,
            history::load_schedules,
            history::save_schedule,
            history::delete_schedule,
            history::load_workflows,
            history::save_workflow,
            history::delete_workflow,
            history::save_workflow_run,
            history::delete_workflow_run,
            descriptions::project_description,
            descriptions::save_project_description,
            projects::project_icons,
            pull_requests::pull_requests,
            pull_request_view::pull_request_inbox,
            pull_request_view::pull_request_preview,
            pull_request_view::pull_request_detail,
            pull_request_view::pull_request_diff,
            pull_request_view::pull_request_choices,
            pull_request_view::pull_request_edit,
            github_activity::github_activity,
            projects::create_project_folder,
            projects::clone_repository,
            projects::cancel_clone,
            workspace_changes::workspace_changes,
            editors::workspace_editors,
            editors::open_workspace,
            workspace_changes::workspace_machine,
            workspace_changes::run_workspace_script,
            workspace_files::workspace_files,
            workspaces::workspace_branches,
            workspaces::workspace_branch_at,
            workspaces::switch_branch,
            git_actions::git_status,
            git_actions::git_commit,
            git_actions::git_push,
            git_actions::create_pull_request,
            git_actions::pull_request_upstream,
            git_actions::create_branch_here,
            git_actions::branch_commits,
            worktrees::list_worktrees,
            worktrees::worktree_status,
            worktrees::worktree_branches,
            worktrees::repository_pull_requests,
            worktrees::checkout_pull_request,
            worktrees::create_worktree,
            worktrees::clean_worktree,
            worktrees::remove_worktree,
            worktrees::restore_worktree,
            devices::list_devices,
            devices::start_device,
            devices::stop_device,
            devices::device_frame,
            devices::save_device_screenshot,
            devices::android_input,
            checkouts::status::checkout_status,
            checkouts::status::checkout_refs,
            checkouts::status::checkout_fetch,
            checkouts::actions::checkout_init,
            checkouts::actions::checkout_pull,
            checkouts::actions::checkout_switch,
            checkouts::actions::checkout_create_branch,
            checkouts::actions::checkout_feature_branch,
            checkouts::actions::checkout_commit_context,
            checkouts::actions::checkout_commit,
            checkouts::actions::checkout_push,
            checkouts::actions::checkout_cancel_push,
            checkouts::actions::checkout_pull_request_context,
            checkouts::actions::checkout_open_pull_request,
            checkouts::review::review_diffs,
            checkouts::review::review_commits,
            checkouts::review::review_file,
            terminals::open_terminal,
            terminals::start_terminal,
            terminals::follow_terminal,
            terminals::tail_terminal,
            terminals::resize_followed,
            terminals::unfollow_terminal,
            terminals::clear_terminal,
            terminals::hide_terminal,
            terminals::write_terminal,
            terminals::read_terminal,
            terminals::resize_terminal,
            terminals::close_terminal,
            terminals::list_terminals,
            terminals::show_terminal_app,
            terminals::plan_takeover,
            terminals::stop_terminal,
            terminals::kill_terminal,
            terminals::app_icon,
            remote::remote_ready,
            remote::remote_status,
            remote::set_remote_enabled,
            remote::create_remote_pairing,
            remote::revoke_remote_device,
            remote::remote_send,
            remote::remote_close,
            watches::watch_snapshot,
            watches::watch_command_risk
        ])
        .build(tauri::generate_context!())
        .expect("error while running tauri application")
        .run(|app, event| match event {
            tauri::RunEvent::Exit => {
                // First, because this reads the processes with a command of its own.
                terminals::shutdown(app);
                agents::shutdown();
            }
            // A click on the Dock icon, or opening rcode again.
            #[cfg(target_os = "macos")]
            tauri::RunEvent::Reopen {
                has_visible_windows: false,
                ..
            } => background::show(app),
            _ => {}
        });
}
