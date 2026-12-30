//! Merging and rebasing a whole stack of GitHub pull requests, after T3 Code's
//! `githubStackActions.ts` (MIT, Copyright (c) 2025 T3 Tools Inc.).
//!
//! A stack is found from the branches: a pull request whose base is another
//! open one's head sits on it. GitHub's own stacks, where it has them, are read
//! too, and merged the way T3 Code does: one `merge-async` of the top layer
//! lands every open layer below. Everything else merges one pull request at a
//! time, base first, each read again right before it's merged.
//!
//! Every write is one the person confirmed, and names the head commits they
//! saw, so nothing pushed since is merged or replaced.
use super::{Link, run_gh, write_failure};
use crate::pull_request_view::stack_rebase::{self, Below, Failure, Layer, Step};
use crate::pull_request_view::{Method, is_commit, same_commit, text};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{collections::HashSet, time::Duration};

/// A stack taller than this is something else, and its reads would be slow.
const MAX_MEMBERS: usize = 30;
const MAX_ROUNDS: usize = 10;
/// How long GitHub may take to work out whether it can merge, after a merge
/// below or a new base.
const CHECK_TRIES: u32 = 30;
const CHECK_EVERY: Duration = Duration::from_secs(2);
/// How long GitHub's own stack merge may run before rcode stops waiting.
const NATIVE_WAIT: Duration = Duration::from_secs(5 * 60);

const FIELDS: &str = "fragment F on PullRequest { number title url state isDraft headRefName \
     headRefOid baseRefName isCrossRepository maintainerCanModify mergeStateStatus \
     viewerCanMergeAsAdmin headRepository { nameWithOwner viewerPermission } \
     timelineItems(itemTypes: [BASE_REF_CHANGED_EVENT], last: 1) { nodes { \
     ... on BaseRefChangedEvent { previousRefName currentRefName } } } }";

/// What reaches GitHub, so tests can answer for it.
pub(super) trait Gh {
    /// What `gh` printed, or whether it timed out and all it printed.
    fn run(&self, args: &[String]) -> Result<String, (bool, String)>;
    fn wait(&self, time: Duration);
}

pub(super) struct Cli;

impl Gh for Cli {
    fn run(&self, args: &[String]) -> Result<String, (bool, String)> {
        let args: Vec<&str> = args.iter().map(String::as_str).collect();
        let result = run_gh(&args, None).map_err(|error| (false, error))?;
        if result.success() {
            Ok(result.text())
        } else {
            Err((result.status.is_none(), result.combined()))
        }
    }

    fn wait(&self, time: Duration) {
        std::thread::sleep(time);
    }
}

/// Everything the person confirms before a stack is merged or rebased.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StackPlan {
    /// `owner/name`.
    pub(crate) repository: String,
    pub(crate) default_branch: String,
    pub(crate) methods: Vec<Method>,
    pub(crate) default_method: Option<Method>,
    /// Whether this account can write to the repository.
    pub(crate) can_write: bool,
    /// Base first, every parent before its children.
    pub(crate) members: Vec<StackMember>,
    /// GitHub's own stack, when the repository has them.
    pub(crate) native: Option<NativeStack>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StackMember {
    pub(crate) url: String,
    pub(crate) number: u32,
    pub(crate) title: String,
    /// `open` or `draft`: the others aren't part of a stack.
    pub(crate) state: String,
    pub(crate) head_ref: String,
    pub(crate) head_sha: String,
    pub(crate) base_ref: String,
    /// The member it sits on, by number.
    pub(crate) parent: Option<u32>,
    pub(crate) is_fork: bool,
    /// Whether this account can push to its branch.
    pub(crate) can_push: bool,
    /// GitHub's `mergeStateStatus`, lowercased, as it stands now.
    pub(crate) merge_status: String,
    pub(crate) can_bypass: bool,
    /// The merged pull request it sat on, for the one at the bottom.
    pub(crate) merged_below: Option<MergedBelow>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MergedBelow {
    pub(crate) number: u32,
    pub(crate) head_sha: String,
    /// Where it was merged, which the stack goes on from.
    pub(crate) base_ref: String,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeStack {
    pub(crate) number: u64,
    pub(crate) base: String,
    /// Bottom first, merged ones included.
    pub(crate) layers: Vec<NativeLayer>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeLayer {
    pub(crate) number: u32,
    pub(crate) head_sha: Option<String>,
    pub(crate) state: String,
    pub(crate) is_draft: bool,
}

/// A head the person saw, by pull request.
#[derive(Clone, Debug, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SeenHead {
    pub(crate) number: u32,
    pub(crate) commit: String,
}

/// How a rebase goes, one layer at a time.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RebaseProgress {
    pub(crate) number: Option<u32>,
    /// `fetching`, `rebasing`, `rebased`, `unchanged`, `pushing`, `pushed`,
    /// `retargeting` or `retargeted`.
    pub(crate) status: &'static str,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RebaseReport {
    pub(crate) layers: Vec<RebasedLayer>,
    /// What stopped it, and at which pull request.
    pub(crate) failure: Option<StackFailure>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RebasedLayer {
    pub(crate) number: u32,
    pub(crate) pushed: bool,
    pub(crate) left_out: u32,
    /// The new base it was given, for one whose base was merged.
    pub(crate) retargeted: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StackFailure {
    pub(crate) number: Option<u32>,
    pub(crate) message: String,
}

/// Reads the stack `link` is in, all of it, as it stands now.
pub(super) fn plan(gh: &impl Gh, link: &Link) -> Result<StackPlan, String> {
    let first = graphql(
        gh,
        &format!(
            "query($owner: String!, $name: String!, $number: Int!) {{ repository(owner: $owner, \
             name: $name) {{ nameWithOwner viewerPermission mergeCommitAllowed squashMergeAllowed \
             rebaseMergeAllowed viewerDefaultMergeMethod defaultBranchRef {{ name }} \
             seed: pullRequest(number: $number) {{ ...F }} }} }} {FIELDS}"
        ),
        &link.variables(),
    )?;
    let repository = &first["data"]["repository"];
    let seed = &repository["seed"];
    if !matches!(seed["state"].as_str(), Some("OPEN")) {
        return Err("Only the stack of an open pull request can be merged or rebased.".into());
    }
    let default_branch = text(&repository["defaultBranchRef"]["name"]);
    let can_write = is_writer(&repository["viewerPermission"]);
    let mut found: Vec<Value> = vec![seed.clone()];
    let mut expanded: HashSet<u32> = HashSet::new();
    let mut is_top_known = false;
    for _ in 0..MAX_ROUNDS {
        let root = &found[0];
        let up = (!is_top_known && text(&root["baseRefName"]) != default_branch)
            .then(|| text(&root["baseRefName"]));
        let down: Vec<String> = found
            .iter()
            .filter(|pr| !expanded.contains(&number(pr)) && pr["isCrossRepository"] != true)
            .map(|pr| text(&pr["headRefName"]))
            .collect();
        if up.is_none() && down.is_empty() {
            break;
        }
        expanded.extend(found.iter().map(number));
        let mut declared = vec!["$owner: String!".to_owned(), "$name: String!".to_owned()];
        let mut fields = Vec::new();
        let mut variables = link.variables()[..2].to_vec();
        if let Some(base) = &up {
            declared.push("$up: String!".into());
            fields.push("up: pullRequests(headRefName: $up, states: OPEN, first: 3) { nodes { ...F } }".to_owned());
            variables.push(("-f", format!("up={base}")));
        }
        for (index, head) in down.iter().enumerate() {
            declared.push(format!("$d{index}: String!"));
            fields.push(format!(
                "d{index}: pullRequests(baseRefName: $d{index}, states: OPEN, first: 20) {{ nodes {{ ...F }} }}"
            ));
            variables.push(("-f", format!("d{index}={head}")));
        }
        let answer = graphql(
            gh,
            &format!(
                "query({}) {{ repository(owner: $owner, name: $name) {{ {} }} }} {FIELDS}",
                declared.join(", "),
                fields.join(" ")
            ),
            &variables,
        )?;
        let repository = &answer["data"]["repository"];
        if up.is_some() {
            let parents: Vec<&Value> = nodes(&repository["up"])
                .iter()
                .filter(|pr| pr["isCrossRepository"] != true && number(pr) != number(&found[0]))
                .collect();
            // Two pull requests with that head is no stack anyone can tell.
            match parents[..] {
                [parent] if !found.iter().any(|pr| number(pr) == number(parent)) => {
                    found.insert(0, parent.clone());
                }
                _ => is_top_known = true,
            }
        }
        for index in 0..down.len() {
            for child in nodes(&repository[format!("d{index}").as_str()]) {
                if !found.iter().any(|pr| number(pr) == number(child)) {
                    found.push(child.clone());
                }
            }
        }
        if found.len() > MAX_MEMBERS {
            return Err("That stack is too tall for rcode to merge or rebase.".into());
        }
    }

    let mut members = order(&found, &default_branch);
    if let Some(root) = members.first_mut() {
        root.merged_below = merged_below(gh, link, &found, root, &default_branch)?;
    }
    let native = native_stack(gh, link)?;
    Ok(StackPlan {
        repository: text(&repository["nameWithOwner"]),
        default_branch,
        methods: [
            (Method::Merge, "mergeCommitAllowed"),
            (Method::Squash, "squashMergeAllowed"),
            (Method::Rebase, "rebaseMergeAllowed"),
        ]
        .into_iter()
        .filter(|(_, field)| repository[*field] == true)
        .map(|(method, _)| method)
        .collect(),
        default_method: Method::parse(&repository["viewerDefaultMergeMethod"]),
        can_write,
        members: members
            .into_iter()
            .map(|member| StackMember {
                can_push: member.can_push && (member.is_fork || can_write),
                ..member
            })
            .collect(),
        native,
    })
}

/// The members base first, each parent before its children, and children by
/// number. Only what hangs from the one at the bottom is kept.
fn order(found: &[Value], default_branch: &str) -> Vec<StackMember> {
    let parent_of = |pr: &Value| -> Option<u32> {
        let base = text(&pr["baseRefName"]);
        if base == default_branch {
            return None;
        }
        let mut parents = found.iter().filter(|other| {
            other["isCrossRepository"] != true
                && text(&other["headRefName"]) == base
                && number(other) != number(pr)
        });
        match (parents.next(), parents.next()) {
            (Some(parent), None) => Some(number(parent)),
            _ => None,
        }
    };
    let Some(root) = found.iter().find(|pr| parent_of(pr).is_none()) else {
        return Vec::new();
    };
    let mut ordered = vec![root];
    let mut index = 0;
    while index < ordered.len() {
        let parent = number(ordered[index]);
        let mut children: Vec<&Value> = found
            .iter()
            .filter(|pr| parent_of(pr) == Some(parent))
            .filter(|pr| !ordered.iter().any(|known| number(known) == number(pr)))
            .collect();
        children.sort_by_key(|pr| number(pr));
        ordered.extend(children);
        index += 1;
    }
    ordered
        .into_iter()
        .map(|pr| {
            let is_fork = pr["isCrossRepository"] == true;
            let head_repository = &pr["headRepository"];
            StackMember {
                url: text(&pr["url"]),
                number: number(pr),
                title: text(&pr["title"]),
                state: if pr["isDraft"] == true { "draft" } else { "open" }.into(),
                head_ref: text(&pr["headRefName"]),
                head_sha: text(&pr["headRefOid"]),
                base_ref: text(&pr["baseRefName"]),
                parent: parent_of(pr),
                is_fork,
                // A fork's branch takes a push from whoever it lets in. The
                // repository's own needs write access, checked with it.
                can_push: head_repository.is_object()
                    && (!is_fork
                        || is_writer(&head_repository["viewerPermission"])
                        || pr["maintainerCanModify"] == true),
                merge_status: text(&pr["mergeStateStatus"]).to_lowercase(),
                can_bypass: pr["viewerCanMergeAsAdmin"] == true,
                merged_below: None,
            }
        })
        .collect()
}

/// The pull request the bottom one sat on, when that was merged: its base is
/// still that branch, or was moved off it when it was merged. A branch that
/// goes on after its merge, like a `develop` released into `main`, is a base of
/// its own: taking the stack off it would merge what it hasn't released.
fn merged_below(
    gh: &impl Gh,
    link: &Link,
    found: &[Value],
    root: &StackMember,
    default_branch: &str,
) -> Result<Option<MergedBelow>, String> {
    let pr = found
        .iter()
        .find(|pr| number(pr) == root.number)
        .unwrap_or(&Value::Null);
    let mut names = Vec::new();
    if root.base_ref != default_branch {
        names.push(root.base_ref.clone());
    }
    let change = nodes(&pr["timelineItems"])
        .last()
        .cloned()
        .unwrap_or_default();
    let previous = text(&change["previousRefName"]);
    if text(&change["currentRefName"]) == root.base_ref
        && !previous.is_empty()
        && previous != root.base_ref
    {
        names.push(previous);
    }
    if names.is_empty() {
        return Ok(None);
    }
    let mut declared = vec!["$owner: String!".to_owned(), "$name: String!".to_owned()];
    let mut fields = Vec::new();
    let mut variables = link.variables()[..2].to_vec();
    for (index, name) in names.iter().enumerate() {
        declared.push(format!("$m{index}: String!"));
        fields.push(format!(
            "m{index}: pullRequests(headRefName: $m{index}, states: MERGED, first: 5, \
             orderBy: {{ field: UPDATED_AT, direction: DESC }}) {{ nodes {{ number headRefOid \
             baseRefName isCrossRepository }} }} \
             t{index}: ref(qualifiedName: $t{index}) {{ target {{ oid }} }}"
        ));
        declared.push(format!("$t{index}: String!"));
        variables.push(("-f", format!("m{index}={name}")));
        variables.push(("-f", format!("t{index}=refs/heads/{name}")));
    }
    let answer = graphql(
        gh,
        &format!(
            "query({}) {{ repository(owner: $owner, name: $name) {{ {} }} }}",
            declared.join(", "),
            fields.join(" ")
        ),
        &variables,
    )?;
    let repository = &answer["data"]["repository"];
    Ok((0..names.len()).find_map(|index| {
        let merged: Vec<&Value> = nodes(&repository[format!("m{index}").as_str()])
            .iter()
            .filter(|pr| pr["isCrossRepository"] != true && is_commit(&text(&pr["headRefOid"])))
            .collect();
        let last = *merged.first()?;
        let head_sha = text(&last["headRefOid"]);
        let branch = &repository[format!("t{index}").as_str()];
        // One that is still there was only a layer when nothing came after its
        // merge, and it was merged just once.
        let is_done = branch.is_null()
            || (merged.len() == 1 && same_commit(&text(&branch["target"]["oid"]), &head_sha));
        is_done.then(|| MergedBelow {
            number: number(last),
            head_sha,
            base_ref: text(&last["baseRefName"]),
        })
    }))
}

/// GitHub's own stack of the pull request. A repository without them answers
/// 404, and one that can't be read is merged one pull request at a time, which
/// is right for both: merging the bottom layer lands nothing else.
fn native_stack(gh: &impl Gh, link: &Link) -> Result<Option<NativeStack>, String> {
    let path = format!(
        "repos/{}/{}/stacks?pull_request={}",
        link.owner, link.name, link.number
    );
    let Ok(answer) = gh.run(&strings(&["api", &path])) else {
        return Ok(None);
    };
    Ok(parse_native(&answer))
}

pub(super) fn parse_native(answer: &str) -> Option<NativeStack> {
    let stacks: Value = serde_json::from_str(answer).ok()?;
    let stack = stacks.as_array()?.first()?;
    let base = match &stack["base"] {
        Value::String(base) => base.clone(),
        base => text(&base["ref"]),
    };
    let layers = stack["pull_requests"]
        .as_array()?
        .iter()
        .map(|pr| {
            Some(NativeLayer {
                number: u32::try_from(pr["number"].as_u64()?).ok()?,
                head_sha: crate::pull_request_view::optional(&pr["head"]["sha"]).filter(|sha| is_commit(sha)),
                state: if pr["merged_at"].is_string() {
                    "merged"
                } else if pr["state"] == "open" {
                    "open"
                } else {
                    "closed"
                }
                .into(),
                is_draft: pr["draft"] == true,
            })
        })
        .collect::<Option<Vec<_>>>()?;
    Some(NativeStack {
        number: stack["number"].as_u64()?,
        base,
        layers,
    })
}

/// Merges one pull request of a stack, the next one up from those merged.
/// `base` is where it goes: its base is changed to it first when it's another,
/// since the branch below may still be there after its merge.
pub(super) fn merge_one(
    gh: &impl Gh,
    link: &Link,
    method: Method,
    commit: &str,
    bypass: bool,
    base: Option<&str>,
) -> Result<(), String> {
    let name = format!("#{}", link.number);
    if !is_commit(commit) {
        return Err("That isn't a commit.".into());
    }
    if base.is_some_and(|base| !stack_rebase::is_branch(base)) {
        return Err("That isn't a branch.".into());
    }
    let mut state = merge_state(gh, link)?;
    let mut has_new_base = false;
    for tries in 0.. {
        match state.state.as_str() {
            "MERGED" => return Err(format!("{name} was merged already.")),
            "OPEN" => {}
            _ => return Err(format!("{name} was closed, so it wasn't merged.")),
        }
        if !same_commit(&state.head, commit) {
            return Err(format!(
                "Something was pushed to {name} since you looked, so it wasn't merged."
            ));
        }
        if let Some(base) = base
            && state.base != base
        {
            if has_new_base {
                return Err(format!("{name}'s base didn't change to {base}, so it wasn't merged."));
            }
            let path = format!("repos/{}/{}/pulls/{}", link.owner, link.name, link.number);
            gh.run(&strings(&["api", "-X", "PATCH", &path, "-f", &format!("base={base}")]))
                .map_err(|(timed_out, output)| write_failure(timed_out, &output))?;
            has_new_base = true;
        } else if state.status != "UNKNOWN" || tries >= CHECK_TRIES {
            break;
        }
        gh.wait(CHECK_EVERY);
        state = merge_state(gh, link)?;
    }
    super::check_mergeable(&state.status, bypass)?;
    let path = format!(
        "repos/{}/{}/pulls/{}/merge",
        link.owner, link.name, link.number
    );
    gh.run(&strings(&[
        "api",
        "-X",
        "PUT",
        &path,
        "-f",
        &format!("merge_method={}", method.name()),
        // GitHub refuses when something was pushed since.
        "-f",
        &format!("sha={commit}"),
    ]))
    .map(drop)
    .map_err(|(timed_out, output)| write_failure(timed_out, &output))
}

struct MergeState {
    state: String,
    head: String,
    base: String,
    status: String,
}

fn merge_state(gh: &impl Gh, link: &Link) -> Result<MergeState, String> {
    let answer = graphql(
        gh,
        "query($owner: String!, $name: String!, $number: Int!) { repository(owner: $owner, \
         name: $name) { pullRequest(number: $number) { state headRefOid baseRefName \
         mergeStateStatus } } }",
        &link.variables(),
    )?;
    let pr = &answer["data"]["repository"]["pullRequest"];
    Ok(MergeState {
        state: text(&pr["state"]),
        head: text(&pr["headRefOid"]),
        base: text(&pr["baseRefName"]),
        status: text(&pr["mergeStateStatus"]),
    })
}

/// Merges `link` and every open layer of GitHub's own stack below it in one
/// request, as T3 Code does. Every layer must still have the head the person
/// saw, and meet its rules unless they ticked `bypass`. Returns whether GitHub
/// put it in its merge queue instead.
pub(super) fn merge_native(
    gh: &impl Gh,
    link: &Link,
    method: Method,
    heads: &[SeenHead],
    bypass: bool,
) -> Result<bool, String> {
    const CHANGED: &str = "The stack changed on GitHub since you looked. Look at it again.";
    let stack = native_stack(gh, link)?.ok_or(CHANGED)?;
    let position = stack
        .layers
        .iter()
        .position(|layer| layer.number == link.number)
        .ok_or(CHANGED)?;
    let open: Vec<&NativeLayer> = stack.layers[..=position]
        .iter()
        .filter(|layer| layer.state != "merged")
        .collect();
    let target = stack.layers[position].clone();
    if target.state != "open" || open.iter().any(|layer| layer.state != "open") {
        return Err("A pull request of the stack was closed, so nothing was merged.".into());
    }
    if open.iter().any(|layer| layer.is_draft) {
        return Err("A pull request of the stack is still a draft, so nothing was merged.".into());
    }
    let matches = open.len() == heads.len()
        && open.iter().all(|layer| {
            heads.iter().any(|seen| {
                seen.number == layer.number
                    && layer
                        .head_sha
                        .as_deref()
                        .is_some_and(|sha| same_commit(sha, &seen.commit))
            })
        });
    if !matches {
        return Err(CHANGED.into());
    }
    for layer in &open {
        let layer_link = Link {
            number: layer.number,
            ..link.clone()
        };
        let state = merge_state(gh, &layer_link)?;
        super::check_mergeable(&state.status, bypass)
            .map_err(|reason| format!("#{}: {reason} Nothing was merged.", layer.number))?;
    }
    let path = format!(
        "repos/{}/{}/pulls/{}/merge-async",
        link.owner, link.name, link.number
    );
    let commit = target.head_sha.unwrap_or_default();
    let mut answer = gh
        .run(&strings(&[
            "api",
            "-X",
            "PUT",
            &path,
            "-f",
            &format!("merge_method={}", method.name()),
            "-f",
            "merge_action=default",
            "-f",
            &format!("sha={commit}"),
        ]))
        .map_err(|(timed_out, output)| write_failure(timed_out, &output))?;
    let mut waited = Duration::ZERO;
    let mut attempt = 0;
    loop {
        let result: Value = serde_json::from_str(&answer)
            .map_err(|_| "GitHub answered the stack merge in a way rcode can't read.")?;
        match result["status"].as_str() {
            Some("merged") => return Ok(false),
            Some("enqueued") => return Ok(true),
            Some("failed") => {
                let reason = text(&result["details"]["message"]);
                return Err(if reason.is_empty() {
                    "GitHub refused the stack merge. Check the stack's branch rules.".into()
                } else {
                    format!("GitHub refused the stack merge: {}.", reason.trim_end_matches('.'))
                });
            }
            Some("pending") if waited < NATIVE_WAIT => {}
            Some("pending") => {
                return Err(
                    "GitHub is still merging the stack. Check it there before trying again."
                        .into(),
                );
            }
            _ => return Err("GitHub answered the stack merge in a way rcode can't read.".into()),
        }
        let uuid = text(&result["details"]["uuid"]);
        if uuid.is_empty() || !uuid.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
        {
            return Err("GitHub answered the stack merge in a way rcode can't read.".into());
        }
        let pause = Duration::from_secs((1u64 << attempt.min(4)).min(10));
        gh.wait(pause);
        waited += pause;
        attempt += 1;
        answer = gh
            .run(&strings(&["api", &format!("{path}/{uuid}")]))
            .map_err(|(timed_out, output)| {
                format!(
                    "GitHub took the stack merge, but rcode couldn't read how it went. Check it there before trying again. {}",
                    super::failure(timed_out, &output)
                )
            })?;
    }
}

/// Rebases every pull request of the stack onto the one below it, the bottom
/// one onto where it goes. `heads` are every member's head as the person saw
/// them: a stack that changed since isn't touched.
pub(super) fn rebase(
    gh: &impl Gh,
    git: impl FnOnce() -> Result<(tempfile::TempDir, stack_rebase::Git), String>,
    remote: impl Fn(&str) -> String,
    link: &Link,
    heads: &[SeenHead],
    mut on_progress: impl FnMut(RebaseProgress),
) -> Result<RebaseReport, String> {
    let plan = plan(gh, link)?;
    let unchanged = plan.members.len() == heads.len()
        && plan.members.iter().all(|member| {
            heads
                .iter()
                .any(|seen| seen.number == member.number && same_commit(&member.head_sha, &seen.commit))
        });
    if !unchanged {
        return Err("The stack changed on GitHub since you looked. Look at it again.".into());
    }
    let refused: Vec<String> = plan
        .members
        .iter()
        .filter(|member| !member.can_push)
        .map(|member| format!("#{}", member.number))
        .collect();
    if !refused.is_empty() {
        return Err(format!(
            "You can't push to {}, so nothing was rebased.",
            join(&refused)
        ));
    }
    let repository_remote = remote(&plan.repository);
    let mut layers = Vec::new();
    let mut retarget: Option<(u32, String)> = None;
    for member in &plan.members {
        let below = match member.parent {
            Some(parent) => Below::Layer(
                plan.members
                    .iter()
                    .position(|other| other.number == parent)
                    .ok_or("The stack isn't one rcode can rebase.")?,
            ),
            None => {
                let trunk = member
                    .merged_below
                    .as_ref()
                    .map_or(member.base_ref.clone(), |merged| merged.base_ref.clone());
                if trunk != member.base_ref {
                    retarget = Some((member.number, trunk.clone()));
                }
                Below::Trunk {
                    branch: trunk,
                    remote: repository_remote.clone(),
                    merged_head: member.merged_below.as_ref().map(|merged| merged.head_sha.clone()),
                }
            }
        };
        let head_repository = if member.is_fork {
            fork_repository(gh, link, member.number)?
        } else {
            plan.repository.clone()
        };
        layers.push(Layer {
            number: member.number,
            branch: member.head_ref.clone(),
            remote: remote(&head_repository),
            seen: member.head_sha.clone(),
            below,
        });
    }

    let (_folder, git) = git()?;
    let result = stack_rebase::rebase_stack(&git, &layers, |step| {
        on_progress(match step {
            Step::Fetching => progress(None, "fetching"),
            Step::Rebasing(number) => progress(Some(number), "rebasing"),
            Step::Rebased(number, true) => progress(Some(number), "rebased"),
            Step::Rebased(number, false) => progress(Some(number), "unchanged"),
            Step::Pushing => progress(None, "pushing"),
            Step::Pushed(number) => progress(Some(number), "pushed"),
        })
    });
    let outcomes = match result {
        Ok(outcomes) => outcomes,
        Err(failure) => {
            // One repository can take its push while another refuses.
            let pushed = match &failure {
                Failure::Push { pushed, .. } => pushed.clone(),
                _ => Vec::new(),
            };
            return Ok(RebaseReport {
                layers: pushed
                    .into_iter()
                    .map(|number| RebasedLayer {
                        number,
                        pushed: true,
                        left_out: 0,
                        retargeted: None,
                    })
                    .collect(),
                failure: Some(describe(failure, &plan)),
            });
        }
    };
    let mut report = RebaseReport {
        layers: outcomes
            .iter()
            .map(|outcome| RebasedLayer {
                number: outcome.number,
                pushed: outcome.pushed,
                left_out: outcome.left_out,
                retargeted: None,
            })
            .collect(),
        failure: None,
    };
    // Its branches are pushed, so it no longer belongs on the merged one's.
    if let Some((number, base)) = retarget {
        on_progress(progress(Some(number), "retargeting"));
        let path = format!("repos/{}/{}/pulls/{number}", link.owner, link.name);
        match gh.run(&strings(&["api", "-X", "PATCH", &path, "-f", &format!("base={base}")])) {
            Ok(_) => {
                on_progress(progress(Some(number), "retargeted"));
                if let Some(layer) = report.layers.iter_mut().find(|layer| layer.number == number) {
                    layer.retargeted = Some(base);
                }
            }
            Err((timed_out, output)) => {
                report.failure = Some(StackFailure {
                    number: Some(number),
                    message: format!(
                        "The branches were pushed, but #{number}'s base couldn't be changed to {base}. {}",
                        write_failure(timed_out, &output)
                    ),
                });
            }
        }
    }
    Ok(report)
}

/// Where a fork's branch lives, read on its own since it's rare.
fn fork_repository(gh: &impl Gh, link: &Link, number: u32) -> Result<String, String> {
    let layer = Link {
        number,
        ..link.clone()
    };
    let answer = graphql(
        gh,
        "query($owner: String!, $name: String!, $number: Int!) { repository(owner: $owner, \
         name: $name) { pullRequest(number: $number) { headRepository { nameWithOwner } } } }",
        &layer.variables(),
    )?;
    let name = text(&answer["data"]["repository"]["pullRequest"]["headRepository"]["nameWithOwner"]);
    if is_repository(&name) {
        Ok(name)
    } else {
        Err(format!("#{number}'s fork couldn't be found, so nothing was rebased."))
    }
}

/// What a rebase that stopped says, with nothing left unsaid about what was
/// pushed.
fn describe(failure: Failure, plan: &StackPlan) -> StackFailure {
    let below = |number: u32| {
        let member = plan.members.iter().find(|member| member.number == number);
        match member.and_then(|member| member.parent) {
            Some(parent) => format!("#{parent}"),
            None => member.map_or("its base".into(), |member| {
                member
                    .merged_below
                    .as_ref()
                    .map_or(member.base_ref.clone(), |merged| merged.base_ref.clone())
            }),
        }
    };
    match failure {
        Failure::Changed { number } => StackFailure {
            number: Some(number),
            message: format!(
                "Something was pushed to #{number} since you looked, so nothing was rebased."
            ),
        },
        Failure::Conflict { number, files } => StackFailure {
            number: Some(number),
            message: format!(
                "#{number} conflicts with {} in {}, so nothing was pushed. Rebase it by hand, then try again.",
                below(number),
                join(&files)
            ),
        },
        Failure::Git {
            number,
            step,
            detail,
        } => StackFailure {
            number,
            message: format!(
                "Git stopped while {step}{}, so nothing was pushed. {detail}",
                number.map(|number| format!(" #{number}")).unwrap_or_default()
            ),
        },
        Failure::Push {
            pushed,
            refused,
            detail,
        } => {
            let names = |numbers: &[u32]| {
                join(&numbers.iter().map(|number| format!("#{number}")).collect::<Vec<_>>())
            };
            let message = if pushed.is_empty() {
                format!("GitHub refused the push, so nothing was pushed. {detail}")
            } else {
                format!(
                    "{} {} pushed, but {} {} refused, so {} still {} the old commits. {detail}",
                    names(&pushed),
                    if pushed.len() == 1 { "was" } else { "were" },
                    names(&refused),
                    if refused.len() == 1 { "was" } else { "were" },
                    if refused.len() == 1 { "it" } else { "they" },
                    if refused.len() == 1 { "has" } else { "have" },
                )
            };
            StackFailure {
                number: refused.first().copied(),
                message,
            }
        }
    }
}

fn progress(number: Option<u32>, status: &'static str) -> RebaseProgress {
    RebaseProgress { number, status }
}

/// `https://github.com/owner/name.git`, for a name GitHub gave.
pub(super) fn remote_url(repository: &str) -> String {
    format!("https://github.com/{repository}.git")
}

fn is_repository(name: &str) -> bool {
    let mut parts = name.split('/');
    let is_part = |part: Option<&str>| {
        part.is_some_and(|part| {
            !part.is_empty()
                && part.len() <= 100
                && !part.starts_with(['-', '.'])
                && part
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || b"-._".contains(&byte))
        })
    };
    is_part(parts.next()) && is_part(parts.next()) && parts.next().is_none()
}

fn is_writer(permission: &Value) -> bool {
    matches!(permission.as_str(), Some("ADMIN" | "MAINTAIN" | "WRITE"))
}

fn number(pr: &Value) -> u32 {
    pr["number"].as_u64().and_then(|n| u32::try_from(n).ok()).unwrap_or(0)
}

fn nodes(value: &Value) -> &[Value] {
    value["nodes"].as_array().map_or(&[], Vec::as_slice)
}

fn strings(args: &[&str]) -> Vec<String> {
    args.iter().map(|arg| (*arg).to_owned()).collect()
}

fn join(items: &[String]) -> String {
    match items {
        [] => String::new(),
        [one] => one.clone(),
        [rest @ .., last] => format!("{} and {last}", rest.join(", ")),
    }
}

/// Runs a query. `-f` takes a value as it is, so a branch name can't mean
/// anything else, and `-F` reads a number.
fn graphql(gh: &impl Gh, query: &str, variables: &[(&str, String)]) -> Result<Value, String> {
    let mut args = vec!["api".to_owned(), "graphql".into(), "-f".into(), format!("query={query}")];
    for (flag, value) in variables {
        args.push((*flag).to_owned());
        args.push(value.clone());
    }
    let answer = gh
        .run(&args)
        .map_err(|(timed_out, output)| super::failure(timed_out, &output))?;
    super::read_answer(&answer)
}

#[cfg(test)]
mod tests;
