import { listBusy } from "@/lib/background/work"
import { useChatStore } from "@/lib/chat/store"
import {
  type OpenComputer,
  prepareToLeave,
  saveOpenComputer,
  useHost,
} from "@/lib/host/host"
import { swapKept } from "@/lib/host/kept"

/** What this computer is called in what the window keeps. */
const HERE = "here"

/**
 * Shows the chats of another computer in this window, or of this one without
 * any (FR-RM-3). The page starts over at `path`, connected there.
 */
export async function openComputer(
  computer: OpenComputer | undefined,
  path = "/"
): Promise<void> {
  const { status, computer: current } = useHost.getState()
  // In a server they go on. In this app, the page is what runs them.
  if (status === "app" && listBusy(useChatStore.getState().chats).length) {
    throw new Error(
      "Agents work in this window. Let them finish, or turn on “Run as a server” so they go on without it."
    )
  }
  if (status === "app" || status === "server") await prepareToLeave()
  swapKept(localStorage, current?.id ?? HERE, computer?.id ?? HERE)
  saveOpenComputer(computer)
  window.location.replace(path)
}
