import { focusManager } from "@tanstack/react-query"

import {
  agentUsageKey,
  agentUsageOptions,
} from "@/hooks/agents/use-agent-usage"
import { openChat } from "@/lib/chat/history"
import { findUsedUp, isLimited } from "@/lib/chat/limits"
import { listChats } from "@/lib/chat/list"
import { changeLimit, endLimit } from "@/lib/chat/organize"
import { resumeLimited, useChatStore } from "@/lib/chat/store"
import { queryClient } from "@/lib/query-client"

/** A provider's clock can be a little behind this one. */
const GRACE_MS = 15_000
const EVERY_MS = 15_000

/**
 * Follows the plan limits that stopped chats: finds out when each one resets,
 * and goes on with their chats then. Returns how to stop.
 */
export function startLimitResets(): () => void {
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
  const timer = setInterval(run, EVERY_MS)
  const stopWatching = useChatStore.subscribe((state, before) => {
    if (state.chats !== before.chats) findResets()
  })
  const stopFocus = focusManager.subscribe((isFocused) => {
    if (isFocused) run()
  })
  return () => {
    clearInterval(timer)
    stopWatching()
    stopFocus()
  }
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

/**
 * Looks for plan limits that have reset. Their chats come back to be seen, and
 * the ones asked to go on by themselves do. One that reset while rcode was
 * closed is found at the next launch.
 */
export async function checkLimits(now: number): Promise<void> {
  const due = listChats().filter(
    ({ limit, archivedAt }) =>
      !archivedAt && isLimited(limit) && limit.resetsAt + GRACE_MS <= now
  )
  await Promise.all(
    due.map(async ({ id, limit }) => {
      // Marked first, so the next look can't start it twice.
      endLimit(id)
      if (!limit?.resumes) return
      try {
        // Its messages are read first, or a new one would replace them.
        await openChat(id)
        resumeLimited(id)
      } catch {
        // The chat still offers to go on by hand.
      }
    })
  )
}

/** The opened chats a limit stopped without saying when it resets. */
export function listUndated(): string[] {
  return Object.values(useChatStore.getState().chats)
    .filter(({ limit }) => limit && !limit.resetsAt && !limit.isOver)
    .map(({ id }) => id)
}

/** Keeps when a limit resets, unless the chat went on in the meantime. */
export function dateLimit(
  chatId: string,
  found: Parameters<typeof changeLimit>[1]
): void {
  if (listUndated().includes(chatId)) changeLimit(chatId, found)
}
