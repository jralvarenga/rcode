//! Pi keeps a file per conversation, in a folder per project. Its entries form
//! a tree, since going back starts a branch in the same file. They're told as
//! ACP updates, so they read like the other CLIs' ones.
use super::{Environment, Session, each, entries, modified, records, title_of};
use crate::agents::sessions::{acp::replay::replay, replay::Transcript};
use serde_json::{Value, json};
use std::{
    collections::{HashMap, HashSet},
    path::{Path, PathBuf},
};

fn files(env: &Environment) -> Vec<PathBuf> {
    let agent = env.data_home("PI_CODING_AGENT_DIR", ".pi/agent");
    let sessions = match env.var("PI_CODING_AGENT_SESSION_DIR") {
        Some(_) => env.data_home("PI_CODING_AGENT_SESSION_DIR", ""),
        None => agent.join("sessions"),
    };
    let is_session = |path: &PathBuf| path.extension().is_some_and(|name| name == "jsonl");
    // A folder of the person's own has no folder per project in it.
    let (mut files, folders): (Vec<_>, Vec<_>) =
        entries(&sessions).into_iter().partition(is_session);
    files.extend(
        folders
            .iter()
            .flat_map(|folder| entries(folder))
            .filter(is_session),
    );
    files
}

pub fn list(env: &Environment) -> Vec<Session> {
    each(&files(env), |path| {
        let chat = Chat::open(path)?;
        let first = chat.entries.iter().find_map(prompt)?;
        let folder = chat.about["cwd"].as_str()?;
        let mut session = Session::new(chat.id()?.to_owned(), folder, modified(path));
        let name = chat
            .entries
            .iter()
            .rev()
            .find(|entry| entry["type"] == "session_info")
            .and_then(|entry| title_of(entry["name"].as_str()?));
        session.title = name.or_else(|| title_of(&first));
        Some(session)
    })
}

pub fn read(env: &Environment, session: &str) -> Option<Transcript> {
    let chat = files(env)
        .iter()
        // The id ends the file's name, so the others don't have to be read.
        .filter(|path| {
            let name = path.file_stem().and_then(|name| name.to_str());
            name.is_some_and(|name| name.ends_with(session))
        })
        .filter_map(|path| Chat::open(path))
        .find(|chat| chat.id() == Some(session))?;
    let messages: Vec<_> = chat
        .entries
        .iter()
        .filter(|entry| entry["type"] == "message")
        .collect();
    let results: HashMap<_, _> = messages
        .iter()
        .map(|entry| &entry["message"])
        .filter(|message| message["role"] == "toolResult")
        .filter_map(|message| Some((message["toolCallId"].as_str()?, message)))
        .collect();
    let model = messages.iter().rev().find_map(|entry| {
        let message = &entry["message"];
        let model = message["model"].as_str()?;
        // As rcode names Pi's models.
        Some(match message["provider"].as_str() {
            Some(provider) => format!("{provider}/{model}"),
            None => model.to_owned(),
        })
    });
    let updates: Vec<_> = messages
        .iter()
        .flat_map(|entry| updates(entry, &results))
        .collect();
    let mut transcript = replay(updates.into_iter());
    transcript.model = model;
    Some(transcript)
}

struct Chat {
    about: Value,
    /// The branch it was left on, the oldest first.
    entries: Vec<Value>,
}

impl Chat {
    fn open(path: &Path) -> Option<Self> {
        let mut records = records(path, u64::MAX)?;
        let about = records.next().filter(|about| about["type"] == "session")?;
        let mut entries: Vec<_> = records.collect();
        // The first version of these files had no branches.
        if entries.iter().all(|entry| entry["id"].is_string()) {
            let mut next = entries.last().map(|entry| entry["id"].clone());
            let parents: HashMap<_, _> = entries
                .iter()
                .filter_map(|entry| Some((entry["id"].as_str()?, &entry["parentId"])))
                .collect();
            let mut branch = HashSet::new();
            while let Some(id) = next.as_ref().and_then(Value::as_str) {
                // A file someone changed could lead back to itself.
                if !branch.insert(id.to_owned()) {
                    break;
                }
                next = parents.get(id).map(|parent| (*parent).clone());
            }
            entries.retain(|entry| entry["id"].as_str().is_some_and(|id| branch.contains(id)));
        }
        Some(Self { about, entries })
    }

    fn id(&self) -> Option<&str> {
        self.about["id"].as_str()
    }
}

/// The text of a message, which is plain or comes in blocks.
fn text_of(content: &Value) -> String {
    match content {
        Value::String(text) => text.clone(),
        Value::Array(blocks) => {
            let texts = blocks
                .iter()
                .filter_map(|block| match block["type"].as_str()? {
                    "text" => block["text"].as_str(),
                    "image" => Some("[Image]"),
                    _ => None,
                });
            texts.collect::<Vec<_>>().join("\n")
        }
        _ => String::new(),
    }
}

fn prompt(entry: &Value) -> Option<String> {
    let message = &entry["message"];
    let text = text_of(&message["content"]);
    let is_prompt = entry["type"] == "message" && message["role"] == "user";
    (is_prompt && !text.trim().is_empty()).then_some(text)
}

fn updates(entry: &Value, results: &HashMap<&str, &Value>) -> Vec<(Option<i64>, Value)> {
    let message = &entry["message"];
    let at = message["timestamp"].as_i64();
    let chunk = |kind: &str, text: &str| json!({"sessionUpdate": kind, "content": {"type": "text", "text": text}});
    let mut updates = Vec::new();
    if let Some(text) = prompt(entry) {
        updates.push(chunk("user_message_chunk", &text));
    } else if message["role"] == "assistant" {
        for block in message["content"].as_array().into_iter().flatten() {
            match block["type"].as_str() {
                Some("thinking") => {
                    let text = block["thinking"].as_str().unwrap_or_default();
                    updates.push(chunk("agent_thought_chunk", text));
                }
                Some("text") => {
                    let text = block["text"].as_str().unwrap_or_default();
                    updates.push(chunk("agent_message_chunk", text));
                }
                Some("toolCall") => updates.push(tool(block, results)),
                _ => {}
            }
        }
    }
    updates.into_iter().map(|update| (at, update)).collect()
}

fn tool(call: &Value, results: &HashMap<&str, &Value>) -> Value {
    let name = call["name"].as_str().unwrap_or_default();
    let input = &call["arguments"];
    let path = &input["path"];
    let (kind, title) = match name {
        "bash" => ("execute", &input["command"]),
        "write" | "edit" => ("edit", path),
        "read" => ("read", path),
        "grep" | "find" => ("search", &input["pattern"]),
        "ls" => ("search", path),
        _ => ("other", &Value::Null),
    };
    let result = call["id"].as_str().and_then(|id| results.get(id));
    let mut content = Vec::new();
    let diff = |old: &Value, new: &Value| json!({"type": "diff", "path": path, "oldText": old, "newText": new});
    if name == "write" {
        content.push(diff(&Value::Null, &input["content"]));
    }
    if name == "edit" {
        // Older versions made one change per call.
        let edits = input["edits"].as_array();
        for edit in edits.map_or(std::slice::from_ref(input), Vec::as_slice) {
            content.push(diff(&edit["oldText"], &edit["newText"]));
        }
    }
    if let Some(result) = result.filter(|_| kind != "edit") {
        let text = text_of(&result["content"]);
        content.push(json!({"type": "content", "content": {"type": "text", "text": text}}));
    }
    let is_done = result.is_some_and(|result| result["isError"] != true);
    json!({
        "sessionUpdate": "tool_call",
        "toolCallId": call["id"],
        "title": title.as_str().unwrap_or(name),
        "kind": kind,
        "status": if is_done { "completed" } else { "failed" },
        "rawInput": input,
        "content": content,
    })
}
