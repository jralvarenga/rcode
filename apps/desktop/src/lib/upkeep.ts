import { QueriesObserver } from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"
import { z } from "zod"

import {
  accountChangeKey,
  hostStatusOptions,
} from "@/hooks/accounts/use-host-status"
import { codeHosts } from "@/lib/accounts/hosts"
import { startAutoSettle } from "@/lib/chat/auto-settle"
import { startConflictMessages } from "@/lib/chat/conflict-messages"
import { startLimitResets } from "@/lib/chat/limit-resets"
import { usePreferences } from "@/lib/chat/preferences"
import { startSnoozeWakes } from "@/lib/chat/snooze-wakes"
import { useChatStore } from "@/lib/chat/store"
import { fetchComputers } from "@/lib/computers/commands"
import { onDesktopEvent } from "@/lib/desktop"
import { showError } from "@/lib/errors"
import { startSecretSweep } from "@/lib/orchestration/secrets"
import { startProjectFiles } from "@/lib/projects/project-file"
import { useProjectStore } from "@/lib/projects/store"
import {
  type PullRequestAccount,
  pullRequestAccounts,
} from "@/lib/pull-requests/accounts"
import { queryClient } from "@/lib/query-client"
import { startOldStepCleanup } from "@/lib/storage/old-steps"
import { cleanWorktrees } from "@/lib/worktrees/cleanup"

const CLEAN_EVERY_MS = 60 * 60 * 1000

/** Something that goes on, and starts over when what it works with changes. */
type Job = {
  /** What it works with, or nothing while it shouldn't run. */
  read: () => readonly unknown[] | undefined
  start: () => () => void
}

let isStarted = false
let accounts: readonly PullRequestAccount[] = []

const jobs: Job[] = [
  // Each chat is looked at with its project's settings (FR-PR-6).
  { read: () => [accounts], start: () => startAutoSettle(accounts) },
  {
    read: () =>
      accounts.length && anyResolvesConflicts() ? accounts : undefined,
    start: () => startConflictMessages(accounts),
  },
  { read: () => [], start: startProjectFiles },
  { read: () => [], start: startLimitResets },
  { read: () => [], start: startSnoozeWakes },
  { read: () => [], start: startWorktreeCleanup },
  { read: () => [], start: startSecretSweep },
  // Turning it off stops a pass before its next batch.
  {
    read: () =>
      usePreferences.getState().deleteOldSteps === true ? [] : undefined,
    start: startOldStepCleanup,
  },
]

/** Whether this computer or any project has conflicts resolved. */
function anyResolvesConflicts(): boolean {
  return (
    usePreferences.getState().resolveConflicts ||
    useProjectStore
      .getState()
      .projects.some(({ settings }) => settings?.resolveConflicts === true)
  )
}

/**
 * Deletes the worktrees of settled chats that couldn't go when they settled,
 * like one with files that were committed since: at launch and every hour.
 */
function startWorktreeCleanup(): () => void {
  const run = () => void cleanWorktrees()
  run()
  const timer = setInterval(run, CLEAN_EVERY_MS)
  return () => clearInterval(timer)
}

/**
 * Follows the accounts of every host, once each one answered or failed. GitHub's
 * is left out while it switches, so another account's data is never used.
 */
function followAccounts(look: () => void): void {
  const observer = new QueriesObserver(
    queryClient,
    codeHosts.map(({ id }) => hostStatusOptions(id))
  )
  const read = () => {
    const isSwitching =
      queryClient.isMutating({ mutationKey: accountChangeKey("github") }) > 0
    // Each change starts every look over, so they come together.
    if (observer.getCurrentResult().some(({ isPending }) => isPending)) return
    const statuses = codeHosts.map(({ id }) =>
      queryClient.getQueryData(hostStatusOptions(id).queryKey)
    )
    accounts = pullRequestAccounts(statuses).filter(
      ({ host }) => !(isSwitching && host === "github")
    )
    look()
  }
  observer.subscribe(read)
  queryClient.getMutationCache().subscribe(read)
  read()
}

/**
 * Does what chats need without being asked, once they're listed: settles the
 * ones that are done, has conflicts resolved, goes on after limits, and deletes
 * worktrees, old secrets and, when chosen, old steps. The window and the engine
 * both run it (FR-RM-2).
 */
export function startUpkeep(): void {
  if (isStarted || !isTauri()) return
  isStarted = true
  const ssh = onDesktopEvent(
    "ssh-computer-error",
    z.object({ host: z.string(), problem: z.string() }),
    ({ host, problem }) => {
      if ("__TAURI_INTERNALS__" in globalThis) {
        showError(problem, `SSH connection to ${host} failed`, {
          id: `ssh:${host}`,
        })
      }
    }
  )
  // The engine reconnects paired tunnels without a window.
  void ssh.ready.then(() => fetchComputers()).catch(() => undefined)
  const running = new Map<Job, { on: string; stop: () => void }>()
  const look = () => {
    if (!useChatStore.getState().isListed) return
    for (const job of jobs) {
      const read = job.read()
      const on = read && JSON.stringify(read)
      const known = running.get(job)
      if (known?.on === on) continue
      known?.stop()
      running.delete(job)
      // Noted first, since starting can change what is being looked at.
      if (on !== undefined) {
        const entry: { on: string; stop: () => void } = {
          on,
          stop: () => undefined,
        }
        running.set(job, entry)
        entry.stop = job.start()
      }
    }
  }
  followAccounts(look)
  usePreferences.subscribe(look)
  useProjectStore.subscribe(look)
  useChatStore.subscribe((state, before) => {
    if (state.isListed !== before.isListed) look()
  })
}
