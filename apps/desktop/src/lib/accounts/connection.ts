import { z } from "zod"

import { rememberReviewServers } from "@/lib/accounts/self-hosted"
import { callDesktop, onDesktopEvent } from "@/lib/desktop"
import {
  type AccountId,
  type AccountTask,
  type AccountTaskKind,
  accountTaskSchema,
  type HostStatus,
  hostStatusSchema,
} from "@/models/accounts/connection"

/**
 * Reads whether a host's CLI is installed and who is signed in to it.
 * `refreshEnv` also re-reads the login shell, so a CLI added to `PATH` since
 * launch is found.
 */
export function fetchHostStatus(
  id: AccountId,
  refreshEnv = false
): Promise<HostStatus> {
  return callDesktop(
    "account_status",
    { id, refreshEnv },
    hostStatusSchema
  ).then(rememberReviewServers)
}

/** Makes a signed-in account the one the host's CLI uses. */
export function switchAccount(id: AccountId, key: string): Promise<HostStatus> {
  return callDesktop("switch_account", { id, key }, hostStatusSchema)
}

/** Signs the host's CLI out of an account on this computer. */
export function signOutAccount(
  id: AccountId,
  key: string
): Promise<HostStatus> {
  return callDesktop("sign_out_account", { id, key }, hostStatusSchema).then(
    rememberReviewServers
  )
}

/** Lists the latest install or sign-in of each host. */
export function fetchAccountTasks(): Promise<AccountTask[]> {
  return callDesktop("account_tasks", {}, z.array(accountTaskSchema))
}

/** Starts a host's own install or sign-in command (FR-AG-3). */
export async function startAccountTask(
  id: AccountId,
  kind: AccountTaskKind
): Promise<void> {
  await callDesktop("start_account_task", { id, kind }, accountTaskSchema)
}

/** Stops a host's running command. */
export async function cancelAccountTask(id: AccountId): Promise<void> {
  await callDesktop("cancel_account_task", { id }, z.unknown())
}

/**
 * Calls `onTask` on every task change until `stop` is called. It listens once
 * `ready` resolves.
 */
export function onAccountTask(onTask: (task: AccountTask) => void): {
  ready: Promise<void>
  stop: () => void
} {
  return onDesktopEvent("account-task", accountTaskSchema, onTask)
}
