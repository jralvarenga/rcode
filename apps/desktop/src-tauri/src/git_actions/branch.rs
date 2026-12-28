//! Makes a branch from what is checked out.
use super::status::read_status;
use super::{WRITE_TIMEOUT, read, run, try_read};
use crate::workspaces::{find_branch, git_error};

/// Unlike `switch_branch`, the new branch starts from HEAD, so commits made
/// on the default branch come along and that branch stays where it was.
pub fn create_here(folder: &str, name: &str) -> Result<(), String> {
    let status = read_status(folder)?.ok_or("This folder isn't in a Git repository.")?;
    let root = status.root.as_str();
    if name.is_empty()
        || name.starts_with('-')
        || try_read(root, &["check-ref-format", "--branch", name]).is_none()
    {
        return Err(format!("{name} isn't a valid branch name."));
    }
    let reference = format!("refs/heads/{name}");
    if try_read(root, &["show-ref", "--verify", "--quiet", &reference]).is_some() {
        return Err(format!("A branch named {name} exists already."));
    }
    let base = status
        .default_branch
        .as_deref()
        .and_then(|main| find_branch(root, main));
    if status.head.is_none() {
        // Before the first commit there is nothing to start from.
        read(root, &["symbolic-ref", "HEAD", &reference])?;
    } else {
        let result = run(
            root,
            &["switch", "--no-track", "--create", name],
            None,
            WRITE_TIMEOUT,
        )?;
        if !result.success() {
            return Err(if result.status.is_none() {
                "Git took too long to make the branch.".into()
            } else {
                git_error(&result)
            });
        }
    }
    if let Some(base) = base {
        // The checkout's changes are read against where its work started.
        let _ = read(
            root,
            &["config", &format!("branch.{name}.rcode-base"), &base],
        );
    }
    Ok(())
}
