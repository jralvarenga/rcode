import { z } from "zod"

import { listBusy } from "@/lib/background/work"
import { useChatStore } from "@/lib/chat/store"
import { invoke } from "@/lib/host/host"
import { sharedStorage } from "@/lib/host/shared-storage"

/** When the last pass ended, kept across restarts. */
const DONE_KEY = "rcode-old-steps-done"
/** Launching has enough to do. */
const FIRST_AFTER_MS = 60 * 1000
const EVERY_MS = 6 * 60 * 60 * 1000
/** Resting nine times as long as a batch worked keeps it to a tenth. */
const REST_FACTOR = 9
const MIN_REST_MS = 50

const cursorSchema = z.object({ chatId: z.string(), position: z.number() })

const batchSchema = z.object({
  /** Where the next batch starts, or `null` once the pass is over. */
  cursor: cursorSchema.nullable(),
  deleted: z.number(),
  busyMs: z.number(),
})

export type StepCursor = z.infer<typeof cursorSchema>
export type StepBatch = z.infer<typeof batchSchema>

type PassOptions = {
  /** Deletes the old steps of one batch, from where the last one ended. */
  batch: (cursor: StepCursor | null) => Promise<StepBatch>
  /** Whether to stop before the next batch. */
  isStopped: () => boolean
  rest: (ms: number) => Promise<void>
}

/**
 * When the next pass is due: a minute after it starts, and six hours after the
 * last one ended.
 */
export function nextPassAt(
  lastDoneAt: number | undefined,
  startedAt: number
): number {
  const first = startedAt + FIRST_AFTER_MS
  return lastDoneAt === undefined
    ? first
    : Math.max(first, lastDoneAt + EVERY_MS)
}

/**
 * Goes through the whole history one small batch at a time, resting between
 * them. Returns whether it got to the end.
 */
export async function runPass({
  batch,
  isStopped,
  rest,
}: PassOptions): Promise<boolean> {
  let cursor: StepCursor | null = null
  while (!isStopped()) {
    const done: StepBatch = await batch(cursor)
    if (!done.cursor) return true
    cursor = done.cursor
    await rest(Math.max(MIN_REST_MS, done.busyMs * REST_FACTOR))
  }
  return false
}

/** Reads when the last pass ended, or nothing when it can't be read. */
export function readLastDone(): number | undefined {
  const done = Number(sharedStorage.getItem(DONE_KEY))
  return Number.isFinite(done) && done > 0 ? done : undefined
}

/**
 * The chats the page knows are at work or waiting, before the database does:
 * their steps stay.
 */
function busyChats(): string[] {
  const { chats } = useChatStore.getState()
  const busy = new Set(listBusy(chats).map(({ id }) => id))
  for (const chat of Object.values(chats)) {
    if (chat.queue.length || chat.requests.length || chat.preparing) {
      busy.add(chat.id)
    }
  }
  return [...busy]
}

async function deleteBatch(cursor: StepCursor | null): Promise<StepBatch> {
  const skip = busyChats()
  return batchSchema.parse(await invoke("delete_old_steps", { cursor, skip }))
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * Deletes old steps of replies while Settings → Storage has it on: a minute
 * after it starts, then every six hours (FR-CH-1). Rust only does it once the
 * history is large. Stopping it ends a pass before its next batch.
 */
export function startOldStepCleanup(): () => void {
  const startedAt = Date.now()
  let isStopped = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const schedule = () => {
    const due = nextPassAt(readLastDone(), startedAt)
    timer = setTimeout(() => void run(), Math.max(0, due - Date.now()))
  }
  const run = async () => {
    try {
      await runPass({
        batch: deleteBatch,
        isStopped: () => isStopped,
        rest: wait,
      })
    } catch (error) {
      // Nothing was asked for, so nothing is shown: it tries again later.
      console.warn("Old steps couldn't be deleted:", error)
    }
    if (isStopped) return
    // A failed pass waits as long as a finished one, so it doesn't repeat.
    sharedStorage.setItem(DONE_KEY, String(Date.now()))
    schedule()
  }
  schedule()
  return () => {
    isStopped = true
    clearTimeout(timer)
  }
}
