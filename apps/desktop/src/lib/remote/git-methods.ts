import type { z } from "zod"

import {
  branchStream,
  noteGitChange,
  refreshCheckout,
  statusStream,
} from "@/lib/remote/checkouts"
import { requireCheckout, requireFolder } from "@/lib/remote/folders"
import {
  gitFailure,
  managerFailure,
  processFailure,
  readInput,
} from "@/lib/remote/git-errors"
import {
  addWorktree,
  createRef,
  dropWorktree,
  initRepository,
  listRefs,
  preparePullRequest,
  pull,
  resolvePullRequest,
  switchRef,
} from "@/lib/remote/refs"
import { listCommits, previewDiffs, readContents } from "@/lib/remote/review"
import { type RemoteStream, refuseFor } from "@/lib/remote/rpc"
import { stackedActionStream } from "@/lib/remote/stacked-action"
import {
  createRefInputSchema,
  createWorktreeInputSchema,
  cwdInputSchema,
  listRefsInputSchema,
  preparePullRequestInputSchema,
  pullRequestInputSchema,
  refreshStatusInputSchema,
  removeWorktreeInputSchema,
  reviewCommitsInputSchema,
  reviewFileInputSchema,
  reviewInputSchema,
  stackedActionInputSchema,
  statusInputSchema,
  switchRefInputSchema,
} from "@/models/remote-git"

/** A part of the protocol. A method it doesn't know returns nothing. */
export type PartialHandlers = {
  open: (method: string, payload: unknown) => RemoteStream | undefined
  call: (method: string, payload: unknown) => Promise<unknown> | undefined
}

/** What apps ask about any chat's folder, home included, to say it has no git. */
const ANYWHERE = new Set([
  "vcs.refreshBranch",
  "vcs.refreshStatus",
  "vcs.listRefs",
])

/** Git and diffs, in the folders rcode lists. */
export function createGitHandlers(canWrite: boolean): PartialHandlers {
  const requireWrite = () => {
    if (!canWrite) {
      throw refuseFor("source-control:write", "This device can only read.")
    }
  }

  /** Reads the input, finds its folder, and says what went wrong. */
  const run = async <T extends { cwd: string }>(
    method: string,
    schema: z.ZodType<T>,
    payload: unknown,
    work: (folder: string, input: T) => Promise<unknown>
  ): Promise<unknown> => {
    const input = readInput(schema, payload)
    try {
      const find = ANYWHERE.has(method) ? requireFolder : requireCheckout
      return await work(await find(input.cwd), input)
    } catch (error) {
      if (method === "vcs.init") {
        throw processFailure(method, input.cwd, error)
      }
      throw method.startsWith("git.")
        ? managerFailure(method, input.cwd, error)
        : gitFailure(method, input.cwd, error)
    }
  }

  return {
    open: (method, payload) => {
      switch (method) {
        case "subscribeVcsStatus": {
          const input = readInput(statusInputSchema, payload)
          return statusStream(() => requireFolder(input.cwd), {
            omitsFiles: input.omitWorkingTreeFiles ?? false,
            hasRemote: input.includeRemote ?? true,
          })
        }
        case "subscribeVcsBranch": {
          const { cwd } = readInput(cwdInputSchema, payload)
          return branchStream(() => requireFolder(cwd))
        }
        case "git.runStackedAction": {
          requireWrite()
          const input = readInput(stackedActionInputSchema, payload)
          return stackedActionStream(() => requireCheckout(input.cwd), input)
        }
        default:
          return undefined
      }
    },
    call: (method, payload) => {
      switch (method) {
        case "vcs.refreshBranch":
          return run(method, cwdInputSchema, payload, async (folder) =>
            noteGitChange(folder)
          )
        case "vcs.refreshStatus":
          return run(
            method,
            refreshStatusInputSchema,
            payload,
            async (folder, { localOnly = false, omitResult }) => {
              const status = await refreshCheckout(folder, {
                localOnly,
                // Fetching changes what the repository knows.
                fetches: canWrite && !localOnly,
              })
              return omitResult ? { omitted: true } : status
            }
          )
        case "vcs.listRefs":
          return run(method, listRefsInputSchema, payload, listRefs)
        case "vcs.pull":
          requireWrite()
          return run(method, cwdInputSchema, payload, pull)
        case "vcs.init":
          requireWrite()
          return run(method, cwdInputSchema, payload, initRepository)
        case "vcs.switchRef":
          requireWrite()
          return run(
            method,
            switchRefInputSchema,
            payload,
            (folder, { refName }) => switchRef(folder, refName)
          )
        case "vcs.createRef":
          requireWrite()
          return run(
            method,
            createRefInputSchema,
            payload,
            (folder, { refName, switchRef: isSwitched = false }) =>
              createRef(folder, refName, isSwitched)
          )
        case "vcs.createWorktree":
          requireWrite()
          return run(method, createWorktreeInputSchema, payload, addWorktree)
        case "vcs.removeWorktree":
          requireWrite()
          return run(
            method,
            removeWorktreeInputSchema,
            payload,
            (folder, { path, force = false }) =>
              dropWorktree(folder, path, force)
          )
        case "git.resolvePullRequest":
          return run(
            method,
            pullRequestInputSchema,
            payload,
            (folder, { reference }) => resolvePullRequest(folder, reference)
          )
        case "git.preparePullRequestThread":
          requireWrite()
          return run(
            method,
            preparePullRequestInputSchema,
            payload,
            preparePullRequest
          )
        case "review.getDiffPreview":
          return run(method, reviewInputSchema, payload, previewDiffs)
        case "review.getBranchCommits":
          return run(
            method,
            reviewCommitsInputSchema,
            payload,
            (folder, { baseRef }) => listCommits(folder, baseRef)
          )
        case "review.getDiffFileContents":
          return run(method, reviewFileInputSchema, payload, readContents)
        default:
          return undefined
      }
    },
  }
}
