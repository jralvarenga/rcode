import { hostOf, pullRequestTerm } from "@/lib/pull-requests/hosts"
import type { ListedChat } from "@/models/chat"
import type { PullRequestSummary } from "@/models/pull-request"

/** Whether an open pull request can't merge until its conflicts are resolved. */
export function hasConflicts({
  state,
  mergeable,
}: {
  state: PullRequestSummary["state"]
  mergeable?: string | null
}): boolean {
  return (state === "open" || state === "draft") && mergeable === "conflicting"
}

/** Asks for the conflicts to be resolved. The rules follow T3 Code's. */
export function conflictsPrompt({
  url,
  headRef,
  baseRef,
}: {
  url: string
  headRef: string
  baseRef?: string | null
}): string {
  const base = baseRef ? `\`${baseRef}\`` : "its base branch"
  return `This ${pullRequestTerm(hostOf(url))} has merge conflicts with ${base}: ${url}

Its branch is \`${headRef}\`: switch to it first if this folder isn't on it, without losing uncommitted work. Bring it up to date with the latest ${base} from the remote the way this repository does it, resolve every conflict keeping what both sides meant to do, and check that the project still builds and its tests pass before you push. If a conflict needs a decision from me, ask instead of guessing.`
}

/** The commit each pull request had when its chat was told, by its link. */
export type ToldConflicts = Record<string, string>

/**
 * Whether a chat should hear about a pull request's conflicts: only one this
 * account opened, and once per commit, so one that a push didn't resolve is
 * said again and one that nobody touched isn't.
 */
export function isNews(
  pr: Parameters<typeof hasConflicts>[0] & {
    url: string
    headSha: string
    isMine: boolean
  },
  told: ToldConflicts
): boolean {
  return (
    hasConflicts(pr) && pr.isMine && told[pr.url.toLowerCase()] !== pr.headSha
  )
}

/**
 * Whether a chat can be woken now. One at work is told once it's done, and one
 * that the person stopped, or that failed, waits for them.
 */
export function canBeTold(
  chat: Pick<ListedChat, "activity" | "archivedAt" | "status">
): boolean {
  return (
    !chat.archivedAt &&
    chat.status === "completed" &&
    chat.activity !== "running" &&
    chat.activity !== "waiting"
  )
}
