import { isTauri } from "@tauri-apps/api/core"
import { z } from "zod"
import { create } from "zustand"

import { isOver, taskStatus } from "@/lib/chat/delegates"
import { openChat } from "@/lib/chat/history"
import { sendPrompt, startChat, useChatStore } from "@/lib/chat/store"
import { callDesktop } from "@/lib/desktop"
import { errorMessage, showError } from "@/lib/errors"
import { isMissed, nextRun } from "@/lib/orchestration/schedule"
import type { Prompt } from "@/models/chat"
import { scheduledTaskSchema } from "@/models/history"
import type { ScheduledTask } from "@/models/orchestration"

/** How often it looks for what is due. A timer until then would drift asleep. */
const LOOK_EVERY_MS = 15_000

type ScheduleStore = {
  /** In the order they were made. */
  tasks: ScheduledTask[]
  isLoaded: boolean
  /** Whether they couldn't be read, so none runs. */
  isFailed: boolean
}

export const useScheduleStore = create<ScheduleStore>()(() => ({
  tasks: [],
  isLoaded: false,
  isFailed: false,
}))

let isStarted = false
/** A run that wasn't needed, which only its row says. */
class SkippedRun extends Error {}
/** The chat a task goes on in isn't there, and trying again won't help. */
class GoneChat extends Error {}
/** Tasks being started, so a slow start isn't taken for none. */
const starting = new Set<string>()

/** Reads what was scheduled and runs each task when it's due (FR-OR-7). */
export async function startSchedules(): Promise<void> {
  if (isStarted || !isTauri()) return
  isStarted = true
  try {
    const rows = await callDesktop("load_schedules", {}, z.array(z.string()))
    const tasks = rows.flatMap((row) => {
      const task = scheduledTaskSchema.safeParse(parse(row))
      return task.success ? [task.data] : []
    })
    useScheduleStore.setState((state) => ({
      tasks: [...tasks, ...state.tasks],
      isLoaded: true,
      isFailed: false,
    }))
  } catch (error) {
    isStarted = false
    useScheduleStore.setState({ isFailed: true })
    throw error
  }
  setInterval(runDue, LOOK_EVERY_MS)
  window.addEventListener("focus", runDue)
  runDue()
}

/** Tries again after they couldn't be read. */
export function retrySchedules(): Promise<{ error: unknown }> {
  return startSchedules().then(
    () => ({ error: null }),
    (error: unknown) => ({ error })
  )
}

function parse(row: string): unknown {
  try {
    return JSON.parse(row)
  } catch {
    return undefined
  }
}

export function getSchedule(id: string): ScheduledTask | undefined {
  return useScheduleStore.getState().tasks.find((task) => task.id === id)
}

/** Adds a scheduled task or changes one, once it's saved. */
export async function saveSchedule(task: ScheduledTask): Promise<void> {
  const args = { id: task.id, data: JSON.stringify(task) }
  await callDesktop("save_schedule", args, z.null())
  useScheduleStore.setState(({ tasks }) => ({
    tasks: tasks.some(({ id }) => id === task.id)
      ? tasks.map((other) => (other.id === task.id ? task : other))
      : [...tasks, task],
  }))
}

export async function deleteSchedule(id: string): Promise<void> {
  await callDesktop("delete_schedule", { id }, z.null())
  useScheduleStore.setState(({ tasks }) => ({
    tasks: tasks.filter((task) => task.id !== id),
  }))
}

/** Pauses a task, or starts counting to its next run again. */
export async function enableSchedule(
  id: string,
  isEnabled: boolean
): Promise<void> {
  const task = getSchedule(id)
  if (!task) return
  const nextRunAt = isEnabled ? nextRun(task.schedule, Date.now()) : undefined
  if (isEnabled && nextRunAt === undefined) {
    throw new Error("Its time has passed. Ask an agent for another one.")
  }
  await saveSchedule({ ...task, isEnabled, nextRunAt, lastError: undefined })
}

function runDue(): void {
  const now = Date.now()
  for (const task of useScheduleStore.getState().tasks) {
    const { id, isEnabled, nextRunAt: due, schedule } = task
    if (!isEnabled || due === undefined || due > now || starting.has(id)) {
      continue
    }
    starting.add(id)
    const next = nextRun(schedule, now, due)
    const planned = { ...task, nextRunAt: next, isEnabled: next !== undefined }
    // Saved first, so a run can't repeat when rcode closes in the middle.
    saveSchedule(planned)
      .then(() => (isMissed(schedule, due, now) ? undefined : run(id)))
      .catch((error: unknown) => {
        if (error instanceof SkippedRun) return
        showError(error, `Couldn’t run “${task.title}”`)
      })
      .finally(() => starting.delete(id))
  }
}

/** Runs a task now, whatever its schedule, and returns the chat it runs in. */
export async function run(id: string): Promise<string | undefined> {
  const task = getSchedule(id)
  if (!task) throw new Error("This scheduled task was deleted.")
  let chatId: string | undefined
  let failure: unknown
  try {
    chatId = await send(task)
  } catch (error) {
    failure = error
  }
  // It can have been paused or deleted in the meantime.
  const now = getSchedule(id)
  if (now) {
    await saveSchedule({
      ...now,
      lastRunAt: Date.now(),
      lastChatId: chatId ?? now.lastChatId,
      lastError: failure === undefined ? undefined : errorMessage(failure),
      ...(failure instanceof GoneChat && {
        isEnabled: false,
        nextRunAt: undefined,
      }),
    })
  }
  if (failure !== undefined) throw failure
  return chatId
}

async function send(task: ScheduledTask): Promise<string> {
  const prompt: Prompt = {
    id: crypto.randomUUID(),
    text: task.prompt,
    attachments: [],
    model: task.model,
    effort: task.effort,
    access: task.access,
    sentBy: { kind: "schedule", id: task.id, title: task.title },
  }
  const { chatId, folder, lastChatId } = task
  if (chatId) {
    await openChat(chatId)
    const chat = useChatStore.getState().chats[chatId]
    if (!chat || chat.archivedAt) {
      throw new GoneChat(
        "The chat it goes on in was archived or deleted, so it’s paused."
      )
    }
    if (chat.movedTo) {
      throw new GoneChat(
        `The chat it goes on in moved to ${chat.movedTo.name}, so it’s paused.`
      )
    }
    const isWaiting = chat.queue.some(({ sentBy }) => sentBy?.id === task.id)
    if (isWaiting || isAtWork(chatId)) {
      throw new SkippedRun("It was skipped, since the chat was still working.")
    }
    sendPrompt(chatId, chat.folder, prompt, "queue")
    return chatId
  }
  if (lastChatId && isAtWork(lastChatId)) {
    throw new SkippedRun("It was skipped, since the last run is still going.")
  }
  return startChat({
    title: task.title,
    folder,
    workspace: { kind: task.inWorktree ? "new" : "checkout" },
    prompt,
  })
}

function isAtWork(chatId: string): boolean {
  const chat = useChatStore.getState().chats[chatId]
  return chat !== undefined && !isOver(taskStatus(chat))
}
