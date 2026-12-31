import { createContext, type ReactNode, useContext } from "react"

/** Outside a conversation nothing works on it. */
const BusyContext = createContext(false)

interface Props {
  /** Whether the chat's agent is working. */
  isBusy: boolean
  children: ReactNode
}

/**
 * Says whether a chat's agent is working to what can't change the chat
 * meanwhile, so only that renders again when a reply starts or ends, not every
 * message.
 */
export function BusyProvider({ isBusy, children }: Props) {
  return <BusyContext value={isBusy}>{children}</BusyContext>
}

/** Returns whether the chat's agent is working, on any of its messages. */
export function useChatBusy(): boolean {
  return useContext(BusyContext)
}
