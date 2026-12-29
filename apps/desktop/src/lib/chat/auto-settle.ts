import { focusManager, type QueryCacheNotifyEvent } from "@tanstack/react-query"

import { isWritten } from "@/lib/chat/drafts"
import { findPullRequests } from "@/lib/chat/find-pull-requests"
import { listChats } from "@/lib/chat/list"
import { putAwayChats } from "@/lib/chat/organize"
import { isPullRequestKey } from "@/lib/chat/pull-requests"
import {
  canSettle,
  hasSamePullRequests,
  isMerged,
  isQuiet,
  type SettleSettings,
} from "@/lib/chat/settling"
import { useChatStore } from "@/lib/chat/store"
import { settingsFor } from "@/lib/projects/settings"
import type { PullRequestAccount } from "@/lib/pull-requests/accounts"
import { queryClient } from "@/lib/query-client"
import type { ListedChat } from "@/models/chat"

const EVERY_MS = 60_000
/** Long enough for everything the hosts answer at once to be in. */
const SOON_MS = 300
/** Someone coming back may have just merged one in the browser. */
const JUST_NOW_MS = 10_000

/**
 * Puts away the chats that are done: as soon as a pull request turns out to be
 * merged, when the person comes back to the window, and every minute. The rules
 * follow T3 Code's. Returns how to stop.
 */
export function startAutoSettle(
  accounts: readonly PullRequestAccount[]
): () => void {
  const run = (freshFor?: number) => void settleDone(accounts, freshFor)
  run()
  const timer = setInterval(run, EVERY_MS)
  let soon: ReturnType<typeof setTimeout> | undefined
  const stopWatching = queryClient.getQueryCache().subscribe((event) => {
    if (!canEndChat(event)) return
    clearTimeout(soon)
    soon = setTimeout(run, SOON_MS)
  })
  const stopFocus = focusManager.subscribe((isFocused) => {
    if (isFocused) run(JUST_NOW_MS)
  })
  return () => {
    clearInterval(timer)
    clearTimeout(soon)
    stopWatching()
    stopFocus()
  }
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

/** How a chat settles, by its project's settings (FR-PR-6). */
export function settleSettingsOf(
  chat: Pick<ListedChat, "folder">
): SettleSettings {
  const { settleAfterDays, settleOnMerge } = settingsFor(chat.folder)
  return { afterDays: settleAfterDays, onMerge: settleOnMerge }
}

async function settleDone(
  accounts: readonly PullRequestAccount[],
  freshFor?: number
): Promise<void> {
  const now = Date.now()
  const chats = findSettleable()
  const quiet = chats.filter((chat) =>
    isQuiet(chat, settleSettingsOf(chat), now)
  )
  if (quiet.length) putAwayChats(quiet.map(({ id }) => id))
  if (!accounts.length) return

  await Promise.all(
    chats.map(async (chat) => {
      const settings = settleSettingsOf(chat)
      if (quiet.includes(chat) || !settings.onMerge) return
      // Without an answer for all of them, one could still be open.
      const found = await findPullRequests(chat, accounts, freshFor).catch(
        () => []
      )
      if (!isMerged(chat, found, settings)) return
      // It can be written in or pinned while its host answers, and its branch can
      // have a new pull request since it was last read.
      const asked = findSettleable().find(({ id }) => id === chat.id)
      if (!asked) return
      const latest = await findPullRequests(asked, accounts, JUST_NOW_MS).catch(
        () => []
      )
      const current = findSettleable().find(({ id }) => id === chat.id)
      // One linked meanwhile wasn't asked about: the next look does.
      if (!current || !hasSamePullRequests(current, asked)) return
      if (isMerged(current, latest, settleSettingsOf(current))) {
        putAwayChats([chat.id])
      }
    })
  )
}

function findSettleable(): ListedChat[] {
  const { drafts } = useChatStore.getState()
  return listChats().filter((chat) =>
    canSettle(chat, isWritten(drafts[chat.id]))
  )
}
