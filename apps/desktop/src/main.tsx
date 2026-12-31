import "@/lib/host/web"

import { QueryClientProvider } from "@tanstack/react-query"
import { RouterProvider } from "@tanstack/react-router"
import { StrictMode } from "react"
import { createRoot } from "react-dom/client"

import "@repo/ui/globals.css"

import { holdCatWhileAway } from "@repo/ui/hooks/mascot/use-cat-frame"

import { MainToaster } from "@/components/chat-windows/chat-windows-host"
import { ThemeProvider } from "@/components/theme-provider.tsx"
import { startAppUpdates } from "@/lib/app-updates"
import { applyAppearance } from "@/lib/appearance/apply"
import { startPopout } from "@/lib/browser/popout"
import { onAnyWindowFocus } from "@/lib/chat-windows/focus"
import { showChatWindow } from "@/lib/chat-windows/store"
import { isAnyWindowFocused } from "@/lib/chat-windows/windows"
import { startOnScreenReads } from "@/lib/on-screen"
import { isDesktopApp, isMacTauri } from "@/lib/platform"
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
    : showChatWindow(id) ||
      router.navigate({ to: "/chats/$chatId", params: { chatId: id } }))
})
startPopout((chatId) => {
  void (
    showChatWindow(chatId) ||
    router.navigate({ to: "/chats/$chatId", params: { chatId } })
  )
})
startSettingsSync()
startSkills()
startMenuKeys()
startOnScreenReads(queryClient)
// A window stays in sight behind other apps, where nobody watches her. A
// browser tab is left to move while it shows.
if (isDesktopApp) {
  holdCatWhileAway({
    subscribe: onAnyWindowFocus,
    isFocused: isAnyWindowFocused,
  })
}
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
        <MainToaster />
      </QueryClientProvider>
    </ThemeProvider>
  </StrictMode>
)
