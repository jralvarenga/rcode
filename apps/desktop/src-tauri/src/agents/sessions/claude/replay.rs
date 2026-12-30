//! Reads a conversation back from the file Claude Code keeps of it. What counts
//! as something the person wrote follows T3 Code's session scanner.
// Copyright (c) 2026 T3 Tools Inc. SPDX-License-Identifier: MIT.
// See THIRD_PARTY_NOTICES.
use super::super::{
    adapter::Output,
    event::{Event, Settings, ToolStatus},
    replay::Transcript,
    text::string,
};
use super::Claude;
use serde_json::Value;
use std::collections::{HashMap, HashSet};

/// The model Claude Code names for messages it writes itself, like errors.
const SYNTHETIC: &str = "<synthetic>";

/// Whether a record isn't part of what the person sees in the CLI.
pub fn is_hidden(record: &Value) -> bool {
    ["isSidechain", "isMeta", "isCompactSummary"]
        .iter()
        .any(|key| record[key] == true)
        || record["attachment"]["isMeta"] == true
}

/// What the person wrote, from a record that has something of theirs. A
/// message sent while the agent works is saved as an attachment.
pub fn prompt(record: &Value) -> Option<String> {
    let content = match record["type"].as_str() {
        Some("user") => &record["message"]["content"],
        Some("attachment")
            if record["attachment"]["type"] == "queued_command"
                && record["attachment"]["commandMode"] == "prompt" =>
        {
            &record["attachment"]["prompt"]
        }
        _ => return None,
    };
    if is_hidden(record) {
        return None;
    }
    if let Some(text) = content.as_str() {
        return typed(text);
    }
    let blocks = content.as_array()?;
    let text: Vec<_> = blocks
        .iter()
        .filter(|block| block["type"] == "text")
        .filter_map(|block| block["text"].as_str())
        .collect();
    typed(&text.join("\n")).or_else(|| {
        let has_image = blocks.iter().any(|block| block["type"] == "image");
        (has_image && text.is_empty()).then(|| "[Image]".into())
    })
}

/// Takes one `<tag>…</tag>` off the start of a text: what is in it and the rest.
fn block<'a>(text: &'a str, tag: &str) -> Option<(&'a str, &'a str)> {
    let inside = text
        .strip_prefix('<')?
        .strip_prefix(tag)?
        .strip_prefix('>')?;
    let (inside, rest) = inside.split_once(&format!("</{tag}>"))?;
    Some((inside, rest.trim_start()))
}

/// Takes every one of these tags off the start of a text.
fn without_blocks<'a>(mut text: &'a str, tags: &[&str]) -> &'a str {
    while let Some((_, rest)) = tags.iter().find_map(|tag| block(text, tag)) {
        text = rest;
    }
    text
}

fn is_interruption(text: &str) -> bool {
    matches!(
        text.trim(),
        "[Request interrupted by user]" | "[Request interrupted by user for tool use]"
    )
}

/// Claude Code saves what its own UI shows as messages of the person: commands,
/// their output and notifications. Only what they typed is kept, as they did.
fn typed(text: &str) -> Option<String> {
    let text = without_blocks(
        text.trim(),
        &["system-reminder", "ide_opened_file", "ide_selection"],
    );
    let is_event = ["<task-notification>", "<side-sessions-event"]
        .iter()
        .any(|tag| text.starts_with(tag));
    if is_event || is_interruption(text) {
        return None;
    }
    if let Some((command, "")) = block(text, "bash-input") {
        return Some(format!("!{command}"));
    }
    let text = without_blocks(
        text,
        &[
            "local-command-stdout",
            "local-command-stderr",
            "local-command-caveat",
            "bash-stdout",
            "bash-stderr",
        ],
    );
    // A command's own output can have a closing tag in it.
    if text.is_empty() || text.starts_with("<bash-stdout>") || text.starts_with("<bash-stderr>") {
        return None;
    }
    Some(command(text).unwrap_or_else(|| text.to_owned()))
}

/// A slash command as it was typed.
fn command(text: &str) -> Option<String> {
    let (mut name, mut message, mut arguments) = (None, None, None);
    let mut rest = text;
    while !rest.is_empty() {
        let (tag, slot) = if rest.starts_with("<command-name>") {
            ("command-name", &mut name)
        } else if rest.starts_with("<command-message>") {
            ("command-message", &mut message)
        } else {
            ("command-args", &mut arguments)
        };
        let (inside, after) = block(rest, tag)?;
        *slot = Some(inside.trim());
        rest = after;
    }
    let filled = |text: Option<&str>| text.filter(|text| !text.is_empty()).map(str::to_owned);
    let name = filled(name).or_else(|| Some(format!("/{}", filled(message)?)))?;
    Some(match filled(arguments) {
        Some(arguments) => format!("{name} {arguments}"),
        None => name,
    })
}

/// When a record was written.
pub fn time(record: &Value) -> Option<i64> {
    let time = chrono::DateTime::parse_from_rfc3339(record["timestamp"].as_str()?).ok()?;
    Some(time.timestamp_millis())
}

/// The records left behind when the person went back to an earlier message. The
/// file keeps them, but the conversation goes on from its last record, and each
/// record names the one before it. Results of tools that ran at the same time
/// are off that line too, so only what follows a message that is off it goes.
pub fn abandoned(records: impl Iterator<Item = Value>) -> HashSet<String> {
    struct Link {
        id: String,
        parent: Option<usize>,
        is_prompt: bool,
    }
    let mut links: Vec<Link> = Vec::new();
    let mut places = HashMap::new();
    for record in records.filter(|record| record["isSidechain"] != true) {
        let Some(id) = string(&record, "uuid") else {
            continue;
        };
        // What was compacted is only named by its logical parent.
        let parent = string(&record, "parentUuid").or_else(|| string(&record, "logicalParentUuid"));
        // One that isn't in the file can't tell that anything was left behind.
        let parent = parent.and_then(|id| places.get(&id).copied().or(links.len().checked_sub(1)));
        places.insert(id.clone(), links.len());
        links.push(Link {
            id,
            parent,
            is_prompt: prompt(&record).is_some(),
        });
    }
    let mut is_kept = vec![false; links.len()];
    let mut next = links.len().checked_sub(1);
    while let Some(index) = next {
        is_kept[index] = true;
        next = links[index].parent;
    }
    // A parent always comes before what follows it.
    for (index, link) in links.iter().enumerate() {
        let follows_kept = link.parent.is_none_or(|parent| is_kept[parent]);
        is_kept[index] = is_kept[index] || (!link.is_prompt && follows_kept);
    }
    let left = links.into_iter().zip(is_kept);
    left.filter(|(_, is_kept)| !is_kept)
        .map(|(link, _)| link.id)
        .collect()
}

/// Tells the conversation of a transcript, whose records come in order.
pub fn replay(records: impl Iterator<Item = Value>) -> Transcript {
    let mut transcript = Transcript::default();
    let mut claude = Claude::new(Vec::new(), Settings::default(), None);
    let mut last = None;
    for record in records {
        let at = time(&record);
        last = at.or(last);
        if let Some(text) = prompt(&record) {
            transcript.prompt(at, &text);
            continue;
        }
        if is_hidden(&record) {
            continue;
        }
        let mut out = Output::default();
        let content = &record["message"]["content"];
        let blocks = content.as_array().map_or(&[][..], Vec::as_slice);
        match record["type"].as_str() {
            Some("user") => {
                for block in blocks.iter().filter(|block| block["type"] == "tool_result") {
                    claude.result(block, &record["toolUseResult"], &mut out);
                }
                let is_stopped = content.as_str().is_some_and(is_interruption)
                    || blocks
                        .iter()
                        .filter_map(|block| block["text"].as_str())
                        .any(is_interruption);
                transcript.events(at, out.events);
                if is_stopped {
                    transcript.interrupted(at);
                }
            }
            Some("assistant") => {
                let model = string(&record["message"], "model");
                let is_synthetic = model.as_deref() == Some(SYNTHETIC);
                if !is_synthetic {
                    transcript.model = model.or(transcript.model.take());
                }
                let id = string(&record, "uuid").unwrap_or_default();
                for (index, block) in blocks.iter().enumerate() {
                    let id = format!("{id}:{index}");
                    match block["type"].as_str() {
                        Some("tool_use") => claude.tool(block, None, None, &mut out),
                        Some("text") if is_synthetic => {
                            // The rest only fills a gap for the model.
                            if record["isApiErrorMessage"] == true
                                && let Some(message) = string(block, "text")
                            {
                                out.emit(Event::Notice { message });
                            }
                        }
                        Some("text") => {
                            if let Some(delta) = string(block, "text") {
                                out.emit(Event::Text { id, delta });
                            }
                        }
                        // It's often saved without its text.
                        Some("thinking") => {
                            if let Some(delta) = string(block, "thinking") {
                                out.emit(Event::Thinking { id, delta });
                            }
                        }
                        _ => {}
                    }
                }
                transcript.events(at, out.events);
            }
            _ => {}
        }
    }
    // How a subagent in the background ended isn't in the conversation.
    let left = claude.background.into_values();
    transcript.events(
        last,
        left.filter(|tool| !tool.id.is_empty()).map(|mut tool| {
            tool.status = ToolStatus::Done;
            Event::Tool { tool }
        }),
    );
    transcript.finish()
}

#[cfg(test)]
mod tests {
    use super::{
        super::super::{
            event::{Outcome, ToolKind},
            replay::Step,
        },
        *,
    };
    use serde_json::json;

    fn user(content: Value) -> Value {
        json!({"type": "user", "timestamp": "2026-01-01T00:00:01Z", "message": {"content": content}})
    }

    fn assistant(uuid: &str, block: Value) -> Value {
        json!({"type": "assistant", "uuid": uuid, "message": {"model": "claude-opus-5-5", "content": [block]}})
    }

    #[test]
    fn keeps_only_what_the_person_typed() {
        let typed = |text: &str| prompt(&user(json!(text)));
        assert_eq!(typed("Fix it").as_deref(), Some("Fix it"));
        assert_eq!(
            typed("<system-reminder>Notes</system-reminder>\nFix it").as_deref(),
            Some("Fix it")
        );
        assert_eq!(
            typed("<command-message>review</command-message>\n<command-name>/review</command-name>\n<command-args>12</command-args>").as_deref(),
            Some("/review 12")
        );
        assert_eq!(typed("<bash-input>ls</bash-input>").as_deref(), Some("!ls"));
        for own in [
            "<bash-stdout>a</bash-stdout><bash-stderr></bash-stderr>",
            "<bash-stdout>echo '</bash-stdout>",
            "<local-command-stdout>Done</local-command-stdout>",
            "<task-notification>\n<task-id>1</task-id>",
            "<side-sessions-event kind=\"a\">x</side-sessions-event>",
            "[Request interrupted by user]",
            "<system-reminder>Notes</system-reminder>",
        ] {
            assert_eq!(typed(own), None, "{own}");
        }
        let mut hidden = user(json!("Caveat"));
        hidden["isMeta"] = json!(true);
        assert_eq!(prompt(&hidden), None);
        let queued = json!({"type": "attachment", "attachment": {"type": "queued_command", "commandMode": "prompt", "prompt": "And this"}});
        assert_eq!(prompt(&queued).as_deref(), Some("And this"));
        let image = user(json!([{"type": "image"}]));
        assert_eq!(prompt(&image).as_deref(), Some("[Image]"));
        assert_eq!(prompt(&user(json!([{"type": "tool_result"}]))), None);
    }

    #[test]
    fn replays_messages_tools_and_interruptions() {
        let mut inside = assistant("s", json!({"type": "text", "text": "In a subagent"}));
        inside["isSidechain"] = json!(true);
        let mut failed = assistant("e", json!({"type": "text", "text": "API Error: 500"}));
        failed["message"]["model"] = json!(SYNTHETIC);
        failed["isApiErrorMessage"] = json!(true);
        let transcript = replay(
            [
                user(json!("List the files")),
                assistant("a", json!({"type": "thinking", "thinking": "", "signature": "x"})),
                assistant("b", json!({"type": "text", "text": "Looking."})),
                inside,
                assistant("c", json!({"type": "tool_use", "id": "t1", "name": "Bash", "input": {"command": "ls"}})),
                json!({"type": "user", "toolUseResult": {"stdout": "a.txt"}, "message": {"content": [{"type": "tool_result", "tool_use_id": "t1", "content": "a.txt"}]}}),
                failed,
                user(json!([{"type": "text", "text": "[Request interrupted by user]"}])),
            ]
            .into_iter(),
        );
        assert_eq!(transcript.model.as_deref(), Some("claude-opus-5-5"));
        let events: Vec<_> = transcript
            .steps
            .iter()
            .filter_map(|step| match step {
                Step::Event { event, .. } => Some(event),
                Step::Prompt { .. } => None,
            })
            .collect();
        assert_eq!(transcript.steps.len() - events.len(), 1);
        assert!(matches!(events[0], Event::Text { delta, .. } if delta == "Looking."));
        assert!(matches!(events[1], Event::Tool { tool } if tool.status == ToolStatus::Running));
        assert!(matches!(events[2], Event::Tool { tool }
            if tool.kind == ToolKind::Command
                && tool.subject == "ls"
                && tool.status == ToolStatus::Done
                && tool.output.as_deref() == Some("a.txt")));
        assert!(matches!(events[3], Event::Notice { message } if message == "API Error: 500"));
        assert!(matches!(
            events[4],
            Event::TurnEnded {
                outcome: Outcome::Interrupted,
                ..
            }
        ));
        assert_eq!(events.len(), 5);
    }

    #[test]
    fn leaves_out_only_what_follows_an_abandoned_message() {
        let link = |mut record: Value, id: &str, parent: Option<&str>| {
            record["uuid"] = json!(id);
            record["parentUuid"] = json!(parent);
            record
        };
        let text = |text: &str| json!({"type": "text", "text": text});
        let result = |id: &str| user(json!([{"type": "tool_result", "tool_use_id": id}]));
        let mut compacted = json!({"type": "system", "subtype": "compact_boundary"});
        compacted["logicalParentUuid"] = json!("r2");
        let lost = |records: &[Value]| {
            let mut lost: Vec<_> = abandoned(records.iter().cloned()).into_iter().collect();
            lost.sort_unstable();
            lost
        };
        let mut records = vec![
            link(user(json!("Frist")), "old", None),
            link(assistant("", text("Which?")), "old-reply", Some("old")),
            link(user(json!("First")), "p1", None),
            // Two tools at once: only the last result is on the line.
            link(assistant("", text("A")), "t1", Some("p1")),
            link(assistant("", text("B")), "t2", Some("t1")),
            link(result("t1"), "r1", Some("t1")),
            link(result("t2"), "r2", Some("t2")),
            link(compacted, "compact", None),
            link(user(json!("Second")), "p2", Some("compact")),
            link(result("x"), "p2-result", Some("p2")),
            link(user(json!("Second, again")), "p3", Some("compact")),
        ];
        assert_eq!(lost(&records), ["old", "old-reply", "p2", "p2-result"]);
        // A parent that is gone from the file takes nothing with it.
        records.truncate(8);
        records[7]["logicalParentUuid"] = json!("gone");
        assert_eq!(lost(&records), ["old", "old-reply"]);
        assert!(lost(&[user(json!("No ids"))]).is_empty());
    }

    #[test]
    fn a_subagent_in_the_background_doesnt_stay_working() {
        let transcript = replay(
            [
                user(json!("Look around")),
                assistant("a", json!({"type": "tool_use", "id": "t1", "name": "Agent", "input": {"description": "Look", "prompt": "Look around", "run_in_background": true}})),
                user(json!([{"type": "tool_result", "tool_use_id": "t1", "content": "Started"}])),
            ]
            .into_iter(),
        );
        assert!(
            matches!(transcript.steps.last(), Some(Step::Event { event: Event::Tool { tool }, .. })
            if tool.status == ToolStatus::Done)
        );
    }
}
