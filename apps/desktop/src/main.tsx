import { QueryClientProvider } from "@tanstack/react-query"
import { RouterProvider } from "@tanstack/react-router"
import { StrictMode } from "react"
import { createRoot } from "react-dom/client"

import "@repo/ui/globals.css"
import { Toaster } from "@repo/ui/components/toast"

import { ThemeProvider } from "@/components/theme-provider.tsx"
import { startAppUpdates } from "@/lib/app-updates"
import { startBackground } from "@/lib/background/runner"
import { startPopout } from "@/lib/browser/popout"
import { startHistory } from "@/lib/chat/history"
import { startWatches } from "@/lib/chat/watches/runner"
import { showError } from "@/lib/errors"
import { startOrchestration } from "@/lib/orchestration/runner"
import { startSchedules } from "@/lib/orchestration/schedules"
import { startAgentTools } from "@/lib/orchestration/server"
import { isMacTauri } from "@/lib/platform"
import { queryClient } from "@/lib/query-client"
import { startRemote } from "@/lib/remote/server"
import { startSettingsSync } from "@/lib/settings/sync"
import { restoreTerminals } from "@/lib/terminal/store"
import { router } from "@/router"

if (isMacTauri) {
  document.documentElement.dataset.tauri = ""
}

// Before the chats come back, so their watches go on.
startWatches()
startBackground((chatId) => {
  void router.navigate({ to: "/chats/$chatId", params: { chatId } })
})
startPopout((chatId) => {
  void router.navigate({ to: "/chats/$chatId", params: { chatId } })
})
startOrchestration()
// Before any agent starts, which is told the tools there are.
void startAgentTools()
// A toast says what went wrong.
startHistory()
  // What is due may go on in a chat that was saved.
  .then(() =>
    startSchedules().catch((error: unknown) =>
      showError(error, "Couldn’t read your scheduled tasks")
    )
  )
  .catch(() => undefined)
// It lists the chats once they come back.
void startRemote()
startSettingsSync()
// The Terminals page says so when they can't be read.
restoreTerminals().catch(() => undefined)
void startAppUpdates().catch((error: unknown) => {
  console.warn("Couldn’t start app updates:", error)
})

const root = document.getElementById("root")
if (!root) {
  throw new Error("Root element #root not found")
}

createRoot(root).render(
  <StrictMode>
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
        <Toaster />
      </QueryClientProvider>
    </ThemeProvider>
  </StrictMode>
)
