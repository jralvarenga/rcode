import { isTauri } from "@tauri-apps/api/core"

import { useKeyRevisions } from "@/lib/agents/key-revision"
import { startPhoneActivity } from "@/lib/background/phone"
import { startBackground } from "@/lib/background/runner"
import { reloadBrowserTabs } from "@/lib/browser/store"
import { startHistory } from "@/lib/chat/history"
import { usePreferences } from "@/lib/chat/preferences"
import { startWatches } from "@/lib/chat/watches/runner"
import { startAwayTasks } from "@/lib/computers/follow"
import { showError } from "@/lib/errors"
import { startGuests } from "@/lib/guests/runner"
import { loadSharedStorage } from "@/lib/host/shared-storage"
import { useMcpRevision } from "@/lib/mcp/revision"
import { startOrchestration } from "@/lib/orchestration/runner"
import { startSchedules } from "@/lib/orchestration/schedules"
import { startAgentTools } from "@/lib/orchestration/server"
import { useAgentReviews } from "@/lib/pull-requests/agent-reviews"
import { useToldConflicts } from "@/lib/pull-requests/told-conflicts"
import { startRemote } from "@/lib/remote/server"
import { useOnePassword } from "@/lib/secrets/one-password"
import { reloadStash } from "@/lib/stash/stash"
import { startUpkeep } from "@/lib/upkeep"
import { startHooks } from "@/lib/workflows/hooks"
import { startWorkflows } from "@/lib/workflows/runner"

/**
 * Runs the chats: their history, watches, queues, tools, schedules, workflows
 * and devices.
 * The window does while it's open, and the engine otherwise (FR-RM-2).
 * `openChat` shows the chat, or the workflow's run, of a notification someone
 * clicked.
 */
export async function startChats(
  openChat: (id: string) => void
): Promise<void> {
  if (isTauri()) {
    // First, since everything after follows the preferences.
    await loadSharedStorage(() => {
      for (const { persist } of [
        usePreferences,
        useToldConflicts,
        useAgentReviews,
        useMcpRevision,
        useKeyRevisions,
        useOnePassword,
      ]) {
        void persist.rehydrate()
      }
      reloadStash()
      reloadBrowserTabs()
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
  // Rust turns webhooks away until it's told which there are.
  startHooks()
  // Guests see their chat as soon as it's back.
  startGuests()
  // It waits for the chats too, and its page says so when they can't be read.
  startWorkflows().catch((error: unknown) =>
    showError(error, "Couldn’t read your workflows")
  )
  // A toast says what went wrong.
  await startHistory()
    // What is due may go on in a chat that was saved.
    .then(() =>
      startSchedules().catch((error: unknown) =>
        showError(error, "Couldn’t read your scheduled tasks")
      )
    )
    .catch(() => undefined)
  // Once the chats are back, or the phones would be told that every one ended.
  startPhoneActivity()
}
