//! Small readers the protocols share.
use crate::cli::stream::strip_ansi;
use serde_json::Value;

const MAX_OUTPUT: usize = 60_000;
/// Past this, a suggestion is no longer what someone would type next.
const MAX_SUGGESTION: usize = 400;

/// Asks a CLI without suggestions of its own to predict the next message.
pub const SUGGESTION_PROMPT: &str = "Predict the human user's next message in their own words, under 20 words. Never mimic automatic notifications. If there's no clear follow-up, reply with nothing. Output only the message. Do not use tools.";

/// A predicted next message worth offering, or `None`. Models asked to say
/// nothing sometimes send a dash or an ellipsis instead, and one can imitate
/// the notes rcode sends by itself.
pub fn suggestion(text: &str) -> Option<String> {
    let text = text.trim();
    let is_offered = text.chars().any(char::is_alphanumeric)
        && text.chars().count() <= MAX_SUGGESTION
        && !text.contains("rcode-watch")
        && !text.starts_with("[Watch update")
        && !text.starts_with("[Task update")
        && !text.starts_with("Attached files:");
    is_offered.then(|| text.to_owned())
}

/// Whether an error says the plan's use ran out, for CLIs that only say it in
/// words. A rate limit alone isn't one: it passes within a minute.
pub fn is_usage_limit(message: &str) -> bool {
    let message = message.to_lowercase();
    message.contains("usage limit") || message.contains("hit your limit")
}

/// A field's text, unless it is missing or empty.
pub fn string(value: &Value, key: &str) -> Option<String> {
    value[key]
        .as_str()
        .filter(|text| !text.is_empty())
        .map(str::to_owned)
}

/// Names a tool along with what it is given. One that rcode doesn't know can do
/// anything, so its name isn't enough to approve it.
pub fn with_input(subject: String, input: &Value) -> String {
    let is_empty = match input {
        Value::Null => true,
        Value::Object(fields) => fields.is_empty(),
        Value::Array(items) => items.is_empty(),
        Value::String(text) => text.is_empty(),
        _ => false,
    };
    if is_empty {
        return subject;
    }
    format!("{subject}\n{input:#}")
}

pub fn count(value: &Value) -> u64 {
    value.as_u64().unwrap_or_default()
}

/// Command output without terminal codes. Only the end of a long one is kept.
pub fn clean(output: &str) -> String {
    let start = output.len().saturating_sub(MAX_OUTPUT);
    let start = (start..=output.len())
        .find(|index| output.is_char_boundary(*index))
        .unwrap_or_default();
    output[start..]
        .split('\n')
        .map(strip_ansi)
        .collect::<Vec<_>>()
        .join("\n")
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn offers_only_what_someone_would_write() {
        assert_eq!(
            suggestion("  yes, ship it \n").as_deref(),
            Some("yes, ship it")
        );
        assert_eq!(suggestion("—"), None);
        assert_eq!(suggestion("..."), None);
        assert_eq!(suggestion(""), None);
        assert_eq!(suggestion("```rcode-watch\n{}\n```"), None);
        assert_eq!(suggestion("[Watch update · #12] Checks passed."), None);
        assert_eq!(suggestion(&"a".repeat(MAX_SUGGESTION + 1)), None);
    }

    #[test]
    fn shows_any_kind_of_input() {
        let name = |input| with_input("tool".into(), &input);
        assert_eq!(name(json!("rm -rf x")), "tool\n\"rm -rf x\"");
        assert_eq!(name(json!({"a": 1})), "tool\n{\n  \"a\": 1\n}");
        assert_eq!(name(json!({})), "tool");
        assert_eq!(name(Value::Null), "tool");
    }
}
