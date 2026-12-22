import { type UseQueryResult, useQuery } from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"

import { callDesktop } from "@/lib/desktop"
import { type GithubActivity, githubActivitySchema } from "@/models/github"

const FRESH_FOR_MS = 60_000
const REFRESH_EVERY_MS = 5 * 60_000

/**
 * The GitHub account's year of contributions and its latest pull requests,
 * kept current while the window is visible.
 */
export function useGithubActivity(): UseQueryResult<GithubActivity> {
  return useQuery({
    queryKey: ["github-activity"],
    queryFn: () => callDesktop("github_activity", {}, githubActivitySchema),
    enabled: isTauri(),
    staleTime: FRESH_FOR_MS,
    refetchInterval: REFRESH_EVERY_MS,
    retry: 1,
  })
}
