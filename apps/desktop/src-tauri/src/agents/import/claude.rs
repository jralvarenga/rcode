//! Claude Code keeps a file per conversation, in a folder per project.
use super::{Environment, Session, each, entries, modified, records, title_of};
use crate::agents::sessions::{
    claude::replay::{abandoned, is_hidden, prompt, replay},
    replay::Transcript,
};
use serde_json::Value;
use std::{
    fs::File,
    io::{Read, Seek, SeekFrom},
    path::{Path, PathBuf},
};

/// How much of a file is read to find its folder and its first message, which
/// can have images before it.
const HEAD: u64 = 2 * 1024 * 1024;
/// Titles are written again at the end as the conversation goes on.
const TAIL: u64 = 64 * 1024;

fn files(env: &Environment) -> Vec<PathBuf> {
    let projects = env
        .data_home("CLAUDE_CONFIG_DIR", ".claude")
        .join("projects");
    entries(&projects)
        .iter()
        .flat_map(|project| entries(project))
        .filter(|path| {
            path.extension()
                .is_some_and(|extension| extension == "jsonl")
        })
        .collect()
}

pub fn list(env: &Environment) -> Vec<Session> {
    let mut sessions = each(&files(env), |path| describe(path));
    // One that was moved to a worktree can be in two folders.
    sessions.sort_by_key(|session| std::cmp::Reverse(session.updated_at));
    let mut seen = std::collections::HashSet::new();
    sessions.retain(|session| seen.insert(session.id.clone()));
    sessions
}

fn text<'a>(record: &'a Value, key: &str) -> Option<&'a str> {
    record[key].as_str().filter(|text| !text.trim().is_empty())
}

fn describe(path: &Path) -> Option<Session> {
    let id = path.file_stem()?.to_str()?.to_owned();
    let (mut cwd, mut branch, mut first) = (None, None, None);
    let (mut named, mut generated) = (None, None);
    for record in records(path, HEAD)? {
        // Made by a program, like rcode's own summaries.
        if record["entrypoint"] == "sdk-cli" {
            return None;
        }
        cwd = cwd.or_else(|| text(&record, "cwd").map(str::to_owned));
        branch = branch.or_else(|| text(&record, "gitBranch").map(str::to_owned));
        named = title(&record, "customTitle").or(named);
        generated = title(&record, "aiTitle").or(generated);
        if first.is_none() && !is_hidden(&record) {
            first = prompt(&record);
        }
        if cwd.is_some() && first.is_some() {
            break;
        }
    }
    let first = first?;
    for record in tail(path) {
        named = title(&record, "customTitle").or(named);
        generated = title(&record, "aiTitle").or(generated);
        branch = text(&record, "gitBranch").map(str::to_owned).or(branch);
    }
    let mut session = Session::new(id, &cwd?, modified(path));
    session.title = named.or(generated).or_else(|| title_of(&first));
    // Nothing is checked out.
    session.branch = branch.filter(|branch| branch != "HEAD");
    Some(session)
}

fn title(record: &Value, key: &str) -> Option<String> {
    title_of(text(record, key)?)
}

fn tail(path: &Path) -> Vec<Value> {
    let read = || {
        let mut file = File::open(path).ok()?;
        let length = file.metadata().ok()?.len();
        file.seek(SeekFrom::Start(length.saturating_sub(TAIL)))
            .ok()?;
        let mut bytes = Vec::new();
        file.take(TAIL).read_to_end(&mut bytes).ok()?;
        Some(bytes)
    };
    read()
        .unwrap_or_default()
        .split(|byte| *byte == b'\n')
        .filter_map(|line| serde_json::from_slice(line).ok())
        .collect()
}

pub fn read(env: &Environment, session: &str) -> Option<Transcript> {
    let path = files(env)
        .into_iter()
        .filter(|path| path.file_stem().is_some_and(|name| name == session))
        .max_by_key(|path| modified(path))?;
    // Read twice, since a conversation can be too big to hold.
    let left = abandoned(records(&path, u64::MAX)?);
    let kept = records(&path, u64::MAX)?
        .filter(|record| record["uuid"].as_str().is_none_or(|id| !left.contains(id)));
    Some(replay(kept))
}
