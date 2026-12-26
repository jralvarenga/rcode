import { QueryClientProvider } from "@tanstack/react-query"
import { RouterProvider } from "@tanstack/react-router"
import { StrictMode } from "react"
import { createRoot } from "react-dom/client"

import "@repo/ui/globals.css"
import { Toaster } from "@repo/ui/components/toast"

import { ThemeProvider } from "@/components/theme-provider.tsx"
import { startBackground } from "@/lib/background/runner"
import { startHistory } from "@/lib/chat/history"
import { startWatches } from "@/lib/chat/watches/runner"
import { isMacTauri } from "@/lib/platform"
import { queryClient } from "@/lib/query-client"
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
// A toast says what went wrong.
startHistory().catch(() => undefined)
// The Terminals page says so when they can't be read.
restoreTerminals().catch(() => undefined)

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
