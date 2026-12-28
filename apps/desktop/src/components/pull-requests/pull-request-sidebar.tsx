import { Button } from "@repo/ui/components/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@repo/ui/components/collapsible"
import { cn } from "@repo/ui/lib/utils"
import { useMutation } from "@tanstack/react-query"
import { ArrowUpRight, RotateCw } from "lucide-react"
import { ChoicePicker } from "@/components/pull-requests/choice-picker"
import { PersonAvatar } from "@/components/pull-requests/person-avatar"
import {
  CheckIcon,
  ReviewerIcon,
} from "@/components/pull-requests/status-icons"
import { ConflictsBadge } from "@/components/sidebar/pull-request-icon"
import type { AgentAsk } from "@/hooks/pull-requests/use-ask-agent"
import { openLink } from "@/lib/external"
import { hasConflicts } from "@/lib/pull-requests/conflicts"
import { changePullRequest } from "@/lib/pull-requests/queries"
import {
  findLinearIssues,
  formatDuration,
  listReviewers,
  type Reviewer,
  sortChecks,
  summarizeChecks,
} from "@/lib/pull-requests/readiness"
import type { Person, PullRequestDetail } from "@/models/pull-request"

const CUBIC = "cubic-dev-ai"

/** Other bots have no common way to be asked, and cubic only on GitHub. */
function canAskAgain(
  { person, state }: Reviewer,
  { supports }: PullRequestDetail
): boolean {
  if (["requested", "queued", "running"].includes(state)) return false
  if (person.login === CUBIC) return supports.cubic
  return !person.isBot && supports.reviewers
}

/** What a change names a person by. */
function personKey(person: Person): string {
  return person.id ?? person.login
}

interface Props {
  pr: PullRequestDetail
  onAsk: (ask: AgentAsk) => void
}

/**
 * Where it stands, as plain titled rows: who reviews it, its checks, labels,
 * assignees and Linear issues. A plus changes them on the host, for accounts
 * that may. What the host doesn't have isn't shown.
 */
export function PullRequestSidebar({ pr, onAsk }: Props) {
  const reviewers = listReviewers(pr)
  const issues = findLinearIssues(pr)
  const isFinished = pr.state === "merged" || pr.state === "closed"

  return (
    <aside aria-label="Status" className="flex flex-col gap-5 text-sm">
      <Group
        action={
          // Origin can't list who can review, only be asked again.
          pr.canManage &&
          pr.supports.reviewers &&
          pr.host !== "origin" &&
          !isFinished ? (
            <ChoicePicker
              choices={({ people }) =>
                people
                  .filter(({ login }) => login !== pr.author?.login)
                  .map((person) => ({
                    id: personKey(person),
                    label: person.login,
                    icon: <PersonAvatar person={person} />,
                    isOn: reviewers.some(
                      (reviewer) =>
                        personKey(reviewer.person) === personKey(person) &&
                        reviewer.state === "requested"
                    ),
                  }))
              }
              label="Ask for a review"
              toChange={(login, add) => ({ kind: "reviewer", login, add })}
              url={pr.url}
            />
          ) : null
        }
        index={0}
        title="Reviewers"
      >
        {reviewers.length ? (
          <ul className="flex flex-col">
            {reviewers.map((reviewer) => (
              <li key={reviewer.person.login}>
                <div className="flex h-8 items-center gap-2.5">
                  <PersonAvatar person={reviewer.person} />
                  <span className="min-w-0 flex-1 truncate">
                    {reviewer.person.login}
                  </span>
                  {pr.canManage && !isFinished && canAskAgain(reviewer, pr) ? (
                    <ReviewAgain person={reviewer.person} url={pr.url} />
                  ) : null}
                  <Trailing>
                    <ReviewerIcon state={reviewer.state} />
                  </Trailing>
                </div>
                <TeamMembers reviewer={reviewer} />
                {reviewer.unresolved && !isFinished ? (
                  <div className="relative flex h-8 items-center gap-2 pl-7.5 text-muted-foreground">
                    <Connector />
                    <span className="min-w-0 flex-1 truncate">
                      {reviewer.unresolved}{" "}
                      {reviewer.unresolved === 1 ? "comment" : "comments"} open
                    </span>
                    <Button
                      className="-mr-1"
                      onClick={() => onAsk("fixComments")}
                      size="xs"
                      title="Ask an agent to fix the open comments"
                      variant="ghost"
                    >
                      Fix
                    </Button>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
      </Group>

      <Checks pr={pr} />

      {hasConflicts(pr) ? (
        <Group
          action={<ConflictsBadge mergeable={pr.mergeable} state={pr.state} />}
          index={2}
          title="Merge"
        />
      ) : null}

      {pr.supports.labels || pr.labels.length ? (
        <Group
          action={
            pr.canManage && pr.supports.labels ? (
              <ChoicePicker
                choices={({ labels }) =>
                  labels.map((label) => ({
                    id: label.name,
                    icon: <LabelDot color={label.color} />,
                    isOn: pr.labels.some(({ name }) => name === label.name),
                  }))
                }
                label="Add a label"
                toChange={(name, add) => ({ kind: "label", name, add })}
                url={pr.url}
              />
            ) : null
          }
          index={2}
          title="Labels"
        >
          {pr.labels.length ? (
            <ul className="flex flex-wrap gap-1.5 pt-1.5">
              {pr.labels.map((label) => (
                <li
                  className="flex items-center gap-1.5 rounded-full border border-border px-2 py-0.5 text-xs"
                  key={label.name}
                >
                  <LabelDot color={label.color} />
                  {label.name}
                </li>
              ))}
            </ul>
          ) : null}
        </Group>
      ) : null}

      {pr.supports.assignees || pr.assignees.length ? (
        <Group
          action={
            pr.canManage && pr.supports.assignees ? (
              <ChoicePicker
                choices={({ people }) =>
                  people.map((person) => ({
                    id: personKey(person),
                    label: person.login,
                    icon: <PersonAvatar person={person} />,
                    isOn: pr.assignees.some(
                      (assignee) => personKey(assignee) === personKey(person)
                    ),
                  }))
                }
                label="Assign someone"
                toChange={(login, add) => ({ kind: "assignee", login, add })}
                url={pr.url}
              />
            ) : null
          }
          index={3}
          title="Assignees"
        >
          {pr.assignees.length ? (
            <ul className="flex flex-col">
              {pr.assignees.map((person) => (
                <li
                  className="flex h-8 items-center gap-2.5"
                  key={person.login}
                >
                  <PersonAvatar person={person} />
                  <span className="min-w-0 truncate">{person.login}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </Group>
      ) : null}

      {issues.length ? (
        <Group index={4} title="Linear">
          <ul className="flex flex-col">
            {issues.map(({ key, url }) => (
              <li key={key}>
                <Button
                  className="h-8 gap-1.5 p-0 font-normal"
                  onClick={() => openLink(url)}
                  variant="link"
                >
                  {key}
                  <ArrowUpRight
                    aria-hidden="true"
                    className="size-3.5 text-muted-foreground"
                  />
                </Button>
              </li>
            ))}
          </ul>
        </Group>
      ) : null}
    </aside>
  )
}

/** The people in a team that was asked, under it. */
function TeamMembers({ reviewer }: { reviewer: Reviewer }) {
  const { person: team, members, moreMembers } = reviewer
  if (!members.length) return null
  return (
    <ul aria-label={`People in ${team.login}`} className="flex flex-col">
      {members.map(({ person, state }, index) => (
        <li
          className="relative flex h-8 items-center gap-2.5 pl-7.5"
          key={person.login}
        >
          <Connector isFirst={index === 0} />
          <PersonAvatar person={person} />
          <span className="min-w-0 flex-1 truncate text-muted-foreground">
            {person.login}
          </span>
          {state ? (
            <Trailing>
              <ReviewerIcon state={state} />
            </Trailing>
          ) : null}
        </li>
      ))}
      {moreMembers ? (
        <li className="relative flex h-8 items-center pl-7.5 text-muted-foreground">
          <Connector isFirst={false} />
          {moreMembers} more
        </li>
      ) : null}
    </ul>
  )
}

/** The bent line from a reviewer to a row under it, or from the row before. */
function Connector({ isFirst = true }: { isFirst?: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "absolute left-2.5 w-3 rounded-bl-md border-b border-l border-border",
        isFirst ? "top-0 h-4" : "-top-6 h-10"
      )}
    />
  )
}

/** The count of checks that ended well. It opens to each check. */
function Checks({ pr }: { pr: PullRequestDetail }) {
  if (!pr.checks.length) {
    return (
      <Group
        action={<span className="text-muted-foreground">None</span>}
        index={1}
        title="Checks"
      />
    )
  }
  const { status, done, label } = summarizeChecks(pr.checks)
  return (
    <Collapsible className="animate-appear motion-reduce:animate-none">
      <h3>
        <CollapsibleTrigger
          className="group/checks flex h-7 w-full items-center gap-2 rounded-md text-left text-muted-foreground transition-colors duration-100 outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 motion-reduce:transition-none"
          title={label}
        >
          <span className="flex-1">Checks</span>
          <span
            className={cn(
              "flex items-center gap-1.5 pr-0.5 tabular-nums",
              status === "failed" && "text-destructive"
            )}
          >
            <CheckIcon status={status} />
            {done}/{pr.checks.length}
          </span>
        </CollapsibleTrigger>
      </h3>
      <CollapsibleContent className="h-(--collapsible-panel-height) overflow-hidden transition-[height,opacity] duration-250 ease-panel data-ending-style:h-0 data-ending-style:opacity-0 data-starting-style:h-0 data-starting-style:opacity-0 motion-reduce:transition-none">
        <ul className="flex flex-col">
          {sortChecks(pr.checks).map((check) => (
            <li key={`${check.workflow}/${check.name}`}>
              <button
                className="group/check flex h-8 w-full items-center gap-2.5 text-left outline-none focus-visible:underline disabled:pointer-events-none"
                disabled={!check.url}
                onClick={() => check.url && openLink(check.url)}
                type="button"
              >
                <span className="flex size-5 shrink-0 items-center justify-center">
                  <CheckIcon status={check.status} />
                </span>
                <span
                  className="min-w-0 flex-1 truncate group-hover/check:underline"
                  title={check.name}
                >
                  {check.name}
                </span>
                <span className="shrink-0 pr-1 text-xs text-muted-foreground tabular-nums">
                  {formatDuration(check.startedAt, check.completedAt)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </CollapsibleContent>
    </Collapsible>
  )
}

function Group({
  title,
  action,
  index,
  children,
}: {
  title: string
  action?: React.ReactNode
  index: number
  children?: React.ReactNode
}) {
  return (
    <section
      className="animate-appear motion-reduce:animate-none"
      style={{ ["--appear-delay" as string]: `${index * 40}ms` }}
    >
      <div className="flex h-7 items-center justify-between gap-2">
        <h3 className="text-muted-foreground">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  )
}

/** The label's own color, as its host keeps it, with or without `#`. */
function LabelDot({ color }: { color: string }) {
  return (
    <span
      aria-hidden="true"
      className="size-2 shrink-0 rounded-full"
      style={{ backgroundColor: `#${color.replace(/^#/, "")}` }}
    />
  )
}

/** Asks for another review: a person, and cubic with a mention on GitHub. */
function ReviewAgain({ url, person }: { url: string; person: Person }) {
  const ask = useMutation({
    mutationFn: () =>
      changePullRequest(
        url,
        person.login === CUBIC
          ? { kind: "askCubic" }
          : { kind: "reviewer", login: personKey(person), add: true }
      ),
    meta: { errorTitle: "Couldn’t ask for another review" },
  })
  const label = ask.isSuccess
    ? "Asked for another review"
    : person.login === CUBIC
      ? "Review again (comments @cubic-dev-ai on GitHub)"
      : `Ask ${person.login} to review again`
  return (
    <Button
      aria-label={label}
      className="text-muted-foreground"
      disabled={ask.isPending || ask.isSuccess}
      onClick={() => ask.mutate()}
      size="icon-xs"
      title={label}
      variant="ghost"
    >
      <RotateCw
        aria-hidden="true"
        className={cn(
          "size-3.5",
          ask.isPending && "animate-spin motion-reduce:animate-none"
        )}
      />
    </Button>
  )
}

/** As wide as the plus above it, so the icons share one line. */
function Trailing({ children }: { children: React.ReactNode }) {
  return (
    <span className="flex size-6 shrink-0 items-center justify-center">
      {children}
    </span>
  )
}
