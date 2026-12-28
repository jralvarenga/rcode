import { isTauri } from "@tauri-apps/api/core"

import { startBackground } from "@/lib/background/runner"
import { startHistory } from "@/lib/chat/history"
import { usePreferences } from "@/lib/chat/preferences"
import { startWatches } from "@/lib/chat/watches/runner"
import { startAwayTasks } from "@/lib/computers/follow"
import { showError } from "@/lib/errors"
import { loadSharedStorage } from "@/lib/host/shared-storage"
import { startOrchestration } from "@/lib/orchestration/runner"
import { startSchedules } from "@/lib/orchestration/schedules"
import { startAgentTools } from "@/lib/orchestration/server"
import { useAgentReviews } from "@/lib/pull-requests/agent-reviews"
import { useToldConflicts } from "@/lib/pull-requests/told-conflicts"
import { startRemote } from "@/lib/remote/server"
import { startUpkeep } from "@/lib/upkeep"

/**
 * Runs the chats: their history, watches, queues, tools, schedules and devices.
 * The window does while it's open, and the engine otherwise (FR-RM-2).
 * `openChat` shows the chat of a notification someone clicked.
 */
export async function startChats(
  openChat: (chatId: string) => void
): Promise<void> {
  if (isTauri()) {
    // First, since everything after follows the preferences.
    await loadSharedStorage(() => {
      for (const { persist } of [
        usePreferences,
        useToldConflicts,
        useAgentReviews,
      ]) {
        void persist.rehydrate()
      }
    }).catch((error: unknown) =>
      showError(error, "Couldn’t read your preferences")
    )
  }
  // Before the chats come back, so their watches go on.
  startWatches()
  startBackground(openChat)
  startOrchestration()
  startAwayTasks()
  startUpkeep()
  // Before any agent starts, which is told the tools there are.
  void startAgentTools()
  // It lists the chats once they come back.
  void startRemote()
  // A toast says what went wrong.
  await startHistory()
    // What is due may go on in a chat that was saved.
    .then(() =>
      startSchedules().catch((error: unknown) =>
        showError(error, "Couldn’t read your scheduled tasks")
      )
    )
    .catch(() => undefined)
}
