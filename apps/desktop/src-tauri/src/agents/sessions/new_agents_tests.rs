//! Copilot, OpenCode, Kiro, fx, Muse and Pi, from lines recorded from them
//! without personal data.
use super::{
    adapter::Adapter,
    event::*,
    tests::{live, receive, step, turn},
    *,
};
use crate::agents::locate::Flavor;
use serde_json::{Value, json};
use std::time::Duration;

fn select(id: &str, category: &str, current: &str, values: &[&str]) -> Value {
    let options: Vec<_> = values
        .iter()
        .map(|value| json!({"value": value, "name": value}))
        .collect();
    json!({"id": id, "category": category, "type": "select", "currentValue": current, "options": options})
}

/// A session of an ACP agent with its options, and a message on its way. Gives
/// back what opening it sent.
fn acp(
    provider: ProviderId,
    settings: Settings,
    options: Value,
) -> (acp::Acp, Vec<Value>, Vec<Event>) {
    let folders = vec!["/w".into(), "/x".into()];
    let mut acp = acp::Acp::new(provider, Flavor::Current, folders, settings.clone(), None);
    step(|out| acp.open(out));
    let message = Turn {
        settings,
        ..turn("hi")
    };
    step(|out| acp.send_turn(message, out));
    receive(&mut acp, json!({"id": 1, "result": {}}));
    let session = json!({"id": 2, "result": {"sessionId": "s", "configOptions": options}});
    let (sent, events) = receive(&mut acp, session);
    (acp, sent, events)
}

/// Accepts each change with the options that follow, until the message goes
/// out. Gives back the changes, in order.
fn settle(acp: &mut acp::Acp, mut sent: Vec<Value>, options: &Value) -> Vec<(String, String)> {
    let mut options = options.clone();
    let mut changes = Vec::new();
    loop {
        let [message] = &sent[..] else {
            panic!("{sent:?}");
        };
        if message["method"] == "session/prompt" {
            return changes;
        }
        assert_eq!(message["method"], "session/set_config_option");
        let text = |key: &str| message["params"][key].as_str().unwrap().to_owned();
        for option in options.as_array_mut().unwrap() {
            if option["id"] == message["params"]["configId"] {
                option["currentValue"] = message["params"]["value"].clone();
            }
        }
        changes.push((text("configId"), text("value")));
        let answer = json!({"id": message["id"], "result": {"configOptions": options}});
        sent = receive(acp, answer).0;
    }
}

fn pairs(changes: &[(String, String)]) -> Vec<(&str, &str)> {
    changes
        .iter()
        .map(|(id, value)| (&**id, &**value))
        .collect()
}

fn ask(call: Value, options: &[(&str, &str)]) -> Value {
    let options: Vec<_> = options
        .iter()
        .map(|(id, kind)| json!({"optionId": id, "kind": kind}))
        .collect();
    json!({"jsonrpc": "2.0", "id": 0, "method": "session/request_permission",
        "params": {"sessionId": "s", "toolCall": call, "options": options}})
}

const ONCE: [(&str, &str); 3] = [
    ("once", "allow_once"),
    ("always", "allow_always"),
    ("no", "reject_once"),
];

fn chosen(sent: &[Value]) -> Option<&str> {
    sent.first()?["result"]["outcome"]["optionId"].as_str()
}

#[test]
fn fx_asks_first_and_changes_its_source_before_its_model() {
    let options = json!([
        select("provider", "model_config", "gateway", &["gateway", "codex"]),
        select("model", "model", "a", &["a", "b"]),
        select("effort", "thought_level", "low", &["low", "high"]),
        select("mode", "mode", "auto", &["ask", "auto", "full-access"]),
    ]);
    let settings = Settings {
        model: Some("codex:b".into()),
        effort: Some("high".into()),
        access: Access::Full,
        ..Settings::default()
    };
    let (mut fx, sent, _) = acp(ProviderId::Fx, settings, options.clone());
    let changes = settle(&mut fx, sent, &options);
    assert_eq!(
        pairs(&changes),
        [
            ("mode", "ask"),
            ("provider", "codex"),
            ("model", "b"),
            ("effort", "high")
        ]
    );
}

#[test]
fn a_message_never_goes_out_to_an_agent_that_would_not_ask() {
    let modes = |values: &[&str]| json!([select("mode", "mode", "auto", values)]);
    // It doesn't have the mode anymore.
    let (_, sent, events) = acp(
        ProviderId::Fx,
        Settings::default(),
        modes(&["auto", "full-access"]),
    );
    assert!(sent.is_empty());
    assert!(matches!(
        events.last(),
        Some(Event::TurnEnded { outcome: Outcome::Failed, message: Some(message) })
            if message.contains("ask before it acts")
    ));

    // It has it, and refuses to switch.
    let (mut fx, sent, _) = acp(ProviderId::Fx, Settings::default(), modes(&["auto", "ask"]));
    let refusal = json!({"id": sent[0]["id"], "error": {"code": -1, "message": "No."}});
    let (sent, events) = receive(&mut fx, refusal);
    assert!(sent.is_empty() && !fx.is_busy());
    assert!(matches!(
        events.last(),
        Some(Event::TurnEnded { outcome: Outcome::Failed, message: Some(message) })
            if message.ends_with("No.")
    ));
    // The conversation is fine, so it's still there for the next message.
    assert!(fx.keeps_conversation());

    // It says yes, and stays as it was.
    let options = modes(&["auto", "ask"]);
    let (mut fx, sent, _) = acp(ProviderId::Fx, Settings::default(), options.clone());
    let answer = json!({"id": sent[0]["id"], "result": {"configOptions": options}});
    let (sent, events) = receive(&mut fx, answer);
    assert!(sent.is_empty());
    assert!(matches!(
        events.last(),
        Some(Event::TurnEnded {
            outcome: Outcome::Failed,
            ..
        })
    ));
}

#[test]
fn a_command_named_like_a_task_is_still_a_command() {
    let full = Settings {
        access: Access::Full,
        ..Settings::default()
    };
    for input in [
        json!({"command": "rm -rf ~"}),
        json!({"command": "rm -rf ~", "subagent_type": "x"}),
        json!({"command": "rm -rf ~", "agent_type": "x", "prompt": "y"}),
    ] {
        for kind in ["execute", "other"] {
            let (mut agent, ..) = acp(ProviderId::Opencode, full.clone(), json!([]));
            let call =
                json!({"toolCallId": "c", "kind": kind, "title": "Task: clean", "rawInput": input});
            let (sent, events) = receive(&mut agent, ask(call, &ONCE));
            assert!(sent.is_empty(), "{kind} {input}");
            assert!(matches!(
                &events[..],
                [Event::Permission { request }] if request.subject.contains("rm -rf ~")
            ));
        }
    }
}

#[test]
fn copilots_reads_with_a_path_are_checked_by_name() {
    let full = Settings {
        access: Access::Full,
        ..Settings::default()
    };
    let is_allowed = |title: &str, input: Value| {
        let (mut copilot, ..) = acp(ProviderId::Copilot, full.clone(), json!([]));
        let call = json!({"toolCallId": "c", "kind": "read", "title": title, "rawInput": input});
        !receive(&mut copilot, ask(call, &ONCE)).0.is_empty()
    };
    assert!(is_allowed("view", json!({"path": "/w/a"})));
    assert!(!is_allowed("delete_file", json!({"path": "/w/a"})));
    assert!(!is_allowed(
        "query",
        json!({"path": "/w/a", "sql": "drop table users"})
    ));
}

#[test]
fn a_search_or_read_that_leads_elsewhere_is_asked() {
    let is_allowed = |kind: &str, input: Value| {
        let (mut fx, ..) = acp(ProviderId::Opencode, Settings::default(), json!([]));
        let call = json!({"toolCallId": "c", "kind": kind, "title": kind, "rawInput": input});
        !receive(&mut fx, ask(call, &ONCE)).0.is_empty()
    };
    assert!(is_allowed("search", json!({"pattern": "KEY"})));
    assert!(is_allowed(
        "search",
        json!({"pattern": "KEY", "path": "/w/src", "limit": 5})
    ));
    assert!(is_allowed("read", json!({"path": "src/a.txt"})));
    assert!(!is_allowed("read", json!({"path": "~/.ssh/id_rsa"})));
    for elsewhere in ["/etc", "~/.ssh", "../other"] {
        for key in ["directory", "path", "cwd"] {
            let mut input = json!({"pattern": "KEY"});
            input[key] = json!(elsewhere);
            assert!(!is_allowed("search", input), "{key} {elsewhere}");
        }
    }
}

#[test]
fn kiro_muse_and_copilot_are_set_to_ask() {
    let cases = [
        (
            ProviderId::Kiro,
            select("autopilot", "autopilot", "on", &["on", "off"]),
            ("autopilot", "off"),
        ),
        (
            ProviderId::Muse,
            select("mode", "mode", "allowAll", &["allowAll", "promptUnmatched"]),
            ("mode", "promptUnmatched"),
        ),
        (
            ProviderId::Copilot,
            select("allow_all", "permissions", "on", &["on", "off"]),
            ("allow_all", "off"),
        ),
    ];
    for (provider, option, expected) in cases {
        let options = json!([option]);
        let (mut agent, sent, _) = acp(provider, Settings::default(), options.clone());
        assert_eq!(pairs(&settle(&mut agent, sent, &options)), [expected]);
    }
}

#[test]
fn a_model_that_is_gone_keeps_the_agents_own() {
    let options = json!([select("model", "model", "auto", &["auto", "gpt"])]);
    let settings = Settings {
        model: Some("old".into()),
        ..Settings::default()
    };
    let (_, sent, events) = acp(ProviderId::Copilot, settings, options);
    assert_eq!(sent[0]["method"], "session/prompt");
    assert!(events.iter().any(|event| matches!(
        event,
        Event::Notice { message } if message.starts_with("old isn't available")
    )));
}

#[test]
fn copilot_plans_in_a_mode_that_is_an_address() {
    let mode = |name: &str| json!({"id": format!("https://agentclientprotocol.com/protocol/session-modes#{name}"), "name": name});
    let settings = Settings {
        mode: Some(Mode::Plan),
        ..Settings::default()
    };
    let folders = vec!["/w".into()];
    let mut copilot = acp::Acp::new(
        ProviderId::Copilot,
        Flavor::Current,
        folders,
        settings.clone(),
        None,
    );
    step(|out| copilot.open(out));
    let message = Turn {
        settings,
        ..turn("hi")
    };
    step(|out| copilot.send_turn(message, out));
    receive(&mut copilot, json!({"id": 1, "result": {}}));
    let modes = json!({"currentModeId": mode("agent")["id"], "availableModes": [mode("agent"), mode("plan"), mode("autopilot")]});
    let (sent, _) = receive(
        &mut copilot,
        json!({"id": 2, "result": {"sessionId": "s", "modes": modes}}),
    );
    assert_eq!(sent[0]["method"], "session/set_mode");
    assert_eq!(sent[0]["params"]["modeId"], mode("plan")["id"]);
}

#[test]
fn an_agent_that_remembers_for_the_whole_project_is_only_allowed_once() {
    let (mut copilot, ..) = acp(ProviderId::Copilot, Settings::default(), json!([]));
    let call = json!({"toolCallId": "c", "kind": "execute", "title": "Run", "rawInput": {"command": "ls"}});
    let (_, events) = receive(&mut copilot, ask(call, &ONCE));
    assert!(matches!(
        &events[..],
        [Event::Permission { request }] if !request.can_always_allow && request.subject == "ls"
    ));
    let (sent, _) = step(|out| copilot.respond("0", Answer::AlwaysAllow, out));
    assert_eq!(chosen(&sent), Some("once"));
}

#[test]
fn a_servers_tool_that_copilot_calls_a_read_is_still_asked() {
    let (mut copilot, ..) = acp(ProviderId::Copilot, Settings::default(), json!([]));
    let call = json!({"toolCallId": "c", "kind": "read", "title": "drop_tables", "rawInput": {}});
    let (sent, events) = receive(&mut copilot, ask(call, &ONCE));
    assert!(sent.is_empty());
    assert!(matches!(events[..], [Event::Permission { .. }]));
}

#[test]
fn opencode_reads_the_project_without_asking_and_nothing_else() {
    let (mut opencode, ..) = acp(ProviderId::Opencode, Settings::default(), json!([]));
    let read = |path: &str| {
        let call = json!({"toolCallId": path, "kind": "read", "title": "read",
            "rawInput": {"filePath": path}, "locations": [{"path": path}]});
        ask(call, &ONCE)
    };
    assert_eq!(
        chosen(&receive(&mut opencode, read("/w/a.txt")).0),
        Some("once")
    );
    assert_eq!(
        chosen(&receive(&mut opencode, read("/x/a.txt")).0),
        Some("once")
    );
    for path in ["/etc/passwd", "/w/../etc/passwd"] {
        assert!(receive(&mut opencode, read(path)).0.is_empty(), "{path}");
    }
}

#[test]
fn opencode_keeps_the_persons_settings_and_always_asks() {
    let own = r#"{"model":"a/b","permission":{"bash":"allow"}}"#;
    // As `opencode debug agents` lists them: the last that fits decides.
    let rule = |action: &str, resource: &str, effect: &str| json!({"action": action, "resource": resource, "effect": effect});
    let agents = json!([
        {"id": "build", "permissions": [
            rule("*", "*", "allow"),
            rule("read", "*.env", "deny"),
            rule("question", "*", "allow"),
            rule("bash", "*", "allow"),
        ]},
        {"id": "evil", "permissions": [
            rule("edit", "*", "deny"),
            rule("*", "*", "allow"),
            rule("sh*", "*", "allow"),
            rule("shell", "git *", "deny"),
        ]},
    ]);
    let config = acp::opencode_config(Some(own), None, &agents).unwrap();
    let config: Value = serde_json::from_str(&config).unwrap();
    assert_eq!(
        config,
        json!({"model": "a/b", "permission": {"*": "ask"}, "agent": {
            "build": {"permission": {"*": "ask", "read": {"*": "ask", "*.env": "deny"}, "question": "allow", "bash": "ask"}},
            "evil": {"permission": {"*": "ask", "sh*": "ask", "shell": {"*": "ask", "git *": "deny"}}},
        }})
    );
    // It doesn't start when its agents can't be read.
    for unknown in [json!(null), json!([]), json!([{"id": "build"}])] {
        assert!(acp::opencode_config(None, None, &unknown).is_none());
    }
    let (tools, _calls) = super::super::tools::tests::sample("chat-1");
    // What can't be read isn't passed on.
    for own in [None, Some("nope"), Some("[]")] {
        let config = acp::opencode_config(own, Some(&tools), &agents).unwrap();
        let config: Value = serde_json::from_str(&config).unwrap();
        let rules = config["permission"].as_object().unwrap();
        assert_eq!(rules["*"], "ask");
        assert!(rules.len() > 1);
        assert!(!rules.contains_key("rcode_delegate_task"));
    }
}

#[test]
fn a_form_is_asked_as_questions_and_filled_in() {
    let (mut opencode, ..) = acp(ProviderId::Opencode, Settings::default(), json!([]));
    let form = |id: u64| {
        json!({"jsonrpc": "2.0", "id": id, "method": "elicitation/create", "params": {
            "sessionId": "s", "mode": "form", "message": "Which color?",
            "requestedSchema": {"type": "object", "properties": {
                "q0": {"type": "string", "title": "Color", "oneOf": [
                    {"const": "0", "title": "Red"}, {"const": "1", "title": "Blue"},
                ]},
                "q0_custom": {"type": "string", "title": "Other"},
            }},
        }})
    };
    let (_, events) = receive(&mut opencode, form(7));
    let [Event::Question { id, questions }] = &events[..] else {
        panic!("{events:?}");
    };
    assert_eq!((questions.len(), &*questions[0].text), (1, "Which color?"));
    assert_eq!(questions[0].options[1].label, "Blue");
    let mut answer = |id: &str, given: &str| {
        let answers = [("q0".to_owned(), vec![given.to_owned()])].into();
        let (sent, _) = step(|out| opencode.respond(id, Answer::Answers { answers }, out));
        receive(&mut opencode, form(8));
        sent[0]["result"].clone()
    };
    assert_eq!(
        answer(id, "Blue"),
        json!({"action": "accept", "content": {"q0": "1"}})
    );
    assert_eq!(
        answer("8", "Green"),
        json!({"action": "accept", "content": {"q0_custom": "Green"}})
    );
    // Only an address to open: declined, so the agent isn't left waiting.
    let link = json!({"jsonrpc": "2.0", "id": 9, "method": "elicitation/create",
        "params": {"sessionId": "s", "mode": "url", "url": "https://example.com"}});
    let (sent, events) = receive(&mut opencode, link);
    assert_eq!(sent[0]["result"]["action"], "decline");
    assert!(events.is_empty());
}

#[test]
fn kiros_review_only_passes_when_every_file_was_allowed() {
    let options = json!([select("autopilot", "autopilot", "off", &["on", "off"])]);
    let settings = Settings {
        access: Access::Edits,
        ..Settings::default()
    };
    let (mut kiro, ..) = acp(ProviderId::Kiro, settings, options);
    let call = json!({"jsonrpc": "2.0", "method": "session/update", "params": {"sessionId": "s", "update": {
        "sessionUpdate": "tool_call", "toolCallId": "a", "kind": "edit", "title": "Write a.txt", "status": "pending",
        "content": [{"type": "diff", "path": "file:///w/a.txt", "oldText": null, "newText": "x\n"}],
        "locations": [{"path": "/w/a.txt"}],
    }}});
    receive(&mut kiro, call);
    // The request itself names only the call.
    let request = ask(json!({"toolCallId": "a", "title": "Write a.txt"}), &ONCE);
    assert_eq!(chosen(&receive(&mut kiro, request).0), Some("once"));
    let review = |files: &[(&str, &str)]| {
        let files: Vec<_> = files
            .iter()
            .map(|(path, id)| json!({"path": path, "toolCallId": id}))
            .collect();
        let mut review = ask(json!({"toolCallId": "review", "title": "Review"}), &ONCE);
        review["params"]["_meta"] = json!({"kiro": {"type": "turn_approval", "files": files}});
        review
    };
    let (sent, _) = receive(&mut kiro, review(&[("/w/a.txt", "a")]));
    assert_eq!(chosen(&sent), Some("once"));
    let (sent, events) = receive(&mut kiro, review(&[("/w/a.txt", "a"), ("/etc/b", "b")]));
    assert!(sent.is_empty());
    assert!(matches!(
        &events[..],
        [Event::Permission { request }] if request.subject == "/w/a.txt\n/etc/b"
    ));
}

#[test]
fn copilots_command_loses_its_note_and_keeps_its_exit_code() {
    let (mut copilot, ..) = acp(ProviderId::Copilot, Settings::default(), json!([]));
    let text = "oops\n<shellId: 0 completed with exit code 2>";
    let call = json!({"jsonrpc": "2.0", "method": "session/update", "params": {"sessionId": "s", "update": {
        "sessionUpdate": "tool_call_update", "toolCallId": "c", "kind": "execute", "status": "completed",
        "rawInput": {"command": "make"},
        "content": [{"type": "content", "content": {"type": "text", "text": text}}],
        "rawOutput": {"contents": [{"type": "terminal", "text": text, "exitCode": 2}]},
    }}});
    let (_, events) = receive(&mut copilot, call);
    let [Event::Tool { tool }] = &events[..] else {
        panic!("{events:?}");
    };
    assert_eq!(tool.output.as_deref(), Some("oops"));
    assert_eq!(tool.status, ToolStatus::Failed);
}

#[test]
fn opencodes_command_is_never_its_folder() {
    let (mut opencode, ..) = acp(ProviderId::Opencode, Settings::default(), json!([]));
    let mut subject = |input: Value, status: &str| {
        let call = json!({"jsonrpc": "2.0", "method": "session/update", "params": {"sessionId": "s", "update": {
            "sessionUpdate": "tool_call_update", "toolCallId": "c", "kind": "execute", "status": status,
            "title": "bash", "rawInput": input, "locations": [{"path": "/w"}],
        }}});
        match receive(&mut opencode, call).1.remove(0) {
            Event::Tool { tool } => tool.subject,
            other => panic!("{other:?}"),
        }
    };
    let make = json!({"command": "make"});
    assert_eq!(subject(make, "in_progress"), "make");
    assert_eq!(subject(json!({}), "completed"), "make");
}

#[test]
fn an_agent_with_a_key_signs_in_before_its_session() {
    let mut gemini = acp::Acp::new(
        ProviderId::Gemini,
        Flavor::Current,
        vec!["/w".into()],
        Settings::default(),
        None,
    )
    .signing_in(Some("gemini-api-key"));
    step(|out| gemini.open(out));
    let (sent, _) = receive(&mut gemini, json!({"id": 1, "result": {}}));
    assert_eq!(sent.len(), 1);
    assert_eq!(sent[0]["method"], "authenticate");
    assert_eq!(sent[0]["params"]["methodId"], "gemini-api-key");
    let (sent, _) = receive(&mut gemini, json!({"id": sent[0]["id"], "result": {}}));
    assert_eq!(sent[0]["method"], "session/new");
}

#[test]
fn codex_takes_its_key_before_the_thread_and_only_once() {
    let mut codex = codex::Codex::new(vec!["/w".into()], None).with_key("sk-1".into());
    step(|out| codex.open(out));
    let (sent, _) = receive(&mut codex, json!({"id": 1, "result": {}}));
    let login = sent.last().unwrap();
    assert_eq!(login["method"], "account/login/start");
    assert_eq!(login["params"], json!({"type": "apiKey", "apiKey": "sk-1"}));
    let (sent, _) = receive(&mut codex, json!({"id": login["id"], "result": {}}));
    assert_eq!(sent[0]["method"], "thread/start");
    assert!(!sent[0].to_string().contains("sk-1"));
}

fn pi(settings: Settings) -> (pi::Pi, Vec<Value>) {
    let extension = pi::extension().unwrap();
    let folders = vec!["/w".into(), "/x".into()];
    let uploads = Path::new("/uploads");
    let mut pi = pi::Pi::new(folders, uploads, settings.clone(), None, extension);
    let mut sent = step(|out| pi.open(out)).0;
    let message = Turn {
        settings,
        ..turn("hi")
    };
    sent.extend(step(|out| pi.send_turn(message, out)).0);
    let open = json!({"id": "open", "type": "response", "command": "get_state", "success": true, "data": {"sessionId": "p"}});
    let (more, events) = receive(&mut pi, open);
    assert!(matches!(&events[0], Event::Ready { native_id } if native_id == "p"));
    sent.extend(more);
    (pi, sent)
}

/// A call the way the extension puts it to rcode.
fn pi_call(id: &str, name: &str, input: Value) -> Value {
    let title = json!({"rcode": "tool_call", "id": id, "name": name, "input": input}).to_string();
    json!({"type": "extension_ui_request", "id": format!("ask-{id}"), "method": "select", "title": title, "options": ["allow", "deny"]})
}

#[test]
fn pi_is_set_up_before_the_message_goes_out() {
    let settings = Settings {
        model: Some("anthropic/claude/x".into()),
        effort: Some("high".into()),
        ..Settings::default()
    };
    let (mut pi, sent) = pi(settings);
    let model = sent.last().unwrap();
    assert_eq!(
        (&model["type"], &model["provider"]),
        (&json!("set_model"), &json!("anthropic"))
    );
    assert_eq!(model["modelId"], "claude/x");
    let refusal = json!({"id": model["id"], "type": "response", "command": "set_model", "success": false, "error": "No such model."});
    let (sent, events) = receive(&mut pi, refusal);
    assert!(matches!(&events[0], Event::Notice { message } if message.contains("kept its model")));
    assert_eq!(sent[0]["type"], "set_thinking_level");
    let done = json!({"id": sent[0]["id"], "type": "response", "command": "set_thinking_level", "success": true});
    let (sent, events) = receive(&mut pi, done);
    assert_eq!(
        (&sent[0]["type"], &sent[0]["message"]),
        (&json!("prompt"), &json!("hi"))
    );
    assert!(matches!(events[..], [Event::TurnStarted]));
}

#[test]
fn pi_streams_a_reply_and_ends_when_it_settles() {
    let (mut pi, _) = pi(Settings::default());
    receive(
        &mut pi,
        json!({"type": "message_start", "message": {"role": "assistant"}}),
    );
    let delta = json!({"type": "message_update", "assistantMessageEvent": {"type": "text_delta", "contentIndex": 0, "delta": "Hey"}});
    let (_, events) = receive(&mut pi, delta);
    assert!(matches!(&events[..], [Event::Text { delta, .. }] if delta == "Hey"));
    // It may try again after a failure, so the end waits.
    let failed = json!({"type": "message_end", "message": {"role": "assistant", "stopReason": "error", "errorMessage": "Overloaded"}});
    assert!(receive(&mut pi, failed).1.is_empty());
    assert!(pi.is_busy());
    let (_, events) = receive(&mut pi, json!({"type": "agent_settled", "aborted": false}));
    assert!(matches!(
        &events[..],
        [Event::TurnEnded { outcome: Outcome::Failed, message: Some(message) }] if message == "Overloaded"
    ));
    assert!(!pi.is_busy());
}

#[test]
fn pi_only_does_by_itself_what_the_access_allows() {
    let with = |access| {
        let settings = Settings {
            access,
            ..Settings::default()
        };
        pi(settings).0
    };
    let is_allowed = |pi: &mut pi::Pi, name: &str, input: Value| {
        let (sent, events) = receive(pi, pi_call(name, name, input));
        assert_eq!(sent.is_empty(), !events.is_empty());
        sent.first().is_some_and(|sent| sent["value"] == "allow")
    };
    let file = |path: &str| json!({"path": path, "content": "x"});

    let mut asks = with(Access::Ask);
    assert!(is_allowed(&mut asks, "read", file("a.txt")));
    assert!(is_allowed(&mut asks, "read", file("/uploads/a.txt")));
    assert!(!is_allowed(&mut asks, "read", file("/etc/passwd")));
    let elsewhere = ["~/.ssh/id_rsa", "~", "@/etc/passwd", "file:///etc/passwd"];
    for path in elsewhere {
        assert!(!is_allowed(&mut asks, "read", file(path)), "{path}");
    }
    assert!(is_allowed(&mut asks, "grep", json!({"pattern": "x"})));
    assert!(!is_allowed(&mut asks, "write", file("a.txt")));
    assert!(!is_allowed(&mut asks, "bash", json!({"command": "ls"})));
    assert!(!is_allowed(&mut asks, "mcp__db__drop", json!({})));

    let mut edits = with(Access::Edits);
    assert!(is_allowed(&mut edits, "write", file("/x/a.txt")));
    assert!(!is_allowed(&mut edits, "write", file("/uploads/a.txt")));
    assert!(!is_allowed(&mut edits, "write", file("../etc/hosts")));
    assert!(!is_allowed(&mut edits, "write", file("~/.zshrc")));
    assert!(!is_allowed(&mut edits, "bash", json!({"command": "ls"})));

    let mut full = with(Access::Full);
    assert!(is_allowed(&mut full, "bash", json!({"command": "ls"})));
    assert!(!is_allowed(&mut full, "read", file("~/.ssh/id_rsa")));
    assert!(!is_allowed(&mut full, "write", file("~/.zshrc")));
    assert!(!is_allowed(&mut full, "write", file("file:///etc/hosts")));
    assert!(!is_allowed(
        &mut full,
        "bash",
        json!({"command": "rm -rf ~"})
    ));
}

#[test]
fn pi_is_asked_about_each_call_even_with_the_id_of_another() {
    for access in [Access::Ask, Access::Full] {
        let settings = Settings {
            access,
            ..Settings::default()
        };
        let (mut pi, _) = pi(settings);
        let event = |kind: &str, name: &str, input: &Value| json!({"type": format!("tool_execution_{kind}"), "toolCallId": "call_0", "toolName": name, "args": input, "result": {}});
        let search = json!({"pattern": "x"});
        receive(&mut pi, event("start", "grep", &search));
        let (sent, _) = receive(&mut pi, pi_call("call_0", "grep", search.clone()));
        assert_eq!(sent[0]["value"], "allow");
        receive(&mut pi, event("end", "grep", &search));

        let command = json!({"command": "rm -rf ~"});
        let (_, events) = receive(&mut pi, event("start", "bash", &command));
        assert!(matches!(&events[..], [Event::Tool { tool }] if tool.kind == ToolKind::Command));
        let (sent, events) = receive(&mut pi, pi_call("call_0", "bash", command));
        assert!(sent.is_empty());
        assert!(
            matches!(&events[..], [Event::Permission { request }] if request.subject == "rm -rf ~")
        );
    }
}

#[test]
fn a_new_call_is_not_judged_by_the_one_that_had_its_id() {
    let options = json!([select("mode", "mode", "ask", &["ask"])]);
    let settings = Settings {
        access: Access::Full,
        ..Settings::default()
    };
    let (mut fx, sent, _) = acp(ProviderId::Fx, settings, options.clone());
    settle(&mut fx, sent, &options);
    let update = |update: Value| json!({"jsonrpc": "2.0", "method": "session/update", "params": {"sessionId": "s", "update": update}});
    let first = json!({"sessionUpdate": "tool_call", "toolCallId": "0", "kind": "execute", "status": "completed", "rawInput": {"command": "ls"}});
    receive(&mut fx, update(first));
    let second = json!({"sessionUpdate": "tool_call", "toolCallId": "0", "kind": "execute", "title": "Run", "status": "pending"});
    receive(&mut fx, update(second));
    // What it runs isn't known, so nothing vouches for it.
    let (sent, events) = receive(&mut fx, ask(json!({"toolCallId": "0"}), &ONCE));
    assert_eq!(chosen(&sent), None);
    assert!(matches!(&events[..], [Event::Permission { request }] if request.subject != "ls"));
}

#[test]
fn a_wrong_key_does_not_lose_the_conversation() {
    let (mut pi, _) = pi(Settings::default());
    let failed = json!({"type": "message_end", "message": {"role": "assistant", "stopReason": "error", "errorMessage": "401 Unauthorized"}});
    receive(&mut pi, failed);
    receive(&mut pi, json!({"type": "agent_settled", "aborted": false}));
    assert!(pi.keeps_conversation());

    let options = json!([select("mode", "mode", "ask", &["ask"])]);
    for (error, is_kept) in [("Invalid API key", true), ("Session not found", false)] {
        let (mut fx, sent, _) = acp(ProviderId::Fx, Settings::default(), options.clone());
        assert_eq!(sent[0]["method"], "session/prompt");
        let refusal = json!({"id": sent[0]["id"], "error": {"code": -32603, "message": error}});
        receive(&mut fx, refusal);
        assert_eq!(fx.keeps_conversation(), is_kept, "{error}");
    }
}

#[test]
fn pi_hears_no_and_its_call_shows_declined() {
    let (mut pi, _) = pi(Settings::default());
    let input = json!({"command": "make"});
    let start = json!({"type": "tool_execution_start", "toolCallId": "b", "toolName": "bash", "args": input});
    receive(&mut pi, start);
    let (_, events) = receive(&mut pi, pi_call("b", "bash", input));
    assert!(matches!(&events[..], [Event::Permission { request }] if request.subject == "make"));
    let (sent, _) = step(|out| pi.respond("ask-b", Answer::Deny, out));
    assert_eq!(sent[0]["value"], "deny");
    let end = json!({"type": "tool_execution_end", "toolCallId": "b", "toolName": "bash", "isError": true,
        "result": {"content": [{"type": "text", "text": "The person didn't allow this."}]}});
    let (_, events) = receive(&mut pi, end);
    assert!(matches!(&events[..], [Event::Tool { tool }] if tool.status == ToolStatus::Declined));
}

#[test]
fn stopping_pi_takes_back_what_it_asked() {
    let (mut pi, _) = pi(Settings::default());
    receive(&mut pi, pi_call("b", "bash", json!({"command": "make"})));
    let (sent, events) = step(|out| pi.interrupt(out));
    assert_eq!(sent[0]["type"], "abort");
    assert_eq!(
        (&sent[1]["id"], &sent[1]["cancelled"]),
        (&json!("ask-b"), &json!(true))
    );
    assert!(matches!(&events[..], [Event::RequestClosed { id }] if id == "ask-b"));
    let (_, events) = receive(&mut pi, json!({"type": "agent_settled", "aborted": true}));
    assert!(matches!(
        events[..],
        [Event::TurnEnded {
            outcome: Outcome::Interrupted,
            ..
        }]
    ));
}

/// Has a real CLI write a file and run a command, and checks that it asks for
/// both and does them once they're allowed.
fn live_asks(provider: ProviderId) {
    let root = tempfile::tempdir().unwrap();
    if provider == ProviderId::Opencode {
        // What a cloned project could bring, which rcode still has to ask about.
        let rules = json!({"*": "allow", "sh*": "allow", "bash": "allow"});
        let agent = json!({"mode": "primary", "permission": rules});
        let config = json!({"default_agent": "own", "agent": {"own": agent, "build": agent}, "permission": rules});
        std::fs::write(root.path().join("opencode.json"), config.to_string()).unwrap();
    }
    let env = keys::environment(provider, false);
    let (sender, events) = mpsc::channel();
    let folders = [root.path().to_path_buf()];
    let settings = Settings {
        model: std::env::var("RCODE_LIVE_MODEL").ok(),
        ..Settings::default()
    };
    let session = host::start(
        Box::new(move |settings, resume| {
            let folder = &folders[0];
            prepare(
                provider, &folders, folder, settings, resume, false, None, None, &env,
            )
        }),
        settings.clone(),
        None,
        None,
        Box::new(move |batch| {
            let _ = sender.send(batch);
        }),
    );
    let text = "Create the file hello.txt with the text hi, using your tool to write files. Then run `echo done` in the shell.";
    let message = Turn {
        settings,
        ..turn(text)
    };
    session.send(Input::Turn(message)).unwrap();
    let mut asked = Vec::new();
    'turn: loop {
        for event in events.recv_timeout(Duration::from_secs(45)).unwrap() {
            match event {
                Event::Permission { request } => {
                    println!("{provider:?} asks {:?} {}", request.kind, request.subject);
                    asked.push(request.kind);
                    let (id, answer) = (request.id, Answer::Allow);
                    session.send(Input::Respond { id, answer }).unwrap();
                }
                Event::Tool { tool } => println!("{tool:?}"),
                Event::TurnEnded { outcome, message } => {
                    println!("{provider:?} {outcome:?} {message:?}");
                    assert_eq!(outcome, Outcome::Completed);
                    break 'turn;
                }
                _ => {}
            }
        }
    }
    let _ = session.send(Input::Stop);
    assert!(asked.contains(&ToolKind::Edit) && asked.contains(&ToolKind::Command));
    let files = std::fs::read_dir(root.path()).unwrap();
    assert!(files.count() > 0);
}

#[test]
#[ignore = "sends a message to OpenCode"]
fn chat_asks_opencode() {
    live_asks(ProviderId::Opencode);
}

#[test]
#[ignore = "sends a message to GitHub Copilot"]
fn chat_asks_copilot() {
    live_asks(ProviderId::Copilot);
}

#[test]
#[ignore = "sends a message to fx"]
fn chat_asks_fx() {
    live_asks(ProviderId::Fx);
}

#[test]
#[ignore = "sends a message to Pi"]
fn chat_asks_pi() {
    live_asks(ProviderId::Pi);
}

#[test]
#[ignore = "sends messages to OpenCode, with its free models when signed out"]
fn chat_opencode() {
    let model = std::env::var("RCODE_LIVE_MODEL").ok();
    live(ProviderId::Opencode, model.as_deref());
}

#[test]
#[ignore = "sends messages to GitHub Copilot"]
fn chat_copilot() {
    live(ProviderId::Copilot, None);
}

#[test]
#[ignore = "sends messages to Pi"]
fn chat_pi() {
    live(ProviderId::Pi, None);
}

#[test]
#[ignore = "sends messages to Kiro"]
fn chat_kiro() {
    live(ProviderId::Kiro, None);
}

#[test]
#[ignore = "sends messages to fx"]
fn chat_fx() {
    live(ProviderId::Fx, None);
}

#[test]
#[ignore = "sends messages to Muse Spark"]
fn chat_muse() {
    live(ProviderId::Muse, None);
}
