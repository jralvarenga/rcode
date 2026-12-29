import "@/lib/host/web"

import { QueryClientProvider } from "@tanstack/react-query"
import { RouterProvider } from "@tanstack/react-router"
import { StrictMode } from "react"
import { createRoot } from "react-dom/client"

import "@repo/ui/globals.css"
import { Toaster } from "@repo/ui/components/toast"

import { ThemeProvider } from "@/components/theme-provider.tsx"
import { startAppUpdates } from "@/lib/app-updates"
import { applyAppearance } from "@/lib/appearance/apply"
import { isMacTauri } from "@/lib/platform"
import { queryClient } from "@/lib/query-client"
import { startSettingsSync } from "@/lib/settings/sync"
import { startMenuKeys } from "@/lib/shortcuts/menu"
import { startSkills } from "@/lib/skills/skills"
import { startChats } from "@/lib/start-chats"
import { restoreTerminals } from "@/lib/terminal/store"
import { readRunNotice } from "@/lib/workflows/describe"
import { router } from "@/router"

if (isMacTauri) {
  document.documentElement.dataset.tauri = ""
}
// Before the first render, so the window never shows another theme first.
applyAppearance()

void startChats((id) => {
  const run = readRunNotice(id)
  void (run
    ? router.navigate({
        to: "/workflows/runs/$runId",
        params: { runId: run },
      })
    : router.navigate({ to: "/chats/$chatId", params: { chatId: id } }))
})
startSettingsSync()
startSkills()
startMenuKeys()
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
