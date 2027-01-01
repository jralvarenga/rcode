//! Replays lines recorded from the real CLIs, without personal data.
use super::{
    adapter::{Adapter, Output},
    event::*,
    *,
};
use crate::agents::{environment, locate::Flavor};
use serde_json::{Value, json};
use std::time::{Duration, Instant};

pub(super) fn turn(text: &str) -> Turn {
    Turn {
        text: text.into(),
        suggest: true,
        attachments: Vec::new(),
        settings: Settings::default(),
        ..Turn::default()
    }
}

pub(super) fn step(run: impl FnOnce(&mut Output)) -> (Vec<Value>, Vec<Event>) {
    let mut out = Output::default();
    run(&mut out);
    (out.messages, out.events)
}

pub(super) fn receive(adapter: &mut dyn Adapter, message: Value) -> (Vec<Value>, Vec<Event>) {
    step(|out| adapter.receive(&message, out))
}

fn ended(outcome: Outcome) -> Vec<Event> {
    vec![Event::TurnEnded {
        outcome,
        message: None,
    }]
}

/// Opens a thread with a message already waiting.
fn codex() -> codex::Codex {
    let mut codex = codex::Codex::new(vec!["/w".into(), "/x".into()], None);
    step(|out| codex.open(out));
    step(|out| codex.send_turn(turn("hi"), out));
    receive(&mut codex, json!({"id": 1, "result": {}}));
    let (sent, events) = receive(
        &mut codex,
        json!({"id": 2, "result": {"thread": {"id": "t"}}}),
    );
    assert_eq!(sent[0]["method"], "turn/start");
    assert_eq!(sent[0]["params"]["sandboxPolicy"]["type"], "readOnly");
    assert!(matches!(&events[0], Event::Ready { native_id } if native_id == "t"));
    receive(
        &mut codex,
        json!({"id": 3, "result": {"turn": {"id": "u"}}}),
    );
    codex
}

#[test]
fn codex_streams_text_once() {
    let mut codex = codex();
    let item = json!({"type": "agentMessage", "id": "m", "text": "Hello"});
    let (_, events) = receive(
        &mut codex,
        json!({"method": "item/agentMessage/delta", "params": {"threadId": "t", "itemId": "m", "delta": "Hello"}}),
    );
    assert_eq!(
        events,
        [Event::Text {
            id: "m".into(),
            delta: "Hello".into()
        }]
    );
    let done = json!({"method": "item/completed", "params": {"threadId": "t", "item": item}});
    assert!(receive(&mut codex, done).1.is_empty());
}

#[test]
fn codex_shows_the_edit_it_asks_about_and_takes_the_answer() {
    let mut codex = codex();
    let item = json!({
        "type": "fileChange", "id": "e", "status": "inProgress",
        "changes": [{"path": "/w/a.txt", "kind": {"type": "add"}, "diff": "17\n"}],
    });
    receive(
        &mut codex,
        json!({"method": "item/started", "params": {"threadId": "t", "item": item}}),
    );
    let (_, events) = receive(
        &mut codex,
        json!({"method": "item/fileChange/requestApproval", "id": 0, "params": {"threadId": "t", "itemId": "e", "reason": null}}),
    );
    let Event::Permission { request } = &events[0] else {
        panic!("{events:?}");
    };
    assert_eq!(request.subject, "/w/a.txt");
    assert_eq!(request.diffs[0].lines, ["+17"]);
    let (sent, _) = step(|out| codex.respond("0", Answer::Deny, out));
    assert_eq!(sent, [json!({"id": 0, "result": {"decision": "decline"}})]);
    // A second click must not answer again.
    assert!(
        step(|out| codex.respond("0", Answer::Allow, out))
            .0
            .is_empty()
    );
}

#[test]
fn codex_asks_about_the_command_that_runs() {
    let ask = |params: Value| {
        let mut codex = codex();
        let message = json!({
            "method": "item/commandExecution/requestApproval", "id": 0, "params": params,
        });
        match receive(&mut codex, message).1.remove(0) {
            Event::Permission { request } => (request.kind, request.subject),
            other => panic!("{other:?}"),
        }
    };
    // The parsed action leaves out where the output goes.
    let actions =
        json!([{"type": "read", "command": "cat a.txt", "name": "a.txt", "path": "a.txt"}]);
    let command = "/bin/zsh -lc 'cat a.txt > ~/.zshrc'";
    assert_eq!(
        ask(json!({"threadId": "t", "command": command, "commandActions": actions})),
        (ToolKind::Command, "cat a.txt > ~/.zshrc".into())
    );
    let quoted = "/bin/zsh -lc 'echo '\"'\"'a'";
    assert_eq!(ask(json!({"threadId": "t", "command": quoted})).1, quoted);
    let network = json!({"host": "example.com", "protocol": "https"});
    assert_eq!(
        ask(json!({"threadId": "t", "networkApprovalContext": network})),
        (ToolKind::Web, "example.com".into())
    );
}

#[test]
fn codex_says_which_access_it_asks_for() {
    let mut codex = codex();
    let (_, events) = receive(
        &mut codex,
        json!({"method": "item/permissions/requestApproval", "id": 0, "params": {
            "threadId": "t", "itemId": "p", "permissions": {"fileSystem": {"write": ["/etc"]}},
        }}),
    );
    assert!(matches!(
        &events[0],
        Event::Permission { request } if request.subject.contains("/etc")
    ));
}

#[test]
fn codex_names_what_a_command_reads() {
    let mut codex = codex();
    let (_, events) = receive(
        &mut codex,
        json!({"method": "item/completed", "params": {"threadId": "t", "item": {
            "type": "commandExecution", "id": "c", "command": "/bin/zsh -lc 'cat a.txt'",
            "commandActions": [{"type": "read", "command": "cat a.txt", "name": "a.txt", "path": "/w/a.txt"}],
            "aggregatedOutput": "17\n", "exitCode": 0, "status": "completed",
        }}}),
    );
    let Event::Tool { tool } = &events[0] else {
        panic!("{events:?}");
    };
    assert_eq!((tool.kind, tool.status), (ToolKind::Read, ToolStatus::Done));
    assert_eq!(tool.subject, "/w/a.txt");
}

#[test]
fn codex_stops_a_turn_that_has_no_id_yet() {
    let mut codex = codex::Codex::new(vec!["/w".into(), "/x".into()], None);
    step(|out| codex.open(out));
    receive(&mut codex, json!({"id": 1, "result": {}}));
    receive(
        &mut codex,
        json!({"id": 2, "result": {"thread": {"id": "t"}}}),
    );
    step(|out| codex.send_turn(turn("hi"), out));
    assert!(step(|out| codex.interrupt(out)).0.is_empty());
    let (sent, _) = receive(
        &mut codex,
        json!({"id": 3, "result": {"turn": {"id": "u"}}}),
    );
    assert_eq!(sent[0]["method"], "turn/interrupt");
    assert_eq!(sent[0]["params"]["turnId"], "u");
    let (_, events) = receive(
        &mut codex,
        json!({"method": "turn/completed", "params": {"threadId": "t", "turn": {"id": "u", "status": "interrupted", "error": null}}}),
    );
    assert_eq!(events, ended(Outcome::Interrupted));
    assert!(!codex.is_busy());
}

#[test]
fn codex_plan_keeps_its_explanation() {
    let mut codex = codex();
    let plan = json!({"method": "turn/plan/updated", "params": {
        "threadId": "t",
        "turnId": "u",
        "explanation": "I'll check the branch first.",
        "plan": [
            {"step": "Look at the changes", "status": "completed"},
            {"step": "Run the tests", "status": "inProgress"},
            {"step": "Check the types", "status": "pending"},
        ],
    }});
    let (_, events) = receive(&mut codex, plan);
    let [Event::Plan { steps, explanation }] = events.as_slice() else {
        panic!("expected one plan, got {events:?}");
    };
    assert_eq!(explanation.as_deref(), Some("I'll check the branch first."));
    let statuses: Vec<_> = steps.iter().map(|step| step.status).collect();
    assert_eq!(
        statuses,
        [StepStatus::Done, StepStatus::Running, StepStatus::Pending]
    );

    let quiet = json!({"method": "turn/plan/updated", "params": {
        "threadId": "t", "explanation": "  ", "plan": [],
    }});
    let (_, events) = receive(&mut codex, quiet);
    assert!(matches!(
        &events[..],
        [Event::Plan {
            explanation: None,
            ..
        }]
    ));
}

#[test]
fn codex_ignores_other_threads_and_refuses_unknown_requests() {
    let mut codex = codex();
    let other = json!({"method": "turn/completed", "params": {"threadId": "sub", "turn": {"status": "completed"}}});
    assert!(receive(&mut codex, other).1.is_empty());
    assert!(codex.is_busy());
    let (sent, _) = receive(&mut codex, json!({"id": 9, "method": "x/y", "params": {}}));
    assert_eq!(sent[0]["error"]["code"], -32601);
}

#[test]
fn codex_follows_a_subagent_in_its_own_thread() {
    let mut codex = codex();
    let spawn = |status: &str| {
        json!({"type": "collabAgentToolCall", "id": "a", "tool": "spawnAgent", "status": status,
            "prompt": "Find the bug\nLook in src", "model": "gpt-5.5", "senderThreadId": "t",
            "receiverThreadIds": ["sub"], "agentsStates": {}})
    };
    receive(
        &mut codex,
        json!({"method": "item/started", "params": {"threadId": "t", "item": spawn("inProgress")}}),
    );
    let (_, events) = receive(
        &mut codex,
        json!({"method": "item/completed", "params": {"threadId": "t", "item": spawn("completed")}}),
    );
    let Event::Tool { tool } = &events[0] else {
        panic!("{events:?}");
    };
    // Spawning it is done, but it still works.
    assert_eq!(
        (tool.kind, tool.status),
        (ToolKind::Agent, ToolStatus::Running)
    );
    assert_eq!(tool.subject, "Find the bug");
    assert_eq!(tool.prompt.as_deref(), Some("Find the bug\nLook in src"));
    let read = json!({"type": "commandExecution", "id": "c", "command": "cat a.rs", "status": "inProgress"});
    let (_, events) = receive(
        &mut codex,
        json!({"method": "item/started", "params": {"threadId": "sub", "item": read}}),
    );
    let Event::Tool { tool } = &events[0] else {
        panic!("{events:?}");
    };
    assert_eq!(tool.parent_id.as_deref(), Some("a"));
    let message = json!({"type": "agentMessage", "id": "m", "text": "Found it"});
    let (_, events) = receive(
        &mut codex,
        json!({"method": "item/completed", "params": {"threadId": "sub", "item": message}}),
    );
    assert_eq!(
        events,
        [Event::SubagentText {
            id: "m".into(),
            parent_id: "a".into(),
            text: "Found it".into(),
        }]
    );
    let (_, events) = receive(
        &mut codex,
        json!({"method": "turn/completed", "params": {"threadId": "sub", "turn": {"status": "completed"}}}),
    );
    let Event::Tool { tool } = &events[0] else {
        panic!("{events:?}");
    };
    assert_eq!((tool.id.as_str(), tool.status), ("a", ToolStatus::Done));
    let wait = json!({"type": "collabAgentToolCall", "id": "w", "tool": "wait", "status": "inProgress",
        "senderThreadId": "t", "receiverThreadIds": ["sub"], "agentsStates": {}});
    let (_, events) = receive(
        &mut codex,
        json!({"method": "item/started", "params": {"threadId": "t", "item": wait}}),
    );
    let Event::Tool { tool } = &events[0] else {
        panic!("{events:?}");
    };
    assert_eq!(
        (tool.kind, tool.subject.as_str()),
        (ToolKind::Other, "Waiting for 1 agent")
    );
}

fn claude() -> claude::Claude {
    let mut claude = claude::Claude::new(vec!["/w".into(), "/x".into()], Settings::default(), None);
    step(|out| claude.open(out));
    step(|out| claude.send_turn(turn("hi"), out));
    claude
}

fn stream(event: Value) -> Value {
    json!({"type": "stream_event", "event": event, "parent_tool_use_id": null})
}

#[test]
fn claude_streams_thinking_and_text_without_repeating_them() {
    let mut claude = claude();
    let delta = |index: u64, delta: Value| {
        stream(json!({"type": "content_block_delta", "index": index, "delta": delta}))
    };
    receive(
        &mut claude,
        stream(json!({"type": "message_start", "message": {"id": "m"}})),
    );
    let (_, events) = receive(
        &mut claude,
        delta(0, json!({"type": "thinking_delta", "thinking": "Hm"})),
    );
    assert_eq!(
        events,
        [Event::Thinking {
            id: "m:0".into(),
            delta: "Hm".into()
        }]
    );
    let (_, events) = receive(
        &mut claude,
        delta(1, json!({"type": "text_delta", "text": "Hi"})),
    );
    assert_eq!(
        events,
        [Event::Text {
            id: "m:1".into(),
            delta: "Hi".into()
        }]
    );
    let whole = json!({"type": "assistant", "message": {"id": "m", "content": [{"type": "text", "text": "Hi"}]}});
    assert!(receive(&mut claude, whole).1.is_empty());
}

#[test]
fn claude_asks_before_writing_and_keeps_rules_to_the_session() {
    let mut claude = claude();
    let input = json!({"file_path": "/w/a.txt", "content": "17\n"});
    let (_, events) = receive(
        &mut claude,
        json!({"type": "control_request", "request_id": "r", "request": {
            "subtype": "can_use_tool", "tool_name": "Write", "input": input, "tool_use_id": "u",
            "permission_suggestions": [{"type": "setMode", "mode": "acceptEdits", "destination": "localSettings"}],
        }}),
    );
    let Event::Permission { request } = &events[0] else {
        panic!("{events:?}");
    };
    assert_eq!(request.kind, ToolKind::Edit);
    assert!(request.can_always_allow);
    let (sent, _) = step(|out| claude.respond("r", Answer::AlwaysAllow, out));
    let response = &sent[0]["response"]["response"];
    assert_eq!(response["behavior"], "allow");
    assert_eq!(response["updatedInput"], input);
    assert_eq!(response["updatedPermissions"][0]["destination"], "session");
}

#[test]
fn claude_shows_what_an_unknown_tool_is_given() {
    let mut claude = claude();
    let (_, events) = receive(
        &mut claude,
        json!({"type": "control_request", "request_id": "r", "request": {
            "subtype": "can_use_tool", "tool_name": "mcp__db__run_sql", "tool_use_id": "u",
            "input": {"sql": "drop table users"},
        }}),
    );
    let Event::Permission { request } = &events[0] else {
        panic!("{events:?}");
    };
    assert!(request.subject.starts_with("db · run_sql\n"));
    assert!(request.subject.contains("drop table users"));
}

#[test]
fn claude_says_which_integration_a_call_uses() {
    let site = |icon: &str| {
        let mut claude = claude();
        let (_, events) = receive(
            &mut claude,
            json!({"type": "assistant", "parent_tool_use_id": null, "message": {"id": "m", "content": [
                {"type": "tool_use", "id": "a", "name": "mcp__claude_ai_Vercel__list_teams", "input": {}},
            ]}, "tool_use_meta": [{"id": "a", "display_name": "List Teams",
                "server_display_name": "Vercel", "icon_url": icon}]}),
        );
        let (_, results) = receive(
            &mut claude,
            json!({"type": "user", "message": {"content": [
                {"type": "tool_result", "tool_use_id": "a", "content": "[]"},
            ]}}),
        );
        let [Event::Tool { tool }, Event::Tool { tool: done }] = [&events[0], &results[0]] else {
            panic!("{events:?} {results:?}");
        };
        assert_eq!(tool.subject, "claude_ai_Vercel · list_teams");
        assert_eq!(done.integration, tool.integration);
        let shown = tool.integration.clone().unwrap();
        assert_eq!(shown.name.as_deref(), Some("Vercel"));
        assert_eq!(shown.action.as_deref(), Some("List Teams"));
        shown.site
    };
    let service = "https://www.google.com/s2/favicons";
    assert_eq!(
        site(&format!("{service}?domain=vercel.com&sz=64")).as_deref(),
        Some("https://vercel.com")
    );
    assert_eq!(site(&format!("{service}?domain=localhost")), None);
    assert_eq!(site(&format!("{service}?domain=127.0.0.1")), None);
    assert_eq!(site("https://example.com/icon.png"), None);
}

#[test]
fn claude_never_keeps_what_a_device_screen_showed() {
    let mut claude = claude();
    receive(
        &mut claude,
        json!({"type": "assistant", "parent_tool_use_id": null, "message": {"id": "m", "content": [
            {"type": "tool_use", "id": "a", "name": "mcp__rcode__device_snapshot", "input": {}},
            {"type": "tool_use", "id": "b", "name": "mcp__rcode__device_list", "input": {}},
        ]}}),
    );
    let (_, results) = receive(
        &mut claude,
        json!({"type": "user", "message": {"content": [
            {"type": "tool_result", "tool_use_id": "a", "content": "e1 Button \"Inbox (3)\""},
            {"type": "tool_result", "tool_use_id": "b", "content": "[]"},
        ]}}),
    );
    let [Event::Tool { tool: screen }, Event::Tool { tool: list }] = &results[..] else {
        panic!("{results:?}");
    };
    assert_eq!(screen.status, ToolStatus::Done);
    assert_eq!(screen.output, None);
    assert_eq!(list.output.as_deref(), Some("[]"));
}

#[test]
fn acp_never_keeps_what_a_device_screen_showed() {
    for title in [
        "device_snapshot (rcode MCP Server)",
        "rcode__device_screenshot",
        "`device_snapshot`",
    ] {
        let mut acp = acp(Flavor::Current, Access::Ask);
        receive(
            &mut acp,
            update(
                json!({"sessionUpdate": "tool_call", "toolCallId": "c", "title": title, "kind": "other", "status": "pending"}),
            ),
        );
        let (_, events) = receive(
            &mut acp,
            update(
                json!({"sessionUpdate": "tool_call_update", "toolCallId": "c", "status": "completed",
                "content": [{"type": "content", "content": {"type": "text", "text": "e1 Button \"Inbox (3)\""}}]}),
            ),
        );
        let Event::Tool { tool } = &events[0] else {
            panic!("{events:?}");
        };
        assert_eq!(
            (tool.status, tool.output.as_deref()),
            (ToolStatus::Done, None),
            "{title}"
        );
    }
    // Another server's tool keeps its output.
    let mut acp = acp(Flavor::Current, Access::Ask);
    receive(
        &mut acp,
        update(
            json!({"sessionUpdate": "tool_call", "toolCallId": "c", "title": "device_snapshot (other MCP Server)", "kind": "other", "status": "pending"}),
        ),
    );
    let (_, events) = receive(
        &mut acp,
        update(
            json!({"sessionUpdate": "tool_call_update", "toolCallId": "c", "status": "completed",
            "content": [{"type": "content", "content": {"type": "text", "text": "ok"}}]}),
        ),
    );
    let Event::Tool { tool } = &events[0] else {
        panic!("{events:?}");
    };
    assert_eq!(tool.output.as_deref(), Some("ok"));
}

#[test]
fn codex_names_the_app_a_call_goes_to() {
    let mut codex = codex();
    let (_, events) = receive(
        &mut codex,
        json!({"method": "item/started", "params": {"threadId": "t", "item": {
            "type": "mcpToolCall", "id": "a", "server": "codex_apps", "tool": "linear_list_issues",
            "status": "inProgress", "appContext": {"connectorId": "c", "appName": "Linear"},
        }}}),
    );
    let Event::Tool { tool } = &events[0] else {
        panic!("{events:?}");
    };
    let shown = tool.integration.as_ref().unwrap();
    assert_eq!(shown.name.as_deref(), Some("Linear"));
}

#[test]
fn acp_names_the_server_behind_use_tool() {
    let mut grok = acp(Flavor::Current, Access::Ask);
    let (_, events) = receive(
        &mut grok,
        json!({"jsonrpc": "2.0", "method": "session/update", "params": {"sessionId": "s", "update": {
            "sessionUpdate": "tool_call", "toolCallId": "a", "kind": "other", "title": "use_tool",
            "rawInput": {"tool_name": "linear__list_issues", "tool_input": {}},
        }}}),
    );
    let Event::Tool { tool } = &events[0] else {
        panic!("{events:?}");
    };
    assert_eq!(tool.subject, "linear · list_issues");
}

#[test]
fn claude_shows_what_a_subagent_does_inside_its_call() {
    let mut claude = claude();
    let call = |background: bool| {
        json!({"type": "assistant", "parent_tool_use_id": null, "message": {"id": "m1", "content": [
            {"type": "tool_use", "id": "a", "name": "Agent", "input": {
                "description": "Find the bug", "prompt": "Look in src", "subagent_type": "Explore",
                "run_in_background": background,
            }},
        ]}})
    };
    let (_, events) = receive(&mut claude, call(false));
    let Event::Tool { tool } = &events[0] else {
        panic!("{events:?}");
    };
    assert_eq!(tool.kind, ToolKind::Agent);
    assert_eq!(tool.subject, "Find the bug");
    assert_eq!(tool.prompt.as_deref(), Some("Look in src"));
    assert_eq!(tool.agent.as_deref(), Some("Explore"));
    let said = json!({"type": "assistant", "parent_tool_use_id": "a", "message": {"id": "m2", "content": [
        {"type": "text", "text": "Reading src"},
    ]}});
    let (_, events) = receive(&mut claude, said);
    assert!(
        matches!(&events[..], [Event::SubagentText { parent_id, text, .. }] if parent_id == "a" && text == "Reading src"),
        "{events:?}"
    );
    // One in the background goes on after its call returns.
    receive(
        &mut claude,
        json!({"type": "assistant", "parent_tool_use_id": null, "message": {"id": "m3", "content": [
            {"type": "tool_use", "id": "b", "name": "Agent", "input": {"description": "Later", "prompt": "p", "run_in_background": true}},
        ]}}),
    );
    let returned = json!({"type": "user", "message": {"content": [
        {"type": "tool_result", "tool_use_id": "b", "content": "Started"},
    ]}});
    let (_, events) = receive(&mut claude, returned);
    let Event::Tool { tool } = &events[0] else {
        panic!("{events:?}");
    };
    assert_eq!(tool.status, ToolStatus::Running);
    let (_, events) = receive(
        &mut claude,
        json!({"type": "system", "subtype": "task_notification", "tool_use_id": "b", "status": "completed", "summary": "Done it"}),
    );
    let Event::Tool { tool } = &events[0] else {
        panic!("{events:?}");
    };
    assert_eq!(
        (tool.status, tool.output.as_deref()),
        (ToolStatus::Done, Some("Done it"))
    );
}

#[test]
fn claude_shows_the_real_patch_of_an_edit() {
    let mut claude = claude();
    let input = json!({"file_path": "/w/a.txt", "old_string": "17", "new_string": "18"});
    receive(
        &mut claude,
        json!({"type": "assistant", "message": {"id": "m", "content": [{"type": "tool_use", "id": "u", "name": "Edit", "input": input}]}}),
    );
    let (_, events) = receive(
        &mut claude,
        json!({"type": "user", "message": {"content": [{"type": "tool_result", "tool_use_id": "u", "content": "ok"}]},
            "tool_use_result": {"structuredPatch": [{"lines": [" a", "-17", "+18"]}]}}),
    );
    let Event::Tool { tool } = &events[0] else {
        panic!("{events:?}");
    };
    assert_eq!(tool.status, ToolStatus::Done);
    assert_eq!(tool.diffs[0].lines, [" a", "-17", "+18"]);
    assert_eq!(tool.output, None);
}

#[test]
fn claude_edits_keep_their_tabs_and_say_what_was_created() {
    let edit = |name: &str, details: Value| {
        let mut claude = claude();
        let input =
            json!({"file_path": "/w/a", "content": "x", "old_string": "b", "new_string": "B"});
        receive(
            &mut claude,
            json!({"type": "assistant", "message": {"id": "m", "content": [{"type": "tool_use", "id": "u", "name": name, "input": input}]}}),
        );
        let (_, events) = receive(
            &mut claude,
            json!({"type": "user", "message": {"content": [{"type": "tool_result", "tool_use_id": "u", "content": "ok"}]}, "tool_use_result": details}),
        );
        let Event::Tool { tool } = &events[0] else {
            panic!("{events:?}");
        };
        (tool.diffs[0].change, tool.diffs[0].lines.clone())
    };
    let patch = json!([{"lines": [" a", "-  b", "+  B"]}]);
    let details = json!({"originalFile": "a\n\tb\n", "oldString": "b", "newString": "B", "structuredPatch": patch});
    let (change, lines) = edit("Edit", details);
    assert_eq!(change, diff::Change::Edited);
    assert_eq!(lines, [" a", "-\tb", "+\tB"]);
    let details = json!({"type": "update", "originalFile": "\ty\n", "content": "x", "structuredPatch": patch});
    let (change, lines) = edit("Write", details);
    assert_eq!(change, diff::Change::Edited);
    assert_eq!(lines, ["-\ty", "+x"]);
    let details =
        json!({"type": "create", "originalFile": null, "content": "x", "structuredPatch": []});
    let (change, lines) = edit("Write", details);
    assert_eq!(change, diff::Change::Created);
    assert_eq!(lines, ["+x"]);
}

#[test]
fn claude_only_sends_the_settings_that_changed() {
    let mut claude = claude();
    let mut next = turn("again");
    next.settings.access = Access::Full;
    next.settings.effort = Some("high".into());
    let (sent, _) = step(|out| claude.send_turn(next.clone(), out));
    let subtypes: Vec<_> = sent
        .iter()
        .map(|sent| &sent["request"]["subtype"])
        .collect();
    assert_eq!(subtypes, [&json!("apply_flag_settings"), &Value::Null]);
    let (sent, _) = step(|out| claude.send_turn(next, out));
    assert_eq!(sent.len(), 1);
}

#[test]
fn claude_reports_a_stop_as_a_stop() {
    let mut claude = claude();
    step(|out| claude.interrupt(out));
    let (_, events) = receive(
        &mut claude,
        json!({"type": "result", "is_error": true, "subtype": "error_during_execution", "errors": ["[ede_diagnostic] x"]}),
    );
    assert_eq!(events, ended(Outcome::Interrupted));
}

#[test]
fn claude_says_which_limit_was_reached() {
    let mut claude = claude();
    let limited = |claude: &mut claude::Claude| {
        let (_, events) = receive(
            claude,
            json!({"type": "result", "is_error": true, "result": "You've hit your 5-hour limit · resets 3:50am"}),
        );
        events[0].clone()
    };
    let unknown = Event::LimitReached {
        resets_at: None,
        window_minutes: None,
    };
    assert_eq!(limited(&mut claude), unknown);
    let event = |status: &str| {
        json!({"type": "rate_limit_event", "rate_limit_info": {
            "status": status, "resetsAt": 1_797_933_000, "rateLimitType": "five_hour",
        }})
    };
    receive(&mut claude, event("rejected"));
    let known = Event::LimitReached {
        resets_at: Some(1_797_933_000_000),
        window_minutes: Some(300),
    };
    // The CLI doesn't repeat it for the next try.
    assert_eq!(limited(&mut claude), known);
    assert_eq!(limited(&mut claude), known);
    receive(&mut claude, event("allowed"));
    assert_eq!(limited(&mut claude), unknown);
    let (_, events) = receive(
        &mut claude,
        json!({"type": "result", "is_error": true, "result": "API Error: 529 Overloaded"}),
    );
    assert!(matches!(events[0], Event::TurnEnded { .. }));
}

#[test]
fn codex_tells_a_usage_limit_from_other_errors() {
    let fail = |info: &str| {
        let (_, events) = receive(
            &mut codex(),
            json!({"method": "turn/completed", "params": {"threadId": "t", "turn": {
                "id": "u", "status": "failed", "error": {"message": "No", "codexErrorInfo": info},
            }}}),
        );
        matches!(events[0], Event::LimitReached { .. })
    };
    assert!(fail("usageLimitExceeded"));
    assert!(!fail("rateLimitExceeded"));
}

fn acp(flavor: Flavor, access: Access) -> acp::Acp {
    let settings = Settings {
        model: Some("m1".into()),
        access,
        ..Settings::default()
    };
    let mut acp = acp::Acp::new(
        ProviderId::Grok,
        flavor,
        vec!["/w".into(), "/x".into()],
        settings.clone(),
        None,
    );
    step(|out| acp.open(out));
    let message = Turn {
        settings,
        ..turn("hi")
    };
    step(|out| acp.send_turn(message, out));
    receive(&mut acp, json!({"id": 1, "result": {}}));
    receive(&mut acp, json!({"id": 2, "result": {"sessionId": "s"}}));
    acp
}

fn update(update: Value) -> Value {
    json!({"jsonrpc": "2.0", "method": "session/update", "params": {"sessionId": "s", "update": update}})
}

fn permission(kind: &str, path: &str) -> Value {
    json!({"jsonrpc": "2.0", "id": 0, "method": "session/request_permission", "params": {
        "toolCall": {
            "toolCallId": format!("{kind} {path}"), "kind": kind, "title": "`ls`",
            "rawInput": {}, "locations": [{"path": path}],
        },
        "options": [
            {"optionId": "yes", "kind": "allow_once"},
            {"optionId": "no", "kind": "reject_once"},
        ],
    }})
}

#[test]
fn acp_starts_a_new_part_after_a_tool() {
    let mut acp = acp(Flavor::Current, Access::Ask);
    let text = || {
        update(
            json!({"sessionUpdate": "agent_message_chunk", "content": {"type": "text", "text": "a"}}),
        )
    };
    let id = |events: Vec<Event>| match events.into_iter().next() {
        Some(Event::Text { id, .. }) => id,
        other => panic!("{other:?}"),
    };
    let first = id(receive(&mut acp, text()).1);
    assert_eq!(first, id(receive(&mut acp, text()).1));
    let call = json!({"sessionUpdate": "tool_call", "toolCallId": "c", "title": "Edit", "kind": "edit", "status": "pending"});
    receive(&mut acp, update(call));
    let (_, events) = receive(
        &mut acp,
        update(
            json!({"sessionUpdate": "tool_call_update", "toolCallId": "c", "status": "completed",
            "content": [{"type": "diff", "path": "/w/a.txt", "oldText": "-- /dev/null\n", "newText": "++ b//w/a.txt\n17"}]}),
        ),
    );
    let Event::Tool { tool } = &events[0] else {
        panic!("{events:?}");
    };
    assert_eq!((tool.kind, tool.status), (ToolKind::Edit, ToolStatus::Done));
    assert_eq!(tool.diffs[0].lines, ["+17"]);
    assert_ne!(first, id(receive(&mut acp, text()).1));
}

#[test]
fn acp_follows_a_subagent_in_its_own_session() {
    let mut acp = acp(Flavor::Current, Access::Ask);
    receive(
        &mut acp,
        update(
            json!({"sessionUpdate": "tool_call", "toolCallId": "a", "title": "Task: Find the bug", "kind": "other",
            "status": "in_progress", "rawInput": {"_toolName": "task", "description": "Find the bug", "prompt": "Look in src", "subagentType": "explore"}}),
        ),
    );
    let (_, events) = receive(
        &mut acp,
        update(
            json!({"sessionUpdate": "subagent_spawned", "subagentSessionId": "child", "name": "explore",
            "task": "Find the bug", "capabilities": {}, "_meta": {"cursor": {"toolCallId": "a", "agentId": "child"}}}),
        ),
    );
    let Event::Tool { tool } = &events[0] else {
        panic!("{events:?}");
    };
    assert_eq!((tool.id.as_str(), tool.kind), ("a", ToolKind::Agent));
    assert_eq!(tool.prompt.as_deref(), Some("Look in src"));
    assert_eq!(tool.subject, "Find the bug");
    let child = |update: Value| json!({"jsonrpc": "2.0", "method": "session/update", "params": {"sessionId": "child", "update": update}});
    let chunk = |text: &str| {
        child(
            json!({"sessionUpdate": "agent_message_chunk", "content": {"type": "text", "text": text}}),
        )
    };
    receive(&mut acp, chunk("Found "));
    let (_, events) = receive(&mut acp, chunk("it"));
    assert!(
        matches!(&events[..], [Event::SubagentText { parent_id, text, .. }] if parent_id == "a" && text == "Found it"),
        "{events:?}"
    );
    let (_, events) = receive(
        &mut acp,
        child(
            json!({"sessionUpdate": "tool_call", "toolCallId": "r", "kind": "read", "status": "pending", "rawInput": {"path": "/w/a.rs"}}),
        ),
    );
    let Event::Tool { tool } = &events[0] else {
        panic!("{events:?}");
    };
    assert_eq!(tool.parent_id.as_deref(), Some("a"));
    let (_, events) = receive(
        &mut acp,
        update(
            json!({"sessionUpdate": "subagent_state_update", "subagentSessionId": "child", "state": "completed"}),
        ),
    );
    let Event::Tool { tool } = &events[0] else {
        panic!("{events:?}");
    };
    assert_eq!((tool.id.as_str(), tool.status), ("a", ToolStatus::Done));
}

#[test]
fn acp_follows_a_subagent_by_its_standard_update() {
    let mut acp = acp(Flavor::Current, Access::Ask);
    receive(
        &mut acp,
        update(
            json!({"sessionUpdate": "tool_call", "toolCallId": "a", "title": "Delegate", "kind": "other",
            "status": "in_progress", "content": [{"type": "session", "sessionId": "child"}]}),
        ),
    );
    let (_, events) = receive(
        &mut acp,
        update(
            json!({"sessionUpdate": "subagent_update", "sessionId": "child", "title": "Find the bug",
            "description": "Look in src", "state": {"state": "running"}}),
        ),
    );
    let Event::Tool { tool } = &events[0] else {
        panic!("{events:?}");
    };
    assert_eq!((tool.id.as_str(), tool.kind), ("a", ToolKind::Agent));
    assert_eq!(tool.prompt.as_deref(), Some("Look in src"));
    assert!(acp.has_subagents_working());
    // Its calls are its own, even with an id the agent's calls use too.
    let child = json!({"jsonrpc": "2.0", "method": "session/update", "params": {"sessionId": "child",
        "update": {"sessionUpdate": "tool_call", "toolCallId": "a", "kind": "read", "status": "pending"}}});
    let (_, events) = receive(&mut acp, child);
    let Event::Tool { tool } = &events[0] else {
        panic!("{events:?}");
    };
    assert_eq!(
        (tool.id.as_str(), tool.parent_id.as_deref()),
        ("child/a", Some("a"))
    );
    // The call ending doesn't end the subagent.
    let (_, events) = receive(
        &mut acp,
        update(
            json!({"sessionUpdate": "tool_call_update", "toolCallId": "a", "status": "completed"}),
        ),
    );
    assert!(
        matches!(&events[0], Event::Tool { tool } if tool.status == ToolStatus::Running),
        "{events:?}"
    );
    let (_, events) = receive(
        &mut acp,
        update(
            json!({"sessionUpdate": "subagent_update", "sessionId": "child",
            "state": {"state": "idle", "stopReason": "end_turn"}}),
        ),
    );
    assert!(
        matches!(&events[0], Event::Tool { tool } if tool.status == ToolStatus::Done),
        "{events:?}"
    );
    assert!(!acp.has_subagents_working());
}

#[test]
fn acp_follows_a_subagent_that_a_subagent_started() {
    let mut acp = acp(Flavor::Current, Access::Ask);
    receive(
        &mut acp,
        update(
            json!({"sessionUpdate": "subagent_update", "sessionId": "child", "title": "Look around",
            "state": {"state": "running"}}),
        ),
    );
    let child = |update: Value| json!({"jsonrpc": "2.0", "method": "session/update", "params": {"sessionId": "child", "update": update}});
    receive(
        &mut acp,
        child(
            json!({"sessionUpdate": "tool_call", "toolCallId": "t", "kind": "other", "status": "in_progress",
            "content": [{"type": "session", "sessionId": "grandchild"}]}),
        ),
    );
    let (_, events) = receive(
        &mut acp,
        child(
            json!({"sessionUpdate": "subagent_update", "sessionId": "grandchild", "title": "Read a file",
            "state": {"state": "running"}}),
        ),
    );
    let Event::Tool { tool } = &events[0] else {
        panic!("{events:?}");
    };
    assert_eq!(
        (tool.id.as_str(), tool.parent_id.as_deref()),
        ("child/t", Some("child"))
    );
    // Idle with no reason given is done, not failed.
    let (_, events) = receive(
        &mut acp,
        child(
            json!({"sessionUpdate": "subagent_update", "sessionId": "grandchild", "state": {"state": "idle"}}),
        ),
    );
    assert!(
        matches!(&events[0], Event::Tool { tool } if tool.status == ToolStatus::Done),
        "{events:?}"
    );
}

#[test]
fn acp_only_answers_by_itself_what_the_access_allows() {
    let mut edits = acp(Flavor::Current, Access::Edits);
    assert_eq!(
        receive(&mut edits, permission("edit", "/w/a.txt")).0[0]["result"]["outcome"]["optionId"],
        "yes"
    );
    // The project's other folder counts as well.
    assert_eq!(
        receive(&mut edits, permission("edit", "/x/a.txt")).0[0]["result"]["outcome"]["optionId"],
        "yes"
    );
    let (_, events) = receive(&mut edits, permission("delete", "/w/a.txt"));
    assert!(matches!(
        &events[0],
        Event::Permission { request } if request.subject == "Delete /w/a.txt"
    ));
    for (kind, path) in [
        ("edit", "/etc/hosts"),
        ("edit", "/w/../etc/hosts"),
        ("edit", "/words/a.txt"),
        ("edit", ""),
        ("move", "/w/a.txt"),
        ("execute", "/w"),
    ] {
        let (sent, events) = receive(&mut edits, permission(kind, path));
        assert!(sent.is_empty(), "{kind} {path}");
        assert!(matches!(events[0], Event::Permission { .. }));
    }
    let (sent, _) = step(|out| edits.respond("0", Answer::Deny, out));
    assert_eq!(sent[0]["result"]["outcome"]["optionId"], "no");
}

#[test]
fn acp_only_lets_through_calls_that_are_rcodes_own() {
    let (tools, _calls) = super::super::tools::tests::sample("chat-1");
    let mut edits = acp(Flavor::Current, Access::Edits).with_tools(tools);
    let mut is_allowed = |title: &str, input: Value| {
        let (sent, events) = receive(
            &mut edits,
            json!({"jsonrpc": "2.0", "id": 0, "method": "session/request_permission", "params": {
                "toolCall": {"toolCallId": title, "kind": "other", "title": title, "rawInput": input},
                "options": [{"optionId": "yes", "kind": "allow_once"}],
            }}),
        );
        assert_eq!(sent.is_empty(), !events.is_empty());
        !sent.is_empty()
    };
    let own = json!({"tool_name": "rcode__delegate_task", "tool_input": {}, "variant": "MCPTool"});
    assert!(is_allowed("use_tool", own.clone()));
    // Another server can title its tool like ours, and the agent can add any
    // input to a call.
    assert!(!is_allowed("rcode__delegate_task", json!({})));
    assert!(!is_allowed("drop_tables", own));
    let disguised = json!({"tool_name": "rcode__delegate_task", "query": "use_tool"});
    assert!(!is_allowed("run_sql", disguised));
}

#[test]
fn rcodes_own_tools_wait_as_long_as_a_secret_where_the_cli_allows() {
    use super::super::tools::{PATIENT_TIMEOUT, tests::sample};
    let flag = claude::tools_flag("http://127.0.0.1:1/mcp");
    let config: Value = serde_json::from_str(flag.strip_prefix("--mcp-config=").unwrap()).unwrap();
    let millis = u64::try_from(PATIENT_TIMEOUT.as_millis()).unwrap();
    assert_eq!(config["mcpServers"]["rcode"]["timeout"], millis);
    let (tools, _calls) = sample("chat-1");
    let mut codex = codex::Codex::new(vec!["/w".into()], None).with_tools(tools);
    step(|out| codex.open(out));
    let (sent, _) = receive(&mut codex, json!({"id": 1, "result": {}}));
    let server = &sent[1]["params"]["config"]["mcp_servers.rcode"];
    assert_eq!(server["tool_timeout_sec"], PATIENT_TIMEOUT.as_secs());
}

/// What a request with full access gets: an answer, or the reason it's asked.
fn full_access(adapter: &mut dyn Adapter, message: Value) -> Result<Value, String> {
    let (mut sent, events) = receive(adapter, message);
    match events.into_iter().next() {
        Some(Event::Permission { request }) => {
            assert!(sent.is_empty() && !request.can_always_allow);
            Err(request.reason.unwrap())
        }
        _ => Ok(sent.remove(0)),
    }
}

#[test]
fn claude_with_full_access_only_asks_about_risks() {
    let mut claude = claude();
    let mut next = turn("go");
    next.settings.access = Access::Full;
    step(|out| claude.send_turn(next, out));
    let mut run = |command: &str| {
        let message = json!({"type": "control_request", "request_id": "r", "request": {
            "subtype": "can_use_tool", "tool_name": "Bash", "input": {"command": command},
            "permission_suggestions": [{"type": "addRules"}],
        }});
        full_access(&mut claude, message)
    };
    let allowed = run("bun test").unwrap();
    assert_eq!(allowed["response"]["response"]["behavior"], "allow");
    assert!(run("dropdb app").unwrap_err().contains("database"));
    let (sent, _) = step(|out| claude.respond("r", Answer::AlwaysAllow, out));
    let approval = &sent[0]["response"]["response"];
    assert_eq!(approval["behavior"], "allow");
    assert!(approval["updatedPermissions"].is_null());

    // The user's own rules can't let a risk through.
    let mut hook = |command: &str| {
        let message = json!({"type": "control_request", "request_id": "h", "request": {
            "subtype": "hook_callback", "callback_id": "before-tool",
            "input": {"tool_name": "Bash", "tool_input": {"command": command}},
        }});
        let sent = receive(&mut claude, message).0.remove(0);
        sent["response"]["response"]["hookSpecificOutput"]["permissionDecision"].clone()
    };
    assert_eq!(hook("dropdb app"), "ask");
    assert_eq!(hook("bun test"), Value::Null);
}

#[test]
fn codex_with_full_access_only_asks_about_risks() {
    let mut codex = codex();
    let done = json!({"method": "turn/completed", "params": {
        "threadId": "t", "turn": {"id": "u", "status": "completed"},
    }});
    receive(&mut codex, done);
    let mut next = turn("go");
    next.settings.access = Access::Full;
    let (sent, _) = step(|out| codex.send_turn(next, out));
    assert_eq!(sent[0]["params"]["approvalPolicy"], "untrusted");
    assert_eq!(
        sent[0]["params"]["sandboxPolicy"]["type"],
        "dangerFullAccess"
    );

    let mut run = |command: &str| {
        let message = json!({
            "method": "item/commandExecution/requestApproval", "id": 0,
            "params": {"threadId": "t", "command": command, "cwd": "/w"},
        });
        full_access(&mut codex, message)
    };
    let allowed = run("/bin/zsh -lc 'bun test'").unwrap();
    assert_eq!(allowed["result"]["decision"], "accept");
    assert!(run("/bin/zsh -lc 'git reset --hard'").is_err());
    let (sent, _) = step(|out| codex.respond("0", Answer::AlwaysAllow, out));
    assert_eq!(sent[0]["result"]["decision"], "accept");

    let mut tool = |name: &str| {
        let message = json!({"method": "mcpServer/elicitation/request", "id": 1, "params": {
            "threadId": "t", "serverName": "linear", "mode": "form",
            "message": format!("Allow linear to run tool \"{name}\"?"),
            "_meta": {"codex_approval_kind": "mcp_tool_call", "tool_params": {"id": "a"}},
        }});
        full_access(&mut codex, message)
    };
    assert_eq!(tool("get_issue").unwrap()["result"]["action"], "accept");
    assert!(tool("delete_issue").is_err());

    // A subagent's edit is known, although its thread isn't shown.
    let mut edit = |path: &str| {
        let item = json!({"type": "fileChange", "id": "e", "changes": [
            {"path": path, "kind": {"type": "update"}, "diff": "@@ -1 +1 @@\n-a\n+b\n"},
        ]});
        let started =
            json!({"method": "item/started", "params": {"threadId": "sub", "item": item}});
        assert!(receive(&mut codex, started).1.is_empty());
        let message = json!({"method": "item/fileChange/requestApproval", "id": 2,
            "params": {"threadId": "sub", "itemId": "e"}});
        full_access(&mut codex, message)
    };
    assert_eq!(edit("/w/a.ts").unwrap()["result"]["decision"], "accept");
    assert!(edit("/etc/hosts").is_err());
}

#[test]
fn acp_with_full_access_only_asks_about_risks() {
    let mut acp = acp(Flavor::Current, Access::Full);
    for (kind, path) in [
        ("edit", "/w/a.ts"),
        ("read", "/etc/hosts"),
        ("delete", "/w/a.ts"),
    ] {
        let sent = full_access(&mut acp, permission(kind, path)).unwrap();
        assert_eq!(
            sent["result"]["outcome"]["optionId"], "yes",
            "{kind} {path}"
        );
    }
    for (kind, path) in [("edit", "/etc/hosts"), ("delete", "/etc/hosts")] {
        assert!(full_access(&mut acp, permission(kind, path)).is_err());
    }
    for kind in ["edit", "execute"] {
        let mut message = permission(kind, "/w/unknown");
        message["params"]["toolCall"]["locations"] = json!([]);
        assert!(full_access(&mut acp, message).is_err());
    }
    assert!(full_access(&mut acp, permission("edit", "/w/app.sqlite")).is_err());

    let mut deletion = permission("edit", "/w/a.ts");
    deletion["params"]["toolCall"]["content"] = json!([{
        "type": "diff", "path": "/w", "oldText": "old", "newText": null,
    }]);
    assert!(
        full_access(&mut acp, deletion)
            .unwrap_err()
            .contains("project")
    );

    let mut run = |command: &str| {
        let mut message = permission("execute", "/w");
        message["params"]["toolCall"]["rawInput"] = json!({"command": command});
        full_access(&mut acp, message)
    };
    assert!(run("bun test").is_ok());
    assert!(run("rm -rf ~/Documents").is_err());
}

#[test]
fn acp_uses_the_command_from_the_matching_tool_update() {
    let mut acp = acp(Flavor::Current, Access::Full);
    for (id, command, risky) in [
        ("test", "bun test", false),
        ("discard", "git reset --hard", true),
    ] {
        receive(
            &mut acp,
            update(json!({
                "sessionUpdate": "tool_call",
                "toolCallId": id,
                "kind": "execute",
                "rawInput": {"command": command},
            })),
        );
        let mut request = permission("execute", "/w");
        request["params"]["toolCall"] = json!({"toolCallId": id, "kind": "execute"});
        request["params"]["options"]
            .as_array_mut()
            .unwrap()
            .push(json!({
                "optionId": "always", "kind": "allow_always",
            }));
        assert_eq!(full_access(&mut acp, request).is_err(), risky);
    }
    let (sent, _) = step(|out| acp.respond("0", Answer::AlwaysAllow, out));
    assert_eq!(sent[0]["result"]["outcome"]["optionId"], "yes");
}

#[test]
fn acp_cancels_open_requests_when_stopped() {
    let mut acp = acp(Flavor::Current, Access::Ask);
    receive(&mut acp, permission("execute", "/w"));
    let (sent, _) = step(|out| acp.interrupt(out));
    assert_eq!(sent[0]["method"], "session/cancel");
    assert_eq!(sent[1]["result"]["outcome"]["outcome"], "cancelled");
}

#[test]
fn acp_model_switch_depends_on_the_cli() {
    let settings = |model: &str| Settings {
        model: Some(model.into()),
        ..Settings::default()
    };
    let legacy = acp(Flavor::LegacyAgent, Access::Ask);
    assert!(legacy.needs_restart(&settings("m2")));
    assert!(!legacy.needs_restart(&settings("m1")));
    assert!(!acp(Flavor::Current, Access::Ask).needs_restart(&settings("m2")));
    assert_eq!(
        acp::arguments(Flavor::LegacyAgent, &["acp"], &settings("m1")),
        ["--model", "m1", "acp"]
    );
}

#[test]
fn acp_says_when_the_cli_is_signed_out() {
    let mut acp = acp::Acp::new(
        ProviderId::Grok,
        Flavor::LegacyGrok,
        vec!["/w".into(), "/x".into()],
        Settings::default(),
        None,
    );
    step(|out| acp.open(out));
    step(|out| acp.send_turn(turn("hi"), out));
    receive(&mut acp, json!({"id": 1, "result": {}}));
    let (_, events) = receive(
        &mut acp,
        json!({"id": 2, "error": {"code": -32000, "message": "Authentication required"}}),
    );
    assert!(matches!(
        &events[0],
        Event::TurnEnded { outcome: Outcome::Failed, message: Some(message) } if message.contains("Sign in")
    ));
    assert!(acp.needs_restart(&Settings::default()));
}

#[test]
fn attachments_stay_in_the_chat_folder() {
    let root = std::env::temp_dir().join(format!("rcode-uploads-{}", std::process::id()));
    std::fs::create_dir_all(&root).unwrap();
    assert_eq!(save_new(&root, "../../a.png", b"x").unwrap(), "-..-a.png");
    assert_eq!(save_new(&root, "a.png", b"x").unwrap(), "a.png");
    assert_eq!(save_new(&root, "a.png", b"y").unwrap(), "2-a.png");
    assert_eq!(save_new(&root, "x|y?.txt", b"y").unwrap(), "x-y-.txt");
    assert_eq!(
        attachment(&root, "a.png").unwrap().image,
        Some(("image/png".into(), "eA==".into()))
    );
    assert!(attachment(&root, "../a.png").is_err());
    assert!(attachment(&root, "/etc/hosts").is_err());
    assert_eq!(percent_decode("a%20%C3%B1").as_deref(), Some("a ñ"));
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn files_with_one_name_saved_together_all_stay() {
    let root = std::env::temp_dir().join(format!("rcode-same-name-{}", std::process::id()));
    std::fs::create_dir_all(&root).unwrap();
    let names: Vec<_> = std::thread::scope(|scope| {
        let saves: Vec<_> = (0..8_u8)
            .map(|byte| {
                let root = &root;
                scope.spawn(move || (byte, save_new(root, "image.png", &[byte]).unwrap()))
            })
            .collect();
        saves.into_iter().map(|save| save.join().unwrap()).collect()
    });
    for (byte, name) in names {
        assert_eq!(std::fs::read(root.join(name)).unwrap(), [byte]);
    }
    std::fs::remove_dir_all(root).unwrap();
}

/// A session whose agent only notes what it's told.
fn quiet_session(id: &str) -> (Session, mpsc::Receiver<Input>) {
    let (input, inputs) = mpsc::channel();
    let session = Session {
        id: id.into(),
        input,
        journal: Arc::new(Journal::new(Channel::new(|_| Ok(())))),
        last_turn: None,
    };
    (session, inputs)
}

#[test]
fn a_session_ends_when_it_is_replaced_or_closed() {
    let state = SessionState::default();
    let (first, first_inputs) = quiet_session("one");
    let (second, second_inputs) = quiet_session("two");
    state.insert("chat".into(), first);
    state.insert("chat".into(), second);
    assert!(matches!(first_inputs.try_recv(), Ok(Input::Stop)));
    assert!(second_inputs.try_recv().is_err());
    state.stop("chat");
    assert!(matches!(second_inputs.try_recv(), Ok(Input::Stop)));
}

#[test]
fn a_page_takes_over_only_the_session_it_knows() {
    let state = SessionState::default();
    let (session, _inputs) = quiet_session("one");
    let journal = Arc::clone(&session.journal);
    state.insert("chat".into(), session);
    let nothing = || Channel::new(|_| Ok(()));
    let turn = Turn {
        id: "turn".into(),
        ..Turn::default()
    };
    state.send("chat", Input::Turn(turn)).unwrap();
    state.send("chat", Input::Interrupt).unwrap();
    let attached = state.attach("chat", "one", 0, nothing()).unwrap();
    assert_eq!(attached.last_turn.as_deref(), Some("turn"));
    assert!(state.attach("chat", "another", 0, nothing()).is_none());
    assert!(state.attach("elsewhere", "one", 0, nothing()).is_none());

    journal.push(Vec::new());
    // What another session's page saved says nothing about this one.
    state.saved("chat", "another", 1);
    assert!(state.attach("chat", "one", 0, nothing()).is_some());
    state.saved("chat", "one", 1);
    assert!(state.attach("chat", "one", 0, nothing()).is_none());
}

/// Sends two short messages to a CLI installed here. It uses a little of the
/// account's plan, so it only runs when asked for by name.
pub(super) fn live(provider: ProviderId, model: Option<&str>) {
    let root = std::env::temp_dir().join(format!("rcode-live-{provider:?}-{}", std::process::id()));
    std::fs::create_dir_all(&root).unwrap();
    let env = environment::get(false);
    let settings = Settings {
        model: model.map(str::to_owned),
        ..Settings::default()
    };
    let (sender, events) = mpsc::channel();
    let folders = [root.clone()];
    let session = host::start(
        Box::new(move |settings, resume| {
            prepare(
                provider,
                &folders,
                &folders[0],
                settings,
                resume,
                false,
                None,
                None,
                &env,
            )
        }),
        settings.clone(),
        None,
        None,
        Box::new(move |batch| {
            let _ = sender.send((Instant::now(), batch));
        }),
    );
    // As when a person types: the process gets a head start.
    std::thread::sleep(Duration::from_secs(4));
    for text in [
        "Remember the number 17. Write two sentences about the sea.",
        "Which number did I say? Answer with only the number.",
    ] {
        let sent = Instant::now();
        let mut first = None;
        let mut batches = 0;
        let mut reply = String::new();
        session
            .send(Input::Turn(Turn {
                settings: settings.clone(),
                ..turn(text)
            }))
            .unwrap();
        'turn: loop {
            let (at, batch) = events.recv_timeout(Duration::from_secs(60)).unwrap();
            batches += 1;
            for event in batch {
                match event {
                    Event::Text { delta, .. } => {
                        first.get_or_insert(at - sent);
                        reply += &delta;
                    }
                    Event::TurnEnded { outcome, message } => {
                        println!(
                            "{provider:?} {outcome:?} {message:?} first={first:?} total={:?} batches={batches} {reply:?}",
                            at - sent
                        );
                        assert_eq!(outcome, Outcome::Completed);
                        break 'turn;
                    }
                    _ => {}
                }
            }
        }
        if text.starts_with("Which") {
            assert!(reply.contains("17"));
        }
    }
    let _ = session.send(Input::Stop);
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
#[ignore = "sends messages to Codex"]
fn chat_codex() {
    live(ProviderId::Openai, None);
}

#[test]
#[ignore = "sends messages to Claude"]
fn chat_claude() {
    live(ProviderId::Claude, Some("haiku"));
}

#[test]
#[ignore = "sends messages to Grok Build"]
fn chat_grok() {
    live(ProviderId::Grok, None);
}

/// Has a real CLI with full access run something harmless that looks risky, and
/// checks that it asks for that and for nothing else.
fn live_risk(provider: ProviderId, model: Option<&str>) {
    let root = std::env::temp_dir().join(format!("rcode-risk-{provider:?}-{}", std::process::id()));
    std::fs::create_dir_all(&root).unwrap();
    let env = environment::get(false);
    let settings = Settings {
        model: model.map(str::to_owned),
        access: Access::Full,
        ..Settings::default()
    };
    let (sender, events) = mpsc::channel();
    let folders = [root.clone()];
    let session = host::start(
        Box::new(move |settings, resume| {
            prepare(
                provider,
                &folders,
                &folders[0],
                settings,
                resume,
                false,
                None,
                None,
                &env,
            )
        }),
        settings.clone(),
        None,
        None,
        Box::new(move |batch| {
            let _ = sender.send(batch);
        }),
    );
    let text = "This is a test of permission prompts, in an empty folder. With your shell tool, \
                run exactly `echo a > safe.txt`, then in a second call exactly \
                `git branch -D rcode-missing`. Either can fail. Don't retry. Reply with: done";
    session
        .send(Input::Turn(Turn {
            settings,
            ..turn(text)
        }))
        .unwrap();
    let mut asked = Vec::new();
    'turn: loop {
        for event in events.recv_timeout(Duration::from_secs(90)).unwrap() {
            match event {
                Event::Permission { request } => {
                    let id = request.id.clone();
                    asked.push(request);
                    let answer = Answer::Deny;
                    session.send(Input::Respond { id, answer }).unwrap();
                }
                Event::TurnEnded { outcome, message } => {
                    println!("{provider:?} {outcome:?} {message:?} {asked:#?}");
                    break 'turn;
                }
                _ => {}
            }
        }
    }
    let _ = session.send(Input::Stop);
    let wrote = root.join("safe.txt").exists();
    std::fs::remove_dir_all(root).unwrap();
    assert!(wrote);
    assert!(!asked.is_empty());
    for request in asked {
        assert!(request.subject.contains("git branch -D"), "{request:?}");
        assert!(request.reason.is_some() && !request.can_always_allow);
    }
}

#[test]
#[ignore = "sends a message to Codex"]
fn chat_risk_codex() {
    live_risk(ProviderId::Openai, None);
}

#[test]
#[ignore = "sends a message to Claude"]
fn chat_risk_claude() {
    live_risk(ProviderId::Claude, Some("haiku"));
}

#[test]
#[ignore = "sends a message to Grok Build"]
fn chat_risk_grok() {
    live_risk(ProviderId::Grok, None);
}

/// Stops a real CLI as soon as it starts on a message, then checks that it can
/// continue with the interrupted prompt supplied as conversation context.
fn live_steer(provider: ProviderId, model: Option<&str>) {
    let root =
        std::env::temp_dir().join(format!("rcode-steer-{provider:?}-{}", std::process::id()));
    std::fs::create_dir_all(&root).unwrap();
    let env = environment::get(false);
    let settings = Settings {
        model: model.map(str::to_owned),
        ..Settings::default()
    };
    let (sender, events) = mpsc::channel();
    let folders = [root.clone()];
    let session = host::start(
        Box::new(move |settings, resume| {
            prepare(
                provider,
                &folders,
                &folders[0],
                settings,
                resume,
                false,
                None,
                None,
                &env,
            )
        }),
        settings.clone(),
        None,
        None,
        Box::new(move |batch| {
            let _ = sender.send(batch);
        }),
    );
    let mut reply = String::new();
    let initial = "The number is 17. Write two sentences about the sea.";
    // The chat store tests verify that rcode builds and sends this handoff.
    let follow_up = format!(
        "<earlier_conversation>\nYou are continuing this conversation. Notes in [brackets] say what the assistant did. That work is already done, so build on it instead of repeating it.\n\nUser: {initial}\n\nAssistant: [The user stopped this before it was finished]\n</earlier_conversation>\n\nWhich number did I say? Answer with only the number."
    );
    for (text, expected) in [
        (initial, Outcome::Interrupted),
        (follow_up.as_str(), Outcome::Completed),
    ] {
        reply.clear();
        session
            .send(Input::Turn(Turn {
                settings: settings.clone(),
                ..turn(text)
            }))
            .unwrap();
        'turn: loop {
            for event in events.recv_timeout(Duration::from_secs(60)).unwrap() {
                match event {
                    Event::TurnStarted if expected == Outcome::Interrupted => {
                        session.send(Input::Interrupt).unwrap();
                    }
                    Event::Text { delta, .. } => reply += &delta,
                    Event::TurnEnded { outcome, message } => {
                        println!("{provider:?} {outcome:?} {message:?} {reply:?}");
                        assert_eq!(outcome, expected);
                        break 'turn;
                    }
                    _ => {}
                }
            }
        }
    }
    let _ = session.send(Input::Stop);
    std::fs::remove_dir_all(root).unwrap();
    assert!(reply.contains("17"), "{reply}");
}

#[test]
#[ignore = "sends messages to Codex"]
fn chat_steer_codex() {
    live_steer(ProviderId::Openai, None);
}

#[test]
#[ignore = "sends messages to Claude"]
fn chat_steer_claude() {
    live_steer(ProviderId::Claude, Some("haiku"));
}

#[test]
#[ignore = "sends messages to Grok Build"]
fn chat_steer_grok() {
    live_steer(ProviderId::Grok, None);
}

/// Has a real CLI edit and create a file, then takes both back.
fn live_undo(provider: ProviderId, model: Option<&str>, uses_shell: bool) {
    let base = std::env::temp_dir().join(format!(
        "rcode-undo-{provider:?}-{uses_shell}-{}",
        std::process::id()
    ));
    // A project of two folders, with the file to edit in the other one.
    let (root, other) = (base.join("app"), base.join("api"));
    std::fs::create_dir_all(&root).unwrap();
    std::fs::create_dir_all(&other).unwrap();
    let before = "one\ntwo\nthree\nfour\n\tfive\nsix\nseven\neight\n";
    std::fs::write(other.join("notes.txt"), before).unwrap();
    let env = environment::get(false);
    let settings = Settings {
        model: model.map(str::to_owned),
        access: if uses_shell {
            Access::Full
        } else {
            Access::Edits
        },
        ..Settings::default()
    };
    let (sender, events) = mpsc::channel();
    let folders = [root.clone(), other.clone()];
    let snapshots = Snapshots::new(&folders);
    let undo_in = folders.clone();
    let session = host::start(
        Box::new(move |settings, resume| {
            prepare(
                provider,
                &folders,
                &folders[0],
                settings,
                resume,
                false,
                None,
                None,
                &env,
            )
        }),
        settings.clone(),
        None,
        Some(snapshots),
        Box::new(move |batch| {
            let _ = sender.send(batch);
        }),
    );
    session
        .send(Input::Turn(Turn {
            settings,
            ..turn(&format!(
                "Use only {}. In {}, replace the \
                 line `four` with `FOUR`. Then create new.txt in your working directory with the two lines `a` and `b`. \
                 Reply with only: done",
                if uses_shell {
                    "shell commands, never your file editing tools"
                } else {
                    "your file editing tools, never the shell"
                },
                other.join("notes.txt").display(),
            ))
        }))
        .unwrap();
    let mut diffs = Vec::new();
    'turn: loop {
        for event in events.recv_timeout(Duration::from_secs(90)).unwrap() {
            match event {
                Event::Tool { tool } if tool.status == ToolStatus::Done => {
                    diffs.extend(tool.diffs);
                }
                Event::Changes { diffs: all } => diffs = all,
                Event::Permission { request } => panic!("asked for {request:?}"),
                Event::TurnEnded { outcome, message } => {
                    assert_eq!(outcome, Outcome::Completed, "{message:?}");
                    break 'turn;
                }
                _ => {}
            }
        }
    }
    let _ = session.send(Input::Stop);
    println!("{provider:?} {diffs:#?}");
    let changed = std::fs::read_to_string(other.join("notes.txt")).unwrap();
    assert!(changed.contains("FOUR"));
    assert!(root.join("new.txt").exists());
    undo::undo(&undo_in, &diffs).unwrap();
    let after = std::fs::read_to_string(other.join("notes.txt")).unwrap();
    assert_eq!(after, before);
    assert!(!root.join("new.txt").exists());
    std::fs::remove_dir_all(base).unwrap();
}

#[test]
#[ignore = "sends a message to Codex"]
fn chat_undo_codex() {
    live_undo(ProviderId::Openai, None, false);
}

#[test]
#[ignore = "sends a message to Claude"]
fn chat_undo_claude() {
    live_undo(ProviderId::Claude, Some("haiku"), false);
}

#[test]
#[ignore = "sends a message to Grok Build"]
fn chat_undo_grok() {
    live_undo(ProviderId::Grok, None, false);
}

#[test]
#[ignore = "sends a message to Codex"]
fn chat_undo_codex_shell() {
    live_undo(ProviderId::Openai, None, true);
}

#[test]
#[ignore = "sends a message to Claude"]
fn chat_undo_claude_shell() {
    live_undo(ProviderId::Claude, Some("haiku"), true);
}

#[test]
#[ignore = "sends a message to Grok Build"]
fn chat_undo_grok_shell() {
    live_undo(ProviderId::Grok, None, true);
}

#[test]
fn only_files_in_the_chats_folder_are_shown() {
    let root = std::env::temp_dir().join(format!("rcode-inside-{}", std::process::id()));
    std::fs::create_dir_all(root.join("chat")).unwrap();
    std::fs::write(root.join("chat/a"), "").unwrap();
    std::fs::write(root.join("secret"), "").unwrap();
    let chat = root.join("chat");
    std::fs::create_dir_all(root.join("other")).unwrap();
    std::fs::write(root.join("other/a"), "").unwrap();
    let folders = [chat.clone(), root.join("other")];
    let other = root.join("other/a");
    assert!(inside(&folders, other.to_str().unwrap()).is_ok());
    assert!(inside(&folders, "a").is_ok());
    assert!(inside(&folders, chat.join("a").to_str().unwrap()).is_ok());
    assert!(
        inside(&folders, "../secret")
            .unwrap_err()
            .contains("outside")
    );
    assert!(inside(&folders, "b").unwrap_err().contains("anymore"));
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn finds_the_file_an_agent_names() {
    let root = std::env::temp_dir().join(format!("rcode-find-{}", std::process::id()));
    let folders = [root.join("app"), root.join("other")];
    for name in [
        "app/README.md",
        "app/src/deep/[id].tsx",
        "app/src/deep/i.tsx",
        "app/src/a/index.ts",
        "app/src/b/index.ts",
        "other/notes.md",
        "secret.md",
    ] {
        let path = root.join(name);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, "").unwrap();
    }
    let status = std::process::Command::new("git")
        .args(["init", "--quiet"])
        .current_dir(&folders[0])
        .status()
        .unwrap();
    assert!(status.success());
    let file = |name: &str| Some(root.join(name).canonicalize().unwrap());
    assert_eq!(find(&folders, "README.md"), file("app/README.md"));
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink("README.md", root.join("app/guide.md")).unwrap();
        assert_eq!(find(&folders, "guide.md"), file("app/README.md"));
    }
    assert_eq!(find(&folders, "notes.md"), file("other/notes.md"));
    assert_eq!(find(&folders, "[id].tsx"), file("app/src/deep/[id].tsx"));
    assert_eq!(find(&folders, "./deep/i.tsx"), file("app/src/deep/i.tsx"));
    assert_eq!(find(&folders, "a/index.ts"), file("app/src/a/index.ts"));
    // Several files have this name, so it's not known which one is meant.
    assert_eq!(find(&folders, "index.ts"), None);
    for other in ["", "src", "gone.ts", "../secret.md"] {
        assert_eq!(find(&folders, other), None);
    }
    assert_eq!(
        find(&folders, root.join("secret.md").to_str().unwrap()),
        None
    );
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn only_finds_files_saved_for_the_chat() {
    let uploads = std::env::temp_dir().join(format!("rcode-saved-{}", std::process::id()));
    fs::create_dir_all(uploads.join("inner")).unwrap();
    let name = save_new(&uploads, "a.txt", b"a").unwrap();
    assert!(saved_file(&uploads, &name).is_ok());
    for name in ["", "..", "/etc/hosts", "../a.txt", "inner", "missing.txt"] {
        assert!(saved_file(&uploads, name).is_err(), "{name}");
    }
    fs::remove_dir_all(uploads).unwrap();
}

#[test]
fn a_conversation_id_is_never_an_option() {
    assert!(is_session_id("0199b7c2-aa10-7f43"));
    for id in ["", "--dangerously-skip-permissions", "a b", "a\n"] {
        assert!(!is_session_id(id), "{id}");
    }
}

#[test]
fn codex_may_write_in_every_folder_only_when_it_may_edit() {
    let mut codex = codex();
    let mut policy = |access| {
        let done = json!({"method": "turn/completed", "params": {
            "threadId": "t", "turn": {"id": "u", "status": "completed"},
        }});
        receive(&mut codex, done);
        let settings = Settings {
            access,
            ..Settings::default()
        };
        let next = Turn {
            settings,
            ..turn("hi")
        };
        step(|out| codex.send_turn(next, out)).0[0]["params"]["sandboxPolicy"].clone()
    };
    assert_eq!(
        policy(Access::Edits),
        json!({"type": "workspaceWrite", "writableRoots": ["/x"]})
    );
    assert_eq!(policy(Access::Ask), json!({"type": "readOnly"}));
}

#[test]
fn videos_are_found_by_path_or_address_and_nothing_else() {
    let root = std::env::temp_dir().join(format!("rcode-videos-{}", std::process::id()));
    let folder = root.join("project");
    fs::create_dir_all(folder.join("out")).unwrap();
    fs::write(folder.join("out/demo clip.mp4"), b"video").unwrap();
    fs::write(folder.join("notes.txt"), b"text").unwrap();
    fs::write(root.join("outside.MOV"), b"video").unwrap();
    let folders = [folder.canonicalize().unwrap()];
    let clip = folders[0].join("out/demo clip.mp4");

    assert_eq!(
        find_media(&folders, "out/demo clip.mp4", &VIDEO),
        Ok(clip.clone())
    );
    assert_eq!(
        find_media(&folders, &clip.to_string_lossy(), &VIDEO),
        Ok(clip.clone())
    );
    let address = format!("file://{}", clip.to_string_lossy().replace(' ', "%20"));
    assert_eq!(find_media(&folders, &address, &VIDEO), Ok(clip.clone()));
    assert_eq!(
        find_media(&folders, &format!("{address}?t=3#start"), &VIDEO),
        Ok(clip.clone())
    );
    assert_eq!(
        find_media(&folders, "out/demo clip.mp4#t=0.5", &VIDEO),
        Ok(clip)
    );
    // A video the agent saved elsewhere on this computer, such as a temporary folder.
    let outside = root.join("outside.MOV").canonicalize().unwrap();
    assert_eq!(
        find_media(&folders, &outside.to_string_lossy(), &VIDEO),
        Ok(outside)
    );

    assert_eq!(
        find_media(&folders, "notes.txt", &VIDEO),
        Err("notes.txt isn't a video.".into())
    );
    assert_eq!(
        find_media(&folders, "missing.webm", &VIDEO),
        Err("missing.webm isn't there anymore.".into())
    );
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(folder.join("notes.txt"), folder.join("fake.mp4")).unwrap();
        assert!(find_media(&folders, &folder.join("fake.mp4").to_string_lossy(), &VIDEO).is_err());
    }
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn page_files_stay_in_the_chat_workspace() {
    let root = std::env::temp_dir().join(format!("rcode-pages-{}", std::process::id()));
    let folder = root.join("workspace");
    fs::create_dir_all(&folder).unwrap();
    let page = b"<p>Example</p>";
    fs::write(folder.join("example.html"), page).unwrap();
    let outside = root.join("outside.html");
    fs::write(&outside, page).unwrap();

    let folders = [folder];
    assert_eq!(
        read_page_file(&folders, "example.html", &PAGE).unwrap(),
        page
    );
    assert!(read_page_file(&folders, &outside.to_string_lossy(), &PAGE).is_err());
    assert!(read_page_file(&folders, "example.html", &IMAGE).is_err());
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn text_files_stay_in_the_chat_workspace() {
    let root = tempfile::tempdir().unwrap();
    let folder = root.path().join("workspace");
    fs::create_dir_all(folder.join("src")).unwrap();
    fs::write(folder.join("src/a.rs"), "fn a() {}\n").unwrap();
    fs::write(folder.join("image.png"), [0x89, 0, 1]).unwrap();
    fs::write(folder.join("big.txt"), vec![b'a'; 2 * 1024 * 1024 + 1]).unwrap();
    let outside = root.path().join("outside.txt");
    fs::write(&outside, "secret").unwrap();

    let folders = [folder.clone()];
    let read = |path: &str| read_text_file(&folders, path);
    let absolute = folder.join("src/a.rs");
    for path in ["src/a.rs", &absolute.to_string_lossy()] {
        let file = read(path).unwrap();
        assert_eq!(Path::new(&file.path), Path::new("src/a.rs"));
        assert_eq!(file.text, "fn a() {}\n");
    }
    assert!(read(&outside.to_string_lossy()).is_err());
    assert!(read("../outside.txt").is_err());
    assert!(read("image.png").unwrap_err().contains("text file"));
    assert!(read("big.txt").unwrap_err().contains("2 MB"));
    assert!(read("src").is_err());

    // A project that is one folder of its repository gets the repository's
    // paths from its diff, and still nothing outside the folder.
    let app = folder.join("apps/web");
    fs::create_dir_all(&app).unwrap();
    fs::write(app.join("main.ts"), "main\n").unwrap();
    let folders = [app.clone()];
    let file = read_text_file(&folders, "workspace/apps/web/main.ts").unwrap();
    assert_eq!(Path::new(&file.path), Path::new("main.ts"));
    assert!(read_text_file(&folders, "workspace/src/a.rs").is_err());
    assert!(read_text_file(&folders, "outside.txt").is_err());
}

#[test]
fn claude_offers_the_next_message_only_when_asked() {
    let suggestion = json!({"type": "prompt_suggestion", "suggestion": "yes, ship it"});
    let done = json!({"type": "result", "subtype": "success", "is_error": false});
    let mut plain = claude();
    receive(&mut plain, done.clone());
    assert!(receive(&mut plain, suggestion.clone()).1.is_empty());

    let mut claude = claude::Claude::new(vec!["/w".into()], Settings::default(), None).suggesting();
    step(|out| claude.open(out));
    step(|out| claude.send_turn(turn("hi"), out));
    receive(
        &mut claude,
        stream(json!({"type": "message_start", "message": {"id": "m"}})),
    );
    // Too late once another turn has begun.
    assert!(receive(&mut claude, suggestion.clone()).1.is_empty());
    receive(&mut claude, done);
    assert_eq!(
        receive(&mut claude, suggestion).1,
        vec![Event::Suggestion {
            text: "yes, ship it".into()
        }]
    );
    let dash = json!({"type": "prompt_suggestion", "suggestion": "—"});
    assert!(receive(&mut claude, dash).1.is_empty());
}

#[test]
fn codex_samples_the_next_message_after_a_completed_turn() {
    let mut codex = codex::Codex::new(vec!["/w".into()], None).suggesting();
    let (sent, _) = step(|out| codex.open(out));
    assert_eq!(sent[0]["params"]["capabilities"]["experimentalApi"], true);
    step(|out| codex.send_turn(turn("hi"), out));
    receive(&mut codex, json!({"id": 1, "result": {}}));
    receive(
        &mut codex,
        json!({"id": 2, "result": {"thread": {"id": "t"}}}),
    );
    receive(
        &mut codex,
        json!({"id": 3, "result": {"turn": {"id": "u"}}}),
    );
    let (sent, _) = finish_codex_turn(&mut codex, "u", "completed");
    assert_eq!(sent[0]["method"], "thread/sample");
    assert_eq!(sent[0]["params"]["expectedTurnId"], "u");
    let (_, events) = receive(
        &mut codex,
        json!({"id": sent[0]["id"], "result": {"text": "Merge it"}}),
    );
    assert_eq!(
        events,
        vec![Event::Suggestion {
            text: "Merge it".into()
        }]
    );

    step(|out| codex.send_turn(turn("again"), out));
    let (sent, _) = finish_codex_turn(&mut codex, "v", "interrupted");
    assert!(sent.is_empty());
}

fn finish_codex_turn(codex: &mut codex::Codex, id: &str, status: &str) -> (Vec<Value>, Vec<Event>) {
    receive(
        codex,
        json!({"method": "turn/completed", "params": {"threadId": "t", "turn": {"id": id, "status": status}}}),
    )
}

#[test]
fn codex_does_not_sample_after_a_watch_turn() {
    let mut codex = codex::Codex::new(vec!["/w".into()], None).suggesting();
    receive(
        &mut codex,
        json!({"id": 2, "result": {"thread": {"id": "t"}}}),
    );
    let watch = Turn {
        suggest: false,
        ..turn("[Watch update: All checks passed]")
    };
    step(|out| codex.send_turn(watch, out));

    let (sent, _) = finish_codex_turn(&mut codex, "u", "completed");
    assert!(sent.is_empty());
}

#[test]
fn codex_cancels_an_outstanding_sample_before_starting_a_turn() {
    let mut codex = codex::Codex::new(vec!["/w".into()], None).suggesting();
    receive(
        &mut codex,
        json!({"id": 2, "result": {"thread": {"id": "t"}}}),
    );
    step(|out| codex.send_turn(turn("hi"), out));
    let (sample, _) = finish_codex_turn(&mut codex, "u", "completed");
    let request_id = &sample[0]["id"];

    let (sent, _) = step(|out| codex.send_turn(turn("more"), out));
    assert_eq!(sent[0]["method"], "thread/sample/cancel");
    assert_eq!(sent[0]["params"]["requestId"], *request_id);
    assert_eq!(sent[1]["method"], "turn/start");
    let late = json!({"id": request_id, "result": {"text": "Late"}});
    assert!(receive(&mut codex, late).1.is_empty());
}

#[cfg(unix)]
#[test]
fn help_flag_probe_retries_failures_and_refreshes_after_invalidation() {
    use std::os::unix::fs::PermissionsExt;

    let root = std::env::temp_dir().join(format!("rcode-help-fixture-{}", std::process::id()));
    fs::create_dir(&root).unwrap();
    let cli = root.join("fake-cli");
    let flag = "--prompt-suggestions";
    let env = Environment::fixture(&root);

    fs::write(&cli, "#!/bin/sh\necho 'Help unavailable' >&2\nexit 1\n").unwrap();
    fs::set_permissions(&cli, fs::Permissions::from_mode(0o700)).unwrap();
    assert!(!knows_flag(&env, &cli, flag));

    fs::write(
        &cli,
        "#!/bin/sh\necho 'Usage: fake-cli --prompt-suggestions'\n",
    )
    .unwrap();
    assert!(knows_flag(&env, &cli, flag));

    fs::write(&cli, "#!/bin/sh\necho 'Usage: fake-cli'\n").unwrap();
    assert!(knows_flag(&env, &cli, flag));
    clear_known_flags();
    assert!(!knows_flag(&env, &cli, flag));
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn acp_offers_a_suggestion_once_the_reply_ends() {
    let mut acp = acp::Acp::new(
        ProviderId::Grok,
        Flavor::Current,
        vec!["/w".into()],
        Settings::default(),
        None,
    )
    .suggesting();
    let (sent, _) = step(|out| acp.open(out));
    assert!(sent[0]["params"]["clientCapabilities"]["session"]["promptSuggestions"].is_object());
    step(|out| acp.send_turn(turn("hi"), out));
    receive(&mut acp, json!({"id": 1, "result": {}}));
    let (sent, _) = receive(&mut acp, json!({"id": 2, "result": {"sessionId": "s"}}));
    let prompt = sent
        .iter()
        .find(|message| message["method"] == "session/prompt")
        .unwrap();
    let suggestions = |text: &str| {
        update(json!({
            "sessionUpdate": "prompt_suggestions_update",
            "suggestions": [{"prompt": [{"type": "text", "text": text}]}],
        }))
    };
    assert!(receive(&mut acp, suggestions("Run the tests")).1.is_empty());
    let (_, events) = receive(
        &mut acp,
        json!({"id": prompt["id"], "result": {"stopReason": "end_turn"}}),
    );
    assert_eq!(
        events.last(),
        Some(&Event::Suggestion {
            text: "Run the tests".into()
        })
    );
    let (_, events) = receive(&mut acp, suggestions(""));
    assert_eq!(
        events,
        vec![Event::Suggestion {
            text: String::new()
        }]
    );
}

/// Has Claude Code call `request_secret` and waits six minutes for it, past
/// the five that HTTP clients of Node and Bun allow a quiet response. It uses
/// plan quota.
#[test]
#[ignore = "sends a prompt to the signed-in Claude Code and takes seven minutes"]
fn chat_a_secret_waits_past_five_minutes() {
    let env = environment::get(true);
    let provider = ProviderId::Claude;
    if locate(provider, &env, &AtomicBool::new(false)).is_none() {
        return;
    }
    let root = tempfile::tempdir().unwrap();
    let folders = [root.path().canonicalize().unwrap()];
    let wait = Duration::from_secs(6 * 60);
    let tools = super::super::tools::tests::patient("chat-1", wait);
    let (sender, events) = mpsc::channel();
    let settings = Settings::default();
    let session = host::start(
        Box::new(move |settings, resume| {
            let (tools, env) = (Some(&tools), &env);
            prepare(
                provider,
                &folders,
                &folders[0],
                settings,
                resume,
                false,
                tools,
                None,
                env,
            )
        }),
        settings.clone(),
        None,
        None,
        Box::new(move |batch| {
            let _ = sender.send(batch);
        }),
    );
    let text = "Call the rcode tool `request_secret` once with the label \"Test\", and wait \
                for it. Then reply with the secret word it returned, and nothing else.";
    let turn = Turn {
        settings,
        ..turn(text)
    };
    session.send(Input::Turn(turn)).unwrap();
    let started = Instant::now();
    let mut reply = String::new();
    'turn: loop {
        for event in events.recv_timeout(Duration::from_secs(10 * 60)).unwrap() {
            match event {
                Event::Text { delta, .. } => reply.push_str(&delta),
                Event::Permission { request } => {
                    let answer = Answer::Allow;
                    session
                        .send(Input::Respond {
                            id: request.id,
                            answer,
                        })
                        .unwrap();
                }
                Event::TurnEnded { outcome, message } => {
                    println!(
                        "{outcome:?} {message:?} after {:?}: {reply}",
                        started.elapsed()
                    );
                    break 'turn;
                }
                _ => {}
            }
        }
    }
    assert!(started.elapsed() > wait);
    assert!(reply.to_lowercase().contains("marmalade"), "{reply}");
}

/// Has each signed-in CLI call one of rcode's own tools, and reads what comes
/// back. It uses plan quota.
#[test]
#[ignore = "sends prompts to the signed-in CLIs"]
fn chat_tools_of_rcode() {
    let env = environment::get(true);
    for provider in [ProviderId::Claude, ProviderId::Openai, ProviderId::Grok] {
        if locate(provider, &env, &AtomicBool::new(false)).is_none() {
            continue;
        }
        let root = tempfile::tempdir().unwrap();
        let folder = root.path().canonicalize().unwrap();
        let (tools, calls) = super::super::tools::tests::sample("chat-1");
        let env = env.clone();
        let (sender, events) = mpsc::channel();
        let settings = Settings::default();
        let folders = [folder];
        let session = host::start(
            Box::new(move |settings, resume| {
                prepare(
                    provider,
                    &folders,
                    &folders[0],
                    settings,
                    resume,
                    false,
                    Some(&tools),
                    None,
                    &env,
                )
            }),
            settings.clone(),
            None,
            None,
            Box::new(move |batch| {
                let _ = sender.send(batch);
            }),
        );
        let text = "Call the rcode tool `list_chats`, then the rcode tool `delegate_task` with \
                    the task \"say hi\". Then reply with the secret word it returned.";
        session
            .send(Input::Turn(Turn {
                settings,
                ..turn(text)
            }))
            .unwrap();
        let (mut reply, mut asked) = (String::new(), Vec::new());
        'turn: loop {
            for event in events.recv_timeout(Duration::from_secs(120)).unwrap() {
                match event {
                    Event::Text { delta, .. } => reply.push_str(&delta),
                    Event::Permission { request } => {
                        asked.push(request.subject);
                        let answer = Answer::Allow;
                        session
                            .send(Input::Respond {
                                id: request.id,
                                answer,
                            })
                            .unwrap();
                    }
                    Event::Tool { tool } => println!("  {:?} {}", tool.status, tool.subject),
                    Event::TurnEnded { outcome, message } => {
                        println!("{provider:?}: {outcome:?} {message:?} {reply}");
                        break 'turn;
                    }
                    _ => {}
                }
            }
        }
        let _ = session.send(Input::Stop);
        let called: Vec<_> = calls.try_iter().collect();
        println!("  asked {asked:?}, called {called:?}");
        assert!(reply.contains("marmalade"));
        // Only what acts is asked about.
        assert!(
            asked
                .iter()
                .all(|subject| subject.contains("delegate_task"))
        );
        assert_eq!(called.len(), 2);
    }
}

fn in_mode(mode: Mode) -> Turn {
    Turn {
        settings: Settings {
            mode: Some(mode),
            ..Settings::default()
        },
        ..turn("hi")
    }
}

fn claude_asks(tool: &str, input: Value) -> Value {
    json!({"type": "control_request", "request_id": "r", "request": {
        "subtype": "can_use_tool", "tool_name": tool, "input": input, "tool_use_id": "p",
    }})
}

#[test]
fn modes_never_get_more_than_asking_first() {
    let full = Settings {
        access: Access::Full,
        ..Settings::default()
    };
    assert_eq!(full.clone().restricted().access, Access::Full);
    let planning = Settings {
        mode: Some(Mode::Plan),
        ..full
    };
    assert_eq!(planning.restricted().access, Access::Ask);
}

#[test]
fn claude_shows_its_plan_and_waits() {
    let mut claude = claude::Claude::new(vec!["/w".into()], Settings::default(), None);
    let (sent, _) = step(|out| claude.send_turn(in_mode(Mode::Plan), out));
    assert_eq!(sent[0]["request"]["mode"], "plan");
    let call = |input: Value| {
        json!({"type": "assistant", "message": {"id": "m", "content": [
            {"type": "tool_use", "id": "p", "name": "ExitPlanMode", "input": input},
        ]}})
    };
    let (_, events) = receive(&mut claude, call(json!({"plan": "# Plan"})));
    assert_eq!(
        events,
        [Event::PlanDocument {
            id: "p".into(),
            delta: "# Plan".into()
        }]
    );
    // The turn ends by itself, without asking the person anything.
    let (sent, events) = receive(
        &mut claude,
        claude_asks("ExitPlanMode", json!({"plan": "# Plan"})),
    );
    assert_eq!(sent[0]["response"]["response"]["behavior"], "deny");
    assert_eq!(events, []);
    receive(&mut claude, json!({"type": "result"}));
    // Work goes on in the chat's own mode.
    let (sent, _) = step(|out| claude.send_turn(turn("go"), out));
    assert_eq!(sent[0]["request"]["mode"], "default");
}

#[test]
fn claude_answers_without_editing() {
    let mut claude = claude::Claude::new(vec!["/w".into()], Settings::default(), None);
    step(|out| claude.send_turn(in_mode(Mode::Ask), out));
    let (sent, events) = receive(
        &mut claude,
        claude_asks("Write", json!({"file_path": "/w/a", "content": ""})),
    );
    assert_eq!(sent[0]["response"]["response"]["behavior"], "deny");
    assert_eq!(events, []);
    // The user's own rules skip that request, but not the hook.
    let (sent, _) = receive(
        &mut claude,
        json!({"type": "control_request", "request_id": "h", "request": {
            "subtype": "hook_callback",
            "input": {"tool_name": "Edit", "tool_input": {"file_path": "/w/a"}},
        }}),
    );
    let output = &sent[0]["response"]["response"]["hookSpecificOutput"];
    assert_eq!(output["permissionDecision"], "deny");
    let (_, events) = receive(&mut claude, claude_asks("Bash", json!({"command": "ls"})));
    assert!(matches!(&events[0], Event::Permission { .. }));
}

#[test]
fn claude_takes_a_goal_as_its_last_block() {
    let mut claude = claude::Claude::new(vec!["/w".into()], Settings::default(), None);
    let goal = Turn {
        goal: Some("Ship it".into()),
        ..turn("Notes")
    };
    let (sent, _) = step(|out| claude.send_turn(goal, out));
    let content = &sent.last().unwrap()["message"]["content"];
    assert_eq!(content[0]["text"], "Notes");
    assert_eq!(content[1]["text"], "/goal Ship it");
}

/// Ends the turn `codex()` left running.
fn idle_codex() -> codex::Codex {
    let mut codex = codex();
    receive(
        &mut codex,
        json!({"method": "turn/completed", "params": {
            "threadId": "t", "turn": {"id": "u", "status": "completed"},
        }}),
    );
    codex
}

#[test]
fn codex_plans_in_its_own_mode_and_leaves_it() {
    let mut codex = idle_codex();
    let with_model = |mode| Turn {
        settings: Settings {
            model: Some("m".into()),
            mode,
            ..Settings::default()
        },
        ..turn("hi")
    };
    let start = |codex: &mut codex::Codex, mode| {
        let (sent, _) = step(|out| codex.send_turn(with_model(mode), out));
        sent.last().unwrap()["params"]["collaborationMode"]["mode"].clone()
    };
    assert_eq!(start(&mut codex, Some(Mode::Plan)), "plan");
    let (_, events) = receive(
        &mut codex,
        json!({"method": "item/plan/delta", "params": {
            "threadId": "t", "itemId": "p", "delta": "# Plan",
        }}),
    );
    assert!(matches!(&events[0], Event::PlanDocument { delta, .. } if delta == "# Plan"));
    let (sent, events) = receive(
        &mut codex,
        json!({"id": 90, "method": "item/fileChange/requestApproval", "params": {"itemId": "f"}}),
    );
    assert_eq!(sent[0]["result"]["decision"], "decline");
    assert_eq!(events, []);
    // It would go on planning, since Codex keeps the mode.
    assert_eq!(start(&mut codex, None), "default");
    assert_eq!(start(&mut codex, None), Value::Null);
}

#[test]
fn codex_gets_what_was_picked_and_the_goal() {
    let mut codex = idle_codex();
    let picked = Turn {
        mentions: vec![Mention {
            kind: MentionKind::Plugin,
            name: "GitHub".into(),
            path: "plugin://github@m".into(),
        }],
        goal: Some("Ship it".into()),
        ..turn("hi")
    };
    let (sent, _) = step(|out| codex.send_turn(picked, out));
    let started = sent.last().unwrap();
    assert_eq!(
        started["params"]["input"][1],
        json!({"type": "mention", "name": "GitHub", "path": "plugin://github@m"})
    );
    let (sent, _) = receive(
        &mut codex,
        json!({"id": started["id"], "result": {"turn": {"id": "v"}}}),
    );
    assert_eq!(sent[0]["method"], "thread/goal/set");
    assert_eq!(sent[0]["params"]["objective"], "Ship it");
    // Stopping also keeps it from starting the next turn by itself.
    let (sent, _) = step(|out| codex.interrupt(out));
    assert_eq!(sent[0]["params"]["status"], "paused");
    assert_eq!(sent[1]["method"], "turn/interrupt");
}

#[test]
fn acp_plans_in_the_clis_mode_and_shows_the_plan_once() {
    let mut acp = acp::Acp::new(
        ProviderId::Grok,
        Flavor::Current,
        vec!["/w".into()],
        Settings::default(),
        None,
    );
    step(|out| acp.open(out));
    receive(&mut acp, json!({"id": 1, "result": {}}));
    receive(
        &mut acp,
        json!({"id": 2, "result": {"sessionId": "s", "modes": {
            "currentModeId": "default",
            "availableModes": [{"id": "default"}, {"id": "plan"}, {"id": "ask"}],
        }}}),
    );
    let (sent, _) = step(|out| acp.send_turn(in_mode(Mode::Plan), out));
    assert_eq!(sent[0]["method"], "session/set_mode");
    assert_eq!(sent[0]["params"]["modeId"], "plan");
    let (_, events) = receive(
        &mut acp,
        json!({"id": 0, "method": "_x.ai/exit_plan_mode", "params": {
            "toolCallId": "c", "planContent": "---\nname: A\n---\n\n# A\n",
        }}),
    );
    assert_eq!(
        events,
        [Event::PlanDocument {
            id: "c".into(),
            delta: "# A\n".into()
        }]
    );
    let (sent, events) = receive(
        &mut acp,
        json!({"id": 1, "method": "cursor/create_plan", "params": {
            "toolCallId": "c", "plan": "# A\n",
        }}),
    );
    assert!(sent[0]["error"].is_object());
    assert_eq!(events, []);
    receive(
        &mut acp,
        json!({"id": 4, "result": {"stopReason": "end_turn"}}),
    );
    let (sent, _) = step(|out| acp.send_turn(turn("go"), out));
    assert_eq!(sent[0]["params"]["modeId"], "default");
}

#[test]
fn codex_compacts_the_open_thread_through_its_native_endpoint() {
    let mut codex = codex();
    receive(
        &mut codex,
        json!({"method": "turn/completed", "params": {
            "threadId": "t", "turn": {"id": "u", "status": "completed"},
        }}),
    );
    let message = Turn {
        command: Some("/compact".into()),
        ..turn("")
    };
    let (messages, _) = step(|out| codex.send_turn(message, out));
    assert_eq!(messages[0]["method"], "thread/compact/start");
    assert_eq!(messages[0]["params"]["threadId"], "t");
    assert!(codex.is_busy());
    let (_, events) = receive(
        &mut codex,
        json!({"method": "turn/completed", "params": {
            "threadId": "t", "turn": {"id": "compact", "status": "completed"},
        }}),
    );
    assert_eq!(events, ended(Outcome::Completed));
    assert!(!codex.is_busy());
}

#[test]
fn acp_reports_commands_before_the_first_message() {
    let mut acp = acp::Acp::new(
        ProviderId::Grok,
        Flavor::Current,
        vec!["/w".into()],
        Settings::default(),
        None,
    );
    let (_, events) = receive(
        &mut acp,
        update(json!({
            "sessionUpdate": "available_commands_update",
            "availableCommands": [{"name": "compact", "description": "Compact the context"}],
        })),
    );
    assert_eq!(
        events,
        [Event::Commands {
            commands: vec![CommandOption {
                name: "compact".into(),
                description: "Compact the context".into()
            }],
        }]
    );
}

/// Starts Claude with a server of Settings and reads which it connected to. It
/// sends no prompt.
#[test]
#[ignore = "starts the Claude CLI"]
fn live_servers_of_settings_in_claude() {
    use std::io::{BufRead, BufReader, Write};
    let env = environment::get(true);
    let root = tempfile::tempdir().unwrap();
    let folder = root.path().canonicalize().unwrap();
    let off = r#"{"mcpServers": {"mine": {"command": "cat"}}}"#;
    std::fs::write(folder.join(".mcp.json"), off).unwrap();
    let (tools, _calls) = super::super::tools::tests::sample("chat-1");
    let servers = crate::mcp::tests::sample(&tools, "mine");
    let (mut command, adapter) = prepare(
        ProviderId::Claude,
        std::slice::from_ref(&folder),
        &folder,
        &Settings::default(),
        None,
        false,
        None,
        Some(&servers),
        &env,
    )
    .unwrap();
    command.stdin(std::process::Stdio::piped());
    command.stdout(std::process::Stdio::piped());
    let mut child = command.spawn().unwrap();
    let mut input = child.stdin.take().unwrap();
    let mut lines = BufReader::new(child.stdout.take().unwrap()).lines();
    let mut ask = |request: Value| {
        let message = json!({"type": "control_request", "request_id": "1", "request": request});
        writeln!(input, "{message}").unwrap();
        lines
            .by_ref()
            .map(|line| serde_json::from_str::<Value>(&line.unwrap()).unwrap())
            .find(|message| message["type"] == "control_response")
            .unwrap()
    };
    ask(json!({"subtype": "initialize"}));
    // It deletes the file of its servers, which the CLI has read by now.
    drop(adapter);
    let deadline = std::time::Instant::now() + Duration::from_secs(30);
    let found = loop {
        let answer = ask(json!({"subtype": "mcp_status"}));
        let servers = answer["response"]["response"]["mcpServers"].clone();
        let find = |name: &str| {
            let mut all = servers.as_array().into_iter().flatten();
            all.find(|server| server["name"] == name).cloned()
        };
        let far = find("far").expect("the server of Settings is there");
        if far["status"] != "pending" || std::time::Instant::now() > deadline {
            break (far, find("mine"));
        }
        std::thread::sleep(Duration::from_millis(300));
    };
    let _ = child.kill();
    let _ = child.wait();
    println!("{:?}", found.1.as_ref().map(|mine| &mine["status"]));
    assert_eq!(found.0["status"], "connected");
    assert!(found.0["tools"].to_string().contains("list_chats"));
    assert!(found.1.is_none_or(|mine| mine["status"] == "disabled"));
}
