use super::*;
use serde_json::json;
use std::cell::RefCell;

const SEED: &str = include_str!("../../tests/github-stack-seed.json");
const AROUND: &str = include_str!("../../tests/github-stack-around.json");
const STACKS: &str = include_str!("../../tests/github-stacks.json");

type Answer = Result<String, (bool, String)>;

/// Answers for `gh`, in the order they're asked for, and what was asked.
struct Fake {
    answers: RefCell<Vec<Box<dyn Fn(&[String]) -> Answer>>>,
    calls: RefCell<Vec<Vec<String>>>,
    waits: RefCell<Vec<Duration>>,
}

impl Fake {
    fn new() -> Self {
        Self {
            answers: RefCell::new(Vec::new()),
            calls: RefCell::new(Vec::new()),
            waits: RefCell::new(Vec::new()),
        }
    }

    fn then(self, answer: impl Fn(&[String]) -> Answer + 'static) -> Self {
        self.answers.borrow_mut().push(Box::new(answer));
        self
    }

    fn answer(self, text: impl Into<String>) -> Self {
        let text = text.into();
        self.then(move |_| Ok(text.clone()))
    }

    fn not_found(self) -> Self {
        self.then(|_| Err((false, "gh: Not Found (HTTP 404)".into())))
    }

    fn calls(&self) -> Vec<Vec<String>> {
        self.calls.borrow().clone()
    }

    /// The calls that write, as `METHOD path`.
    fn writes(&self) -> Vec<String> {
        self.calls()
            .iter()
            .filter_map(|args| {
                let method = args.iter().position(|arg| arg == "-X")?;
                Some(format!("{} {}", args[method + 1], args[method + 2]))
            })
            .collect()
    }
}

impl Gh for Fake {
    fn run(&self, args: &[String]) -> Answer {
        self.calls.borrow_mut().push(args.to_vec());
        let answers = self.answers.borrow();
        let index = self.calls.borrow().len() - 1;
        let answer = answers
            .get(index)
            .unwrap_or_else(|| panic!("nothing to answer {args:?}"));
        answer(args)
    }

    fn wait(&self, time: Duration) {
        self.waits.borrow_mut().push(time);
    }
}

fn link(number: u32) -> Link {
    Link::parse(&format!("https://github.com/acme/app/pull/{number}")).unwrap()
}

fn state(state: &str, head: &str, base: &str, status: &str) -> String {
    json!({ "data": { "repository": { "pullRequest": {
        "state": state, "headRefOid": head, "baseRefName": base, "mergeStateStatus": status
    } } } })
    .to_string()
}

const HEAD: &str = "2222222222222222222222222222222222222222";

#[test]
fn reads_the_whole_stack_from_one_pull_request() {
    let gh = Fake::new()
        .answer(SEED)
        .answer(AROUND)
        .answer(r#"{"data":{"repository":{"d0":{"nodes":[]},"d1":{"nodes":[]}}}}"#)
        .not_found();
    let plan = plan(&gh, &link(12)).unwrap();

    let order: Vec<_> = plan
        .members
        .iter()
        .map(|member| (member.number, member.parent))
        .collect();
    // The fork with the same head name isn't what #12 sits on.
    assert_eq!(order, [(11, None), (12, Some(11)), (13, Some(12)), (14, Some(12))]);
    assert_eq!(plan.methods, [Method::Merge, Method::Squash]);
    assert_eq!(plan.default_method, Some(Method::Squash));
    assert_eq!(plan.native, None);
    let pushable: Vec<_> = plan.members.iter().map(|member| member.can_push).collect();
    assert_eq!(pushable, [true, true, false, true]);
    assert_eq!(plan.members[3].state, "draft");
    assert!(plan.members[0].can_bypass);
    assert_eq!(plan.members[0].merged_below, None);

    // Branch names go as values, never into the query.
    let calls = gh.calls();
    let around = &calls[1];
    assert!(around.contains(&"up=models".to_owned()));
    assert!(around.contains(&"d0=api".to_owned()));
    assert!(!around.iter().any(|arg| arg.starts_with("query=") && arg.contains("models")));
    assert_eq!(calls[3], ["api", "repos/acme/app/stacks?pull_request=12"]);
}

#[test]
fn refuses_the_stack_of_a_merged_pull_request() {
    let merged = SEED.replace("\"OPEN\"", "\"MERGED\"");
    let gh = Fake::new().answer(merged);
    assert!(plan(&gh, &link(12)).is_err());
    assert_eq!(gh.calls().len(), 1);
}

#[test]
fn finds_the_squash_merged_pull_request_below() {
    let seed = SEED
        .replace("\"baseRefName\": \"models\"", "\"baseRefName\": \"main\"")
        .replace(
            "\"timelineItems\": { \"nodes\": [] }",
            "\"timelineItems\": { \"nodes\": [{ \"previousRefName\": \"models\", \"currentRefName\": \"main\" }] }",
        );
    let merged = json!({ "data": { "repository": { "m0": { "nodes": [
        { "number": 11, "headRefOid": "1111111111111111111111111111111111111111", "baseRefName": "main", "isCrossRepository": false }
    ] } } } });
    let gh = Fake::new()
        .answer(seed)
        .answer(r#"{"data":{"repository":{"d0":{"nodes":[]}}}}"#)
        .answer(merged.to_string())
        .not_found();
    let plan = plan(&gh, &link(12)).unwrap();
    assert_eq!(
        plan.members[0].merged_below,
        Some(MergedBelow {
            number: 11,
            head_sha: "1111111111111111111111111111111111111111".into(),
            base_ref: "main".into(),
        })
    );
    assert!(gh.calls()[2].contains(&"m0=models".to_owned()));
}

#[test]
fn a_base_that_goes_on_after_its_merge_keeps_its_stack() {
    const RELEASED: &str = "1111111111111111111111111111111111111111";
    let below = |merged: &[u32], tip: Option<&str>| {
        let seed = SEED.replace("\"baseRefName\": \"models\"", "\"baseRefName\": \"develop\"");
        let merged: Vec<_> = merged
            .iter()
            .map(|number| {
                json!({ "number": number, "headRefOid": RELEASED, "baseRefName": "main",
                    "isCrossRepository": false })
            })
            .collect();
        let answer = json!({ "data": { "repository": {
            "m0": { "nodes": merged },
            "t0": tip.map(|oid| json!({ "target": { "oid": oid } })),
        } } });
        let gh = Fake::new()
            .answer(seed)
            .answer(r#"{"data":{"repository":{"up":{"nodes":[]},"d0":{"nodes":[]}}}}"#)
            .answer(answer.to_string())
            .not_found();
        let plan = plan(&gh, &link(12)).unwrap();
        assert!(gh.calls()[2].contains(&"t0=refs/heads/develop".to_owned()));
        plan.members[0].merged_below.as_ref().map(|merged| merged.number)
    };
    assert_eq!(below(&[9], Some(HEAD)), None, "it has work that wasn't released");
    assert_eq!(below(&[9, 7], Some(RELEASED)), None, "it's released again and again");
    assert_eq!(below(&[9], Some(RELEASED)), Some(9), "a layer whose branch stayed");
    assert_eq!(below(&[9, 7], None), Some(9), "a layer whose branch is gone");
}

#[test]
fn reads_githubs_own_stack() {
    let stack = parse_native(STACKS).unwrap();
    assert_eq!(stack.number, 3);
    assert_eq!(stack.base, "main");
    let states: Vec<_> = stack.layers.iter().map(|layer| (layer.number, layer.state.as_str())).collect();
    assert_eq!(states, [(10, "merged"), (11, "open"), (12, "open")]);
    assert_eq!(parse_native("[]"), None);
    assert_eq!(parse_native("not json"), None);
}

#[test]
fn moves_the_base_then_waits_for_github_before_merging() {
    let gh = Fake::new()
        .answer(state("OPEN", HEAD, "models", "CLEAN"))
        .answer("{}")
        .answer(state("OPEN", HEAD, "main", "UNKNOWN"))
        .answer(state("OPEN", HEAD, "main", "CLEAN"))
        .answer("{}");
    merge_one(&gh, &link(12), Method::Squash, HEAD, false, Some("main")).unwrap();
    assert_eq!(
        gh.writes(),
        ["PATCH repos/acme/app/pulls/12", "PUT repos/acme/app/pulls/12/merge"]
    );
    let calls = gh.calls();
    assert!(calls[1].contains(&"base=main".to_owned()));
    assert!(calls[4].contains(&format!("sha={HEAD}")));
    assert!(calls[4].contains(&"merge_method=squash".to_owned()));
    assert_eq!(gh.waits.borrow().len(), 2);
}

#[test]
fn never_merges_what_was_pushed_since() {
    let gh = Fake::new().answer(state(
        "OPEN",
        "9999999999999999999999999999999999999999",
        "models",
        "CLEAN",
    ));
    let error = merge_one(&gh, &link(12), Method::Merge, HEAD, false, Some("main")).unwrap_err();
    assert!(error.contains("pushed to #12"), "{error}");
    assert!(gh.writes().is_empty());
}

#[test]
fn passes_unmet_rules_only_when_asked() {
    let blocked = || state("OPEN", HEAD, "main", "BLOCKED");
    let gh = Fake::new().answer(blocked());
    let error = merge_one(&gh, &link(12), Method::Merge, HEAD, false, Some("main")).unwrap_err();
    assert!(error.contains("rules"), "{error}");
    assert!(gh.writes().is_empty());

    let gh = Fake::new().answer(blocked()).answer("{}");
    merge_one(&gh, &link(12), Method::Merge, HEAD, true, Some("main")).unwrap();
    assert_eq!(gh.writes(), ["PUT repos/acme/app/pulls/12/merge"]);
}

#[test]
fn stops_waiting_when_github_never_decides() {
    let mut gh = Fake::new();
    for _ in 0..=CHECK_TRIES {
        gh = gh.answer(state("OPEN", HEAD, "main", "UNKNOWN"));
    }
    let error = merge_one(&gh, &link(12), Method::Merge, HEAD, true, None).unwrap_err();
    assert!(error.contains("still checking"), "{error}");
    assert!(gh.writes().is_empty());
}

#[test]
fn says_when_a_lower_merge_already_took_it() {
    let gh = Fake::new().answer(state("MERGED", HEAD, "main", "UNKNOWN"));
    let error = merge_one(&gh, &link(12), Method::Merge, HEAD, false, None).unwrap_err();
    assert_eq!(error, "#12 was merged already.");
}

fn seen(number: u32, commit: &str) -> SeenHead {
    SeenHead {
        number,
        commit: commit.into(),
    }
}

const ONE: &str = "1111111111111111111111111111111111111111";

#[test]
fn merges_githubs_own_stack_in_one_request() {
    let gh = Fake::new()
        .answer(STACKS)
        .answer(state("OPEN", ONE, "main", "CLEAN"))
        .answer(state("OPEN", HEAD, "models", "UNSTABLE"))
        .answer(r#"{"status":"pending","details":{"uuid":"abc-123"}}"#)
        .answer(r#"{"status":"merged","details":{}}"#);
    let queued = merge_native(
        &gh,
        &link(12),
        Method::Squash,
        &[seen(11, ONE), seen(12, HEAD)],
        false,
    )
    .unwrap();
    assert!(!queued);
    assert_eq!(gh.writes(), ["PUT repos/acme/app/pulls/12/merge-async"]);
    let calls = gh.calls();
    assert!(calls[3].contains(&format!("sha={HEAD}")));
    assert_eq!(calls[4], ["api", "repos/acme/app/pulls/12/merge-async/abc-123"]);
}

#[test]
fn never_merges_githubs_stack_when_it_changed_or_breaks_a_rule() {
    let gh = Fake::new().answer(STACKS);
    let other = "5555555555555555555555555555555555555555";
    let error = merge_native(&gh, &link(12), Method::Merge, &[seen(11, other), seen(12, HEAD)], false)
        .unwrap_err();
    assert!(error.contains("changed"), "{error}");
    assert!(gh.writes().is_empty());

    let gh = Fake::new()
        .answer(STACKS)
        .answer(state("OPEN", ONE, "main", "BLOCKED"));
    let error = merge_native(&gh, &link(12), Method::Merge, &[seen(11, ONE), seen(12, HEAD)], false)
        .unwrap_err();
    assert!(error.starts_with("#11:") && error.ends_with("Nothing was merged."), "{error}");
    assert!(gh.writes().is_empty());

    let gh = Fake::new()
        .answer(STACKS)
        .answer(state("OPEN", ONE, "main", "CLEAN"))
        .answer(state("OPEN", HEAD, "models", "CLEAN"))
        .answer(r#"{"status":"failed","details":{"message":"Required checks are failing."}}"#);
    let error = merge_native(&gh, &link(12), Method::Merge, &[seen(11, ONE), seen(12, HEAD)], false)
        .unwrap_err();
    assert_eq!(error, "GitHub refused the stack merge: Required checks are failing.");
}

#[test]
fn refuses_a_rebase_with_a_branch_the_person_cant_push_to() {
    let gh = Fake::new()
        .answer(SEED)
        .answer(AROUND)
        .answer(r#"{"data":{"repository":{"d0":{"nodes":[]},"d1":{"nodes":[]}}}}"#)
        .not_found();
    let heads = [
        seen(11, ONE),
        seen(12, HEAD),
        seen(13, "3333333333333333333333333333333333333333"),
        seen(14, "4444444444444444444444444444444444444444"),
    ];
    let error = rebase(
        &gh,
        || panic!("nothing may run"),
        remote_url,
        &link(12),
        &heads,
        |_| {},
    )
    .unwrap_err();
    assert_eq!(error, "You can't push to #13, so nothing was rebased.");
}

#[test]
fn refuses_a_rebase_of_a_stack_that_changed() {
    let gh = Fake::new()
        .answer(SEED)
        .answer(AROUND)
        .answer(r#"{"data":{"repository":{"d0":{"nodes":[]},"d1":{"nodes":[]}}}}"#)
        .not_found();
    // The person saw three of them.
    let heads = [seen(11, ONE), seen(12, HEAD), seen(14, "4444444444444444444444444444444444444444")];
    let error = rebase(&gh, || panic!("nothing may run"), remote_url, &link(12), &heads, |_| {})
        .unwrap_err();
    assert!(error.contains("changed"), "{error}");
}

#[cfg(unix)]
mod with_git {
    use super::*;
    use std::{ffi::OsString, fs, path::PathBuf};

    struct World {
        root: tempfile::TempDir,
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
            world.git(&["init", "--quiet", "--bare", "app.git"], "");
            world.git(&["clone", "--quiet", &world.url(), "work"], "");
            world.commit("base.txt", "Base");
            world.git(&["push", "--quiet", "origin", "HEAD:main"], "work");
            world
        }

        fn env(&self) -> Vec<(OsString, OsString)> {
            vec![
                ("GIT_CONFIG_GLOBAL".into(), self.root.path().join("gitconfig").into()),
                ("GIT_CONFIG_NOSYSTEM".into(), "1".into()),
                ("HOME".into(), self.root.path().into()),
            ]
        }

        fn url(&self) -> String {
            format!("file://{}", self.root.path().join("app.git").display())
        }

        fn git(&self, args: &[&str], dir: &str) -> String {
            let output = std::process::Command::new("git")
                .current_dir(self.root.path().join(dir))
                .envs(self.env())
                .args(args)
                .output()
                .unwrap();
            assert!(output.status.success(), "{args:?}: {}", String::from_utf8_lossy(&output.stderr));
            String::from_utf8(output.stdout).unwrap().trim().to_owned()
        }

        fn commit(&self, file: &str, message: &str) {
            let path: PathBuf = self.root.path().join("work").join(file);
            fs::write(path, format!("{message}\n")).unwrap();
            self.git(&["add", "-A"], "work");
            self.git(&["commit", "--quiet", "-m", message], "work");
        }

        fn head(&self, branch: &str) -> String {
            self.git(&["--git-dir", "app.git", "rev-parse", branch], "")
        }
    }

    fn member(number: u32, head: &str, base: &str, sha: &str, timeline: Value) -> Value {
        json!({
            "number": number, "title": format!("#{number}"),
            "url": format!("https://github.com/acme/app/pull/{number}"),
            "state": "OPEN", "isDraft": false, "headRefName": head, "headRefOid": sha,
            "baseRefName": base, "isCrossRepository": false, "maintainerCanModify": false,
            "mergeStateStatus": "CLEAN", "viewerCanMergeAsAdmin": false,
            "headRepository": { "nameWithOwner": "acme/app", "viewerPermission": "WRITE" },
            "timelineItems": { "nodes": timeline }
        })
    }

    #[test]
    fn rebases_past_a_squash_merged_base_and_moves_the_pull_request_onto_main() {
        let world = World::new();
        world.git(&["checkout", "--quiet", "-b", "models"], "work");
        world.commit("models.txt", "Models");
        world.commit("models-b.txt", "More models");
        world.git(&["push", "--quiet", "origin", "HEAD:models"], "work");
        let models = world.head("models");
        world.git(&["checkout", "--quiet", "-b", "api"], "work");
        world.commit("api.txt", "API");
        world.git(&["push", "--quiet", "origin", "HEAD:api"], "work");
        world.git(&["checkout", "--quiet", "-b", "screen"], "work");
        world.commit("screen.txt", "Screen");
        world.git(&["push", "--quiet", "origin", "HEAD:screen"], "work");
        // #11 is squashed into main, and its branch stays.
        world.git(&["checkout", "--quiet", "main"], "work");
        world.git(&["merge", "--quiet", "--squash", "models"], "work");
        world.git(&["commit", "--quiet", "-m", "Models (#11)"], "work");
        world.git(&["push", "--quiet", "origin", "HEAD:main"], "work");
        let (api, screen) = (world.head("api"), world.head("screen"));

        let seed = json!({ "data": { "repository": {
            "nameWithOwner": "acme/app", "viewerPermission": "WRITE",
            "mergeCommitAllowed": true, "squashMergeAllowed": true, "rebaseMergeAllowed": true,
            "viewerDefaultMergeMethod": "MERGE", "defaultBranchRef": { "name": "main" },
            "seed": member(12, "api", "models", &api, json!([]))
        } } });
        let around = json!({ "data": { "repository": {
            "up": { "nodes": [] },
            "d0": { "nodes": [member(13, "screen", "api", &screen, json!([]))] }
        } } });
        let merged = json!({ "data": { "repository": { "m0": { "nodes": [
            { "number": 11, "headRefOid": models, "baseRefName": "main", "isCrossRepository": false }
        ] } } } });
        let gh = Fake::new()
            .answer(seed.to_string())
            .answer(around.to_string())
            .answer(r#"{"data":{"repository":{"d0":{"nodes":[]}}}}"#)
            .answer(merged.to_string())
            .not_found()
            .answer("{}");
        let folder = tempfile::tempdir().unwrap();
        let git_folder = folder.path().to_owned();
        let env = world.env();
        let url = world.url();
        let mut steps = Vec::new();
        let report = rebase(
            &gh,
            move || {
                let git = stack_rebase::Git::new(&git_folder, "file", Vec::new(), env)?;
                Ok((folder, git))
            },
            move |_| url.clone(),
            &link(12),
            &[seen(12, &api), seen(13, &screen)],
            |step| steps.push((step.number, step.status)),
        )
        .unwrap();

        assert_eq!(report.failure, None);
        assert_eq!(report.layers[0].retargeted.as_deref(), Some("main"));
        assert!(report.layers.iter().all(|layer| layer.pushed));
        let log = world.git(&["--git-dir", "app.git", "log", "--format=%s", "screen"], "");
        assert_eq!(log.lines().collect::<Vec<_>>(), ["Screen", "API", "Models (#11)", "Base"]);
        assert_eq!(gh.writes(), ["PATCH repos/acme/app/pulls/12"]);
        assert!(gh.calls()[5].contains(&"base=main".to_owned()));
        assert_eq!(
            steps,
            [
                (None, "fetching"),
                (Some(12), "rebasing"),
                (Some(12), "rebased"),
                (Some(13), "rebasing"),
                (Some(13), "rebased"),
                (None, "pushing"),
                (Some(12), "pushed"),
                (Some(13), "pushed"),
                (Some(12), "retargeting"),
                (Some(12), "retargeted"),
            ]
        );
    }

    #[test]
    fn says_what_was_pushed_when_a_fork_refuses() {
        let world = World::new();
        world.git(&["checkout", "--quiet", "-b", "api"], "work");
        world.commit("api.txt", "API");
        world.git(&["push", "--quiet", "origin", "HEAD:api"], "work");
        world.git(&["clone", "--quiet", "--bare", &world.url(), "fork.git"], "");
        world.git(&["checkout", "--quiet", "-b", "screen"], "work");
        world.commit("screen.txt", "Screen");
        let fork = world.url().replace("app.git", "fork.git");
        world.git(&["push", "--quiet", &fork, "HEAD:screen"], "work");
        world.git(&["config", "receive.denyNonFastForwards", "true"], "fork.git");
        world.git(&["checkout", "--quiet", "main"], "work");
        world.commit("main.txt", "Main moved");
        world.git(&["push", "--quiet", "origin", "HEAD:main"], "work");
        let api = world.head("api");
        let screen = world.git(&["rev-parse", "screen"], "fork.git");

        let mut top = member(13, "screen", "api", &screen, json!([]));
        top["isCrossRepository"] = json!(true);
        top["maintainerCanModify"] = json!(true);
        let seed = json!({ "data": { "repository": {
            "nameWithOwner": "acme/app", "viewerPermission": "WRITE",
            "mergeCommitAllowed": true, "squashMergeAllowed": false, "rebaseMergeAllowed": false,
            "viewerDefaultMergeMethod": "MERGE", "defaultBranchRef": { "name": "main" },
            "seed": member(12, "api", "main", &api, json!([]))
        } } });
        let gh = Fake::new()
            .answer(seed.to_string())
            .answer(json!({ "data": { "repository": { "d0": { "nodes": [top] } } } }).to_string())
            .not_found()
            .answer(
                r#"{"data":{"repository":{"pullRequest":{"headRepository":{"nameWithOwner":"sam/app"}}}}}"#,
            );
        let folder = tempfile::tempdir().unwrap();
        let git_folder = folder.path().to_owned();
        let env = world.env();
        let url = world.url();
        let report = rebase(
            &gh,
            move || Ok((folder, stack_rebase::Git::new(&git_folder, "file", Vec::new(), env)?)),
            move |name| if name == "sam/app" { fork.clone() } else { url.clone() },
            &link(12),
            &[seen(12, &api), seen(13, &screen)],
            |_| {},
        )
        .unwrap();
        assert_eq!(report.failure.unwrap().number, Some(13));
        assert_ne!(world.head("api"), api);
        let pushed: Vec<_> = report.layers.iter().map(|layer| (layer.number, layer.pushed)).collect();
        assert_eq!(pushed, [(12, true)]);
    }

    #[test]
    fn a_conflict_is_reported_with_nothing_pushed() {
        let world = World::new();
        world.git(&["checkout", "--quiet", "-b", "api"], "work");
        world.commit("shared.txt", "From the API");
        world.git(&["push", "--quiet", "origin", "HEAD:api"], "work");
        world.git(&["checkout", "--quiet", "main"], "work");
        world.commit("shared.txt", "From main");
        world.git(&["push", "--quiet", "origin", "HEAD:main"], "work");
        let api = world.head("api");
        let seed = json!({ "data": { "repository": {
            "nameWithOwner": "acme/app", "viewerPermission": "WRITE",
            "mergeCommitAllowed": true, "squashMergeAllowed": false, "rebaseMergeAllowed": false,
            "viewerDefaultMergeMethod": "MERGE", "defaultBranchRef": { "name": "main" },
            "seed": member(12, "api", "main", &api, json!([]))
        } } });
        let gh = Fake::new()
            .answer(seed.to_string())
            .answer(r#"{"data":{"repository":{"d0":{"nodes":[]}}}}"#)
            .not_found();
        let folder = tempfile::tempdir().unwrap();
        let git_folder = folder.path().to_owned();
        let env = world.env();
        let url = world.url();
        let report = rebase(
            &gh,
            move || Ok((folder, stack_rebase::Git::new(&git_folder, "file", Vec::new(), env)?)),
            move |_| url.clone(),
            &link(12),
            &[seen(12, &api)],
            |_| {},
        )
        .unwrap();
        let failure = report.failure.unwrap();
        assert_eq!(failure.number, Some(12));
        assert_eq!(
            failure.message,
            "#12 conflicts with main in shared.txt, so nothing was pushed. Rebase it by hand, then try again."
        );
        assert_eq!(world.head("api"), api);
        assert!(gh.writes().is_empty());
    }
}
