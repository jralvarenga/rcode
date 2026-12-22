//! Turns the output of a long command into lines a person can follow.
use super::process::{self, Capture};
use std::{
    process::Command,
    sync::atomic::AtomicBool,
    time::{Duration, Instant},
};

const MAX_LINES: usize = 50;
const MAX_LINE_CHARS: usize = 500;

/// The latest output, with the last web address it mentioned.
#[derive(Debug, Clone, Default)]
pub struct Transcript {
    pub lines: Vec<String>,
    pub url: Option<String>,
}

impl Transcript {
    fn push(&mut self, bytes: &[u8]) {
        let line = strip_ansi(&String::from_utf8_lossy(bytes));
        if line.trim().is_empty() {
            return;
        }
        if let Some(url) = last_url(&line) {
            self.url = Some(url);
        }
        self.lines.push(line.chars().take(MAX_LINE_CHARS).collect());
        if self.lines.len() > MAX_LINES {
            self.lines.remove(0);
        }
    }
}

/// Runs a command to its end and reports its output at most every 100 ms,
/// including lines that aren't finished yet.
pub fn run(
    command: Command,
    timeout: Duration,
    cancel: &AtomicBool,
    mut on_change: impl FnMut(&Transcript),
) -> (Option<Capture>, Transcript) {
    let mut transcript = Transcript::default();
    let mut buffers = [Vec::new(), Vec::new()];
    let mut last_change = Instant::now();
    let mut dirty = false;
    let capture = process::run(command, timeout, cancel, None, |stdout, bytes, _| {
        dirty |= !bytes.is_empty();
        let buffer = &mut buffers[usize::from(!stdout)];
        for &byte in bytes {
            if matches!(byte, b'\n' | b'\r') {
                transcript.push(buffer);
                buffer.clear();
            } else if buffer.len() < 65536 {
                buffer.push(byte);
            }
        }
        if dirty && last_change.elapsed() >= Duration::from_millis(100) {
            let mut snapshot = transcript.clone();
            for buffer in &buffers {
                snapshot.push(buffer);
            }
            on_change(&snapshot);
            dirty = false;
            last_change = Instant::now();
        }
        false
    });
    for buffer in &buffers {
        transcript.push(buffer);
    }
    (capture, transcript)
}

/// Removes CSI and OSC escape sequences, including OSC hyperlinks.
pub fn strip_ansi(text: &str) -> String {
    let mut chars = text.chars().peekable();
    let mut result = String::new();
    while let Some(ch) = chars.next() {
        if ch == '\x1b' {
            match chars.next() {
                Some('[') => {
                    for c in chars.by_ref() {
                        if ('@'..='~').contains(&c) {
                            break;
                        }
                    }
                }
                Some(']' | 'P' | '^' | '_') => {
                    while let Some(c) = chars.next() {
                        if c == '\x07' || (c == '\x1b' && chars.peek() == Some(&'\\')) {
                            if c == '\x1b' {
                                chars.next();
                            }
                            break;
                        }
                    }
                }
                _ => {}
            }
        } else if !ch.is_control() || ch == '\t' {
            result.push(ch);
        }
    }
    result
}

fn last_url(text: &str) -> Option<String> {
    text.match_indices("https://")
        .filter_map(|(index, _)| {
            let url = text[index..]
                .split(|c: char| c.is_whitespace() || matches!(c, '<' | '>' | '"' | '\'' | '`'))
                .next()?
                .trim_end_matches(['.', ',', ')', ']', ';']);
            let parsed = tauri::Url::parse(url).ok()?;
            (parsed.scheme() == "https"
                && parsed.host_str().is_some()
                && parsed.username().is_empty()
                && parsed.password().is_none())
            .then(|| url.to_owned())
        })
        .last()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strips_sequences_and_extracts_https() {
        assert_eq!(
            strip_ansi("\x1b[31mred\x1b[0m \x1b]8;;https://example.com\x1b\\link\x1b]8;;\x07"),
            "red link"
        );
        assert_eq!(
            last_url("http://bad.test https://first.test then (https://last.test/path?a=b).")
                .as_deref(),
            Some("https://last.test/path?a=b")
        );
        assert_eq!(last_url("http://bad.test"), None);
    }

    #[cfg(unix)]
    #[test]
    fn follows_both_outputs_and_keeps_the_last_url() {
        let mut command = Command::new("/bin/sh");
        command.args([
            "-c",
            "echo first; printf 'Open https://example.com/a' >&2; sleep 0.3; echo; printf last",
        ]);
        let mut seen = Vec::new();
        let (capture, transcript) = run(
            command,
            Duration::from_secs(5),
            &AtomicBool::new(false),
            |transcript| seen.push(transcript.lines.clone()),
        );
        assert!(capture.unwrap().success());
        assert_eq!(seen[0], ["first", "Open https://example.com/a"]);
        assert_eq!(transcript.url.as_deref(), Some("https://example.com/a"));
        assert!(transcript.lines.contains(&"last".to_owned()));
    }
}
