import { toast } from "@repo/ui/components/toast"
import { useIsMutating, useMutation } from "@tanstack/react-query"

import { linkPullRequest } from "@/lib/chat/organize"
import { showNewBranch, useChatStore } from "@/lib/chat/store"
import { showError } from "@/lib/errors"
import {
  commitFiles,
  createBranchHere,
  createPullRequest,
  pushBranch,
} from "@/lib/git/commands"
import type { GitTarget } from "@/lib/git/dialogs"
import { refreshGit } from "@/lib/git/refresh"

export type CommitVariables = {
  message: string
  paths: string[]
  /** The branch the checkout was on when the person chose. */
  branch: string
  /** A branch to make from here first, instead of committing to `branch`. */
  newBranch?: string
  andPush: boolean
}

export type PullRequestVariables = {
  title: string
  body: string
  base: string
  draft: boolean
  branch: string
  pushesFirst: boolean
  /** A branch to make first, for commits made on the default one. */
  newBranch?: string
  /** Says the branch was made, so a second try doesn't make it again. */
  onBranchMade: (branch: string) => void
  upstream: string | null
}

/** What every git action of one checkout shares, so only one runs at a time. */
function gitKey(checkout: string | undefined) {
  return ["git", checkout ?? ""] as const
}

/** Whether a git action is running in this checkout, from any button. */
export function useGitBusy(checkout: string | undefined): boolean {
  return useIsMutating({ mutationKey: gitKey(checkout) }) > 0
}

/**
 * Commits the chosen files, on a branch made from here first when asked, and
 * pushes after when asked. A push that fails after the commit worked is said
 * apart, so the commit isn't tried again.
 */
export function useCommit(target: GitTarget) {
  const { checkout, folder, chatId } = target
  return useMutation({
    mutationKey: gitKey(checkout),
    scope: { id: `git:${checkout}` },
    mutationFn: async (variables: CommitVariables) => {
      const branch = variables.newBranch ?? variables.branch
      if (variables.newBranch) {
        await createBranchHere(checkout, branch)
        showNewBranch(chatId, branch)
      }
      await commitFiles({
        folder: checkout,
        message: variables.message,
        paths: variables.paths,
        expectedBranch: branch,
      })
      if (!variables.andPush) {
        toast.success(`Committed to ${branch}`)
        return
      }
      try {
        await pushBranch({ folder: checkout, expectedBranch: branch })
        toast.success(`Committed and pushed ${branch}`)
      } catch (error) {
        showError(error, "Committed, but couldn’t push")
      }
    },
    onSettled: () => refreshGit(checkout, folder),
    meta: { errorTitle: "Couldn’t commit" },
  })
}

/** Pushes the branch to the branch with its own name on its remote. */
export function usePush(target: GitTarget) {
  const { checkout, folder } = target
  return useMutation({
    mutationKey: gitKey(checkout),
    scope: { id: `git:${checkout}` },
    mutationFn: async (branch: string) => {
      await pushBranch({ folder: checkout, expectedBranch: branch })
      toast.success(`Pushed ${branch}`)
    },
    onSettled: () => refreshGit(checkout, folder),
    meta: { errorTitle: "Couldn’t push" },
  })
}

/**
 * Pushes first when the branch needs it, opens the pull request (or finds the
 * open one) and links it to the chat.
 */
export function useCreatePullRequest(target: GitTarget, noun: string) {
  const { checkout, folder, chatId } = target
  return useMutation({
    mutationKey: gitKey(checkout),
    scope: { id: `git:${checkout}` },
    mutationFn: async (variables: PullRequestVariables) => {
      const { newBranch, onBranchMade, pushesFirst, ...request } = variables
      const branch = newBranch ?? variables.branch
      if (newBranch) {
        await createBranchHere(checkout, newBranch)
        showNewBranch(chatId, newBranch)
        onBranchMade(newBranch)
      }
      if (pushesFirst) {
        await pushBranch({ folder: checkout, expectedBranch: branch })
      }
      const created = await createPullRequest({
        folder: checkout,
        expectedBranch: branch,
        title: request.title,
        body: request.body,
        base: request.base,
        draft: request.draft,
        upstream: request.upstream,
      })
      const { chats, saved } = useChatStore.getState()
      if (chats[chatId] ?? saved[chatId]) linkPullRequest(chatId, created.url)
      toast.success(
        created.existed
          ? `${branch} has an open ${noun} already, now linked to this chat`
          : `Opened the ${noun}`
      )
      return created
    },
    onSettled: () => refreshGit(checkout, folder),
    meta: { errorTitle: `Couldn’t open the ${noun}` },
  })
}
