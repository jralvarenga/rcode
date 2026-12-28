import { QueryObserver } from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"

import {
  accountChangeKey,
  hostStatusOptions,
} from "@/hooks/accounts/use-host-status"
import { startAutoSettle } from "@/lib/chat/auto-settle"
import { startConflictMessages } from "@/lib/chat/conflict-messages"
import { startLimitResets } from "@/lib/chat/limit-resets"
import { usePreferences } from "@/lib/chat/preferences"
import { useChatStore } from "@/lib/chat/store"
import { queryClient } from "@/lib/query-client"
import { cleanWorktrees } from "@/lib/worktrees/cleanup"

const CLEAN_EVERY_MS = 60 * 60 * 1000

/** Something that goes on, and starts over when what it works with changes. */
type Job = {
  /** What it works with, or nothing while it shouldn't run. */
  read: () => readonly unknown[] | undefined
  start: () => () => void
}

let isStarted = false
let account: string | undefined

const jobs: Job[] = [
  {
    read: () => {
      const { settleAfterDays, settleOnMerge } = usePreferences.getState()
      return [account, settleAfterDays, settleOnMerge]
    },
    start: () => {
      const { settleAfterDays, settleOnMerge } = usePreferences.getState()
      return startAutoSettle(account, {
        afterDays: settleAfterDays,
        onMerge: settleOnMerge,
      })
    },
  },
  {
    read: () =>
      account && usePreferences.getState().resolveConflicts
        ? [account]
        : undefined,
    start: () => (account ? startConflictMessages(account) : () => undefined),
  },
  { read: () => [], start: startLimitResets },
  { read: () => [], start: startWorktreeCleanup },
]

/**
 * Deletes the worktrees of settled chats that couldn't go when they settled,
 * like one with files that were committed since: at launch and every hour.
 */
function startWorktreeCleanup(): () => void {
  const run = () => void cleanWorktrees()
  run()
  const timer = setInterval(run, CLEAN_EVERY_MS)
  return () => clearInterval(timer)
}

/** Follows the GitHub account in use, which is nobody's while it changes. */
function followAccount(look: () => void): void {
  const observer = new QueryObserver(queryClient, hostStatusOptions("github"))
  const read = () => {
    const isChanging =
      queryClient.isMutating({ mutationKey: accountChangeKey("github") }) > 0
    const accounts = observer.getCurrentResult().data?.accounts
    account = isChanging
      ? undefined
      : accounts?.find(({ active }) => active)?.key
    look()
  }
  observer.subscribe(read)
  queryClient.getMutationCache().subscribe(read)
  read()
}

/**
 * Does what chats need without being asked, once they're listed: settles the
 * ones that are done, has conflicts resolved, goes on after limits and deletes
 * worktrees. The window and the engine both run it (FR-RM-2).
 */
export function startUpkeep(): void {
  if (isStarted || !isTauri()) return
  isStarted = true
  const running = new Map<Job, { on: string; stop: () => void }>()
  const look = () => {
    if (!useChatStore.getState().isListed) return
    for (const job of jobs) {
      const read = job.read()
      const on = read && JSON.stringify(read)
      const known = running.get(job)
      if (known?.on === on) continue
      known?.stop()
      running.delete(job)
      // Noted first, since starting can change what is being looked at.
      if (on !== undefined) {
        const entry: { on: string; stop: () => void } = {
          on,
          stop: () => undefined,
        }
        running.set(job, entry)
        entry.stop = job.start()
      }
    }
  }
  followAccount(look)
  usePreferences.subscribe(look)
  useChatStore.subscribe((state, before) => {
    if (state.isListed !== before.isListed) look()
  })
}
