//! Compare the checkout with its parent without touching the user's index.
use crate::workspaces::{git, run_git};
use serde::Serialize;
use std::{path::Path, time::Duration};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Changes {
    base: String,
    patch: String,
    additions: u64,
    deletions: u64,
    truncated: bool,
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn workspace_changes(
    folder: String,
    pull_request_base: Option<String>,
    patch: bool,
) -> Result<Option<Changes>, String> {
    crate::app::async_runtime::spawn_blocking(move || {
        crate::checkout_scans::one_at_a_time(&folder, || {
            changes(&folder, pull_request_base.as_deref(), patch)
        })
    })
    .await
    .map_err(|_| "Git didn't answer. Try again.".to_owned())?
}

fn read(folder: &str, args: &[&str]) -> Option<String> {
    let output = git(folder, args).ok()?;
    output.success().then(|| output.text().trim().to_owned())
}

pub(crate) fn resolve_base(
    folder: &str,
    branch: Option<&str>,
    pr_base: Option<&str>,
) -> Option<(String, String)> {
    let config = |key| {
        let branch = branch?;
        read(
            folder,
            &["config", "--get", &format!("branch.{branch}.{key}")],
        )
    };
    let mut candidates = Vec::new();
    if let Some(base) = pr_base {
        candidates.push(format!("refs/remotes/origin/{base}"));
        candidates.push(format!("refs/heads/{base}"));
    }
    candidates.extend(config("rcode-base"));
    candidates.extend(config("t3-merge-base-ref"));
    candidates.extend(config("t3-merge-base"));
    candidates.extend(config("gh-merge-base"));
    candidates.extend(read(
        folder,
        &["symbolic-ref", "--quiet", "refs/remotes/origin/HEAD"],
    ));
    candidates.extend(
        [
            "refs/remotes/origin/main",
            "refs/remotes/origin/master",
            "refs/heads/main",
            "refs/heads/master",
        ]
        .map(str::to_owned),
    );
    candidates.into_iter().find_map(|reference| {
        let base = read(
            folder,
            &["merge-base", "--end-of-options", &reference, "HEAD"],
        )?;
        let label = reference
            .strip_prefix("refs/remotes/")
            .or_else(|| reference.strip_prefix("refs/heads/"))
            .unwrap_or(&reference);
        Some((label.to_owned(), base))
    })
}

fn changes(
    folder: &str,
    pr_base: Option<&str>,
    include_patch: bool,
) -> Result<Option<Changes>, String> {
    let root = git(folder, &["rev-parse", "--show-toplevel"])?;
    if !root.success() {
        return if root.status.is_none() {
            Err("Git took too long to find the repository.".into())
        } else {
            Ok(None)
        };
    }
    let root_text = root.text();
    let root = root_text.trim_end_matches(['\r', '\n']);
    let branch = read(root, &["branch", "--show-current"]);
    let head = read(root, &["rev-parse", "--verify", "HEAD"]);
    let temporary = tempfile::tempdir().map_err(|e| e.to_string())?;
    let index = temporary.path().join("index");
    let run = |args: &[&str]| {
        let result = run_git(Duration::from_secs(30), root, args, Some(&index))?;
        if result.success() {
            Ok(result)
        } else if result.status.is_none() {
            Err("Git took too long to read the checkout.".to_owned())
        } else {
            Err(String::from_utf8_lossy(&result.stderr).trim().to_owned())
        }
    };
    let parent = resolve_base(
        root,
        branch.as_deref().filter(|name| !name.is_empty()),
        pr_base,
    );
    let (base, comparison) = match (parent, head.as_deref()) {
        (Some(parent), _) => parent,
        (None, Some(head)) => ("HEAD".into(), head.to_owned()),
        (None, None) => (
            "empty checkout".into(),
            read(root, &["hash-object", "-t", "tree", "--stdin"])
                .ok_or("Git couldn't resolve the empty tree.")?,
        ),
    };

    // Preserve staged paths, including ignored files explicitly added to the
    // index. Intent-to-add lets Git include untracked files in the same diff.
    let git_index = read(
        root,
        &["rev-parse", "--path-format=absolute", "--git-path", "index"],
    );
    if let Some(path) = git_index.filter(|path| Path::new(path).is_file()) {
        std::fs::copy(path, &index).map_err(|e| e.to_string())?;
    } else {
        run(&["read-tree", head.as_deref().unwrap_or("--empty")])?;
    }
    run(&["add", "--intent-to-add", "--", "."])?;

    let mut args = vec![
        "diff",
        "--no-ext-diff",
        "--no-textconv",
        "--no-color",
        "--ignore-submodules=dirty",
        "--ita-invisible-in-index",
        "--find-renames",
    ];
    let mode = args.len();
    args.push("--numstat");
    args.push(&comparison);
    args.push("--");
    let stats = run(&args)?;
    if stats.stdout.len() >= 8 * 1024 * 1024 {
        return Err("The checkout has too many changes to count.".into());
    }
    let (additions, deletions) = stats.text().lines().fold((0, 0), |(add, delete), line| {
        let mut counts = line.splitn(3, '\t');
        let mut next = || {
            counts
                .next()
                .and_then(|value| value.parse::<u64>().ok())
                .unwrap_or(0)
        };
        (add + next(), delete + next())
    });
    let (patch, truncated) = if include_patch {
        args[mode] = "--patch";
        args.splice(
            mode..mode,
            ["--src-prefix=a/", "--dst-prefix=b/", "--full-index"],
        );
        let patch = run(&args)?;
        if patch.stdout.len() >= 8 * 1024 * 1024 {
            (String::new(), true)
        } else {
            (patch.text(), false)
        }
    } else {
        (String::new(), false)
    };
    Ok(Some(Changes {
        base,
        patch,
        additions,
        deletions,
        truncated,
    }))
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn workspace_machine() -> String {
    #[cfg(target_os = "macos")]
    if let Ok(Some(name)) = crate::app::async_runtime::spawn_blocking(|| {
        let mut command = std::process::Command::new("/usr/sbin/scutil");
        command.args(["--get", "ComputerName"]);
        let output = crate::cli::process::run(
            command,
            Duration::from_secs(2),
            &Default::default(),
            None,
            |_, _, _| false,
        )?;
        output.success().then(|| output.text().trim().to_owned())
    })
    .await
    {
        return name;
    }
    std::env::var("COMPUTERNAME")
        .or_else(|_| std::env::var("HOSTNAME"))
        .unwrap_or_else(|_| "This computer".into())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScriptResult {
    output: String,
    success: bool,
    timed_out: bool,
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn run_workspace_script(
    app: crate::app::AppHandle,
    project_id: String,
    project_folder: String,
    folder: String,
    script_id: String,
    expected_command: Option<String>,
) -> Result<ScriptResult, String> {
    crate::app::async_runtime::spawn_blocking(move || {
        use crate::cli::{environment, process};
        let path = Path::new(&folder);
        if !path.is_absolute() || !path.is_dir() {
            return Err("The checkout folder doesn't exist anymore.".into());
        }
        let script =
            crate::history::workspace_script(&app, &project_id, &project_folder, &script_id)?;
        verify_script_command(&script, expected_command.as_deref())?;
        if folder != project_folder && !crate::worktrees::is_worktree_of(&project_folder, &folder) {
            return Err("This folder isn't a worktree of the project.".into());
        }
        let env = environment::get(false);
        let (shell, flag) = if cfg!(windows) {
            ("cmd.exe", "/C")
        } else {
            ("sh", "-c")
        };
        let shell = env
            .resolve(shell)
            .ok_or("Couldn't find the system shell.")?;
        let mut command = env.command(&shell);
        command.args([flag, &script]).current_dir(path);
        let result = process::run(
            command,
            Duration::from_secs(120),
            &Default::default(),
            None,
            |_, _, _| false,
        )
        .ok_or("The script couldn't start.")?;
        Ok(ScriptResult {
            output: result.combined(),
            success: result.success(),
            timed_out: result.status.is_none(),
        })
    })
    .await
    .map_err(|_| "The script stopped unexpectedly.".to_owned())?
}

fn verify_script_command(command: &str, expected: Option<&str>) -> Result<(), String> {
    if expected.is_some_and(|expected| expected != command) {
        return Err("The project's script changed after the workflow read it. Start a new run to use the changed command.".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_approved_script_must_match_its_saved_command() {
        assert!(verify_script_command("make test", Some("make test")).is_ok());
        assert!(verify_script_command("make test", None).is_ok());
        assert!(verify_script_command("make deploy", Some("make test")).is_err());
    }

    fn commit(folder: &str) {
        assert!(
            git(
                folder,
                &[
                    "-c",
                    "user.name=Test",
                    "-c",
                    "user.email=test@example.com",
                    "-c",
                    "commit.gpgSign=false",
                    "commit",
                    "-qm",
                    "Fixture"
                ]
            )
            .unwrap()
            .success()
        );
    }

    #[test]
    fn compares_a_stacked_checkout_without_changing_the_index() {
        let fixture = tempfile::tempdir().unwrap();
        let path = fixture.path();
        let folder = path.to_str().unwrap();
        let write = |file, contents| std::fs::write(path.join(file), contents).unwrap();
        assert!(git(folder, &["init", "-qb", "main"]).unwrap().success());
        write("staged.txt", "staged before the first commit\n");
        assert!(git(folder, &["add", "staged.txt"]).unwrap().success());
        assert_eq!(changes(folder, None, false).unwrap().unwrap().additions, 1);
        commit(folder);

        assert!(git(folder, &["switch", "-qc", "parent"]).unwrap().success());
        write("parent.txt", "parent only\n");
        assert!(git(folder, &["add", "parent.txt"]).unwrap().success());
        commit(folder);
        assert!(git(folder, &["switch", "-qc", "child"]).unwrap().success());
        write("committed.txt", "committed\n");
        assert!(git(folder, &["add", "committed.txt"]).unwrap().success());
        commit(folder);

        write("new.txt", "untracked\n");
        write("staged.txt", "changed\n");
        assert!(git(folder, &["add", "staged.txt"]).unwrap().success());
        let index = std::fs::read(path.join(".git/index")).unwrap();

        assert!(
            git(
                folder,
                &["config", "branch.child.rcode-base", "refs/heads/main"]
            )
            .unwrap()
            .success()
        );
        let summary = changes(folder, Some("parent"), false).unwrap().unwrap();
        assert_eq!(summary.base, "parent");
        assert_eq!((summary.additions, summary.deletions), (3, 1));
        assert!(summary.patch.is_empty());
        assert!(!summary.truncated);

        let result = changes(folder, Some("parent"), true).unwrap().unwrap();
        assert_eq!(result.base, "parent");
        assert_eq!((result.additions, result.deletions), (3, 1));
        assert!(result.patch.contains("committed.txt"));
        assert!(result.patch.contains("new.txt"));
        assert!(!result.patch.contains("parent.txt"));
        assert_eq!(std::fs::read(path.join(".git/index")).unwrap(), index);
    }
}
