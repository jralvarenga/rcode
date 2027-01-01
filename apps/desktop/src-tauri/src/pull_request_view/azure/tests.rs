//! Fixtures shaped like Azure DevOps' documented answers (REST 7.1 and
//! `az repos pr`) and T3 Code's own fixtures. No real account is asked.
use super::*;
use crate::pull_request_view::{LineComment, LineKind, Position};

const PROJECT: &str = "6f9c9b7f-1111-4a4a-9b9b-000000000001";
const REPOSITORY: &str = "6f9c9b7f-2222-4a4a-9b9b-000000000002";
const HEAD: &str = "1111111111111111111111111111111111111111";
const ME: &str = "bilal@acme.dev";

fn pull_request() -> Value {
    json!({
        "pullRequestId": 42,
        "title": "Add the change requests page",
        "description": "Ships the page.",
        "status": "active",
        "isDraft": false,
        "mergeStatus": "succeeded",
        "createdBy": {
            "displayName": "Bilal Hassan",
            "uniqueName": ME,
            "id": "aaaaaaaa-0000-4000-8000-000000000001",
            "imageUrl": "https://dev.azure.com/acme/_api/_common/identityImage?id=x",
        },
        "creationDate": "2026-07-01T00:00:00Z",
        "sourceRefName": "refs/heads/feat/page",
        "targetRefName": "refs/heads/main",
        "lastMergeSourceCommit": { "commitId": HEAD },
        "repository": {
            "id": REPOSITORY,
            "name": "web app",
            "project": { "id": PROJECT, "name": "My Platform" },
        },
        "reviewers": [
            { "displayName": "Julius", "uniqueName": "julius@acme.dev", "id": "aaaaaaaa-0000-4000-8000-000000000002", "vote": 10 },
            { "displayName": "Ana", "uniqueName": "ana@acme.dev", "id": "aaaaaaaa-0000-4000-8000-000000000003", "vote": 0, "isRequired": true },
        ],
        "completionOptions": { "deleteSourceBranch": true, "mergeStrategy": "squash", "bypassPolicy": false },
    })
}

fn place() -> Place {
    Place::of("acme", &pull_request()).unwrap()
}

fn policy(kind: &str, status: &str, settings: Value) -> Value {
    json!({
        "status": status,
        "context": {},
        "configuration": {
            "isEnabled": true,
            "isBlocking": true,
            "type": { "id": kind, "displayName": "Policy" },
            "settings": settings,
            "url": format!("https://dev.azure.com/acme/{PROJECT}/_apis/policy/configurations/7"),
        },
    })
}

#[test]
fn reads_a_pull_request_as_a_summary() {
    let pr = summary("acme", &pull_request()).unwrap();
    assert_eq!(pr.host, Host::Azure);
    assert_eq!(
        pr.url,
        "https://dev.azure.com/acme/My%20Platform/_git/web%20app/pullrequest/42"
    );
    assert_eq!(pr.repository, "acme/My Platform/web app");
    assert_eq!((pr.state, pr.number), ("open", 42));
    assert_eq!(
        (pr.base_ref.as_str(), pr.head_ref.as_str()),
        ("main", "feat/page")
    );
    assert_eq!(pr.mergeable.as_deref(), Some("mergeable"));
    // Ana is required and hasn't voted.
    assert_eq!(pr.review_decision.as_deref(), Some("review_required"));
    let author = pr.author.unwrap();
    assert_eq!(author.login, "Bilal Hassan");
    // Its picture needs Azure's sign-in.
    assert_eq!(author.avatar_url, None);
}

#[test]
fn reads_states_and_conflicts() {
    let with = |change: Value| {
        let mut pr = pull_request();
        for (key, value) in change.as_object().unwrap() {
            pr[key] = value.clone();
        }
        summary("acme", &pr).unwrap()
    };
    let merged = with(json!({ "status": "completed", "closedDate": "2026-07-04T00:00:00Z" }));
    assert_eq!(merged.state, "merged");
    assert_eq!(merged.merged_at.as_deref(), Some("2026-07-04T00:00:00Z"));
    assert_eq!(merged.mergeable, None);
    assert_eq!(
        with(json!({ "status": "abandoned", "closedDate": "x" })).state,
        "closed"
    );
    assert_eq!(with(json!({ "isDraft": true })).state, "draft");
    assert_eq!(
        with(json!({ "mergeStatus": "conflicts" }))
            .mergeable
            .as_deref(),
        Some("conflicting")
    );
    assert_eq!(
        with(json!({ "mergeStatus": "queued" }))
            .mergeable
            .as_deref(),
        Some("unknown")
    );
}

#[test]
fn refuses_what_it_cant_trust() {
    let mut pr = pull_request();
    pr["repository"]["id"] = json!("not-a-guid");
    assert_eq!(Place::of("acme", &pr), None);
    let mut pr = pull_request();
    pr["repository"]["name"] = json!("@etc/passwd");
    assert!(summary("acme", &pr).is_none());
    let mut pr = pull_request();
    pr["pullRequestId"] = json!(0);
    assert!(summary("acme", &pr).is_none());
}

#[test]
fn votes_become_a_review_decision() {
    let reviewers = |votes: &[i64]| {
        Value::Array(
            votes
                .iter()
                .map(|vote| json!({ "displayName": "x", "vote": vote }))
                .collect(),
        )
    };
    assert_eq!(
        review_decision(&reviewers(&[10, 0]), 0).as_deref(),
        Some("approved")
    );
    assert_eq!(
        review_decision(&reviewers(&[5]), 0).as_deref(),
        Some("approved")
    );
    assert_eq!(
        review_decision(&reviewers(&[10, -5]), 0).as_deref(),
        Some("changes_requested")
    );
    assert_eq!(
        review_decision(&reviewers(&[10, -10]), 0).as_deref(),
        Some("changes_requested")
    );
    assert_eq!(
        review_decision(&reviewers(&[10]), 2).as_deref(),
        Some("review_required")
    );
    assert_eq!(review_decision(&reviewers(&[0]), 0), None);
    let read = read_reviewers(&json!([
        { "displayName": "A", "vote": 10 },
        { "displayName": "B", "vote": -5 },
        { "displayName": "C", "vote": 0 },
        { "displayName": "D", "vote": 0, "hasDeclined": true },
    ]));
    let states: Vec<&str> = read
        .iter()
        .map(|reviewer| reviewer.state.as_str())
        .collect();
    assert_eq!(
        states,
        ["approved", "changes_requested", "requested", "dismissed"]
    );
}

#[test]
fn reads_threads_votes_and_comments() {
    let threads = json!({ "value": [
        {
            "id": 1,
            "properties": {
                "CodeReviewThreadType": { "$type": "System.String", "$value": "VoteUpdate" },
                "CodeReviewVoteResult": { "$type": "System.String", "$value": "10" },
            },
            "comments": [{ "id": 1, "commentType": "system", "content": "Julius voted 10", "author": { "displayName": "Julius" }, "publishedDate": "2026-07-03T00:00:00Z" }],
        },
        {
            "id": 2,
            "status": "active",
            "comments": [
                { "id": 1, "commentType": "system", "content": "Bilal pushed", "publishedDate": "x" },
                { "id": 2, "commentType": "text", "content": "First remark.", "author": { "displayName": "Bilal" }, "publishedDate": "2026-07-02T00:00:00Z" },
            ],
        },
        {
            "id": 3,
            "status": "fixed",
            "threadContext": { "filePath": "/src/app.ts", "rightFileStart": { "line": 4, "offset": 1 }, "rightFileEnd": { "line": 6, "offset": 1 } },
            "comments": [
                { "id": 1, "content": "Rename this.", "author": { "displayName": "Ana" }, "publishedDate": "2026-07-02T00:00:00Z" },
                { "id": 2, "content": "Done.", "author": { "displayName": "Bilal" }, "publishedDate": "2026-07-02T01:00:00Z", "parentCommentId": 1 },
                { "id": 3, "content": "gone", "isDeleted": true },
            ],
        },
        {
            "id": 4,
            "threadContext": { "filePath": "/old.ts", "leftFileStart": { "line": 9, "offset": 1 } },
            "comments": [{ "id": 1, "content": "Why remove it?", "publishedDate": "2026-07-02T00:00:00Z" }],
        },
        { "id": 5, "isDeleted": true, "comments": [{ "id": 1, "content": "x" }] },
    ]});
    let (timeline, found) = read_threads(&threads, true);
    assert_eq!(timeline.len(), 2);
    assert_eq!(timeline[0].kind, "review");
    assert_eq!(timeline[0].state.as_deref(), Some("approved"));
    assert_eq!(
        (timeline[1].kind, timeline[1].body.as_str()),
        ("comment", "First remark.")
    );
    assert_eq!(found.len(), 2);
    let renamed = &found[0];
    assert_eq!(
        (renamed.id.as_str(), renamed.path.as_str(), renamed.line),
        ("3", "src/app.ts", Some(6))
    );
    assert_eq!(
        (renamed.side, renamed.resolved, renamed.comment_count),
        ("additions", true, 2)
    );
    assert_eq!(
        (found[1].side, found[1].line, found[1].resolved),
        ("deletions", Some(9), false)
    );
    let (_, closed) = read_threads(&threads, false);
    assert!(!closed[0].can_reply);
}

#[test]
fn reads_policies_as_checks_and_what_holds_a_merge_back() {
    let mut build = policy(BUILD_POLICY, "rejected", json!({ "displayName": "CI" }));
    build["context"] = json!({ "buildId": 99, "buildDefinitionName": "web-ci" });
    let mut optional_status = policy(STATUS_POLICY, "running", json!({ "statusName": "lint" }));
    optional_status["configuration"]["isBlocking"] = json!(false);
    let reviewers = policy(
        MINIMUM_REVIEWERS_POLICY,
        "approved",
        json!({ "minimumApproverCount": 2 }),
    );
    let off = {
        let mut off = policy(BUILD_POLICY, "queued", json!({ "displayName": "Off" }));
        off["configuration"]["isEnabled"] = json!(false);
        off
    };
    let policies = vec![build, optional_status, reviewers, off];
    let checks = read_checks(&policies, false);
    assert_eq!(checks.len(), 2);
    assert_eq!(
        (
            checks[0].name.as_str(),
            checks[0].status,
            checks[0].is_required
        ),
        ("CI", "failed", true)
    );
    assert_eq!(
        checks[0].url.as_deref(),
        Some(format!("https://dev.azure.com/acme/{PROJECT}/_build/results?buildId=99").as_str())
    );
    assert_eq!(
        (
            checks[1].name.as_str(),
            checks[1].status,
            checks[1].is_required
        ),
        ("lint", "running", false)
    );
    let merging = read_merging(&pull_request(), &policies, ME);
    assert_eq!(merging.status, "blocked");
    assert_eq!(merging.required_approvals, 2);
    assert_eq!(merging.default_method, Some(Method::Squash));
    assert!(merging.can_auto_merge);
    assert_eq!(merge_status(&pull_request(), &[]), "clean");
    let mut draft = pull_request();
    draft["isDraft"] = json!(true);
    assert_eq!(merge_status(&draft, &[]), "draft");
    // A build held back on a draft would never finish, so it isn't shown.
    let held = policy(BUILD_POLICY, "queued", json!({}));
    assert!(read_checks(&[held], true).is_empty());
}

#[test]
fn a_merge_strategy_policy_limits_the_ways_of_merging() {
    let only_squash = policy(
        MERGE_STRATEGY_POLICY,
        "approved",
        json!({ "allowSquash": true, "allowNoFastForward": false }),
    );
    let merging = read_merging(&pull_request(), std::slice::from_ref(&only_squash), ME);
    assert_eq!(merging.methods, [Method::Squash]);
    assert_eq!(
        strategy_for(Method::Merge, std::slice::from_ref(&only_squash)),
        None
    );
    let rebase_merge = policy(
        MERGE_STRATEGY_POLICY,
        "approved",
        json!({ "allowRebaseMerge": true }),
    );
    assert_eq!(
        strategy_for(Method::Rebase, &[rebase_merge]),
        Some("rebaseMerge")
    );
    assert_eq!(strategy_for(Method::Rebase, &[]), Some("rebase"));
    // A policy that allows nothing is in a form rcode doesn't know.
    let unknown = policy(MERGE_STRATEGY_POLICY, "approved", json!({}));
    assert_eq!(
        strategy_for(Method::Merge, &[unknown]),
        Some("noFastForward")
    );
}

#[test]
fn reads_a_whole_detail() {
    let mut parts = Parts {
        organization: "acme".into(),
        pr: pull_request(),
        me: ME.into(),
        threads: json!({ "value": [] }),
        labels: json!({ "value": [{ "id": "4f1c0000-0000-4000-8000-000000000000", "name": "release-1.0", "active": true }] }),
        commits: json!({ "value": [{ "commitId": HEAD, "comment": "Add the page\n\nLonger.", "author": { "name": "Bilal", "date": "2026-07-01T00:00:00Z" } }] }),
        changes: vec![
            json!({ "changeType": "edit", "item": { "path": "/src/app.ts", "objectId": "a".repeat(40), "originalObjectId": "b".repeat(40) } }),
            json!({ "changeType": "add", "item": { "path": "/docs", "isFolder": true } }),
        ],
        policies: json!([]),
        repository: json!({ "defaultBranch": "refs/heads/main" }),
        parents: vec![{
            let mut parent = pull_request();
            parent["pullRequestId"] = json!(41);
            parent["title"] = json!("Base work");
            parent
        }],
    };
    let detail = parse_detail(&parts).unwrap();
    assert!(detail.is_mine);
    // Azure doesn't count lines, and 0 would say nothing changed.
    assert_eq!((detail.additions, detail.deletions), (None, None));
    assert_eq!(detail.files.len(), 1);
    assert_eq!(
        (
            detail.files[0].path.as_str(),
            detail.files[0].change.as_str()
        ),
        ("src/app.ts", "modified")
    );
    assert_eq!(detail.commits[0].headline, "Add the page");
    assert_eq!(detail.labels[0].name, "release-1.0");
    assert_eq!(detail.trunk.as_deref(), Some("main"));
    assert_eq!(detail.stacked_on.unwrap().number, 41);
    assert_eq!(detail.supports, SUPPORTS);
    assert!(!detail.supports.assignees);

    // No policies is something that was read, unlike an error.
    parts.pr["mergeStatus"] = json!("succeeded");
    parts.pr["isDraft"] = json!(false);
    assert_eq!(parse_detail(&parts).unwrap().merging.status, "clean");
    parts.policies = Value::Null;
    assert_eq!(parse_detail(&parts).unwrap().merging.status, "unknown");
}

#[test]
fn reads_changed_files() {
    let a = "a".repeat(40);
    let b = "b".repeat(40);
    let read = |entry: Value| Change_::read(&entry);
    let edit = read(json!({ "changeType": "edit", "item": { "path": "/x.ts", "objectId": a, "originalObjectId": b } })).unwrap();
    assert_eq!(
        (edit.kind, edit.new.as_deref(), edit.old.as_deref()),
        (Kind::Modified, Some(a.as_str()), Some(b.as_str()))
    );
    let added =
        read(json!({ "changeType": "add", "item": { "path": "/new.ts", "objectId": a } })).unwrap();
    assert_eq!((added.kind, added.old), (Kind::Added, None));
    let deleted = read(
        json!({ "changeType": "delete", "item": { "path": "/gone.ts", "originalObjectId": b } }),
    )
    .unwrap();
    assert_eq!(
        (deleted.kind, deleted.new, deleted.old.as_deref()),
        (Kind::Deleted, None, Some(b.as_str()))
    );
    let renamed = read(json!({ "changeType": "rename, edit", "sourceServerItem": "/old name.ts", "item": { "path": "/new name.ts", "objectId": a, "originalObjectId": b } })).unwrap();
    assert_eq!(
        renamed.kind,
        Kind::Renamed {
            from: "old name.ts".into(),
            edited: true
        }
    );
    assert_eq!(renamed.old_path(), "old name.ts");
    assert!(
        read(
            json!({ "changeType": "edit", "item": { "path": "/sub", "gitObjectType": "commit" } })
        )
        .is_none()
    );
    assert_eq!(
        latest_iteration(&json!({ "value": [{ "id": 1 }, { "id": 3 }, { "id": 2 }] })),
        Some(3)
    );
}

#[test]
fn writes_a_patch_every_diff_viewer_reads() {
    let change = Change_ {
        path: "README.md".into(),
        kind: Kind::Modified,
        new: None,
        old: None,
    };
    let patch = file_patch(&change, b"one\ntwo\nthree\n", b"one\ntwo again\nthree\n");
    assert_eq!(
        patch,
        "diff --git a/README.md b/README.md\n--- a/README.md\n+++ b/README.md\n@@ -1,3 +1,3 @@\n one\n-two\n+two again\n three\n"
    );
    let deleted = Change_ {
        path: "OLD.md".into(),
        kind: Kind::Deleted,
        new: None,
        old: None,
    };
    let patch = file_patch(&deleted, b"gone\n", b"");
    assert!(
        patch.contains(
            "deleted file mode 100644\n--- a/OLD.md\n+++ /dev/null\n@@ -1 +0,0 @@\n-gone"
        )
    );
    let moved = Change_ {
        path: "docs/new.md".into(),
        kind: Kind::Renamed {
            from: "docs/old.md".into(),
            edited: false,
        },
        new: None,
        old: None,
    };
    assert_eq!(
        file_patch(&moved, b"same\n", b"same\n"),
        "diff --git a/docs/old.md b/docs/new.md\nsimilarity index 100%\nrename from docs/old.md\nrename to docs/new.md\n--- a/docs/old.md\n+++ b/docs/new.md\n"
    );
    let binary = Change_ {
        path: "logo.png".into(),
        kind: Kind::Modified,
        new: None,
        old: None,
    };
    assert!(
        file_patch(&binary, b"\x89PNG\0", b"\x89PNG\0\0")
            .contains("Binary files a/logo.png and b/logo.png differ")
    );
    assert_eq!(quote("a/with \"quote\"\n"), "\"a/with \\\"quote\\\"\\n\"");
    assert_eq!(quote("a/plain name.ts"), "a/plain name.ts");
}

#[test]
fn unzips_only_the_blobs_asked_for() {
    use std::io::Write as _;
    let folder = tempfile::tempdir().unwrap();
    let archive = folder.path().join("blobs.zip");
    let mut zip = zip::ZipWriter::new(std::fs::File::create(&archive).unwrap());
    let options = zip::write::SimpleFileOptions::default();
    let wanted = "a".repeat(40);
    zip.start_file(wanted.to_uppercase(), options).unwrap();
    zip.write_all(b"hello\n").unwrap();
    zip.start_file("b".repeat(40), options).unwrap();
    zip.write_all(b"not asked for\n").unwrap();
    zip.start_file("c".repeat(40), options).unwrap();
    zip.write_all(&vec![b'x'; MAX_FILE_BYTES + 1]).unwrap();
    zip.finish().unwrap();
    let found = unzip(&archive, &[wanted.clone(), "c".repeat(40)]).unwrap();
    assert_eq!(found.len(), 1);
    assert_eq!(found[&wanted], b"hello\n");
    std::fs::write(&archive, b"not a zip").unwrap();
    assert!(unzip(&archive, &[wanted]).is_err());
}

fn invoke(write: &Write) -> &Invoke {
    match write {
        Write::Rest(request) => request,
        Write::Vote(vote) => panic!("a vote, {vote}"),
    }
}

fn write(change: Change) -> Result<Vec<Write>, String> {
    writes(&place(), &change, &pull_request(), &[], &Value::Null)
}

#[test]
fn completes_with_the_head_the_person_saw() {
    let calls = write(Change::Merge {
        method: Method::Merge,
        commit: HEAD[..12].into(),
        bypass: false,
    })
    .unwrap();
    let request = invoke(&calls[0]);
    assert_eq!(
        (request.resource, request.method),
        ("repositories", "PATCH")
    );
    assert_eq!(
        request.route[1],
        ("repositoryId", format!("{REPOSITORY}/pullRequests/42"))
    );
    let body = request.body.as_ref().unwrap();
    assert_eq!(body["status"], "completed");
    assert_eq!(body["lastMergeSourceCommit"]["commitId"], HEAD);
    // What was set stays, the strategy chosen replaces Azure's.
    assert_eq!(
        body["completionOptions"],
        json!({ "deleteSourceBranch": true, "mergeStrategy": "noFastForward" })
    );
    let pushed = write(Change::Merge {
        method: Method::Merge,
        commit: "2".repeat(40),
        bypass: false,
    });
    assert!(pushed.unwrap_err().contains("pushed"));
    let bypass = write(Change::Merge {
        method: Method::Merge,
        commit: HEAD.into(),
        bypass: true,
    });
    assert!(bypass.unwrap_err().contains("policies"));
    let blocked = writes(
        &place(),
        &Change::Merge {
            method: Method::Merge,
            commit: HEAD.into(),
            bypass: false,
        },
        &pull_request(),
        &[policy(BUILD_POLICY, "rejected", json!({}))],
        &Value::Null,
    );
    assert!(blocked.unwrap_err().contains("policies"));
    let mut conflicting = pull_request();
    conflicting["mergeStatus"] = json!("conflicts");
    let refused = writes(
        &place(),
        &Change::Merge {
            method: Method::Squash,
            commit: HEAD.into(),
            bypass: false,
        },
        &conflicting,
        &[],
        &Value::Null,
    );
    assert!(refused.unwrap_err().contains("conflicts"));
}

#[test]
fn reviews_vote_and_comment() {
    let calls = write(Change::Review {
        verdict: Verdict::Approve,
        body: "Looks good.".into(),
        commit: HEAD.into(),
        comments: Vec::new(),
    })
    .unwrap();
    assert_eq!(calls[0], Write::Vote("approve"));
    let thread = invoke(&calls[1]);
    assert_eq!(
        (thread.resource, thread.method),
        ("pullRequestThreads", "POST")
    );
    assert_eq!(
        thread.body.as_ref().unwrap()["comments"][0]["content"],
        "Looks good."
    );
    let calls = write(Change::Review {
        verdict: Verdict::RequestChanges,
        body: " ".into(),
        commit: HEAD.into(),
        comments: Vec::new(),
    })
    .unwrap();
    assert_eq!(calls, [Write::Vote("wait-for-author")]);
    let empty = write(Change::Review {
        verdict: Verdict::Comment,
        body: "".into(),
        commit: HEAD.into(),
        comments: Vec::new(),
    });
    assert!(empty.is_err());
    let stale = write(Change::Review {
        verdict: Verdict::Approve,
        body: "".into(),
        commit: "3".repeat(40),
        comments: Vec::new(),
    });
    assert!(stale.unwrap_err().contains("pushed"));
}

#[test]
fn line_comments_are_threads_of_their_own() {
    let at = |kind, old, new| Position { kind, old, new };
    let comment = LineComment {
        path: "src/app.ts".into(),
        old_path: None,
        body: "Rename this.".into(),
        start: Some(at(LineKind::Added, 3, 4)),
        end: at(LineKind::Context, 5, 6),
    };
    let calls = write(Change::LineComment {
        comment,
        commit: HEAD.into(),
    })
    .unwrap();
    let context = &invoke(&calls[0]).body.as_ref().unwrap()["threadContext"];
    assert_eq!(context["filePath"], "/src/app.ts");
    assert_eq!(context["rightFileStart"]["line"], 4);
    assert_eq!(context["rightFileEnd"]["line"], 6);
    let removed = LineComment {
        path: "new.ts".into(),
        old_path: Some("old.ts".into()),
        body: "Why?".into(),
        start: None,
        end: at(LineKind::Removed, 9, 8),
    };
    let calls = write(Change::LineComment {
        comment: removed,
        commit: HEAD.into(),
    })
    .unwrap();
    let context = &invoke(&calls[0]).body.as_ref().unwrap()["threadContext"];
    assert_eq!(context["filePath"], "/old.ts");
    assert_eq!(context["leftFileEnd"]["line"], 9);
}

#[test]
fn edits_what_azure_has() {
    let body = write(Change::Body {
        body: "New text".into(),
        expected: "Ships the page.".into(),
    })
    .unwrap();
    assert_eq!(
        invoke(&body[0]).body,
        Some(json!({ "description": "New text" }))
    );
    let stale = write(Change::Body {
        body: "New".into(),
        expected: "Something else".into(),
    });
    assert!(stale.unwrap_err().contains("changed"));
    let label = write(Change::Label {
        name: "release".into(),
        add: true,
    })
    .unwrap();
    assert_eq!(invoke(&label[0]).resource, "pullRequestLabels");
    let labels =
        json!({ "value": [{ "id": "4f1c0000-0000-4000-8000-000000000000", "name": "Release" }] });
    let remove = writes(
        &place(),
        &Change::Label {
            name: "release".into(),
            add: false,
        },
        &pull_request(),
        &[],
        &labels,
    )
    .unwrap();
    let request = invoke(&remove[0]);
    assert_eq!(
        (request.method, request.route.last().unwrap().1.as_str()),
        ("DELETE", "4f1c0000-0000-4000-8000-000000000000")
    );
    let reviewer = "aaaaaaaa-0000-4000-8000-000000000009";
    let add = write(Change::Reviewer {
        login: reviewer.into(),
        add: true,
    })
    .unwrap();
    assert_eq!(
        (invoke(&add[0]).method, invoke(&add[0]).resource),
        ("PUT", "pullRequestReviewers")
    );
    assert!(
        write(Change::Reviewer {
            login: "@me".into(),
            add: true
        })
        .is_err()
    );
    let resolve = write(Change::Resolve {
        thread: "3".into(),
        on: true,
    })
    .unwrap();
    assert_eq!(invoke(&resolve[0]).body, Some(json!({ "status": "fixed" })));
    assert!(
        write(Change::Resolve {
            thread: "3/../4".into(),
            on: true
        })
        .is_err()
    );
    let reply = write(Change::Reply {
        thread: "3".into(),
        body: "Done.".into(),
    })
    .unwrap();
    assert_eq!(invoke(&reply[0]).resource, "pullRequestThreadComments");
    let draft = write(Change::Draft { on: true }).unwrap();
    assert_eq!(invoke(&draft[0]).body, Some(json!({ "isDraft": true })));
    assert!(write(Change::Draft { on: false }).unwrap().is_empty());
    let close = write(Change::Close { on: true }).unwrap();
    assert_eq!(
        invoke(&close[0]).body,
        Some(json!({ "status": "abandoned" }))
    );
    assert!(write(Change::Close { on: false }).is_err());
    assert!(
        write(Change::Assignee {
            login: "x".into(),
            add: true
        })
        .is_err()
    );
    assert!(write(Change::AskCubic).is_err());
    // Every call is one `az devops invoke` takes as it is.
    for change in [
        Change::Close { on: true },
        Change::Resolve {
            thread: "3".into(),
            on: false,
        },
    ] {
        for call in write(change).unwrap() {
            let args = invoke(&call).args("acme", None);
            assert!(args.contains(&"--organization=https://dev.azure.com/acme".to_owned()));
        }
    }
}

#[test]
fn reopens_only_an_abandoned_one() {
    let mut abandoned = pull_request();
    abandoned["status"] = json!("abandoned");
    let calls = writes(
        &place(),
        &Change::Close { on: false },
        &abandoned,
        &[],
        &Value::Null,
    )
    .unwrap();
    assert_eq!(invoke(&calls[0]).body, Some(json!({ "status": "active" })));
    let refused = writes(
        &place(),
        &Change::Draft { on: true },
        &abandoned,
        &[],
        &Value::Null,
    );
    assert!(refused.is_err());
}

#[test]
fn finds_a_branch_pull_request() {
    let mine = found("acme", "feat/page", &pull_request(), ME).unwrap();
    assert!(mine.is_mine);
    assert_eq!(mine.summary.head_ref, "feat/page");
    assert!(
        !found("acme", "x", &pull_request(), "someone@else.dev")
            .unwrap()
            .is_mine
    );
}

#[test]
fn comments_on_one_that_is_over_too() {
    let mut pr = pull_request();
    pr["status"] = json!("completed");
    let comment = |body: &str| {
        let change = Change::Comment { body: body.into() };
        writes(&place(), &change, &pr, &[], &Value::Null)
    };
    let calls = comment(" Hi ").unwrap();
    assert_eq!(calls.len(), 1);
    let call = invoke(&calls[0]);
    assert_eq!(call.resource, "pullRequestThreads");
    assert_eq!(call.method, "POST");
    assert_eq!(
        call.body,
        Some(json!({
            "comments": [{ "parentCommentId": 0, "content": "Hi", "commentType": 1 }],
            "status": 1,
        }))
    );
    assert!(comment(" ").is_err());
}
