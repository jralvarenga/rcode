//! Pushes a branch to the branch of the same name on its remote.
use super::status::{Operation, read_status};
use super::{WRITE_TIMEOUT, output_of, quiet, run_command, try_read};
use crate::cli::environment;
use crate::workspaces::git_error;

/// Returns the remote and the branch it pushed.
pub fn push(folder: &str, expected_branch: &str) -> Result<(String, String), String> {
    let status = read_status(folder)?.ok_or("This folder isn't in a Git repository.")?;
    let branch = match status.branch.as_deref() {
        None => return Err("This checkout isn't on a branch, so there's nothing to push.".into()),
        Some(branch) if branch != expected_branch => {
            return Err(format!(
                "This checkout is on {branch} now, not {expected_branch}. Look at it again before pushing."
            ));
        }
        Some(branch) => branch.to_owned(),
    };
    if status.head.is_none() {
        return Err("There are no commits to push yet.".into());
    }
    if status.operation == Some(Operation::Rebase) {
        return Err("A rebase is in progress. Finish or abort it before pushing.".into());
    }
    let remote = status
        .remote
        .clone()
        .ok_or("This repository has no remote to push to.")?;
    let root = status.root.as_str();
    // What a branch pulls from stays when it's pushed to another remote.
    let follows = try_read(
        root,
        &["config", "--get", &format!("branch.{branch}.remote")],
    );
    let is_followed =
        follows.is_none_or(|follows| [remote.as_str(), "."].contains(&follows.trim()));
    let args = arguments(&remote, &branch, is_followed);
    let env = environment::get(false);
    let git = env.resolve("git").ok_or("Git isn't installed.")?;
    let mut command = env.command(&git);
    quiet(&mut command);
    let has_ssh = command
        .get_envs()
        .any(|(key, value)| (key == "GIT_SSH_COMMAND" || key == "GIT_SSH") && value.is_some())
        || try_read(root, &["config", "--get", "core.sshCommand"]).is_some();
    if !has_ssh {
        // ssh asks for passphrases and new host keys on a terminal there isn't.
        command.env("GIT_SSH_COMMAND", "ssh -o BatchMode=yes");
    }
    command.args(&args).current_dir(root);
    let result = run_command(command, None, WRITE_TIMEOUT).ok_or("Git couldn't start the push.")?;
    if result.success() {
        return Ok((remote, branch));
    }
    if result.status.is_none() {
        return Err("The push took longer than ten minutes, so rcode stopped it.".into());
    }
    Err(explain(&result.text()).unwrap_or_else(|| {
        let reason = git_error(&result);
        if reason.is_empty() {
            format!("Git didn't push:\n{}", output_of(&result))
        } else {
            format!("Git didn't push: {reason}")
        }
    }))
}

/// Never forced, and always to the branch's own name, even when it tracks
/// another one, like `origin/main` for a branch made from it.
pub fn arguments(remote: &str, branch: &str, sets_upstream: bool) -> Vec<String> {
    let refspec = format!("refs/heads/{branch}:refs/heads/{branch}");
    let mut args = vec!["push", "--porcelain"];
    if sets_upstream {
        args.push("--set-upstream");
    }
    args.extend([remote, &refspec]);
    args.into_iter().map(str::to_owned).collect()
}

/// What `--porcelain` says about a refused branch: `!` starts its line.
pub fn explain(stdout: &str) -> Option<String> {
    let line = stdout.lines().find(|line| line.starts_with("!\t"))?;
    let summary = line.splitn(3, '\t').nth(2).unwrap_or_default();
    if summary.starts_with("[rejected]") {
        return Some(
            "The remote has commits this checkout doesn't. Pull them first, then push again."
                .into(),
        );
    }
    let reason = summary
        .strip_prefix("[remote rejected]")
        .map(|reason| reason.trim().trim_start_matches('(').trim_end_matches(')'))
        .filter(|reason| !reason.is_empty());
    Some(match reason {
        Some(reason) => format!("The remote refused the push: {reason}."),
        None => format!("The remote refused the push: {}", summary.trim()),
    })
}
