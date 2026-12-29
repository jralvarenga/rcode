//! Reads a conversation back from the rollout file Codex keeps of it. What
//! counts as something the person wrote follows T3 Code's session scanner.
// Copyright (c) 2026 T3 Tools Inc. SPDX-License-Identifier: MIT.
// See THIRD_PARTY_NOTICES.
use super::super::{
    diff::{Change, FileDiff},
    event::{Event, PlanStep, StepStatus, Tool, ToolKind, ToolStatus},
    replay::{Step, Transcript},
    text::{clean, string, with_input},
};
use super::{paths, without_shell};
use serde_json::Value;
use std::collections::HashMap;

const PATCH: &str = "*** Begin Patch";

/// What Codex writes ahead of a message by itself, as if the person had.
const PREAMBLE: &[&str] = &[
    "recommended_plugins",
    "environment_context",
    "user_instructions",
    "INSTRUCTIONS",
    "in-app-browser-context",
    "external_codex_apps_open_page",
    "image",
    "user_action",
    "turn_aborted",
    "subagent_notification",
    "skill",
];

/// A message without what Codex put ahead of it. Nothing is left of one it
/// wrote whole.
pub fn typed(text: &str) -> &str {
    let mut text = text.trim();
    loop {
        let rest = PREAMBLE
            .iter()
            .find_map(|tag| {
                let inside = text.strip_prefix('<')?.strip_prefix(tag)?;
                inside.starts_with(['>', ' ']).then_some(())?;
                Some(inside.split_once(&format!("</{tag}>"))?.1)
            })
            .or_else(|| {
                let after = text.strip_prefix("# AGENTS.md instructions")?;
                Some(after.split_once('\n').map_or("", |(_, rest)| rest))
            })
            .or_else(|| text.strip_prefix("## My request for Codex:"));
        let Some(rest) = rest else { return text };
        text = rest.trim_start();
    }
}

/// What the person wrote, as they did: a command run with `!` is saved in an
/// envelope with its output.
fn prompt(text: &str) -> Option<String> {
    let text = typed(text);
    if let Some(shell) = text.strip_prefix("<user_shell_command>") {
        let (_, command) = shell.split_once("<command>")?;
        let (command, _) = command.split_once("</command>")?;
        return Some(format!("!{}", command.trim()));
    }
    (!text.is_empty()).then(|| text.to_owned())
}

/// The text of a message, whose content comes in blocks.
fn text_of(content: &Value) -> String {
    if let Some(text) = content.as_str() {
        return text.to_owned();
    }
    let blocks = content.as_array().map_or(&[][..], Vec::as_slice);
    let texts: Vec<_> = blocks
        .iter()
        .filter_map(|block| block["text"].as_str())
        .collect();
    texts.join("\n")
}

/// When a record was written.
pub fn time(record: &Value) -> Option<i64> {
    let time = chrono::DateTime::parse_from_rfc3339(record["timestamp"].as_str()?).ok()?;
    Some(time.timestamp_millis())
}

/// What the person wrote in a record, and whether it's the copy meant to be
/// shown instead of the one meant for the model.
pub fn message(record: &Value) -> Option<(String, bool)> {
    let payload = &record["payload"];
    let (text, is_shown) = match (record["type"].as_str()?, payload["type"].as_str()?) {
        ("event_msg", "user_message") => (string(payload, "message")?, true),
        ("response_item", "message") if payload["role"] == "user" => {
            (text_of(&payload["content"]), false)
        }
        _ => return None,
    };
    Some((prompt(&text)?, is_shown))
}

#[derive(Default)]
struct Reader {
    transcript: Transcript,
    /// Calls that wait for their output.
    calls: HashMap<String, Tool>,
    /// Messages for the model since the agent last did something. They only
    /// count when no copy to be shown comes with them.
    unshown: Vec<(Option<i64>, String)>,
    has_shown: bool,
    count: usize,
}

impl Reader {
    fn events(&mut self, at: Option<i64>, events: impl IntoIterator<Item = Event>) {
        self.settle();
        self.transcript.events(at, events);
    }

    /// The agent goes on, so the person's messages so far are all there.
    fn settle(&mut self) {
        let unshown = std::mem::take(&mut self.unshown);
        if !std::mem::take(&mut self.has_shown) {
            for (at, text) in unshown {
                self.transcript.prompt(at, &text);
            }
        }
    }

    fn next_id(&mut self) -> String {
        self.count += 1;
        format!("item:{}", self.count)
    }

    fn read(&mut self, record: &Value) {
        let at = time(record);
        if let Some((text, is_shown)) = message(record) {
            if is_shown {
                self.has_shown = true;
                self.transcript.prompt(at, &text);
            } else {
                self.unshown.push((at, text));
            }
            return;
        }
        let payload = &record["payload"];
        match (record["type"].as_str(), payload["type"].as_str()) {
            (Some("turn_context"), _) => {
                self.transcript.model = string(payload, "model").or(self.transcript.model.take());
            }
            (Some("event_msg"), Some("turn_aborted")) => {
                self.settle();
                self.transcript.interrupted(at);
            }
            // The person went back, so those messages are gone.
            (Some("event_msg"), Some("thread_rolled_back")) => {
                self.settle();
                let count = payload["num_turns"].as_u64().unwrap_or_default();
                for _ in 0..count {
                    let steps = &mut self.transcript.steps;
                    let last = steps
                        .iter()
                        .rposition(|step| matches!(step, Step::Prompt { .. }));
                    let Some(last) = last else { break };
                    steps.truncate(last);
                }
            }
            (Some("event_msg"), Some("error")) => {
                if let Some(message) = string(payload, "message") {
                    self.events(at, [Event::Notice { message }]);
                }
            }
            (Some("response_item"), Some(kind)) => self.item(at, kind, payload),
            _ => {}
        }
    }

    fn item(&mut self, at: Option<i64>, kind: &str, item: &Value) {
        match kind {
            "message" if item["role"] == "assistant" => {
                let delta = text_of(&item["content"]);
                if !delta.trim().is_empty() {
                    let id = self.next_id();
                    self.events(at, [Event::Text { id, delta }]);
                }
            }
            "reasoning" => {
                let delta = text_of(&item["summary"]);
                if !delta.trim().is_empty() {
                    let id = self.next_id();
                    self.events(at, [Event::Thinking { id, delta }]);
                }
            }
            "function_call" | "custom_tool_call" | "local_shell_call" | "web_search_call" => {
                let Some(event) = self.call(kind, item) else {
                    return;
                };
                if let Event::Tool { tool } = &event
                    && tool.status == ToolStatus::Running
                {
                    self.calls.insert(tool.id.clone(), tool.clone());
                }
                self.events(at, [event]);
            }
            "function_call_output" | "custom_tool_call_output" => {
                let id = string(item, "call_id").unwrap_or_default();
                let Some(mut tool) = self.calls.remove(&id) else {
                    return;
                };
                let (output, has_failed) = output(&item["output"]);
                tool.status = if has_failed {
                    ToolStatus::Failed
                } else {
                    ToolStatus::Done
                };
                // What an edit prints is only that it worked.
                if tool.kind != ToolKind::Edit || has_failed {
                    tool.output = Some(clean(&output)).filter(|text| !text.is_empty());
                }
                self.events(at, [Event::Tool { tool }]);
            }
            _ => {}
        }
    }

    fn call(&mut self, kind: &str, item: &Value) -> Option<Event> {
        let id = string(item, "call_id").unwrap_or_else(|| self.next_id());
        let mut tool = Tool {
            id,
            ..Tool::default()
        };
        if kind == "web_search_call" {
            let action = &item["action"];
            tool.kind = ToolKind::Web;
            tool.status = ToolStatus::Done;
            tool.subject = string(action, "query").or_else(|| string(action, "url"))?;
            return Some(Event::Tool { tool });
        }
        let name = string(item, "name").unwrap_or_default();
        // A function's arguments are JSON inside of text.
        let input = match (item["arguments"].as_str(), &item["input"]) {
            (Some(text), _) => {
                serde_json::from_str(text).unwrap_or_else(|_| Value::String(text.to_owned()))
            }
            (None, Value::Null) => item["action"].clone(),
            (None, input) => input.clone(),
        };
        match name.as_str() {
            // It only looks at a command that is already there.
            "write_stdin" | "wait" => return None,
            "update_plan" => {
                let steps = input["plan"].as_array()?;
                return Some(Event::Plan {
                    steps: steps
                        .iter()
                        .filter_map(|step| {
                            Some(PlanStep {
                                text: string(step, "step")?,
                                status: StepStatus::parse(step["status"].as_str()),
                            })
                        })
                        .collect(),
                    explanation: string(&input, "explanation"),
                });
            }
            "view_image" => {
                tool.kind = ToolKind::Read;
                tool.subject = string(&input, "path")?;
            }
            "spawn_agent" => {
                tool.kind = ToolKind::Agent;
                tool.prompt = string(&input, "message");
                tool.agent = string(&input, "agent_type");
                tool.subject = tool
                    .prompt
                    .as_deref()
                    .and_then(|prompt| prompt.lines().find(|line| !line.trim().is_empty()))
                    .map_or_else(|| "Subagent".into(), |line| line.trim().to_owned());
            }
            _ => {
                let command = command(&input);
                let patch = command
                    .as_deref()
                    .or(input.as_str())
                    .filter(|text| text.contains(PATCH));
                if let Some(patch) = patch {
                    tool.kind = ToolKind::Edit;
                    tool.diffs = diffs(patch);
                    tool.subject = paths(&tool.diffs);
                } else if let Some(command) = command {
                    tool.kind = ToolKind::Command;
                    tool.subject = command;
                } else {
                    tool.subject = with_input(name, &input);
                }
            }
        }
        Some(Event::Tool { tool })
    }
}

/// The command a call runs, in any of the shapes Codex has had for it.
fn command(input: &Value) -> Option<String> {
    let value = ["command", "cmd"]
        .iter()
        .map(|key| &input[key])
        .find(|value| !value.is_null())?;
    if let Some(text) = value.as_str() {
        return Some(without_shell(text).to_owned());
    }
    let words: Vec<_> = value.as_array()?.iter().filter_map(Value::as_str).collect();
    Some(match words[..] {
        [_, "-lc" | "-c", script] => script.to_owned(),
        _ => words.join(" "),
    })
}

/// What a call printed, without what Codex says about it, and whether it
/// failed.
fn output(value: &Value) -> (String, bool) {
    let text = text_of(value);
    if let Ok(Value::Object(result)) = serde_json::from_str(&text)
        && let Some(output) = result.get("output").and_then(Value::as_str)
    {
        let code = result
            .get("metadata")
            .and_then(|about| about["exit_code"].as_i64());
        return (output.to_owned(), code.is_some_and(|code| code != 0));
    }
    let starts = ["Chunk ID:", "Wall time:", "Exit code:"];
    if !starts.iter().any(|start| text.starts_with(start)) {
        return (text, false);
    }
    let (about, output) = text.split_once("\nOutput:").unwrap_or((&text, ""));
    let has_failed = about.lines().any(|line| {
        ["Exit code: ", "Process exited with code "]
            .iter()
            .find_map(|start| line.strip_prefix(start))
            .is_some_and(|code| code.trim() != "0")
    });
    (output.trim_start_matches('\n').to_owned(), has_failed)
}

/// Reads the files of a patch in Codex's own format.
fn diffs(patch: &str) -> Vec<FileDiff> {
    let mut diffs = Vec::new();
    let mut file: Option<(String, Change, Vec<String>)> = None;
    let mut finish = |file: Option<(String, Change, Vec<String>)>| {
        if let Some((path, change, lines)) = file {
            diffs.push(FileDiff {
                change,
                ..FileDiff::from_lines(&path, lines)
            });
        }
    };
    let (_, patch) = patch.split_once(PATCH).unwrap_or_default();
    for line in patch.lines() {
        if line.starts_with("*** End Patch") {
            break;
        }
        let header = [
            ("*** Add File: ", Change::Created),
            ("*** Update File: ", Change::Edited),
            ("*** Delete File: ", Change::Deleted),
        ]
        .into_iter()
        .find_map(|(start, change)| Some((line.strip_prefix(start)?, change)));
        if let Some((path, change)) = header {
            finish(file.replace((path.trim().to_owned(), change, Vec::new())));
        } else if let Some((path, _, lines)) = &mut file {
            if let Some(moved) = line.strip_prefix("*** Move to: ") {
                *path = moved.trim().to_owned();
            } else if line.starts_with("@@") {
                // It only separates one part from the one before.
                if !lines.is_empty() {
                    lines.push("@@".into());
                }
            } else if line.is_empty() {
                lines.push(" ".into());
            } else if line.starts_with(['+', '-', ' ']) {
                lines.push(line.to_owned());
            }
        }
    }
    finish(file);
    diffs
}

/// Tells the conversation of a rollout, whose records come in order.
pub fn replay(records: impl Iterator<Item = Value>) -> Transcript {
    let mut reader = Reader::default();
    for record in records {
        reader.read(&record);
    }
    reader.settle();
    reader.transcript.finish()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn item(payload: Value) -> Value {
        json!({"timestamp": "2026-01-01T00:00:00Z", "type": "response_item", "payload": payload})
    }

    fn event(payload: Value) -> Value {
        json!({"timestamp": "2026-01-01T00:00:00Z", "type": "event_msg", "payload": payload})
    }

    fn user(text: &str) -> Value {
        item(
            json!({"type": "message", "role": "user", "content": [{"type": "input_text", "text": text}]}),
        )
    }

    fn agent(text: &str) -> Value {
        item(
            json!({"type": "message", "role": "assistant", "content": [{"type": "output_text", "text": text}]}),
        )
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

    fn tools(transcript: &Transcript) -> Vec<&Tool> {
        transcript
            .steps
            .iter()
            .filter_map(|step| match step {
                Step::Event {
                    event: Event::Tool { tool },
                    ..
                } => Some(tool),
                _ => None,
            })
            .collect()
    }

    #[test]
    fn a_message_saved_twice_shows_once() {
        let transcript = replay(
            [
                user("<environment_context><cwd>/a</cwd></environment_context>"),
                user("Fix it"),
                event(json!({"type": "user_message", "message": "Fix it"})),
                agent("Done."),
                // A later version only saves the one for the model.
                user("Thanks"),
                user("<turn_aborted>\nStopped\n</turn_aborted>"),
                agent("Anytime."),
                user("Bye"),
            ]
            .into_iter(),
        );
        assert_eq!(prompts(&transcript), ["Fix it", "Thanks", "Bye"]);
    }

    #[test]
    fn what_codex_adds_to_a_message_is_left_out() {
        assert_eq!(
            typed("# AGENTS.md instructions for /a\n\n<INSTRUCTIONS>\nx\n</INSTRUCTIONS>"),
            ""
        );
        assert_eq!(typed("## My request for Codex:\nFix it"), "Fix it");
        assert_eq!(typed("<imagery> is a word"), "<imagery> is a word");
        assert_eq!(
            prompt("<user_shell_command>\n<command>\nls\n</command>\n<result>\na\n</result>")
                .as_deref(),
            Some("!ls")
        );
    }

    #[test]
    fn replays_commands_edits_and_plans() {
        let transcript = replay(
            [
                json!({"type": "turn_context", "payload": {"model": "gpt-6.2-sol"}}),
                event(json!({"type": "user_message", "message": "Fix it"})),
                item(json!({"type": "reasoning", "summary": [{"type": "summary_text", "text": "Thinking"}]})),
                item(json!({"type": "function_call", "name": "exec_command", "arguments": "{\"cmd\":\"ls\"}", "call_id": "1"})),
                item(json!({"type": "function_call_output", "call_id": "1", "output": "Chunk ID: a\nWall time: 0.1 seconds\nProcess exited with code 2\nOutput:\na.txt\n"})),
                item(json!({"type": "function_call", "name": "shell", "arguments": "{\"command\":[\"bash\",\"-lc\",\"pwd\"]}", "call_id": "2"})),
                item(json!({"type": "function_call_output", "call_id": "2", "output": "{\"output\":\"/a\",\"metadata\":{\"exit_code\":0}}"})),
                item(json!({"type": "custom_tool_call", "name": "apply_patch", "call_id": "3", "input": "*** Begin Patch\n*** Update File: a.txt\n@@ fn a\n-old\n+new\n@@\n same\n*** Add File: b.txt\n+b\n*** End Patch"})),
                item(json!({"type": "custom_tool_call_output", "call_id": "3", "output": "Success"})),
                item(json!({"type": "function_call", "name": "update_plan", "arguments": "{\"plan\":[{\"step\":\"One\",\"status\":\"completed\"}]}", "call_id": "4"})),
                item(json!({"type": "function_call_output", "call_id": "4", "output": "Plan updated"})),
                event(json!({"type": "turn_aborted", "reason": "interrupted"})),
            ]
            .into_iter(),
        );
        assert_eq!(transcript.model.as_deref(), Some("gpt-6.2-sol"));
        let tools = tools(&transcript);
        assert_eq!(tools.len(), 6);
        assert_eq!(tools[1].subject, "ls");
        assert_eq!(tools[1].status, ToolStatus::Failed);
        assert_eq!(tools[1].output.as_deref(), Some("a.txt\n"));
        assert_eq!(tools[3].subject, "pwd");
        assert_eq!(tools[3].status, ToolStatus::Done);
        assert_eq!(tools[3].output.as_deref(), Some("/a"));
        assert_eq!(tools[5].subject, "a.txt, b.txt");
        assert_eq!(tools[5].diffs[0].lines, ["-old", "+new", "@@", " same"]);
        assert_eq!(tools[5].diffs[1].change, Change::Created);
        assert!(
            transcript
                .steps
                .iter()
                .any(|step| matches!(step, Step::Event { event: Event::Plan { steps, .. }, .. } if steps.len() == 1))
        );
        assert!(matches!(
            transcript.steps.last(),
            Some(Step::Event {
                event: Event::TurnEnded { .. },
                ..
            })
        ));
    }

    #[test]
    fn messages_the_person_went_back_from_are_gone() {
        let transcript = replay(
            [
                event(json!({"type": "user_message", "message": "One"})),
                agent("1"),
                event(json!({"type": "user_message", "message": "Two"})),
                agent("2"),
                event(json!({"type": "thread_rolled_back", "num_turns": 1})),
                event(json!({"type": "user_message", "message": "Three"})),
            ]
            .into_iter(),
        );
        assert_eq!(prompts(&transcript), ["One", "Three"]);
    }
}
