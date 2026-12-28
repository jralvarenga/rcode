import { create } from "zustand"

import { isRunning, useChatStore } from "@/lib/chat/store"

type Hold = { chatId: string; turnId: string | undefined }

/**
 * Which chat's agent uses each device, by `deviceKey`. Only one can at a time.
 * It's kept in memory: after a restart no agent is using any.
 */
export const useDeviceHolders = create<{
  held: Partial<Record<string, Hold>>
  /** The ones the person took back, and from which message of which chat. */
  taken: Partial<Record<string, Hold>>
}>(() => ({ held: {}, taken: {} }))

const isWorking = (chatId: string) =>
  isRunning(useChatStore.getState().chats[chatId])

/** Lets a chat's agent use a device, or says why it can't. */
export function holdDevice(
  key: string,
  chatId: string,
  turnId: string | undefined
): void {
  const { held, taken } = useDeviceHolders.getState()
  const stopped = taken[key]
  if (stopped?.chatId === chatId && stopped.turnId === turnId) {
    throw new Error(
      "The person took this device back. Don't use it again until they ask you to."
    )
  }
  const holder = held[key]
  if (holder && holder.chatId !== chatId && isWorking(holder.chatId)) {
    throw new Error(
      "The agent of another chat is using this device. Open another one, or go on once it's done."
    )
  }
  useDeviceHolders.setState({
    held: { ...held, [key]: { chatId, turnId } },
    taken: { ...taken, [key]: undefined },
  })
}

/** Checks that a chat still has the device it opened. */
export function checkHold(
  key: string,
  chatId: string,
  turnId: string | undefined
): void {
  const { held } = useDeviceHolders.getState()
  // Its next message can go on where it was, unless another agent has it.
  holdDevice(key, chatId, turnId)
  if (held[key]?.chatId !== chatId) {
    throw new Error(
      "Someone else used this device since you opened it. Take a new device_snapshot before you go on."
    )
  }
}

export function releaseDevice(key: string, chatId: string): void {
  useDeviceHolders.setState(({ held }) =>
    held[key]?.chatId === chatId ? { held: { ...held, [key]: undefined } } : {}
  )
}

/** The person wants the device, so its agent can't use it for this reply. */
export function takeBack(key: string): void {
  useDeviceHolders.setState(({ held, taken }) => ({
    held: { ...held, [key]: undefined },
    taken: { ...taken, [key]: held[key] },
  }))
}
