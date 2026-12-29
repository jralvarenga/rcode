//! Reads a conversation back from the updates a CLI sends when it loads one.
use super::super::{
    super::{ProviderId, locate::Flavor},
    adapter::Output,
    event::{Event, Settings},
    replay::Transcript,
    text::string,
};
use super::Acp;
use serde_json::Value;

/// Tells the conversation of a list of `session/update`s, with the moment of
/// each one when it's known.
pub fn replay(updates: impl Iterator<Item = (Option<i64>, Value)>) -> Transcript {
    let mut transcript = Transcript::default();
    let mut acp = Acp::new(
        ProviderId::Gemini,
        Flavor::Current,
        Vec::new(),
        Settings::default(),
        None,
    );
    // A message can come in pieces.
    let mut prompt: Option<(Option<i64>, String)> = None;
    for (at, update) in updates {
        if update["sessionUpdate"] == "user_message_chunk" {
            let piece = string(&update["content"], "text").unwrap_or_else(|| {
                let is_image = update["content"]["type"] == "image";
                if is_image { "[Image]" } else { "" }.into()
            });
            prompt.get_or_insert((at, String::new())).1.push_str(&piece);
            continue;
        }
        let mut out = Output::default();
        if let Some((at, text)) = prompt.take() {
            transcript.prompt(at, &text);
            // What follows is another reply.
            acp.part.0 = ' ';
        }
        acp.update(&update, &mut out);
        // The commands and the context window are those of now.
        out.events
            .retain(|event| !matches!(event, Event::Commands { .. } | Event::Context { .. }));
        transcript.events(at, out.events);
    }
    if let Some((at, text)) = prompt {
        transcript.prompt(at, &text);
    }
    transcript.finish()
}

#[cfg(test)]
mod tests {
    use super::{
        super::super::{
            event::{ToolKind, ToolStatus},
            replay::Step,
        },
        *,
    };
    use serde_json::json;

    #[test]
    fn replays_what_a_cli_loads() {
        let text = |kind: &str, text: &str| json!({"sessionUpdate": kind, "content": {"type": "text", "text": text}});
        let updates = [
            json!({"sessionUpdate": "available_commands_update", "availableCommands": [{"name": "x"}]}),
            text("user_message_chunk", "Add a "),
            text("user_message_chunk", "function"),
            text("agent_message_chunk", "Sure."),
            json!({"sessionUpdate": "tool_call", "toolCallId": "r1", "title": "Read a.ts", "kind": "read", "status": "pending", "rawInput": {"path": "/a.ts"}}),
            json!({"sessionUpdate": "tool_call_update", "toolCallId": "r1", "status": "completed"}),
            text("user_message_chunk", "Thanks"),
            text("agent_message_chunk", "Anytime."),
        ];
        let transcript = replay(updates.into_iter().map(|update| (None, update)));
        let prompts: Vec<_> = transcript
            .steps
            .iter()
            .filter_map(|step| match step {
                Step::Prompt { text, .. } => Some(text.as_str()),
                Step::Event { .. } => None,
            })
            .collect();
        assert_eq!(prompts, ["Add a function", "Thanks"]);
        assert!(
            matches!(&transcript.steps[3], Step::Event { event: Event::Tool { tool }, .. }
            if tool.kind == ToolKind::Read
                && tool.subject == "/a.ts"
                && tool.status == ToolStatus::Done)
        );
        let ids: Vec<_> = transcript
            .steps
            .iter()
            .filter_map(|step| match step {
                Step::Event {
                    event: Event::Text { id, .. },
                    ..
                } => Some(id),
                _ => None,
            })
            .collect();
        assert_ne!(ids[0], ids[1]);
        assert_eq!(transcript.steps.len(), 6);
    }
}
