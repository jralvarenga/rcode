import { isTauri } from "@tauri-apps/api/core"
import { z } from "zod"

import { listPhoneActivity } from "@/lib/background/work"
import { useChatStore } from "@/lib/chat/store"
import { callDesktop } from "@/lib/desktop"
import { useProjectStore } from "@/lib/projects/store"

/** Replies grow many times a second, and a phone needn't know each. */
const LOOK_AFTER_MS = 300
/** Says it all again now and then, in case the server started over. */
const AGAIN_EVERY_MS = 60_000

let isStarted = false

/**
 * Tells rcode what each chat's agent is doing. It sends that on to T3 only
 * while "Notifications on your phone" is on (FR-RM-1). Only the page that runs
 * the chats does, the window's or the engine's, so it's said once.
 */
export function startPhoneActivity(): void {
  if (isStarted || !isTauri()) return
  isStarted = true
  let told = ""
  let isPlanned = false

  function look(): void {
    isPlanned = false
    const chats = listPhoneActivity(
      useChatStore.getState().chats,
      useProjectStore.getState().projects
    )
    const words = JSON.stringify(chats)
    if (words === told) return
    told = words
    callDesktop("set_phone_activity", { chats }, z.null()).catch(warn)
  }

  function plan(): void {
    if (isPlanned) return
    isPlanned = true
    setTimeout(look, LOOK_AFTER_MS)
  }

  useChatStore.subscribe((state, before) => {
    if (state.chats !== before.chats) plan()
  })
  useProjectStore.subscribe(plan)
  setInterval(() => {
    told = ""
    plan()
  }, AGAIN_EVERY_MS)
  plan()
}

/** Nobody may be looking, and the chats go on without it. */
function warn(error: unknown): void {
  console.warn("Agent activity couldn't be passed on:", error)
}
