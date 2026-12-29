import { useQuery } from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"
import { useSyncExternalStore } from "react"

import { onAnyWindowFocus } from "@/lib/chat-windows/focus"
import { isAnyWindowFocused } from "@/lib/chat-windows/windows"
import { fetchGitStatus } from "@/lib/git/commands"

const REFRESH_MS = 15_000

/**
 * How a checkout stands while it's shown, read again with its changes: every
 * 15 seconds while the window has focus, and when it gets focus.
 */
export function useGitStatus(checkout: string | undefined, isShown: boolean) {
  const isFocused = useSyncExternalStore(onAnyWindowFocus, isAnyWindowFocused)
  return useQuery({
    queryKey: ["git-status", checkout],
    queryFn: () => fetchGitStatus(checkout ?? ""),
    enabled: isShown && Boolean(checkout) && isTauri(),
    meta: { errorTitle: "Couldn’t read the checkout", reportsRefresh: true },
    refetchInterval: isShown && isFocused ? REFRESH_MS : false,
    refetchOnWindowFocus: "always",
  })
}
