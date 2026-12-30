import { z } from "zod"

import { changeChats } from "@/lib/chat/change-chats"
import { addLink } from "@/lib/chat/pull-request-links"
import { callDesktop } from "@/lib/desktop"
import { writeCommitMessage, writePullRequest } from "@/lib/git/texts"
import { settingsForCheckout } from "@/lib/projects/checkout-settings"
import {
  findPullRequest,
  noteGitChange,
  readCheckout,
} from "@/lib/remote/checkouts"
import { requireIdle } from "@/lib/remote/folders"
import { cleanGitError, managerFailure } from "@/lib/remote/git-errors"
import { liveStream } from "@/lib/remote/live-stream"
import type { RemoteStream } from "@/lib/remote/rpc"
import { allChats } from "@/lib/remote/world"
import { branchName } from "@/lib/worktrees/branch-name"
import {
  type CheckoutStatus,
  commitContextSchema,
  committedSchema,
  pullRequestContextSchema,
  pushedSchema,
  type StackedAction,
  type StackedActionInput,
} from "@/models/remote-git"

type Row = Record<string, unknown>
type Phase = "branch" | "commit" | "push" | "pr"
type Emit = (event: Row) => void

const SKIPPED = { status: "skipped_not_requested" }

/** Actions that ran or run, so one sent twice isn't done twice. */
const actions = new Map<string, Promise<Row>>()
/** The ones the app canceled, until they stopped. */
const canceled = new Set<string>()
const MOST_REMEMBERED = 100

/**
 * Commits, pushes and opens a pull request, telling the app each step. It goes
 * on when the app is gone, and stops when the app cancels it.
 */
export function stackedActionStream(
  findFolder: () => Promise<string>,
  input: StackedActionInput
): RemoteStream {
  const { actionId, cwd, action } = input
  return liveStream(
    async ({ emit }) => {
      const tell: Emit = (event) => emit({ actionId, cwd, action, ...event })
      const known = actions.get(actionId)
      const place: { phase: Phase | null; createdBranch?: string } = {
        phase: null,
      }
      const run =
        known ??
        findFolder().then((folder) => runSteps(folder, input, tell, place))
      if (!known) remember(actionId, run)
      try {
        tell({ kind: "action_finished", result: await run })
      } catch (error) {
        const { phase, createdBranch } = place
        tell({
          kind: "action_failed",
          phase,
          message: cleanGitError(error),
          ...(createdBranch && { createdBranch }),
        })
        throw managerFailure("runStackedAction", cwd, error)
      }
    },
    () => cancel(actionId)
  )
}

/** Stops a push that runs, and any step that didn't start. */
function cancel(actionId: string): void {
  if (!actions.has(actionId)) return
  canceled.add(actionId)
  callDesktop("checkout_cancel_push", { actionId }, z.null()).catch(
    (error: unknown) =>
      console.warn("Couldn't cancel a push.", cleanGitError(error))
  )
}

function requireWanted(actionId: string): void {
  if (canceled.has(actionId)) throw new Error("Canceled.")
}

function remember(id: string, run: Promise<Row>): void {
  actions.set(id, run)
  run.catch(() => actions.delete(id)).finally(() => canceled.delete(id))
  for (const old of actions.keys()) {
    if (actions.size <= MOST_REMEMBERED) break
    actions.delete(old)
  }
}

async function runSteps(
  folder: string,
  input: StackedActionInput,
  tell: Emit,
  place: { phase: Phase | null; createdBranch?: string }
): Promise<Row> {
  const { action, featureBranch, expectedBranch, threadId } = input
  const status = await readCheckout(folder)
  if (!status) throw new Error("Git doesn’t track this folder.")
  const wantsCommit = action.startsWith("commit")
  const wantsPr = action === "create_pr" || action === "commit_push_pr"
  const wantsPush =
    action === "create_pr"
      ? !status.hasUpstream || status.ahead > 0
      : action !== "commit"
  if (featureBranch && !wantsCommit) {
    throw new Error("Only a commit can start a new branch.")
  }
  tell({
    kind: "action_started",
    phases: [
      ...(featureBranch ? ["branch"] : []),
      ...(wantsCommit ? ["commit"] : []),
      ...(wantsPush ? ["push"] : []),
      ...(wantsPr ? ["pr"] : []),
    ],
  })
  if (expectedBranch !== undefined && status.branch !== expectedBranch) {
    throw new Error(
      `${expectedBranch} is no longer checked out at ${folder}. Nothing was changed.`
    )
  }
  if (!featureBranch && !status.branch && (wantsPush || wantsPr)) {
    throw new Error("This checkout isn’t on a branch. Switch to one first.")
  }
  if (!featureBranch && wantsPr && status.isDefault) {
    throw new Error(
      `${status.branch} is the branch pull requests go into. Start a new branch first.`
    )
  }

  const begin = (phase: Phase, label: string) => {
    requireWanted(input.actionId)
    place.phase = phase
    const { createdBranch } = place
    tell({
      kind: "phase_started",
      phase,
      label,
      ...(createdBranch && { createdBranch }),
    })
  }

  try {
    let branch = status.branch
    let message = input.commitMessage
    if (featureBranch) {
      begin("branch", "Preparing feature branch...")
      requireIdle(folder)
      message ??= await suggestMessage(folder, status, input)
      if (!message) throw new Error("There are no changes to commit.")
      // The text can take a while, and an agent may have started since.
      requireIdle(folder)
      const { worktreeBranchPrefix } = settingsForCheckout(folder)
      branch = await callDesktop(
        "checkout_feature_branch",
        {
          folder,
          name: branchName(message.split("\n")[0] ?? "", worktreeBranchPrefix),
          expectedBranch: status.branch,
        },
        z.string()
      )
      place.createdBranch = branch
    }

    let commit: Row = SKIPPED
    if (wantsCommit) {
      if (!message) {
        begin("commit", "Generating commit message...")
        message = await suggestMessage(folder, status, input)
      }
      if (!message) commit = { status: "skipped_no_changes" }
      else {
        begin("commit", "Committing...")
        const made = await callDesktop(
          "checkout_commit",
          {
            folder,
            message,
            paths: input.filePaths ?? null,
            expectedBranch: branch,
          },
          committedSchema.nullable()
        )
        commit = made
          ? { status: "created", commitSha: made.sha, subject: made.subject }
          : { status: "skipped_no_changes" }
      }
    }

    let push: Row = SKIPPED
    if (wantsPush && branch) {
      begin("push", "Pushing...")
      const pushed = await callDesktop(
        "checkout_push",
        { folder, expectedBranch: branch, actionId: input.actionId },
        pushedSchema
      )
      push = {
        status: pushed.isUpToDate ? "skipped_up_to_date" : "pushed",
        branch: pushed.branch,
        upstreamBranch: pushed.upstream,
        ...(pushed.isNewUpstream && { setUpstream: true }),
      }
    }

    let pr: Row = SKIPPED
    if (wantsPr && branch) {
      begin("pr", "Preparing PR...")
      pr = await openPullRequest(folder, branch, threadId, () =>
        begin("pr", "Creating pull request...")
      )
      if (threadId && typeof pr.url === "string") linkTo(threadId, pr.url)
    }

    noteGitChange(folder)
    const done = {
      action,
      branch: featureBranch ? { status: "created", name: branch } : SKIPPED,
      commit,
      push,
      pr,
    }
    return { ...done, toast: await describe(folder, done) }
  } finally {
    noteGitChange(folder)
  }
}

async function suggestMessage(
  folder: string,
  status: CheckoutStatus,
  { filePaths, threadId }: StackedActionInput
): Promise<string | undefined> {
  const context = await callDesktop(
    "checkout_commit_context",
    { folder, paths: filePaths ?? null },
    commitContextSchema
  )
  return context
    ? writeCommitMessage(threadId, { branch: status.branch ?? "", ...context })
    : undefined
}

/** Opens a pull request, or finds the one the branch has open already. */
async function openPullRequest(
  folder: string,
  branch: string,
  threadId: string | undefined,
  onCreate: () => void
): Promise<Row> {
  noteGitChange(folder)
  const found = await findPullRequest(folder, await readCheckout(folder))
  if (found && (found.state === "open" || found.state === "draft")) {
    return {
      status: "opened_existing",
      url: found.url,
      number: found.number,
      ...(found.baseRef && { baseBranch: found.baseRef }),
      headBranch: found.headRef,
      title: found.title.trim() || `#${found.number}`,
    }
  }
  const context = await callDesktop(
    "checkout_pull_request_context",
    { folder },
    pullRequestContextSchema
  )
  if (context.base === branch) {
    throw new Error("A branch can’t have a pull request into itself.")
  }
  const { title, body } = await writePullRequest(threadId, {
    head: branch,
    ...context,
  })
  onCreate()
  const url = await callDesktop(
    "checkout_open_pull_request",
    { folder, title, body, base: context.base, head: branch },
    z.string()
  )
  const number = Number(url.match(/\/(\d+)\/?$/)?.[1])
  return {
    status: "created",
    url,
    ...(number > 0 && { number }),
    baseBranch: context.base,
    headBranch: branch,
    title,
  }
}

function linkTo(chatId: string, url: string): void {
  const chat = allChats().find(({ id }) => id === chatId)
  if (!chat) return
  changeChats([chatId], { pullRequests: addLink(chat.pullRequests, url) })
}

type Done = {
  action: StackedAction
  branch: Row
  commit: Row
  push: Row
  pr: Row
}

/** What the app says at the end, and what it offers to do next. */
async function describe(
  folder: string,
  { action, commit, push, pr }: Done
): Promise<Row> {
  const isPushed = push.status === "pushed"
  const sha =
    typeof commit.commitSha === "string" ? commit.commitSha.slice(0, 7) : ""
  const view = (url: unknown) => ({ kind: "open_pr", label: "View PR", url })
  if (typeof pr.url === "string") {
    const verb = pr.status === "created" ? "Created" : "Opened"
    return {
      title: `${verb} PR${pr.number ? ` #${pr.number}` : ""}`,
      ...(typeof pr.title === "string" && { description: pr.title }),
      cta: view(pr.url),
    }
  }
  const subject =
    typeof commit.subject === "string" && commit.subject.trim()
      ? { description: commit.subject }
      : {}
  if (isPushed) {
    const status = await readCheckout(folder).catch(() => null)
    const found = await findPullRequest(folder, status)
    const isOpen = found?.state === "open" || found?.state === "draft"
    return {
      title: `Pushed${sha && ` ${sha}`} to ${push.upstreamBranch}`,
      ...subject,
      cta: isOpen
        ? view(found.url)
        : status && !status.isDefault
          ? {
              kind: "run_action",
              label: "Create PR",
              action: { kind: "create_pr" },
            }
          : { kind: "none" },
    }
  }
  if (sha) {
    return {
      title: `Committed ${sha}`,
      ...subject,
      cta:
        action === "commit"
          ? { kind: "run_action", label: "Push", action: { kind: "push" } }
          : { kind: "none" },
    }
  }
  return {
    title:
      push.status === "skipped_up_to_date"
        ? "Everything is pushed"
        : "Nothing to commit",
    cta: { kind: "none" },
  }
}
