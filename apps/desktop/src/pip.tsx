import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { emit } from "@tauri-apps/api/event"
import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import { z } from "zod"

import "@repo/ui/globals.css"

import { PopoutView } from "@/components/preview/popout-view"
import { popoutSchema } from "@/lib/browser/popout-query"
import { callDesktop } from "@/lib/desktop"
import { loadTheme, onThemeChange } from "@/lib/theme"

/**
 * The small window over other apps. It loads none of rcode's stores, since the
 * main window owns the chats and the browser.
 */
const { documentElement, body } = document
documentElement.style.background = "transparent"
body.style.background = "transparent"

const dark = window.matchMedia("(prefers-color-scheme: dark)")
function applyTheme(): void {
  const theme = loadTheme()
  const isDark = theme === "dark" || (theme === "system" && dark.matches)
  documentElement.classList.toggle("dark", isDark)
  documentElement.classList.toggle("light", !isDark)
}
applyTheme()
onThemeChange(applyTheme)
dark.addEventListener("change", applyTheme)

function warn(error: unknown): void {
  console.warn("The small window couldn’t do that:", error)
}

const shown = popoutSchema.safeParse(
  Object.fromEntries(new URLSearchParams(location.search))
)
const root = document.getElementById("root")
if (root && shown.success) {
  createRoot(root).render(
    <StrictMode>
      <QueryClientProvider client={new QueryClient()}>
        <PopoutView
          onClose={() => {
            callDesktop("close_popout", {}, z.null()).catch(warn)
          }}
          onReturn={() => {
            emit("popout-return")
              .then(() => callDesktop("leave_popout", {}, z.null()))
              .catch(warn)
          }}
          shown={shown.data}
        />
      </QueryClientProvider>
    </StrictMode>
  )
}
