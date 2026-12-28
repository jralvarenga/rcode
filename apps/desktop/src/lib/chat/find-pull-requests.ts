import { isSamePullRequest, shownLinks } from "@/lib/chat/pull-request-links"
import { type PullRequest, pullRequestOptions } from "@/lib/chat/pull-requests"
import { readAgainAfter } from "@/lib/chat/settling"
import {
  lookupAccount,
  type PullRequestAccount,
} from "@/lib/pull-requests/accounts"
import { queryClient } from "@/lib/query-client"
import type { ListedChat } from "@/models/chat"

/** The pull requests linked to a chat and its branch's, all of them or none. */
export async function findPullRequests(
  chat: Pick<ListedChat, "folder" | "branch" | "pullRequests">,
  accounts: readonly PullRequestAccount[],
  freshFor?: number
): Promise<PullRequest[]> {
  const { folder, branch, pullRequests = [] } = chat
  const read = async (from: string | undefined, wanted: string) => {
    const account = lookupAccount(accounts, from, wanted)
    // One no account can read can't be said to be merged.
    if (!account) return null
    const options = pullRequestOptions(from, wanted, account)
    return queryClient.fetchQuery({
      ...options,
      staleTime: ({ state }) => readAgainAfter(state.data, !from, freshFor),
    })
  }
  const [ofBranch, ...linked] = await Promise.all([
    folder && branch ? read(folder, branch) : null,
    ...shownLinks(chat).map((url) => read(undefined, url)),
  ])
  if (linked.includes(null)) return []
  const isKnown =
    ofBranch &&
    pullRequests.some(({ url }) => isSamePullRequest(url, ofBranch.url))
  return [...linked, isKnown ? null : ofBranch].flatMap((found) => found ?? [])
}
