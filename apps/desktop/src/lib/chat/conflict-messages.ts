import { focusManager } from "@tanstack/react-query"

import { findPullRequests } from "@/lib/chat/find-pull-requests"
import { openChat } from "@/lib/chat/history"
import { listChats } from "@/lib/chat/list"
import { usePreferences } from "@/lib/chat/preferences"
import {
  isSamePullRequest,
  readPullRequestUrl,
} from "@/lib/chat/pull-request-links"
import { isPullRequestKey, type PullRequest } from "@/lib/chat/pull-requests"
import { hasSamePullRequests } from "@/lib/chat/settling"
import { useChatStore } from "@/lib/chat/store"
import { wakeAgent } from "@/lib/chat/watches/runner"
import type { PullRequestAccount } from "@/lib/pull-requests/accounts"
import { isReviewChat } from "@/lib/pull-requests/agent-reviews"
import { pickChat } from "@/lib/pull-requests/chats"
import {
  canBeTold,
  conflictsPrompt,
  hasConflicts,
  isNews,
} from "@/lib/pull-requests/conflicts"
import { pullRequestTitle } from "@/lib/pull-requests/hosts"
import { markTold, useToldConflicts } from "@/lib/pull-requests/told-conflicts"
import { queryClient } from "@/lib/query-client"
import { isUntouchedImport } from "@/lib/session-import/conversation"
import type { ListedChat } from "@/models/chat"

/** Someone may have just resolved them. */
const JUST_NOW_MS = 10_000

const EVERY_MS = 60_000
/** Long enough for everything the hosts answer at once to be in. */
const SOON_MS = 300

/**
 * Asks a chat's agent to resolve the conflicts of its pull request, in that
 * chat: as soon as its host says it has them, when the person comes back to
 * the window, and every minute. T3 Code wakes its agents the same way. Returns
 * how to stop.
 */
export function startConflictMessages(
  accounts: readonly PullRequestAccount[]
): () => void {
  const run = () => void tellConflicts(accounts)
  run()
  const timer = setInterval(run, EVERY_MS)
  let soon: ReturnType<typeof setTimeout> | undefined
  const stopWatching = queryClient.getQueryCache().subscribe((event) => {
    if (
      event.type !== "updated" ||
      event.action.type !== "success" ||
      !isPullRequestKey(event.query.queryKey) ||
      !event.action.data ||
      !hasConflicts(event.action.data)
    ) {
      return
    }
    clearTimeout(soon)
    soon = setTimeout(run, SOON_MS)
  })
  const stopFocus = focusManager.subscribe((isFocused) => {
    if (isFocused) run()
  })
  return () => {
    clearInterval(timer)
    clearTimeout(soon)
    stopWatching()
    stopFocus()
  }
}

let isLooking = false

/**
 * Looks for conflicts in the pull requests of every chat, and asks the agent
 * of one chat of each to resolve them, there.
 */
export async function tellConflicts(
  accounts: readonly PullRequestAccount[]
): Promise<void> {
  // Two at once could both tell the same chat.
  if (isLooking) return
  isLooking = true
  try {
    for (const { pr, chats } of await findNews(accounts)) {
      await tell(pr, chats, accounts)
    }
  } finally {
    isLooking = false
  }
}

const isStillNews = (pr: PullRequest) =>
  isNews(pr, useToldConflicts.getState().told)

/** The pull requests with conflicts nobody was told about, and their chats. */
async function findNews(
  accounts: readonly PullRequestAccount[]
): Promise<{ pr: PullRequest; chats: ListedChat[] }[]> {
  const found = new Map<string, { pr: PullRequest; chats: ListedChat[] }>()
  await Promise.all(
    listChats()
      .filter(({ archivedAt }) => !archivedAt)
      .map(async (chat) => {
        const all = await findPullRequests(asSource(chat), accounts).catch(
          () => []
        )
        for (const pr of all.filter(isStillNews)) {
          const key = pr.url.toLowerCase()
          const known = found.get(key)
          if (known) known.chats.push(chat)
          else found.set(key, { pr, chats: [chat] })
        }
      })
  )
  return [...found.values()]
}

/** There can be many settled chats, so only their links are read. */
function asSource(chat: ListedChat): ListedChat {
  return chat.settledAt ? { ...chat, branch: undefined } : chat
}

/** The chat that works on it, with its messages read. */
async function findChat(
  chats: ListedChat[],
  pr: Parameters<typeof pickChat>[1]
): Promise<ListedChat | undefined> {
  // A task shares its branch with the chat that handed it out, which is the
  // one the person sees. A side chat only asks about its own.
  const others = chats.filter(({ sideOf }) => !sideOf)
  const own = others.filter(({ delegation }) => !delegation)
  const chat = pickChat(own.length ? own : others, pr, [])
  if (!chat) return undefined
  // Its messages are read first, or a new one would replace them.
  await openChat(chat.id)?.catch(() => undefined)
  const opened = useChatStore.getState().chats[chat.id]
  if (!opened) return undefined
  // One that only reviews it was asked not to change anything, one that moved
  // is asked by the computer it went on on, and one that was imported waits for
  // the person to go on with it.
  if (
    !isReviewChat(opened, pr.url) &&
    !opened.movedTo &&
    !isUntouchedImport(opened)
  ) {
    return chat
  }
  return findChat(
    chats.filter(({ id }) => id !== chat.id),
    pr
  )
}

/** Sends the message to one of the chats, unless it has to wait. */
async function tell(
  pr: PullRequest,
  chats: ListedChat[],
  accounts: readonly PullRequestAccount[]
): Promise<void> {
  const address = readPullRequestUrl(pr.url)
  if (!address) return
  const chat = await findChat(chats, {
    url: pr.url,
    headRef: pr.headRef,
    repository: address.repository,
  })
  if (!chat || !canBeTold(chat)) return
  const latest = await findPullRequests(
    asSource(chat),
    accounts,
    JUST_NOW_MS
  ).catch(() => [])
  const current = latest.find(({ url }) => isSamePullRequest(url, pr.url))
  if (!current || !isStillNews(current)) return
  // It can be written in, unlinked or archived while its host answers.
  const now = listChats().find(({ id }) => id === chat.id)
  if (!now || !canBeTold(now) || !hasSamePullRequests(now, chat)) return
  if (!usePreferences.getState().resolveConflicts) return
  const wasSent = wakeAgent(
    chat.id,
    {
      id: crypto.randomUUID(),
      kind: "pullRequest",
      subject: pullRequestTitle(current.url, current.number),
      title: `Merge conflicts with ${current.baseRef ?? "its base branch"}`,
      at: Date.now(),
    },
    conflictsPrompt(current)
  )
  if (wasSent) markTold(current.url, current.headSha)
}
