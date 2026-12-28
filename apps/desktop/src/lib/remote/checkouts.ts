import { z } from "zod"

import {
  type PullRequest,
  pullRequestOptions,
  refreshPullRequests,
} from "@/lib/chat/pull-requests"
import { callDesktop } from "@/lib/desktop"
import { queryClient } from "@/lib/query-client"
import { liveStream, pause } from "@/lib/remote/live-stream"
import { named } from "@/lib/remote/names"
import type { RemoteStream } from "@/lib/remote/rpc"
import { refreshWorktrees } from "@/lib/worktrees/commands"
import { type CheckoutStatus, checkoutStatusSchema } from "@/models/remote-git"

/** How often a checkout an app shows is read again. */
const LOOK_EVERY_MS = 5000
/** Reading a large one takes a while, and mustn't take up all the time. */
const REST_FACTOR = 8

type Row = Record<string, unknown>

/** What is being read now, which everyone who asks shares. */
const reading = new Map<string, Promise<CheckoutStatus | null>>()
const wakers = new Set<() => void>()

export function readCheckout(folder: string): Promise<CheckoutStatus | null> {
  const known = reading.get(folder)
  if (known) return known
  const read = callDesktop(
    "checkout_status",
    { folder },
    checkoutStatusSchema
  ).finally(() => reading.delete(folder))
  reading.set(folder, read)
  return read
}

/** Shows what git did here in rcode and in every app, without a wait. */
export function noteGitChange(folder: string): void {
  reading.delete(folder)
  refreshWorktrees()
  refreshPullRequests(folder)
  void queryClient.invalidateQueries({ queryKey: ["workspace-changes"] })
  for (const wake of [...wakers]) wake()
}

/** A short name for a list of files, to tell whether it's another one. */
function digest(text: string): string {
  let hash = 0xcbf29ce484222325n
  for (let index = 0; index < text.length; index += 1) {
    hash ^= BigInt(text.charCodeAt(index))
    hash = BigInt.asUintN(64, hash * 0x100000001b3n)
  }
  return hash.toString(16)
}

export function toLocal(
  status: CheckoutStatus | null,
  omitsFiles = false
): Row {
  if (!status) {
    return {
      isRepo: false,
      hasPrimaryRemote: false,
      isDefaultRef: false,
      refName: null,
      hasWorkingTreeChanges: false,
      workingTree: { files: [], insertions: 0, deletions: 0 },
    }
  }
  const { files, insertions, deletions } = status
  return {
    isRepo: true,
    hasPrimaryRemote: status.hasRemote,
    isDefaultRef: status.isDefault,
    refName: status.branch,
    ...(status.headSha && { headSha: status.headSha }),
    hasWorkingTreeChanges: files.length > 0,
    workingTree: {
      rootPath: status.root,
      files: omitsFiles ? [] : files,
      ...(omitsFiles && {
        filesOmitted: true,
        fileCount: files.length,
        filesDigest: digest(JSON.stringify(files)),
      }),
      insertions,
      deletions,
    },
  }
}

/** The pull request of a branch. The default one never has its own. */
export async function findPullRequest(
  folder: string,
  status: CheckoutStatus | null
): Promise<PullRequest | null> {
  if (!status?.branch || status.isDefault || !status.hasRemote) return null
  // Without GitHub there is just none to show.
  return queryClient
    .fetchQuery(pullRequestOptions(folder, status.branch))
    .catch(() => null)
}

/** How apps know a pull request that is a draft: open, and not ready. */
export function toState(state: PullRequest["state"]): string {
  return state === "draft" ? "open" : state
}

export function toRemote(
  status: CheckoutStatus | null,
  pullRequest: PullRequest | null
): Row {
  return {
    hasUpstream: status?.hasUpstream ?? false,
    aheadCount: status?.ahead ?? 0,
    behindCount: status?.behind ?? 0,
    ...(typeof status?.aheadOfDefault === "number" && {
      aheadOfDefaultCount: status.aheadOfDefault,
    }),
    pr: pullRequest && {
      number: pullRequest.number,
      title: named(pullRequest.title, `#${pullRequest.number}`),
      url: pullRequest.url,
      baseRef: named(pullRequest.baseRef, "main"),
      headRef: pullRequest.headRef,
      state: toState(pullRequest.state),
      isDraft: pullRequest.state === "draft",
    },
  }
}

/** Reads a checkout for an app that asked just now. */
export async function refreshCheckout(
  folder: string,
  { localOnly, fetches }: { localOnly: boolean; fetches: boolean }
): Promise<Row> {
  if (fetches) {
    // Being offline only means that it isn't the latest.
    await callDesktop("checkout_fetch", { folder }, z.null()).catch(
      () => undefined
    )
  }
  if (!localOnly) noteGitChange(folder)
  const status = await readCheckout(folder)
  const pullRequest = await findPullRequest(folder, status)
  return { ...toLocal(status), ...toRemote(status, pullRequest) }
}

/** Looks again and again until the app is gone, or right after git was used. */
async function look(
  signal: AbortSignal,
  taken: () => Promise<void>,
  once: () => Promise<void>
): Promise<void> {
  while (!signal.aborted) {
    const since = Date.now()
    let wake: () => void = () => undefined
    const woken = new Promise<void>((resolve) => {
      wake = resolve
    })
    wakers.add(wake)
    try {
      // A read that fails says nothing, and the next one may work.
      await once().catch(() => undefined)
      await taken()
      const rest = Math.max(LOOK_EVERY_MS, (Date.now() - since) * REST_FACTOR)
      await Promise.race([pause(rest, signal), woken])
    } finally {
      wakers.delete(wake)
    }
  }
}

/** Follows a checkout: its files first, then what the remote knows. */
export function statusStream(
  findFolder: () => Promise<string>,
  { omitsFiles, hasRemote }: { omitsFiles: boolean; hasRemote: boolean }
): RemoteStream {
  return liveStream(async ({ emit, taken, signal }) => {
    const folder = await findFolder()
    let sent: { local: string; remote: string } | undefined
    await look(signal, taken, async () => {
      const status = await readCheckout(folder)
      const local = toLocal(status, omitsFiles)
      const localText = JSON.stringify(local)
      if (!sent) {
        emit({ _tag: "snapshot", local, remote: null })
        sent = { local: localText, remote: "null" }
      } else if (sent.local !== localText) {
        emit({ _tag: "localUpdated", local })
        sent.local = localText
      }
      if (!hasRemote) return
      const remote = status
        ? toRemote(status, await findPullRequest(folder, status))
        : null
      const remoteText = JSON.stringify(remote)
      if (sent.remote === remoteText) return
      emit({ _tag: "remoteUpdated", remote })
      sent.remote = remoteText
    })
  })
}

/** Follows only which branch is checked out. */
export function branchStream(findFolder: () => Promise<string>): RemoteStream {
  return liveStream(async ({ emit, taken, signal }) => {
    const folder = await findFolder()
    let sent: string | undefined
    await look(signal, taken, async () => {
      const status = await readCheckout(folder)
      const value = { refName: status?.branch ?? null, isRepo: !!status }
      const text = JSON.stringify(value)
      if (sent === text) return
      sent = text
      emit(value)
    })
  })
}
