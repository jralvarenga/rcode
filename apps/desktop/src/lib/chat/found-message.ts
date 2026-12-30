import { create } from "zustand"

/** A message of a chat, asked by the person or answered by the agent. */
export type MessagePlace = {
  chatId: string
  turnId: string
  source: "user" | "agent"
}

type FoundMessageState = { target: MessagePlace | undefined }

/** The message a search found, until its chat has scrolled to it. */
export const useFoundMessage = create<FoundMessageState>()(() => ({
  target: undefined,
}))

/** Has a chat show a message once it's open. Opening it is up to the caller. */
export function findMessage(target: MessagePlace | undefined): void {
  useFoundMessage.setState({ target })
}
