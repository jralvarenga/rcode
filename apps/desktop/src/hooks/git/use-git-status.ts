import { useQuery } from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"
import { CHECKOUT_READ_MS } from "@/lib/git/checkout-reads"
import { fetchGitStatus } from "@/lib/git/commands"
import { whileFocused } from "@/lib/on-screen"

/**
 * How a checkout stands while it's shown, read again with its changes: when
 * it's shown, on focus, when a reply ends, shortly after an agent edits or
 * runs something, after rcode's own git actions, and otherwise every minute
 * while focused.
 */
export function useGitStatus(checkout: string | undefined, isShown: boolean) {
  return useQuery({
    queryKey: ["git-status", checkout],
    queryFn: () => fetchGitStatus(checkout ?? ""),
    enabled: isShown && Boolean(checkout) && isTauri(),
    meta: { errorTitle: "Couldn’t read the checkout", reportsRefresh: true },
    refetchInterval: whileFocused(CHECKOUT_READ_MS),
    refetchOnWindowFocus: "always",
  })
}
