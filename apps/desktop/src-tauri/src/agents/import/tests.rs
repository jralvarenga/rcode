use super::{
    super::{PROVIDERS, sessions::replay::Step},
    *,
};
use serde_json::json;
use std::fs;

const ID: &str = "0199a213-81c0-7800-8aa1-bbab2a035a53";

struct Home(tempfile::TempDir);

impl Home {
    fn new() -> Self {
        Self(tempfile::tempdir().unwrap())
    }

    fn env(&self) -> Environment {
        Environment::fixture(self.0.path())
    }

    fn write(&self, path: &str, text: &str) {
        let path = self.0.path().join(path);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
    }

    /// A folder to work in.
    fn folder(&self, name: &str) -> String {
        let path = self.0.path().join(name);
        fs::create_dir_all(&path).unwrap();
        path.to_string_lossy().into_owned()
    }
}

fn prompts(transcript: &Transcript) -> Vec<&str> {
    transcript
        .steps
        .iter()
        .filter_map(|step| match step {
            Step::Prompt { text, .. } => Some(text.as_str()),
            Step::Event { .. } => None,
        })
        .collect()
}

#[test]
fn no_provider_fails_without_its_cli() {
    let home = Home::new();
    for provider in &PROVIDERS {
        let found = list(provider.id, &home.env()).unwrap();
        assert!(found.sessions.is_empty(), "{:?}", provider.id);
    }
}

#[test]
fn an_id_never_leaves_its_folder() {
    let home = Home::new();
    for provider in &PROVIDERS {
        for id in ["../secret", "--help", "", "a/b"] {
            assert!(read(provider.id, &home.env(), id, "/").is_err());
        }
    }
}

#[test]
fn lists_and_reads_claude_conversations() {
    let home = Home::new();
    let folder = home.folder("work");
    let user = |text: &str| {
        serde_json::json!({"type": "user", "cwd": folder, "gitBranch": "main", "message": {"content": text}}).to_string()
    };
    home.write(
        ".claude/projects/work/one.jsonl",
        &[
            user("<local-command-stdout>x</local-command-stdout>"),
            user("Fix it\nplease"),
            r#"{"type":"ai-title","aiTitle":"Fix the build"}"#.into(),
            "{\"type\":\"us".into(),
        ]
        .join("\n"),
    );
    home.write(".claude/projects/work/two.jsonl", &user("Look"));
    home.write(
        ".claude/projects/work/gone.jsonl",
        &user("Look").replace(&folder, "/not/there"),
    );
    home.write(
        ".claude/projects/work/program.jsonl",
        &user("Look").replacen('{', "{\"entrypoint\":\"sdk-cli\",", 1),
    );
    home.write(".claude/projects/work/one/subagents/a.jsonl", &user("In"));
    let found = list(ProviderId::Claude, &home.env()).unwrap();
    assert_eq!(found.missing, 1);
    let mut titles: Vec<_> = found
        .sessions
        .iter()
        .map(|session| (session.id.as_str(), session.title.as_deref().unwrap()))
        .collect();
    titles.sort_unstable();
    assert_eq!(titles, [("one", "Fix the build"), ("two", "Look")]);
    assert_eq!(found.sessions[0].branch.as_deref(), Some("main"));
    let transcript = read(ProviderId::Claude, &home.env(), "one", &folder).unwrap();
    assert_eq!(prompts(&transcript), ["Fix it\nplease"]);
    // One whose first message was edited.
    let linked =
        |text: &str, id: &str| user(text).replacen('{', &format!("{{\"uuid\":\"{id}\","), 1);
    home.write(
        ".claude/projects/work/edited.jsonl",
        &[linked("Frist", "a"), linked("First", "b")].join("\n"),
    );
    let transcript = read(ProviderId::Claude, &home.env(), "edited", &folder).unwrap();
    assert_eq!(prompts(&transcript), ["First"]);
}

fn codex_file(folder: &str, extra: &str, messages: &[&str]) -> String {
    let mut lines = vec![format!(
        r#"{{"type":"session_meta","payload":{{"id":"{ID}","cwd":"{folder}","git":{{"branch":"dev"}}{extra}}}}}"#
    )];
    lines.extend(messages.iter().map(|text| {
        format!(r#"{{"type":"event_msg","payload":{{"type":"user_message","message":"{text}"}}}}"#)
    }));
    lines.join("\n") + "\n"
}

#[test]
fn lists_and_reads_codex_conversations() {
    let home = Home::new();
    let folder = home.folder("work");
    let old = codex_file(&folder, "", &["One", "Two"]);
    let day = ".codex/sessions/2026/01/02";
    let other = ID.replace("0199", "0200");
    home.write(
        &format!("{day}/rollout-2026-01-02T00-00-00-{ID}.jsonl"),
        &old,
    );
    home.write(
        &format!("{day}/rollout-2026-01-02T00-00-01-{other}.jsonl"),
        &codex_file(&folder, r#","source":{"subagent":"review"}"#, &["In"]),
    );
    let found = list(ProviderId::Openai, &home.env()).unwrap();
    assert_eq!(found.sessions.len(), 1);
    assert_eq!(found.sessions[0].title.as_deref(), Some("One"));
    assert_eq!(found.sessions[0].branch.as_deref(), Some("dev"));
    home.write(
        ".codex/session_index.jsonl",
        &format!(
            "{{\"id\":\"{ID}\",\"thread_name\":\"A\"}}\n{{\"id\":\"{ID}\",\"thread_name\":\"B\"}}\n"
        ),
    );
    let found = list(ProviderId::Openai, &home.env()).unwrap();
    assert_eq!(found.sessions[0].title.as_deref(), Some("B"));
    let transcript = read(ProviderId::Openai, &home.env(), ID, &folder).unwrap();
    assert_eq!(prompts(&transcript), ["One", "Two"]);
}

#[test]
fn a_codex_conversation_keeps_what_it_had_before_going_back() {
    let home = Home::new();
    let folder = home.folder("work");
    let (second, third) = (ID.replace("0199", "0201"), ID.replace("0199", "0202"));
    let base = |rollout: &str, kept: &str| {
        format!(
            r#","history_base":{{"thread_id":"{rollout}","end_byte_offset":{}}}"#,
            kept.len()
        )
    };
    // The first file has the conversation's own id, and can be archived.
    let kept = codex_file(&folder, "", &["One"]);
    let first = codex_file(&folder, "", &["One", "Two"]);
    let day = ".codex/sessions/2026/01/02";
    home.write(
        &format!(".codex/archived_sessions/rollout-2026-01-02T00-00-00-{ID}.jsonl"),
        &first,
    );
    let after_one = codex_file(&folder, &base(ID, &kept), &["Three"]);
    let path = format!("{day}/rollout-2026-01-02T00-00-01-{ID}_{second}.jsonl");
    home.write(
        &path,
        &codex_file(&folder, &base(ID, &kept), &["Three", "Four"]),
    );
    let told = || {
        let transcript = read(ProviderId::Openai, &home.env(), ID, &folder).unwrap();
        prompts(&transcript).join(" ")
    };
    assert_eq!(told(), "One Three Four");
    home.write(
        &format!("{day}/rollout-2026-01-02T00-00-02-{ID}_{third}.jsonl"),
        &codex_file(&folder, &base(&second, &after_one), &["Five"]),
    );
    assert_eq!(told(), "One Three Five");
    let found = list(ProviderId::Openai, &home.env()).unwrap();
    assert_eq!(found.sessions.len(), 1);
    assert_eq!(found.sessions[0].title.as_deref(), Some("One"));
    // Without a part of its start, only its own messages are left.
    fs::remove_file(home.0.path().join(path)).unwrap();
    assert_eq!(told(), "Five");
}

#[test]
fn reads_a_compressed_codex_conversation() {
    let home = Home::new();
    let folder = home.folder("work");
    let compressed = ruzstd::encoding::compress_to_vec(
        codex_file(&folder, "", &["One"]).as_bytes(),
        ruzstd::encoding::CompressionLevel::Uncompressed,
    );
    let path = home
        .0
        .path()
        .join(format!(".codex/sessions/rollout-a-{ID}.jsonl.zst"));
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, compressed).unwrap();
    let transcript = read(ProviderId::Openai, &home.env(), ID, &folder).unwrap();
    assert_eq!(prompts(&transcript), ["One"]);
}

#[test]
fn lists_and_reads_gemini_conversations() {
    let home = Home::new();
    let folder = home.folder("work");
    home.write(".gemini/tmp/work/.project_root", &folder);
    let lines = [
        r#"{"sessionId":"s1","kind":"main"}"#,
        r#"{"id":"0","type":"user","content":"<session_context>\nx"}"#,
        r#"{"id":"1","type":"user","content":[{"text":"Fix it"}]}"#,
        r#"{"id":"2","type":"gemini","content":"","model":"gemini-4-neon"}"#,
        r#"{"$patch":{"id":"2","content":"Done.","toolCalls":[{"id":"t","name":"replace","args":{"file_path":"/a.ts"},"status":"success","resultDisplay":{"fileName":"a.ts","originalContent":"a","newContent":"b"}}]}}"#,
        r#"{"id":"3","type":"user","content":"Wrong"}"#,
        r#"{"$rewindTo":"3"}"#,
        r#"{"id":"4","type":"user","content":"Thanks"}"#,
        r#"{"$set":{"summary":"A small fix"}}"#,
    ];
    home.write(".gemini/tmp/work/chats/session-a.jsonl", &lines.join("\n"));
    home.write(
        ".gemini/tmp/work/chats/session-b.jsonl",
        "{\"sessionId\":\"s2\",\"kind\":\"subagent\"}\n{\"id\":\"1\",\"type\":\"user\",\"content\":\"In\"}",
    );
    home.write(
        ".gemini/tmp/work/chats/session-c.json",
        r#"{"sessionId":"s3","messages":[{"id":"1","type":"user","content":"Old"}]}"#,
    );
    let found = list(ProviderId::Gemini, &home.env()).unwrap();
    let mut titles: Vec<_> = found
        .sessions
        .iter()
        .map(|session| (session.id.as_str(), session.title.as_deref().unwrap()))
        .collect();
    titles.sort_unstable();
    assert_eq!(titles, [("s1", "A small fix"), ("s3", "Old")]);
    let transcript = read(ProviderId::Gemini, &home.env(), "s1", &folder).unwrap();
    assert_eq!(prompts(&transcript), ["Fix it", "Thanks"]);
    assert_eq!(transcript.model.as_deref(), Some("gemini-4-neon"));
    assert!(transcript.steps.iter().any(|step| {
        serde_json::to_value(step).unwrap()["event"]["tool"]["diffs"][0]["path"] == "/a.ts"
    }));
}

#[test]
fn lists_and_reads_pi_conversations() {
    let home = Home::new();
    let folder = home.folder("work");
    let header = |id: &str| json!({"type": "session", "version": 3, "id": id, "cwd": folder});
    let message = |id: &str, parent: Option<&str>, message: Value| json!({"type": "message", "id": id, "parentId": parent, "message": message});
    let user = |text: &str| json!({"role": "user", "content": [{"type": "text", "text": text}], "timestamp": 5});
    let lines = [
        header("s1"),
        message("0", None, json!({"role": "system", "content": "You are"})),
        message("1", Some("0"), user("Fix it")),
        message(
            "2",
            Some("1"),
            json!({"role": "assistant", "provider": "mock", "model": "large", "content": [
                {"type": "thinking", "thinking": "Hm"},
                {"type": "toolCall", "id": "a", "name": "edit", "arguments": {"path": "/a.ts", "edits": [{"oldText": "a", "newText": "b"}]}},
                {"type": "toolCall", "id": "b", "name": "bash", "arguments": {"command": "ls"}},
                {"type": "toolCall", "id": "c", "name": "edit", "arguments": {"path": "/b.ts", "oldText": "a", "newText": "b"}},
            ]}),
        ),
        message(
            "3",
            Some("2"),
            json!({"role": "toolResult", "toolCallId": "a", "content": [], "isError": false}),
        ),
        message(
            "4",
            Some("3"),
            json!({"role": "toolResult", "toolCallId": "b", "content": [{"type": "text", "text": "no"}], "isError": true}),
        ),
        message("5", Some("4"), user("Left behind")),
        message("6", Some("4"), user("Thanks")),
        json!({"type": "session_info", "id": "7", "parentId": "6", "name": "A small fix"}),
    ];
    let lines: Vec<_> = lines.iter().map(Value::to_string).collect();
    home.write(".pi/agent/sessions/--work--/1_s1.jsonl", &lines.join("\n"));
    // One from before there were branches, and one nobody wrote in.
    let old = json!({"type": "message", "message": {"role": "user", "content": "Old"}});
    home.write(
        ".pi/agent/sessions/--work--/2_s2.jsonl",
        &format!("{}\n{old}", header("s2")),
    );
    home.write(
        ".pi/agent/sessions/--work--/3_s3.jsonl",
        &header("s3").to_string(),
    );
    let found = list(ProviderId::Pi, &home.env()).unwrap();
    let mut titles: Vec<_> = found
        .sessions
        .iter()
        .map(|session| (session.id.as_str(), session.title.as_deref().unwrap()))
        .collect();
    titles.sort_unstable();
    assert_eq!(titles, [("s1", "A small fix"), ("s2", "Old")]);
    let transcript = read(ProviderId::Pi, &home.env(), "s1", &folder).unwrap();
    assert_eq!(prompts(&transcript), ["Fix it", "Thanks"]);
    assert_eq!(transcript.model.as_deref(), Some("mock/large"));
    let tools: Vec<_> = transcript
        .steps
        .iter()
        .map(|step| serde_json::to_value(step).unwrap()["event"]["tool"].clone())
        .filter(Value::is_object)
        .collect();
    assert_eq!(tools[0]["diffs"][0]["path"], "/a.ts");
    assert_eq!(tools[1]["kind"], "command");
    assert_eq!(tools[1]["status"], "failed");
    assert_eq!(tools[2]["diffs"][0]["path"], "/b.ts");
    assert_eq!(tools[2]["diffs"][0]["lines"], tools[0]["diffs"][0]["lines"]);
}

/// A CLI that answers like one that has two pages of conversations.
#[cfg(unix)]
#[test]
fn lists_and_reads_over_acp() {
    use std::os::unix::fs::PermissionsExt;
    let home = Home::new();
    let folder = home.folder("work");
    let script = r#"#!/bin/sh
while read -r line; do
  case "$line" in
    *'"initialize"'*) echo '{"jsonrpc":"2.0","id":1,"result":{"agentCapabilities":{"loadSession":true,"sessionCapabilities":{"list":{}}}}}' ;;
    *'"cursor"'*) echo '{"jsonrpc":"2.0","id":3,"result":{"sessions":[{"sessionId":"b","cwd":"FOLDER"}]}}' ;;
    *'"session/list"'*) echo '{"jsonrpc":"2.0","id":2,"result":{"nextCursor":"n","sessions":[{"sessionId":"a","cwd":"FOLDER","title":"First","updatedAt":"2026-01-01T00:00:00Z"}]}}' ;;
    *'"session/load"'*)
      echo '{"jsonrpc":"2.0","method":"session/update","params":{"update":{"sessionUpdate":"user_message_chunk","content":{"type":"text","text":"Hi"}}}}'
      echo '{"jsonrpc":"2.0","id":2,"result":{}}' ;;
  esac
done
"#;
    home.write("agy", &script.replace("FOLDER", &folder));
    let binary = home.0.path().join("agy");
    fs::set_permissions(binary, fs::Permissions::from_mode(0o755)).unwrap();
    let found = list(ProviderId::Antigravity, &home.env()).unwrap();
    assert_eq!(found.state, State::Ready);
    let ids: Vec<_> = found.sessions.iter().map(|item| item.id.as_str()).collect();
    assert_eq!(ids, ["a", "b"]);
    assert_eq!(found.sessions[0].title.as_deref(), Some("First"));
    let transcript = read(ProviderId::Antigravity, &home.env(), "a", &folder).unwrap();
    assert_eq!(prompts(&transcript), ["Hi"]);
}

#[cfg(unix)]
#[test]
fn an_account_that_isnt_signed_in_isnt_an_error() {
    use std::os::unix::fs::PermissionsExt;
    let home = Home::new();
    let script = r#"#!/bin/sh
read -r line
echo '{"jsonrpc":"2.0","id":1,"result":{"agentCapabilities":{"loadSession":true,"sessionCapabilities":{"list":{}}}}}'
read -r line
echo '{"jsonrpc":"2.0","id":2,"error":{"code":-32000,"message":"Authentication required"}}'
read -r line
"#;
    home.write("agy", script);
    let binary = home.0.path().join("agy");
    fs::set_permissions(binary, fs::Permissions::from_mode(0o755)).unwrap();
    let found = list(ProviderId::Antigravity, &home.env()).unwrap();
    assert_eq!(found.state, State::SignedOut);
}

#[test]
fn a_worktree_belongs_to_the_project_it_came_from() {
    let home = Home::new();
    let project = home.folder("work/app");
    let tree = home.folder("trees/a/app");
    home.folder("work/.git/worktrees/a");
    let git = home.0.path().join("work/.git/worktrees/a");
    home.write("trees/a/.git", &format!("gitdir: {}\n", git.display()));
    assert_eq!(project_of(&tree), (project.clone(), Some(tree)));
    assert_eq!(project_of(&project), (project.clone(), None));
    assert_eq!(project_of("/not/there"), ("/not/there".into(), None));
}

#[test]
fn what_rcode_started_isnt_offered() {
    let home = Home::new();
    let file = home.0.path().join("own");
    assert!(read_own(&file).is_empty());
    note_own(&file, "a");
    note_own(&file, "b");
    let mut found = Sessions::found(
        ["a", "b", "c"]
            .map(|id| Session::new(id.into(), &home.folder("work"), 0))
            .into(),
    );
    // One a chat still goes on with is shown as that chat.
    let owners = HashMap::from([("b".into(), "chat".into())]);
    found.own(&owners, &read_own(&file));
    let left: Vec<_> = found
        .sessions
        .iter()
        .map(|session| (session.id.as_str(), session.chat_id.as_deref()))
        .collect();
    assert_eq!(left, [("b", Some("chat")), ("c", None)]);
}

/// Reads what this computer has, and prints only counts.
#[test]
#[ignore = "reads the conversations on this computer"]
fn live_conversations_are_read() {
    let env = crate::cli::environment::get(false);
    for provider in &PROVIDERS {
        let started = std::time::Instant::now();
        let found = list(provider.id, &env);
        let elapsed = started.elapsed();
        let Ok(found) = found else {
            println!("{:?}: failed in {elapsed:?}", provider.id);
            continue;
        };
        println!(
            "{:?}: {:?}, {} found and {} missing in {elapsed:?}",
            provider.id,
            found.state,
            found.sessions.len(),
            found.missing
        );
        let started = std::time::Instant::now();
        let (mut empty, mut largest, mut failed) = (0, 0, 0);
        for session in found.sessions.iter().take(40) {
            match read(provider.id, &env, &session.id, session.cwd()) {
                Ok(transcript) => {
                    empty += usize::from(prompts(&transcript).is_empty());
                    let size = serde_json::to_vec(&transcript).unwrap().len();
                    largest = largest.max(size);
                }
                Err(_) => failed += 1,
            }
        }
        println!(
            "  read up to 40 in {:?}: {empty} empty, {failed} failed, largest {largest} bytes",
            started.elapsed()
        );
    }
}
