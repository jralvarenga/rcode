import { focusManager } from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"
import { useEffect } from "react"

import { usePullRequestAccounts } from "@/hooks/pull-requests/use-pull-request-inbox"
import { tellConflicts } from "@/lib/chat/conflict-messages"
import { usePreferences } from "@/lib/chat/preferences"
import { isPullRequestKey } from "@/lib/chat/pull-requests"
import { useChatStore } from "@/lib/chat/store"
import { hasConflicts } from "@/lib/pull-requests/conflicts"
import { queryClient } from "@/lib/query-client"

const EVERY_MS = 60_000
/** Long enough for everything the hosts answer at once to be in. */
const SOON_MS = 300

/**
 * Asks a chat's agent to resolve the conflicts of its pull request, in that
 * chat: as soon as its host says it has them, when the person comes back to the
 * window, and every minute. T3 Code wakes its agents the same way.
 */
export function useConflictMessages(): void {
  const { accounts } = usePullRequestAccounts()
  const isListed = useChatStore((state) => state.isListed)
  const isOn = usePreferences((state) => state.resolveConflicts)

  useEffect(() => {
    if (!isListed || !isOn || !accounts.length || !isTauri()) return
    const run = () => void tellConflicts(accounts)
    run()
    const timer = window.setInterval(run, EVERY_MS)
    let soon: number | undefined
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
      window.clearTimeout(soon)
      soon = window.setTimeout(run, SOON_MS)
    })
    const stopFocus = focusManager.subscribe((isFocused) => {
      if (isFocused) run()
    })
    return () => {
      window.clearInterval(timer)
      window.clearTimeout(soon)
      stopWatching()
      stopFocus()
    }
  }, [isListed, isOn, accounts])
}
