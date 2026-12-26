import { useEffect } from "react"

import { useChatStore } from "@/lib/chat/store"
import { cleanWorktrees } from "@/lib/worktrees/cleanup"

const EVERY_MS = 60 * 60 * 1000

/**
 * Deletes the worktrees of settled chats that couldn't go when they settled,
 * like one with files that were committed since: at launch and every hour.
 */
export function useWorktreeCleanup(): void {
  const isListed = useChatStore((state) => state.isListed)

  useEffect(() => {
    if (!isListed) return
    const run = () => void cleanWorktrees()
    run()
    const timer = window.setInterval(run, EVERY_MS)
    return () => window.clearInterval(timer)
  }, [isListed])
}
