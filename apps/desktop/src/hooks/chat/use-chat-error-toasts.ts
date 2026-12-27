import { useRouter } from "@tanstack/react-router"
import { useEffect } from "react"

import { describeLimit } from "@/lib/chat/limits"
import { useChatStore } from "@/lib/chat/store"
import { watchErrorTitle } from "@/lib/chat/watches/state"
import { clearError, showError, showWarning } from "@/lib/errors"

const HISTORY_ID = "chat-history"

/**
 * Reports what goes wrong in chats, whichever page is open: replies that
 * failed, watches that gave up, and chats that can't be saved. Mount it once at the app root.
 */
export function useChatErrorToasts(): void {
  const router = useRouter()

  useEffect(() => {
    const reportHistory = (message: string | undefined) => {
      if (!message) return clearError(HISTORY_ID)
      showError(message, "Your chats aren’t being saved", {
        id: HISTORY_ID,
        isOngoing: true,
      })
    }

    reportHistory(useChatStore.getState().historyError)
    return useChatStore.subscribe((state, before) => {
      if (state.historyError !== before.historyError) {
        reportHistory(state.historyError)
      }
      if (state.chats === before.chats) return
      for (const [chatId, chat] of Object.entries(state.chats)) {
        const previous = before.chats[chatId]
        if (chat === previous) continue
        if (previous && chat.watches !== previous.watches) {
          for (const watch of chat.watches ?? []) {
            if (watch.status !== "failed") continue
            const past = previous.watches?.find(({ id }) => id === watch.id)
            if (past?.status === "failed") continue
            showError(
              watch.error ?? watch.reason ?? "It stopped answering.",
              watchErrorTitle(watch),
              { id: `watch:${watch.id}` }
            )
          }
        }
        const turn = chat.turns.at(-1)
        const last = previous?.turns.at(-1)
        // Only as it happens, never for a saved chat that is opened again.
        if (turn?.status !== "failed" || last?.status !== "running") continue
        if (turn.id !== last.id) continue
        const path = `/chats/${chatId}`
        const isOpen = router.state.location.pathname === path
        const onAction = () =>
          void router.navigate({ to: "/chats/$chatId", params: { chatId } })
        if (chat.limit) {
          // An open chat says so over its composer.
          if (isOpen) continue
          showWarning(
            `“${chat.title}” stopped`,
            turn.error ?? describeLimit(chat.limit),
            { id: `chat:${chatId}`, action: { label: "Open", onAction } }
          )
          continue
        }
        showError(
          turn.error ?? "The agent stopped before it finished.",
          `“${chat.title}” didn’t finish`,
          {
            id: `chat:${chatId}`,
            action: isOpen ? undefined : { label: "Open", onAction },
          }
        )
      }
    })
  }, [router])
}
