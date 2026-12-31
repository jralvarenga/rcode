//! Runs rcode's commands for a page that reaches them over a socket. It's what
//! Tauri does in the desktop app: the arguments come by name, and what can't
//! travel, like the shared state, is filled in here.
use crate::{
    accounts, agents,
    app::{AppHandle, Channel, IntoBody, InvokeResponseBody, State, Upload},
    browser, carry, checkouts, checkpoints, computers, context_maps, descriptions, git_actions,
    github_activity, history, issues, mcp, mole, pictures, project_file, projects,
    pull_request_view, pull_requests, remote, secrets, settings_sync, shared_storage, skills,
    storage, terminals, usage, watches, workspace_changes, workspace_files, workspaces, worktrees,
};
use serde::de::DeserializeOwned;
use serde_json::{Map, Value};
use std::{borrow::Cow, collections::HashMap, fmt::Display, sync::Arc};

/// Sends one message of a channel to the page that made it.
pub type Pass = Arc<dyn Fn(u64, InvokeResponseBody) -> Result<(), String> + Send + Sync>;

/// A command the page asked for.
pub struct Call {
    pub app: AppHandle,
    pub command: String,
    pub arguments: Map<String, Value>,
    /// What describes `bytes`.
    pub headers: HashMap<String, String>,
    pub bytes: Option<Vec<u8>>,
    pub pass: Pass,
}

/// Something a command takes.
trait Argument: Sized {
    fn take(call: &mut Call, name: &str) -> Result<Self, String>;
}

/// What the page sent, by its name in the page.
fn value(call: &mut Call, name: &str) -> Value {
    call.arguments
        .remove(&camel_case(name))
        .unwrap_or(Value::Null)
}

fn camel_case(name: &str) -> String {
    let mut words = name.split('_');
    let first = words.next().unwrap_or_default().to_owned();
    words.fold(first, |mut all, word| {
        let mut letters = word.chars();
        all.extend(letters.next().map(|letter| letter.to_ascii_uppercase()));
        all.extend(letters);
        all
    })
}

impl<T: DeserializeOwned> Argument for T {
    fn take(call: &mut Call, name: &str) -> Result<Self, String> {
        let value = value(call, name);
        serde_json::from_value(value).map_err(|error| {
            format!(
                "invalid args `{}` for command `{}`: {error}",
                camel_case(name),
                call.command
            )
        })
    }
}

impl Argument for AppHandle {
    fn take(call: &mut Call, _: &str) -> Result<Self, String> {
        Ok(call.app.clone())
    }
}

impl<T: Send + Sync + 'static> Argument for State<'static, T> {
    fn take(call: &mut Call, _: &str) -> Result<Self, String> {
        Ok(call.app.state())
    }
}

impl<T: IntoBody> Argument for Channel<T> {
    fn take(call: &mut Call, name: &str) -> Result<Self, String> {
        let id = value(call, name)["channel"]
            .as_u64()
            .ok_or_else(|| format!("`{name}` isn't a channel."))?;
        let pass = Arc::clone(&call.pass);
        Ok(Self::new(move |body| pass(id, body)))
    }
}

impl Argument for Upload<'static> {
    fn take(call: &mut Call, _: &str) -> Result<Self, String> {
        Ok(Self {
            headers: std::mem::take(&mut call.headers),
            bytes: call.bytes.take().map(Cow::Owned),
        })
    }
}

fn answer<T: IntoBody, E: Display>(result: Result<T, E>) -> Result<InvokeResponseBody, String> {
    result.map_err(|error| error.to_string())?.into_body()
}

/// Runs the command, and turns what it returns into what the page gets.
macro_rules! respond {
    (async result $run:expr) => {
        answer($run.await)
    };
    (async plain $run:expr) => {
        $run.await.into_body()
    };
    (sync result $run:expr) => {
        answer($run)
    };
    (sync plain $run:expr) => {
        $run.into_body()
    };
}

/// Lists the commands with their arguments, in order and by name. Every command
/// the desktop app offers is here, except the ones that need its window.
macro_rules! commands {
    ($($flow:ident $kind:ident $($path:ident)::+($($argument:ident),*);)*) => {
        /// The full path of every command, spelled as in the desktop app.
        #[cfg(all(test, feature = "desktop"))]
        const COMMANDS: &[&str] = &[$(concat!($("::", stringify!($path)),+)),*];

        pub async fn run(mut call: Call) -> Result<InvokeResponseBody, String> {
            $(
                if [$(stringify!($path)),+].last() == Some(&call.command.as_str()) {
                    $(let $argument = Argument::take(&mut call, stringify!($argument))?;)*
                    return respond!($flow $kind $($path)::+($($argument),*));
                }
            )*
            Err(format!("Command {} not found", call.command))
        }
    };
}

commands! {
    async result browser::start_browser(app);
    async result browser::browser_call(state, session, method, params);
    sync plain browser::browser_bind_tab(state, id, binding);
    async result browser::browser_close_tab(state, id);
    sync result browser::watch_browser(state, session, viewer, frames);
    sync plain browser::drew_browser_frame(state, viewer);
    sync plain browser::leave_browser(state, viewer);
    async result browser::start_browser_recording(state, session);
    async result browser::stop_browser_recording(app, state, chat_id, session, encoder_session, encoder_target);
    async result browser::browser_thumbnail(state, session);
    async result browser::save_browser_picture(app, chat_id, data);
    async result browser::browser_upload_files(app, chat_id, folder, other_folders, paths);
    async result browser::browser_chat_files(app, chat_id, names);
    async result accounts::account_status(id, refresh_env);
    async result accounts::switch_account(id, key);
    async result accounts::sign_out_account(id, key);
    sync plain accounts::tasks::account_tasks(state);
    async result accounts::tasks::start_account_task(id, kind, app);
    sync plain accounts::tasks::cancel_account_task(id, state);
    async plain agents::agent_status(id, refresh_env);
    async result agents::agent_extras(id, folder);
    async result agents::agent_models(id);
    async result agents::agent_servers(id, folder);
    async result agents::agent_usage(id);
    async result agents::keys::agent_keys(id);
    async result agents::keys::save_agent_key(id, variable, value);
    async result agents::keys::remove_agent_key(id, variable);
    async result agents::import::importable_sessions(app, id);
    async result agents::import::read_importable_session(id, session, folder);
    async result usage::token_usage(app, state, window);
    sync plain agents::tasks::agent_tasks(state);
    async result agents::tasks::start_agent_task(id, kind, app);
    sync plain agents::tasks::cancel_agent_task(id, state);
    async plain agents::test_agent_connection(id);
    sync plain agents::tools::offer_agent_tools(app, state, instructions, task_instructions, tools);
    sync plain agents::tools::answer_agent_tool(state, id, text, is_error, image);
    async result agents::sessions::open_session(app, state, agent_tools, chat_id, provider, folder, folder_of, other_folders, settings, resume, follow_changes, suggest, tools, servers, session, events);
    async result agents::sessions::send_turn(app, state, chat_id, turn_id, text, attachments, settings, suggest, mentions, goal, command);
    sync result agents::sessions::interrupt_turn(state, chat_id);
    sync result agents::sessions::answer_request(state, chat_id, request_id, answer);
    sync plain agents::sessions::close_session(state, agent_tools, chat_id, ends_commands);
    sync plain agents::sessions::list_sessions(state);
    sync plain agents::sessions::attach_session(state, chat_id, session, after, events);
    sync plain agents::sessions::note_session_saved(state, chat_id, session, seq);
    async result agents::sessions::save_attachment(app, file);
    async result agents::sessions::read_attachment(app, chat_id, name);
    async result agents::sessions::delete_attachment(app, chat_id, name);
    async result agents::sessions::undo_changes(app, chat_id, folder, other_folders, diffs);
    async result agents::sessions::find_file(app, chat_id, folder, other_folders, path);
    async result agents::sessions::page_file(app, chat_id, folder, other_folders, path, is_image);
    async result agents::sessions::text_file(app, chat_id, folder, other_folders, path);
    async result mcp::mcp_servers(app);
    async result mcp::save_mcp_server(app, name, server, is_new);
    async result mcp::save_agent_mcp_server(app, name, server, is_new, owner);
    async result mcp::enable_mcp_server(app, name, is_enabled);
    async result mcp::remove_mcp_server(app, name);
    async result mcp::check_mcp_server(app, name);
    async result mcp::mcp_server_icon(app, name);
    async result mcp::mcp_site_icon(address);
    async result mcp::sign_in_mcp_server(app, name);
    sync plain mcp::cancel_mcp_sign_in(state, name);
    async result mcp::sign_out_mcp_server(app, name);
    async result mcp::found_mcp_servers(folders);
    async result mcp::leave_out_agent_server(app, name, is_off);
    sync result context_maps::context_index(app, state);
    async result context_maps::context_graph(app, id);
    async result context_maps::context_note(app, id, node_id);
    async result context_maps::context_for_folder(app, folder);
    sync result context_maps::refresh_context(app);
    async result history::load_history(app, state);
    async result history::load_chat(app, state, chat_id);
    async result history::chat_heads(app, state);
    async result history::search::search_messages(app, state, query, limit);
    async result history::search::chat_preview(app, state, chat_id, turn_id);
    async result history::chat_storage(app, chat_id);
    async result storage::disk_space(app, folders);
    async result storage::storage_usage(app);
    async result storage::clear_storage(app, target);
    async result mole::mole_status();
    async result mole::install_mole();
    async result history::save_chat(app, state, chat);
    async result history::update_chat(app, state, chat);
    async result history::delete_chat(app, state, sessions, chat_id);
    async result history::save_draft(app, state, draft);
    async result history::delete_draft(app, state, chat_id);
    async result history::save_project(app, state, project);
    async result history::delete_project(app, state, id);
    async result history::save_chat_group(app, state, group);
    async result history::delete_chat_group(app, state, id);
    async result history::load_schedules(app, state);
    async result history::save_schedule(app, state, id, data);
    async result history::delete_schedule(app, state, id);
    async result history::guides::load_pull_request_guide(app, state, url);
    async result history::guides::save_pull_request_guide(app, state, url, data);
    async result history::load_workflows(app, state);
    async result history::save_workflow(app, state, id, data);
    async result history::delete_workflow(app, state, id);
    async result history::save_workflow_run(app, state, id, workflow_id, key, data);
    async result history::delete_workflow_run(app, state, id);
    async result descriptions::project_description(folders, path);
    async result descriptions::save_project_description(folders, path, text, expected);
    async result projects::project_favicon(folders);
    async result project_file::read_project_file(folder);
    async result project_file::create_project_file(folder, text);
    async result pull_requests::pull_requests(folder, wanted);
    async result pull_request_view::pull_request_inbox(app, host, hostname);
    async result pull_request_view::pull_request_preview(app, url);
    async result pull_request_view::pull_request_detail(app, url);
    async result pull_request_view::pull_request_diff(url);
    async result pull_request_view::pull_request_choices(url);
    async result pull_request_view::pull_request_edit(url, change);
    async result pull_request_view::pull_request_check_logs(url, check, lines);
    async result pull_request_view::pull_request_stack_plan(url);
    async result pull_request_view::pull_request_stack_merge(url, method, commit, bypass, base);
    async result pull_request_view::pull_request_stack_merge_native(url, method, heads, bypass);
    async result pull_request_view::pull_request_stack_rebase(url, heads, progress);
    async result issues::issue_trackers(app);
    async result issues::connect_issue_tracker(app, tracker, form);
    async result issues::disconnect_issue_tracker(app, tracker);
    async result issues::issue_inbox(app, tracker, host, folders);
    async result issues::issue_detail(app, url);
    async result issues::issue_older_comments(app, url, before);
    async result issues::issue_choices(app, url);
    async result issues::issue_templates(app, tracker, host, place);
    async result issues::issue_edit(app, url, change);
    async result issues::issue_places(app, tracker, host, folders);
    async result issues::create_issue(app, tracker, host, issue);
    async result pictures::read_picture(app, page, src);
    async result pictures::send_picture(app, file);
    async result github_activity::github_activity();
    async result projects::check_folder(app, path);
    async result projects::create_project_folder(parent, name);
    async result projects::clone_repository(state, id, url, parent, name, progress);
    sync plain projects::cancel_clone(state, id);
    async result workspace_changes::workspace_changes(folder, pull_request_base, patch);
    async plain workspace_changes::workspace_machine();
    async result workspace_changes::run_workspace_script(app, project_id, project_folder, folder, script_id, expected_command);
    async result workspace_files::workspace_files(folder);
    async result workspaces::workspace_branches(folder);
    async result workspaces::workspace_branch_at(folder, at);
    async result workspaces::switch_branch(folder, name, create);
    async result git_actions::git_status(folder);
    async result git_actions::git_commit(folder, message, paths, expected_branch);
    async result git_actions::git_push(folder, expected_branch);
    async result git_actions::create_pull_request(folder, title, body, base, draft, expected_branch, upstream);
    async result git_actions::pull_request_upstream(folder);
    async result git_actions::create_branch_here(folder, name);
    async result git_actions::branch_commits(folder, base);
    async result git_actions::publish_repository(folder, host, hostname, repository, visibility);
    async result worktrees::list_worktrees(folder);
    async result worktrees::worktree_status(folder);
    async result worktrees::worktree_branches(folder);
    async result worktrees::repository_pull_requests(folder);
    async result worktrees::checkout_pull_request(folder, number);
    async result worktrees::create_worktree(app, worktree);
    async result worktrees::clean_worktree(app, folder, worktree, branches, locations, force);
    async result checkpoints::save_checkpoint(folder, chat_id, turn_id, replaces);
    async result checkpoints::checkpoint_state(folder, chat_id, turn_id, others);
    async result checkpoints::restore_checkpoint(folder, chat_id, turn_id, others);
    async result checkpoints::delete_checkpoints(folder, chat_id, turn_ids);
    async result worktrees::remove_worktree(folder, path, force, delete_branch);
    async result worktrees::restore_worktree(folder, worktree, branch);
    async result checkouts::status::checkout_status(folder);
    async result checkouts::status::checkout_refs(folder);
    async result checkouts::status::checkout_fetch(folder);
    async result checkouts::actions::checkout_init(folder);
    async result checkouts::actions::checkout_pull(folder);
    async result checkouts::actions::checkout_switch(folder, name);
    async result checkouts::actions::checkout_create_branch(folder, name);
    async result checkouts::actions::checkout_feature_branch(folder, name, expected_branch);
    async result checkouts::actions::checkout_commit_context(folder, paths);
    async result checkouts::actions::checkout_commit(folder, message, paths, expected_branch);
    async result checkouts::actions::checkout_push(folder, expected_branch, action_id);
    sync plain checkouts::actions::checkout_cancel_push(action_id);
    async result checkouts::actions::checkout_pull_request_context(folder, base);
    async result checkouts::actions::checkout_open_pull_request(folder, title, body, base, head);
    async result checkouts::review::review_diffs(folder, request);
    async result checkouts::files::workspace_entries(folder, directory);
    async result checkouts::files::search_workspace(folder, request);
    async result checkouts::files::read_workspace_file(folder, request);
    async result checkouts::files::write_workspace_file(folder, request);
    async result remote::assets::remote_asset(app, state, connection, source);
    async result checkouts::review::review_commits(folder, base);
    async result checkouts::review::review_file(folder, request);
    async result terminals::open_terminal(app, id, scope, folder, command, cols, rows, on_event);
    async result terminals::start_terminal(app, id, scope, folder, cols, rows);
    async result terminals::follow_terminal(app, id, viewer, cols, rows);
    async result terminals::tail_terminal(app, viewer, after, most);
    async result terminals::resize_followed(app, viewer, cols, rows);
    async result terminals::unfollow_terminal(app, viewer);
    async result terminals::clear_terminal(app, id);
    async result terminals::hide_terminal(app, id);
    async result terminals::write_terminal(state, id, data, is_binary, answers_for);
    sync plain terminals::read_terminal(state, id, bytes);
    sync result terminals::resize_terminal(state, id, cols, rows);
    async result terminals::close_terminal(state, id);
    async result terminals::list_terminals(state);
    async result terminals::plan_takeover(state, id);
    async result terminals::stop_terminal(state, id, running);
    async result terminals::kill_terminal(state, id);
    async result terminals::app_icon(path);
    async result remote::remote_ready(app, state);
    async result remote::remote_status(app, state);
    async result remote::set_remote_enabled(app, state, is_enabled);
    async result remote::create_remote_pairing(app, state, kind);
    async result remote::revoke_remote_device(app, state, device_id);
    async result remote::connect::connect_status(app, state);
    async result remote::connect::turn_on_connect(app, state, how);
    async result remote::connect::sign_in_connect(app, state, how);
    async result remote::connect::cancel_connect_sign_in(app, state);
    async result remote::connect::turn_off_connect(app, state);
    async result remote::connect::sign_out_connect(app, state);
    async result remote::connect::set_phone_notifications(app, state, on);
    async result remote::connect::set_phone_activity(app, state, chats);
    async result remote::remote_send(app, state, connection, frames);
    async result remote::remote_close(app, state, connection);
    async result remote::set_workflow_hooks(app, state, hooks);
    async result remote::outside::outside_status(app, state);
    async result remote::outside::set_outside_enabled(app, state, is_enabled);
    async result remote::outside::approve_outside_sign_in(app, state, request_id, level);
    async result remote::outside::deny_outside_sign_in(app, state, request_id);
    async result remote::outside::create_outside_code(app, state, level);
    async result remote::outside::revoke_outside_agent(app, state, agent_id);
    async result remote::guests::create_guest_share(app, state, chat_id, title);
    async result remote::guests::stop_guest_share(app, state, chat_id);
    async result remote::guests::guest_shares(app, state);
    async result remote::guests::set_guest_view(app, state, share_id, view, files);
    async result remote::guests::send_guest_message(app, state, share_id, message_id);
    async result remote::guests::dismiss_guest_message(app, state, share_id, message_id);
    async result watches::watch_snapshot(target, folder);
    sync plain watches::watch_command_risk(command, folders);
    async result carry::repository_key(folder);
    async result carry::folder_remote(folder);
    async result carry::pack_work(folder, with_changes, since);
    async result carry::receive_work(folder, work, branch, commits_changes);
    async result carry::apply_work(folder, changes);
    async result settings_sync::read_synced_settings(app, url);
    async result settings_sync::write_synced_settings(app, url, content, revision);
    async result settings_sync::create_settings_repository(name);
    async result settings_sync::forget_settings_repository(app);
    async result skills::list_skills(app);
    async result skills::read_skill_source(app, source);
    async result skills::install_skills(app, source, commit, names);
    async result skills::remove_skill(app, name);
    async result skills::sync_skills(app, wanted, removed);
    async result secrets::save_secrets(app, secrets, delivery, owner);
    async result secrets::check_secret_reference(source);
    async result secrets::sweep_secrets(app);
    async result shared_storage::load_shared_storage(app);
    async result shared_storage::save_shared_storage(app, key, value);
    sync plain projects::projects_folder(app);
    async result computers::list_computers(app);
    async result computers::pair_computer(app, link);
    async result computers::pair_ssh_computer(app, host);
    async result computers::ssh_aliases(app);
    async result computers::capacity::computer_capacity(app);
    async result computers::forget_computer(app, id);
    async result computers::ask_computer(app, id, method, payload);
    sync plain remote::remote_answer(state, id, answer, error);
    async result super::set_background_work(state, work);
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::app::{Paths, builder};
    use serde_json::json;

    fn call(app: &AppHandle, command: &str, arguments: Value) -> Call {
        Call {
            app: app.clone(),
            command: command.into(),
            arguments: arguments.as_object().unwrap().clone(),
            headers: HashMap::new(),
            bytes: None,
            pass: Arc::new(|_, _| Ok(())),
        }
    }

    fn app(folder: &tempfile::TempDir) -> AppHandle {
        let path = folder.path().to_path_buf();
        builder(Paths {
            data: path.clone(),
            home: path.clone(),
            resources: path,
        })
        .build(|_, _| Ok(()))
    }

    #[tokio::test]
    async fn runs_a_command_with_its_arguments_by_name() {
        let folder = tempfile::tempdir().unwrap();
        let app = app(&folder);
        let saved = run(call(
            &app,
            "save_schedule",
            json!({"id": "s", "data": "{}"}),
        ))
        .await;
        assert_eq!(saved, Ok(InvokeResponseBody::Json("null".into())));
        let InvokeResponseBody::Json(list) =
            run(call(&app, "load_schedules", json!({}))).await.unwrap()
        else {
            panic!("it isn't JSON");
        };
        assert!(list.contains("{}"), "{list}");
    }

    #[tokio::test]
    async fn keeps_a_file_and_gives_back_its_bytes() {
        let folder = tempfile::tempdir().unwrap();
        let app = app(&folder);
        let mut save = call(&app, "save_attachment", json!({}));
        save.headers = [("chat-id", "chat"), ("file-name", "a%20b.txt")]
            .map(|(name, value)| (name.to_owned(), value.to_owned()))
            .into();
        save.bytes = Some(b"hello".to_vec());
        assert_eq!(
            run(save).await,
            Ok(InvokeResponseBody::Json("\"a b.txt\"".into()))
        );
        let read = json!({"chatId": "chat", "name": "a b.txt"});
        assert_eq!(
            run(call(&app, "read_attachment", read)).await,
            Ok(InvokeResponseBody::Raw(b"hello".to_vec()))
        );
    }

    #[tokio::test]
    async fn says_what_is_wrong_with_a_call() {
        let folder = tempfile::tempdir().unwrap();
        let app = app(&folder);
        let unknown = run(call(&app, "rm", json!({}))).await;
        assert_eq!(unknown, Err("Command rm not found".into()));
        let error = run(call(&app, "load_chat", json!({}))).await.unwrap_err();
        assert!(error.contains("`chatId`"), "{error}");
    }

    /// A command added to the desktop app has to work in the server too.
    #[cfg(feature = "desktop")]
    #[test]
    fn has_every_command_that_needs_no_window() {
        const NEED_THE_WINDOW: [&str; 49] = [
            "greet",
            "can_update_app",
            "set_menu_keys",
            "chat_windows::allow_chat_window",
            "chat_windows::show_chat_window",
            "chat_windows::close_chat_window",
            "chat_windows::show_main_window",
            "agents::sessions::show_file",
            "agents::sessions::video_file",
            "background::set_background_work",
            "browser::import::browser_import_sources",
            "browser::import::browser_import_sites",
            "browser::import::browser_import_icons",
            "browser::import::import_browser_cookies",
            "browser::import::clear_browser_sign_ins",
            "browser::popout::open_popout",
            "browser::popout::close_popout",
            "browser::popout::leave_popout",
            "context_maps::reveal_context",
            "editors::workspace_editors",
            "editors::open_workspace",
            "devices::list_devices",
            "devices::start_device",
            "devices::stop_device",
            "devices::device_frame",
            "devices::save_device_screenshot",
            "devices::android_input",
            "devices::physical::android_wireless",
            "devices::hub::device_hub_status",
            "devices::hub::install_device_hub",
            "devices::stream::open_device_stream",
            "devices::stream::close_device_stream",
            "devices::stream::send_device_input",
            "devices::stream::read_device_stream",
            "devices::control::device_elements",
            "devices::control::control_device",
            "terminals::show_terminal_app",
            "server::local::host_connection",
            "server::local::server_address",
            "server::local::server_status",
            "server::local::set_server",
            "server::local::open_computer",
            "window_capture::configure_window_capture",
            "window_capture::window_capture_permissions",
            "window_capture::window_capture_request",
            "window_capture::window_capture_open_settings",
            "window_capture::list_capture_windows",
            "window_capture::capture_window",
            "window_capture::play_window_capture_sound",
        ];
        let desktop = include_str!("../desktop.rs");
        let list = desktop.split("generate_handler![").nth(1).unwrap();
        let list = list.split("])").next().unwrap();
        // Leaves out attributes, like a command only macOS has.
        let list = list
            .lines()
            .map(str::trim)
            .filter(|line| !line.starts_with("#["))
            .collect::<String>();
        for command in list.split(',').map(str::trim).filter(|one| !one.is_empty()) {
            let is_known = COMMANDS.contains(&format!("::{command}").as_str());
            assert_ne!(
                is_known,
                NEED_THE_WINDOW.contains(&command),
                "{command} is in both lists or in neither"
            );
        }
    }
}
