import { useQuery } from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"

import { type PullRequest, pullRequestOptions } from "@/lib/chat/pull-requests"
import type { ListedChat } from "@/models/chat"

/** The pull request a chat led to, if GitHub has one. */
export function usePullRequest({
  folder = "",
  branch,
  pullRequest,
}: ListedChat): PullRequest | undefined {
  const wanted = pullRequest ?? branch ?? ""
  const { data } = useQuery({
    ...pullRequestOptions(folder, wanted),
    enabled: isTauri() && Boolean(folder && wanted),
  })
  return data ?? undefined
}
