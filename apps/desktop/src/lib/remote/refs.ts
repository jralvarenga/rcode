import { z } from "zod"
import { readReference } from "@/lib/chat/pull-request-links"
import type { PullRequest } from "@/lib/chat/pull-requests"
import { switchBranch } from "@/lib/chat/workspaces"
import { callDesktop } from "@/lib/desktop"
import { noteGitChange, toState } from "@/lib/remote/checkouts"
import { forgetWorktrees, requireIdle } from "@/lib/remote/folders"
import { named } from "@/lib/remote/names"
import {
  checkoutPullRequest,
  createWorktree,
  fetchWorktrees,
  removeWorktree,
} from "@/lib/worktrees/commands"
import {
  type CheckoutRef,
  checkoutRefsSchema,
  type createWorktreeInputSchema,
  type ListRefsInput,
  type preparePullRequestInputSchema,
  pulledSchema,
} from "@/models/remote-git"
import type { Worktree } from "@/models/worktree"

const PAGE = 100

type Row = Record<string, unknown>

/** The branch's own name, without its remote's. */
function branchOf({ name, remote }: CheckoutRef): string {
  return remote && name.startsWith(`${remote}/`)
    ? name.slice(remote.length + 1)
    : name
}

/** Orders and pages branches as T3 Code's server does: the current one first. */
export function pageRefs(
  refs: readonly CheckoutRef[],
  {
    query,
    cursor = 0,
    refKind = "all",
    includeMatchingRemoteRefs,
    limit = PAGE,
  }: Omit<ListRefsInput, "cwd">
): { refs: Row[]; nextCursor: number | null; totalCount: number } {
  const locals = new Set(
    refs.filter(({ isRemote }) => !isRemote).map(({ name }) => name)
  )
  const wanted = query?.trim().toLowerCase()
  const rank = (ref: CheckoutRef) => {
    if (ref.isCurrent) return 0
    return ref.isDefault ? (ref.isRemote ? 2 : 1) : ref.isRemote ? 4 : 3
  }
  const found = refs
    .filter((ref) => {
      if (refKind === "local" && ref.isRemote) return false
      if (refKind === "remote" && !ref.isRemote) return false
      // One that is here too is only listed once, unless both are asked for.
      const isTwin = ref.isRemote && locals.has(branchOf(ref))
      if (refKind === "all" && isTwin && !includeMatchingRemoteRefs) {
        return false
      }
      return !wanted || ref.name.toLowerCase().includes(wanted)
    })
    // Rust lists the latest first, which sorting keeps.
    .toSorted((a, b) => rank(a) - rank(b))
  const end = cursor + limit
  return {
    refs: found.slice(cursor, end).map((ref) => ({
      name: ref.name,
      isRemote: ref.isRemote,
      ...(ref.remote && { remoteName: ref.remote }),
      ...(ref.upstream && { upstreamRef: ref.upstream }),
      current: ref.isCurrent,
      isDefault: ref.isDefault,
      worktreePath: ref.worktree,
    })),
    nextCursor: end < found.length ? end : null,
    totalCount: found.length,
  }
}

export async function listRefs(
  folder: string,
  input: Omit<ListRefsInput, "cwd">
): Promise<Row> {
  const found = await callDesktop(
    "checkout_refs",
    { folder },
    checkoutRefsSchema
  )
  if (!found) {
    return {
      refs: [],
      isRepo: false,
      hasPrimaryRemote: false,
      nextCursor: null,
      totalCount: 0,
    }
  }
  return {
    isAtRepositoryRoot: found.isRoot,
    isRepo: true,
    hasPrimaryRemote: found.hasRemote,
    ...pageRefs(found.refs, input),
  }
}

/** Checks a branch out. One that is only on a remote gets one here. */
export async function switchRef(folder: string, name: string): Promise<Row> {
  requireIdle(folder)
  try {
    const refName = await callDesktop(
      "checkout_switch",
      { folder, name },
      z.string().nullable()
    )
    return { refName }
  } finally {
    noteGitChange(folder)
  }
}

/** Makes a branch, from the default one as everywhere in rcode. */
export async function createRef(
  folder: string,
  name: string,
  isSwitched: boolean
): Promise<Row> {
  if (isSwitched) requireIdle(folder)
  try {
    if (isSwitched) await switchBranch(folder, name, true)
    else {
      await callDesktop("checkout_create_branch", { folder, name }, z.null())
    }
    return { refName: name }
  } finally {
    noteGitChange(folder)
  }
}

export async function pull(folder: string): Promise<Row> {
  requireIdle(folder)
  try {
    const { isUpToDate, branch, upstream } = await callDesktop(
      "checkout_pull",
      { folder },
      pulledSchema
    )
    return {
      status: isUpToDate ? "skipped_up_to_date" : "pulled",
      refName: branch,
      upstreamRef: upstream,
    }
  } finally {
    noteGitChange(folder)
  }
}

export async function initRepository(folder: string): Promise<void> {
  await callDesktop("checkout_init", { folder }, z.null())
  noteGitChange(folder)
}

function toWorktree({ folder, branch }: Worktree, wanted: string): Row {
  return { path: folder, refName: named(branch, wanted) }
}

/** Makes a worktree where Settings says they go, never where a device says. */
export async function addWorktree(
  folder: string,
  input: Omit<z.infer<typeof createWorktreeInputSchema>, "cwd">
): Promise<Row> {
  const { refName, newRefName, baseRefName, startFromOrigin } = input
  const worktree = await createWorktree({
    folder,
    branch: newRefName ?? refName,
    // Without a new name, the branch itself is opened there.
    base: newRefName ? (baseRefName ?? refName) : baseRefName,
    fromRemote: startFromOrigin ?? false,
  })
  forgetWorktrees()
  noteGitChange(folder)
  return { worktree: toWorktree(worktree, newRefName ?? refName) }
}

/** Removes a worktree rcode lists, keeping its branch. */
export async function dropWorktree(
  folder: string,
  path: string,
  force: boolean
): Promise<void> {
  const worktree = (await fetchWorktrees(folder))?.find(
    (one) => one.path === path || one.folder === path
  )
  if (!worktree) throw new Error("This worktree doesn’t exist anymore.")
  if (worktree.isMain) {
    throw new Error("This is the project’s own checkout, which stays.")
  }
  requireIdle(worktree.path)
  await removeWorktree(folder, worktree.path, { force, deleteBranch: false })
  forgetWorktrees()
  noteGitChange(folder)
}

const pullRequestsSchema = z.array(
  z.object({
    number: z.number(),
    title: z.string(),
    url: z.string(),
    baseRef: z.string().nullish(),
    headRef: z.string(),
    state: z.enum(["open", "draft", "merged", "closed"]),
  })
)

type FoundPullRequest = z.infer<typeof pullRequestsSchema>[number]

async function readPullRequest(
  folder: string,
  reference: string
): Promise<FoundPullRequest> {
  const wanted = readReference(reference)
  if (!wanted) {
    throw new Error("Write the number of a pull request, or its GitHub link.")
  }
  const [found] = await callDesktop(
    "pull_requests",
    { folder, wanted: [wanted] },
    pullRequestsSchema
  )
  if (!found) throw new Error("There is no such pull request on GitHub.")
  return found
}

function toResolved(
  found: Pick<PullRequest, "number" | "title" | "url" | "headRef" | "state"> & {
    baseRef?: string | null
  }
): Row {
  return {
    number: found.number,
    title: named(found.title, `#${found.number}`),
    url: found.url,
    baseBranch: named(found.baseRef, "main"),
    headBranch: found.headRef,
    state: toState(found.state),
  }
}

export async function resolvePullRequest(
  folder: string,
  reference: string
): Promise<Row> {
  return { pullRequest: toResolved(await readPullRequest(folder, reference)) }
}

/**
 * Whether a worktree was made for a pull request and still has its branch,
 * which git keeps to one worktree. A fork's can be named `owner/branch`.
 */
function isMadeFor(
  { path, branch, isMain, isMissing }: Worktree,
  { number, headRef }: FoundPullRequest
): boolean {
  const isIts = new RegExp(`[\\\\/]pr-${number}(-\\d+)?$`).test(path)
  const hasBranch = branch === headRef || branch?.endsWith(`/${headRef}`)
  return isIts && Boolean(hasBranch) && !isMain && !isMissing
}

/** Gets what was pushed since, unless someone's work there is in the way. */
async function catchUp(folder: string, number: number): Promise<boolean> {
  try {
    requireIdle(folder)
    await checkoutPullRequest(folder, number)
    return true
  } catch {
    return false
  } finally {
    noteGitChange(folder)
  }
}

/** Checks a pull request out, here or in a worktree of its own. */
export async function preparePullRequest(
  folder: string,
  {
    reference,
    mode,
  }: Pick<z.infer<typeof preparePullRequestInputSchema>, "reference" | "mode">
): Promise<Row> {
  const found = await readPullRequest(folder, reference)
  const pullRequest = toResolved(found)
  if (mode === "local") {
    requireIdle(folder)
    try {
      await checkoutPullRequest(folder, found.number)
    } finally {
      noteGitChange(folder)
    }
    const here = (await fetchWorktrees(folder))?.find((one) => one.isCurrent)
    return {
      pullRequest,
      branch: named(here?.branch, found.headRef),
      worktreePath: null,
      isOnPullRequestHead: true,
    }
  }
  const kept = (await fetchWorktrees(folder))?.find((one) =>
    isMadeFor(one, found)
  )
  if (kept) {
    return {
      pullRequest,
      branch: named(kept.branch, found.headRef),
      worktreePath: kept.folder,
      isOnPullRequestHead: await catchUp(kept.folder, found.number),
    }
  }
  const worktree = await createWorktree({ folder, pullRequest: found.number })
  forgetWorktrees()
  noteGitChange(folder)
  return {
    pullRequest,
    branch: named(worktree.branch, found.headRef),
    worktreePath: worktree.folder,
    isOnPullRequestHead: true,
  }
}
