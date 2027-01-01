//! The desktop app: Tauri's window, menu and plugins around rcode's commands.
use crate::*;

/// Gives rcode's commands what they share, which Tauri's own setup can't since
/// they don't know Tauri.
fn manage(handle: &tauri::AppHandle) -> tauri::Result<()> {
    use tauri::{Emitter, Manager};
    let paths = app::Paths {
        data: handle.path().app_data_dir()?,
        home: handle.path().home_dir()?,
        resources: handle.path().resource_dir()?,
    };
    let window = handle.clone();
    let app = app::builder(paths).build(move |event, payload| {
        window
            .emit(event, payload)
            .map_err(|error| error.to_string())
    });
    computers::capacity::track(&app);
    agents::keys::set_up(&app);
    crate::comment_files::clean_up(&app);
    history::reclaim::set_up(&app);
    handle.manage(app);
    Ok(())
}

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

/// Gives the menu bar's tab and window items the keys of Settings →
/// Keyboard. Only macOS has that menu.
#[tauri::command]
fn set_menu_keys(
    app: tauri::AppHandle,
    keys: std::collections::HashMap<String, Option<String>>,
) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    return menu::set_keys(&app, &keys).map_err(|error| error.to_string());
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, keys);
        Ok(())
    }
}

/// Makes the main window from its config, which leaves it to the code so it
/// can open chat windows (see chat_windows.rs).
fn open_main_window(app: &tauri::AppHandle) -> tauri::Result<()> {
    let Some(config) = app.config().app.windows.iter().find(|w| w.label == "main") else {
        return Ok(());
    };
    tauri::WebviewWindowBuilder::from_config(app, config)?
        .on_new_window(chat_windows::on_new_window(app.clone()))
        .build()?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    #[cfg(target_os = "macos")]
    let builder = builder.menu(menu::build).on_menu_event(menu::handle);
    // An update starts rcode again.
    let mut restarts = false;
    let builder = builder
        .on_menu_event(background::handle_menu)
        .on_window_event(|window, event| {
            background::handle_window(window, event);
            browser::popout::handle_window(window, event);
        })
        .on_page_load(|webview, load| {
            use tauri::Manager;
            let is_new = load.event() == tauri::webview::PageLoadEvent::Started;
            // The first page loads before there is anything to forget.
            if is_new
                && webview.label() == "main"
                && let Some(app) = webview.try_state::<app::AppHandle>()
            {
                terminals::forget_page(&app);
                // The page that drew the chat windows is gone, without a
                // close of its own when it reloads or goes to another computer.
                chat_windows::close_all(webview.app_handle());
            }
        });
    #[cfg(target_os = "macos")]
    let builder = builder
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .manage(window_capture::StateData::default());
    builder
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_process::init())
        .setup(|app| {
            manage(app.handle())?;
            if app_updates_enabled(app.handle()) {
                app.handle()
                    .plugin(tauri_plugin_updater::Builder::new().build())?;
            }
            open_main_window(app.handle())?;
            background::set_up(app.handle());
            Ok(())
        })
        .manage(background::Background::default())
        .manage(chat_windows::ChatWindows::default())
        .manage(devices::hub::Hub::default())
        .manage(devices::stream::Streams::default())
        .invoke_handler(tauri::generate_handler![
            greet,
            #[cfg(target_os = "macos")]
            window_capture::configure_window_capture,
            #[cfg(target_os = "macos")]
            window_capture::window_capture_permissions,
            #[cfg(target_os = "macos")]
            window_capture::window_capture_request,
            #[cfg(target_os = "macos")]
            window_capture::window_capture_open_settings,
            #[cfg(target_os = "macos")]
            window_capture::list_capture_windows,
            #[cfg(target_os = "macos")]
            window_capture::capture_window,
            #[cfg(target_os = "macos")]
            window_capture::play_window_capture_sound,
            can_update_app,
            set_menu_keys,
            chat_windows::allow_chat_window,
            chat_windows::show_chat_window,
            chat_windows::close_chat_window,
            chat_windows::show_main_window,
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
            agents::keys::agent_keys,
            agents::keys::save_agent_key,
            agents::keys::remove_agent_key,
            agents::import::importable_sessions,
            agents::import::read_importable_session,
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
            agents::sessions::list_sessions,
            agents::sessions::attach_session,
            agents::sessions::note_session_saved,
            agents::sessions::save_attachment,
            agents::sessions::read_attachment,
            agents::sessions::delete_attachment,
            agents::sessions::undo_changes,
            agents::sessions::show_file,
            agents::sessions::find_file,
            agents::sessions::video_file,
            agents::sessions::page_file,
            agents::sessions::text_file,
            mcp::mcp_servers,
            mcp::save_mcp_server,
            mcp::save_agent_mcp_server,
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
            browser::start_browser,
            browser::browser_call,
            browser::browser_bind_tab,
            browser::browser_close_tab,
            browser::watch_browser,
            browser::drew_browser_frame,
            browser::leave_browser,
            browser::start_browser_recording,
            browser::stop_browser_recording,
            browser::browser_thumbnail,
            browser::save_browser_picture,
            browser::browser_upload_files,
            browser::browser_chat_files,
            browser::import::browser_import_sources,
            browser::import::browser_import_sites,
            browser::import::browser_import_icons,
            browser::import::import_browser_cookies,
            browser::import::clear_browser_sign_ins,
            browser::popout::open_popout,
            browser::popout::close_popout,
            browser::popout::leave_popout,
            history::load_history,
            history::load_chat,
            history::chat_heads,
            history::search::search_messages,
            history::search::chat_preview,
            history::chat_storage,
            history::steps::delete_old_steps,
            storage::disk_space,
            storage::storage_usage,
            storage::clear_storage,
            mole::mole_status,
            mole::install_mole,
            history::save_chat,
            history::update_chat,
            history::delete_chat,
            history::save_draft,
            history::delete_draft,
            history::save_project,
            history::delete_project,
            history::save_chat_group,
            history::delete_chat_group,
            history::load_schedules,
            history::save_schedule,
            history::delete_schedule,
            history::guides::load_pull_request_guide,
            history::guides::save_pull_request_guide,
            history::load_workflows,
            history::save_workflow,
            history::delete_workflow,
            history::save_workflow_run,
            history::delete_workflow_run,
            descriptions::project_description,
            descriptions::save_project_description,
            projects::project_favicon,
            project_file::read_project_file,
            project_file::create_project_file,
            pull_requests::pull_requests,
            pull_request_view::pull_request_inbox,
            pull_request_view::pull_request_preview,
            pull_request_view::pull_request_detail,
            pull_request_view::pull_request_diff,
            pull_request_view::pull_request_choices,
            pull_request_view::pull_request_edit,
            pull_request_view::pull_request_comment,
            pull_request_view::pull_request_check_logs,
            pull_request_view::pull_request_stack_plan,
            pull_request_view::pull_request_stack_merge,
            pull_request_view::pull_request_stack_merge_native,
            pull_request_view::pull_request_stack_rebase,
            issues::issue_trackers,
            issues::connect_issue_tracker,
            issues::disconnect_issue_tracker,
            issues::issue_inbox,
            issues::issue_detail,
            issues::issue_older_comments,
            issues::issue_choices,
            issues::issue_templates,
            issues::issue_edit,
            issues::comment_with_files,
            issues::issue_places,
            issues::create_issue,
            pictures::read_picture,
            pictures::send_picture,
            github_activity::github_activity,
            projects::check_folder,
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
            git_actions::publish_repository,
            worktrees::list_worktrees,
            worktrees::worktree_status,
            worktrees::worktree_branches,
            worktrees::repository_pull_requests,
            worktrees::checkout_pull_request,
            worktrees::create_worktree,
            worktrees::clean_worktree,
            checkpoints::save_checkpoint,
            checkpoints::checkpoint_state,
            checkpoints::restore_checkpoint,
            checkpoints::delete_checkpoints,
            worktrees::remove_worktree,
            worktrees::restore_worktree,
            devices::list_devices,
            devices::start_device,
            devices::stop_device,
            devices::device_frame,
            devices::save_device_screenshot,
            devices::android_input,
            devices::physical::android_wireless,
            devices::hub::device_hub_status,
            devices::hub::install_device_hub,
            devices::stream::open_device_stream,
            devices::stream::close_device_stream,
            devices::stream::send_device_input,
            devices::stream::read_device_stream,
            devices::control::device_elements,
            devices::control::control_device,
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
            checkouts::files::workspace_entries,
            checkouts::files::search_workspace,
            checkouts::files::read_workspace_file,
            checkouts::files::write_workspace_file,
            remote::assets::remote_asset,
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
            terminals::list_own_terminals,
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
            remote::connect::connect_status,
            remote::connect::turn_on_connect,
            remote::connect::sign_in_connect,
            remote::connect::cancel_connect_sign_in,
            remote::connect::turn_off_connect,
            remote::connect::sign_out_connect,
            remote::connect::set_phone_notifications,
            remote::connect::set_phone_activity,
            remote::remote_send,
            remote::remote_close,
            remote::set_workflow_hooks,
            remote::outside::outside_status,
            remote::outside::set_outside_enabled,
            remote::outside::approve_outside_sign_in,
            remote::outside::deny_outside_sign_in,
            remote::outside::create_outside_code,
            remote::outside::revoke_outside_agent,
            remote::guests::create_guest_share,
            remote::guests::stop_guest_share,
            remote::guests::guest_shares,
            remote::guests::set_guest_view,
            remote::guests::send_guest_message,
            remote::guests::dismiss_guest_message,
            remote::remote_answer,
            carry::repository_key,
            carry::folder_remote,
            carry::pack_work,
            carry::receive_work,
            carry::apply_work,
            settings_sync::read_synced_settings,
            settings_sync::write_synced_settings,
            settings_sync::create_settings_repository,
            settings_sync::forget_settings_repository,
            skills::list_skills,
            skills::read_skill_source,
            skills::install_skills,
            skills::remove_skill,
            skills::sync_skills,
            secrets::save_secrets,
            secrets::check_secret_reference,
            secrets::sweep_secrets,
            shared_storage::load_shared_storage,
            shared_storage::save_shared_storage,
            projects::projects_folder,
            computers::list_computers,
            computers::pair_computer,
            computers::pair_ssh_computer,
            computers::ssh_aliases,
            computers::capacity::computer_capacity,
            computers::forget_computer,
            computers::ask_computer,
            server::local::host_connection,
            server::local::server_address,
            server::local::server_status,
            server::local::set_server,
            server::local::open_computer,
            watches::watch_snapshot,
            watches::watch_command_risk
        ])
        .build(tauri::generate_context!())
        .expect("error while running tauri application")
        .run(move |app, event| match event {
            tauri::RunEvent::ExitRequested { code, .. } => {
                restarts = code == Some(tauri::RESTART_EXIT_CODE);
            }
            tauri::RunEvent::Exit => {
                // First, because this reads the processes with a command of its own.
                terminals::shutdown(&app::of(app));
                browser::shutdown(&app::of(app));
                app::async_runtime::block_on(async {
                    app::of(app).state::<computers::Ssh>().shutdown().await;
                });
                agents::shutdown();
                // The person sees it closed while T3 is told.
                for window in tauri::Manager::webview_windows(app).values() {
                    let _ = window.hide();
                }
                app::async_runtime::block_on(remote::connect::close(&app::of(app), restarts));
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
