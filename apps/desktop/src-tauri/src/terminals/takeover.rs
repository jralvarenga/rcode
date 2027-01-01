//! How what runs in a terminal outside rcode can go on inside it.
//!
//! No system lets an app take over another app's terminal. What can be done
//! depends on what runs: an agent's conversation is resumed by its own CLI,
//! `tmux` and `screen` sessions are joined, and any other command is started
//! again.
use super::names;
#[cfg(unix)]
use super::{
    list::{Listed, Process},
    processes,
};
use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum OpenAs {
    /// Joins its `tmux` or `screen` session, which goes on over there too.
    Attach,
    /// Ends the agent there and resumes its conversation here.
    Resume,
    /// Stops the command there and starts it again here.
    Rerun,
}

/// What an agent says about the conversation it has open.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Session {
    pub id: String,
    pub title: Option<String>,
    pub is_working: bool,
    /// Where it was started, which its CLI needs to find it again.
    pub folder: Option<String>,
}

/// The same, for the page.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Conversation {
    pub title: Option<String>,
    pub is_working: bool,
}

/// What to run here, and where.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Plan {
    pub kind: OpenAs,
    pub command: String,
    pub folder: Option<String>,
}

/// The CLIs that take a conversation's id, and how.
const RESUMES: [(&str, &str); 11] = [
    ("claude", "--resume"),
    ("codex", "resume"),
    ("grok", "--resume"),
    ("cursor-agent", "--resume"),
    ("gemini", "--resume"),
    ("copilot", "--resume"),
    ("opencode", "--session"),
    ("pi", "--session"),
    ("kiro-cli", "chat --resume-id"),
    ("fx", "session resume"),
    ("muse", "resume"),
];

pub fn resume_command(agent: &str, id: &str) -> Option<String> {
    let (_, flag) = RESUMES.iter().find(|(name, _)| *name == agent)?;
    is_id(id).then(|| format!("{agent} {flag} {id}"))
}

/// Whether a text can only be an id, so it's safe in a command.
fn is_id(text: &str) -> bool {
    text.len() >= 8
        && text.contains(|letter: char| letter.is_ascii_digit())
        && !text.starts_with('-')
        && text
            .chars()
            .all(|letter| letter.is_ascii_alphanumeric() || letter == '-' || letter == '_')
}

/// The conversation an agent was started with.
pub fn session_in(arguments: &[String]) -> Option<String> {
    const FLAGS: [&str; 6] = [
        "--resume",
        "-r",
        "resume",
        "--session-id",
        "--session",
        "--resume-id",
    ];
    let mut words = arguments.iter().skip(1).peekable();
    while let Some(word) = words.next() {
        let value = match word.split_once('=') {
            Some((flag, value)) if FLAGS.contains(&flag) => Some(value),
            _ if FLAGS.contains(&word.as_str()) => words.peek().map(|next| next.as_str()),
            _ => None,
        };
        if let Some(id) = value.filter(|value| is_id(value)) {
            return Some(id.to_owned());
        }
    }
    None
}

/// The session Claude Code writes down for each of its processes. Only this
/// file is read, never the keys beside it.
pub fn claude_session(home: &Path, pid: u32) -> Option<Session> {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Saved {
        pid: u32,
        session_id: String,
        cwd: Option<String>,
        name: Option<String>,
        status: Option<String>,
    }
    let file = home.join("sessions").join(format!("{pid}.json"));
    let saved: Saved = serde_json::from_slice(&std::fs::read(file).ok()?).ok()?;
    (saved.pid == pid && is_id(&saved.session_id)).then(|| Session {
        id: saved.session_id,
        title: saved
            .name
            .map(|name| name.trim().to_owned())
            .filter(|name| !name.is_empty()),
        is_working: saved.status.as_deref() == Some("busy"),
        folder: saved.cwd,
    })
}

/// Writes a command the way it would be typed in `shell`. None when that
/// can't be done faithfully.
pub fn quote(arguments: &[String], shell: &str) -> Option<String> {
    let is_posix = matches!(shell, "zsh" | "bash" | "sh" | "dash" | "ksh" | "mksh");
    let words: Option<Vec<String>> = arguments
        .iter()
        .enumerate()
        .map(|(at, word)| {
            // The line editor would take these for keys.
            if word.contains(char::is_control) {
                return None;
            }
            let is_plain = !word.is_empty()
                && !word.starts_with('=')
                && (!word.contains('=') || (at > 0 && word.starts_with('-')))
                && word
                    .chars()
                    .all(|letter| letter.is_ascii_alphanumeric() || "_-+=:,./@%".contains(letter));
            if is_plain {
                return Some(word.clone());
            }
            if !is_posix && word.contains(['\'', '\\']) {
                return None;
            }
            Some(format!("'{}'", word.replace('\'', r"'\''")))
        })
        .collect();
    words
        .filter(|words| !words.is_empty())
        .map(|words| words.join(" "))
}

/// `tmux` or `screen`, by a command.
pub fn multiplexer(command: &str) -> Option<&'static str> {
    match names::host_name(command, None).as_str() {
        "tmux" => Some("tmux"),
        "screen" => Some("screen"),
        _ => None,
    }
}

/// The flags that say which `tmux` server is meant.
fn tmux_server(arguments: &[String]) -> Vec<String> {
    let mut words = arguments.iter().skip(1);
    while let Some(word) = words.next() {
        match word.as_str() {
            "-L" | "-S" => {
                return words
                    .next()
                    .map(|name| vec![word.clone(), name.clone()])
                    .unwrap_or_default();
            }
            "-f" | "-c" | "-T" => {
                words.next();
            }
            _ if word.starts_with('-') => {}
            // What comes after its command isn't about the server.
            _ => break,
        }
    }
    Vec::new()
}

/// Finds a terminal's session in lines of `tty<tab>session`.
fn tmux_session(lines: &str, tty: &str) -> Option<String> {
    lines.lines().find_map(|line| {
        let (path, session) = line.split_once('\t')?;
        (path.strip_prefix("/dev/")? == tty).then(|| session.to_owned())
    })
}

/// The conversation in the name of one of Codex's own files.
fn codex_session(file: &str) -> Option<&str> {
    let name = file.rsplit('/').next()?;
    let stem = name.strip_prefix("rollout-")?.strip_suffix(".jsonl")?;
    // `2026-12-25T15-40-00-<uuid>`
    let id = stem.get(stem.len().checked_sub(36)?..)?;
    is_id(id).then_some(id)
}

/// Works out what to run here for a terminal outside rcode.
#[cfg(unix)]
pub fn plan(listed: &Listed, all: &[Process]) -> Result<Plan, String> {
    use crate::cli::environment;

    let kind = listed
        .open_as
        .ok_or("What runs in this terminal can’t be opened in rcode.")?;
    let shell = std::env::var("SHELL").unwrap_or_default();
    let shell = names::host_name(&shell, None);
    let plan = |command: Option<String>, folder: Option<&String>| {
        // Known before anything ends there.
        if let Some(folder) = folder.filter(|folder| !Path::new(folder).is_dir()) {
            return Err(format!("{folder} isn’t there anymore."));
        }
        command
            .map(|command| Plan {
                kind,
                command,
                folder: folder.cloned(),
            })
            .ok_or_else(|| "This command can’t be typed again as it is.".to_owned())
    };
    match kind {
        OpenAs::Rerun => plan(
            quote(&listed.arguments, &shell),
            listed.start_folder.as_ref().or(listed.folder.as_ref()),
        ),
        OpenAs::Resume => {
            let command = listed.command.as_deref().unwrap_or_default();
            let agent = command.split_whitespace().next().unwrap_or_default();
            let id = match (&listed.session, listed.running) {
                (Some(session), _) => Some(session.id.clone()),
                (None, Some(pid)) if agent == "codex" => {
                    // The first is its own; the rest are its subagents'.
                    let mut files = processes::open_files(pid);
                    files.retain(|file| codex_session(file).is_some());
                    files.sort_by(|a, b| a.rsplit('/').next().cmp(&b.rsplit('/').next()));
                    files
                        .first()
                        .and_then(|file| codex_session(file))
                        .map(str::to_owned)
                }
                _ => None,
            }
            .or_else(|| session_in(&listed.arguments))
            .ok_or("This session has nothing to continue yet.")?;
            if agent == "claude" && !has_transcript(&claude_home(), &id) {
                return Err("This session has nothing to continue yet.".into());
            }
            let folder = listed.session.as_ref().and_then(|one| one.folder.as_ref());
            plan(
                resume_command(agent, &id),
                folder.or(listed.folder.as_ref()),
            )
        }
        OpenAs::Attach => {
            let (name, server) = listed.multiplexer.ok_or("Its session couldn’t be found.")?;
            let command = if name == "screen" {
                let session = screen_session(listed, server, all)
                    .ok_or("Its screen session couldn’t be found.")?;
                vec!["screen".to_owned(), "-x".to_owned(), session]
            } else {
                let environment = environment::get(false);
                let tmux = environment
                    .resolve("tmux")
                    .ok_or("tmux couldn’t be found.")?;
                let from = server.or(listed.running).unwrap_or(listed.pid);
                let flags = tmux_server(&processes::arguments(from).unwrap_or_default());
                let tty = listed.tty.as_deref().unwrap_or_default();
                let ask = |question: &[&str]| {
                    let mut command = environment.command(&tmux);
                    command.args(&flags).args(question);
                    processes::read(command).and_then(|answer| tmux_session(&answer, tty))
                };
                let session = match server {
                    Some(_) => ask(&["list-panes", "-a", "-F", "#{pane_tty}\t#{session_name}"]),
                    None => ask(&["list-clients", "-F", "#{client_tty}\t#{session_name}"]),
                }
                .ok_or("Its tmux session couldn’t be found.")?;
                let mut command = vec!["tmux".to_owned()];
                command.extend(flags);
                command.extend(["attach".into(), "-t".into(), format!("={session}")]);
                command
            };
            plan(quote(&command, &shell), listed.folder.as_ref())
        }
    }
}

/// What to pass `screen -x` for the session a terminal is in or shows.
#[cfg(unix)]
fn screen_session(listed: &Listed, server: Option<u32>, all: &[Process]) -> Option<String> {
    if let Some(server) = server {
        return Some(server.to_string());
    }
    let client = listed.running?;
    let is_server = |one: &&Process| {
        one.command
            .split('/')
            .next_back()
            .is_some_and(|name| name.starts_with("SCREEN"))
    };
    let servers: Vec<&Process> = all.iter().filter(is_server).collect();
    if let Some(own) = servers.iter().find(|one| one.parent == client) {
        return Some(own.pid.to_string());
    }
    let named = listed
        .arguments
        .iter()
        .skip_while(|word| !matches!(word.as_str(), "-r" | "-x" | "-R" | "-S" | "-dr" | "-DR"))
        .nth(1)
        .filter(|name| !name.starts_with('-'));
    match (named, servers.as_slice()) {
        (Some(name), _) => Some(name.clone()),
        (None, [only]) => Some(only.pid.to_string()),
        _ => None,
    }
}

#[cfg(unix)]
pub fn claude_home() -> std::path::PathBuf {
    crate::cli::environment::get(false).data_home("CLAUDE_CONFIG_DIR", ".claude")
}

/// Whether Claude Code saved anything of a conversation. One without a
/// message can't be resumed.
#[cfg(unix)]
fn has_transcript(home: &Path, id: &str) -> bool {
    std::fs::read_dir(home.join("projects")).is_ok_and(|projects| {
        projects
            .flatten()
            .any(|project| project.path().join(format!("{id}.jsonl")).is_file())
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const ID: &str = "a32bda69-a427-4257-8b47-81511ddc7a52";

    fn words(list: &[&str]) -> Vec<String> {
        list.iter().map(|word| (*word).to_owned()).collect()
    }

    #[test]
    fn a_command_is_typed_as_it_was() {
        let cases: [(&[&str], &str); 7] = [
            (&["bun", "run", "dev"], "bun run dev"),
            (
                &["vite", "--port=5173", "--host"],
                "vite --port=5173 --host",
            ),
            (&["echo", "two words", ""], "echo 'two words' ''"),
            (&["echo", "it's $HOME `x`"], r"echo 'it'\''s $HOME `x`'"),
            (&["env", "A=1", "x"], "env 'A=1' x"),
            (
                &["ls", "*.ts", "~", "=ls", "a;b"],
                "ls '*.ts' '~' '=ls' 'a;b'",
            ),
            (&["say", "ñ"], "say 'ñ'"),
        ];
        for (arguments, wanted) in cases {
            assert_eq!(quote(&words(arguments), "zsh").as_deref(), Some(wanted));
        }
        assert_eq!(quote(&words(&["echo", "a\nb"]), "zsh"), None);
        assert_eq!(quote(&words(&["echo", "\u{3}"]), "zsh"), None);
        assert_eq!(quote(&words(&["echo", r"a\b"]), "fish"), None);
        assert_eq!(
            quote(&words(&["echo", "a b"]), "fish").as_deref(),
            Some("echo 'a b'")
        );
        assert_eq!(quote(&[], "zsh"), None);
    }

    /// The shell reads back exactly what was quoted.
    #[cfg(unix)]
    #[test]
    fn a_real_shell_reads_the_same_words() {
        let wanted = words(&[
            "printf", "%s|", "a b", "it's", "$HOME", "*", "=ls", "", "\\n", "!x", "#", "ñ",
        ]);
        let typed = quote(&wanted, "sh").unwrap();
        let output = std::process::Command::new("/bin/sh")
            .args(["-c", &typed])
            .output()
            .unwrap();
        assert_eq!(
            String::from_utf8(output.stdout).unwrap(),
            wanted[2..].join("|") + "|"
        );
    }

    #[test]
    fn an_agent_says_which_conversation_it_has() {
        let found = |list: &[&str]| session_in(&words(list));
        assert_eq!(
            found(&["claude", "--settings", "x", "--resume", ID]),
            Some(ID.into())
        );
        assert_eq!(
            found(&["claude", &format!("--resume={ID}")]),
            Some(ID.into())
        );
        assert_eq!(found(&["node", "/x/codex", "resume", ID]), Some(ID.into()));
        assert_eq!(found(&["claude", "--resume"]), None);
        assert_eq!(found(&["claude", "--resume", "--verbose"]), None);
        assert_eq!(found(&["claude", "--resume", "$(rm -rf 12345)"]), None);
        assert_eq!(
            resume_command("claude", ID),
            Some(format!("claude --resume {ID}"))
        );
        assert_eq!(
            resume_command("codex", ID),
            Some(format!("codex resume {ID}"))
        );
        assert_eq!(resume_command("agy", ID), None);
        assert_eq!(resume_command("claude", "x; rm 12345"), None);
        assert_eq!(
            codex_session(&format!(
                "/h/.codex/sessions/2026/12/25/rollout-2026-12-25T15-40-00-{ID}.jsonl"
            )),
            Some(ID)
        );
        assert_eq!(codex_session("/h/.codex/history.jsonl"), None);
    }

    #[test]
    fn claude_writes_down_its_session() {
        let home = tempfile::tempdir().unwrap();
        std::fs::create_dir(home.path().join("sessions")).unwrap();
        let save = |pid: u32, text: String| {
            std::fs::write(home.path().join(format!("sessions/{pid}.json")), text).unwrap();
        };
        save(
            5,
            format!(
                r#"{{"pid":5,"sessionId":"{ID}","cwd":"/work","name":"Fix it","status":"busy","new":1}}"#
            ),
        );
        save(6, format!(r#"{{"pid":7,"sessionId":"{ID}"}}"#));
        save(8, "not json".into());
        assert_eq!(
            claude_session(home.path(), 5),
            Some(Session {
                id: ID.into(),
                title: Some("Fix it".into()),
                is_working: true,
                folder: Some("/work".into()),
            })
        );
        for pid in [6, 8, 9] {
            assert_eq!(claude_session(home.path(), pid), None);
        }
    }

    #[test]
    fn a_tmux_session_is_found_by_its_terminal() {
        let lines = "/dev/ttys001\twork\n/dev/ttys010\tmy site\n";
        assert_eq!(tmux_session(lines, "ttys010").as_deref(), Some("my site"));
        assert_eq!(tmux_session(lines, "ttys01"), None);
        assert_eq!(
            tmux_server(&words(&["tmux", "-L", "x", "attach"])),
            ["-L", "x"]
        );
        assert_eq!(
            tmux_server(&words(&["tmux", "-2", "-f", "c", "-S", "/s", "new"])),
            ["-S", "/s"]
        );
        assert!(tmux_server(&words(&["tmux", "new", "-S", "x"])).is_empty());
        assert_eq!(multiplexer("SCREEN -S x"), Some("screen"));
        assert_eq!(multiplexer("tmux: server"), Some("tmux"));
        assert_eq!(multiplexer("vim screen"), None);
    }
}
