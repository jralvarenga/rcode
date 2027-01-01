import { type UseQueryResult, useQuery } from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"

import { useHostStatus } from "@/hooks/accounts/use-host-status"

import { callDesktop } from "@/lib/desktop"
import { whileFocused } from "@/lib/on-screen"
import { type GithubActivity, githubActivitySchema } from "@/models/github"

const FRESH_FOR_MS = 60_000
const REFRESH_EVERY_MS = 5 * 60_000

/**
 * The GitHub account's year of contributions and its latest pull requests,
 * kept current while a window of rcode's has the focus. It's read again as soon as
 * another account becomes the active one, or the account signs out.
 */
export function useGithubActivity(): UseQueryResult<GithubActivity> {
  const status = useHostStatus("github")
  const account = status.data
    ? (status.data.accounts.find(({ active }) => active)?.key ?? "signed-out")
    : status.isError
      ? "unknown"
      : undefined

  return useQuery({
    queryKey: ["github-activity", account],
    queryFn: () => callDesktop("github_activity", {}, githubActivitySchema),
    enabled: isTauri() && account !== undefined,
    // Signed out, the page says where to sign in instead.
    meta:
      account === "signed-out"
        ? undefined
        : { errorTitle: "Couldn’t read GitHub" },
    staleTime: FRESH_FOR_MS,
    refetchInterval: whileFocused(REFRESH_EVERY_MS),
    retry: 1,
  })
}
