import { denyRequests, removeBackgroundSession } from "@/lib/agents/read-only"
import { openSession, sendTurn } from "@/lib/agents/session"
import { toSettings } from "@/lib/chat/store"
import type { ChatModel } from "@/models/chat"

const TIMEOUT_MS = 90_000
const effortOrder = [
  "none",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
  "ultra",
  "persistent",
]

interface Options {
  model: ChatModel
  /** A longer answer means it didn't do what it was asked. */
  mostLetters: number
  signal?: AbortSignal
  /** What it says when it's stopped, takes too long or fails. */
  stopped: string
  /** How long it may take. 90 seconds by default. */
  timeoutMs?: number
  /** The effort to work at, when the model has it. Its lowest by default. */
  effort?: string
}

/**
 * Asks a model one thing in a session of its own, which nobody sees and is
 * removed after. It works at its lowest effort unless told another, with
 * every request denied.
 */
export async function askOnce(
  prompt: string,
  {
    model,
    mostLetters,
    signal,
    stopped,
    timeoutMs = TIMEOUT_MS,
    ...rest
  }: Options
): Promise<string> {
  const id = crypto.randomUUID()
  const effort =
    model.efforts.find((option) => option.id === rest.effort)?.id ??
    effortOrder.find((id) =>
      model.efforts.some((option) => option.id === id)
    ) ??
    model.efforts[0]?.id
  const settings = toSettings({ model, effort, access: "ask" })
  const result = Promise.withResolvers<string>()
  // It can fail before anything waits for it.
  result.promise.catch(() => undefined)
  const stop = () => result.reject(new Error(stopped))
  signal?.addEventListener("abort", stop, { once: true })
  const timeout = setTimeout(stop, timeoutMs)
  const parts = new Map<string, string>()
  let length = 0
  let finished = false
  try {
    const opened = openSession({
      chatId: id,
      provider: model.agent,
      folder: undefined,
      otherFolders: [],
      settings,
      followsChanges: false,
      onEvents(events) {
        denyRequests(id, events)
        for (const event of events) {
          if (event.type === "text") {
            length += event.delta.length
            if (length > mostLetters) {
              stop()
              return
            }
            parts.set(event.id, (parts.get(event.id) ?? "") + event.delta)
          }
          if (event.type === "turnEnded") {
            if (event.outcome === "completed")
              result.resolve([...parts.values()].at(-1) ?? "")
            // The agent's own reason, like an overloaded API, says more.
            else if (event.outcome === "failed" && event.message?.trim())
              result.reject(new Error(event.message.trim()))
            else stop()
          }
        }
      },
    })
    // Also clean up if opening completes after cancellation or timeout.
    void opened.then(
      () => {
        if (signal?.aborted || finished)
          void removeBackgroundSession(id).catch(() => undefined)
      },
      () => undefined
    )
    await Promise.race([opened, result.promise])
    if (signal?.aborted) stop()
    else void sendTurn(id, id, prompt, [], settings).catch(result.reject)
    return await result.promise
  } finally {
    finished = true
    clearTimeout(timeout)
    signal?.removeEventListener("abort", stop)
    await removeBackgroundSession(id).catch(() => undefined)
  }
}
