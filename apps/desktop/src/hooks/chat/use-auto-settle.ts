import { focusManager, type QueryCacheNotifyEvent } from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"
import { useEffect } from "react"

import { useGithubAccountKey } from "@/hooks/pull-requests/use-pull-request-inbox"
import { isWritten } from "@/lib/chat/drafts"
import { listOpenChat } from "@/lib/chat/list"
import { putAwayChats } from "@/lib/chat/organize"
import { usePreferences } from "@/lib/chat/preferences"
import { isSamePullRequest, shownLinks } from "@/lib/chat/pull-request-links"
import {
  isPullRequestKey,
  type PullRequest,
  pullRequestOptions,
} from "@/lib/chat/pull-requests"
import {
  canSettle,
  hasSamePullRequests,
  isMerged,
  isQuiet,
  readAgainAfter,
  type SettleSettings,
} from "@/lib/chat/settling"
import { useChatStore } from "@/lib/chat/store"
import { queryClient } from "@/lib/query-client"
import type { ListedChat } from "@/models/chat"

const EVERY_MS = 60_000
/** Long enough for everything GitHub answers at once to be in. */
const SOON_MS = 300
/** Someone coming back may have just merged one in the browser. */
const JUST_NOW_MS = 10_000

/**
 * Puts away the chats that are done: as soon as a pull request turns out to be
 * merged, when the person comes back to the window, and every minute. The rules
 * follow T3 Code's.
 */
export function useAutoSettle(): void {
  const account = useGithubAccountKey()
  const isListed = useChatStore((state) => state.isListed)
  const afterDays = usePreferences((state) => state.settleAfterDays)
  const onMerge = usePreferences((state) => state.settleOnMerge)

  useEffect(() => {
    if (!isListed || !isTauri()) return
    const settings = { afterDays, onMerge }
    const run = (freshFor?: number) =>
      void settleDone(settings, account, freshFor)
    run()
    const timer = window.setInterval(run, EVERY_MS)
    let soon: number | undefined
    const stopWatching = queryClient.getQueryCache().subscribe((event) => {
      if (!canEndChat(event)) return
      window.clearTimeout(soon)
      soon = window.setTimeout(run, SOON_MS)
    })
    const stopFocus = focusManager.subscribe((isFocused) => {
      if (isFocused) run(JUST_NOW_MS)
    })
    return () => {
      window.clearInterval(timer)
      window.clearTimeout(soon)
      stopWatching()
      stopFocus()
    }
  }, [isListed, account, afterDays, onMerge])
}

/** Whether a pull request was merged, or something was done that could have. */
function canEndChat(event: QueryCacheNotifyEvent): boolean {
  if (event.type !== "updated" || !isPullRequestKey(event.query.queryKey)) {
    return false
  }
  if (event.action.type === "invalidate") return true
  return (
    event.action.type === "success" && event.action.data?.state === "merged"
  )
}

async function settleDone(
  settings: SettleSettings,
  account: string | undefined,
  freshFor?: number
): Promise<void> {
  const now = Date.now()
  const chats = findSettleable()
  const quiet = chats.filter((chat) => isQuiet(chat, settings, now))
  if (quiet.length) putAwayChats(quiet.map(({ id }) => id))
  if (!settings.onMerge || !account) return

  await Promise.all(
    chats.map(async (chat) => {
      if (quiet.includes(chat)) return
      // Without an answer for all of them, one could still be open.
      const found = await findPullRequests(chat, account, freshFor).catch(
        () => []
      )
      if (!isMerged(chat, found, settings)) return
      // It can be written in or pinned while GitHub answers, and its branch can
      // have a new pull request since it was last read.
      const asked = findSettleable().find(({ id }) => id === chat.id)
      if (!asked) return
      const latest = await findPullRequests(asked, account, JUST_NOW_MS).catch(
        () => []
      )
      const current = findSettleable().find(({ id }) => id === chat.id)
      // One linked meanwhile wasn't asked about: the next look does.
      if (!current || !hasSamePullRequests(current, asked)) return
      if (isMerged(current, latest, settings)) putAwayChats([chat.id])
    })
  )
}

function findSettleable(): ListedChat[] {
  const { chats, saved, drafts } = useChatStore.getState()
  const opened = Object.values(chats).map(listOpenChat)
  const others = Object.values(saved).filter(({ id }) => !chats[id])
  return [...opened, ...others].filter((chat) =>
    canSettle(chat, isWritten(drafts[chat.id]))
  )
}

/** The pull requests linked to a chat and its branch's, all of them or none. */
async function findPullRequests(
  chat: ListedChat,
  account: string,
  freshFor?: number
): Promise<PullRequest[]> {
  const { folder, branch, pullRequests = [] } = chat
  const read = (from: string | undefined, wanted: string) => {
    const options = pullRequestOptions(from, wanted, account)
    return queryClient.fetchQuery({
      ...options,
      staleTime: ({ state }) => readAgainAfter(state.data, !from, freshFor),
    })
  }
  const [ofBranch, ...linked] = await Promise.all([
    folder && branch ? read(folder, branch) : null,
    ...shownLinks(chat).map((url) => read(undefined, url)),
  ])
  if (linked.includes(null)) return []
  const isKnown =
    ofBranch &&
    pullRequests.some(({ url }) => isSamePullRequest(url, ofBranch.url))
  return [...linked, isKnown ? null : ofBranch].flatMap((found) => found ?? [])
}
