//! Codex keeps a rollout file per conversation, in a folder per day. Old ones
//! are compressed. One the person went back in has a file per time they did.
// Finding them follows T3 Code's session scanner.
// Copyright (c) 2026 T3 Tools Inc. SPDX-License-Identifier: MIT.
// See THIRD_PARTY_NOTICES.
use super::{Environment, Session, each, entries, modified, records, title_of};
use crate::agents::sessions::{
    codex::replay::{message, replay, typed},
    replay::Transcript,
};
use serde_json::Value;
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
};

/// How much of a file is read to find its first message.
const HEAD: u64 = 2 * 1024 * 1024;
const ID_LENGTH: usize = 36;

fn home(env: &Environment) -> PathBuf {
    env.data_home("CODEX_HOME", ".codex")
}

/// The latest file of every conversation.
fn files(env: &Environment) -> HashMap<String, PathBuf> {
    let mut files: HashMap<String, PathBuf> = HashMap::new();
    let mut folders = vec![home(env).join("sessions")];
    while let Some(folder) = folders.pop() {
        for path in entries(&folder) {
            if path.is_dir() && !path.is_symlink() {
                folders.push(path);
            } else if let Some(id) = thread_id(&path) {
                let age = |path: &Path| (modified(path), path.to_owned());
                match files.get(id) {
                    Some(other) if age(other) > age(&path) => {}
                    _ => {
                        files.insert(id.to_owned(), path);
                    }
                }
            }
        }
    }
    files
}

/// Reads it from `rollout-<time>-<thread>.jsonl` or, after going back,
/// `rollout-<time>-<thread>_<rollout>.jsonl`.
fn thread_id(path: &Path) -> Option<&str> {
    let name = path.file_name()?.to_str()?;
    let name = name.strip_suffix(".zst").unwrap_or(name);
    let name = name.strip_prefix("rollout-")?.strip_suffix(".jsonl")?;
    let name = name.split_once('_').map_or(name, |(name, _)| name);
    let id = name.get(name.len().checked_sub(ID_LENGTH)?..)?;
    let is_id = id.chars().enumerate().all(|(index, ch)| match index {
        8 | 13 | 18 | 23 => ch == '-',
        _ => ch.is_ascii_hexdigit(),
    });
    is_id.then_some(id)
}

pub fn list(env: &Environment) -> Vec<Session> {
    // One more line is added with every new name.
    let names: HashMap<_, _> = records(&home(env).join("session_index.jsonl"), u64::MAX)
        .into_iter()
        .flatten()
        .filter_map(|record| {
            let name = title_of(record["thread_name"].as_str()?)?;
            Some((record["id"].as_str()?.to_owned(), name))
        })
        .collect();
    let all = files(env);
    let files: Vec<_> = all.iter().collect();
    each(&files, |(id, path)| {
        describe(id, path, names.get(*id).cloned(), &all)
    })
}

fn describe(
    id: &str,
    path: &Path,
    name: Option<String>,
    files: &HashMap<String, PathBuf>,
) -> Option<Session> {
    let mut records = records(path, HEAD)?;
    let meta = records.find(|record| record["type"] == "session_meta")?;
    let meta = &meta["payload"];
    let source = &meta["source"];
    // Subagents belong to another one, and `exec` runs for a program.
    if source.is_object() && (source["subagent"].is_object() || source["subAgent"].is_object())
        || source["subagent"].is_string()
        || source == "exec"
        || meta["originator"] == "rcode"
    {
        return None;
    }
    let mut session = Session::new(id.to_owned(), meta["cwd"].as_str()?, modified(path));
    session.branch = meta["git"]["branch"].as_str().map(str::to_owned);
    session.title = Some(match name {
        Some(name) => name,
        // What it inherits is before its own records.
        None => inherited(meta, files, HEAD)
            .into_iter()
            .chain(records)
            .find_map(|record| title_of(typed(&message(&record)?.0)))?,
    });
    Some(session)
}

/// The records a conversation took from the file it had before the person went
/// back, which is a part of its start.
fn inherited(meta: &Value, files: &HashMap<String, PathBuf>, limit: u64) -> Vec<Value> {
    let mut meta = meta.clone();
    let mut parts = Vec::new();
    // They can follow one another, but never for long.
    for _ in 0..20 {
        let base = &meta["history_base"];
        let (Some(thread), Some(end)) =
            (base["thread_id"].as_str(), base["end_byte_offset"].as_u64())
        else {
            break;
        };
        let Some(part) = files
            .get(thread)
            .and_then(|path| records(path, end.min(limit)))
        else {
            break;
        };
        let (metas, part): (Vec<_>, Vec<_>) =
            part.partition(|record: &Value| record["type"] == "session_meta");
        parts.push(part);
        meta = metas
            .first()
            .map(|record| record["payload"].clone())
            .unwrap_or_default();
    }
    parts.into_iter().rev().flatten().collect()
}

pub fn read(env: &Environment, session: &str) -> Option<Transcript> {
    let files = files(env);
    let path = files.get(session)?;
    let meta = records(path, HEAD)?.find(|record| record["type"] == "session_meta")?;
    let inherited = inherited(&meta["payload"], &files, u64::MAX);
    Some(replay(
        inherited.into_iter().chain(records(path, u64::MAX)?),
    ))
}
