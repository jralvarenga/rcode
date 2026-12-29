// The page a guest link opens (FR-RM-5). It's its own small entry, built apart
// from rcode's page, and only talks to `/api/guest`.
import "@/guest/jitless"
import "@repo/ui/globals.css"

import { Toaster } from "@repo/ui/components/toast"
import { StrictMode } from "react"
import { createRoot } from "react-dom/client"

import { GuestApp } from "@/guest/guest-app"

const dark = window.matchMedia("(prefers-color-scheme: dark)")
function applyMode(): void {
  document.documentElement.classList.toggle("dark", dark.matches)
}
applyMode()
dark.addEventListener("change", applyMode)

const root = document.getElementById("root")
if (root) {
  createRoot(root).render(
    <StrictMode>
      <GuestApp />
      <Toaster />
    </StrictMode>
  )
}
