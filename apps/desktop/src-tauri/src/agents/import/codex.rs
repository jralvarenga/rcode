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
    collections::{HashMap, HashSet},
    path::{Path, PathBuf},
};

/// How much of a file is read to find its first message.
const HEAD: u64 = 2 * 1024 * 1024;
const ID_LENGTH: usize = 36;

fn home(env: &Environment) -> PathBuf {
    env.data_home("CODEX_HOME", ".codex")
}

#[derive(Default)]
struct Rollouts {
    /// The latest file of every conversation, by the conversation's id.
    latest: HashMap<String, PathBuf>,
    /// Every file by its own id, archived ones included, since a conversation
    /// can go on from any of them.
    all: HashMap<String, PathBuf>,
}

impl Rollouts {
    fn find(env: &Environment) -> Self {
        let mut found = Self::default();
        for path in rollouts(home(env).join("sessions")) {
            let Some((thread, rollout)) = ids(&path) else {
                continue;
            };
            let age = |path: &Path| (modified(path), path.to_owned());
            match found.latest.get(thread) {
                Some(other) if age(other) > age(&path) => {}
                _ => {
                    found.latest.insert(thread.to_owned(), path.clone());
                }
            }
            found.all.insert(rollout.to_owned(), path.clone());
        }
        for path in rollouts(home(env).join("archived_sessions")) {
            if let Some((_, rollout)) = ids(&path) {
                found
                    .all
                    .entry(rollout.to_owned())
                    .or_insert_with(|| path.clone());
            }
        }
        found
    }
}

/// Every file in a folder and the ones inside of it.
fn rollouts(folder: PathBuf) -> Vec<PathBuf> {
    let mut files = Vec::new();
    let mut folders = vec![folder];
    while let Some(folder) = folders.pop() {
        for path in entries(&folder) {
            if path.is_dir() && !path.is_symlink() {
                folders.push(path);
            } else {
                files.push(path);
            }
        }
    }
    files
}

/// Reads the ids of the conversation and of the file itself. The first file is
/// `rollout-<time>-<thread>.jsonl` and shares its conversation's. The ones
/// after going back are `rollout-<time>-<thread>_<rollout>.jsonl`.
fn ids(path: &Path) -> Option<(&str, &str)> {
    let name = path.file_name()?.to_str()?;
    let name = name.strip_suffix(".zst").unwrap_or(name);
    let name = name.strip_prefix("rollout-")?.strip_suffix(".jsonl")?;
    let (name, rollout) = match name.split_once('_') {
        Some((name, rollout)) => (name, Some(rollout)),
        None => (name, None),
    };
    let thread = name.get(name.len().checked_sub(ID_LENGTH)?..)?;
    let is_id = |id: &str| {
        id.len() == ID_LENGTH
            && id.chars().enumerate().all(|(index, ch)| match index {
                8 | 13 | 18 | 23 => ch == '-',
                _ => ch.is_ascii_hexdigit(),
            })
    };
    let rollout = rollout.unwrap_or(thread);
    (is_id(thread) && is_id(rollout)).then_some((thread, rollout))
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
    let rollouts = Rollouts::find(env);
    let files: Vec<_> = rollouts.latest.iter().collect();
    each(&files, |(id, path)| {
        describe(id, path, names.get(*id).cloned(), &rollouts)
    })
}

fn describe(id: &str, path: &Path, name: Option<String>, rollouts: &Rollouts) -> Option<Session> {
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
        None => inherited(meta, rollouts, HEAD)
            .into_iter()
            .chain(records)
            .find_map(|record| title_of(typed(&message(&record)?.0)))?,
    });
    Some(session)
}

/// The records a conversation took from the file it had before the person went
/// back, which is a part of its start. Without all of them it's told without
/// any, instead of with a gap.
fn inherited(meta: &Value, rollouts: &Rollouts, limit: u64) -> Vec<Value> {
    let mut meta = meta.clone();
    let mut parts = Vec::new();
    let mut seen = HashSet::new();
    loop {
        let base = &meta["history_base"];
        let (Some(rollout), Some(end)) =
            (base["thread_id"].as_str(), base["end_byte_offset"].as_u64())
        else {
            break;
        };
        let part = rollouts
            .all
            .get(rollout)
            .filter(|_| seen.insert(rollout.to_owned()))
            .and_then(|path| records(path, end.min(limit)));
        let Some(part) = part else {
            return Vec::new();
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
    let rollouts = Rollouts::find(env);
    let path = rollouts.latest.get(session)?;
    let meta = records(path, HEAD)?.find(|record| record["type"] == "session_meta")?;
    let inherited = inherited(&meta["payload"], &rollouts, u64::MAX);
    Some(replay(
        inherited.into_iter().chain(records(path, u64::MAX)?),
    ))
}
