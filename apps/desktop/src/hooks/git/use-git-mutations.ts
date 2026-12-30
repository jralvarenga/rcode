import { toast } from "@repo/ui/components/toast"
import { useIsMutating, useMutation } from "@tanstack/react-query"

import { showNewBranch } from "@/lib/chat/store"
import { showError } from "@/lib/errors"
import { isAgentWorking } from "@/lib/git/agent-working"
import {
  commitFiles,
  createBranchHere,
  createPullRequest,
  pushBranch,
} from "@/lib/git/commands"
import type { GitTarget } from "@/lib/git/dialogs"
import { linkToChat } from "@/lib/git/link"
import { showGitProgress } from "@/lib/git/progress"
import { refreshGit } from "@/lib/git/refresh"
import { suggestCommitMessage, suggestPullRequest } from "@/lib/git/suggest"
import { dropPictures, settlePictures } from "@/lib/pictures/pending"

export type CommitVariables = {
  /** Empty has the chat's model write it. */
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
export function gitKey(checkout: string | undefined) {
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
      let message = variables.message.trim()
      if (!message) {
        showGitProgress(checkout, "Writing the message…")
        message = await suggestCommitMessage(target, branch, variables.paths)
        // Writing takes a moment, and an agent may have started since.
        if (isAgentWorking(checkout)) {
          throw new Error(
            "An agent started working in this checkout. Commit when it’s done."
          )
        }
        showGitProgress(checkout, undefined)
      }
      if (variables.newBranch) {
        await createBranchHere(checkout, branch)
        showNewBranch(chatId, branch)
      }
      await commitFiles({
        folder: checkout,
        message,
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
    onSettled: () => {
      showGitProgress(checkout, undefined)
      refreshGit(checkout, folder)
    },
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
      // Its pictures go first: if one can't, nothing else has changed yet.
      const { upstream } = request
      const body = await settlePictures(
        upstream
          ? { page: `https://github.com/${upstream}` }
          : { folder: checkout },
        request.body
      )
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
        body,
        base: request.base,
        draft: request.draft,
        upstream: request.upstream,
      })
      dropPictures(request.body)
      linkToChat(chatId, created.url)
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

/** Writes a commit message for the person to look at before committing. */
export function useSuggestMessage(target: GitTarget) {
  return useMutation({
    mutationFn: ({ branch, paths }: { branch: string; paths: string[] }) =>
      suggestCommitMessage(target, branch, paths),
    meta: { errorTitle: "Couldn’t write the message" },
  })
}

/** Writes a pull request's text for the person to look at before opening it. */
export function useSuggestPullRequest(target: GitTarget, noun: string) {
  return useMutation({
    mutationFn: ({ head, base }: { head: string; base: string }) =>
      suggestPullRequest(target, head, base),
    meta: { errorTitle: `Couldn’t write the ${noun}` },
  })
}
