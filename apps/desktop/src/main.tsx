import { StrictMode } from "react"
import { createRoot } from "react-dom/client"

import "@repo/ui/globals.css"
import { ThemeProvider } from "@/components/theme-provider.tsx"
import { isMacTauri } from "@/lib/platform"
import { App } from "./App.tsx"

if (isMacTauri) {
  document.documentElement.dataset.tauri = ""
}

const root = document.getElementById("root")
if (!root) {
  throw new Error("Root element #root not found")
}

createRoot(root).render(
  <StrictMode>
    <ThemeProvider>
      <App />
    </ThemeProvider>
  </StrictMode>
)
