//! A conversation a CLI had outside of rcode, told with the same events as one
//! that happens now, so the page shows it like any other (FR-AG-8).
use super::event::{Event, Outcome};
use serde::Serialize;

/// How many of its latest messages an imported chat shows. Its agent goes on
/// with its own conversation, so it still knows the rest.
const MAX_PROMPTS: usize = 200;
/// How much of a call's output is kept. It's history, not something to follow.
const MAX_OUTPUT: usize = 8_000;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Step {
    /// Something the person wrote. `at` is missing when the CLI doesn't say.
    Prompt { at: Option<i64>, text: String },
    /// Something the agent did about it.
    Event { at: Option<i64>, event: Event },
}

#[derive(Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Transcript {
    pub steps: Vec<Step>,
    /// How many earlier messages of the person were left out.
    pub omitted: usize,
    /// The last model that answered, as its CLI names it.
    pub model: Option<String>,
}

impl Transcript {
    pub fn prompt(&mut self, at: Option<i64>, text: &str) {
        let text = text.trim();
        if !text.is_empty() {
            let text = text.to_owned();
            self.steps.push(Step::Prompt { at, text });
        }
    }

    pub fn events(&mut self, at: Option<i64>, events: impl IntoIterator<Item = Event>) {
        for mut event in events {
            if let Event::Tool { tool } = &mut event
                && let Some(output) = &mut tool.output
                && output.len() > MAX_OUTPUT
            {
                let start = output.ceil_char_boundary(output.len() - MAX_OUTPUT);
                *output = format!("…{}", &output[start..]);
            }
            self.steps.push(Step::Event { at, event });
        }
    }

    /// The person stopped the agent.
    pub fn interrupted(&mut self, at: Option<i64>) {
        let event = Event::TurnEnded {
            outcome: Outcome::Interrupted,
            message: None,
        };
        self.steps.push(Step::Event { at, event });
    }

    /// Leaves out the oldest messages of a very long conversation.
    pub fn finish(mut self) -> Self {
        let prompts: Vec<_> = (0..self.steps.len())
            .filter(|index| matches!(self.steps[*index], Step::Prompt { .. }))
            .collect();
        self.omitted = prompts.len().saturating_sub(MAX_PROMPTS);
        if self.omitted > 0 {
            self.steps.drain(..prompts[self.omitted]);
        }
        self
    }
}

#[cfg(test)]
mod tests {
    use super::{
        super::event::{Tool, ToolKind},
        *,
    };

    #[test]
    fn a_long_conversation_keeps_its_latest_messages() {
        let mut transcript = Transcript::default();
        for index in 0..MAX_PROMPTS + 3 {
            transcript.prompt(None, &format!("Message {index}"));
            transcript.interrupted(None);
        }
        let transcript = transcript.finish();
        assert_eq!(transcript.omitted, 3);
        assert_eq!(transcript.steps.len(), MAX_PROMPTS * 2);
        assert_eq!(
            transcript.steps[0],
            Step::Prompt {
                at: None,
                text: "Message 3".into()
            }
        );
    }

    #[test]
    fn only_the_end_of_a_long_output_is_kept() {
        let mut transcript = Transcript::default();
        let tool = Tool {
            kind: ToolKind::Command,
            output: Some(format!("{}end", "é".repeat(MAX_OUTPUT))),
            ..Tool::default()
        };
        transcript.events(None, [Event::Tool { tool }]);
        let Step::Event {
            event: Event::Tool { tool },
            ..
        } = &transcript.steps[0]
        else {
            panic!("it isn't a tool");
        };
        let output = tool.output.as_deref().unwrap();
        assert!(output.len() <= MAX_OUTPUT + '…'.len_utf8());
        assert!(output.starts_with('…') && output.ends_with("end"));
    }
}
