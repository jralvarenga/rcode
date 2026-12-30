use super::{
    Check, Note, Snapshot,
    remote::{Host, Repository},
};
use crate::cli::self_hosted::{Kind, name_part};
use crate::pull_request_view::{
    Check as PullCheck,
    self_hosted::{self, Pull, Repo},
};
use std::collections::HashMap;

fn repo(repository: &Repository) -> Result<Repo, String> {
    let base = repository
        .hostname
        .clone()
        .ok_or("The chat has no repository.")?;
    let (owner, name) = repository
        .path
        .as_deref()
        .and_then(|path| path.split_once('/'))
        .filter(|(owner, name)| name_part(owner) && name_part(name))
        .ok_or("The chat has no repository.")?;
    let kind = if repository.host == Host::Forgejo {
        Kind::Forge
    } else {
        Kind::DataCenter
    };
    Ok(Repo {
        kind,
        base,
        owner: owner.into(),
        name: name.into(),
    })
}

fn check(check: &PullCheck) -> Check {
    Check::new(&check.name, check.status, check.url.as_deref())
}

pub(super) fn checks(reference: &str, repository: &Repository) -> Result<Snapshot, String> {
    let (sha, checks) = self_hosted::checks(&repo(repository)?, reference)?;
    Ok(Snapshot::Checks {
        host: repository.host,
        sha,
        checks: checks.iter().map(check).collect(),
    })
}

pub(super) fn pull_request(pr: &str, repository: &Repository) -> Result<Snapshot, String> {
    let pull = if pr.starts_with("https://") {
        self_hosted::read_link(pr)
            .filter(|pull| Host::from(pull.repo.host()) == repository.host)
            .ok_or("That isn't a pull request link for a connected server.")?
    } else {
        Pull {
            repo: repo(repository)?,
            number: pr
                .parse::<u32>()
                .ok()
                .filter(|number| *number > 0)
                .ok_or("That isn't a pull request number.")?,
        }
    };
    let (detail, edits) = self_hosted::detail_with_edits(&pull)?;
    Ok(snapshot_of(repository.host, detail, &edits))
}

/// What the watch compares, with each comment's last edit, so an edited
/// comment wakes the agent as a new one does.
fn snapshot_of(
    host: Host,
    detail: crate::pull_request_view::PullRequestDetail,
    edits: &HashMap<String, String>,
) -> Snapshot {
    let mut reviews = Vec::new();
    let mut comments = Vec::new();
    for event in &detail.timeline {
        let author = event
            .person
            .as_ref()
            .map(|person| person.login.as_str())
            .unwrap_or_default();
        let state = event.state.as_deref().unwrap_or("commented");
        let note = Note::new(
            event.id.clone(),
            author,
            state.into(),
            &event.at,
            edits.get(&event.id).map(String::as_str),
            &event.body,
        );
        if event.kind == "review" {
            reviews.push(note);
        } else {
            comments.push(note);
        }
    }
    for thread in &detail.threads {
        for comment in &thread.comments {
            let author = comment
                .person
                .as_ref()
                .map(|person| person.login.as_str())
                .unwrap_or_default();
            comments.push(
                Note::new(
                    comment.id.clone(),
                    author,
                    "commented".into(),
                    &comment.at,
                    edits.get(&comment.id).map(String::as_str),
                    &comment.body,
                )
                .on(Some(&thread.path), thread.line),
            );
        }
    }
    Snapshot::PullRequest {
        host,
        number: detail.number,
        title: detail.title,
        url: detail.url,
        state: detail.state,
        head: detail.head_sha,
        checks: detail.checks.iter().map(check).collect(),
        reviews,
        comments,
        review_decision: detail.review_decision,
        mergeable: detail.mergeable,
    }
}
