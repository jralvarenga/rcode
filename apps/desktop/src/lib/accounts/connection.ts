import { invoke, isTauri } from "@tauri-apps/api/core"
import { listen } from "@tauri-apps/api/event"
import { z } from "zod"

import {
  type AccountTask,
  type AccountTaskKind,
  accountTaskSchema,
  type HostId,
  type HostStatus,
  hostStatusSchema,
} from "@/models/accounts/connection"

/**
 * Reads whether a host's CLI is installed and who is signed in to it.
 * `refreshEnv` also re-reads the login shell, so a CLI added to `PATH` since
 * launch is found.
 */
export function fetchHostStatus(
  id: HostId,
  refreshEnv = false
): Promise<HostStatus> {
  return call("account_status", { id, refreshEnv }, hostStatusSchema)
}

/** Makes a signed-in account the one the host's CLI uses. */
export function switchAccount(id: HostId, key: string): Promise<HostStatus> {
  return call("switch_account", { id, key }, hostStatusSchema)
}

/** Signs the host's CLI out of an account on this computer. */
export function signOutAccount(id: HostId, key: string): Promise<HostStatus> {
  return call("sign_out_account", { id, key }, hostStatusSchema)
}

/** Lists the latest install or sign-in of each host. */
export function fetchAccountTasks(): Promise<AccountTask[]> {
  return call("account_tasks", {}, z.array(accountTaskSchema))
}

/** Starts a host's own install or sign-in command (FR-AG-3). */
export async function startAccountTask(
  id: HostId,
  kind: AccountTaskKind
): Promise<void> {
  await call("start_account_task", { id, kind }, accountTaskSchema)
}

/** Stops a host's running command. */
export async function cancelAccountTask(id: HostId): Promise<void> {
  await call("cancel_account_task", { id }, z.unknown())
}

/** Calls `onTask` on every task change until the returned cleanup runs. */
export function onAccountTask(onTask: (task: AccountTask) => void): {
  ready: Promise<void>
  stop: () => void
} {
  let stopped = false
  let unlisten: (() => void) | undefined
  const ready = listen<unknown>("account-task", ({ payload }) => {
    const parsed = accountTaskSchema.safeParse(payload)
    if (parsed.success && !stopped) onTask(parsed.data)
  }).then((cleanup) => {
    if (stopped) cleanup()
    else unlisten = cleanup
  })

  return {
    ready,
    stop: () => {
      stopped = true
      unlisten?.()
    },
  }
}

async function call<T>(
  command: string,
  args: Record<string, unknown>,
  schema: z.ZodType<T>
): Promise<T> {
  if (!isTauri()) {
    throw new Error("Connecting accounts only works in the desktop app.")
  }

  const result = await invoke<unknown>(command, args).catch(
    (error: unknown) => {
      throw error instanceof Error ? error : new Error(String(error))
    }
  )
  const parsed = schema.safeParse(result)
  if (!parsed.success) {
    throw new Error("rcode got a response it didn't understand.")
  }
  return parsed.data
}
