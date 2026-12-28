import { relaunch } from "@tauri-apps/plugin-process"
import { z } from "zod"

import { listBusy } from "@/lib/background/work"
import { useChatStore } from "@/lib/chat/store"
import { callDesktop } from "@/lib/desktop"
import { prepareToLeave, useHost } from "@/lib/host/host"
import { type ServerStatus, serverStatusSchema } from "@/models/server"

export type ServerChoice = Pick<ServerStatus, "isEnabled" | "startsAtLogin">

export function fetchServerStatus(): Promise<ServerStatus> {
  return callDesktop("server_status", {}, serverStatusSchema)
}

/**
 * Moves this computer's chats into a server that goes on without the app, or
 * back into the app (FR-RM-2). rcode restarts for either, since whoever runs
 * them holds them until it ends.
 */
export async function chooseServer(choice: ServerChoice): Promise<void> {
  const { isEnabled } = await fetchServerStatus()
  const { status, computer } = useHost.getState()
  const isMoving = isEnabled !== choice.isEnabled
  if (isMoving && !computer) {
    if (listBusy(useChatStore.getState().chats).length) {
      throw new Error("Agents are working. Let them finish, or stop them.")
    }
    if (status === "app" || status === "server") await prepareToLeave()
  }
  await callDesktop("set_server", { ...choice }, z.null())
  if (isMoving) await relaunch()
}
