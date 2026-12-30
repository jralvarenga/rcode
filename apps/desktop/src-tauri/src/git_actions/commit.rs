//! Commits the files a person chose, and only those.
use super::status::{FileStatus, GitStatus, Operation, read_status};
use super::{WRITE_TIMEOUT, output_of, pathspec_file, read, run};
use crate::checkouts::{addable, forgotten};
use std::collections::BTreeSet;

pub fn commit(
    folder: &str,
    message: &str,
    paths: &[String],
    expected_branch: &str,
) -> Result<String, String> {
    let status = read_status(folder)?.ok_or("This folder isn't in a Git repository.")?;
    check(&status, message, expected_branch)?;
    let chosen = choose(&status, paths)?;
    let root = status.root.as_str();
    // Git can only commit some files while it isn't finishing something else.
    let is_finishing = status.operation.is_some();
    if is_finishing && chosen.len() < every_path(&status).len() {
        return Err(format!(
            "Git can't commit only some files during {}. Choose all of them.",
            describe(status.operation)
        ));
    }
    let untracked: Vec<String> = status
        .files
        .iter()
        .filter(|file| file.status == FileStatus::Untracked && chosen.contains(&file.path))
        .map(|file| file.path.clone())
        .collect();
    let chosen: Vec<String> = chosen.into_iter().collect();
    let forgotten = forgotten(root, &chosen)?;
    // Git can't name the files then, so what is staged is what is committed.
    let takes_index = is_finishing || !forgotten.is_empty();
    let listed: Vec<String> = if takes_index {
        let rest: Vec<String> = chosen
            .into_iter()
            .filter(|path| !forgotten.contains(path))
            .collect();
        addable(root, &rest)?
    } else {
        chosen
    };
    let list = pathspec_file(&listed)?;
    let list_path = list.path().to_string_lossy().into_owned();
    let from_file = format!("--pathspec-from-file={list_path}");
    let untracked_list = pathspec_file(&untracked)?;
    let untracked_from = format!(
        "--pathspec-from-file={}",
        untracked_list.path().to_string_lossy()
    );
    let mut args = vec!["commit", "--file=-", "--cleanup=whitespace"];
    if takes_index {
        // Everything that is staged is chosen, and the rest goes along.
        if !listed.is_empty() {
            read(root, &["add", "--all", &from_file, "--pathspec-file-nul"])?;
        }
    } else {
        if !untracked.is_empty() {
            // `commit --only` takes only files git knows of.
            read(
                root,
                &[
                    "add",
                    "--intent-to-add",
                    &untracked_from,
                    "--pathspec-file-nul",
                ],
            )?;
        }
        args.extend(["--only", &from_file, "--pathspec-file-nul"]);
    }
    let result = run(root, &args, Some(message), WRITE_TIMEOUT);
    let failure = match &result {
        Ok(result) if result.success() => None,
        Ok(result) if result.status.is_none() => Some(
            "The commit took longer than ten minutes, so rcode stopped it. Its hooks may be waiting for something."
                .to_owned(),
        ),
        Ok(result) => Some(format!("Git didn't commit:\n{}", output_of(result))),
        Err(error) => Some(error.clone()),
    };
    if let Some(failure) = failure {
        // Files that weren't tracked go back to how they were.
        if !untracked.is_empty() {
            let _ = read(
                root,
                &[
                    "rm",
                    "--cached",
                    "--quiet",
                    "--ignore-unmatch",
                    &untracked_from,
                    "--pathspec-file-nul",
                ],
            );
        }
        return Err(failure);
    }
    Ok(read(root, &["rev-parse", "HEAD"])?.trim().to_owned())
}

fn check(status: &GitStatus, message: &str, expected_branch: &str) -> Result<(), String> {
    match status.branch.as_deref() {
        None => return Err("This checkout isn't on a branch. Make one before committing.".into()),
        Some(branch) if branch != expected_branch => {
            return Err(format!(
                "This checkout is on {branch} now, not {expected_branch}. Look at it again before committing."
            ));
        }
        Some(_) => {}
    }
    if message.trim().is_empty() {
        return Err("Write a commit message first.".into());
    }
    if status.operation == Some(Operation::Rebase) {
        return Err("A rebase is in progress. Finish or abort it before committing.".into());
    }
    if status.has_conflicts() {
        return Err("Some files still have conflicts. Resolve them before committing.".into());
    }
    Ok(())
}

/// The chosen paths, each of which must be in the status. A rename brings
/// both of its names, so neither half is left behind.
fn choose(status: &GitStatus, paths: &[String]) -> Result<BTreeSet<String>, String> {
    if paths.is_empty() {
        return Err("Choose at least one file to commit.".into());
    }
    let known = every_path(status);
    let mut chosen = BTreeSet::new();
    for path in paths {
        if !known.contains(path) {
            return Err(format!("{path} has no changes to commit anymore."));
        }
        chosen.insert(path.clone());
    }
    for file in &status.files {
        if let Some(previous) = &file.previous_path
            && file.status == FileStatus::Renamed
            && (chosen.contains(&file.path) || chosen.contains(previous))
        {
            chosen.insert(file.path.clone());
            chosen.insert(previous.clone());
        }
    }
    Ok(chosen)
}

/// Every path the status names, both names of a rename included.
fn every_path(status: &GitStatus) -> BTreeSet<String> {
    status
        .files
        .iter()
        .flat_map(|file| {
            let previous = (file.status == FileStatus::Renamed)
                .then(|| file.previous_path.clone())
                .flatten();
            std::iter::once(file.path.clone()).chain(previous)
        })
        .collect()
}

fn describe(operation: Option<Operation>) -> &'static str {
    match operation {
        Some(Operation::Merge) => "a merge",
        Some(Operation::CherryPick) => "a cherry-pick",
        Some(Operation::Revert) => "a revert",
        Some(Operation::Rebase) => "a rebase",
        None => "this",
    }
}
