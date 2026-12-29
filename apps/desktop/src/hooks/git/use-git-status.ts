import { useQuery } from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"
import { useSyncExternalStore } from "react"

import { fetchGitStatus } from "@/lib/git/commands"

const REFRESH_MS = 15_000

function subscribeToFocus(onChange: () => void): () => void {
  window.addEventListener("focus", onChange)
  window.addEventListener("blur", onChange)
  return () => {
    window.removeEventListener("focus", onChange)
    window.removeEventListener("blur", onChange)
  }
}

/**
 * How a checkout stands while it's shown, read again with its changes: every
 * 15 seconds while the window has focus, and when it gets focus.
 */
export function useGitStatus(checkout: string | undefined, isShown: boolean) {
  const isFocused = useSyncExternalStore(subscribeToFocus, () =>
    document.hasFocus()
  )
  return useQuery({
    queryKey: ["git-status", checkout],
    queryFn: () => fetchGitStatus(checkout ?? ""),
    enabled: isShown && Boolean(checkout) && isTauri(),
    meta: { errorTitle: "Couldn’t read the checkout", reportsRefresh: true },
    refetchInterval: isShown && isFocused ? REFRESH_MS : false,
    refetchOnWindowFocus: "always",
  })
}
