import { invoke, isTauri } from "@tauri-apps/api/core"
import { listen } from "@tauri-apps/api/event"
import type { z } from "zod"

/** Runs one of rcode's own commands and checks what it returns. */
export async function callDesktop<T>(
  command: string,
  args: Record<string, unknown>,
  schema: z.ZodType<T>
): Promise<T> {
  if (!isTauri()) {
    throw new Error("Connecting CLIs only works in the desktop app.")
  }

  const result = await invoke<unknown>(command, args).catch(
    (error: unknown) => {
      throw error instanceof Error ? error : new Error(String(error))
    }
  )
  const parsed = schema.safeParse(result)
  if (!parsed.success) {
    throw new Error("rcode got a response it didn't understand.", {
      cause: parsed.error,
    })
  }
  return parsed.data
}

/** Calls `onEvent` for every event of this name until `stop` is called. */
export function onDesktopEvent<T>(
  name: string,
  schema: z.ZodType<T>,
  onEvent: (payload: T) => void
): { ready: Promise<void>; stop: () => void } {
  let stopped = false
  let unlisten: (() => void) | undefined
  const ready = listen<unknown>(name, ({ payload }) => {
    const parsed = schema.safeParse(payload)
    if (stopped) return
    if (parsed.success) {
      onEvent(parsed.data)
      return
    }
    // Only where it doesn't fit, since the payload can hold private text.
    const places = parsed.error.issues.map(({ path }) => path.join("."))
    console.warn(`Left out a ${name} event with unexpected fields:`, places)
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
