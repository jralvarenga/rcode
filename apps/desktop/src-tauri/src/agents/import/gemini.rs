//! Gemini CLI keeps a file per conversation in a temporary folder per project.
//! Its messages are told as the ACP updates it sends when it loads them.
use super::{Environment, Session, each, entries, modified, records, title_of};
use crate::agents::sessions::{acp::replay::replay, replay::Transcript};
use serde_json::{Map, Value, json};
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
};

/// The files, with the folder each one worked in.
fn files(env: &Environment) -> Vec<(PathBuf, String)> {
    let home = env.data_home("GEMINI_CLI_HOME", "");
    entries(&home.join(".gemini/tmp"))
        .iter()
        .filter_map(|project| {
            let folder = fs::read_to_string(project.join(".project_root")).ok()?;
            Some((project, folder.trim().to_owned()))
        })
        .flat_map(|(project, folder)| {
            entries(&project.join("chats"))
                .into_iter()
                .filter(|path| {
                    let name = path.file_name().and_then(|name| name.to_str());
                    name.is_some_and(|name| {
                        name.starts_with("session-")
                            && (name.ends_with(".jsonl") || name.ends_with(".json"))
                    })
                })
                .map(move |path| (path, folder.clone()))
        })
        .collect()
}

pub fn list(env: &Environment) -> Vec<Session> {
    let sessions = each(&files(env), |(path, folder)| {
        let chat = Chat::open(path)?;
        let first = chat.messages.iter().find_map(prompt)?;
        let mut session = Session::new(chat.id()?, folder, modified(path));
        let summary = chat.about["summary"].as_str().and_then(title_of);
        session.title = summary.or_else(|| title_of(&first));
        Some(session)
    });
    // Resuming one can start another file for it.
    let mut latest: HashMap<String, Session> = HashMap::new();
    for session in sessions {
        match latest.get(&session.id) {
            Some(other) if other.updated_at >= session.updated_at => {}
            _ => {
                latest.insert(session.id.clone(), session);
            }
        }
    }
    latest.into_values().collect()
}

pub fn read(env: &Environment, session: &str) -> Option<Transcript> {
    let mut files = files(env);
    files.sort_by_key(|(path, _)| std::cmp::Reverse(modified(path)));
    let chat = files
        .iter()
        .filter_map(|(path, _)| Chat::open(path))
        .find(|chat| chat.id().as_deref() == Some(session))?;
    let model = chat
        .messages
        .iter()
        .rev()
        .find_map(|message| message["model"].as_str())
        .map(str::to_owned);
    let updates: Vec<_> = chat.messages.iter().flat_map(updates).collect();
    let mut transcript = replay(updates.into_iter());
    transcript.model = model;
    Some(transcript)
}

/// What a file says once every change in it is made.
struct Chat {
    about: Value,
    messages: Vec<Value>,
}

impl Chat {
    fn open(path: &Path) -> Option<Self> {
        let mut chat = Self {
            about: Value::Object(Map::new()),
            messages: Vec::new(),
        };
        if path
            .extension()
            .is_some_and(|extension| extension == "json")
        {
            chat.set(&serde_json::from_slice(&fs::read(path).ok()?).ok()?);
        } else {
            for record in records(path, u64::MAX)? {
                chat.apply(&record);
            }
        }
        (chat.about["kind"] != "subagent").then_some(chat)
    }

    fn id(&self) -> Option<String> {
        Some(self.about["sessionId"].as_str()?.to_owned())
    }

    fn set(&mut self, fields: &Value) {
        let Some(fields) = fields.as_object() else {
            return;
        };
        for (key, value) in fields {
            if key == "messages" {
                self.messages = value.as_array().cloned().unwrap_or_default();
            } else {
                self.about[key] = value.clone();
            }
        }
    }

    fn position(&self, id: &Value) -> Option<usize> {
        self.messages
            .iter()
            .position(|message| message["id"] == *id)
    }

    fn apply(&mut self, record: &Value) {
        if let Some(fields) = record.get("$set") {
            self.set(fields);
        } else if let Some(id) = record.get("$rewindTo") {
            // That one goes too, and all of them when it isn't there.
            self.messages
                .truncate(self.position(id).unwrap_or_default());
        } else if let Some(patch) = record.get("$patch") {
            self.patch(patch);
        } else if record["id"].is_string() && record["type"].is_string() {
            match self.position(&record["id"]) {
                Some(index) => self.messages[index] = record.clone(),
                None => self.messages.push(record.clone()),
            }
        } else if record["sessionId"].is_string() {
            self.set(record);
        }
    }

    fn patch(&mut self, patch: &Value) {
        let list = |key: &str| patch[key].as_array().map_or(&[][..], Vec::as_slice);
        for change in std::iter::once(patch).chain(list("updates")) {
            let (Some(index), Some(fields)) = (
                change["id"]
                    .is_string()
                    .then(|| self.position(&change["id"]))
                    .flatten(),
                change.as_object(),
            ) else {
                continue;
            };
            for (key, value) in fields {
                if !matches!(key.as_str(), "updates" | "removeIds" | "orderIds") {
                    self.messages[index][key] = value.clone();
                }
            }
        }
        let removed = list("removeIds");
        self.messages
            .retain(|message| !removed.contains(&message["id"]));
        // The ones it names go last, in that order.
        let order = list("orderIds");
        self.messages.sort_by_key(|message| {
            order
                .iter()
                .position(|id| *id == message["id"])
                .map_or(0, |index| index + 1)
        });
    }
}

/// The text of a message, which is plain or comes in parts.
fn text_of(content: &Value) -> String {
    match content {
        Value::String(text) => text.clone(),
        Value::Array(parts) => parts.iter().map(text_of).collect::<Vec<_>>().join(""),
        part => part["text"].as_str().unwrap_or_default().to_owned(),
    }
}

/// What the person wrote, as they saw it.
fn prompt(message: &Value) -> Option<String> {
    if message["type"] != "user" {
        return None;
    }
    let shown = text_of(&message["displayContent"]);
    let text = if shown.trim().is_empty() {
        text_of(&message["content"])
    } else {
        shown
    };
    let text = text.trim();
    // It starts with what the CLI tells the model about the folder.
    (!text.is_empty() && !text.starts_with("<session_context>")).then(|| text.to_owned())
}

/// A message as the updates Gemini CLI sends for it over ACP.
fn updates(message: &Value) -> Vec<(Option<i64>, Value)> {
    let at = message["timestamp"]
        .as_str()
        .and_then(|time| chrono::DateTime::parse_from_rfc3339(time).ok())
        .map(|time| time.timestamp_millis());
    let chunk = |kind: &str, text: &str| json!({"sessionUpdate": kind, "content": {"type": "text", "text": text}});
    let mut updates = Vec::new();
    if let Some(text) = prompt(message) {
        updates.push(chunk("user_message_chunk", &text));
    }
    if message["type"] == "gemini" {
        let list = |key: &str| message[key].as_array().map_or(&[][..], Vec::as_slice);
        for thought in list("thoughts") {
            let subject = thought["subject"].as_str().unwrap_or_default();
            let description = thought["description"].as_str().unwrap_or_default();
            updates.push(chunk(
                "agent_thought_chunk",
                &format!("**{subject}**\n{description}\n\n"),
            ));
        }
        let text = text_of(&message["content"]);
        if !text.trim().is_empty() {
            updates.push(chunk("agent_message_chunk", &text));
        }
        updates.extend(list("toolCalls").iter().map(tool));
    }
    updates.into_iter().map(|update| (at, update)).collect()
}

fn tool(call: &Value) -> Value {
    let name = call["name"].as_str().unwrap_or_default();
    let kind = match name {
        "run_shell_command" => "execute",
        "replace" | "write_file" => "edit",
        "read_file" | "read_many_files" | "list_directory" => "read",
        "grep_search" | "search_file_content" | "glob" => "search",
        "google_web_search" | "web_fetch" => "fetch",
        _ => "other",
    };
    let shown = &call["resultDisplay"];
    let content = if let Some(text) = shown.as_str() {
        json!([{"type": "content", "content": {"type": "text", "text": text}}])
    } else if shown["fileName"].is_string() {
        json!([{
            "type": "diff",
            "path": shown["filePath"].as_str().or(call["args"]["file_path"].as_str()).or(shown["fileName"].as_str()),
            "oldText": shown["originalContent"],
            "newText": shown["newContent"],
        }])
    } else {
        json!([])
    };
    json!({
        "sessionUpdate": "tool_call",
        "toolCallId": call["id"],
        "title": call["description"].as_str().or(call["displayName"].as_str()).unwrap_or(name),
        "kind": kind,
        "status": if call["status"] == "success" { "completed" } else { "failed" },
        "rawInput": call["args"],
        "content": content,
    })
}
