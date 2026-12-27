import { toast } from "@repo/ui/components/toast"
import { getVersion } from "@tauri-apps/api/app"
import { isTauri } from "@tauri-apps/api/core"
import { relaunch } from "@tauri-apps/plugin-process"
import { check, type Update } from "@tauri-apps/plugin-updater"
import { z } from "zod"
import { create } from "zustand"

import { listBusy } from "@/lib/background/work"
import { flushHistory } from "@/lib/chat/history"
import { useChatStore } from "@/lib/chat/store"
import { useSummaryProgress } from "@/lib/context/summarize"
import { callDesktop } from "@/lib/desktop"
import { showError } from "@/lib/errors"
import { isWindows } from "@/lib/platform"

const STARTUP_DELAY = 15_000
const POLL_INTERVAL = 60 * 60_000
const RETRY_DELAY = 2 * 60_000

type Status =
  | { phase: "idle" | "checking" | "current" | "failed" }
  | { phase: "downloading"; version: string; percent?: number }
  | {
      phase: "ready" | "installing" | "installed" | "restarting"
      version: string
    }

export const useAppUpdates = create<{ version?: string; status: Status }>(
  () => ({
    status: { phase: "idle" },
  })
)

let started = false
let ready: Update | undefined

/** Release builds use Tauri's configured GitHub feed and embedded public key. */
export async function startAppUpdates(): Promise<void> {
  if (!isTauri() || started) return
  started = true
  if (!(await callDesktop("can_update_app", {}, z.boolean()))) return

  useAppUpdates.setState({ version: await getVersion() })
  window.setTimeout(() => void checkAppUpdate(false, true), STARTUP_DELAY)
  window.setInterval(() => void checkAppUpdate(false, true), POLL_INTERVAL)
}

export async function checkAppUpdate(
  manual = true,
  retry = false
): Promise<void> {
  const { status, version } = useAppUpdates.getState()
  if (!version || !["idle", "current", "failed"].includes(status.phase)) return

  useAppUpdates.setState({ status: { phase: "checking" } })
  let update: Update | null = null
  try {
    update = await check({ timeout: 15_000 })
    if (!update) {
      useAppUpdates.setState({ status: { phase: "current" } })
      return
    }
    await download(update)
    ready = update
    useAppUpdates.setState({
      status: { phase: "ready", version: update.version },
    })
    toast.info(`rcode ${update.version} is ready`, {
      id: "app-update-ready",
      description:
        "Open App updates in the sidebar to restart when you’re ready.",
    })
  } catch (error) {
    await update?.close().catch(() => undefined)
    useAppUpdates.setState({ status: { phase: "failed" } })
    if (manual) {
      showError(
        error,
        update
          ? "Couldn’t download the app update"
          : "Couldn’t check for app updates"
      )
    } else if (retry) {
      window.setTimeout(() => {
        if (useAppUpdates.getState().status.phase === "failed")
          void checkAppUpdate(false)
      }, RETRY_DELAY)
    }
  }
}

async function download(update: Update): Promise<void> {
  const { version } = update
  let total = 0
  let received = 0
  let previousPercent = 0
  useAppUpdates.setState({ status: { phase: "downloading", version } })
  await update.download(
    (event) => {
      if (event.event === "Started") total = event.data.contentLength ?? 0
      if (event.event !== "Progress" || !total) return
      received += event.data.chunkLength
      const percent = Math.min(99, Math.floor((received / total) * 100))
      if (percent === previousPercent) return
      previousPercent = percent
      useAppUpdates.setState({
        status: { phase: "downloading", version, percent },
      })
    },
    { timeout: 10 * 60_000 }
  )
}

function ensureIdle(): void {
  if (
    listBusy(useChatStore.getState().chats).length ||
    useSummaryProgress.getState().pending > 0
  ) {
    throw new Error("Wait for your agents to finish before restarting.")
  }
}

export async function restartForAppUpdate(): Promise<void> {
  const { status } = useAppUpdates.getState()
  if (status.phase !== "ready" && status.phase !== "installed") return

  const { version } = status
  let installed = status.phase === "installed"
  useAppUpdates.setState({
    status: { phase: installed ? "restarting" : "installing", version },
  })
  try {
    ensureIdle()
    await flushHistory()
    ensureIdle()
    if (!installed && ready) {
      await ready.install({ restartAfterInstall: true })
      // On Windows the installer takes over and relaunches rcode after replacing it.
      if (isWindows) return
      installed = true
      const update = ready
      ready = undefined
      void update.close().catch(() => undefined)
      await flushHistory()
      ensureIdle()
    }
    useAppUpdates.setState({ status: { phase: "restarting", version } })
    await relaunch()
  } catch (error) {
    useAppUpdates.setState({
      status: { phase: installed ? "installed" : "ready", version },
    })
    showError(
      error,
      installed ? "Couldn’t restart rcode" : "Couldn’t install the app update"
    )
  }
}
