import { isTauri } from "@tauri-apps/api/core"
import { z } from "zod"

import {
  type AgentWork,
  countWork,
  findNotices,
  isWorkingAway,
  listBusy,
  pendingNotices,
} from "@/lib/background/work"
import { usePreferences } from "@/lib/chat/preferences"
import { endSession, useChatStore } from "@/lib/chat/store"
import { useSummaryProgress } from "@/lib/context/summarize"
import { callDesktop, onDesktopEvent } from "@/lib/desktop"
import { dropTask, holdReports } from "@/lib/orchestration/runner"
import { endSideChats } from "@/lib/side-chats/store"
import { runNotices } from "@/lib/workflows/describe"
import { holdsOpen } from "@/lib/workflows/engine"
import { holdWorkflows, pauseWorkflows } from "@/lib/workflows/runner"
import { useWorkflowStore } from "@/lib/workflows/store"

type Work = AgentWork & { isFinishing: boolean; keepsAwake: boolean }

let isStarted = false

/**
 * Tells the desktop side what goes on, so closing the window doesn't stop it,
 * and what a person who closed it should know. `openChat` shows the chat, or
 * the workflow's run, of a notification they clicked.
 */
export function startBackground(openChat: (id: string) => void): void {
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
      isFinishing:
        useSummaryProgress.getState().pending > 0 ||
        useWorkflowStore.getState().working > 0 ||
        useWorkflowStore.getState().runs.some(holdsOpen),
      keepsAwake: usePreferences.getState().keepAwake,
    }
    const finished = findNotices(seen, chats)
    seen = chats
    const pending = [
      ...pendingNotices(chats),
      ...runNotices(useWorkflowStore.getState().runs),
    ]
    const words = JSON.stringify({ work, pending })
    if (words === told && finished.length === 0) return
    told = words
    callDesktop(
      "set_background_work",
      { work, pending, finished },
      z.null()
    ).catch(warn)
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
  useWorkflowStore.subscribe(plan)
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
 * or told at the next launch when rcode quits. Workflows pause, or go on at the
 * next launch.
 */
export function stopEverything(quits: boolean): void {
  const { chats } = useChatStore.getState()
  // The ones on other computers don't need this one to go on.
  const away = quits ? [] : Object.values(chats).filter(isWorkingAway)
  const busy = [...new Set([...listBusy(chats), ...away])]
  if (quits) {
    holdReports()
    holdWorkflows()
  } else {
    pauseWorkflows()
    for (const { id } of busy) dropTask(id)
  }
  for (const { id } of busy) endSession(id, true)
  for (const id of Object.keys(chats)) endSideChats(id)
}

/** Nobody may be looking, and the agents go on without it. */
function warn(error: unknown): void {
  console.warn("Background work couldn't be reported:", error)
}
