import { openChat } from "@/lib/chat/history"
import { isLimited } from "@/lib/chat/limits"
import { listChats } from "@/lib/chat/list"
import { changeLimit, endLimit } from "@/lib/chat/organize"
import { resumeLimited, useChatStore } from "@/lib/chat/store"

/** A provider's clock can be a little behind this one. */
const GRACE_MS = 15_000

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
