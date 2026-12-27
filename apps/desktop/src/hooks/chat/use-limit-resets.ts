import { focusManager } from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"
import { useEffect } from "react"

import {
  agentUsageKey,
  agentUsageOptions,
} from "@/hooks/agents/use-agent-usage"
import { checkLimits, dateLimit, listUndated } from "@/lib/chat/limit-resets"
import { findUsedUp } from "@/lib/chat/limits"
import { useChatStore } from "@/lib/chat/store"
import { queryClient } from "@/lib/query-client"

const EVERY_MS = 15_000

/**
 * Follows the plan limits that stopped chats: finds out when each one resets,
 * and goes on with their chats then. Mount it once at the app root.
 */
export function useLimitResets(): void {
  const isListed = useChatStore((state) => state.isListed)

  useEffect(() => {
    if (!isListed || !isTauri()) return
    /** The replies whose limit was looked up already. */
    const asked = new Set<string>()

    const findResets = () => {
      for (const chatId of listUndated()) {
        const turn = useChatStore.getState().chats[chatId]?.turns.at(-1)
        // It's reported just before its reply ends.
        if (turn?.status !== "failed" || asked.has(turn.id)) continue
        asked.add(turn.id)
        void findReset(chatId, turn.model.agent)
      }
    }
    const run = () => void checkLimits(Date.now())
    run()
    findResets()
    const timer = window.setInterval(run, EVERY_MS)
    const stopWatching = useChatStore.subscribe((state, before) => {
      if (state.chats !== before.chats) findResets()
    })
    const stopFocus = focusManager.subscribe((isFocused) => {
      if (isFocused) run()
    })
    return () => {
      window.clearInterval(timer)
      stopWatching()
      stopFocus()
    }
  }, [isListed])
}

/** Asks the provider which of its limits is used up, for when it resets. */
async function findReset(
  chatId: string,
  agent: Parameters<typeof agentUsageOptions>[0]
): Promise<void> {
  await queryClient.invalidateQueries({ queryKey: agentUsageKey(agent) })
  const limits = await queryClient
    .fetchQuery(agentUsageOptions(agent))
    .catch(() => null)
  const found = findUsedUp(limits ?? [], Date.now())
  if (found) dateLimit(chatId, found)
}
