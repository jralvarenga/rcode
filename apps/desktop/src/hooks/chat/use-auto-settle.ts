import { isTauri } from "@tauri-apps/api/core"
import { useEffect } from "react"

import { useGithubAccountKey } from "@/hooks/pull-requests/use-pull-request-inbox"
import { isWritten } from "@/lib/chat/drafts"
import { listOpenChat } from "@/lib/chat/list"
import { settleChats } from "@/lib/chat/organize"
import { usePreferences } from "@/lib/chat/preferences"
import { isSamePullRequest, shownLinks } from "@/lib/chat/pull-request-links"
import { type PullRequest, pullRequestOptions } from "@/lib/chat/pull-requests"
import {
  canSettle,
  isMerged,
  isQuiet,
  type SettleSettings,
} from "@/lib/chat/settling"
import { useChatStore } from "@/lib/chat/store"
import { queryClient } from "@/lib/query-client"
import type { ListedChat } from "@/models/chat"

const EVERY_MS = 5 * 60_000

/** Puts away the chats that are done, now and every few minutes. */
export function useAutoSettle(): void {
  const account = useGithubAccountKey()
  const isListed = useChatStore((state) => state.isListed)
  const afterDays = usePreferences((state) => state.settleAfterDays)
  const onMerge = usePreferences((state) => state.settleOnMerge)

  useEffect(() => {
    if (!isListed || !isTauri()) return
    const settings = { afterDays, onMerge }
    const run = () => void settleDone(settings, account)
    run()
    const timer = window.setInterval(run, EVERY_MS)
    return () => window.clearInterval(timer)
  }, [isListed, account, afterDays, onMerge])
}

async function settleDone(
  settings: SettleSettings,
  account: string | undefined
): Promise<void> {
  const now = Date.now()
  const chats = findSettleable()
  const quiet = chats.filter((chat) => isQuiet(chat, settings, now))
  if (quiet.length) settleChats(quiet.map(({ id }) => id))
  if (!settings.onMerge || !account) return

  await Promise.all(
    chats.map(async (chat) => {
      if (quiet.includes(chat)) return
      // Without an answer for all of them, one could still be open.
      const found = await findPullRequests(chat, account).catch(() => [])
      if (!isMerged(chat, found, settings)) return
      // It can be written in or pinned while GitHub answers.
      const current = findSettleable().find(({ id }) => id === chat.id)
      if (current && isMerged(current, found, settings)) settleChats([chat.id])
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
  account: string
): Promise<PullRequest[]> {
  const { folder, branch, pullRequests = [] } = chat
  const read = (from: string | undefined, wanted: string) =>
    queryClient.fetchQuery(pullRequestOptions(from, wanted, account))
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
