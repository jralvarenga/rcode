//! Small readers the protocols share.
use crate::cli::stream::strip_ansi;
use serde_json::Value;

const MAX_OUTPUT: usize = 60_000;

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
    match input.as_object() {
        Some(fields) if !fields.is_empty() => format!("{subject}\n{input:#}"),
        _ => subject,
    }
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
