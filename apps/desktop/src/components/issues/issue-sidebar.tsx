import { Button } from "@repo/ui/components/button"
import { Link } from "@tanstack/react-router"
import { ArrowUpRight, GitPullRequest } from "lucide-react"

import { IssueChoicePicker } from "@/components/issues/issue-choice-picker"
import { IssuePriority } from "@/components/issues/issue-priority"
import { IssueSchedule } from "@/components/issues/issue-schedule"
import { LabelDot } from "@/components/issues/label-dot"
import { PersonAvatar } from "@/components/pull-requests/person-avatar"
import { StatusGroup } from "@/components/pull-requests/status-group"
import { PullRequestIcon } from "@/components/sidebar/pull-request-icon"
import { useTabActions } from "@/hooks/chat/use-chat-tabs"
import { readPullRequestUrl } from "@/lib/chat/pull-request-links"
import { openLink } from "@/lib/external"
import { formatDay, isPast, readDate } from "@/lib/issues/dates"
import { formatNumber } from "@/lib/pull-requests/hosts"
import { pullRequestLink } from "@/lib/pull-requests/links"
import type { IssueDetail, IssueLabel, IssuePerson } from "@/models/issue"

/** What a change names a person or a label by. */
const personKey = (person: IssuePerson) => person.id ?? person.login
const labelKey = (label: IssueLabel) => label.id ?? label.name

interface Props {
  issue: IssueDetail
}

/**
 * How it stands, as plain titled rows. A plus changes them on the tracker, for
 * accounts that may. What the tracker doesn't have isn't shown.
 */
export function IssueSidebar({ issue }: Props) {
  const { permissions, assignees, labels, linkedPullRequests } = issue
  const due = readDate(issue.dueAt)
  return (
    <aside aria-label="Status" className="flex flex-col gap-5 text-sm">
      {issue.hasPriority ? <IssuePriority issue={issue} /> : null}

      <StatusGroup
        action={
          permissions.assignees ? (
            <IssueChoicePicker
              choices={({ people }) =>
                people.map((person) => ({
                  id: personKey(person),
                  label: person.login,
                  icon: <PersonAvatar person={person} />,
                  isOn: assignees.some(
                    (one) => personKey(one) === personKey(person)
                  ),
                }))
              }
              issue={issue}
              label={issue.hasOneAssignee ? "Assign it to" : "Assign someone"}
              toChange={(id, add) => ({ kind: "assignee", id, add })}
            />
          ) : null
        }
        index={1}
        title={issue.hasOneAssignee ? "Assignee" : "Assignees"}
      >
        {assignees.length ? (
          <ul className="flex flex-col">
            {assignees.map((person) => (
              <li
                className="flex h-8 items-center gap-2.5"
                key={personKey(person)}
              >
                <PersonAvatar person={person} />
                <span className="min-w-0 truncate">{person.login}</span>
              </li>
            ))}
          </ul>
        ) : (
          <None>Nobody</None>
        )}
      </StatusGroup>

      <StatusGroup
        action={
          permissions.labels ? (
            <IssueChoicePicker
              choices={(from) =>
                from.labels.map((label) => ({
                  id: labelKey(label),
                  label: label.name,
                  icon: <LabelDot color={label.color} />,
                  isOn: labels.some((one) => labelKey(one) === labelKey(label)),
                }))
              }
              issue={issue}
              label="Add a label"
              toChange={(id, add) => ({ kind: "label", id, add })}
            />
          ) : null
        }
        index={2}
        title={issue.tracker === "clickup" ? "Tags" : "Labels"}
      >
        {labels.length ? (
          <ul className="flex flex-wrap gap-1.5 pt-1.5">
            {labels.map((label) => (
              <li
                className="flex max-w-full items-center gap-1.5 rounded-full border border-border px-2 py-0.5 text-xs"
                key={labelKey(label)}
              >
                <LabelDot color={label.color} />
                <span className="truncate">{label.name}</span>
              </li>
            ))}
          </ul>
        ) : (
          <None>None</None>
        )}
      </StatusGroup>

      {issue.hasSchedule ? (
        <IssueSchedule issue={issue} />
      ) : due ? (
        <StatusGroup index={3} title="Due">
          <p
            className={
              issue.state.category === "open" && isPast(due)
                ? "flex h-8 items-center text-destructive"
                : "flex h-8 items-center"
            }
          >
            {formatDay(due)}
            {issue.state.category === "open" && isPast(due) ? ", late" : null}
          </p>
        </StatusGroup>
      ) : null}

      {linkedPullRequests.length ? (
        <StatusGroup index={4} title="Pull requests">
          <ul className="flex flex-col">
            {linkedPullRequests.map((pr) => (
              <li key={pr.url}>
                <LinkedPullRequest pr={pr} />
              </li>
            ))}
          </ul>
        </StatusGroup>
      ) : null}
    </aside>
  )
}

function None({ children }: { children: string }) {
  return (
    <p className="flex h-8 items-center text-muted-foreground">{children}</p>
  )
}

const rowClassName =
  "flex h-8 min-w-0 items-center gap-2 rounded-md outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"

/** Opens in rcode when it can read that host, else in the browser. */
function LinkedPullRequest({
  pr,
}: {
  pr: IssueDetail["linkedPullRequests"][number]
}) {
  const { linkClick } = useTabActions()
  const address = readPullRequestUrl(pr.url)
  const icon = pr.state ? (
    <PullRequestIcon state={pr.state} />
  ) : (
    <GitPullRequest
      aria-hidden="true"
      className="size-4 shrink-0 text-muted-foreground"
    />
  )
  if (!address) {
    return (
      <Button
        className="h-8 max-w-full justify-start gap-2 p-0 font-normal text-foreground"
        onClick={() => openLink(pr.url)}
        title={pr.title}
        variant="link"
      >
        {icon}
        <span className="truncate">{pr.title}</span>
        <ArrowUpRight
          aria-hidden="true"
          className="size-3.5 text-muted-foreground"
        />
      </Button>
    )
  }
  return (
    <Link
      className={rowClassName}
      {...pullRequestLink(address.url)}
      onClick={linkClick(address.url)}
      title={pr.title}
    >
      {icon}
      <span className="font-mono text-xs text-muted-foreground">
        {formatNumber(address.host, address.number)}
      </span>
      <span className="truncate">{pr.title}</span>
    </Link>
  )
}
