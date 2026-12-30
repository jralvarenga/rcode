//! Rebases every branch of a stack of pull requests onto the one below it, in
//! a folder of its own, after T3 Code's `githubStackRebase.ts` (MIT, Copyright
//! (c) 2025 T3 Tools Inc.). Unlike it, nothing is pushed until every branch was
//! rebased, and each repository gets one atomic push, so a conflict leaves
//! every branch as it was.
//!
//! The person's checkouts are never read or touched: a new repository in a
//! temporary folder fetches the branches, and is removed afterwards. Every
//! push names the exact commit the person saw (`--force-with-lease`), so a
//! commit pushed since is never overwritten.
use crate::cli::{environment, process};
use std::{
    ffi::OsString,
    path::{Path, PathBuf},
    sync::atomic::AtomicBool,
    time::Duration,
};

/// Fetching a large repository from nothing takes a while.
const FETCH_TIMEOUT: Duration = Duration::from_secs(10 * 60);
const TIMEOUT: Duration = Duration::from_secs(2 * 60);

/// One branch of the stack, in an order where a parent comes before its
/// children.
#[derive(Clone, Debug)]
pub(super) struct Layer {
    pub(super) number: u32,
    pub(super) branch: String,
    /// The repository its branch lives in, which is a fork's for a fork.
    pub(super) remote: String,
    /// The head the person saw. Nothing else is rebased or replaced.
    pub(super) seen: String,
    pub(super) below: Below,
}

/// What a layer sits on.
#[derive(Clone, Debug)]
pub(super) enum Below {
    /// An earlier layer, by its index.
    Layer(usize),
    /// A branch no pull request of the stack has, like the default branch.
    Trunk {
        branch: String,
        remote: String,
        /// The last head of a pull request below that was merged, when its
        /// commits are still in this layer's history: a squash or rebase
        /// merge left them out of `branch`, so they aren't replayed.
        merged_head: Option<String>,
    },
}

#[derive(Clone, Debug, PartialEq)]
pub(super) enum Step {
    Fetching,
    Rebasing(u32),
    /// `false` when it already sat on what's below it.
    Rebased(u32, bool),
    Pushing,
    Pushed(u32),
}

#[derive(Clone, Debug, PartialEq)]
pub(super) struct Outcome {
    pub(super) number: u32,
    pub(super) before: String,
    pub(super) after: String,
    pub(super) pushed: bool,
    /// Commits whose changes what's below already had, so rebasing left them
    /// out. None of their changes is lost.
    pub(super) left_out: u32,
}

#[derive(Clone, Debug, PartialEq)]
pub(super) enum Failure {
    /// Its branch isn't at the commit the person saw any more.
    Changed { number: u32 },
    /// Its commits don't apply on what's below. Nothing was pushed.
    Conflict { number: u32, files: Vec<String> },
    /// Git failed before anything was pushed.
    Git {
        number: Option<u32>,
        step: &'static str,
        detail: String,
    },
    /// A push was refused. The ones in `pushed` went through before it.
    Push {
        pushed: Vec<u32>,
        refused: Vec<u32>,
        detail: String,
    },
}

/// Runs git in a folder of its own. The environment and config it gets are
/// fixed here, so the person's own settings can't change what a rebase does
/// or make it ask anything.
pub(super) struct Git {
    folder: PathBuf,
    /// The transports git may use, as `GIT_ALLOW_PROTOCOL` names them.
    protocols: &'static str,
    /// Config for every command, like a credential helper.
    config: Vec<String>,
    env: Vec<(OsString, OsString)>,
    program: PathBuf,
    base: environment::Environment,
}

impl Git {
    pub(super) fn new(
        folder: &Path,
        protocols: &'static str,
        config: Vec<String>,
        env: Vec<(OsString, OsString)>,
    ) -> Result<Self, String> {
        let base = environment::get(false);
        let program = base.resolve("git").ok_or("Git isn't installed.")?;
        Ok(Self {
            folder: folder.to_owned(),
            protocols,
            config,
            env,
            program,
            base,
        })
    }

    fn run(&self, args: &[&str], timeout: Duration) -> Result<process::Capture, String> {
        let mut command = self.base.command(&self.program);
        command
            .args(&self.config)
            // A hook or a setting of the person's could stop it, ask or
            // squash commits.
            .args(["-c", "core.hooksPath=/dev/null"])
            .args(["-c", "credential.interactive=false"])
            .args(["-c", "rebase.autoSquash=false"])
            .args(["-c", "rebase.autoStash=false"])
            .args(["-c", "rebase.updateRefs=false"])
            .args(["-c", "rebase.rebaseMerges=false"])
            .args(["-c", "rebase.missingCommitsCheck=ignore"])
            .args(["-c", "advice.detachedHead=false"])
            .args(["-c", "core.quotePath=true"])
            .args(args)
            .current_dir(&self.folder)
            .env("LC_ALL", "C")
            .env("GIT_ALLOW_PROTOCOL", self.protocols)
            .env("GIT_TERMINAL_PROMPT", "0")
            .env("GIT_ASKPASS", "")
            .env("GCM_INTERACTIVE", "never")
            .env("SSH_ASKPASS_REQUIRE", "never")
            .env("GIT_EDITOR", "true")
            .env("GIT_SEQUENCE_EDITOR", "true");
        for name in [
            "GIT_DIR",
            "GIT_WORK_TREE",
            "GIT_INDEX_FILE",
            "GIT_OBJECT_DIRECTORY",
            "GIT_ALTERNATE_OBJECT_DIRECTORIES",
        ] {
            command.env_remove(name);
        }
        for (name, value) in &self.env {
            command.env(name, value);
        }
        process::run(command, timeout, &AtomicBool::new(false), None, |_, _, stdin| {
            stdin.take();
            false
        })
        .ok_or_else(|| "Git couldn't start.".to_owned())
    }

    /// What it printed, when it worked.
    fn output(&self, args: &[&str]) -> Result<String, String> {
        let result = self.run(args, TIMEOUT)?;
        if result.success() {
            Ok(result.text().trim().to_owned())
        } else {
            Err(reason(&result))
        }
    }

    fn succeeds(&self, args: &[&str]) -> Result<bool, String> {
        Ok(self.run(args, TIMEOUT)?.success())
    }
}

/// Git's own words for why it failed, without what could be a credential.
fn reason(result: &process::Capture) -> String {
    if result.status.is_none() {
        return "Git took too long.".into();
    }
    let combined = result.combined();
    let line = combined
        .lines()
        .map(str::trim)
        .find_map(|line| {
            line.strip_prefix("fatal: ")
                .or_else(|| line.strip_prefix("error: "))
                .or_else(|| line.strip_prefix("! "))
        })
        .unwrap_or("Git failed.");
    if super::SENSITIVE_TEXT.is_match(line) {
        "Git failed.".into()
    } else {
        line.chars().take(300).collect()
    }
}

/// Whether git would take it as one branch name, and nothing else.
pub(super) fn is_branch(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 255
        && !name.starts_with(['-', '/', '.'])
        && !name.ends_with(['/', '.'])
        && !name.ends_with(".lock")
        && !name.contains("..")
        && !name.contains("@{")
        && !name.contains("//")
        && !name
            .chars()
            .any(|ch| ch.is_whitespace() || ch.is_control() || "~^:?*[\\".contains(ch))
}

/// Rebases every layer onto what's below it, then pushes the ones that
/// changed. `on_step` hears each step as it starts or ends.
pub(super) fn rebase_stack(
    git: &Git,
    layers: &[Layer],
    mut on_step: impl FnMut(Step),
) -> Result<Vec<Outcome>, Failure> {
    let first = layers.first().map(|layer| layer.number);
    let failed = |step: &'static str, number: Option<u32>| {
        move |detail: String| Failure::Git {
            number,
            step,
            detail,
        }
    };
    for (index, layer) in layers.iter().enumerate() {
        let parent_is_earlier = match layer.below {
            Below::Layer(parent) => parent < index,
            Below::Trunk { .. } => true,
        };
        if !is_branch(&layer.branch)
            || !super::is_commit(&layer.seen)
            || layer.seen.len() != 40
            || !parent_is_earlier
        {
            return Err(failed("preparing", Some(layer.number))(
                "The stack isn't one rcode can rebase.".into(),
            ));
        }
        if let Below::Trunk { branch, .. } = &layer.below
            && !is_branch(branch)
        {
            return Err(failed("preparing", Some(layer.number))(
                "The stack isn't one rcode can rebase.".into(),
            ));
        }
    }
    if layers.is_empty() {
        return Ok(Vec::new());
    }

    on_step(Step::Fetching);
    git.output(&["init", "--quiet"])
        .map_err(failed("preparing", first))?;
    // Rebased commits name who rebased them, and rcode won't invent that.
    if !git
        .succeeds(&["config", "--get", "user.email"])
        .map_err(failed("preparing", first))?
    {
        return Err(failed("preparing", first)(
            "Git doesn't know your name and email yet. Set them with `git config --global user.name` and `user.email`.".into(),
        ));
    }
    // Every remote is fetched once, with all it has for the stack.
    let mut remotes: Vec<(&str, Vec<String>)> = Vec::new();
    for (index, layer) in layers.iter().enumerate() {
        add_spec(
            &mut remotes,
            &layer.remote,
            format!("+refs/heads/{}:{}", layer.branch, layer_ref(index)),
        );
        if let Below::Trunk { branch, remote, .. } = &layer.below {
            add_spec(
                &mut remotes,
                remote,
                format!("+refs/heads/{branch}:{}", trunk_ref(index)),
            );
        }
    }
    for (remote, specs) in &remotes {
        let mut args = vec!["fetch", "--quiet", "--no-tags", "--no-write-fetch-head", "--", remote];
        args.extend(specs.iter().map(String::as_str));
        let result = git
            .run(&args, FETCH_TIMEOUT)
            .map_err(failed("fetching", first))?;
        if !result.success() {
            return Err(failed("fetching", first)(reason(&result)));
        }
    }
    // A push since the person looked stops it before anything changes.
    for (index, layer) in layers.iter().enumerate() {
        let tip = git
            .output(&["rev-parse", "--verify", &format!("{}^{{commit}}", layer_ref(index))])
            .map_err(failed("fetching", Some(layer.number)))?;
        if !tip.eq_ignore_ascii_case(&layer.seen) {
            return Err(Failure::Changed {
                number: layer.number,
            });
        }
    }

    let mut rebased: Vec<String> = Vec::with_capacity(layers.len());
    let mut outcomes = Vec::with_capacity(layers.len());
    for (index, layer) in layers.iter().enumerate() {
        let number = Some(layer.number);
        on_step(Step::Rebasing(layer.number));
        let (onto, upstream) = match &layer.below {
            // Only its own commits move: what it had of its parent's old head
            // is that parent's, already rebased.
            Below::Layer(parent) => (rebased[*parent].clone(), layers[*parent].seen.clone()),
            Below::Trunk { merged_head, .. } => {
                let onto = git
                    .output(&["rev-parse", "--verify", &format!("{}^{{commit}}", trunk_ref(index))])
                    .map_err(failed("fetching", number))?;
                let merged = match merged_head {
                    Some(head) if super::is_commit(head) => git
                        .succeeds(&["merge-base", "--is-ancestor", head, &layer.seen])
                        .map_err(failed("reading where it starts", number))?
                        .then(|| head.clone()),
                    _ => None,
                };
                let upstream = match merged {
                    Some(head) => head,
                    None => git
                        .output(&["merge-base", &onto, &layer.seen])
                        .map_err(failed("reading where it starts", number))?,
                };
                (onto, upstream)
            }
        };
        // A rebase leaves merge commits out, so what someone changed inside one,
        // like a conflict they resolved, would go without a word.
        let by_hand = git
            .output(&[
                "log",
                "--merges",
                "--remerge-diff",
                "--format=",
                "--name-only",
                &format!("{upstream}..{}", layer.seen),
            ])
            .map_err(failed("reading the merges of", number))?;
        if !by_hand.is_empty() {
            return Err(failed("rebasing", number)(
                "It has a merge with changes made by hand, which a rebase would lose. Rebase it by hand.".into(),
            ));
        }
        let before = count(git, &upstream, &layer.seen).map_err(failed("rebasing", number))?;
        git.output(&["checkout", "--quiet", "--force", "--detach", &layer.seen])
            .map_err(failed("checking out", number))?;
        let result = git
            .run(&["rebase", "--quiet", "--onto", &onto, &upstream], TIMEOUT)
            .map_err(failed("rebasing", number))?;
        if !result.success() {
            let files = git
                .output(&["diff", "--name-only", "--diff-filter=U"])
                .unwrap_or_default();
            let _ = git.run(&["rebase", "--abort"], TIMEOUT);
            if !files.is_empty() {
                return Err(Failure::Conflict {
                    number: layer.number,
                    files: files.lines().map(str::to_owned).take(20).collect(),
                });
            }
            return Err(failed("rebasing", number)(reason(&result)));
        }
        let after = git
            .output(&["rev-parse", "HEAD"])
            .map_err(failed("rebasing", number))?;
        let kept = count(git, &onto, &after).map_err(failed("rebasing", number))?;
        let changed = !after.eq_ignore_ascii_case(&layer.seen);
        on_step(Step::Rebased(layer.number, changed));
        outcomes.push(Outcome {
            number: layer.number,
            before: layer.seen.clone(),
            after: after.clone(),
            pushed: false,
            left_out: before.saturating_sub(kept),
        });
        rebased.push(after);
    }

    // Each repository gets one atomic push: all of its branches or none.
    let mut pushed = Vec::new();
    let mut by_remote: Vec<(&str, Vec<usize>)> = Vec::new();
    for (index, layer) in layers.iter().enumerate() {
        if !outcomes[index].before.eq_ignore_ascii_case(&outcomes[index].after) {
            match by_remote.iter_mut().find(|(remote, _)| *remote == layer.remote) {
                Some((_, indexes)) => indexes.push(index),
                None => by_remote.push((&layer.remote, vec![index])),
            }
        }
    }
    if !by_remote.is_empty() {
        on_step(Step::Pushing);
    }
    for (position, (remote, indexes)) in by_remote.iter().enumerate() {
        let mut args: Vec<String> = ["push", "--quiet", "--atomic", "--no-verify", "--porcelain"]
            .map(str::to_owned)
            .into();
        for &index in indexes {
            let layer = &layers[index];
            args.push(format!(
                "--force-with-lease=refs/heads/{}:{}",
                layer.branch, layer.seen
            ));
        }
        args.push("--".into());
        args.push((*remote).to_owned());
        for &index in indexes {
            args.push(format!(
                "{}:refs/heads/{}",
                outcomes[index].after, layers[index].branch
            ));
        }
        let args: Vec<&str> = args.iter().map(String::as_str).collect();
        let result = git.run(&args, FETCH_TIMEOUT);
        let refused: Vec<u32> = indexes.iter().map(|&index| layers[index].number).collect();
        let detail = match &result {
            Ok(result) if result.success() => None,
            Ok(result) => Some(reason(result)),
            Err(error) => Some(error.clone()),
        };
        if let Some(detail) = detail {
            let mut refused = refused;
            // The repositories after this one weren't tried either.
            for (_, later) in &by_remote[position + 1..] {
                refused.extend(later.iter().map(|&index| layers[index].number));
            }
            return Err(Failure::Push {
                pushed,
                refused,
                detail,
            });
        }
        for &index in indexes {
            outcomes[index].pushed = true;
            pushed.push(layers[index].number);
            on_step(Step::Pushed(layers[index].number));
        }
    }
    Ok(outcomes)
}

fn add_spec<'a>(remotes: &mut Vec<(&'a str, Vec<String>)>, remote: &'a str, spec: String) {
    match remotes.iter_mut().find(|(name, _)| *name == remote) {
        Some((_, specs)) => {
            if !specs.contains(&spec) {
                specs.push(spec);
            }
        }
        None => remotes.push((remote, vec![spec])),
    }
}

fn layer_ref(index: usize) -> String {
    format!("refs/stack/layer/{index}")
}

fn trunk_ref(index: usize) -> String {
    format!("refs/stack/trunk/{index}")
}

/// How many commits, merges left out, are in `to` and not in `from`.
fn count(git: &Git, from: &str, to: &str) -> Result<u32, String> {
    git.output(&["rev-list", "--count", "--no-merges", &format!("{from}..{to}")])?
        .parse()
        .map_err(|_| "Git couldn't count the commits.".to_owned())
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::fs;
    use tempfile::TempDir;

    /// A server with bare repositories, and a computer that pushes to them.
    struct World {
        root: TempDir,
    }

    impl World {
        fn new() -> Self {
            let world = Self {
                root: tempfile::tempdir().unwrap(),
            };
            fs::write(
                world.root.path().join("gitconfig"),
                "[user]\n\tname = Test\n\temail = test@example.com\n[init]\n\tdefaultBranch = main\n",
            )
            .unwrap();
            world.bare("origin");
            world.sh(&["clone", "--quiet", &world.url("origin"), "work"], "");
            world.commit("work", "base.txt", "base\n", "Base");
            world.sh(&["push", "--quiet", "origin", "HEAD:main"], "work");
            world
        }

        fn path(&self, name: &str) -> PathBuf {
            self.root.path().join(name)
        }

        fn url(&self, name: &str) -> String {
            format!("file://{}", self.path(&format!("{name}.git")).display())
        }

        fn bare(&self, name: &str) {
            self.sh(&["init", "--quiet", "--bare", &format!("{name}.git")], "");
        }

        fn env(&self) -> Vec<(OsString, OsString)> {
            vec![
                ("GIT_CONFIG_GLOBAL".into(), self.path("gitconfig").into()),
                ("GIT_CONFIG_NOSYSTEM".into(), "1".into()),
                ("HOME".into(), self.root.path().into()),
            ]
        }

        fn sh(&self, args: &[&str], dir: &str) -> String {
            let output = std::process::Command::new("git")
                .current_dir(self.root.path().join(dir))
                .envs(self.env())
                .args(args)
                .output()
                .unwrap();
            assert!(
                output.status.success(),
                "{args:?}: {}",
                String::from_utf8_lossy(&output.stderr)
            );
            String::from_utf8(output.stdout).unwrap().trim().to_owned()
        }

        fn commit(&self, dir: &str, file: &str, content: &str, message: &str) -> String {
            fs::write(self.path(dir).join(file), content).unwrap();
            self.sh(&["add", "-A"], dir);
            self.sh(&["commit", "--quiet", "-m", message], dir);
            self.sh(&["rev-parse", "HEAD"], dir)
        }

        /// A new branch from `from`, with one commit per file, pushed.
        fn branch(&self, name: &str, from: &str, files: &[(&str, &str)]) -> String {
            self.sh(&["checkout", "--quiet", "-B", name, from], "work");
            for (file, content) in files {
                self.commit("work", file, content, &format!("{name}: {file}"));
            }
            self.sh(&["push", "--quiet", "--force", "origin", &format!("HEAD:{name}")], "work");
            self.head("origin", name)
        }

        fn head(&self, repository: &str, branch: &str) -> String {
            self.sh(
                &["--git-dir", &format!("{repository}.git"), "rev-parse", branch],
                "",
            )
        }

        fn log(&self, repository: &str, branch: &str) -> Vec<String> {
            self.sh(
                &[
                    "--git-dir",
                    &format!("{repository}.git"),
                    "log",
                    "--format=%s",
                    branch,
                ],
                "",
            )
            .lines()
            .map(str::to_owned)
            .collect()
        }

        fn git(&self) -> (TempDir, Git) {
            let folder = tempfile::tempdir().unwrap();
            let git = Git::new(folder.path(), "file", Vec::new(), self.env()).unwrap();
            (folder, git)
        }

        fn layer(&self, number: u32, branch: &str, below: Below) -> Layer {
            Layer {
                number,
                branch: branch.into(),
                remote: self.url("origin"),
                seen: self.head("origin", branch),
                below,
            }
        }

        fn trunk(&self) -> Below {
            Below::Trunk {
                branch: "main".into(),
                remote: self.url("origin"),
                merged_head: None,
            }
        }
    }

    #[test]
    fn refuses_to_lose_what_was_changed_inside_a_merge() {
        let world = World::new();
        world.branch("one", "main", &[("one.txt", "1\n")]);
        world.branch("main", "main", &[("trunk.txt", "t\n")]);
        world.sh(&["checkout", "--quiet", "-B", "one", "one"], "work");
        world.sh(&["merge", "--quiet", "--no-ff", "--no-commit", "main"], "work");
        world.commit("work", "by-hand.txt", "h\n", "Merge main");
        world.sh(&["push", "--quiet", "origin", "HEAD:one"], "work");
        let before = world.head("origin", "one");
        let (_folder, git) = world.git();
        let layers = [world.layer(1, "one", world.trunk())];
        let result = rebase_stack(&git, &layers, |_| {});
        assert!(
            matches!(&result, Err(Failure::Git { number: Some(1), detail, .. }) if detail.contains("made by hand")),
            "{result:?}"
        );
        assert_eq!(world.head("origin", "one"), before);
    }

    #[test]
    fn rebases_past_a_merge_nobody_changed() {
        let world = World::new();
        world.branch("one", "main", &[("one.txt", "1\n")]);
        world.branch("main", "main", &[("trunk.txt", "t\n")]);
        world.sh(&["checkout", "--quiet", "-B", "one", "one"], "work");
        world.sh(&["merge", "--quiet", "--no-ff", "-m", "Merge main", "main"], "work");
        world.sh(&["push", "--quiet", "origin", "HEAD:one"], "work");
        let (_folder, git) = world.git();
        let layers = [world.layer(1, "one", world.trunk())];
        rebase_stack(&git, &layers, |_| {}).unwrap();
        assert_eq!(world.log("origin", "one"), ["one: one.txt", "main: trunk.txt", "Base"]);
    }

    #[test]
    fn rebases_a_stack_onto_its_moved_trunk_and_pushes_it_once() {
        let world = World::new();
        world.branch("one", "main", &[("one.txt", "1\n")]);
        world.branch("two", "one", &[("two.txt", "2\n"), ("two-b.txt", "2b\n")]);
        world.branch("main", "main", &[("trunk.txt", "t\n")]);
        let layers = [
            world.layer(1, "one", world.trunk()),
            world.layer(2, "two", Below::Layer(0)),
        ];
        let (_folder, git) = world.git();
        let mut steps = Vec::new();
        let outcomes = rebase_stack(&git, &layers, |step| steps.push(step)).unwrap();

        assert!(outcomes.iter().all(|outcome| outcome.pushed && outcome.left_out == 0));
        assert_eq!(
            world.log("origin", "two"),
            ["two: two-b.txt", "two: two.txt", "one: one.txt", "main: trunk.txt", "Base"]
        );
        assert_eq!(world.head("origin", "two"), outcomes[1].after);
        assert_eq!(
            steps,
            [
                Step::Fetching,
                Step::Rebasing(1),
                Step::Rebased(1, true),
                Step::Rebasing(2),
                Step::Rebased(2, true),
                Step::Pushing,
                Step::Pushed(1),
                Step::Pushed(2),
            ]
        );
    }

    #[test]
    fn leaves_a_stack_that_is_up_to_date_alone() {
        let world = World::new();
        world.branch("one", "main", &[("one.txt", "1\n")]);
        world.branch("two", "one", &[("two.txt", "2\n")]);
        let layers = [
            world.layer(1, "one", world.trunk()),
            world.layer(2, "two", Below::Layer(0)),
        ];
        let (_folder, git) = world.git();
        let mut steps = Vec::new();
        let outcomes = rebase_stack(&git, &layers, |step| steps.push(step)).unwrap();
        assert!(outcomes.iter().all(|outcome| !outcome.pushed));
        assert!(!steps.contains(&Step::Pushing));
    }

    #[test]
    fn a_conflict_stops_before_anything_is_pushed() {
        let world = World::new();
        let one = world.branch("one", "main", &[("one.txt", "1\n")]);
        let two = world.branch("two", "one", &[("shared.txt", "from two\n")]);
        world.branch("main", "main", &[("shared.txt", "from main\n")]);
        let layers = [
            world.layer(1, "one", world.trunk()),
            world.layer(2, "two", Below::Layer(0)),
        ];
        let (_folder, git) = world.git();
        let failure = rebase_stack(&git, &layers, |_| {}).unwrap_err();
        assert_eq!(
            failure,
            Failure::Conflict {
                number: 2,
                files: vec!["shared.txt".into()]
            }
        );
        // #1 rebased cleanly, but waits with the rest.
        assert_eq!(world.head("origin", "one"), one);
        assert_eq!(world.head("origin", "two"), two);
    }

    #[test]
    fn a_push_since_the_person_looked_stops_it() {
        let world = World::new();
        world.branch("one", "main", &[("one.txt", "1\n")]);
        world.branch("main", "main", &[("trunk.txt", "t\n")]);
        let layers = [world.layer(1, "one", world.trunk())];
        let pushed = world.branch("one", "one", &[("later.txt", "later\n")]);
        let (_folder, git) = world.git();
        assert_eq!(
            rebase_stack(&git, &layers, |_| {}).unwrap_err(),
            Failure::Changed { number: 1 }
        );
        assert_eq!(world.head("origin", "one"), pushed);
    }

    #[test]
    fn a_lease_keeps_a_push_that_lands_during_the_rebase() {
        let world = World::new();
        world.branch("one", "main", &[("one.txt", "1\n")]);
        world.branch("main", "main", &[("trunk.txt", "t\n")]);
        let layers = [world.layer(1, "one", world.trunk())];
        let (_folder, git) = world.git();
        let mut late = None;
        let failure = rebase_stack(&git, &layers, |step| {
            // Someone pushes right before rcode does.
            if step == Step::Pushing {
                late = Some(world.branch("one", "one", &[("late.txt", "late\n")]));
            }
        })
        .unwrap_err();
        assert!(matches!(failure, Failure::Push { ref pushed, ref refused, .. } if pushed.is_empty() && refused == &[1]));
        assert_eq!(Some(world.head("origin", "one")), late);
    }

    #[test]
    fn skips_the_commits_of_a_squash_merged_base() {
        let world = World::new();
        let one = world.branch("one", "main", &[("one.txt", "1\n"), ("one-b.txt", "1b\n")]);
        world.branch("two", "one", &[("two.txt", "2\n")]);
        // #1 is squashed into main, and #2 now sits on main.
        world.sh(&["checkout", "--quiet", "main"], "work");
        world.sh(&["pull", "--quiet", "origin", "main"], "work");
        world.sh(&["merge", "--quiet", "--squash", "origin/one"], "work");
        world.sh(&["commit", "--quiet", "-m", "One (#1)"], "work");
        world.sh(&["push", "--quiet", "origin", "HEAD:main"], "work");
        let layers = [world.layer(
            2,
            "two",
            Below::Trunk {
                branch: "main".into(),
                remote: world.url("origin"),
                merged_head: Some(one),
            },
        )];
        let (_folder, git) = world.git();
        let outcomes = rebase_stack(&git, &layers, |_| {}).unwrap();
        assert_eq!(outcomes[0].left_out, 0);
        assert_eq!(world.log("origin", "two"), ["two: two.txt", "One (#1)", "Base"]);
    }

    #[test]
    fn rebases_both_sides_of_a_branching_stack() {
        let world = World::new();
        world.branch("one", "main", &[("one.txt", "1\n")]);
        world.branch("left", "one", &[("left.txt", "l\n")]);
        world.branch("right", "one", &[("right.txt", "r\n")]);
        world.branch("one", "one", &[("one-more.txt", "1+\n")]);
        let layers = [
            world.layer(1, "one", world.trunk()),
            world.layer(2, "left", Below::Layer(0)),
            world.layer(3, "right", Below::Layer(0)),
        ];
        let (_folder, git) = world.git();
        let outcomes = rebase_stack(&git, &layers, |_| {}).unwrap();
        assert!(!outcomes[0].pushed);
        let one = world.head("origin", "one");
        for branch in ["left", "right"] {
            assert_eq!(world.sh(&["--git-dir", "origin.git", "rev-parse", &format!("{branch}~1")], ""), one);
        }
    }

    #[test]
    fn pushes_a_forks_branch_to_the_fork() {
        let world = World::new();
        world.bare("fork");
        world.branch("one", "main", &[("one.txt", "1\n")]);
        world.sh(&["checkout", "--quiet", "-B", "theirs", "one"], "work");
        world.commit("work", "theirs.txt", "f\n", "theirs");
        world.sh(&["push", "--quiet", &world.url("fork"), "HEAD:theirs"], "work");
        world.branch("main", "main", &[("trunk.txt", "t\n")]);
        let fork = Layer {
            number: 2,
            branch: "theirs".into(),
            remote: world.url("fork"),
            seen: world.head("fork", "theirs"),
            below: Below::Layer(0),
        };
        let layers = [world.layer(1, "one", world.trunk()), fork];
        let (_folder, git) = world.git();
        let outcomes = rebase_stack(&git, &layers, |_| {}).unwrap();
        assert!(outcomes.iter().all(|outcome| outcome.pushed));
        assert_eq!(world.head("fork", "theirs"), outcomes[1].after);
        assert_eq!(world.log("fork", "theirs")[..3], ["theirs", "one: one.txt", "main: trunk.txt"]);
    }

    #[test]
    fn says_which_branches_went_through_when_a_later_repository_refuses() {
        let world = World::new();
        world.bare("fork");
        world.branch("one", "main", &[("one.txt", "1\n")]);
        world.sh(&["checkout", "--quiet", "-B", "theirs", "one"], "work");
        world.commit("work", "theirs.txt", "f\n", "theirs");
        world.sh(&["push", "--quiet", &world.url("fork"), "HEAD:theirs"], "work");
        world.branch("main", "main", &[("trunk.txt", "t\n")]);
        let fork_seen = world.head("fork", "theirs");
        let layers = [
            world.layer(1, "one", world.trunk()),
            Layer {
                number: 2,
                branch: "theirs".into(),
                remote: world.url("fork"),
                seen: fork_seen.clone(),
                below: Below::Layer(0),
            },
        ];
        let (_folder, git) = world.git();
        let failure = rebase_stack(&git, &layers, |step| {
            if step == Step::Pushed(1) {
                // The fork's owner pushes right then.
                world.sh(&["checkout", "--quiet", "theirs"], "work");
                world.commit("work", "late.txt", "late\n", "late");
                world.sh(&["push", "--quiet", &world.url("fork"), "HEAD:theirs"], "work");
            }
        })
        .unwrap_err();
        assert!(matches!(failure, Failure::Push { ref pushed, ref refused, .. } if pushed == &[1] && refused == &[2]));
        assert_ne!(world.head("fork", "theirs"), fork_seen);
        assert_eq!(world.log("fork", "theirs")[0], "late");
    }

    #[test]
    fn never_touches_the_persons_checkout() {
        let world = World::new();
        world.branch("one", "main", &[("one.txt", "1\n")]);
        world.branch("main", "main", &[("trunk.txt", "t\n")]);
        world.sh(&["checkout", "--quiet", "one"], "work");
        fs::write(world.path("work").join("one.txt"), "uncommitted\n").unwrap();
        let status = world.sh(&["status", "--porcelain"], "work");
        let layers = [world.layer(1, "one", world.trunk())];
        let (_folder, git) = world.git();
        rebase_stack(&git, &layers, |_| {}).unwrap();
        assert_eq!(world.sh(&["status", "--porcelain"], "work"), status);
        assert_eq!(fs::read_to_string(world.path("work").join("one.txt")).unwrap(), "uncommitted\n");
    }

    #[test]
    fn refuses_names_that_could_be_options() {
        let world = World::new();
        let mut layer = world.layer(1, "main", world.trunk());
        layer.branch = "--upload-pack=x".into();
        let (_folder, git) = world.git();
        assert!(matches!(
            rebase_stack(&git, &[layer], |_| {}),
            Err(Failure::Git { step: "preparing", .. })
        ));
        assert!(!is_branch("a:b") && !is_branch("a..b") && is_branch("feature/one"));
    }
}
