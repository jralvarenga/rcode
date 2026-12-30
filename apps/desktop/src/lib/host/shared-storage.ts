import { z } from "zod"
import type { StateStorage } from "zustand/middleware"

import { invoke } from "@/lib/host/host"

/** What the chats need of what the window keeps, whichever page runs them. */
const sharedKeys = new Set<string>()
let isLoaded = false
let finishLoading: () => void = () => undefined
/** Settles once what was kept is applied, and never when it can't be read. */
export const sharedStorageLoaded = new Promise<void>((resolve) => {
  finishLoading = resolve
})

const storageSchema = z.record(z.string(), z.string())

/**
 * Like `localStorage`, and kept with the chats too, so the engine follows the
 * same preferences as the window (FR-RM-2).
 */
export const sharedStorage = {
  getItem: (key: string) => {
    sharedKeys.add(key)
    return localStorage.getItem(key)
  },
  setItem: (key: string, value: string) => {
    localStorage.setItem(key, value)
    // Until it's loaded, what is there may be newer.
    if (isLoaded) push(key, value)
  },
  removeItem: (key: string) => {
    localStorage.removeItem(key)
    if (isLoaded) push(key, null)
  },
} satisfies StateStorage

function push(key: string, value: string | null): void {
  invoke("save_shared_storage", { key, value }).catch((error: unknown) =>
    console.warn(`Couldn’t share ${key}:`, error)
  )
}

/** Takes over what was kept with the chats, and `apply`s it. */
export async function loadSharedStorage(apply: () => void): Promise<void> {
  const kept = storageSchema.parse(await invoke("load_shared_storage"))
  for (const [key, value] of Object.entries(kept)) {
    localStorage.setItem(key, value)
  }
  isLoaded = true
  for (const key of sharedKeys) {
    const own = localStorage.getItem(key)
    if (own !== null && !(key in kept)) push(key, own)
  }
  apply()
  finishLoading()
}
