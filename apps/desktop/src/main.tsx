import { QueryClientProvider } from "@tanstack/react-query"
import { RouterProvider } from "@tanstack/react-router"
import { StrictMode } from "react"
import { createRoot } from "react-dom/client"

import "@repo/ui/globals.css"
import { ThemeProvider } from "@/components/theme-provider.tsx"
import { startHistory } from "@/lib/chat/history"
import { isMacTauri } from "@/lib/platform"
import { queryClient } from "@/lib/query-client"
import { router } from "@/router"

if (isMacTauri) {
  document.documentElement.dataset.tauri = ""
}

// The sidebar says what went wrong.
startHistory().catch(() => undefined)

const root = document.getElementById("root")
if (!root) {
  throw new Error("Root element #root not found")
}

createRoot(root).render(
  <StrictMode>
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </ThemeProvider>
  </StrictMode>
)
