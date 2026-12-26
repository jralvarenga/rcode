import { isTauri } from "@tauri-apps/api/core"
import { z } from "zod"

import {
  type AgentWork,
  countWork,
  findNotices,
  listBusy,
} from "@/lib/background/work"
import { usePreferences } from "@/lib/chat/preferences"
import { endSession, useChatStore } from "@/lib/chat/store"
import { useSummaryProgress } from "@/lib/context/summarize"
import { callDesktop, onDesktopEvent } from "@/lib/desktop"
import { dropTask, holdReports } from "@/lib/orchestration/runner"

type Work = AgentWork & { isFinishing: boolean; keepsAwake: boolean }

let isStarted = false

/**
 * Tells the desktop side what goes on, so closing the window doesn't stop it,
 * and what a person who closed it should know. `openChat` shows the chat of a
 * notification they clicked.
 */
export function startBackground(openChat: (chatId: string) => void): void {
  if (isStarted || !isTauri()) return
  isStarted = true
  let seen = useChatStore.getState().chats
  let told = ""
  let isPlanned = false

  function look(): void {
    isPlanned = false
    const { chats } = useChatStore.getState()
    const work: Work = {
      ...countWork(chats),
      isFinishing: useSummaryProgress.getState().pending > 0,
      keepsAwake: usePreferences.getState().keepAwake,
    }
    // First, so the last notice is out before rcode may quit.
    for (const notice of findNotices(seen, chats)) {
      callDesktop("notify_in_background", notice, z.null()).catch(warn)
    }
    seen = chats
    const words = JSON.stringify(work)
    if (words === told) return
    told = words
    callDesktop("set_background_work", { work }, z.null()).catch(warn)
  }

  // After the change that is going on. A waiting message starts in the same
  // one that ends the reply before it, which isn't the end of the work.
  function plan(): void {
    if (isPlanned) return
    isPlanned = true
    queueMicrotask(look)
  }

  useChatStore.subscribe((state, before) => {
    if (state.chats !== before.chats) plan()
  })
  useSummaryProgress.subscribe(plan)
  usePreferences.subscribe(plan)
  onDesktopEvent("stop-everything", z.boolean(), stopEverything).ready.catch(
    warn
  )
  onDesktopEvent("open-chat", z.string(), openChat).ready.catch(warn)
  plan()
}

/**
 * Stops every agent. Messages that wait stay in their chats, unsent. The end
 * of a task would wake the agent that handed it out, so tasks are called off,
 * or told at the next launch when rcode quits.
 */
export function stopEverything(quits: boolean): void {
  const busy = listBusy(useChatStore.getState().chats)
  if (quits) holdReports()
  else for (const { id } of busy) dropTask(id)
  for (const { id } of busy) endSession(id, true)
}

/** Nobody may be looking, and the agents go on without it. */
function warn(error: unknown): void {
  console.warn("Background work couldn't be reported:", error)
}
