import { useQueries } from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"

import { usePullRequestAccounts } from "@/hooks/pull-requests/use-pull-request-inbox"
import { isSamePullRequest, shownLinks } from "@/lib/chat/pull-request-links"
import { type PullRequest, pullRequestOptions } from "@/lib/chat/pull-requests"
import { lookupAccount } from "@/lib/pull-requests/accounts"
import type { ListedChat } from "@/models/chat"

/** A pull request of a chat. Only its link is known until its host answers. */
export interface ChatPullRequest {
  url: string
  found: PullRequest | undefined
}

interface ChatPullRequests {
  pullRequests: ChatPullRequest[]
  /** The one that stands for the chat: the first still open, or the first. */
  main: PullRequest | undefined
  isLoading: boolean
  branchPullRequest: PullRequest | undefined
}

type Source = Pick<ListedChat, "folder" | "branch" | "pullRequests">

/** The pull requests linked to a chat, and the one of its branch. */
export function useChatPullRequests(chat: Source): ChatPullRequests {
  const { accounts } = usePullRequestAccounts()
  const { folder, branch, pullRequests: links = [] } = chat
  const urls = shownLinks(chat)
  // Each link is read with its host's account, a branch with the folder's.
  const wanted: [string | undefined, string][] = urls.map((url) => [
    undefined,
    url,
  ])
  if (folder && branch) wanted.push([folder, branch])
  const answers = useQueries({
    queries: wanted.map(([from, what]) => {
      const account = lookupAccount(accounts, from, what)
      return {
        ...pullRequestOptions(from, what, account),
        enabled: isTauri() && Boolean(account),
      }
    }),
  })

  const pullRequests: ChatPullRequest[] = urls.map((url, index) => ({
    url,
    found: answers[index]?.data ?? undefined,
  }))
  const ofBranch = answers[urls.length]?.data
  // One that was linked is there already, and one taken off stays off.
  if (
    ofBranch &&
    !links.some(({ url }) => isSamePullRequest(url, ofBranch.url))
  ) {
    pullRequests.push({ url: ofBranch.url, found: ofBranch })
  }
  const known = pullRequests.flatMap(({ found }) => found ?? [])
  return {
    pullRequests,
    branchPullRequest: ofBranch ?? undefined,
    main:
      known.find(({ state }) => state === "open" || state === "draft") ??
      known[0],
    isLoading: answers.some(({ isLoading }) => isLoading),
  }
}
